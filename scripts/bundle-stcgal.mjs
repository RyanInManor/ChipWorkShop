/**
 * 打包「Python 精简运行时 + stcgal」到 tools\python\ —— 烧录工具离线化。
 *
 * 用法（在工程根 <仓库目录> 下执行）：
 *   node scripts/bundle-stcgal.mjs [--zip <embeddable zip 路径>] [--site-packages <本机 site-packages 路径>]
 *
 * 两个输入：
 *   1. Python 官方 Windows embeddable 包 (64-bit)，版本要 3.12.x，与本机一致最好。
 *      下载页 https://www.python.org/downloads/windows/ 找
 *      「Windows embeddable package (64-bit)」；直链形如
 *      https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip
 *      连不上官方时可用镜像：
 *        https://registry.npmmirror.com/-/binary/python/3.12.10/python-3.12.10-embed-amd64.zip
 *        https://mirrors.huaweicloud.com/python/3.12.10/python-3.12.10-embed-amd64.zip
 *      zip 放进 work\o3\dl\ 即可被自动找到（或用 --zip 指路径）。
 *      ★ zip 是外来文件：解包后请先验 python.exe 的数字签名再发布
 *        （PowerShell: Get-AuthenticodeSignature，应为 Valid、Python Software Foundation）。
 *   2. 本机 pip 装好的三个纯 Python 包：stcgal、serial(pyserial)、tqdm。
 *      默认从 PATH 里的 python（或 py -3）查 site-packages；装法：pip install stcgal
 *
 * 产物 tools\python\ 的布局：
 *   python.exe / *.dll / *.pyd / python312.zip …   ← embeddable 包原样内容
 *   python312._pth                                  ← 改过：加了 Lib/site-packages
 *   Lib\site-packages\{stcgal,serial,tqdm,*-dist-info}
 *   licenses\                                       ← Python/stcgal/pyserial/tqdm 许可文本
 *
 * 幂等：重复执行时先按「已知清单」清掉上次生成的内容再重建；
 * tools\python 里若有清单之外的东西（不该有）会被保留并在输出里警告。
 * 解包用的临时目录建在 work\o3\pkg\ 下，跑完即删。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const toolsPython = path.join(projectRoot, 'tools', 'python');
const dlDir = path.join(projectRoot, 'work', 'o3', 'dl');
const pkgTmpRoot = path.join(projectRoot, 'work', 'o3', 'pkg');

// 三个包的期望版本：import 名 / dist-info 前缀 / 期望版本号。
// 超出这个清单就要人工核对 licenses\ 里的许可文本是否还适用。
const EXPECTED = [
  { name: 'stcgal', distInfoPrefix: 'stcgal', version: '1.10' },
  { name: 'serial', distInfoPrefix: 'pyserial', version: '3.5' },
  { name: 'tqdm', distInfoPrefix: 'tqdm', version: '4.70.1' },
];

// stcgal 上游 v1.10 没有独立 LICENSE 文件，文本逐字取自源码文件头（frontend.py 等）
const LICENSE_STCGAL = `stcgal 1.10 — MIT License

上游仓库 github.com/grigorig/stcgal 的 v1.10 没有单独的 LICENSE 文件；
下面的许可文本逐字取自 v1.10 源码每个文件开头的版权注释（如 stcgal/frontend.py）。

Copyright (c) 2013-2015 Grigori Goronzy <greg@chown.ath.cx>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

// 取自 pyserial v3.5 仓库的 LICENSE.txt（github.com/pyserial/pyserial）
const LICENSE_PYSERIAL = `pyserial 3.5 — BSD-3-Clause License
（取自 pyserial v3.5 仓库的 LICENSE.txt）

Copyright (c) 2001-2020 Chris Liechti <cliechti@gmx.net>
All Rights Reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above
    copyright notice, this list of conditions and the following
    disclaimer in the documentation and/or other materials provided
    with the distribution.

  * Neither the name of the copyright holder nor the names of its
    contributors may be used to endorse or promote products derived
    from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
`;

// 取自 tqdm 4.70.1 安装目录 tqdm-*.dist-info/licenses/LICENCE
const LICENSE_TQDM = `tqdm 4.70.1 — MPL-2.0 / MIT（取自安装目录 dist-info/licenses/LICENCE 原文）

\`tqdm\` is a product of collaborative work.
Unless otherwise stated, all authors (see commit logs) retain copyright
for their respective work, and release the work under the MIT licence
(text below).

Exceptions or notable authors are listed below
in reverse chronological order:

* files: *
  MPL-2.0 2015-2026 (c) Casper da Costa-Luis
  [casperdcl](https://github.com/casperdcl).
* files: tqdm/_tqdm.py
  MIT 2016 (c) [PR #96] on behalf of Google Inc.
* files: tqdm/_tqdm.py README.rst .gitignore
  MIT 2013 (c) Noam Yorav-Raphael, original author.

[PR #96]: https://github.com/tqdm/tqdm/pull/96


Mozilla Public Licence (MPL) v. 2.0 - Exhibit A
-----------------------------------------------

This Source Code Form is subject to the terms of the
Mozilla Public License, v. 2.0.
If a copy of the MPL was not distributed with this project,
You can obtain one at https://mozilla.org/MPL/2.0/.


MIT License (MIT)
-----------------

Copyright (c) 2013 noamraph

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`;

// embeddable 版默认只认自己的路径；加上 Lib/site-packages 才能找到我们拷进去的包
const PTH_CONTENT = [
  'python312.zip',
  '.',
  'Lib/site-packages',
  '',
  '# 本目录自带精简运行时：只认上面列的路径，不读注册表，也不理会用户的 PYTHONPATH。',
  '# 不启用 site：stcgal/pyserial/tqdm 都是普通包导入，dist-info 只在查版本号时用到。',
  '#import site',
  '',
].join('\n');

function die(msg) {
  console.error(`[bundle-stcgal] 出错：${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--zip') out.zip = argv[++i];
    else if (argv[i] === '--site-packages') out.sitePackages = argv[++i];
    else die(`不认识的参数 ${argv[i]}（只支持 --zip 和 --site-packages）`);
  }
  return out;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function dirSize(p) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else total += fs.statSync(full).size;
    }
  };
  walk(p);
  return total;
}

/** 找 embeddable zip：--zip 优先，否则在 work\o3\dl\ 里按名字找 */
function findZip(argZip) {
  if (argZip) {
    if (!fs.existsSync(argZip)) die(`--zip 指定的文件不存在：${argZip}`);
    return argZip;
  }
  if (!fs.existsSync(dlDir)) die(
    `找不到 embeddable zip。请下载「Windows embeddable package (64-bit)」（3.12.x）放进 ${dlDir}\\，` +
    `或用 --zip 指路径。下载页：https://www.python.org/downloads/windows/`
  );
  const hit = fs.readdirSync(dlDir).find((n) => /^python-3\.12\.\d+-embed-amd64\.zip$/.test(n));
  if (!hit) die(`${dlDir} 里没有 python-3.12.*-embed-amd64.zip（用 --zip 指路径也行）`);
  return path.join(dlDir, hit);
}

