#!/usr/bin/env node
/**
 * SNCC 自检：这个软件包离线运行需要的零件都在不在、能不能用。
 * 只用 Node 标准库，任何一台机器上都能用包里的 node 跑：
 *   tools\node\node.exe tools\self-check.mjs
 * 必需项缺失时退出码非 0，最后一行用中文说明缺什么、怎么补。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 真编一个程序要花几秒 CPU，把自己降到低优先级，别抢人前台的机器
try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  /* 有些系统不让降级，忽略 */
}

const root = path.resolve(import.meta.dirname, '..');
const rows = []; // { item, ok: 'pass'|'warn'|'fail', detail, fix? }
const MB = 1024 * 1024;

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
function fileSize(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}
function runCapture(exe, argv, opts = {}) {
  try {
    const r = spawnSync(exe, argv, { encoding: 'utf8', windowsHide: true, timeout: opts.timeout ?? 15000, ...opts });
    return { out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), status: r.status, error: r.error };
  } catch (e) {
    return { out: '', status: null, error: e };
  }
}

/* ---------- 1. 界面与服务的产物 ---------- */

function checkDist() {
  const indexHtml = path.join(root, 'app', 'dist', 'index.html');
  rows.push(
    isFile(indexHtml)
      ? { item: 'app/dist/index.html', ok: 'pass', detail: `${(fileSize(indexHtml) / 1024).toFixed(1)} KB` }
      : { item: 'app/dist/index.html', ok: 'fail', detail: '不在', fix: '在装了 Node 的开发机上跑 node scripts/build.mjs 打包界面，把 app/dist 一起带走' },
  );
  const mainJs = path.join(root, 'service', 'dist', 'main.js');
  rows.push(
    isFile(mainJs)
      ? { item: 'service/dist/main.js', ok: 'pass', detail: `${(fileSize(mainJs) / 1024).toFixed(1)} KB（esbuild 单文件，只依赖 node 内置模块）` }
      : { item: 'service/dist/main.js', ok: 'fail', detail: '不在', fix: '在装了 Node 的开发机上跑 node scripts/build.mjs 打包服务，把 service/dist 一起带走' },
  );
}

/* ---------- 2. 包里的 node.exe ---------- */

function checkNode() {
  const exe = path.join(root, 'tools', 'node', 'node.exe');
  if (!isFile(exe)) {
    rows.push({ item: 'tools/node/node.exe', ok: 'fail', detail: '不在', fix: '在开发机上跑 node scripts/bundle-runtime.mjs 把本机 Node 复制进来' });
    return;
  }
  const r = runCapture(exe, ['--version']);
  const m = /^v(\d+\.\d+\.\d+)/m.exec(r.out);
  if (m) rows.push({ item: 'tools/node/node.exe', ok: 'pass', detail: `v${m[1]}，${(fileSize(exe) / MB).toFixed(1)} MB，能跑` });
  else rows.push({ item: 'tools/node/node.exe', ok: 'fail', detail: '跑不起来（--version 没有输出）', fix: '重跑 node scripts/bundle-runtime.mjs，或手动复制一份 node.exe 过来' });
}

/* ---------- 3. SDCC：真编一个最小程序 ---------- */

const SDCC_FLAGS = ['-mmcs51', '--std-sdcc99', '--iram-size', '256', '--code-size', '8192', '--disable-warning', '182'];
const MIN_MAIN = ['char add(char a, char b) { return a + b; }', 'void main(void) { volatile char x = add(2, 3); (void)x; }', ''].join('\n');

