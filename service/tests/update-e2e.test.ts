/**
 * 端到端演练（U1 的核心验收）：在临时目录里模拟一台「装了旧版芯工坊的电脑」，
 * 跑完整的 更新链路——造包 → 暂存（校验）→ 应用脚本（真的 PowerShell，演练模式不启动窗口）→ 验收。
 *
 * 三种结局都要演练：
 *   A. 顺利：文件被换、版本.txt 更新、.bak 清掉、软件文件夹外面的「实验文件」一根毫毛都没动；
 *   B. 包被改过（哈希对不上）：应用脚本在逐文件核对那里拦下来，回滚，软件还是原样；
 *   C. 应用中途失败（有文件被别的程序占着）：回滚，已换的目录退回原样。
 *
 * 不碰真的软件文件夹、不碰 %LOCALAPPDATA%\SNCC、不启动任何看得见的窗口（launchExe 传假的，脚本跳过）。
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createUpdateController, type UpdateController } from '../src/update/controller';
import { sha256File } from './helpers/updateE2eUtil';
import { makeTestZip } from './helpers/makeTestZip';

const REAL_APPLY_SCRIPT = path.resolve(__dirname, '..', '..', 'packaging', 'apply-update.ps1');
const CURRENT = '0.2.0';
const NEWER = '0.3.0';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const sha = (data: Buffer | string): string => crypto.createHash('sha256').update(data).digest('hex');

let roots: string[] = [];
function newRoot(tag: string): string {
  const dir = path.join(os.tmpdir(), `sncc-u1-e2e-${tag}-${process.pid}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  roots.push(dir);
  return dir;
}
afterAll(() => {
  for (const r of roots) {
    try {
      fs.rmSync(r, { recursive: true, force: true });
    } catch {
      // 演练目录偶尔删不掉（杀毒扫着呢）：留着也不碍事
    }
  }
});

// ---------- 造一台「旧电脑」 ----------

interface FakeInstall {
  root: string;
  installDir: string;
  baseDir: string;
  projectsDir: string;
  oldHashes: Record<string, string>;
}

const OLD_FILES: Record<string, string | Buffer> = {
  'app/dist/index.html': '<html>旧版界面 v0.2.0</html>',
  'service/dist/main.js': '// 旧版服务 0.2.0',
  'desktop/bin/SNCC.exe': Buffer.from([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4]),
  'desktop/bin/WebView2Loader.dll': Buffer.from([9, 8, 7]),
};

function makeFakeInstall(tag: string): FakeInstall {
  const root = newRoot(tag);
  const installDir = path.join(root, '芯工坊 SNCC');
  const baseDir = path.join(root, 'update-base');
  const projectsDir = path.join(root, '文档', '芯工坊', '实验');
  for (const [rel, data] of Object.entries(OLD_FILES)) {
    const file = path.join(installDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  fs.mkdirSync(path.join(installDir, 'packaging'), { recursive: true });
  fs.copyFileSync(REAL_APPLY_SCRIPT, path.join(installDir, 'packaging', 'apply-update.ps1'));
  fs.writeFileSync(path.join(installDir, '版本.txt'), `芯工坊 SNCC v${CURRENT}\r\n打包时间：昨天\r\n`, 'utf8');
  // 旧安装里的多余文件（更新后应该消失：新版本铺的是干净的目录）
  fs.writeFileSync(path.join(installDir, 'app', 'dist', 'OLD-MARKER.txt'), '旧版残留', 'utf8');
  // 软件文件夹外面的实验文件（更新绝对不许碰）
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.writeFileSync(path.join(projectsDir, '流水灯.sncc.json'), '{"sncc":"1","project":{}}', 'utf8');
  const oldHashes: Record<string, string> = {};
  for (const rel of Object.keys(OLD_FILES)) oldHashes[rel] = sha256File(path.join(installDir, ...rel.split('/')));
  return { root, installDir, baseDir, projectsDir, oldHashes };
}

// ---------- 造一个「新版本更新包」 ----------

const NEW_FILES: Record<string, string | Buffer> = {
  'app/dist/index.html': '<html>新版界面 v0.3.0</html>',
  'service/dist/main.js': '// 新版服务 0.3.0',
  'desktop/bin/SNCC.exe': Buffer.from([0x4d, 0x5a, 0x90, 0x00, 5, 6, 7, 8]),
  'desktop/bin/WebView2Loader.dll': Buffer.from([11, 12, 13]),
  'packaging/apply-update.ps1': fs.readFileSync(REAL_APPLY_SCRIPT),   // 应用脚本随包更新
  'update-sources.json': '{\n  "sources": []\n}\n',
};

function makeUpdateZip(opts: { version?: string; minFrom?: string } = {}): Buffer {
  const manifest = {
    format: 1,
    version: opts.version ?? NEWER,
    releasedAt: '2026-12-17',
    notes: ['演练包：修了些东西', '又修了些'],
    ...(opts.minFrom ? { minFrom: opts.minFrom } : {}),
    files: Object.entries(NEW_FILES).map(([p, data]) => ({ path: p, sha256: sha(data), size: Buffer.byteLength(data as string) })),
  };
  return makeTestZip([
    { name: 'update.json', data: JSON.stringify(manifest) },
    ...Object.entries(NEW_FILES).map(([name, data]) => ({ name, data })),
  ]);
}

/** 一个已经结束的进程号（演练时让应用脚本不用真的等软件退出） */
function makeDeadPid(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('cmd.exe', ['/c', 'exit'], { windowsHide: true, stdio: 'ignore' });
    child.on('exit', () => resolve(child.pid as number));
    child.on('error', reject);
  });
}

