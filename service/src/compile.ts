/**
 * 编译：课本源码 →（Keil 写法自动转成 SDCC 写法）→ SDCC → Intel HEX。
 * ★ SDCC 会把产物写到“当前工作目录”，所以每个请求都给它一个独立的 build 子目录当 cwd，绝不往别处写。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { COMPAT_HEADERS, convertKeilToSdcc, detectFullwidthPunctuation, isIntrinsicMissingDecl, parseSdccOutput, pinSyntaxColumns } from '@sncc/keil2sdcc';
import type { SdccDiagnostic } from '@sncc/keil2sdcc';
import type { CompileLineEntry, CompileRequest, CompileResponse, FunctionEntry, SymbolEntry } from '@sncc/protocol';
import { findSdcc, projectRoot } from './toolchain';
import { logInfo } from './log';
import { parseSymbols } from './symbols';

/** STC89C52RC 的程序空间 */
const CODE_LIMIT = 8192;

/**
 * SDCC 参数。原则是贴近 Keil 的默认行为（变量默认放片内 RAM、全局变量带初值会上电初始化）。
 * 这套参数是拿课本例程实测出来的，要改请先跑 packages/keil2sdcc 的真编译测试。
 */
const COMMON_FLAGS = ['-mmcs51', '--std-sdcc99', '--iram-size', '256', '--code-size', String(CODE_LIMIT), '--disable-warning', '182', '-I', 'include'];
const MODEL_FLAGS: Record<'small' | 'large', string[]> = {
  small: ['--model-small'],
  large: ['--model-large', '--xram-size', '1024'],
};

const MAIN_FILE = 'main.c';
const buildRoot = path.join(projectRoot, 'build');
/** 编译失败时保留最近几个构建目录排错用 */
const KEEP_FAILED_BUILDS = 3;
let buildCounter = 0;

function fail(message: string, started: number, extra?: Partial<CompileResponse>): CompileResponse {
  return {
    ok: false,
    codeBytes: 0,
    codeLimit: CODE_LIMIT,
    dialect: 'keil',
    changed: false,
    findings: [],
    diagnostics: [
      {
        severity: 'error',
        file: MAIN_FILE,
        line: 0,
        message,
        zh: message,
      },
    ],
    rawOutput: '',
    durationMs: Date.now() - started,
    ...extra,
  };
}

/** 构建目录的名字长这样：<毫秒时间戳>-<进程号>-<序号>。清理旧目录时只认这个名字形状的 */
const BUILD_DIR_RE = /^\d+-\d+-\d+$/;
/** 这么新的目录不删：可能是别的进程正在编译的那一个（几个芯工坊实例、并行跑的测试共用同一个 build 文件夹，12-17 全量测试时被删过一次） */
const YOUNG_DIR_MS = 30_000;

/** 删掉旧的构建目录，只留最近几个。只动 <工程>/build/ 下“名字像构建目录”的直接子目录
 *  （build/ 里还住着别的东西：风景缓存 scenery/、烧录用的 flash/、日志 logs/，绝不能碰）。
 *  「旧」还得够老：30 秒内建的一律不动，留给下一次编译再清 */
function pruneBuilds(keep: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(buildRoot, { withFileTypes: true });
  } catch {
    return;
  }
  const now = Date.now();
  const dirs = entries
    .filter((e) => e.isDirectory() && BUILD_DIR_RE.test(e.name))
    .flatMap((e) => {
      // 列出来和读时间之间，这个目录可能已经被别的进程清掉了（并行跑测试时两个进程同时编译、同时清理，12-17 撞出过 ENOENT）：没了就跳过
      try {
        return [{ dir: path.join(buildRoot, e.name), mtime: fs.statSync(path.join(buildRoot, e.name)).mtimeMs }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.mtime - a.mtime);
  for (const { dir, mtime } of dirs.slice(Math.max(KEEP_FAILED_BUILDS, keep.length))) {
    if (!keep.includes(dir) && now - mtime > YOUNG_DIR_MS) removeDirSoft(dir);
  }
}

/**
 * 删构建目录，删不掉也不算事：Windows 上刚写完的文件可能还被杀毒软件或刚退出的编译器占着（EPERM），
 * 稍等重试几次，还不行就留着让 pruneBuilds 下次再清。编译本身已经成功了，不能因为清不掉临时目录
 * 让整次编译失败（12-17 全量测试并行跑的时候这样失败过 5 次）。
 */
function removeDirSoft(dir: string): void {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'ENOTEMPTY') throw e;
      Atomics.wait(wait, 0, 0, 30 * (attempt + 1));
    }
  }
}

