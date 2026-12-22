#!/usr/bin/env node
/**
 * 打发行包：把能发给同学的文件按白名单收进一个文件夹，再压成 zip。做两种：
 *   完整包  「芯工坊 SNCC」—— 运行环境（Node / SDCC / Python）、界面、风景全带，给第一次装的人（不带音乐约 77MB，带约 175MB）
 *   更新包  「芯工坊 SNCC 更新包」—— 界面、服务、桌面窗口、升级和应用脚本，外加 music\（播放表 + 它点名的曲子），发群里用
 * 音乐分两层（2026-12-18 定）：music\ = 可以随包发的曲子（许可允许随软件发的人写的曲子，署名表 CREDITS.md 跟着发）；
 *   music-local\ = 本机私有的曲子（自己买的原声带、学生自己的歌），**更新包从不带**；完整包例外只带一个
 *   空的 music-local\ 文件夹和一份「把音乐放这里.txt」（Q40：学生的歌放这里）。出包前把暂存目录扫一遍，
 *   路径里带 music-local 就直接停下（见 assertNoPrivateMusic，唯一放行的就是那份说明）。
 * 不进包的：work\、node_modules\、build\（日志和缓存）、源码、测试。实验文件在同学的「文档\芯工坊\实验」里，和包无关。
 *
 * 更新相关（U1，详见 docs/UPDATE.md）：
 *   - 更新包和完整包里都带 update.json（版本 + 逐文件 SHA-256 清单）——软件装包前/装包时逐个核对；
 *   - 都带 packaging\apply-update.ps1（软件里点「重启并更新」时用的应用脚本）和 update-sources.json（更新源配置）；
 *   - 压完 zip 另外生成 latest.json（版本、说明、包字节数、SHA-256，下载地址留 <下载地址> 占位符），
 *     发到网上时把占位符改成真实地址再上传；
 *   - 更新说明来自 releases/notes.md（按版本一节；没有这一节就拒绝出更新包）。
 *
 * 用法（在工程根目录）：node scripts/release.mjs [--out <输出目录>] [--only full|update] [--no-zip] [--no-music]
 *   --no-music  两种包都不带 music 文件夹（曲子还没定下来的时候用）
 * 打包前先自己把三样编好：node scripts/build.mjs app / node scripts/build.mjs service / desktop\build.ps1。
 * 版本号取 service/src/main.ts 里的 VERSION（打包时它应该已经编进 service\dist）。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotesMd } from './notes-parse.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const only = opt('--only', 'both');
if (!['both', 'full', 'update'].includes(only)) {
  console.log('--only 只能是 full、update 或 both');
  process.exit(2);
}
const outDir = path.resolve(opt('--out', path.join(root, 'build', 'release')));
const makeZip = !args.includes('--no-zip');
const noMusic = args.includes('--no-music'); // 完整包和更新包都不带 music（见 buildFull / buildUpdate）
const PRODUCT = '芯工坊 SNCC';

const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const versionOf = () => {
  const m = /const VERSION = '([^']+)'/.exec(readText('service/src/main.ts'));
  if (!m) throw new Error('没在 service/src/main.ts 里找到 VERSION');
  return m[1];
};
const version = versionOf();

// ---------- 开工前先查：该有的东西在不在 ----------

const need = [
  'app/dist/index.html',
  'service/dist/main.js',
  'desktop/bin/SNCC.exe',
  'desktop/bin/WebView2Loader.dll',
  // 最外层的图标（启动器，desktop\build-launcher.ps1 编出来的）和收在「更多」里的两个备用脚本
  'desktop/launcher/Launcher.exe',
  'packaging/更多/启动 芯工坊.bat',
  'packaging/更多/创建桌面快捷方式.bat',
  'packaging/使用说明.txt',
  'packaging/升级.bat',
  'packaging/apply-update.ps1',
  'assets/scenery/pack/index.json',
  'music/playlist.json',
];
const fullOnly = ['tools/node/node.exe', 'tools/sdcc/bin/sdcc.exe', 'tools/python/python.exe', 'tools/self-check.mjs'];
if (only !== 'update') need.push(...fullOnly);
const missing = need.filter((rel) => !fs.existsSync(path.join(root, rel)));
if (missing.length) {
  console.log('缺这些文件，先去编 / 去 ready：');
  for (const m of missing) console.log('  ' + m);
  process.exit(1);
}
// 版本号要已经编进服务（不然发出去的还是上一版的服务）
if (!readText('service/dist/main.js').includes(version)) {
  console.log(`service/dist/main.js 里找不到版本号 ${version}：先跑一次 node scripts/build.mjs service`);
  process.exit(1);
}
const playlist = JSON.parse(readText('music/playlist.json'));
const lostTracks = (playlist.tracks ?? []).filter((t) => !fs.existsSync(path.join(root, 'music', path.basename(t.src ?? ''))));
if (lostTracks.length) {
  console.log('播放表里有曲子的文件不在：' + lostTracks.map((t) => t.id).join(', '));
  process.exit(1);
}
// ★私有曲子还没挪走，就不许出带音乐的包（12-18 晚 R6 复核）：music\report.md 是私有曲子的开发记录，
// 把它和私有曲子一起挪到 music-local\ 以后，这里就没有它了。它还在，说明 music\ 里仍是开发者自己的曲子，
// 这时候出包会把它们发出去。--no-music 的两种包都不带 music 文件夹，不受这条限制。
if (!noMusic && fs.existsSync(path.join(root, 'music', 'report.md'))) {
  console.log('停下：music\\report.md 还在——music\\ 里现在是你自己的曲子（还没挪到 music-local\\），不能随包发出去。');
  console.log('  ① 先把私有曲子挪到 music-local\\，music\\ 就是能发出去的那一层了；');
  console.log('  ② 或者出包时带 --no-music（完整包和更新包都不带 music 文件夹）。');
  process.exit(1);
}
// 曲子的出处不进软件（老师也会看到）：播放表里不该再有 game 字段
if ((playlist.tracks ?? []).some((t) => t && Object.hasOwn(t, 'game'))) {
  console.log('播放表里还有 game 字段（曲子的出处）：先跑 work\\m2\\strip_sources.py --playlist');
  process.exit(1);
}

// ---------- 拷贝 ----------

const stageRoot = path.join(outDir, '_stage');
const fullStage = path.join(stageRoot, PRODUCT);
const updStage = path.join(stageRoot, PRODUCT + ' 更新包');

/**
 * 不要的零碎：调试符号、目标文件、日志、Python 缓存（.lib 是 SDCC 的库文件，要留），
 * 以及换桌面程序时留下的旧程序备份（SNCC.exe.old-日期）——12-17 发包前拿包内实测一查，三份旧备份被打进了完整包和更新包。
 */
