#!/usr/bin/env node
/**
 * 编安装程序：releases\<版本目录>\芯工坊SNCC-<版本>-安装.exe
 * 老师拿到的是这一个文件：双击 → 选装到哪 → 装 → 桌面出图标。不要管理员。
 * 它身上带着完整包的 zip（就是 scripts\release.mjs 出的那份，所以装进去的文件和压缩包里的逐字节一样）、
 * 一份很小的卸载程序（同一个源码加 /define:UNINSTALLER 编的）和图标。源码在 installer\（Setup.cs 引擎、WizardForm.cs 窗口）。
 *
 * 用法（工程根目录，先出好完整包）：
 *   node scripts\build-installer.mjs --ver-dir v0.4.5
 * 产物旁边不生成别的；中间文件在 build\installer\（VersionInfo、卸载程序），可以随手删。
 * 编完先在本机试装一遍再发。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const verDir = opt('--ver-dir', '');
if (!verDir) {
  console.log('用法：node scripts\\build-installer.mjs --ver-dir <版本目录名，比如 v0.4.5>');
  process.exit(2);
}
const version = /const VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'service/src/main.ts'), 'utf8'))[1];
const parts = version.split('.').map(Number);
if (parts.length > 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 65534)) {
  console.log(`版本号 ${version} 不能写成 0.0.0.0 这种形式（文件属性里要用）`);
  process.exit(2);
}
const asmVersion = [...parts, 0, 0, 0, 0].slice(0, 4).join('.');

const outDir = path.join(root, 'releases', verDir);
const zipPath = path.join(outDir, `芯工坊_SNCC-v${version}.zip`);
if (!fs.existsSync(zipPath)) {
  console.log(`找不到完整包 ${zipPath}：先跑 node scripts\\release.mjs --out releases\\${verDir}`);
  process.exit(1);
}
const work = path.join(root, 'build', 'installer');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const csc = ['Framework64', 'Framework']
  .map((d) => path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', d, 'v4.0.30319', 'csc.exe'))
  .find((p) => fs.existsSync(p));
if (!csc) {
  console.log('没找到系统自带的 C# 编译器（csc.exe）');
  process.exit(1);
}

// 版本信息：csc 不指定编码时按系统代码页读源文件，带 BOM 的 UTF-8 它一定认对，所以这里生成的文件带 BOM
const versionInfo = (title, guid) => {
  const text = [
    'using System.Reflection;',
    '[assembly: AssemblyTitle("' + title + '")]',
    '[assembly: AssemblyDescription("' + title + '")]',
    '[assembly: AssemblyProduct("芯工坊 SNCC")]',
    '[assembly: AssemblyCompany("芯工坊")]',
    '[assembly: AssemblyCopyright("© 2026 SNCC")]',
    `[assembly: AssemblyVersion("${asmVersion}")]`,
    `[assembly: AssemblyFileVersion("${asmVersion}")]`,
    '[assembly: System.Runtime.InteropServices.ComVisible(false)]',
    `[assembly: System.Runtime.InteropServices.Guid("${guid}")]`,
    '',
    // 程序集特性必须排在这个文件里所有别的定义前面，所以这个类放在最后
    'internal static class BuildInfo { public const string Version = "' + version + '"; }',
    '',
  ].join('\r\n');
  const file = path.join(work, title.includes('卸载') ? 'VersionInfo-uninstall.cs' : 'VersionInfo-install.cs');
  fs.writeFileSync(file, '\ufeff' + text, 'utf8');
  return file;
};
const infoInstall = versionInfo('芯工坊 SNCC 安装程序', '7c4a1e5f-3b2d-4e8a-9c60-d15cc0000003');
const infoUninstall = versionInfo('芯工坊 SNCC 卸载程序', '7c4a1e5f-3b2d-4e8a-9c60-d15cc0000004');

// csc 的规矩：/target、/out、/resource 这些选项必须排在源文件名前面
const options = [
  '-nologo', '-target:winexe', '-platform:anycpu', '-optimize+',
  `-win32icon:${path.join(root, 'desktop', 'sncc.ico')}`,
  `-win32manifest:${path.join(root, 'installer', 'app.manifest')}`,
  '-r:System.dll', '-r:System.Core.dll', '-r:System.Drawing.dll', '-r:System.Windows.Forms.dll', '-r:System.IO.Compression.dll',
  `-resource:${path.join(root, 'desktop', 'sncc.ico')},sncc.ico`,
];
const sources = [path.join(root, 'installer', 'Setup.cs'), path.join(root, 'installer', 'WizardForm.cs')];
const run = (label, extraOptions, extraSources, out) => {
  const t0 = Date.now();
  const r = spawnSync(csc, [...options, ...extraOptions, `-out:${out}`, ...sources, ...extraSources], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const out2 = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) {
    console.log(`${label}：编译失败（csc 退出码 ${r.status}）\n${out2}`);
    process.exit(1);
  }
  // csc 只在有警告 / 提示时输出；CS2008 之类的小提示也打出来看一眼，别让它一直带着
  if (out2) console.log(`${label}：csc 有话说\n${out2}`);
  const size = fs.statSync(out).size;
  console.log(`${label}：${out}  ${(size / 1e6).toFixed(1)} MB  ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
  return out;
};

// 1) 卸载程序（不带完整包，所以很小）
const uninstallExe = run('卸载程序', ['-define:UNINSTALLER'], [infoUninstall], path.join(work, 'uninstall.exe'));

// 2) 安装程序：完整包的 zip 和卸载程序都装进它身上
const installerExe = run(
  '安装程序',
  [`-resource:${zipPath},payload.zip`, `-resource:${uninstallExe},uninstall.exe`],
  [infoInstall],
  path.join(outDir, `芯工坊SNCC-${version}-安装.exe`),
);

const sha = crypto.createHash('sha256').update(fs.readFileSync(installerExe)).digest('hex');
console.log(`完整包：${zipPath}  ${(fs.statSync(zipPath).size / 1e6).toFixed(1)} MB`);
console.log(`安装程序：${installerExe}`);
console.log(`SHA-256：${sha}`);
