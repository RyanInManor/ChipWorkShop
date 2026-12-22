/**
 * Keil C51 → SDCC 源码转换器。
 *
 * 铁的约束：转换前后行数必须一一对应，同一条语句转换前后还在同一行
 * （界面靠这个把 SDCC 的报错对回编辑器里的行），所以所有改动都是“行内”的。
 *
 * 做法：先把每行遮罩出“哪些字符是代码”（注释、字符串、字符字面量里的不算），
 * 然后只对代码部分做替换。这样注释和字符串里的 data/code 等词不会被误改。
 * 每一遍处理都先把整行的替换攒起来，再从右往左应用，避免位置移位。
 */
import type {
  ConvertInput,
  ConvertResult,
  ConverterDiagnostic,
  Dialect,
  Finding,
} from './types';
import { COMPAT_HEADERS_IMPL, COMPAT_HEADER_SBIT_ADDRS, COMPAT_HEADER_SFR_ADDRS, COMPAT_HEADER_SYMBOLS } from './compat-headers';

// ---------------------------------------------------------------------------
// 遮罩：每行产生一个同长度的字符串，非代码字符全部替换成空格，代码字符原样保留
// ---------------------------------------------------------------------------

/** 逐字符扫描，处理 // 注释、跨行块注释、字符串、字符字面量（含转义） */
function buildMasks(lines: string[]): string[] {
  const masks: string[] = [];
  let inBlock = false; // 是否处于跨行块注释中
  for (const line of lines) {
    const out: string[] = [];
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (inBlock) {
        if (ch === '*' && line[i + 1] === '/') {
          out.push(' ', ' ');
          inBlock = false;
          i += 2;
        } else {
          out.push(' ');
          i++;
        }
        continue;
      }
      if (ch === '/' && line[i + 1] === '/') {
        // 行注释：这一行剩下的全部遮掉
        while (out.length < line.length) out.push(' ');
        break;
      }
      if (ch === '/' && line[i + 1] === '*') {
        out.push(' ', ' ');
        inBlock = true;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const q = ch;
        out.push(' ');
        i++;
        while (i < line.length) {
          if (line[i] === '\\') {
            out.push(' ', ' ');
            i += 2;
            continue;
          }
          out.push(' ');
          if (line[i] === q) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      out.push(ch);
      i++;
    }
    while (out.length < line.length) out.push(' ');
    masks.push(out.join(''));
  }
  return masks;
}

/** 匹配位置的前一个字符是不是成员访问（. 或 ->），是就说明这个词是成员名，不是关键字 */
function isMemberAccess(mask: string, index: number): boolean {
  if (index <= 0) return false;
  const prev = mask[index - 1];
  return prev === '.' || prev === '>';
}

/** 按顶层逗号拆分（忽略括号/下标里的逗号） */
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

// ---------------------------------------------------------------------------
// 单行替换的攒批与回填
// ---------------------------------------------------------------------------

interface Edit {
  start: number;
  end: number;
  text: string;
  kind: Finding['kind'];
  detail: string;
}

/** 把一行里攒好的替换从右往左应用，保证前面的替换不影响后面的位置 */
function flushEdits(out: PassOutput, li: number, edits: Edit[]): void {
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i];
    out.lines[li] = out.lines[li].slice(0, e.start) + e.text + out.lines[li].slice(e.end);
    out.findings.push({ line: li + 1, kind: e.kind, detail: e.detail });
  }
}

interface PassOutput {
  lines: string[];
  findings: Finding[];
  diagnostics: ConverterDiagnostic[];
}

// ---------------------------------------------------------------------------
// Keil 关键字表
// ---------------------------------------------------------------------------

/** 标准 8051/8052 里可以给 sbit 当基址用的 SFR（地址能被 8 整除才能位寻址） */
const STANDARD_BIT_SFRS: Record<string, number> = {
  P0: 0x80,
  TCON: 0x88,
  P1: 0x90,
  SCON: 0x98,
  P2: 0xa0,
  IE: 0xa8,
  P3: 0xb0,
  IP: 0xb8,
  T2CON: 0xc8,
  PSW: 0xd0,
  ACC: 0xe0,
  B: 0xf0,
};

interface BdataVar {
  /** 分配到的字节地址（0x20~0x2F） */
  byte: number;
  /** 单个元素的字节数 */
  size: number;
  /** 元素个数 */
  count: number;
}

// ---------------------------------------------------------------------------
// bdata 声明的解析（分配 + 改写共用）
// ---------------------------------------------------------------------------

interface BdataDeclInfo {
  /** 整条语句的起点（上一个 ; { } 之后） */
  stmtStart: number;
  /** 声明符列表起止（在行内的绝对位置） */
  declsStart: number;
  semi: number;
  /** 去掉 bdata 之后的类型前缀 */
  prefix: string;
  decls: string[];
}

/**
 * 解析一条 bdata 声明：找出类型前缀和声明符列表。
 * 返回 null 表示这不是能处理的变量声明（指针写法 / 认不出类型）。
 * 语句从上一个 ; { } 之后算起（这样 unsigned char bdata x; 的类型前缀才完整）。
 */