const keep = (src) => !/\.(pdb|ilk|obj|exp|tlog|log)$/i.test(src) && !/[\\/]__pycache__([\\/]|$)/.test(src) && !/\.(old|bak)-\d/i.test(src);
const toCrlf = (text) => text.replace(/\r?\n/g, '\r\n');
const copyTree = (rel, stage, destRel = rel, extra = null) => {
  const from = path.join(root, rel);
  const to = path.join(stage, destRel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: (src) => keep(src) && (!extra || extra(src)) });
};
const copyText = (rel, stage, destName) => {
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(path.join(stage, destName), toCrlf(readText(rel)), 'utf8');
};
/** 二进制文件原样拷一份、换个名字（启动器在包里叫「芯工坊 SNCC.exe」/「U盘模式.exe」） */
const copyBinary = (rel, stage, destName) => {
  fs.mkdirSync(stage, { recursive: true });
  fs.copyFileSync(path.join(root, rel), path.join(stage, destName));
};
const versionText = () => `${PRODUCT} v${version}\r\n打包时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\r\n`;

// ---------- 更新说明（releases/notes.md）与包内清单 ----------

// 更新说明的解析在 ./notes-parse.mjs（界面里的「更新说明」面板共用同一份，别在这里再写一遍）

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/**
 * 生成包内清单 update.json：版本 + 每个文件的路径 / SHA-256 / 大小。
 * 软件装包前先按它校验（改动过的包直接拒绝），应用时再逐个核对一遍。
 */