function findSdccBin() {
  const candidates = [
    process.env.SNCC_SDCC_BIN,
    path.join(root, 'tools', 'sdcc', 'bin'),
    path.join(process.env.USERPROFILE ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin'),
  ].filter(Boolean);
  for (const d of candidates) if (isFile(path.join(d, 'sdcc.exe'))) return d;
  const hit = runCapture('where', ['sdcc']).out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  return hit ? path.dirname(hit) : null;
}

/* SDCC 自己的目录路径里有空格时，它找不到自己的子工具（软件包解压出来就叫「芯工坊 SNCC」，照默认名字解压就会中招）。
   和本机服务（service/src/toolchain.ts 的 spaceFreeSdccBin）同一个办法、同一个位置：
   在 %ProgramData%\SNCC\<这个安装的哈希>\sdcc 建一个不带空格的目录联接，从那儿去调。 */
function spaceFreeSdccBin(binDir) {
  if (!/\s/.test(binDir)) return binDir;
  const linkRoot = process.env.SNCC_SDCC_LINK_DIR ?? (process.env.ProgramData ? path.join(process.env.ProgramData, 'SNCC') : '');
  if (!linkRoot) return binDir;
  try {
    const real = path.resolve(binDir);
    const linkDir = path.join(linkRoot, crypto.createHash('sha1').update(real.toLowerCase()).digest('hex').slice(0, 12), 'sdcc');
    const linkBin = path.join(linkDir, 'bin');
    if (!isFile(path.join(linkBin, 'sdcc.exe'))) {
      // 旧联接指的东西已经不在了：只摘掉联接本身（unlink 碰不到它指向的真目录），再重建
      try {
        fs.unlinkSync(linkDir);
      } catch {
        /* 没有旧联接 */
      }
      fs.mkdirSync(path.dirname(linkDir), { recursive: true });
      fs.symlinkSync(path.dirname(real), linkDir, 'junction');
    }
    return !/\s/.test(linkBin) && isFile(path.join(linkBin, 'sdcc.exe')) ? linkBin : binDir;
  } catch {
    return binDir;
  }
}

function checkSdcc() {
  const label = 'SDCC 编译（真编最小程序）';
  const found = findSdccBin();
  if (!found) {
    rows.push({ item: label, ok: 'fail', detail: '没找到 sdcc.exe', fix: '跑 node scripts/bundle-runtime.mjs 把 SDCC 复制进 tools/sdcc' });
    return;
  }
  const binDir = spaceFreeSdccBin(found);
  if (binDir === found && /\s/.test(found)) {
    rows.push({ item: label, ok: 'fail', detail: `编译器的路径里有空格，用不了：${found}`, fix: '把「芯工坊 SNCC」文件夹挪到一个路径里没有空格的地方（比如 D:\\sncc\\）再试' });
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-selfcheck-'));
  try {
    fs.writeFileSync(path.join(tmp, 'main.c'), MIN_MAIN, 'utf8');
    // 和 service 一样：bin 目录要进子进程 PATH（sdcpp 靠它找 cc1），cwd 给独立目录（产物写到当前目录）
    const env = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = runCapture(path.join(binDir, 'sdcc.exe'), [...SDCC_FLAGS, 'main.c'], { cwd: tmp, env, timeout: 120000 });
    const ihx = path.join(tmp, 'main.ihx');
    if (r.status !== 0 || !isFile(ihx)) {
      const errLine = r.out.split(/\r?\n/).find(Boolean) ?? '没有输出';
      rows.push({ item: label, ok: 'fail', detail: `编译失败：${errLine.slice(0, 120)}`, fix: `sdcc.exe 在 ${binDir}，但编译没过；重跑 node scripts/bundle-runtime.mjs 换一份完整的工具链` });
      return;
    }
    const packed = runCapture(path.join(binDir, 'packihx.exe'), ['main.ihx'], { cwd: tmp, env, timeout: 30000 });
    const hexLines = packed.out.split(/\r?\n/).filter((l) => /^:[0-9A-Fa-f]+$/.test(l));
    if (!hexLines.length) {
      rows.push({ item: label, ok: 'fail', detail: '编译出了 .ihx，但 packihx 整理 HEX 失败（界面下载的 HEX 会不可用）', fix: `检查 ${binDir}\\packihx.exe 是否完整；重跑 node scripts/bundle-runtime.mjs` });
      return;
    }
    const verOut = runCapture(path.join(binDir, 'sdcc.exe'), ['--version'], { env }).out;
    const v = /\b(\d+\.\d+\.\d+)\s+#\d+/.exec(verOut)?.[1] ?? '版本未知';
    rows.push({ item: label, ok: 'pass', detail: `通过（SDCC ${v}，HEX ${hexLines.length} 行）；编译器位置：${binDir}` });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* ---------- 4. 内置风景包 / 音乐（缺了能降级，不算失败） ---------- */

function checkScenery() {
  const dir = path.join(root, 'assets', 'scenery', 'pack');
  let n = 0;
  try {
    n = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).length;
  } catch {
    /* 目录不在按 0 张算 */
  }
  rows.push(
    n > 0
      ? { item: '内置风景包 assets/scenery/pack', ok: 'pass', detail: `${n} 张` }
      : { item: '内置风景包 assets/scenery/pack', ok: 'warn', detail: '0 张（可选）', fix: '断网时风景退回上次缓存；补齐图片包后此项自动通过' },
  );
}

function checkMusic() {
  const pl = path.join(root, 'music', 'playlist.json');
  if (!isFile(pl)) {
    rows.push({ item: 'music/playlist.json', ok: 'warn', detail: '0 首（可选）', fix: '把曲目按 sncc-<编号>.mp3 放进 music/ 并写 playlist.json；没有音乐不影响其余功能' });
    return;
  }
  let n = 0;
  try {
    n = JSON.parse(fs.readFileSync(pl, 'utf8')).tracks?.length ?? 0;
  } catch {
    rows.push({ item: 'music/playlist.json', ok: 'warn', detail: '存在但读不出来（JSON 坏了）', fix: '检查 music/playlist.json 内容' });
    return;
  }
  rows.push({ item: 'music/playlist.json', ok: 'pass', detail: `${n} 首` });
}

/* ---------- 5. stcgal 烧录工具（可选） ---------- */

function checkStcgal() {
  // 顺序和 service 的 findStcgal()（toolchain.ts）一模一样：环境变量 → 自带的 tools\python → where stcgal → python/py。
  // 以前漏了自带的那一份：没装 Python 的学生电脑上，烧录其实能用，自检却报“stcgal 不在”（12-16 审核）
  const bundledPy = path.join(root, 'tools', 'python', 'python.exe');
  const fromEnv = process.env.SNCC_STCGAL;
  const tryRun = (cmd) => {
    const r = runCapture(cmd[0], [...cmd.slice(1), '--version']);
    const m = /\b(\d+(?:\.\d+)+[^\s]*)/.exec(r.out);
    return m ? m[1] : null;
  };
  const candidates = [];
  if (fromEnv && isFile(fromEnv)) candidates.push({ cmd: [fromEnv], how: fromEnv });
  if (isFile(bundledPy)) candidates.push({ cmd: [bundledPy, '-m', 'stcgal'], how: '软件自带' });
  const exe = runCapture('where', ['stcgal']).out.split(/\r?\n/).map((s) => s.trim()).find((s) => s && isFile(s));
  if (exe) candidates.push({ cmd: [exe], how: exe });
  candidates.push({ cmd: ['python', '-m', 'stcgal'], how: '用 python 运行' }, { cmd: ['py', '-3', '-m', 'stcgal'], how: '用 py 运行' });
  let found = null;
  for (const c of candidates) {
    const v = tryRun(c.cmd);
    if (v) {
      found = { detail: `在，v${v}（${c.how}）` };
      break;
    }
  }
  if (found) {
    rows.push({ item: 'stcgal 烧录工具（可选）', ok: 'pass', detail: found.detail });
  } else {
    rows.push({
      item: 'stcgal 烧录工具（可选）',
      ok: 'warn',
      detail: '不在（可选：只有烧录真板子才需要，编译和仿真不受影响）',
      fix: '它本来随软件自带（tools\\python 文件夹）；拷贝不全的话重新解压完整的 SNCC 文件夹',
    });
  }
  if (isFile(bundledPy)) rows.push({ item: '自带烧录运行时 tools/python', ok: 'pass', detail: '在' });
}

/* ---------- 6. Edge / WebView2（显示窗口用，二选一即可） ---------- */

function regValue(key, valueName) {
  const r = runCapture('reg', ['query', key, '/v', valueName]);
  if (r.status !== 0) return null;
  const m = new RegExp(`${valueName}\\s+REG_SZ\\s+(.+)`).exec(r.out);
  return m ? m[1].trim() : null;
}

function checkBrowsers() {
  const appPaths = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
  ];
  const edgeFiles = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  let edge = appPaths.map((k) => regValue(k, '')).find(Boolean) ?? edgeFiles.find(isFile) ?? null;

  const wv2Keys = [
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4E5}',
    'HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4E5}',
  ];
  let wv2 = wv2Keys.map((k) => regValue(k, 'pv')).find(Boolean) ?? null;
  if (!wv2) {
    // 点名位置兜底：EdgeWebView 的安装目录下按版本号一层
    const base = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'EdgeWebView', 'Application');
    try {
      for (const d of fs.readdirSync(base)) {
        if (isFile(path.join(base, d, 'msedgewebview2.exe'))) {
          wv2 = d;
          break;
        }
      }
    } catch {
      /* 目录不在就没有 */
    }
  }

  if (edge) rows.push({ item: 'Edge 浏览器', ok: 'pass', detail: String(edge) });
  else rows.push({ item: 'Edge 浏览器', ok: 'warn', detail: '常见位置没找到', fix: 'Win10/11 一般自带；没有也不影响 WebView2 方式' });
  if (wv2) rows.push({ item: 'WebView2 运行时', ok: 'pass', detail: `版本 ${wv2}` });
  else rows.push({ item: 'WebView2 运行时', ok: 'warn', detail: '注册表和常见位置没找到', fix: '从微软官网装“WebView2 Runtime”，或装好 Edge 后会自带' });

  const have = (edge || wv2) !== null;
  if (!have) {
    rows.push({
      item: '显示窗口（Edge 或 WebView2 至少一个）',
      ok: 'fail',
      detail: '两个都没有，软件没有地方显示界面',
      fix: '装 Microsoft Edge，或从微软官网装“WebView2 Runtime”，装完重跑本自检',
    });
  }
}