function parseBdataDecl(mask: string, kwStart: number, semi: number): BdataDeclInfo | null {
  const stmtStart = Math.max(
    Math.max(
      mask.lastIndexOf(';', kwStart),
      mask.lastIndexOf('{', kwStart),
      mask.lastIndexOf('}', kwStart),
    ) + 1,
    0,
  );
  const stmt = mask.slice(stmtStart, semi);
  const after = stmt.slice(kwStart - stmtStart + 5).trimStart();
  if (after.startsWith('*')) return null; // bdata 在 * 前面：指向 bdata 的指针，不用分配
  if (mask.slice(stmtStart, kwStart).includes('*')) return null; // bdata 在 * 后面：指针存在 bdata 里

  const typeRe = /\b(?:bdata|unsigned|signed|char|int|short|long|float|double)\b/g;
  let lastKwEnd = -1;
  for (const m of stmt.matchAll(typeRe)) lastKwEnd = m.index + m[0].length;
  if (lastKwEnd < 0) return null;
  const prefix = stmt.slice(0, lastKwEnd).replace(/\bbdata\b\s*/g, '').trimEnd();
  return {
    stmtStart,
    declsStart: stmtStart + lastKwEnd,
    semi,
    prefix,
    decls: splitTopLevel(stmt.slice(lastKwEnd)),
  };
}

/**
 * 收集位变量的名字：sbit 声明的（Keil / SDCC 两种写法都收）+ bit/__bit 类型的变量声明。
 * 给「~位变量 → !位变量」改写用。P1 这类 8 位口不在表里：它们是整口，~ 的语义正确，不能动。
 * 注意：带括号的是函数定义（bit check(void)），不是位变量，不收。
 */
