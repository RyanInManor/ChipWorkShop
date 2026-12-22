/**
 * 存档与 U 盘（便携模式）：界面里那 32 个 sncc. 开头的键（芯芯、成就、学习记录、实验草稿……）
 * 平时只存在浏览器窗口的数据里，换电脑就没了。便携模式下它们存在数据目录的 profile.json 里，
 * 跟着软件（U 盘）走：学校电脑上做完，家里插上 U 盘接着用。
 *
 * 数据目录怎么定（铁律：只认环境变量，绝不看「data 文件夹在不在」——开发目录里一旦有了就甩不掉）：
 *   SNCC_DATA_DIR=<目录>      直接指定（测试 / 开发用）
 *   SNCC_PORTABLE=1           U 盘启动器设置的：数据目录 = <软件文件夹>\data
 *   都没有                     普通模式：没有档案，读写接口回 not-portable，软件照旧
 *
 * 存档文件夹（U 盘上随身带的那份 / 学生手动拷的「芯工坊存档」）和数据目录同一个结构：
 *   <文件夹>\profile.json     键值的原文
 *   <文件夹>\实验\*.sncc.json  实验文件
 * /api/sync/* 能把存档扫出来、读出来、把实验拷进来 / 拷过去；带 path 的接口只认 scan 找到的路径，
 * 别的路径（..\..、别的文件夹）一律不收，防目录穿越。
 *
 * profile.json 的写全是原子的（临时文件 + 改名）；读出来是坏的当空档案，并把坏文件改名
 * profile.bad-<时间>.json 留着——不覆盖、不删，学生还能找回来。
 * 错误全部转成返回值里的中文，不往上抛；文案不出现权限类字眼。
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from './toolchain';
import type {
  ArchiveInfo,
  ProfileInfo,
  ProfilePutResponse,
  ProjectFileInfo,
  SyncPullResponse,
  SyncReadResponse,
  SyncScanResponse,
  SyncWriteResponse,
} from '@sncc/protocol';

/** 档案文件名（数据目录和存档文件夹里都叫这个） */
const PROFILE_FILE = 'profile.json';
/** 实验子文件夹（数据目录和存档文件夹里都叫这个） */
const EXPERIMENTS_DIR = '实验';
/** 手动拷贝 / 归档用的存档文件夹名：<盘>:\芯工坊存档\profile.json */
const ARCHIVE_FOLDER = '芯工坊存档';
/** U 盘便携版的数据文件夹名：<盘>\<软件文件夹>\data\profile.json */
const PORTABLE_DATA_DIRNAME = 'data';
/** U 盘启动器的文件名（包的根目录里）：盘上哪个文件夹里有它，哪个就是一份「U 盘版芯工坊」 */
const PORTABLE_LAUNCHER = '启动 芯工坊（U盘模式）.bat';
/** 档案坏了改名留底的样式：profile.bad-<时间>.json */
const BAD_STAMP = 'bad';
/** 单份档案的大小上限（本机存储一般 5MB，给足余量；超过当坏档案处理） */
const MAX_PROFILE_BYTES = 16 * 1024 * 1024;
/** 实验文件扩展名（和 projects.ts 一致；这里不 import 它，避免两个模块互相依赖） */
const EXT = '.sncc.json';
/** Windows 文件名里不合法的字符（清洗另存的实验名用） */
const ILLEGAL = /[\\/:*?"<>|\x00-\x1f\x7f]/g;

/** 便携开关认这些写法；U 盘启动器写的是 1 */
const TRUTHY = /^(1|true|yes|on)$/i;

/** 便携模式开了没有：SNCC_PORTABLE=1，或直接指定了数据目录 */
export function isPortableMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.SNCC_PORTABLE;
  return (!!flag && TRUTHY.test(flag)) || !!env.SNCC_DATA_DIR;
}