function makeController(inst: FakeInstall, extra: Partial<ConstructorParameters<typeof createUpdateController>[0]> = {}): UpdateController {
  return createUpdateController({
    currentVersion: CURRENT,
    installDir: inst.installDir,
    baseDir: inst.baseDir,
    autoCheckDelayMs: 0,
    findWindowPids: () => [],
    servicePid: 999999999,   // 由调用方覆盖
    scheduleExit: () => undefined,
    log: () => undefined,
    ...extra,
  });
}

async function waitForLog(baseDir: string, needle: string, timeoutMs = 90000): Promise<string> {
  const start = Date.now();
  for (;;) {
    let log = '';
    try {
      log = fs.readFileSync(path.join(baseDir, 'apply.log'), 'utf8');
    } catch {
      // 还没写出来
    }
    if (log.includes(needle)) return log;
    if (Date.now() - start > timeoutMs) throw new Error(`等 apply.log 里的「${needle}」超时。日志最后是：${log.slice(-600)}`);
    await sleep(400);
  }
}

const noBakLeft = (installDir: string): boolean =>
  !fs.readdirSync(installDir).some((n) => /\.bak-/.test(n));

describe('端到端演练：顺利更新', () => {
  it('暂存 → 重启并更新 → 新文件铺好、版本.txt 更新、.bak 清掉、实验文件没动', async () => {
    const inst = makeFakeInstall('ok');
    const deadPid = await makeDeadPid();
    const controller = makeController(inst, { servicePid: deadPid });

    // 1) 拖入更新包（走和界面同一条路：installFile 收 zip 路径，校验 + 暂存）
    const zipPath = path.join(inst.root, 'upload.zip');
    fs.writeFileSync(zipPath, makeUpdateZip());
    const status = await controller.installFile(zipPath);
    expect(status.readyVersion).toBe(NEWER);
    expect(fs.existsSync(path.join(inst.baseDir, 'pending', 'update.json'))).toBe(true);

    // 2) 重启并更新：应用脚本跑起来，软件这边（演练）直接当已经退出
    const applyStatus = controller.apply();
    expect(applyStatus.readyVersion).toBe(NEWER);

    // 3) 等应用脚本交卷
    const log = await waitForLog(inst.baseDir, 'RESULT OK');
    expect(log).toContain(`v${NEWER}`);

    // 4) 验收：新文件都在，内容是新的
    for (const [rel, data] of Object.entries(NEW_FILES)) {
      const file = path.join(inst.installDir, ...rel.split('/'));
      expect(fs.existsSync(file), rel).toBe(true);
      expect(sha256File(file)).toBe(sha(data));
    }
    // 旧版残留被清掉了（新目录是干净铺的）
    expect(fs.existsSync(path.join(inst.installDir, 'app', 'dist', 'OLD-MARKER.txt'))).toBe(false);
    // 版本.txt 是新的
    expect(fs.readFileSync(path.join(inst.installDir, '版本.txt'), 'utf8')).toContain(`v${NEWER}`);
    // .bak 备份清掉了；暂存收掉了；done.json 写了（下次启动拿它提示「已更新到」）
    expect(noBakLeft(inst.installDir)).toBe(true);
    expect(fs.existsSync(path.join(inst.baseDir, 'pending'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(inst.baseDir, 'done.json'), 'utf8'))).toMatchObject({ version: NEWER });
    // 软件文件夹外面的实验文件一根毫毛都没动
    expect(fs.readFileSync(path.join(inst.projectsDir, '流水灯.sncc.json'), 'utf8')).toBe('{"sncc":"1","project":{}}');
    // 下一次启动：控制器把 done.json 变成一句「已更新到」（只给一次）
    const next = makeController(inst, { servicePid: deadPid });
    const st1 = next.status();
    expect(st1.justUpdated).toBe(NEWER);
    expect(next.status().justUpdated).toBeNull();
  }, 120000);
});