/* ---------- 主流程 ---------- */

checkDist();
checkNode();
checkSdcc();
checkScenery();
checkMusic();
checkStcgal();
checkBrowsers();

const pad = (s, w) => {
  // 中文按 2 列宽算，尽量对齐
  let width = 0;
  for (const ch of s) width += ch.charCodeAt(0) > 0xff ? 2 : 1;
  return s + ' '.repeat(Math.max(1, w - width));
};
const mark = { pass: '通过', warn: '提示', fail: '缺' };
console.log(`SNCC 自检（离线就绪检查）  ${new Date().toLocaleString('sv-SE')}`);
console.log(`工程根：${root}`);
console.log('');
for (const r of rows) console.log(`${pad(r.item, 44)}${pad(mark[r.ok], 6)}${r.detail}`);
const fails = rows.filter((r) => r.ok === 'fail');
const warns = rows.filter((r) => r.ok === 'warn');
if (fails.length) {
  console.log('');
  console.log('还缺以下必需项：');
  for (const f of fails) console.log(`- ${f.item}：${f.fix ?? ''}`);
  console.log('补齐后重跑本自检：tools\\node\\node.exe tools\\self-check.mjs');
  process.exit(1);
}
console.log('');
console.log(`必需项齐全，可以离线运行。${warns.length ? `另有 ${warns.length} 项可选项缺失（见上表“提示”行，不影响编译 / 仿真 / 看风景 / 放音乐的主功能）。` : ''}`);
process.exit(0);