/**
 * 数据目录：SNCC_DATA_DIR 优先；便携模式下默认 = <软件文件夹>\data（U 盘启动器会把软件整个放 U 盘）；
 * 普通模式 = null（没有档案这回事）。
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.SNCC_DATA_DIR;
  if (fromEnv) return path.resolve(fromEnv);
  if (isPortableMode(env)) return path.join(projectRoot, PORTABLE_DATA_DIRNAME);
  return null;
}

/** 实验存档冲突时另存的名字后缀里的日期：MM-DD */
function dayStamp(at: number): string {
  const d = new Date(at);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 另存的实验名清洗（文件名本来就是这个软件起的，这里只是兜一道）：非法字符换 _、去尾部点空格 */
function sanitizeName(raw: string): string {
  const name = raw.replace(ILLEGAL, '_').replace(/[. ]+$/, '');
  return name || '实验';
}

/** 键值参数长什么样才算对：普通对象、键名以 sncc. 开头不用管（界面只发 sncc. 的）、值全是字符串 */
function keysOf(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val !== 'string') return null;
    out[k] = val;
  }
  return out;
}

/** 读档结果：keys + 修改时间；坏了给 error（档案照样当空用） */
interface ProfileRead {
  keys: Record<string, string>;
  updatedAt: number | null;
  error?: string;
}

/** 同一毫秒里连写两次，临时文件名也不重样 */
let tmpSeq = 0;

/** 原子写：先写同目录的临时文件再改名覆盖；写一半断了也不会留下坏文件 */
function atomicWrite(file: string, text: string): void {
  const tmp = `${file}.${Date.now()}-${(tmpSeq++).toString(36)}.tmp`;
  let written = false;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    written = true;
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      if (written) fs.unlinkSync(tmp);
    } catch {
      /* 清理失败就算了，别盖住真正的错误 */
    }
    throw e;
  }
}

export interface ProfileDeps {
  /** 环境变量（默认 process.env；测试注入假的） */
  env?: NodeJS.ProcessEnv;
  /** 本机的实验文件夹（拉 / 推实验用；默认不管——main.ts 会把 projects store 的目录接进来） */
  localDir?: () => string;
  /** 扫哪些根目录（默认 C~Z 每个盘；测试指向自己的临时目录当「U 盘」） */
  roots?: string[];
  /** 各盘的类型和卷标（默认问 Windows，要起一次 PowerShell；测试注入假的，根目录 → 是不是可移动磁盘、卷标） */
  driveInfo?: () => Promise<Map<string, { removable: boolean; label: string }>>;
}

export interface ProfileStore {
  /** 现在 是不是便携模式 */
  portable(): boolean;
  /** 数据目录；普通模式 null */
  dataDir(): string | null;
  /** GET /api/profile 的内容 */
  info(): ProfileInfo;
  /** PUT /api/profile：全量键值原子写进数据目录 */
  put(keys: unknown): ProfilePutResponse;
  /** GET /api/sync/scan：扫各盘找存档，顺便列出还能新建存档的盘 */
  scan(): Promise<SyncScanResponse>;
  /** POST /api/sync/read：读一份存档（键值 + 实验列表） */
  read(archivePath: string): SyncReadResponse;
  /** POST /api/sync/pull：把存档里的实验拷进本机（同名不一样不覆盖，另存） */
  pull(archivePath: string): SyncPullResponse;
  /** POST /api/sync/write：把键值写进存档（合并完写回去） */
  write(archivePath: string, keys: unknown): SyncWriteResponse;
  /** POST /api/sync/push：把本机的实验拷进存档（规则同 pull，方向反过来） */
  push(archivePath: string): SyncPullResponse;
}

/** 默认扫 C~Z；不存在的盘 existsSync 直接回 false，不慢 */
const DEFAULT_ROOTS = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => `${letter}:\\`);
/** 扫一层文件夹时跳过的系统目录（读了也是白读） */
const SKIP_DIRS = /^(system volume information|\$recycle\.bin|recycler|recovery|windows|program files( \(x86\))?|programdata|users|apps?)$/i;