describe('端到端演练：包被改过（哈希对不上）', () => {
  it('应用脚本核对时拦下、回滚，软件还是原来的版本', async () => {
    const inst = makeFakeInstall('badhash');
    const deadPid = await makeDeadPid();
    const controller = makeController(inst, { servicePid: deadPid });
    const zipPath = path.join(inst.root, 'upload.zip');
    fs.writeFileSync(zipPath, makeUpdateZip());
    expect((await controller.installFile(zipPath)).readyVersion).toBe(NEWER);

    // 暂存之后、应用之前，包里的一个文件被换掉了（模拟「下载完被人动过手脚」的最后一种可能）
    fs.writeFileSync(path.join(inst.baseDir, 'pending', 'app', 'dist', 'index.html'), '<html>被换过的内容</html>');

    controller.apply();
    const log = await waitForLog(inst.baseDir, 'RESULT FAILED');
    expect(log).toContain('SHA-256');

    // 回滚验收：所有文件还是旧版的字节；没有 .bak 残留；pending 留着（想再试一次也行）
    for (const [rel] of Object.entries(OLD_FILES)) {
      expect(sha256File(path.join(inst.installDir, ...rel.split('/')))).toBe(inst.oldHashes[rel]);
    }
    expect(fs.readFileSync(path.join(inst.installDir, '版本.txt'), 'utf8')).toContain(`v${CURRENT}`);
    expect(noBakLeft(inst.installDir)).toBe(true);
    expect(fs.existsSync(path.join(inst.baseDir, 'pending'))).toBe(true);
    // 实验文件没动
    expect(fs.readFileSync(path.join(inst.projectsDir, '流水灯.sncc.json'), 'utf8')).toBe('{"sncc":"1","project":{}}');
    // 下次启动：有失败日志 + pending 版本没变 → 提示一次「上次更新没成功」并把 pending 收走
    const next = makeController(inst, { servicePid: deadPid });
    const st = next.status();
    expect(st.lastFailure).toContain('恢复原样');
    expect(next.status().lastFailure).toBeNull();
    expect(fs.existsSync(path.join(inst.baseDir, 'pending'))).toBe(false);
  }, 120000);
});