function collectBitNames(masks: string[]): Set<string> {
  const names = new Set<string>();
  for (const mask of masks) {
    for (const m of mask.matchAll(/\bsbit\s+([A-Za-z_]\w*)\s*=/g)) {
      names.add(m[1]);
    }
    for (const m of mask.matchAll(/\b__sbit\s+__at\s*\([^)]*\)\s*([A-Za-z_]\w*)/g)) {
      names.add(m[1]);
    }
    for (const m of mask.matchAll(/\b(?:__bit|bit)\s+([^;()]+);/g)) {
      for (const decl of splitTopLevel(m[1])) {
        const dm = /^\s*([A-Za-z_]\w*)/.exec(decl);
        if (dm && dm[1] !== undefined) names.add(dm[1]);
      }
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// 各遍处理
// ---------------------------------------------------------------------------

/**
 * 第一遍（扫描，不改文本）：收集 sfr 名字表 + 给 bdata 变量分配位寻址区地址。
 * sfr 两种写法都收：Keil 的 `sfr P1 = 0x90;` 和 SDCC 的 `__sfr __at (0x90) P1;`
 * （混写的文件里，sbit 引用 SDCC 风格声明过的 SFR 也能算出地址）。
 * 注意：表是本函数的局部副本，绝不污染模块级常量（convertKeilToSdcc 必须是纯函数）。
 */
function collectDeclarations(
  out: PassOutput,
  masks: string[],
  sfrTable: Record<string, number>,
): Map<string, BdataVar> {
  const bdataVars = new Map<string, BdataVar>();
  let nextAddr = 0x20; // 片内位寻址区 0x20~0x2F 共 16 字节，按出现顺序分配

  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    for (const m of mask.matchAll(
      /\b(?:__sfr|sfr)\s+(?:__at\s*\(\s*(0[xX][0-9a-fA-F]+|\d+)\s*\)\s*(\w+)|(\w+)\s*=\s*(0[xX][0-9a-fA-F]+|\d+))/g,
    )) {
      const addrText = m[1] ?? m[4];
      const name = m[2] ?? m[3];
      if (addrText !== undefined && name !== undefined && !(name in sfrTable)) {
        sfrTable[name] = Number(addrText);
      }
    }
    // bdata 变量：一行里可能有多个语句，从左往右逐个语句处理
    let pos = 0;
    for (;;) {
      const rel = mask.slice(pos).search(/\bbdata\b/);
      if (rel < 0) break;
      const kwStart = pos + rel;
      if (isMemberAccess(mask, kwStart)) {
        pos = kwStart + 5;
        continue;
      }
      const semi = mask.indexOf(';', kwStart);
      if (semi < 0) {
        out.diagnostics.push({
          line: li + 1,
          severity: 'warning',
          message: 'bdata 声明写到了多行，没有放进位寻址区，后面用 sbit 指到它会出错。',
          hint: '把这条 bdata 声明写在同一行里。',
        });
        break;
      }
      const info = parseBdataDecl(mask, kwStart, semi);
      if (info) allocateBdataDecls(out, li, info, bdataVars, () => nextAddr, (n) => (nextAddr = n));
      pos = semi + 1;
    }
  }
  return bdataVars;
}

/** 给一条声明里的每个变量分配地址并登记 */
function allocateBdataDecls(
  out: PassOutput,
  li: number,
  info: BdataDeclInfo,
  bdataVars: Map<string, BdataVar>,
  getNext: () => number,
  setNext: (n: number) => void,
): void {
  const prefix = info.prefix;
  // 元素大小（Keil 的 int 是 2 字节，SDCC mcs51 的 int 也是 2 字节）
  let size = 0;
  if (/\blong\b/.test(prefix)) size = 4;
  else if (/\b(?:int|short)\b/.test(prefix)) size = 2;
  else if (/\bchar\b/.test(prefix)) size = 1;
  else if (/\b(?:float|double)\b/.test(prefix)) size = 4;
  if (size === 0) {
    out.diagnostics.push({
      line: li + 1,
      severity: 'error',
      message: '这行 bdata 声明认不出类型（char/int/long…），转换不了。',
      hint: '写成“unsigned char bdata 名字;”这样的标准形式。',
    });
    return;
  }
  for (const decl of info.decls) {
    const dm = /^\s*(\w+)\s*(\[\s*(\d+)?\s*\])?/.exec(decl);
    if (!dm || dm[1] === undefined) continue;
    const name = dm[1];
    let count = 1;
    if (dm[2] !== undefined) {
      if (dm[3] !== undefined) {
        count = Number(dm[3]);
      } else {
        // [] 无长度：看有没有 = {...} 初始化，有就数元素个数
        const init = decl.slice(dm[0].length).trimStart();
        if (init.startsWith('=')) {
          const brace = init.indexOf('{');
          const endBrace = init.lastIndexOf('}');
          if (brace >= 0 && endBrace > brace) {
            count = splitTopLevel(init.slice(brace + 1, endBrace)).length;
          }
        } else {
          out.diagnostics.push({
            line: li + 1,
            severity: 'error',
            message: `bdata 数组 ${name} 没写长度，不知道要占位寻址区几个字节。`,
            hint: '把数组长度写成数字，比如 unsigned char bdata buf[4];',
          });
          continue;
        }
      }
    }
    const bytes = size * count;
    const next = getNext();
    if (next + bytes > 0x30) {
      out.diagnostics.push({
        line: li + 1,
        severity: 'error',
        message: `bdata 变量 ${name} 放不下。片内位寻址区 0x20~0x2F 共 16 字节，只剩 ${0x30 - next} 字节，它要 ${bytes} 字节。`,
        hint: '删掉或改小一些 bdata 变量。也可以改成普通变量，不用 sbit 指到它。',
      });
      continue;
    }
    bdataVars.set(name, { byte: next, size, count });
    setNext(next + bytes);
  }
}

/** 改写 bdata 声明：unsigned char bdata a, b; → unsigned char __data __at (0x20) a; __data __at (0x21) b; */
function rewriteBdataLines(out: PassOutput, masks: string[], bdataVars: Map<string, BdataVar>): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    const edits: Edit[] = [];
    let pos = 0;
    for (;;) {
      const rel = mask.slice(pos).search(/\bbdata\b/);
      if (rel < 0) break;
      const kwStart = pos + rel;
      if (isMemberAccess(mask, kwStart)) {
        pos = kwStart + 5;
        continue;
      }
      const semi = mask.indexOf(';', kwStart);
      if (semi < 0) break; // 跨行声明：collectDeclarations 已给诊断
      const info = parseBdataDecl(mask, kwStart, semi);
      pos = semi + 1;
      if (!info) continue;
      const chunks: string[] = [];
      let firstDetail = '';
      for (const decl of info.decls) {
        const dm = /^\s*(\*)?\s*(\w+)/.exec(decl);
        const isPtr = !!(dm && dm[1] !== undefined);
        const name = dm && dm[2] !== undefined ? dm[2] : '';
        const alloc = !isPtr && name !== '' && bdataVars.has(name) ? bdataVars.get(name) : undefined;
        if (alloc) {
          const at = `__data __at (0x${alloc.byte.toString(16).toUpperCase()}) ${decl.trimStart()}`;
          chunks.push(chunks.length === 0 ? at : ', ' + at);
          if (firstDetail === '') {
            firstDetail = `bdata 变量 ${name} 放进片内位寻址区 0x${alloc.byte
              .toString(16)
              .toUpperCase()}。SDCC 没有 bdata，只能固定地址，sbit 才能指到它的位`;
          }
        } else {
          const d = decl.trimStart();
          chunks.push(chunks.length === 0 ? d : ', ' + d);
        }
      }
      const newHead = info.prefix === '' ? '' : info.prefix + ' ';
      edits.push({
        start: info.stmtStart,
        end: info.semi + 1,
        text: newHead + chunks.join('') + ';',
        kind: 'bdata',
        detail: firstDetail === '' ? 'bdata 声明改写' : firstDetail,
      });
    }
    flushEdits(out, li, edits);
  }
}

/** 这些寄存器是纯数据字节，按位 |= / &= 没有意义（Q52，R5 b09：SP、SBUF），建议整字节读写 */
const BYTE_ONLY_SFRS: ReadonlySet<string> = new Set(['sp', 'sbuf', 'dpl', 'dph']);

/** 非 8 整除地址的 SFR 用 sbit 时的中文报错（Q48 第 4 条：TMOD^0 / TH0^1 / 用户声明的 0x96 这类）。
 *  Q52（R5 b14）：建议里补上「读」的写法；SP、SBUF 这类整字节寄存器不再教 |= 某一位 */
