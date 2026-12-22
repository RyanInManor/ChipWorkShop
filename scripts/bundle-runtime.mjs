#!/usr/bin/env node
/**
 * SNCC 离线运行时打包：把 Node 和 SDCC 复制进工程目录，让软件在一台
 * 没装 Node、没装 PlatformIO 的 Windows 电脑上解压就能用。
 *
 *   node scripts/bundle-runtime.mjs            复制（已存在且版本一致就跳过）
 *   node scripts/bundle-runtime.mjs --check    只检查、不复制（退出码 0 = 打包就绪）
 *   node scripts/bundle-runtime.mjs --force    不看版本，重新复制一遍
 *   node scripts/bundle-runtime.mjs --full     连 SDCC 的 non-free 也复制（默认不打，见下）
 *
 * 只复制、不删除源。复制时把自己降到低优先级，别抢人前台的机器。
 *
 * 为什么默认不复制 non-free：toolchain-sdcc 的 non-free/ 是 PIC（另一族单片机）
 * 专用的头文件和库，SDCC 自带的说明（README.txt）明说它们许可证与 GPL 不兼容、
 * 不可再分发；SNCC 只编 8051（-mmcs51），完全用不到，占 153MB。要连它一起打
 * 只为做完整镜像的话用 --full。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const flags = new Set(process.argv.slice(2));
const CHECK = flags.has('--check');
const FORCE = flags.has('--force');
const FULL = flags.has('--full');

try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  /* 有些系统不让降级，忽略 */
}

const root = path.resolve(import.meta.dirname, '..');
const nodeDir = path.join(root, 'tools', 'node');
const sdccDir = path.join(root, 'tools', 'sdcc');
const failures = [];

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function mb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 目录总字节数和文件数（自己的 tools/ 目录，很小，直着走） */
function dirStats(dir) {
  let bytes = 0;
  let files = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        bytes += fs.statSync(p).size;
        files++;
      }
    }
  };
  if (isDir(dir)) walk(dir);
  return { bytes, files };
}