function buildManifest(stageDir, notesInfo) {
  const files = [];
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(stageDir, rel), { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(relPath);
      else if (ent.isFile() && ent.name !== 'update.json') {
        const full = path.join(stageDir, relPath);
        const size = fs.statSync(full).size;
        files.push({ path: relPath, sha256: sha256Of(full), size });
      }
    }
  };
  walk('');
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = { format: 1, version, files };
  if (notesInfo?.releasedAt) manifest.releasedAt = notesInfo.releasedAt;
  if (notesInfo?.minFrom) manifest.minFrom = notesInfo.minFrom;
  if (notesInfo?.notes?.length) manifest.notes = notesInfo.notes;
  return manifest;
}

/**
 * 把更新源配置放进包里（软件文件夹根目录）。工程根目录没有这份文件时，
 * 包里放一个空列表（本地源照样能用），并提醒补一份。
 */
function copyUpdateSources(stage) {
  const src = path.join(root, 'update-sources.json');
  const dest = path.join(stage, 'update-sources.json');
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  } else {
    fs.writeFileSync(dest, '{\n  "sources": []\n}\n', 'utf8');
    console.log('提醒：工程根目录没有 update-sources.json（更新源配置）。包里先放了空列表，记得补一份。');
  }
}

const dirSize = (dir) => {
  let total = 0;
  let files = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const sub = dirSize(p);
      total += sub.total;
      files += sub.files;
    } else if (ent.isFile()) {
      total += fs.statSync(p).size;
      files += 1;
    }
  }
  return { total, files };
};
const mb = (n) => (n / 1e6).toFixed(1) + ' MB';

// Q40：完整包里 music-local\ 文件夹内的那份说明（唯一的例外，见 assertNoPrivateMusic）
const MUSIC_LOCAL_README = [
  '把音乐放这里',
  '把 mp3、m4a、ogg、flac、wav 音乐文件直接放进这个文件夹（不用改名字，中文名也行）。',
  '放好以后重新打开芯工坊，曲单里就有它们了。',
  '更新软件时不会动这个文件夹，你的音乐一直都在。',
].join('\n');

/**
 * 保险：music-local\ 是本机私有的曲子（自己买的原声带、学生自己的歌），更新包从不带；
 * 完整包只许带一个空的 music-local\ 文件夹 + 「把音乐放这里.txt」（Q40）。
 * 暂存目录收完再整个扫一遍，里面出现别的文件就停下——宁可不发包，不把私有曲子发出去。
 */
/**

 * music\ 里能随包发出去的只有三样：播放表、署名表 CREDITS.md、名字以 sncc- 开头的曲子（和服务取曲子的规矩一样）。

 * 别的（开发记录 .md、误丢进去的别的 mp3）都不进任何包。传文件名或整段路径都行。

 */

const isShippableMusic = (p) => {

  const b = path.basename(String(p));

  try {

    if (fs.statSync(p).isDirectory()) return true; // 文件夹照进，里面的文件再逐个过下面这条

  } catch {

    /* 传进来的是光文件名（更新包那边），不走这条 */

  }

  return b === 'playlist.json' || b === 'CREDITS.md' || /^sncc-.+\.(mp3|m4a|ogg|opus|flac|wav)$/i.test(b);

};



/** 署名表 CREDITS.md 要随包发（2026-12-19 定：包里换成人写的曲子，多半是 CC BY 这类许可，署名是许可条件）。
 *  但只许发「随包发行层」的那一份：里面出现本机私有曲子的字样就停下——那是作者自己买的原声带的署名表，
 *  说明私有曲子还没挪到 music-local\。出包前先查工程里的，收暂存目录时再查一遍暂存目录里的。 */
const PRIVATE_CREDIT_MARKERS = ['仅供作者', '尼尔', '远征队', 'NieR', 'Clair Obscur', 'Expedition'];
function privateCreditHits(text) {
  return PRIVATE_CREDIT_MARKERS.filter((m) => text.includes(m));
}
if (!noMusic) {
  const creditsNow = fs.existsSync(path.join(root, 'music', 'CREDITS.md')) ? fs.readFileSync(path.join(root, 'music', 'CREDITS.md'), 'utf8') : '';
  const creditHits = privateCreditHits(creditsNow);
  if (creditHits.length) {
    console.log(`停下：music\\CREDITS.md 里还有本机私有曲子的字样（${creditHits.join('、')}）。这是你自己那批曲子的署名表，不能随包发。`);
    console.log('  先把私有曲子和它的署名表挪到 music-local\\，再往 music\\ 里放能发出去的曲子。');
    process.exit(1);
  }
}

