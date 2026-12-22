/**
 * 更新的总调度：状态、检查（网络源 + 本地扫描）、暂存、应用。
 * 给 /api/update/* 的路由用（service/src/main.ts），也给启动流程用（init：看上次更新有没有装完）。
 *
 * 状态机（界面靠轮询 GET /api/update/status 看到这些）：
 *   idle → checking（检查中）→ idle（有新版放 available，没有就空着）
 *   idle → downloading（网络源下载中，带进度）→ staging（解包校验中）→ idle（好了放 readyVersion）
 *   readyVersion 有值 → 界面显示「重启并更新」→ POST /api/update/apply → 服务复制应用脚本、启动它、自己退出。
 *
 * 启动时（init）看上一场更新留下什么：
 *   - done.json = 应用脚本报告装成了 → 界面提示一次「已更新到 X.Y.Z」
 *   - pending 还在但版本没变 / 有失败日志 → 应用失败或没装 → 把 pending 挪到 failed-<时间>，提示一次「上次更新没成功，已经恢复原样」
 *   - pending 还在且比现在的版本新、没有失败记录 → 学生还没点「重启并更新」，保持 ready 让他再点一次
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { compareVersions, isNewerVersion } from './version';
import { readSources, readSettings, writeSettings } from './sources';
import { applyDir, applyLogFile, doneFile, ensureDir, pendingDir, tmpDir, updateBaseDir } from './paths';
import { BadPackageError, extractUpdateZip, peekManifest } from './extract';
import { scanLocalRoots, windowsDriveRoots } from './scanner';
import { downloadPackage, fetchLatestManifest } from './checker';
import type { UpdateManifest } from './manifest';

/** 启动后过多久做第一次自动检查（毫秒） */
export const AUTO_CHECK_DELAY_MS = 15_000;

export type UpdateFrom = 'net' | 'local';

export interface AvailableUpdate {
  version: string;
  releasedAt?: string;
  /** 更新说明，一行一条 */
  notes: string[];
  /** 最低能从哪个版本直接升上来 */
  minFrom?: string;
  /** 现在的版本比 minFrom 还老：这个包直接装不上，要先装完整包 */
  minFromBlocked: boolean;
  /** net = 网络源（有 url/bytes/sha256）；local = 这台电脑上的 zip 文件（localPath） */
  from: UpdateFrom;
  url?: string;
  bytes?: number;
  sha256?: string;
  localPath?: string;
}

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'staging';

export interface UpdateStatus {
  current: string;
  autoCheck: boolean;
  busy: boolean;
  phase: UpdatePhase;
  /** 上一次（学生主动做的）操作的失败原因；检查更新的网络失败不进来（静默） */
  error: string | null;
  available: AvailableUpdate | null;
  /** pending 里已经备好的更新版本（界面显示「重启并更新」） */
  readyVersion: string | null;
  readyNotes: string[];
  progress: { loaded: number; total: number } | null;
  /** 刚更新完的新版本号——只给界面一次（给了就清掉，免得每次轮询都弹） */
  justUpdated: string | null;
  /** 上次自动更新失败的原因——同上，只给一次 */
  lastFailure: string | null;
  sources: Array<{ name: string; url: string }>;
  /** 上次检查完成的时间（毫秒）；没查过是 null */
  checkedAt: number | null;
}

export interface UpdateDeps {
  currentVersion: string;
  /** 软件文件夹（服务从这里的 packaging/ 拿应用脚本、update-sources.json） */
  installDir: string;
  /** 更新的工作目录（默认 %LOCALAPPDATA%\SNCC\update；演练时指到临时目录） */
  baseDir?: string;
  log?: (line: string) => void;
  /** 应用脚本启动后安排本服务退出（测试注入空实现） */
  scheduleExit?: () => void;
  /** 找「这个软件的桌面窗口进程」的 pid 列表（默认按映像路径查；测试注入） */
  findWindowPids?: () => number[];
  /** 本服务的 pid（默认 process.pid；演练时注入一个已经退出的假 pid，免得演练等 30 秒） */
  servicePid?: number;
  /** 自动检查的延时（测试里改小）；传 0 表示不要定时器 */
  autoCheckDelayMs?: number;
  now?: () => number;
}

/** 学生能看懂的失败：控制器动作里抛这个，路由把它放进 status.error */
export class UpdateActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpdateActionError';
  }
}

interface InternalState {
  busy: boolean;
  phase: UpdatePhase;
  error: string | null;
  available: AvailableUpdate | null;
  readyVersion: string | null;
  readyNotes: string[];
  progress: { loaded: number; total: number } | null;
  checkedAt: number | null;
}