function pushNotBitAddressable(out: PassOutput, li: number, column: number, name: string, base: string, bit: number, expr: string): void {
  const mask = bit <= 7 ? '0x' + (1 << bit).toString(16).toUpperCase().padStart(2, '0') : '';
  const byteOnly = BYTE_ONLY_SFRS.has(base.toLowerCase());
  let message: string;
  let hint: string;
  if (bit > 7) {
    message = `${base} 不能按位用，位号 ${bit} 也超出 0~7 了（${expr} 这样写不行）。`;
    hint = `位号只能是 0~7。要单独改 ${base} 的某一位，用 ${base} |= 0x01 这样的写法。`;
  } else if (byteOnly) {
    message = `${base} 不能按位用。${base} 是整字节的寄存器，只能整个一起读写，要判断某一位写 (${base} & ${mask}) != 0。`;
    hint = `用到 ${name} 的地方改成整字节的写法，比如 ${base} = 数值;，然后把这行 sbit 删掉。`;
  } else {
    message = `${base} 不能按位用。要置这一位写 ${base} |= ${mask}，要清这一位写 ${base} &= ~${mask}，要判断这一位写 (${base} & ${mask}) != 0。`;
    hint = `用到 ${name} 的地方：置 1 改成 ${base} |= ${mask};，清 0 改成 ${base} &= ~${mask};，判断改成 (${base} & ${mask}) != 0，然后把这行 sbit 删掉。`;
  }
  out.diagnostics.push({
    line: li + 1,
    column,
    severity: 'error',
    message,
    hint,
  });
}

/** include 过的兼容头文件：lower 用来查表（头文件表里存的是小写），raw 照学生写的拼法显示（Q52，R5 g02） */
interface IncludedHeader {
  lower: string;
  raw: string;
}

/**
 * 学生 include 的兼容头文件列表（按 include 顺序）。
 * 给 sbit 撞名检查用：撞名的判断只对「他真的 include 了的那份头文件」做。
 */
function collectIncludedCompatHeaders(masks: string[]): IncludedHeader[] {
  const names: IncludedHeader[] = [];
  for (const mask of masks) {
    const m = /^\s*#\s*include\s*[<"]\s*([\w.]+?)\s*[>"]/.exec(mask);
    const raw = m && m[1] ? m[1] : '';
    const lower = raw.toLowerCase();
    if (lower && lower in COMPAT_HEADERS_IMPL && !names.some((h) => h.lower === lower)) names.push({ lower, raw });
  }
  return names;
}

/** 学生这行 sbit（基址^位 形式）算出来的位地址；基址认不出 / 不能位寻址 / 位号超了返回 undefined。
 *  判断「和头文件里已有的位是不是同一个」用（Q52，R5 g07/g08） */
function quickSbitAddr(expr: string, sfrTable: Record<string, number>): number | undefined {
  const refQuick = /^(\w+)\s*\^\s*(\d+)$/.exec(expr);
  if (!refQuick || refQuick[1] === undefined || refQuick[2] === undefined) return undefined;
  const bitNo = Number(refQuick[2]);
  const baseAddr = sfrTable[refQuick[1]];
  if (baseAddr === undefined || baseAddr % 8 !== 0 || bitNo > 7) return undefined;
  return baseAddr + bitNo;
}