function assertNoPrivateMusic(stageDir) {
  const ALLOWED = 'music-local/把音乐放这里.txt';
  const bad = [];
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(stageDir, rel), { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(relPath);
      else if (relPath.split('/').includes('music-local') && relPath !== ALLOWED) bad.push(relPath);
    }
  };
  walk('');
  // 署名表（2026-12-19）：music\ 里有曲子就必须带 CREDITS.md（署名是许可条件）；带了就不许有本机私有曲子的字样
  const creditsFile = path.join(stageDir, 'music', 'CREDITS.md');
  const creditsHits = fs.existsSync(creditsFile) ? privateCreditHits(fs.readFileSync(creditsFile, 'utf8')) : [];
  if (creditsHits.length) {
    console.log(`暂存目录里的 music\\CREDITS.md 带着本机私有曲子的字样（${creditsHits.join('、')}），停：`);
    process.exit(1);
  }
  const stagePlaylist = path.join(stageDir, 'music', 'playlist.json');
  if (fs.existsSync(stagePlaylist)) {
    let stageTracks = 0;
    try {
      stageTracks = (JSON.parse(fs.readFileSync(stagePlaylist, 'utf8')).tracks ?? []).length;
    } catch {
      /* 播放表读不出来另有检查（pkg-test） */
    }
    if (stageTracks > 0 && !fs.existsSync(creditsFile)) {
      console.log(`暂存目录里的 music\\ 有 ${stageTracks} 首曲子却没有署名表 CREDITS.md（署名要跟着包走），停：`);
      process.exit(1);
    }
  }
  if (bad.length) {
    console.log('暂存目录里混进了 music-local 的东西（私有曲子不能随包发；完整包只许带「把音乐放这里.txt」），停：');
    for (const b of bad.slice(0, 10)) console.log('  ' + b);
    process.exit(1);
  }
}

/**
 * 压缩用的 tar：Windows 上明确用系统自带的那份（bsdtar，-a 能按扩展名压 zip）。
 * 不从 PATH 里找——在 Git Bash 之类的环境里 PATH 上排前面的是 GNU tar，它不认 zip（12-16 发版演练时退出码 128）。
 */
const tarExe = () => {
  if (process.platform !== 'win32') return 'tar';
  const sys = path.join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'tar.exe');
  return fs.existsSync(sys) ? sys : 'tar';
};

/**
 * zip 条目名要带 UTF-8 标志位（通用位标志 0x800）。bsdtar 写进去的名字本来就是 UTF-8 字节，只是不声明；
 * 不声明的话中文 Windows（代码页 936）的资源管理器按 GBK 解名，「启动 芯工坊（U盘模式）.bat」这类会解成乱码
 * （12-18 查出来的：那之前的包 1885 个条目一个都没带标志位）。加这个选项后名字字节 / 压缩方法 / 大小 / CRC
 * 和不加时逐条一样，只多一个标志位；软件自己的 zip 读取器（service\src\update\zipReader.ts）带不带都解得一样。
 * 这个选项只有 bsdtar 认。出包后核一遍带非 ASCII 名的条目是不是全部带标志位。
 */
const ZIP_NAME_UTF8_OPTS = process.platform === 'win32' ? ['--options', 'zip:hdrcharset=UTF-8'] : [];

function zip(stageDir) {
  const name = path.basename(stageDir);
  const safe = name.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_');
  const zipPath = path.join(outDir, `${safe}-v${version}.zip`);
  fs.rmSync(zipPath, { force: true });
  const r = spawnSync(tarExe(), ['-a', '-c', '-f', zipPath, ...ZIP_NAME_UTF8_OPTS, '-C', stageRoot, name], { stdio: 'inherit' });
  if (r.error) throw new Error(`压缩失败（没找到压缩程序：${r.error.message}）`);
  if (r.status !== 0) throw new Error(`压缩失败（tar 退出码 ${r.status}）`);
  return zipPath;
}

