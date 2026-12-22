/**
 * 编译符号表：从 SDCC 的 .map / .sym 文件里解析出全局变量和函数的名字、地址、空间。
 * 调试面板的“看变量”靠它。
 *
 * 格式是拿本机 SDCC 4.4.0 的真实产物验证过的（见 work/w2/summary.md）：
 * - .map（sdld）每个区一段符号行 `[C:/D:/裸] 6位hex  _名字[  模块名]`，值是链接后的绝对地址
 *   （PSEG 例外：值是页内偏移）；位变量（BSEG）不出现在 .map 里。
 * - .sym（ASxxxx）没有 C 类型信息，只有作用域标志；位变量只在这里出现，值是区内偏移。
 * 所以：地址/大小从 .map 来，位变量从 .sym 补，类型一律解析不出来（就不填）。
 */
import type { SymbolEntry } from '@sncc/protocol';

/**
 * 兼容头文件（keil2sdcc 的 reg51/reg52/regx52/at89x…）和 SDCC 自带 8051.h/8052.h 里
 * 定义的 SFR / 位名。这些是“系统”符号，不该出现在学生的变量表里。
 * 学生自己 __sbit __at(0x90) LED 这类名字不在表里，会正常留下。
 */
const HEADER_SFR_NAMES = new Set([
  'ACC', 'AC', 'AUXR', 'B', 'CP_RL2', 'CY', 'C_T2', 'DPH', 'DPL', 'DPTR', 'EA', 'ES', 'ET0', 'ET1', 'ET2',
  'EX0', 'EX1', 'EXEN2', 'EXF2', 'F0', 'F1', 'IE', 'IE0', 'IE1', 'INT0', 'INT1', 'IP', 'IT0', 'IT1', 'OV', 'P',
  'P0', 'P1', 'P2', 'P3', 'PCON', 'PS', 'PSW', 'PT0', 'PT1', 'PT2', 'PX0', 'PX1', 'RB8', 'RCAP2H', 'RCAP2L',
  'RCLK', 'RD', 'REN', 'RI', 'RS0', 'RS1', 'RXD', 'SBUF', 'SCON', 'SM0', 'SM1', 'SM2', 'SP', 'T0', 'T1', 'T2',
  'T2CON', 'T2EX', 'T2MOD', 'TB8', 'TCLK', 'TCON', 'TF0', 'TF1', 'TF2', 'TH0', 'TH1', 'TH2', 'TI', 'TL0', 'TL1',
  'TL2', 'TMOD', 'TR0', 'TR1', 'TR2', 'TXD', 'WR',
  ...Array.from({ length: 32 }, (_, i) => `P${i >> 3}_${i & 7}`),
  ...Array.from({ length: 8 }, (_, i) => `T2CON_${i}`),
]);

/** 区大小可信 = 这个区只装用户数据。DSEG 垫了栈空间、CONST 垫了字符串字面量，区尾都不是最后一个变量的末尾 */
const EXACT_SIZE_AREAS = new Set(['XSEG', 'XISEG', 'ISEG', 'PSEG']);

/** 'abs' 标记 .ABS. 区：绝对地址符号（SFR、__at 变量），按地址值再细分空间 */
type Space = SymbolEntry['space'] | 'abs';

interface AreaKind {
  space: Space;
  code: 'function' | 'data';
}

/** 区名 + 属性 → 空间 / 是不是函数区。返回 null 表示链接器内部区，跳过 */
function classifyArea(name: string, attrs: string): AreaKind | null {
  switch (name) {
    case 'ABS': // .map 里写的是 ".  .ABS."，归一化后是 ABS
      return { space: 'abs', code: 'data' };
    case 'DSEG':
    case 'OSEG':
      return { space: 'data', code: 'data' };
    case 'ISEG':
      return { space: 'idata', code: 'data' };
    case 'BSEG':
      return { space: 'bit', code: 'data' };
    case 'XSEG':
    case 'XISEG':
    case 'PSEG':
    case 'XABS':
      return { space: 'xdata', code: 'data' };
    case 'CONST':
    case 'XINIT':
    case 'CABS':
      // code 空间里的数据（const 表、字符串、初始化镜像），不是函数
      return { space: 'code', code: 'data' };
    case 'HOME':
    case 'CSEG':
    case 'GSFINAL':
      return { space: 'code', code: 'function' };
    case 'SSEG':
    case 'BSEG_BYTES':
      return null; // 栈、位变量的字节容器——内部区
    default:
      if (/^GSINIT\d*$/.test(name)) return { space: 'code', code: 'function' };
      if (/^REG_BANK_\d$/.test(name)) return null;
      // 认不得的区名按属性兜底
      if (/\bBIT\b/.test(attrs)) return { space: 'bit', code: 'data' };
      if (/\bXDATA\b/.test(attrs)) return { space: 'xdata', code: 'data' };
      if (/\bCODE\b/.test(attrs)) return { space: 'code', code: 'function' };
      return null;
  }
}