/** 从 .rst（带地址的汇编列表）里抽出“源码行 ↔ 机器码地址”和函数入口 */
export function parseRst(rst: string): { lines: CompileLineEntry[]; addrLines: Array<[number, number]>; functions: FunctionEntry[] } {
  const lines = new Map<number, number>();
  const addrLines: Array<[number, number]> = [];
  const functions: FunctionEntry[] = [];
  let currentLine: number | null = null;
  // 刚看到一行源码注释、还没遇到它生成的第一句机器码
  let annPending = false;
  // 现在在哪个 area 里（只有程序区的标号才算函数）
  let area = '';
  // 注释行："（列表行号）;\t路径/文件.c:行号: 源码"
  const annRe = /^[ \t]*(?:\d+[ \t]+)?;[ \t]*(?:.*[/\\])?([^:/\\]+):(\d+):/;
  // 带地址的行：6 位十六进制地址，然后是（可选的）机器码字节、（可选的）[周期数]，再是列表行号和内容
  const addrRe = /^[ \t]*([0-9A-Fa-f]{6})([ \t]*)((?:[0-9A-Fa-f]{2}[ \t]+)*)([ \t]*(?:\[\d+\])?[ \t]*)(\d+)[ \t](.*)$/;
  const areaRe = /^[ \t]*(?:\d+[ \t]+)?\.area\s+(\w+)/;
  for (const raw of rst.split(/\r?\n/)) {
    const areaMatch = areaRe.exec(raw);
    if (areaMatch) area = areaMatch[1];
    const ann = annRe.exec(raw);
    if (ann) {
      currentLine = Number(ann[2]);
      annPending = true;
      continue;
    }
    const m = addrRe.exec(raw);
    if (!m) continue;
    const addr = parseInt(m[1], 16);
    const bytes = m[3].trim();
    const source = m[6];
    const label = /^([_.A-Za-z][\w.$]*):/.exec(source);
    if (label && !bytes) {
      // 局部标号（00105$: 这类）后面还是同一行源码的代码，保留行号；
      // 别的标号（函数入口、数据表）之后没有源码行 —— 除非函数头那一行的注释还挂着没落地
      if (!/^\d+\$$/.test(label[1]) && !annPending) currentLine = null;
      // 全局符号（SDCC 给 C 里的名字加了前导下划线），只收程序区里的。
      // SDCC 自己的启动代码是双下划线开头（__interrupt_vect、__sdcc_program_startup），剥一层后还剩一个下划线 → 不是用户函数，不收
      if (label[1].startsWith('_') && !label[1].startsWith('__') && label[1].length > 1 && /^(CSEG|HOME|GSINIT\d*)$/.test(area)) {
        functions.push({ name: label[1].slice(1), addr });
      }
      continue;
    }
    if (!bytes) continue;
    if (currentLine !== null) {
      if (!lines.has(currentLine)) lines.set(currentLine, addr);
      addrLines.push([addr, currentLine]);
      annPending = false;
    }
  }
  const sortedLines = [...lines.entries()].map(([line, addr]) => ({ line, addr })).sort((a, b) => a.line - b.line);
  addrLines.sort((a, b) => a[0] - b[0]);
  return { lines: sortedLines, addrLines, functions };
}

/** 数一数 Intel HEX 里装了多少字节程序 */
export function countHexBytes(hex: string): number {
  let n = 0;
  for (const line of hex.split(/\r?\n/)) {
    const m = /^:([0-9A-Fa-f]{2})/.exec(line.trim());
    if (m) n += parseInt(m[1], 16);
  }
  return n;
}

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');

/**
 * 把 SDCC 链接器输出的 .ihx 重新按 16 字节一行打包成规范的 Intel HEX —— 和 packihx.exe 同一件事，
 * 但不用再起一个进程（Q63 量过：每次编译这一步 ~25 毫秒，占全程 11%）。
 * 只处理平坦镜像会出现的记录（00 数据、01 结束）；碰到别的（扩展地址等 8051 用不到的）返回空串，
 * 调用方退回 packihx.exe 老路。输出和 packihx.exe 逐字节一致（47 个内置例程对拍，见 work/Q/q63-compile/packihx-equiv.bench.ts）。
 */