/** 转换 sbit 声明：sbit LED = P1^0; → __sbit __at (0x90) LED; */
function convertSbit(
  out: PassOutput,
  masks: string[],
  sfrTable: Record<string, number>,
  bdataVars: Map<string, BdataVar>,
  includedHeaders: IncludedHeader[],
): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(/\bsbit\s+(\w+)\s*=\s*([^;]+?)\s*;/g)) {
      const name = m[1];
      const expr = m[2].trim();
      let addr: number | undefined;
      let detail = '';
      // Q48（R9 第 5 条）：sbit 的名字和头文件里已有的撞了（B、F0 这些）。头文件里的名字是先占的，
      // 真编会报「Duplicate symbol」+ 一条行号指到头文件里的 error 177，学生看不懂为什么「第 70 行」在自己文件里。
      // 这里直接用他的话告诉他换名字；转换照做（地址是对的，换了名字就能用）
      const owned = includedHeaders.length
        ? COMPAT_HEADER_SYMBOLS.get(name.toLowerCase())?.find((o) => includedHeaders.some((h) => h.lower === o.file) && o.name === name)
        : undefined;
      if (owned) {
        // Q52（R5 g02）：头文件名照学生 include 的写法显示（他写 REG52.H 就说 REG52.H，别一屏两种拼法）
        const headerDisplay = includedHeaders.find((h) => h.lower === owned.file)?.raw ?? owned.file;
        // Q52（R5 g07/g08）：学生照课本抄的位（sbit EA = IE^7）和头文件里的定义是同一个位——
        // 这行删掉就能用，教「换名字」反而要他改一堆地方。位不一样才是真撞名，才教换
        const hdrBit = COMPAT_HEADER_SBIT_ADDRS.get(name.toLowerCase());
        const studentAddr = quickSbitAddr(expr, sfrTable);
        if (hdrBit !== undefined && studentAddr !== undefined && studentAddr === hdrBit.addr) {
          out.diagnostics.push({
            line: li + 1,
            column: (m.index ?? 0) + 1,
            severity: 'error',
            message: `${name} 这个名字 ${headerDisplay} 里已经有了，和你写的是同一个位。这行 sbit 删掉，${name} 直接用。`,
            hint: `${headerDisplay} 里定义的 ${name} 就是 ${expr} 这一位。把这行删掉就行，用到 ${name} 的地方不用改。`,
          });
        } else {
          out.diagnostics.push({
            line: li + 1,
            column: (m.index ?? 0) + 1,
            severity: 'error',
            message: `${name} 这个名字 ${headerDisplay} 里已经有了，换一个。`,
            hint: `给这个位换个别的名字（比如 ${name}1），用到它的地方一起改。`,
          });
        }
      }
      const ref = /^(\w+)\s*(?:\[\s*(\d+)\s*\])?\s*\^\s*(\d+)$/.exec(expr);
      const lit = /^(0[xX][0-9a-fA-F]+|\d+)$/.exec(expr);
      if (ref && ref[1] !== undefined && ref[3] !== undefined) {
        const bit = Number(ref[3]);
        const base = ref[1];
        const idx = ref[2] !== undefined ? Number(ref[2]) : 0;
        const sfrAddr = sfrTable[base];
        const bv = bdataVars.get(base);
        if (sfrAddr !== undefined) {
          // 位号查范围（Q28）：课本上「一个口 8 根线」，位号只能是 0~7。
          // 以前 0x90+9=0x99 悄悄指向别的寄存器的位（P1^9 实际改了 SCON.1），程序不报错但行为全错。
          if (bit > 7) {
            out.diagnostics.push({
              line: li + 1,
              column: (m.index ?? 0) + 1,
              severity: 'error',
              message: `sbit ${name} = ${expr}; 的位号 ${bit} 不对。一个口只有 0~7 共 8 个位（${base}^0 ~ ${base}^7），没有「${base}^${bit}」这一位。`,
              hint: `把「^」后面的数字改成 0~7 里的一个。接在 ${base}.0 上就写 sbit ${name} = ${base}^0;。改好后，编译器跟着报的几条「不认识 sbit」的错会一起消失。`,
            });
            continue;
          }
          // Q48（R9 第 4 条 + 主会话 12-19 定谳）：地址不能被 8 整除的 SFR 不能位寻址。
          // 以前用户 sfr 声明在任意地址都照字面换算（sfr WEIRD=0x96; sbit w=WEIRD^1 → 0x97 是 Q28 之前的约定），
          // 真芯片上这样的 sbit 会写进别的 SFR——编过了但行为全错，所以拦下报中文 error
          if (sfrAddr % 8 !== 0) {
            pushNotBitAddressable(out, li, (m.index ?? 0) + 1, name, base, bit, expr);
            continue;
          }
          addr = sfrAddr + bit;
          detail = `sbit ${name} = ${expr}; → __sbit __at (0x${addr
            .toString(16)
            .toUpperCase()}) ${name};（位地址 = SFR 地址 0x${sfrAddr
            .toString(16)
            .toUpperCase()} + 位 ${bit}）`;
        } else if (bv) {
          // bdata 变量：位号上限由变量的字节数决定（char 8 个位、int 16 个位、long 32 个位），
          // 数组下标上限由声明的元素个数决定——超了也是悄悄算到别的变量的位上（Q28）
          const maxBit = bv.size * 8;
          if (idx >= bv.count) {
            out.diagnostics.push({
              line: li + 1,
              column: (m.index ?? 0) + 1,
              severity: 'error',
              message: `sbit ${name} = ${expr}; 的下标 ${idx} 超出了。${base} 只声明了 ${bv.count} 个元素，下标要写 0 ~ ${bv.count - 1}。`,
              hint: `把「[ ]」里的下标改小，或者把 ${base} 的声明开大一点。`,
            });
            continue;
          }
          if (bit >= maxBit) {
            out.diagnostics.push({
              line: li + 1,
              column: (m.index ?? 0) + 1,
              severity: 'error',
              message: `sbit ${name} = ${expr}; 的位号 ${bit} 超出了。${base} 是 ${bv.size} 字节变量，只有 0 ~ ${maxBit - 1} 共 ${maxBit} 个位，没有「${base}^${bit}」这一位。`,
              hint: `把「^」后面的数字改成 0 ~ ${maxBit - 1} 里的一个。`,
            });
            continue;
          }
          const byte = bv.byte + idx * bv.size;
          addr = (byte - 0x20) * 8 + bit;
          detail = `sbit ${name} = ${expr}; → __sbit __at (0x${addr
            .toString(16)
            .toUpperCase()}) ${name};（bdata 变量在 0x${byte
            .toString(16)
            .toUpperCase()}，位地址 = (0x${byte.toString(16).toUpperCase()}-0x20)*8 + ${bit}）`;
        } else {
          // Q48（R9 第 4 条）：TMOD / TH0 这类是头文件里有的寄存器，但地址不能被 8 整除、不能位寻址。
          // 以前的 hint「在这个 sbit 之前用 sfr 声明它」照做能编过，位地址却指到别处（c10b 实证 GATE 落在 0x89）——换掉
          const hdr = COMPAT_HEADER_SFR_ADDRS.get(base.toLowerCase());
          if (hdr && hdr.addr % 8 !== 0) {
            pushNotBitAddressable(out, li, (m.index ?? 0) + 1, name, base, bit, expr);
            continue;
          }
          out.diagnostics.push({
            line: li + 1,
            column: (m.index ?? 0) + 1,
            severity: 'error',
            message: `sbit ${name} = ${expr}; 里的“${base}”认不出来。它不是标准 8051 的位寻址 SFR，也不是本文件里 sfr / bdata 声明过的名字。`,
            hint: `查一下“${base}”的拼写；如果是自己声明的寄存器，在这个 sbit 之前用 sfr 声明它，比如 sfr ${base} = 0x??;`,
          });
          continue;
        }
      } else if (lit && lit[1] !== undefined) {
        // 绝对位地址查范围（Q28）：位地址在片内只有 0x00~0xFF（0x00~0x7F 是 RAM 位、0x80~0xFF 是 SFR 位），
        // 超出的一律是笔误，以前会悄悄写进 __at 指到不存在的地方
        const litAddr = Number(lit[1]);
        if (litAddr > 0xff) {
          out.diagnostics.push({
            line: li + 1,
            column: (m.index ?? 0) + 1,
            severity: 'error',
            message: `sbit ${name} = ${expr}; 的位地址 0x${litAddr.toString(16).toUpperCase()} 超出了范围。位地址只能在 0x00 ~ 0xFF 之间，0x00~0x7F 是片内 RAM 的位，0x80~0xFF 是寄存器的位。`,
            hint: '查一下这个数是不是多敲了一位。想给 P1.0 起别名，直接写 sbit 名字 = P1^0;。',
          });
          continue;
        }
        addr = litAddr;
        detail = `sbit ${name} = ${expr}; → __sbit __at (0x${addr
          .toString(16)
          .toUpperCase()}) ${name};（绝对位地址）`;
      } else {
        out.diagnostics.push({
          line: li + 1,
          column: (m.index ?? 0) + 1,
          severity: 'error',
          message: `sbit ${name} = ${expr}; 这种写法转换器认不出来。`,
          hint: '写成 sbit 名字 = SFR^位; 或 sbit 名字 = 位地址; 的形式。',
        });
        continue;
      }
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `__sbit __at (0x${addr.toString(16).toUpperCase()}) ${name};`,
        kind: 'sbit',
        detail,
      });
    }
    flushEdits(out, li, edits);
  }
}