interface RawSym {
  /** 最终地址（PSEG 已换算成片外字节地址） */
  addr: number;
  name: string;
  space: SymbolEntry['space'];
  isFunction: boolean;
  /** 推“最后一个符号”的大小用 */
  areaName: string;
  areaEnd: number;
  areaSizeExact: boolean;
  /** .ABS. 里的绝对地址符号：不参与相邻大小推算（__at 变量之间有空洞） */
  abs: boolean;
}

/** 去掉 SDCC 给 C 名字加的前导下划线。汇编层以 __ 开头的是 SDCC 内部符号（__start__stack、
 * __sdcc_gsinit_startup 这类，汇编里直接定义、没有再加前导下划线） */
function cleanName(raw: string): string | null {
  if (!raw.startsWith('_') || raw.startsWith('__')) return null;
  const name = raw.slice(1);
  if (HEADER_SFR_NAMES.has(name)) return null;
  return name;
}

/** .map 的区头：区名 地址 大小 = N. bytes (属性) */
const areaRe = /^[\t ]*(.+?)[\t ]{2,}([0-9A-Fa-f]{8})[\t ]+([0-9A-Fa-f]{8})[\t ]*=[\t ]*[\d.]+ bytes \(([^)]*)\)[\t ]*$/;
/** .map 的符号行：可选 C:/D:/X:/I:/B:/P: 前缀 + 6~8 位十六进制地址 + 名字 +（可选）模块名 */
const mapSymRe = /^[\t ]*(?:(C|D|X|I|B|P):[\t ]+)?([0-9A-Fa-f]{6,8})[\t ]+([A-Za-z_.$][\w.$]*)(?:[\t ]{2,}(\S+))?[\t ]*$/;
/** .sym 的可重定位符号行：` 区号hex _名字 偏移 G…R…`（G=全局，R=相对某个区；值是区内偏移） */
const symRelRe = /^[\t ]*([0-9A-Fa-f]{1,2})[\t ]+(_[\w.$]+)[\t ]+([0-9A-Fa-f]{6,8})[\t ]+G[LRA]*R[LRA]*[\t ]*$/;
/** .map 文件尾的段基址定义：`BSEG = 0x0000` */
const bitBaseRe = /^BSEG[\t ]*=[\t ]*0x([0-9A-Fa-f]+)/m;

/**
 * 解析符号表。两份文本缺一个也能解析（.map 缺了就没有变量，.sym 缺了就没有位变量），
 * 什么都不是就返回空表。
 */