function buildFull() {
  fs.rmSync(fullStage, { recursive: true, force: true });
  // 2026-12-21 起最外层不摆 bat：只放一个带图标的「芯工坊 SNCC.exe」。它是启动器（desktop\Launcher.cs），双击就把
  // desktop\bin\SNCC.exe 拉起来，参数和环境变量原样传过去。bat 都收进「更多」：备用启动脚本、建桌面快捷方式。
  // U 盘模式是同一个启动器的另一份拷贝，文件名带「U盘」的那份自己会设 SNCC_PORTABLE=1（学校电脑重启会还原的，把整个
  // 文件夹放 U 盘里用它打开）。启动器不带 .config（按 .NET 4 编的，Win10 / Win11 自带的 4.x 直接能跑），最外层只留一个图标。
  // 包内实测会真跑这两个启动器；改动这里要一起改那边的摆法检查。
  const more = path.join(fullStage, '更多');
  copyBinary('desktop/launcher/Launcher.exe', fullStage, '芯工坊 SNCC.exe');
  copyBinary('desktop/launcher/Launcher.exe', more, 'U盘模式.exe');
  copyText('packaging/更多/启动 芯工坊.bat', more, '启动 芯工坊.bat');
  copyText('packaging/更多/创建桌面快捷方式.bat', more, '创建桌面快捷方式.bat');
  copyText('packaging/使用说明.txt', fullStage, '使用说明.txt');
  // 应用脚本原样复制（带 BOM 的 PowerShell 脚本，转码会弄坏它）
  fs.mkdirSync(path.join(fullStage, 'packaging'), { recursive: true });
  fs.copyFileSync(path.join(root, 'packaging/apply-update.ps1'), path.join(fullStage, 'packaging', 'apply-update.ps1'));
  copyUpdateSources(fullStage);
  fs.writeFileSync(path.join(fullStage, '版本.txt'), versionText(), 'utf8');
  for (const rel of ['desktop/bin', 'service/dist', 'app/dist', 'assets', 'tools/node', 'tools/sdcc', 'tools/python']) copyTree(rel, fullStage);
  // music 里带曲子、播放表和署名表 CREDITS.md（isShippableMusic 放行这三样）；report.md 是开发记录，不随包发出去。
  // --no-music：整个 music 不带（含义不变；播放表是空的或者不想发曲子时用它）。没有曲子时软件安静，
  // 播放条上会告诉学生怎么放自己的歌（Q40）——不再自动换内置轻音乐。
  if (noMusic) console.log('（--no-music：完整包里不带 music 文件夹；没有曲子时软件安静，等学生放自己的歌）');
  else copyTree('music', fullStage, 'music', isShippableMusic);
  // Q40：完整包带一个空的 music-local\（学生的歌放这里），里面一份说明；--no-music 出的包也要有——
  // 别人拿到的就是这种包。更新包不带这个文件夹（那里是学生自己的东西，更新永远不碰）。
  fs.mkdirSync(path.join(fullStage, 'music-local'), { recursive: true });
  fs.writeFileSync(path.join(fullStage, 'music-local', '把音乐放这里.txt'), toCrlf(MUSIC_LOCAL_README), 'utf8');
  copyTree('tools/self-check.mjs', fullStage);
  assertNoPrivateMusic(fullStage);
  fs.writeFileSync(path.join(fullStage, 'update.json'), JSON.stringify(buildManifest(fullStage, null), null, 1), 'utf8');
  const s = dirSize(fullStage);
  console.log(`完整包暂存：${fullStage}  ${s.files} 个文件，${mb(s.total)}`);
  return makeZip ? zip(fullStage) : null;
}