/** 转换 sfr / sfr16 声明：sfr P1 = 0x90; → __sfr __at (0x90) P1; */
function convertSfr(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(/\b(sfr16|sfr)\s+(\w+)\s*=\s*(0[xX][0-9a-fA-F]+|\d+)\s*;/g)) {
      const is16 = m[1] === 'sfr16';
      const name = m[2] ?? '';
      const addr = m[3] ?? '';
      const kw = is16 ? '__sfr16' : '__sfr';
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `${kw} __at (${addr}) ${name};`,
        kind: 'sfr',
        detail: `sfr${is16 ? '16' : ''} ${name} = ${addr}; → ${kw} __at (${addr}) ${name};`,
      });
    }
    flushEdits(out, li, edits);
  }
}

/**
 * Keil 把存储类写进括号里的函数指针声明：void (code *tab[2])(void)。
 * SDCC 不认「(__code *tab)」这种摆法（语法错），要把限定词挪到 * 的后面：
 * void (* __code tab[2])(void)，含义不变（指针本体放在 code 区）。
 * 强制转换 (u8 code *)x 里 * 后面没有名字，匹配不到，留给 convertStorage 原位处理
 * （实测 SDCC 认 (u8 __code *) 这种强制转换写法）。
 */
function convertParenQualifiers(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(/\(\s*(code|xdata|data|idata|pdata|bdata)\s+\*\s*([A-Za-z_]\w*)/g)) {
      const kw = m[1] === 'bdata' ? 'data' : m[1];
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `(* __${kw} ${m[2]}`,
        kind: 'storage',
        detail: `函数指针声明里的「${m[1]}」挪到 * 的后面。SDCC 不认「(${m[1]} *名字)」这种摆法，含义不变，指针本体放在${m[1]}区`,
      });
    }
    flushEdits(out, li, edits);
  }
}

/** 存储类关键字与 bit 类型 */
function convertStorage(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    // 五个存储类关键字
    for (const m of mask.matchAll(/\b(?:data|idata|pdata|xdata|code)\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      const kw = m[0];
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: '__' + kw,
        kind: 'storage',
        detail: `Keil 的存储类「${kw}」→ SDCC 的「__${kw}」，含义相同，都是把变量放在哪块存储区`,
      });
    }
    // 剩下的 bdata（指针写法）：位寻址区在 data 区内，统一转成 __data
    for (const m of mask.matchAll(/\bbdata\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: '__data',
        kind: 'storage',
        detail: 'Keil 的「bdata」→ SDCC 的「__data」。位寻址区在 data 区里，这种指针写法不用固定到具体字节',
      });
    }
    // bit 类型：SDCC 里要写成 __bit
    for (const m of mask.matchAll(/\bbit\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: '__bit',
        kind: 'storage',
        detail: 'Keil 的「bit」类型 → SDCC 的「__bit」',
      });
    }
    flushEdits(out, li, edits);
  }
}

/**
 * ~位变量 → !位变量（一个字符换一个字符，行长度不变）。
 * 为什么改：课本最经典的「LED = ~LED; 翻转灯」在 Keil C51 里是对的（位提升成 0/1 再取反，
 * 赋回位变量就是翻转）；SDCC 会把它提升成整数取反后按位赋回，实测编译出的是“永远置 1”
 * （反汇编 SETB，灯不闪，SDCC 自己也报 warning 180）。换成 ! 两边都是翻转。
 * 只动已声明为 sbit / bit / __bit 的名字（collectBitNames 收集）；拿不准的不改。
 */