/** 递归复制目录内容（不跟随符号链接；目标不存在就建） */
function copyTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const s = path.join(srcDir, e.name);
    const d = path.join(destDir, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

/** 版本元信息：一个文件存在且内容一致才算同一版（工具链用 package.json 的版本号） */
function readJsonVersion(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

function runCapture(exe, argv) {
  try {
    const r = spawnSync(exe, argv, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  } catch {
    return '';
  }
}

/* ---------- 1) Node ---------- */

function findSourceNode() {
  const candidates = [
    process.env.SNCC_NODE_SRC,
    process.execPath, // 正在跑本脚本的那个 node.exe，通常就是要打的那个
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'nodejs', 'node.exe'),
  ].filter(Boolean);
  return candidates.find((p) => isFile(p)) ?? null;
}

function nodeVersion(exe) {
  const out = runCapture(exe, ['--version']);
  const m = /^v(\d+\.\d+\.\d+)/m.exec(out);
  return m ? m[1] : null;
}

function bundleNode() {
  const src = findSourceNode();
  if (!src) {
    failures.push('没找到本机的 node.exe（找过环境变量 SNCC_NODE_SRC、当前运行的 node、Program Files）。装好 Node.js 再跑本脚本。');
    return 0;
  }
  const ver = nodeVersion(src);
  if (!ver) {
    failures.push(`本机 node.exe 跑不起来：${src}`);
    return 0;
  }
  const destExe = path.join(nodeDir, 'node.exe');
  const destVer = isFile(destExe) ? nodeVersion(destExe) : null;
  if (!FORCE && destVer === ver) {
    console.log(`[1/2] Node 已在包里且版本一致，跳过：tools\\node\\node.exe（v${destVer}）`);
    return fs.statSync(destExe).size;
  }
  if (CHECK) {
    failures.push(`还没打包 Node（包里${destVer ? `是 v${destVer}，需要 v${ver}` : '没有 tools\\node\\node.exe'}）。跑 node scripts/bundle-runtime.mjs 复制进去。`);
    return 0;
  }
  console.log(`[1/2] 复制 Node：${src}（v${ver}，${mb(fs.statSync(src).size)}）→ tools\\node\\${destVer ? `（包里是 v${destVer}，更新）` : ''}`);
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.copyFileSync(src, destExe);
  const copied = nodeVersion(destExe);
  if (copied !== ver) {
    failures.push(`复制完的 tools\\node\\node.exe 跑不出 v${ver}（实际：${copied || '没输出'}），可能杀毒软件拦了，重跑本脚本或手动复制一次。`);
    return 0;
  }
  console.log(`      完成，复制后验证能跑：v${copied}`);
  return fs.statSync(destExe).size;
}

/* ---------- 2) SDCC ---------- */

const SDCC_DIRS = ['bin', 'include', 'lib']; // mcs51 编译要用的三件套
const SDCC_FILES = ['COPYING.txt', 'COPYING3.txt', 'README.txt', 'package.json'];

function findSourceSdcc() {
  const candidates = [
    process.env.SNCC_SDCC_SRC,
    path.join(process.env.USERPROFILE ?? '', '.platformio', 'packages', 'toolchain-sdcc'),
  ].filter(Boolean);
  return candidates.find((p) => isFile(path.join(p, 'bin', 'sdcc.exe'))) ?? null;
}

function bundleSdcc() {
  const src = findSourceSdcc();
  if (!src) {
    failures.push('没找到 SDCC 工具链（找过环境变量 SNCC_SDCC_SRC、%USERPROFILE%\\.platformio\\packages\\toolchain-sdcc）。装好 PlatformIO 或设 SNCC_SDCC_SRC 再跑本脚本。');
    return 0;
  }
  const srcVer = readJsonVersion(path.join(src, 'package.json'));
  const destExe = path.join(sdccDir, 'bin', 'sdcc.exe');
  const destVer = isFile(destExe) ? readJsonVersion(path.join(sdccDir, 'package.json')) : null;
  if (!FORCE && destVer && destVer === srcVer) {
    console.log(`[2/2] SDCC 已在包里且版本一致，跳过：tools\\sdcc\\（${srcVer}）`);
    const stats = dirStats(sdccDir);
    if (!FULL && isDir(path.join(src, 'non-free'))) {
      console.log(`      （源里的 non-free ${mb(dirStats(path.join(src, 'non-free')).bytes)} 始终不复制：PIC 专用且不可再分发；--full 可强制复制）`);
    }
    return stats.bytes;
  }
  if (CHECK) {
    failures.push(`还没打包 SDCC（包里${destVer ? `是 ${destVer}，需要 ${srcVer}` : '没有 tools\\sdcc\\bin\\sdcc.exe'}）。跑 node scripts/bundle-runtime.mjs 复制进去。`);
    return 0;
  }
  console.log(`[2/2] 复制 SDCC：${src}（${srcVer ?? '版本未知'}）→ tools\\sdcc\\${destVer ? `（包里是 ${destVer}，更新）` : ''}`);
  // 版本不同就整个换掉，避免新旧混着的半截包；只动 tools/sdcc，源目录绝不碰
  fs.rmSync(sdccDir, { recursive: true, force: true });
  for (const d of SDCC_DIRS) copyTree(path.join(src, d), path.join(sdccDir, d));
  for (const f of SDCC_FILES) {
    if (isFile(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(sdccDir, f));
  }
  if (FULL && isDir(path.join(src, 'non-free'))) {
    copyTree(path.join(src, 'non-free'), path.join(sdccDir, 'non-free'));
    console.log('      --full：non-free（不可再分发，仅本机自用）也复制了');
  }
  if (!isFile(destExe)) {
    failures.push('复制完 tools\\sdcc\\bin\\sdcc.exe 不在，重跑本脚本再试。');
    return 0;
  }
  const stats = dirStats(sdccDir);
  console.log(`      完成（${mb(stats.bytes)}，${stats.files} 个文件）`);
  if (!FULL && isDir(path.join(src, 'non-free'))) {
    console.log(`      （non-free ${mb(dirStats(path.join(src, 'non-free')).bytes)} 未复制：PIC 专用且不可再分发；--full 可强制复制）`);
  }
  return stats.bytes;
}

/* ---------- 主流程 ---------- */

const checkOnly = CHECK ? '（--check：只检查）' : '';
console.log(`SNCC 离线运行时打包${checkOnly}`);
console.log(`工程根：${root}`);
const nodeBytes = bundleNode();
const sdccBytes = bundleSdcc();

if (failures.length) {
  console.log('');
  for (const f of failures) console.log(`缺：${f}`);
  process.exit(1);
}
const total = nodeBytes + sdccBytes;
console.log('');
console.log(nodeBytes && sdccBytes ? `打包内容合计约 ${mb(total)}（node ${mb(nodeBytes)} + sdcc ${mb(sdccBytes)}）` : `tools/ 里现有内容合计约 ${mb(total)}`);
if (!CHECK) console.log('源目录只读未动。目标机器上不再需要装 Node 或 PlatformIO。');
process.exit(0);