export function packIhx(ihx: string): string {
  const out: string[] = [];
  let buf: number[] = [];
  let base = 0; // buf[0] 的地址
  let expect = -1; // 下一字节应该在的地址（-1 = 还没开始）
  const emit = (n: number): void => {
    const chunk = buf.slice(0, n);
    buf = buf.slice(n);
    let sum = n + ((base >> 8) & 0xff) + (base & 0xff);
    for (const b of chunk) sum += b;
    out.push(`:${hex2(n)}${hex2((base >> 8) & 0xff)}${hex2(base & 0xff)}00${chunk.map((b) => hex2(b)).join('')}${hex2((0x100 - (sum & 0xff)) & 0xff)}`);
    base += n;
  };
  const flush = (): void => {
    while (buf.length >= 16) emit(16);
    if (buf.length > 0) emit(buf.length);
    expect = -1;
  };
  for (const raw of ihx.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length < 11 || line[0] !== ':') continue;
    const len = parseInt(line.slice(1, 3), 16);
    const addr = parseInt(line.slice(3, 7), 16);
    const type = parseInt(line.slice(7, 9), 16);
    if (!Number.isFinite(len) || !Number.isFinite(addr) || !Number.isFinite(type)) return '';
    if (type === 0) {
      const dataHex = line.slice(9, 9 + len * 2);
      if (dataHex.length < len * 2) return '';
      if (addr !== expect) flush(); // 地址断了（上一段正好收完也算）：先把上一段收尾，再从这里开新段
      if (expect < 0) {
        base = addr;
        expect = addr;
      }
      for (let i = 0; i < len; i += 1) {
        const byte = parseInt(dataHex.slice(i * 2, i * 2 + 2), 16);
        if (!Number.isFinite(byte)) return '';
        buf.push(byte);
        expect += 1;
        if (buf.length >= 16) emit(16);
      }
    } else if (type === 1) {
      flush();
      out.push(':00000001FF');
    } else {
      return ''; // 扩展地址等：退回 packihx.exe
    }
  }
  flush();
  return out.join('\n');
}

/**
 * 这一行的 error 20 名字是不是真夹在一对弯引号中间（Q52，R5 N2）。
 * 只认 detectFullwidthPunctuation 查到的「代码位置」的弯引号（注释和普通字符串里的不算），
 * 引号对里按整个名字找，别的行 / 别的名字不受影响。返回引号种类；不在引号里返回 null。
 */
function quoteKindOnLine(
  lineText: string,
  hits: Array<{ char: string; column: number }>,
  name: string,
): 'single' | 'double' | null {
  if (!lineText) return null;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRe = new RegExp(`(?:^|[^A-Za-z0-9_])${esc}(?=$|[^A-Za-z0-9_])`);
  for (const kind of ['single', 'double'] as const) {
    const left = kind === 'single' ? '‘' : '“';
    const right = kind === 'single' ? '’' : '”';
    const lefts = hits.filter((h) => h.char === left).map((h) => h.column - 1);
    const rights = hits.filter((h) => h.char === right).map((h) => h.column - 1);
    for (const l of lefts) {
      for (const r of rights) {
        if (r <= l) continue;
        if (wordRe.test(lineText.slice(l + 1, r))) return kind;
      }
    }
  }
  return null;
}

/**
 * 诊断排序（R05 审核 #11，2026-12-16）：
 * - 基本规则：错误在前、行号从小到大（都是稳定排序，同位次的保持原顺序）。
 * - 特例：全角标点的警告如果和第一条错误同行（或在它前面），挪到那条错误的前面——
 *   学生从课本复制进来的「；」会连带到下一行报一个吓人的“语法错”，
 *   把真凶（黄色警告，指位也准）排在前头，学生先看到该改什么。
 *   提前了就把那条语法错的“怎么改”也换成指着警告说的话，免得“先对照上一行”把人带偏。
 */
export function reorderDiagnostics(diags: SdccDiagnostic[]): SdccDiagnostic[] {
  const basicSort = (list: SdccDiagnostic[]): SdccDiagnostic[] =>
    list.sort((a, b) => (a.severity === b.severity ? a.line - b.line : a.severity === 'error' ? -1 : 1));
  const out = [...diags];
  const firstError = out.find((d) => d.severity === 'error' && d.line > 0);
  const culprits = firstError ? out.filter((d) => d.code === 'fullwidth' && d.line > 0 && d.line <= firstError.line) : [];
  if (!firstError || !culprits.length) return basicSort(out);
  // 提前的警告不参与基本排序（否则会被“错误在前”又排回去）：其余的先排，再把它们按原顺序插到那条错误前面
  const rest = basicSort(out.filter((d) => !culprits.includes(d)));
  rest.splice(rest.indexOf(firstError), 0, ...culprits);
  if (/^syntax error/.test(firstError.message)) {
    firstError.hint =
      '真正的原因是上面那条黄色警告指出的中文标点，多半是从课本 / 网页复制带进来的。换成英文半角再编译，这个语法错往往就没了。';
  }
  return rest;
}