function convertBitNot(out: PassOutput, masks: string[], bitNames: Set<string>): void {
  if (bitNames.size === 0) return;
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(/~\s*([A-Za-z_]\w*)/g)) {
      const name = m[1];
      if (name === undefined || !bitNames.has(name)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + 1, // 只换 ~ 这一个字符
        text: '!',
        kind: 'other',
        detail: `「~${name}」是对位变量取反。Keil 里就是翻转，SDCC 会把它提升成整数取反，赋回位变量恒为 1，灯不闪。换成「!${name}」两边都是翻转，长度不变`,
      });
    }
    flushEdits(out, li, edits);
  }
}

/**
 * interrupt n / using m → __interrupt(n) / __using(m)（写在函数头换行之后也一样处理）。
 * 顺带把中断服务函数的空参数表 () 补成 (void)：课本例程常写 void Timer0Routine() interrupt 1，
 * SDCC 见到空参数表会多一条「函数声明没有原型」的警告，补上就没有了。
 */
function convertInterrupt(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    // 同一行：名字() 后面跟着 interrupt
    for (const m of mask.matchAll(/(\w+)\(\s*\)(?=\s*(?:interrupt|__interrupt)\b)/g)) {
      const start = (m.index ?? 0) + m[1].length;
      edits.push({
        start,
        end: start + (m[0].length - m[1].length),
        text: '(void)',
        kind: 'interrupt',
        detail: `中断服务函数「${m[1]}()」的空参数表补成「(void)」，SDCC 见到空参数表会多一条警告`,
      });
    }
    // 函数头和 interrupt 分两行写：上一行以 名字() 结尾、本行以 interrupt/using 开头
    if (li > 0 && /^\s*(?:interrupt|using)\s+[0-9]/.test(mask)) {
      const prevMask = masks[li - 1];
      if (!/\b(?:interrupt|__interrupt)\b/.test(prevMask)) {
        const pm = /(\w+)\(\s*\)\s*$/.exec(prevMask);
        if (pm) {
          const start = (pm.index ?? 0) + pm[1].length;
          const end = start + (pm[0].length - pm[1].length);
          out.lines[li - 1] = out.lines[li - 1].slice(0, start) + '(void)' + out.lines[li - 1].slice(end);
          out.findings.push({
            line: li,
            kind: 'interrupt',
            detail: `上一行中断服务函数「${pm[1]}()」的空参数表补成「(void)」，SDCC 见到空参数表会多一条警告`,
          });
        }
      }
    }
    for (const m of mask.matchAll(/\binterrupt\s+([0-9]+)\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `__interrupt(${m[1]})`,
        kind: 'interrupt',
        detail: `Keil 的「interrupt ${m[1]}」→ SDCC 的「__interrupt(${m[1]})」，中断号不变`,
      });
    }
    for (const m of mask.matchAll(/\busing\s+([0-9]+)\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `__using(${m[1]})`,
        kind: 'using',
        detail: `Keil 的「using ${m[1]}」→ SDCC 的「__using(${m[1]})」，选第 ${m[1]} 组工作寄存器`,
      });
    }
    flushEdits(out, li, edits);
  }
}

/**
 * _at_ 地址 → __at (地址)（后面跟 ; 或 = 的两种形式都一样处理）。
 * 注意位置：Keil 把 _at_ 写在变量名后面（x _at_ 0x30），SDCC 的 __at 必须写在
 * 变量名前面（__at (0x30) x），所以这里要把变量名搬个位置。
 */
function convertAt(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(
      /([A-Za-z_]\w*(?:\s*\[[^\]]*\])?)\s*_at_\s*(0[xX][0-9a-fA-F]+|\d+)/g,
    )) {
      const decl = m[1].replace(/\s+/g, ' ');
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: `__at (${m[2]}) ${decl}`,
        kind: 'at',
        detail: `Keil 的「${decl} _at_ ${m[2]}」→ SDCC 的「__at (${m[2]}) ${decl}」。都是把变量固定在同一个地址，SDCC 的 __at 要写在名字前面，位置搬一下`,
      });
    }
    flushEdits(out, li, edits);
  }
}

/** reentrant → __reentrant */
function convertReentrant(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const mask = masks[li];
    if (/^\s*#/.test(mask)) continue;
    const edits: Edit[] = [];
    for (const m of mask.matchAll(/\breentrant\b/g)) {
      if (isMemberAccess(mask, m.index ?? 0)) continue;
      edits.push({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        text: '__reentrant',
        kind: 'other',
        detail: 'Keil 的「reentrant」（可重入函数）→ SDCC 的「__reentrant」',
      });
    }
    flushEdits(out, li, edits);
  }
}

/** #pragma 整行换成注释（Keil 的 pragma 是给 Keil 编译器看的，SDCC 用不上） */
function convertPragma(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    if (!/^\s*#\s*pragma\b/.test(masks[li])) continue;
    const original = out.lines[li].trim();
    out.lines[li] = `// SNCC：这一行的 #pragma 已忽略，它是给 Keil 编译器看的，SDCC 不需要${original}`;
    out.findings.push({
      line: li + 1,
      kind: 'pragma',
      detail: '#pragma 行整行注释掉',
    });
  }
}