/** 找本机 site-packages：--site-packages 优先，否则问 PATH 里的 python / py -3 */
function findSitePackages(argSp) {
  if (argSp) {
    if (!fs.existsSync(argSp)) die(`--site-packages 指定的目录不存在：${argSp}`);
    return argSp;
  }
  const probes = [
    ['python', ['-I', '-c', 'import sysconfig;print(sysconfig.get_paths()["purelib"])']],
    ['py', ['-3', '-I', '-c', 'import sysconfig;print(sysconfig.get_paths()["purelib"])']],
  ];
  for (const [exe, args] of probes) {
    const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
    const p = (r.stdout ?? '').trim();
    if (r.status === 0 && p && fs.existsSync(path.join(p, 'stcgal', 'protocols.py'))) return p;
  }
  die('找不到装了 stcgal 的 site-packages。先 pip install stcgal，或用 --site-packages 指路径。');
}

/** 递归拷目录，跳过 __pycache__（旧机器上编出来的 .pyc 不带过去） */
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '__pycache__') continue;
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const zipPath = findZip(args.zip);
  const sitePackages = findSitePackages(args.sitePackages);
  console.log(`[bundle-stcgal] zip          : ${zipPath}`);
  console.log(`[bundle-stcgal] zip SHA256   : ${sha256(zipPath)}`);
  console.log(`[bundle-stcgal] site-packages: ${sitePackages}`);

  // 三方包齐不齐（包目录 + dist-info 都要有，dist-info 用于版本查询与许可证追溯）
  const pkgs = EXPECTED.map((e) => {
    const pkgDir = path.join(sitePackages, e.name);
    if (!fs.existsSync(pkgDir)) die(`本机 site-packages 缺少 ${e.name}（先 pip install stcgal）`);
    const diName = fs.readdirSync(sitePackages).find((n) => n === `${e.distInfoPrefix}-${e.version}.dist-info`);
    if (!diName) {
      // 版本对不上也先继续：找任意同名前缀的 dist-info，下面版本核对会提醒
      const any = fs.readdirSync(sitePackages).find((n) => n.startsWith(e.distInfoPrefix + '-'));
      if (!any) die(`本机 site-packages 缺少 ${e.distInfoPrefix}-*.dist-info（pip 装的应该都带）`);
      console.warn(`[bundle-stcgal] 警告：${e.distInfoPrefix} 的 dist-info 不是 ${e.distInfoPrefix}-${e.version}（找到 ${any}），请核对版本与许可文本。`);
      return { name: e.name, version: e.version, pkgDir, distInfoDir: path.join(sitePackages, any) };
    }
    return { name: e.name, version: e.version, pkgDir, distInfoDir: path.join(sitePackages, diName) };
  });
  for (const p of pkgs) {
    const meta = fs.readFileSync(path.join(p.distInfoDir, 'METADATA'), 'utf8');
    const m = /^Version:\s*(\S+)/m.exec(meta);
    console.log(`[bundle-stcgal] 包版本 ${p.name}: ${m ? m[1] : '未知'}（期望 ${p.version}）`);
    if (m && m[1] !== p.version) {
      console.warn(`[bundle-stcgal] 警告：${p.name} 版本变了（${m[1]} != ${p.version}），请核对 licenses\\ 里的许可文本是否仍然适用。`);
    }
  }

  // 解包 zip 到全新的临时目录（zip 是外来文件，不在里面跑任何东西）
  fs.mkdirSync(pkgTmpRoot, { recursive: true });
  const tmpExtract = path.join(pkgTmpRoot, `bundle-${process.pid}-${Date.now()}`);
  fs.mkdirSync(tmpExtract);
  // Windows 自带 bsdtar（能直接解 zip）；PATH 里若先命中 Git Bash 的 GNU tar，
  // 它会把 D:\... 当远程主机，所以优先用绝对路径，回退时给 GNU tar 加 --force-local。
  const winTar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const tarCmd = fs.existsSync(winTar) ? winTar : 'tar';
  const tarArgs = ['-xf', zipPath, '-C', tmpExtract];
  if (tarCmd === 'tar') tarArgs.push('--force-local');
  const t = spawnSync(tarCmd, tarArgs, { windowsHide: true });
  if (t.status !== 0 || !fs.existsSync(path.join(tmpExtract, 'python.exe'))) {
    fs.rmSync(tmpExtract, { recursive: true, force: true });
    die(`解包失败（tar -xf）。Windows 10 1803 以后自带 tar；报错：${t.stderr ?? t.error ?? '无输出'}`);
  }

  // 清掉上次生成的内容再重建。tools\python 整个目录都是本脚本生成的；
  // 万一里面出现清单之外的东西（不该有），保留并警告，不替别人做主删。
  const knownInExtract = new Set(fs.readdirSync(tmpExtract));
  const isOurs = (name) =>
    name === 'Lib' || name === 'licenses' || /^python3\d+\._pth$/.test(name) || knownInExtract.has(name);
  fs.mkdirSync(toolsPython, { recursive: true });
  for (const e of fs.readdirSync(toolsPython)) {
    if (isOurs(e)) fs.rmSync(path.join(toolsPython, e), { recursive: true, force: true });
    else console.warn(`[bundle-stcgal] 警告：tools\\python\\${e} 不是本脚本生成的，没动它。`);
  }

  // 运行时 + 三个包 + 改 _pth + 许可证
  copyTree(tmpExtract, toolsPython);
  fs.mkdirSync(path.join(toolsPython, 'Lib'), { recursive: true });
  const spDest = path.join(toolsPython, 'Lib', 'site-packages');
  for (const p of pkgs) {
    copyTree(p.pkgDir, path.join(spDest, p.name));
    copyTree(p.distInfoDir, path.join(spDest, path.basename(p.distInfoDir)));
  }
  fs.writeFileSync(path.join(toolsPython, 'python312._pth'), PTH_CONTENT.replace(/\n/g, '\r\n'), 'utf8');

  const licDir = path.join(toolsPython, 'licenses');
  fs.mkdirSync(licDir, { recursive: true });
  fs.copyFileSync(path.join(tmpExtract, 'LICENSE.txt'), path.join(licDir, 'python-LICENSE.txt'));
  fs.writeFileSync(path.join(licDir, 'stcgal-LICENSE.txt'), LICENSE_STCGAL, 'utf8');
  fs.writeFileSync(path.join(licDir, 'pyserial-LICENSE.txt'), LICENSE_PYSERIAL, 'utf8');
  fs.writeFileSync(path.join(licDir, 'tqdm-LICENCE.txt'), LICENSE_TQDM, 'utf8');
  fs.writeFileSync(
    path.join(licDir, 'README.txt'),
    [
      '本目录是 SNCC 随软件分发的第三方许可证文本。由 scripts\\bundle-stcgal.mjs 生成。',
      '- python-LICENSE.txt   ：Python 3.12.10 embeddable 包内的 LICENSE.txt（PSF License）',
      '- stcgal-LICENSE.txt   ：MIT，取自上游 v1.10 源码文件头（上游无独立 LICENSE 文件）',
      '- pyserial-LICENSE.txt ：BSD-3-Clause，取自 pyserial v3.5 仓库 LICENSE.txt',
      '- tqdm-LICENCE.txt     ：MPL-2.0/MIT，取自安装目录 tqdm-4.70.1.dist-info/licenses/LICENCE',
      '',
      '升级这些包的版本时，请同时核对这里的文本是否仍然适用。',
      '',
    ].join('\r\n'),
    'utf8',
  );

  fs.rmSync(tmpExtract, { recursive: true, force: true });

  const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  console.log(`[bundle-stcgal] 完成。tools\\python 总大小 ${mb(dirSize(toolsPython))}。`);
  console.log('[bundle-stcgal] 自检建议（清空 PATH 后跑）：');
  console.log(`  set PATH=C:\\Windows\\System32;C:\\Windows`);
  console.log(`  ${toolsPython}\\python.exe -m stcgal --help`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}