function buildUpdate() {
  fs.rmSync(updStage, { recursive: true, force: true });
  copyText('packaging/升级.bat', updStage, '升级.bat');
  fs.mkdirSync(path.join(updStage, 'packaging'), { recursive: true });
  fs.copyFileSync(path.join(root, 'packaging/apply-update.ps1'), path.join(updStage, 'packaging', 'apply-update.ps1'));
  copyUpdateSources(updStage);
  fs.writeFileSync(path.join(updStage, '版本.txt'), versionText(), 'utf8');
  for (const rel of ['app/dist', 'service/dist', 'desktop/bin']) copyTree(rel, updStage);
  // 更新包也带 music\：已经装过旧版的人靠更新包升级，不带的话永远拿不到曲子。
  // 只带播放表点名的曲子、播放表本身和署名表 CREDITS.md（人写的曲子要署名）；report.md（开发记录）不进任何包；music-local\ 哪边都不带。
  if (noMusic) console.log('（--no-music：更新包里也不带 music 文件夹）');
  else {
  fs.mkdirSync(path.join(updStage, 'music'), { recursive: true });
  fs.copyFileSync(path.join(root, 'music', 'playlist.json'), path.join(updStage, 'music', 'playlist.json'));
  if (fs.existsSync(path.join(root, 'music', 'CREDITS.md'))) fs.copyFileSync(path.join(root, 'music', 'CREDITS.md'), path.join(updStage, 'music', 'CREDITS.md'));
  // 只带播放表点名、而且名字是 sncc- 开头的曲子（music\ 里别的东西都不发）
  for (const t of playlist.tracks ?? []) {
    const file = path.basename(String(t?.src ?? ''));
    if (isShippableMusic(file) && file !== 'playlist.json' && fs.existsSync(path.join(root, 'music', file))) {
      fs.copyFileSync(path.join(root, 'music', file), path.join(updStage, 'music', file));
    }
  }
  }
  assertNoPrivateMusic(updStage);
  const s = dirSize(updStage);
  console.log(`更新包暂存：${updStage}  ${s.files} 个文件，${mb(s.total)}`);
  // 更新说明先查：没有这一节就直接停下（免得压完包才发现）
  const notesInfo = notesMap.get(version);
  if (!notesInfo) {
    console.log(`releases/notes.md 里没有 v${version} 的一节。格式：`);
    console.log(`  ## ${version}`);
    console.log(`  日期：${new Date().toISOString().slice(0, 10)}`);
    console.log(`  最低可从：<最低能直接升上来的版本，比如 0.2.0>`);
    console.log(`  - 一行给学生看的更新说明`);
    process.exit(1);
  }
  // 清单在压缩之前写进包里（它列出包里所有其他文件）；latest.json 在压缩之后（要记 zip 自己的大小和 SHA-256）
  fs.writeFileSync(path.join(updStage, 'update.json'), JSON.stringify(buildManifest(updStage, notesInfo), null, 1), 'utf8');
  const zipPath = makeZip ? zip(updStage) : null;
  if (zipPath) {
    const latest = {
      format: 1,
      version,
      releasedAt: notesInfo.releasedAt ?? new Date().toISOString().slice(0, 10),
      notes: notesInfo.notes ?? [],
      url: '<下载地址>',
      bytes: fs.statSync(zipPath).size,
      sha256: sha256Of(zipPath),
    };
    if (notesInfo.minFrom) latest.minFrom = notesInfo.minFrom;
    const latestPath = path.join(outDir, 'latest.json');
    fs.writeFileSync(latestPath, JSON.stringify(latest, null, 1) + '\n', 'utf8');
    console.log(`已生成 latest.json：${latestPath}（发到网上前把 <下载地址> 改成真实地址）`);
  }
  return zipPath;
}

fs.mkdirSync(stageRoot, { recursive: true });
const notesMap = fs.existsSync(path.join(root, 'releases', 'notes.md'))
  ? parseNotesMd(fs.readFileSync(path.join(root, 'releases', 'notes.md'), 'utf8'))
  : new Map();
const zips = [];
if (only !== 'update') zips.push(buildFull());
if (only !== 'full') zips.push(buildUpdate());
console.log(`版本 v${version}，${noMusic ? '这个包不带音乐' : `播放表 ${playlist.tracks.length} 首`}`);
for (const z of zips.filter(Boolean)) console.log(`已压缩：${z}  ${mb(fs.statSync(z).size)}`);
if (zips.length && makeZip) {
  console.log(`发完整包给第一次装的人；以后只发更新包（拖进窗口就能装，或者用里面的「升级.bat」）。`);
  console.log(`暂存文件夹在 ${stageRoot}（确认没问题可以整个删掉）。`);
}