/** #include 指到内置兼容头文件的，记一条“这行不用改”的说明 */
function noteIncludes(out: PassOutput, masks: string[]): void {
  for (let li = 0; li < out.lines.length; li++) {
    const inc = /^\s*#\s*include\s+(.*)$/.exec(masks[li]);
    if (!inc || inc[1] === undefined) continue;
    const nameM = /([A-Za-z_]\w*\.[A-Za-z]\w*)/.exec(inc[1]);
    const name = nameM && nameM[1] !== undefined ? nameM[1] : undefined;
    if (name !== undefined && name.toLowerCase() in COMPAT_HEADERS_IMPL) {
      out.findings.push({
        line: li + 1,
        kind: 'include',
        detail: `${name} 是 SNCC 内置的兼容头文件，名字和 Keil 的一致，这一行不用改`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 方言检测
// ---------------------------------------------------------------------------

// 学生照课本敲的头文件名有各种大小写（REG52.H / INTRINS.H / REGX52.H 都常见），
// 所以不区分大小写；regx52.h 是 STC 板子（课本视频里 REGX52.H）常用的 8052 头文件名。
const KEIL_INCLUDE_RE =
  /^\s*#\s*include\s+[<\s]*(?:reg51|reg52|regx52|at89x51|at89x52|intrins|absacc)\.h\s*[>\s]*$/i;
const KEIL_PRAGMA_RE =
  /^\s*#\s*pragma\s+(?:SRC|SMALL|COMPACT|LARGE|ROM|SPEED|OT|OPTIMIZE|AREGS|NOAREGS|REGPARMS|NOREGPARMS|DEBUG|CODE|LIST|COND|EJECT|RANGECHECK|IV)\b/i;

/** 检测源码是哪种方言（看有没有 Keil 专属写法；注释/字符串里出现的不算） */
export function detectDialect(source: string): Dialect {
  const lines = source.split(/\r\n|\n/);
  const masks = buildMasks(lines);
  for (let i = 0; i < lines.length; i++) {
    const mask = masks[i];
    if (/^\s*#/.test(mask)) {
      if (KEIL_INCLUDE_RE.test(mask) || KEIL_PRAGMA_RE.test(mask)) return 'keil';
      continue; // 其余预处理行不参与关键字检测
    }
    if (/\b(?:sbit|sfr16|bdata|reentrant|_at_)\b/.test(mask)) return 'keil';
    if (/\binterrupt\s+[0-9]/.test(mask) || /\busing\s+[0-9]/.test(mask)) return 'keil';
    if (/\bbit\s+[A-Za-z_]\w*\s*[;,\)\[=]/.test(mask)) return 'keil';
    for (const m of mask.matchAll(/\b(?:sfr|data|idata|pdata|xdata|code)\b/g)) {
      if (!isMemberAccess(mask, m.index ?? 0)) return 'keil';
    }
  }
  return 'sdcc';
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/** Keil C51 写法 → SDCC 写法。纯函数、不读写磁盘。 */
export function convertKeilToSdcc(input: ConvertInput): ConvertResult {
  const source = input.source;
  const dialect = detectDialect(source);
  if (dialect === 'sdcc') {
    // 纯 SDCC 源码：一个字节都不动
    return { dialect, changed: false, source, findings: [], diagnostics: [] };
  }

  const lines = source.split(/\r\n|\n/);
  const out: PassOutput = { lines, findings: [], diagnostics: [] };
  const sfrTable: Record<string, number> = { ...STANDARD_BIT_SFRS };

  // 第一遍：收集 sfr 名字表 + bdata 分配（不改文本）；顺带收集位变量名字表
  let masks = buildMasks(out.lines);
  const bitNames = collectBitNames(masks);
  const bdataVars = collectDeclarations(out, masks, sfrTable);
  // 学生 include 的兼容头文件（Q48：sbit 撞名检查只对他 include 的那份做）
  const includedHeaders = collectIncludedCompatHeaders(masks);
  // 第二遍：改写 bdata 声明（插入 __at）
  rewriteBdataLines(out, masks, bdataVars);
  masks = buildMasks(out.lines);
  // 后续各遍
  convertSbit(out, masks, sfrTable, bdataVars, includedHeaders);
  masks = buildMasks(out.lines);
  convertSfr(out, masks);
  masks = buildMasks(out.lines);
  convertParenQualifiers(out, masks);
  masks = buildMasks(out.lines);
  convertStorage(out, masks);
  masks = buildMasks(out.lines);
  convertBitNot(out, masks, bitNames);
  masks = buildMasks(out.lines);
  convertInterrupt(out, masks);
  masks = buildMasks(out.lines);
  convertAt(out, masks);
  masks = buildMasks(out.lines);
  convertReentrant(out, masks);
  masks = buildMasks(out.lines);
  convertPragma(out, masks);
  noteIncludes(out, masks);

  // 行数守约：万一哪一遍改出了行数变化（理论上不可能，所有替换都在行内），宁可放弃也不错位
  if (out.lines.length !== lines.length) {
    return { dialect, changed: false, source, findings: [], diagnostics: [] };
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const converted = out.lines.join(eol);
  return {
    dialect,
    changed: converted !== source,
    source: converted,
    findings: out.findings,
    diagnostics: out.diagnostics,
  };
}