export function parseSymbols(mapText: string, symText: string): SymbolEntry[] {
  const out = new Map<string, SymbolEntry>();
  const sizeGroups = new Map<string, RawSym[]>();
  const push = (group: string, s: RawSym): boolean => {
    if (out.has(s.name)) return false;
    out.set(s.name, { name: s.name, addr: s.addr, space: s.space, isFunction: s.isFunction });
    if (group) {
      // 空组名 = 不参与大小推算（函数、位变量、绝对地址符号）
      const list = sizeGroups.get(group);
      if (list) list.push(s);
      else sizeGroups.set(group, [s]);
    }
    return true;
  };

  // ── .map：按区收集符号 ──
  let area: { name: string; attrs: string; kind: AreaKind | null; addr: number; size: number } | null = null;
  for (const line of mapText.split(/\r?\n/)) {
    const ah = areaRe.exec(line);
    if (ah) {
      // ".  .ABS." → "ABS"：区名里的点号也一并去掉
      const name = ah[1].replace(/[\s.]+/g, '');
      area = { name, attrs: ah[4], kind: classifyArea(name, ah[4]), addr: parseInt(ah[2], 16), size: parseInt(ah[3], 16) };
      continue;
    }
    if (!area || !area.kind) continue;
    const mh = mapSymRe.exec(line);
    if (!mh) continue;
    if (mh[4] !== 'main') continue; // 模块列为空的是链接器内部符号；别的模块是运行库的
    const name = cleanName(mh[3]);
    if (!name) continue;
    const value = parseInt(mh[2], 16);
    let addr = value;
    let space: SymbolEntry['space'];
    let pseg = false;
    if (area.kind.space === 'abs') {
      // .ABS.：按地址分——<0x80 是 data 空间的 __at 变量；0x80~0xFF 只能是 SFR 位（用户 __sbit，
      // 字节 SFR 已被头文件黑名单挡掉；用户自声明的 __sfr 字节会被当成位——已知局限）；≥0x100 是片外
      space = value < 0x80 ? 'data' : value < 0x100 ? 'bit' : 'xdata';
    } else {
      space = area.kind.space;
      pseg = area.name === 'PSEG' || (area.name !== 'XSEG' && area.name !== 'XISEG' && /(^|,)PAG(,|$)/.test(area.attrs));
      if (pseg) {
        // PSEG（pdata）：值是页内偏移，换算成片外字节地址（STC89C52RC 没有片外 RAM，主要图个正确）
        addr = area.addr * 256 + Math.max(0, value - area.addr);
      }
    }
    const isFunction = area.kind.code === 'function' && area.kind.space !== 'abs';
    // 大小推算的分组：data+idata 在同一块 RAM 里连续分配；XSEG/XISEG 连续，PSEG 另一页；
    // code 空间的数据按区名分组（CONST 里混着字符串字面量，别跨区推）
    const group = isFunction
      ? '' // 函数不需要大小
      : area.kind.space === 'abs'
        ? '' // 绝对地址符号之间有空洞，不推
        : area.kind.space === 'bit'
          ? '' // 位变量固定 1
          : space === 'xdata'
            ? pseg
              ? 'xram-pseg'
              : 'xram'
            : space === 'code'
              ? `code-${area.name}`
              : 'ram';
    const added = push(group, {
      addr,
      name,
      space,
      isFunction,
      areaName: area.name,
      areaEnd: pseg ? area.addr * 256 + area.size : area.addr + area.size,
      areaSizeExact: EXACT_SIZE_AREAS.has(area.name),
      abs: area.kind.space === 'abs',
    });
    if (added && space === 'bit') out.get(name)!.size = 1; // 位变量固定 1 位（含 .ABS. 里的 SFR 位）
  }

  // ── .sym：补位变量（BSEG 区段不出现在 .map 里）──
  // 位变量的组特征：组内每个名字在 .map 里都找不到、偏移都 ≤0x7F（位地址范围）。
  const groups = new Map<string, { names: string[]; offsets: number[] }>();
  for (const line of symText.split(/\r?\n/)) {
    const mh = symRelRe.exec(line);
    if (!mh) continue;
    const g = groups.get(mh[1]) ?? { names: [], offsets: [] };
    g.names.push(mh[2]);
    g.offsets.push(parseInt(mh[3], 16));
    groups.set(mh[1], g);
  }
  const baseM = bitBaseRe.exec(mapText);
  const bitBase = baseM ? parseInt(baseM[1], 16) : 0;
  for (const g of groups.values()) {
    if (!g.offsets.every((o) => o <= 0x7f)) continue;
    if (g.names.some((n) => out.has(cleanName(n) ?? ''))) continue; // 这一组在 .map 里见得到，不是位区
    for (let i = 0; i < g.names.length; i++) {
      const name = cleanName(g.names[i]);
      if (!name) continue;
      const added = push('', {
        addr: bitBase + g.offsets[i],
        name,
        space: 'bit',
        isFunction: false,
        areaName: 'BSEG',
        areaEnd: bitBase,
        areaSizeExact: false,
        abs: false,
      });
      if (added) out.get(name)!.size = 1;
    }
  }

  // ── size：同组内相邻符号的地址差；组里最后一个若在“干净的区”里，用区尾补，补不出就不填 ──
  for (const list of sizeGroups.values()) {
    if (!list.length) continue;
    const data = [...list].sort((a, b) => a.addr - b.addr);
    for (let i = 0; i < data.length; i++) {
      let size: number | undefined;
      if (i + 1 < data.length) {
        const d = data[i + 1].addr - data[i].addr;
        if (d > 0) size = d;
      } else if (data[i].areaSizeExact) {
        const d = data[i].areaEnd - data[i].addr;
        if (d > 0) size = d;
      }
      if (size) out.get(data[i].name)!.size = size;
    }
  }

  // ── 排序：空间（data/idata/bit/xdata/code）→ 地址 → 名字 ──
  const order: Record<SymbolEntry['space'], number> = { data: 0, idata: 1, bit: 2, xdata: 3, code: 4 };
  return [...out.values()].sort(
    (a, b) => order[a.space] - order[b.space] || a.addr - b.addr || a.name.localeCompare(b.name),
  );
}