export function createProfileStore(deps: ProfileDeps = {}): ProfileStore {
  const env = deps.env ?? process.env;
  const roots = deps.roots ?? DEFAULT_ROOTS;
  const portable = isPortableMode(env);
  const fixedDir = resolveDataDir(env);
  const localDir = deps.localDir ?? (() => '');

  const dataDirPath = (): string | null => (fixedDir ? path.resolve(fixedDir) : null);
  const profilePath = (): string | null => {
    const dir = dataDirPath();
    return dir ? path.join(dir, PROFILE_FILE) : null;
  };

  /** 读档案文件；坏了改名留底再当空档案。quarantine = 这份档案归我们管（自己的数据目录才动它的名字，存档的不动） */
  function readProfileFile(file: string, quarantine: boolean): ProfileRead {
    let text: string;
    let mtime: number | null = null;
    try {
      const st = fs.statSync(file);
      mtime = st.mtimeMs;
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return { keys: {}, updatedAt: null };
      return { keys: {}, updatedAt: null, error: '档案文件读不出来，先当它是空的' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const keys = keysOf(parsed);
    if (keys === null) {
      // 坏档案：改名留着（不覆盖、不删），然后当空档案用
      if (quarantine) {
        const bad = path.join(path.dirname(file), `${PROFILE_FILE.replace('.json', '')}.${BAD_STAMP}-${Date.now()}.json`);
        try {
          fs.renameSync(file, bad);
        } catch {
          /* 改不了名就算了：反正接下来写档案会用原子写盖回去 */
        }
      }
      return { keys: {}, updatedAt: null, error: '档案文件坏了' + (quarantine ? '（改了个名字留在原地），已经当成空档案' : '') };
    }
    return { keys, updatedAt: mtime };
  }

  /** 数一个存档文件夹「实验」里有多少个实验文件 */
  function countExperiments(dir: string): number {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.toLowerCase().endsWith(EXT)).length;
    } catch {
      return 0;
    }
  }

  /** 实验列表（sync/read 给界面看的，形状和 /api/projects 一样） */
  function listExperiments(dir: string): ProjectFileInfo[] {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const items: ProjectFileInfo[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(EXT)) continue;
      try {
        const st = fs.statSync(path.join(dir, entry.name));
        items.push({ name: entry.name.slice(0, -EXT.length), savedAt: st.mtimeMs, size: st.size });
      } catch {
        continue;
      }
    }
    items.sort((a, b) => b.savedAt - a.savedAt);
    return items;
  }

  function info(): ProfileInfo {
    const dir = dataDirPath();
    if (!dir) return { ok: true, portable: false, dataDir: null, updatedAt: null, keyCount: 0, keys: {} };
    const r = readProfileFile(profilePath()!, true);
    const keys = Object.keys(r.keys).sort((a, b) => a.localeCompare(b));
    const sorted: Record<string, string> = {};
    for (const k of keys) sorted[k] = r.keys[k];
    return { ok: true, portable: true, dataDir: dir, updatedAt: r.updatedAt, keyCount: keys.length, keys: sorted, error: r.error };
  }

  function put(rawKeys: unknown): ProfilePutResponse {
    if (!portable || !dataDirPath()) {
      return { ok: false, reason: 'not-portable', error: '现在是普通模式，进度只存在这台电脑的窗口里，没有档案可写' };
    }
    const keys = keysOf(rawKeys);
    if (keys === null) {
      return { ok: false, reason: 'bad-keys', error: '档案内容格式不对（要是一组文字键值），没往文件里写' };
    }
    try {
      fs.mkdirSync(dataDirPath()!, { recursive: true });
      const file = profilePath()!;
      atomicWrite(file, JSON.stringify(keys));
      let updatedAt = Date.now();
      try {
        updatedAt = fs.statSync(file).mtimeMs;
      } catch {
        /* stat 不了就用当前时间 */
      }
      return { ok: true, keyCount: Object.keys(keys).length, updatedAt };
    } catch {
      return { ok: false, reason: 'write-failed', error: '档案写不进去（U 盘可能拔了或者满了），这次改动只在窗口里' };
    }
  }

  /** 一个盘的样子（给「新建存档」的候选标上「U 盘」和卷标） */
  type DriveMap = Map<string, { removable: boolean; label: string }>;

  /** 找一遍所有存档；带 path 的接口都拿它核对路径，只认这里找得到的。
   *  withFresh = 把「还没有存档的盘」也列成候选（全新的 U 盘上什么都没有，学生得有地方点「存过去」，12-17 补的）：
   *  系统盘不提、盘不在不提、这个盘上已经有存档的也不再提第二份。候选排在真存档后面，U 盘（可移动磁盘）排前 */
  function findAll(withFresh: boolean, drives: DriveMap = new Map()): ArchiveInfo[] {
    const mine = profilePath()?.toLowerCase() ?? '';
    const mineDir = dataDirPath()?.toLowerCase() ?? '';
    const out: ArchiveInfo[] = [];
    const seen = new Set<string>();
    const ready = new Set<string>(); // 这个根目录读得到（盘在）
    const taken = new Set<string>(); // 这个盘上已经有存档了
    const appHomes = new Map<string, string>(); // 这个盘上有一份芯工坊（U 盘里拷过去的软件文件夹）叫什么
    const push = (file: string): void => {
      const p = path.resolve(file);
      const low = p.toLowerCase();
      if (seen.has(low)) return;
      if (mine && low === mine) return; // 本机自己的档案不算「U 盘上的存档」
      let st: fs.Stats;
      try {
        st = fs.statSync(p);
      } catch {
        return;
      }
      const dir = path.dirname(p);
      if (mineDir && (dir.toLowerCase() === mineDir || low.startsWith(mineDir.toLowerCase() + path.sep))) return;
      out.push({ path: p, updatedAt: st.mtimeMs, keyCount: countKeys(p), experiments: countExperiments(path.join(dir, EXPERIMENTS_DIR)) });
      seen.add(low);
    };
    for (const root of roots) {
      const rootLow = path.resolve(root).toLowerCase();
      // 形状一：学生手动拷的「芯工坊存档」文件夹：<盘>:\芯工坊存档\profile.json
      push(path.join(root, ARCHIVE_FOLDER, PROFILE_FILE));
      if (seen.has(path.join(root, ARCHIVE_FOLDER, PROFILE_FILE).toLowerCase())) taken.add(rootLow);
      // 形状二：U 盘便携版：<盘>\<软件文件夹>\data\profile.json（只往下一层找）
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue; // 盘不在 / 读不了
      }
      ready.add(rootLow);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('$') || entry.name.startsWith('.') || SKIP_DIRS.test(entry.name)) continue;
        const home = path.join(root, entry.name);
        // 看着像一份芯工坊（带 U 盘启动器，或者有本机服务）：它自己的数据文件夹就是这份软件「U 盘模式」读写的地方
        if (!appHomes.has(rootLow) && (fs.existsSync(path.join(home, PORTABLE_LAUNCHER)) || fs.existsSync(path.join(home, 'service', 'dist', 'main.js')))) {
          appHomes.set(rootLow, entry.name);
        }
        const file = path.join(home, PORTABLE_DATA_DIRNAME, PROFILE_FILE);
        push(file);
        if (seen.has(file.toLowerCase())) taken.add(rootLow);
      }
    }
    if (withFresh) {
      const sysRoot = path.resolve(`${env.SystemDrive || 'C:'}\\`).toLowerCase();
      for (const root of roots) {
        const rootLow = path.resolve(root).toLowerCase();
        if (!ready.has(rootLow) || taken.has(rootLow) || rootLow === sysRoot) continue;
        if (mineDir && mineDir.startsWith(rootLow + path.sep)) continue; // 本机数据目录就在这个盘上，它不是「带去别的电脑」的 U 盘
        const info = drives.get(rootLow);
        // 盘上有一份芯工坊的：新建的位置就放它自己的数据文件夹（U 盘模式读写的就是那儿——存到别处，从 U 盘启动就看不到）；
        // 没有的才新建一个单独的「芯工坊存档」文件夹
        const app = appHomes.get(rootLow);
        out.push({
          path: app ? path.join(root, app, PORTABLE_DATA_DIRNAME, PROFILE_FILE) : path.join(root, ARCHIVE_FOLDER, PROFILE_FILE),
          updatedAt: 0,
          keyCount: 0,
          experiments: 0,
          fresh: true,
          drive: root.replace(/[\\/]+$/, ''),
          ...(app ? { inApp: true } : {}),
          ...(info ? { removable: info.removable, ...(info.label ? { label: info.label } : {}) } : {}),
        });
      }
    }
    out.sort((x, y) => {
      if (Boolean(x.fresh) !== Boolean(y.fresh)) return x.fresh ? 1 : -1; // 真存档在前
      if (x.fresh && y.fresh) return Number(Boolean(y.removable)) - Number(Boolean(x.removable)) || String(x.drive).localeCompare(String(y.drive)); // 可移动磁盘在前
      return y.updatedAt - x.updatedAt;
    });
    return out;
  }

  function countKeys(file: string): number {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed as Record<string, unknown>).length : 0;
    } catch {
      return 0;
    }
  }

  /** 带 path 的接口只认 scan 找得到的档案路径；返回核对过的完整路径，不认识回 null */
  function knownArchive(rawPath: unknown): string | null {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
    if (rawPath.includes('\0')) return null;
    const want = path.resolve(rawPath).toLowerCase();
    return findAll(true).find((a) => a.path.toLowerCase() === want)?.path ?? null;
  }

  /** 各盘的类型和卷标：问一次 Windows（0.3 秒左右），结果留 5 秒；问不到 / 不是 Windows 就不标 */
  let driveCache: { at: number; map: DriveMap } | null = null;
  async function driveInfo(): Promise<DriveMap> {
    if (process.platform !== 'win32') return new Map();
    if (driveCache && Date.now() - driveCache.at < 5000) return driveCache.map;
    const map = await new Promise<DriveMap>((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName | ConvertTo-Json -Compress'],
        { windowsHide: true, timeout: 4000 },
        (err, stdout) => {
          const out: DriveMap = new Map();
          if (!err) {
            try {
              const parsed: unknown = JSON.parse(String(stdout).replace(/^\uFEFF/, ''));
              for (const d of Array.isArray(parsed) ? parsed : [parsed]) {
                const row = d as { DeviceID?: unknown; DriveType?: unknown; VolumeName?: unknown } | null;
                if (row && typeof row.DeviceID === 'string') {
                  out.set(path.resolve(`${row.DeviceID}\\`).toLowerCase(), { removable: row.DriveType === 2, label: typeof row.VolumeName === 'string' ? row.VolumeName.trim() : '' });
                }
              }
            } catch {
              /* 解析不了就不标 */
            }
          }
          resolve(out);
        },
      );
    });
    driveCache = { at: Date.now(), map };
    return map;
  }

  async function scan(): Promise<SyncScanResponse> {
    try {
      return { ok: true, archives: findAll(true, await (deps.driveInfo ?? driveInfo)()) };
    } catch {
      return { ok: true, archives: [], error: '扫存档的时候出了问题，先当没找到' };
    }
  }

  function read(rawPath: string): SyncReadResponse {
    const file = knownArchive(rawPath);
    if (!file) return { ok: false, error: '这个路径不是本软件认得的存档，没有动它' };
    const r = readProfileFile(file, false);
    if (r.error) return { ok: false, error: '这份存档的档案文件坏了，合并不了（实验不受影响）' };
    return { ok: true, keys: r.keys, experiments: listExperiments(path.join(path.dirname(file), EXPERIMENTS_DIR)) };
  }

  function write(rawPath: string, rawKeys: unknown): SyncWriteResponse {
    const file = knownArchive(rawPath);
    if (!file) return { ok: false, error: '这个路径不是本软件认得的存档，没有动它' };
    const keys = keysOf(rawKeys);
    if (keys === null) return { ok: false, error: '要写进存档的内容格式不对（要是一组文字键值）' };
    try {
      // 「新建存档」的位置（fresh）文件夹还没有：连文件夹一起建
      fs.mkdirSync(path.dirname(file), { recursive: true });
      atomicWrite(file, JSON.stringify(keys));
      return { ok: true, keyCount: Object.keys(keys).length };
    } catch {
      return { ok: false, error: '存档写不进去（U 盘可能拔了或者写保护了）' };
    }
  }

  /**
   * 实验拷贝（pull / push 共用，方向不同）：没有的拷进来；同名且大小、修改时间都一样跳过；
   * 同名但不一样的【不覆盖】，另存「名字（来自… MM-DD）」；拷完把修改时间也对齐，下次再拷同样的文件就是“跳过”。
   */
  function copyExperiments(srcDir: string, dstDir: string, tag: string): SyncPullResponse {
    let copied = 0;
    let renamed = 0;
    let skipped = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(srcDir, { withFileTypes: true });
    } catch {
      return { ok: true, copied, renamed, skipped }; // 来源没有「实验」文件夹 = 没有实验可拷
    }
    fs.mkdirSync(dstDir, { recursive: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(EXT)) continue;
      const src = path.join(srcDir, entry.name);
      let st: fs.Stats;
      try {
        st = fs.statSync(src);
      } catch {
        continue;
      }
      const dst = path.join(dstDir, entry.name);
      // 「一样」= 大小和修改时间都对上。时间比到 2 秒以内就算一样：U 盘常是 FAT32，
      // 修改时间只有 2 秒的精度，拷过去再比如果按毫秒较真，同一份文件会被当成两份另存
      const same = (): boolean => {
        try {
          const d = fs.statSync(dst);
          return d.size === st.size && Math.abs(d.mtimeMs - st.mtimeMs) < 2000;
        } catch {
          return false;
        }
      };
      if (fs.existsSync(dst) && same()) {
        skipped += 1;
        continue;
      }
      if (!fs.existsSync(dst)) {
        try {
          fs.copyFileSync(src, dst);
          fs.utimesSync(dst, st.atime, st.mtime);
          copied += 1;
        } catch {
          /* 单个文件拷不动（比如 U 盘满了）就跳过它，别停下 */
        }
        continue;
      }
      // 同名但不一样：另存，绝不覆盖。带标签的那几份（…（来自存档 MM-DD）、…-2）里如果已经有一份
      // 和来源大小、时间都对得上，说明上次已经另存过了，这次当「跳过」，不再多存一份
      const base = sanitizeName(entry.name.slice(0, -EXT.length));
      const stamp = dayStamp(st.mtimeMs);
      const altName = (n: number): string => `${base}（${tag} ${stamp}）${n > 1 ? `-${n}` : ''}${EXT}`;
      let alreadySaved = false;
      for (let n = 1; n <= 50 && !alreadySaved; n += 1) {
        const cand = path.join(dstDir, altName(n));
        if (!fs.existsSync(cand)) continue;
        try {
          const d = fs.statSync(cand);
          alreadySaved = d.size === st.size && Math.abs(d.mtimeMs - st.mtimeMs) < 2000;
        } catch {
          continue;
        }
      }
      if (alreadySaved) {
        skipped += 1;
        continue;
      }
      let alt = path.join(dstDir, altName(1));
      for (let n = 2; fs.existsSync(alt); n += 1) {
        alt = path.join(dstDir, altName(n));
      }
      try {
        fs.copyFileSync(src, alt);
        fs.utimesSync(alt, st.atime, st.mtime);
        renamed += 1;
      } catch {
        /* 单个文件拷不动（比如 U 盘满了）就跳过它，别停下 */
      }
    }
    return { ok: true, copied, renamed, skipped };
  }

  const archiveDirOf = (rawPath: string): string | null => {
    const file = knownArchive(rawPath);
    return file ? path.dirname(file) : null;
  };

  function pull(rawPath: string): SyncPullResponse {
    const dir = archiveDirOf(rawPath);
    if (!dir) return { ok: false, error: '这个路径不是本软件认得的存档，没有动它' };
    try {
      return copyExperiments(path.join(dir, EXPERIMENTS_DIR), localDir(), '来自存档');
    } catch {
      return { ok: false, error: '实验拷不进来（本机的实验文件夹写不了）' };
    }
  }

  function push(rawPath: string): SyncPullResponse {
    const dir = archiveDirOf(rawPath);
    if (!dir) return { ok: false, error: '这个路径不是本软件认得的存档，没有动它' };
    const from = localDir();
    if (!from) return { ok: false, error: '本机的实验文件夹还没准备好' };
    try {
      return copyExperiments(from, path.join(dir, EXPERIMENTS_DIR), '来自本机');
    } catch {
      return { ok: false, error: '实验存不过去（U 盘可能拔了或者写保护了）' };
    }
  }

  return { portable: () => portable, dataDir: dataDirPath, info, put, scan, read, pull, write, push };
}