// ───────────── 分段计时（排查编译慢用）─────────────
// 只在环境变量 SNCC_COMPILE_TRACE=1 时才记时间、才写日志；平时一个字节都不多打、一次 performance.now() 都不调。
// 分段打点在 compileImpl 里，compile() 出口统一落盘（写进服务日志 build/logs/，行首 compile-trace）。
// lastCompileTrace() 给基准脚本 / 测试编程式读上一次的分段，不碰日志文件。
const traceOn = (): boolean => process.env.SNCC_COMPILE_TRACE === '1';
let traceT0 = 0;
let traceMarks: Array<[string, number]> = [];
let lastTrace: Array<{ phase: string; ms: number }> = [];

function traceMark(name: string): void {
  if (!traceOn()) return;
  traceMarks.push([name, performance.now() - traceT0]);
}

/** 上一次 compile() 的分段计时（毫秒，从进 compile() 起算）。没开 SNCC_COMPILE_TRACE 时是空数组 */
export function lastCompileTrace(): Array<{ phase: string; ms: number }> {
  return lastTrace.map((m) => ({ ...m }));
}

function traceEmit(ok: boolean): void {
  if (!traceOn()) return;
  lastTrace = traceMarks.map(([phase, ms]) => ({ phase, ms: Math.round(ms * 10) / 10 }));
  const line = lastTrace.map((m) => `${m.phase}=${m.ms.toFixed(1)}`).join(' ');
  logInfo(`compile-trace ${ok ? 'ok' : 'fail'} total=${(performance.now() - traceT0).toFixed(1)}ms ${line}`);
  traceMarks = [];
}

export function compile(req: CompileRequest): CompileResponse {
  if (!traceOn()) return compileImpl(req);
  traceT0 = performance.now();
  traceMarks = [];
  const res = compileImpl(req);
  traceEmit(res.ok);
  return res;
}