describe('端到端演练：应用中途失败（有文件被别的程序占着）', () => {
  it('回滚：已换过的目录退回原样，软件完好', async () => {
    const inst = makeFakeInstall('lock');
    const deadPid = await makeDeadPid();
    const controller = makeController(inst, { servicePid: deadPid });
    const zipPath = path.join(inst.root, 'upload.zip');
    fs.writeFileSync(zipPath, makeUpdateZip());
    expect((await controller.installFile(zipPath)).readyVersion).toBe(NEWER);

    // 找一个进程把旧版 service\dist\main.js 独占打开（模拟杀毒 / 别的程序占着文件，目录改不了名）
    const target = path.join(inst.installDir, 'service', 'dist', 'main.js');
    const holder = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$fs=[IO.File]::Open('${target.replace(/'/g, "''")}','Open','Read','None'); Start-Sleep -Seconds 60; $fs.Close()`,
    ], { windowsHide: true, stdio: 'ignore' });
    try {
      await sleep(1500);   // 等它真的把文件抓住
      controller.apply();
      const log = await waitForLog(inst.baseDir, 'RESULT FAILED');
      expect(log).toContain('改不了名');
      // 先把占文件的演练进程收掉（只收自己启动的这一个，按 pid），再核对文件（不然自己也读不了）
      try {
        spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // 演练进程结束就算了
      }
      await sleep(500);
      // 回滚验收：先换过的 app / desktop 退回原样，service 根本没动
      for (const [rel] of Object.entries(OLD_FILES)) {
        expect(sha256File(path.join(inst.installDir, ...rel.split('/')))).toBe(inst.oldHashes[rel]);
      }
      expect(noBakLeft(inst.installDir)).toBe(true);
      expect(fs.readFileSync(path.join(inst.installDir, '版本.txt'), 'utf8')).toContain(`v${CURRENT}`);
      expect(fs.readFileSync(path.join(inst.projectsDir, '流水灯.sncc.json'), 'utf8')).toBe('{"sncc":"1","project":{}}');
    } finally {
      // 保险：不管断言结果如何都别把占文件的进程留给下一轮测试
      try {
        spawnSync('taskkill', ['/PID', String(holder.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // 已经死了
      }
    }
  }, 120000);
});

describe('端到端演练：包本身不好被拒在门外', () => {
  it('minFrom 挡住的包：说清要先装完整包，不暂存', async () => {
    const inst = makeFakeInstall('minfrom');
    const controller = makeController(inst, { servicePid: 4 });
    const zipPath = path.join(inst.root, 'upload.zip');
    fs.writeFileSync(zipPath, makeUpdateZip({ minFrom: '9.9.9' }));
    await expect(controller.installFile(zipPath)).rejects.toThrow(/完整包/);
    expect(fs.existsSync(path.join(inst.baseDir, 'pending'))).toBe(false);
    // 软件文件夹一个字节都没动
    for (const [rel] of Object.entries(OLD_FILES)) {
      expect(sha256File(path.join(inst.installDir, ...rel.split('/')))).toBe(inst.oldHashes[rel]);
    }
  });

  it('不是新版本的包拒绝（同版本 / 更旧）', async () => {
    const inst = makeFakeInstall('old');
    const controller = makeController(inst, { servicePid: 4 });
    const zipPath = path.join(inst.root, 'same.zip');
    fs.writeFileSync(zipPath, makeUpdateZip({ version: CURRENT }));
    await expect(controller.installFile(zipPath)).rejects.toThrow(/现在的版本/);
    const zipPath2 = path.join(inst.root, 'older.zip');
    fs.writeFileSync(zipPath2, makeUpdateZip({ version: '0.1.0' }));
    await expect(controller.installFile(zipPath2)).rejects.toThrow(/旧/);
  });
});