export function createUpdateController(deps: UpdateDeps) {
  const baseDir = deps.baseDir ?? updateBaseDir();
  const installDir = deps.installDir;
  const log = deps.log ?? (() => undefined);
  const now = deps.now ?? Date.now;

  const state: InternalState = {
    busy: false,
    phase: 'idle',
    error: null,
    available: null,
    readyVersion: null,
    readyNotes: [],
    progress: null,
    checkedAt: null,
  };

  // 这两条各只送一次：第一次 status() 被读走就清掉
  let justUpdated: string | null = null;
  let lastFailure: string | null = null;
  let started = false;

  // ───────────── 小工具 ─────────────

  function guardBusy(): void {
    if (state.busy) throw new UpdateActionError('有一件更新的事正在做，稍等一下');
    state.busy = true;
  }

  function withBusy<T>(fn: () => Promise<T>): Promise<T> {
    guardBusy();
    return fn().finally(() => {
      state.busy = false;
      if (state.phase !== 'idle') state.phase = 'idle';
    });
  }

  function fail(message: string): never {
    state.error = message;
    throw new UpdateActionError(message);
  }

  function manifestNotes(m: UpdateManifest): string[] {
    return Array.isArray(m.notes) ? m.notes : [];
  }

  /** 现在的版本比 minFrom 还老：这个包直接装不上（要先装完整包） */
  function minFromBlocked(manifest: UpdateManifest): boolean {
    return typeof manifest.minFrom === 'string' && compareVersions(deps.currentVersion, manifest.minFrom) === -1;
  }

  // ───────────── 启动：收拾上一场更新 ─────────────

  function readApplyOutcome(): { result: 'ok' | 'failed' | 'none'; reason: string } {
    try {
      const text = fs.readFileSync(applyLogFile(baseDir), 'utf8');
      // 日志每行都带时间戳前缀（[2026-12-17 10:00:00] RESULT …），所以要找「包含」而不是「开头是」
      const lines = text.split(/\r?\n/).filter((l) => l.includes('RESULT OK') || l.includes('RESULT FAILED'));
      const last = lines[lines.length - 1];
      if (!last) return { result: 'none', reason: '' };
      const failed = last.includes('RESULT FAILED');
      const reason = last.slice(last.indexOf('RESULT') + 'RESULT'.length).replace(/^ (OK|FAILED)/, '').trim();
      return failed ? { result: 'failed', reason } : { result: 'ok', reason };
    } catch {
      return { result: 'none', reason: '' };
    }
  }

  /** 把 pending 挪到 failed-<时间>（留最近 2 份），失败现场不再反复提示 */
  function movePendingAside(reason: string): void {
    const from = pendingDir(baseDir);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const to = path.join(baseDir, `failed-${stamp}`);
    try {
      fs.renameSync(from, to);
    } catch {
      try {
        fs.rmSync(from, { recursive: true, force: true });
      } catch {
        // 挪不动也删不掉：留着，下次启动再试
      }
    }
    // failed- 最多留两份，再老就删
    try {
      const olds = fs.readdirSync(baseDir).filter((n) => n.startsWith('failed-')).sort();
      for (const name of olds.slice(0, Math.max(0, olds.length - 2))) {
        fs.rmSync(path.join(baseDir, name), { recursive: true, force: true });
      }
    } catch {
      // 清理失败不影响
    }
    lastFailure = reason;
  }

  /** 应用脚本报成功之后写下的 done.json → 「已更新到 X.Y.Z」（一次） */
  function consumeDoneFile(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(doneFile(baseDir), 'utf8')) as { version?: string };
      if (raw && typeof raw.version === 'string') justUpdated = raw.version;
      fs.rmSync(doneFile(baseDir), { force: true });
    } catch {
      // 没有 / 坏了：当作没有
    }
  }

  /** 检查软件文件夹里有没有「改名到一半」的残留（上次应用中途断掉的痕迹） */
  function detectHalfApplied(): void {
    try {
      for (const name of fs.readdirSync(installDir)) {
        const m = /^(app|service|desktop)\.bak-/.exec(name);
        if (!m) continue;
        const orig = m[1];
        if (!fs.existsSync(path.join(installDir, orig))) {
          lastFailure = '上次更新中断过，软件可能不完整。先退出芯工坊，再用更新包里的「升级.bat」装一遍。';
          return;
        }
      }
    } catch {
      // 读不了就算了
    }
  }

  /** 启动时调一次（幂等）。看 pending / done / 失败日志，安排自动检查 */
  function init(): void {
    if (started) return;
    started = true;
    // tmp 里是上次没下完的半成品：清掉
    try {
      fs.rmSync(tmpDir(baseDir), { recursive: true, force: true });
    } catch {
      // 清不掉不影响
    }
    consumeDoneFile();
    detectHalfApplied();
    const pending = pendingDir(baseDir);
    if (fs.existsSync(pending)) {
      let staged: UpdateManifest | null = null;
      try {
        const raw = fs.readFileSync(path.join(pending, 'update.json'), 'utf8');
        const parsed = JSON.parse(raw) as UpdateManifest;
        if (parsed && typeof parsed.version === 'string') staged = parsed;
      } catch {
        staged = null;
      }
      if (!staged) {
        movePendingAside('上次下载的更新包不完整，已经放下。要更新可以重新检查更新再装一次。');
      } else if (compareVersions(staged.version, deps.currentVersion) === 0) {
        // 版本已经一样 = 其实装成了（只是 done.json 没写成）：当作已更新，收掉 pending
        justUpdated = justUpdated ?? staged.version;
        try {
          fs.rmSync(pending, { recursive: true, force: true });
        } catch {
          // 收不掉下次再说
        }
      } else if (isNewerVersion(staged.version, deps.currentVersion)) {
        const outcome = readApplyOutcome();
        if (outcome.result === 'failed') {
          movePendingAside(`上次更新没成功，已经恢复原样（${outcome.reason || '原因没写下来'}）。软件还是原来的版本，要更新可以再试一次。`);
        } else {
          // 没应用过（或应用被中断但没留下失败记录）：保持就绪，学生可以再点「重启并更新」
          state.readyVersion = staged.version;
          state.readyNotes = manifestNotes(staged);
        }
      } else {
        // pending 里是个旧版本（手动用 升级.bat 装过了）：悄悄收掉
        try {
          fs.rmSync(pending, { recursive: true, force: true });
        } catch {
          // 收不掉下次再说
        }
      }
    }
    // 自动检查：默认启动后过一会儿查一次；设置里关了就不查。定时器不拦进程退出
    if (readSettings(baseDir).autoCheck && (deps.autoCheckDelayMs ?? AUTO_CHECK_DELAY_MS) > 0) {
      const t = setTimeout(() => {
        void checkNow().catch(() => undefined);
      }, deps.autoCheckDelayMs ?? AUTO_CHECK_DELAY_MS);
      t.unref?.();
    }
  }

  // ───────────── 检查（网络源 + 本地扫描） ─────────────

  async function checkNow(): Promise<UpdateStatus> {
    return withBusy(async () => {
      state.phase = 'checking';
      state.error = null;
      /** 检查到的候选（网络源和本地文件都归一成这个形状） */
      interface Cand {
        version: string;
        releasedAt?: string;
        notes: string[];
        minFrom?: string;
        from: UpdateFrom;
        url?: string;
        bytes?: number;
        sha256?: string;
        localPath?: string;
      }
      const cands: Cand[] = [];
      // 网络源：全部并发查，谁快谁慢无所谓，各自 2 秒超时，失败静默
      const sources = readSources(installDir);
      const nets = await Promise.all(
        sources.map(async (s) => {
          const m = await fetchLatestManifest(s.url);
          return m
            ? ({ version: m.version, releasedAt: m.releasedAt, notes: Array.isArray(m.notes) ? m.notes : [], minFrom: m.minFrom, from: 'net' as const, url: m.url, bytes: m.bytes, sha256: m.sha256 } as Cand)
            : null;
        }),
      );
      for (const n of nets) if (n) cands.push(n);
      // 本地：U 盘 / 移动硬盘的根目录和一层子目录
      try {
        for (const cand of scanLocalRoots(windowsDriveRoots())) {
          const m = await peekManifest(cand.path);
          if (m && isNewerVersion(m.version, deps.currentVersion)) {
            cands.push({ version: m.version, releasedAt: m.releasedAt, notes: manifestNotes(m), minFrom: m.minFrom, from: 'local', localPath: cand.path });
          }
        }
      } catch {
        // 扫描出错就当没扫到
      }
      // 只留能直接装的；minFrom 挡住的记下来（有话跟学生说）
      const blocked = cands.filter((c) => typeof c.minFrom === 'string' && compareVersions(deps.currentVersion, c.minFrom) === -1);
      const pool = cands.length > blocked.length ? cands.filter((c) => !blocked.includes(c)) : blocked;
      // 挑版本最新的那个；一样新时优先本地（不用下载）
      let best: Cand | null = null;
      for (const c of pool) {
        if (!best) {
          best = c;
          continue;
        }
        const cmp = compareVersions(c.version, best.version);
        if (cmp === 1 || (cmp === 0 && c.from === 'local' && best.from === 'net')) best = c;
      }
      // 已经暂存过的版本别再当「有新版」提示
      if (best && state.readyVersion && compareVersions(best.version, state.readyVersion) !== 1) {
        best = null;
      }
      state.available = best
        ? {
            version: best.version,
            releasedAt: best.releasedAt,
            notes: best.notes,
            minFrom: best.minFrom,
            minFromBlocked: typeof best.minFrom === 'string' && compareVersions(deps.currentVersion, best.minFrom) === -1,
            from: best.from,
            url: best.url,
            bytes: best.bytes,
            sha256: best.sha256,
            localPath: best.localPath,
          }
        : null;
      state.checkedAt = now();
      return status();
    });
  }

  // ───────────── 暂存（zip → pending） ─────────────

  /** 把一个更新包 zip 校验、解到 pending。三种本地来源最后都走到这里 */
  async function stageZip(zipPath: string): Promise<UpdateManifest> {
    state.phase = 'staging';
    let manifest: UpdateManifest;
    try {
      manifest = (await extractUpdateZip(zipPath, tmpDir(baseDir))).manifest;
    } catch (e) {
      if (e instanceof BadPackageError) fail(e.message);
      fail(`更新包装不上：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!isNewerVersion(manifest.version, deps.currentVersion)) {
      try {
        fs.rmSync(tmpDir(baseDir), { recursive: true, force: true });
      } catch {
        // 清理失败不影响报错
      }
      fail(compareVersions(manifest.version, deps.currentVersion) === 0
        ? `这个包就是现在的版本（${deps.currentVersion}），不用装。`
        : '这个包里的版本比现在装的还旧，不用装。');
    }
    if (minFromBlocked(manifest)) {
      try {
        fs.rmSync(tmpDir(baseDir), { recursive: true, force: true });
      } catch {
        // 同上
      }
      fail(`这个更新包要求先装过 ${manifest.minFrom} 以上的版本。请先到群里下载完整包安装。`);
    }
    const pending = pendingDir(baseDir);
    ensureDir(baseDir);
    try {
      fs.rmSync(pending, { recursive: true, force: true });
      fs.renameSync(tmpDir(baseDir), pending);
    } catch (e) {
      try {
        fs.rmSync(tmpDir(baseDir), { recursive: true, force: true });
      } catch {
        // 清理失败不影响报错
      }
      throw new UpdateActionError(`更新包放不进暂存位置：${e instanceof Error ? e.message : String(e)}`);
    }
    state.readyVersion = manifest.version;
    state.readyNotes = manifestNotes(manifest);
    if (state.available && state.available.version === manifest.version) state.available = null;
    state.error = null;
    return manifest;
  }

  /** 把网络源 / U 盘扫描出的「有新版」真正装进 pending（下载的那条路） */
  async function prepare(): Promise<UpdateStatus> {
    return withBusy(async () => {
      state.error = null;
      const avail = state.available;
      if (!avail) fail('现在没有等着的更新。先点「检查更新」，或者把更新包 zip 拖进窗口。');
      if (avail.from === 'net') {
        state.phase = 'downloading';
        const dest = path.join(tmpDir(baseDir), 'download.zip');
        try {
          ensureDir(tmpDir(baseDir));
          await downloadPackage(avail.url as string, avail.bytes as number, avail.sha256 as string, dest, (p) => {
            state.progress = p;
          });
          state.progress = null;
          const m = await stageZip(dest);
          log(`更新：已从网络源暂存 v${m.version}`);
        } catch (e) {
          state.progress = null;
          try {
            fs.rmSync(dest, { force: true });
          } catch {
            // 清理失败不影响报错
          }
          if (e instanceof UpdateActionError) throw e;
          fail(`下载没成功：${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        const p = avail.localPath as string;
        try {
          const m = await stageZip(p);
          log(`更新：已从本地文件暂存 v${m.version}`);
        } catch (e) {
          if (e instanceof UpdateActionError) throw e;
          fail(`暂存没成功：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return status();
    });
  }

  /** 学生拖进来 / 从设置里选的 zip：路由已经把字节存成了临时文件，这里校验暂存 */
  async function installFile(tempPath: string): Promise<UpdateStatus> {
    return withBusy(async () => {
      state.error = null;
      try {
        const m = await stageZip(tempPath);
        log(`更新：已从拖入的文件暂存 v${m.version}`);
      } catch (e) {
        if (e instanceof UpdateActionError) throw e;
        fail(`暂存没成功：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        try {
          fs.rmSync(tempPath, { force: true });
        } catch {
          // 删不掉就算了（tmp 启动时会清）
        }
      }
      return status();
    });
  }

  // ───────────── 应用（重启并更新） ─────────────

  /** 默认的「找桌面窗口进程」：按映像路径在软件文件夹里找 SNCC.exe，只等、不杀 */
  function findWindowPidsDefault(): number[] {
    try {
      const lc = installDir.toLowerCase().replace(/'/g, "''");
      const script = `Get-Process -Name SNCC -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.ToLower().StartsWith('${lc}') } | ForEach-Object { $_.Id }`;
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        timeout: 8000,
        windowsHide: true,
        encoding: 'utf8',
      });
      if (r.status !== 0 || !r.stdout) return [];
      return r.stdout.split(/\r?\n/).map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      return [];
    }
  }

  /** 启动应用脚本（PowerShell，独立进程），随后安排本服务退出 */
  function apply(): UpdateStatus {
    guardBusy();
    try {
      if (!state.readyVersion) fail('没有备好的更新可装。先检查更新或拖一个更新包进来。');
      const pending = pendingDir(baseDir);
      if (!fs.existsSync(path.join(pending, 'update.json'))) fail('备好的更新不见了（暂存文件夹被清了）。请重新检查更新。');
      const scriptSrc = path.join(installDir, 'packaging', 'apply-update.ps1');
      if (!fs.existsSync(scriptSrc)) {
        fail('这个安装里没有应用脚本（版本太旧）。请用更新包里的「升级.bat」手动升级。');
      }
      const pids = [deps.servicePid ?? process.pid, ...(deps.findWindowPids ? deps.findWindowPids() : findWindowPidsDefault())];
      const dir = applyDir(baseDir);
      ensureDir(dir);
      const job = {
        jobVersion: 1,
        installDir,
        pendingDir: pending,
        baseDir,
        version: state.readyVersion,
        pids,
        logFile: applyLogFile(baseDir),
        doneFile: doneFile(baseDir),
        launchExe: fs.existsSync(path.join(installDir, 'desktop', 'bin', 'SNCC.exe'))
          ? path.join(installDir, 'desktop', 'bin', 'SNCC.exe')
          : null,
      };
      const jobFile = path.join(dir, 'job.json');
      fs.writeFileSync(jobFile, JSON.stringify(job, null, 1), 'utf8');
      fs.copyFileSync(scriptSrc, path.join(dir, 'apply-update.ps1'));
      // 独立进程跑应用脚本：stdio ignore + windowsHide（自带一个看不见的控制台，服务的黑窗口被关掉也不牵连它）。
      // ★不能用 detached:true——实测（PowerShell 5.1）一挂 detached 它就静默退出（退出码 0），脚本一个字都没跑
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'apply-update.ps1'), '-JobFile', jobFile],
        { stdio: 'ignore', windowsHide: true, cwd: dir },
      );
      child.unref();
      log(`更新：应用脚本已启动（v${state.readyVersion}），软件准备退出`);
      // 界面收到 200 之后自己会关窗口 / 关服务；这里是兜底（界面已经不在了也能走完）
      deps.scheduleExit?.();
      return status();
    } finally {
      state.busy = false;
    }
  }

  // ───────────── 对外 ─────────────

  function status(): UpdateStatus {
    const s: UpdateStatus = {
      current: deps.currentVersion,
      autoCheck: readSettings(baseDir).autoCheck,
      busy: state.busy,
      phase: state.phase,
      error: state.error,
      available: state.available,
      readyVersion: state.readyVersion,
      readyNotes: state.readyNotes,
      progress: state.progress,
      justUpdated,
      lastFailure,
      sources: readSources(installDir).map((x) => ({ name: x.name, url: x.url })),
      checkedAt: state.checkedAt,
    };
    // 一次性消息只送一次
    justUpdated = null;
    lastFailure = null;
    return s;
  }

  function setAutoCheck(on: boolean): UpdateStatus {
    writeSettings(baseDir, { autoCheck: !!on });
    return status();
  }

  init();

  return { status, checkNow, prepare, installFile, apply, setAutoCheck, init };
}

export type UpdateController = ReturnType<typeof createUpdateController>;