function compileImpl(req: CompileRequest): CompileResponse {
  const started = Date.now();
  const model = req.model === 'large' ? 'large' : 'small';
  const sdcc = findSdcc();
  traceMark('findSdcc');
  if (!sdcc.binDir) {
    return fail(sdcc.status.hint ?? '没找到 SDCC 编译器。', started);
  }

  // 1) 课本写法 → SDCC 写法（行数不变）
  const conv = convertKeilToSdcc({ filename: MAIN_FILE, source: req.source });
  traceMark('convert');

  // 1.5) 全角标点在编译之前自己查一遍：SDCC 碰到全角字符的下场不可控（中文分号报语法错、全角括号会连进名字里
  //      报“没定义”、弯引号干脆被吞掉然后在别的名字上误报），不能指望翻译它的报错。注释和字符串里的中文不算。
  const fwHits = detectFullwidthPunctuation(req.source);
  const fullwidth = fwHits.map<SdccDiagnostic>((h) => ({
    severity: 'warning',
    file: MAIN_FILE,
    line: h.line,
    column: h.column,
    code: 'fullwidth', // 给排序用（见 reorderDiagnostics）：全角警告要提到同一处的语法错前面
    message: h.message,
    zh: h.message,
  }));
  traceMark('fullwidth');

  // 2) 落盘到独立的构建目录
  const dir = path.join(buildRoot, `${Date.now()}-${process.pid}-${++buildCounter}`);
  const includeDir = path.join(dir, 'include');
  try {
    fs.mkdirSync(includeDir, { recursive: true });
  } catch (e) {
    return fail(`建不了构建目录 ${dir}：${(e as Error).message}`, started, { dialect: conv.dialect });
  }
  fs.writeFileSync(path.join(dir, MAIN_FILE), conv.source, 'utf8');
  for (const [name, content] of Object.entries(COMPAT_HEADERS)) {
    fs.writeFileSync(path.join(includeDir, name), content, 'utf8');
  }
  traceMark('write');

  // 3) 调 SDCC（cwd 必须是构建目录）
  const args = [...COMMON_FLAGS, ...MODEL_FLAGS[model], MAIN_FILE];
  const run = spawnSync(path.join(sdcc.binDir, 'sdcc.exe'), args, {
    cwd: dir,
    env: { ...process.env, PATH: sdcc.path },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
  });
  traceMark('sdcc');
  if (run.error) {
    return fail(`SDCC 没能启动：${run.error.message}`, started, { dialect: conv.dialect });
  }
  const rawOutput = `${run.stdout ?? ''}${run.stderr ?? ''}`.split(dir).join('');
  // Q48（R9 第 3 条）：转换器自己的中文诊断排在最前面。后面的排序在「同错误级、同行号」时是稳定排序，
  // 先放进去的同位次排前面——学生先看到「位号 8 不对」这种能动手改的，SDCC 跟着的那几条连锁噪音排在它后面
  const diagnostics: SdccDiagnostic[] = [
    ...conv.diagnostics.map((d) => ({
      severity: d.severity,
      file: MAIN_FILE,
      line: d.line,
      column: d.column,
      message: d.message,
      zh: d.message,
      hint: d.hint,
    })),
    ...fullwidth,
    // parseSdccOutput 里已把 SDCC 的 \U0000xxxx 转义还原成真字符；这里再把“token 是全角字符”
    // 的语法错列号钉回源码里那颗字符的字符位置（SDCC 的列号对含中文的行不准，见 keil2sdcc 的 pinSyntaxColumns）
    ...pinSyntaxColumns(parseSdccOutput(rawOutput, MAIN_FILE, req.source), conv.source),
  ];
  traceMark('diagparse');
  for (const d of diagnostics) {
    // SDCC 遇到第一个语法错就停，而且报的位置常常在真正出错的下一行
    if (/^syntax error/.test(d.message)) {
      d.hint = `SDCC 遇到第一个语法错就停，报的位置常在真正出错的下一行。先对照第 ${Math.max(1, d.line - 1)} 行和第 ${d.line} 行，看关键字有没有拼错、少了分号没有、括号引号配没配对。改好这一处再编译，后面的错才会接着报出来。`;
    }
  }
  // Q48（R9 第 9 条）+ Q52（R5 N2）：中文引号被编译器静默吞掉后，引号里的字变成「没定义的名字」。
  // 只改写名字真夹在一对弯引号中间的那条，并且按引号种类给改法——以前写死教人换成 "，
  // 弯单引号（‘A’）照做会变成 "A"，马上又错成「字符串赋给字符」（R5 k01 实测）；
  // 名字不在引号里的（同一行真没定义的变量）维持原来的翻译，不冒领这条文案（R5 k02/k10 实测）
  const quoteHits = fwHits.filter((h) => h.char === '“' || h.char === '”' || h.char === '‘' || h.char === '’');
  if (quoteHits.length > 0) {
    const srcLines = req.source.split('\n');
    for (const d of diagnostics) {
      if (d.code !== '20' || d.line <= 0) continue;
      const nameM = /error 20: Undefined identifier '([^']+)'/.exec(d.message);
      const name = nameM && nameM[1] ? nameM[1] : '';
      if (!name) continue;
      const kind = quoteKindOnLine(srcLines[d.line - 1] ?? '', quoteHits.filter((h) => h.line === d.line), name);
      if (!kind) continue;
      const q = kind === 'single' ? "'" : '"';
      const label = kind === 'single' ? '中文单引号（‘ ’）' : '中文双引号（“ ”）';
      const half = kind === 'single' ? '英文单引号' : '英文双引号';
      d.zh = `“${name}”没有定义：这一行的${label}被编译器当成乱码吞掉了，引号里的字被当成了一个名字。把这一对引号换成${half} ${q}。`;
      d.hint = `中文引号多半是从课本或网页复制时带进来的。把这一对引号换成英文半角 ${q} 再编译。`;
    }
  }
  // Q48（R9 第 1、8 条）+ Q52（R5 N1）：链接器报「Undefined Global」说明整个链接已经失败。以前算黄色「提醒」，
  // 标题却是「编译没通过」、列表里一条红色都没有（c29/c34）。链接没过就升成红色；
  // 内建函数家族（_nop_ 这一族）的 implicit declaration 也升红——只在链接真失败时，
  // 以前 `_*nop_?` 把学生自己的 nop 函数也升成 error，SDCC 本来能编过的程序被判「编译失败」（R5 j14 实测）
  const ihx = path.join(dir, 'main.ihx');
  const linkFailed = run.status !== 0 || !fs.existsSync(ihx);
  for (const d of diagnostics) {
    if (d.severity !== 'warning' || d.code !== 'ASlink') continue;
    const undefinedGlobal = /^ASlink-Warning-Undefined Global /.test(d.message);
    if (undefinedGlobal && isIntrinsicMissingDecl(d.message)) {
      d.severity = 'error';
    } else if (linkFailed && undefinedGlobal) {
      d.severity = 'error';
    }
  }
  for (const d of diagnostics) {
    if (d.code === '112' && linkFailed && isIntrinsicMissingDecl(d.message)) {
      d.severity = 'error';
    }
  }
  const hasError = run.status !== 0 || diagnostics.some((d) => d.severity === 'error');
  traceMark('diagfix');
  if (hasError || !fs.existsSync(ihx)) {
    if (!hasError) diagnostics.push({ severity: 'error', file: MAIN_FILE, line: 0, message: 'SDCC 没有生成输出文件', zh: 'SDCC 没有生成输出文件。把下面的完整输出发给我们。' });
    pruneBuilds([dir]);
    return {
      ok: false,
      codeBytes: 0,
      codeLimit: CODE_LIMIT,
      dialect: conv.dialect,
      changed: conv.changed,
      findings: conv.findings,
      diagnostics: reorderDiagnostics(diagnostics),
      convertedSource: conv.source,
      rawOutput,
      sdccVersion: sdcc.status.version,
      durationMs: Date.now() - started,
    };
  }

  // 4) 整理成规范的 Intel HEX（16 字节一行；stcgal 和 STC-ISP 都认）。
  //    快路用 JS 直接打包（省一次 packihx.exe 进程，Q63 实测这段 ~25ms）；输出不对劲就退回老路
  let hex = packIhx(fs.readFileSync(path.join(dir, 'main.ihx'), 'utf8'));
  if (!hex || !/^:[0-9A-Fa-f]+$/m.test(hex)) {
    const packed = spawnSync(path.join(sdcc.binDir, 'packihx.exe'), ['main.ihx'], {
      cwd: dir,
      env: { ...process.env, PATH: sdcc.path },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    });
    hex = (packed.stdout ?? '').replace(/\r\n/g, '\n').trim();
    if (packed.status !== 0 || !/^:[0-9A-Fa-f]+$/m.test(hex)) {
      pruneBuilds([dir]);
      return fail(`生成 HEX 失败：${(packed.stderr ?? '').slice(0, 500)}`, started, {
        dialect: conv.dialect,
        changed: conv.changed,
        findings: conv.findings,
        diagnostics,
        convertedSource: conv.source,
        rawOutput,
        sdccVersion: sdcc.status.version,
      });
    }
  }
  traceMark('packihx');

  // 5) 源码行 ↔ 地址（断点打在行号上要用）
  let tables: ReturnType<typeof parseRst> = { lines: [], addrLines: [], functions: [] };
  try {
    tables = parseRst(fs.readFileSync(path.join(dir, 'main.rst'), 'utf8'));
  } catch {
    // 没有 .rst 不影响烧录，只是行号断点用不了
  }
  traceMark('rst');

  // 6) 编译符号表（调试面板“看变量”用）；必须在删构建目录之前解析
  let symbols: SymbolEntry[] = [];
  try {
    symbols = parseSymbols(
      fs.readFileSync(path.join(dir, 'main.map'), 'utf8'),
      fs.readFileSync(path.join(dir, 'main.sym'), 'utf8'),
    );
  } catch {
    // 没有 .map/.sym 不影响烧录，只是调试面板看不到变量
  }
  traceMark('symbols');

  removeDirSoft(dir);
  pruneBuilds([]);
  traceMark('cleanup');
  return {
    ok: true,
    hex,
    codeBytes: countHexBytes(hex),
    codeLimit: CODE_LIMIT,
    dialect: conv.dialect,
    changed: conv.changed,
    findings: conv.findings,
    diagnostics: reorderDiagnostics(diagnostics),
    convertedSource: conv.source,
    lines: tables.lines,
    addrLines: tables.addrLines,
    functions: tables.functions,
    symbols,
    rawOutput,
    sdccVersion: sdcc.status.version,
    durationMs: Date.now() - started,
  };
}
