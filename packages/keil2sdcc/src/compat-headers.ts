/**
 * 兼容头文件：给 SDCC 用的 include 目录内容。
 * 学生 #include <reg52.h> 这一行不用改，靠这些头文件让 SDCC 认得 P0、EA、P1_0 这些名字。
 *
 * 注意：
 * - 不要定义成 8051.h / 8052.h（SDCC 自带这两个，重了会重复定义）；
 * - 课本里 reg51.h + reg52.h、reg52.h + at89x52.h 一起 include 的情况很多，
 *   所以公共部分（核心 SFR/位、T2 部分、引脚位名）各自带独立的内层保护宏，
 *   无论怎么组合 include 都不会重复定义；
 * - reg51/reg52 与 at89x51/at89x52 的位名字做了分工：reg 里只有 RXD/TXD 这类
 *   交替功能名，at89x 里只有 P0_0 这类引脚名；
 * - DPTR 是我们补的（课本有时直接用 DPTR，Keil 的头文件里其实没有）。
 */

const GUARD = 'SNCC_COMPAT_'; // 头文件保护宏统一前缀，避免和用户宏撞名

/** 生成 P0_0 ~ P3_7 这样的引脚位定义（每口 8 位，按 SFR 地址起算） */
function portBits(): string {
  let s = '';
  const ports: Array<[string, number]> = [
    ['P0', 0x80],
    ['P1', 0x90],
    ['P2', 0xa0],
    ['P3', 0xb0],
  ];
  for (const [name, base] of ports) {
    for (let i = 0; i < 8; i++) {
      s += `__sbit __at (0x${(base + i).toString(16).toUpperCase()}) ${name}_${i} ;\n`;
    }
  }
  return s;
}

const REG51_CORE = `#ifndef SNCC_COMPAT_REG51_CORE__
#define SNCC_COMPAT_REG51_CORE__
__sfr __at (0x80) P0   ;
__sfr __at (0x81) SP   ;
__sfr __at (0x82) DPL  ;
__sfr __at (0x83) DPH  ;
__sfr __at (0x87) PCON ;
__sfr __at (0x88) TCON ;
__sfr __at (0x89) TMOD ;
__sfr __at (0x8A) TL0  ;
__sfr __at (0x8B) TL1  ;
__sfr __at (0x8C) TH0  ;
__sfr __at (0x8D) TH1  ;
__sfr __at (0x8E) AUXR ;
__sfr __at (0x90) P1   ;
__sfr __at (0x98) SCON ;
__sfr __at (0x99) SBUF ;
__sfr __at (0xA0) P2   ;
__sfr __at (0xA8) IE   ;
__sfr __at (0xB0) P3   ;
__sfr __at (0xB8) IP   ;
__sfr __at (0xD0) PSW  ;
__sfr __at (0xE0) ACC  ;
__sfr __at (0xF0) B    ;
/* 16 位数据指针（课本有时直接写 DPTR，Keil 头里没有，这里补上） */
__sfr16 __at (0x82) DPTR ;

/* TCON 位 */
__sbit __at (0x8F) TF1 ;
__sbit __at (0x8E) TR1 ;
__sbit __at (0x8D) TF0 ;
__sbit __at (0x8C) TR0 ;
__sbit __at (0x8B) IE1 ;
__sbit __at (0x8A) IT1 ;
__sbit __at (0x89) IE0 ;
__sbit __at (0x88) IT0 ;

/* SCON 位 */
__sbit __at (0x9F) SM0 ;
__sbit __at (0x9E) SM1 ;
__sbit __at (0x9D) SM2 ;
__sbit __at (0x9C) REN ;
__sbit __at (0x9B) TB8 ;
__sbit __at (0x9A) RB8 ;
__sbit __at (0x99) TI  ;
__sbit __at (0x98) RI  ;

/* IE 位 */
__sbit __at (0xAF) EA  ;
__sbit __at (0xAC) ES  ;
__sbit __at (0xAB) ET1 ;
__sbit __at (0xAA) EX1 ;
__sbit __at (0xA9) ET0 ;
__sbit __at (0xA8) EX0 ;

/* IP 位 */
__sbit __at (0xBC) PT1 ;
__sbit __at (0xBB) PS  ;
__sbit __at (0xBA) PX1 ;
__sbit __at (0xB9) PT0 ;
__sbit __at (0xB8) PX0 ;

/* PSW 位 */
__sbit __at (0xD7) CY  ;
__sbit __at (0xD6) AC  ;
__sbit __at (0xD5) F0  ;
__sbit __at (0xD4) RS1 ;
__sbit __at (0xD3) RS0 ;
__sbit __at (0xD2) OV  ;
__sbit __at (0xD0) P   ;

/* P3 交替功能位 */
__sbit __at (0xB7) RD   ;
__sbit __at (0xB6) WR   ;
__sbit __at (0xB5) T1   ;
__sbit __at (0xB4) T0   ;
__sbit __at (0xB3) INT1 ;
__sbit __at (0xB2) INT0 ;
__sbit __at (0xB1) TXD  ;
__sbit __at (0xB0) RXD  ;
#endif /* SNCC_COMPAT_REG51_CORE__ */
`;

const T2_EXTRA = `#ifndef SNCC_COMPAT_REG52_T2__
#define SNCC_COMPAT_REG52_T2__
/* 定时器 2（8052 才有） */
__sfr __at (0xC8) T2CON  ;
__sfr __at (0xC9) T2MOD  ;
__sfr __at (0xCA) RCAP2L ;
__sfr __at (0xCB) RCAP2H ;
__sfr __at (0xCC) TL2    ;
__sfr __at (0xCD) TH2    ;

/* IE / IP 里的定时器 2 位 */
__sbit __at (0xAD) ET2 ;
__sbit __at (0xBD) PT2 ;

/* T2CON 位 */
__sbit __at (0xCF) TF2    ;
__sbit __at (0xCE) EXF2   ;
__sbit __at (0xCD) RCLK   ;
__sbit __at (0xCC) TCLK   ;
__sbit __at (0xCB) EXEN2  ;
__sbit __at (0xCA) TR2    ;
__sbit __at (0xC9) C_T2   ;
__sbit __at (0xC8) CP_RL2 ;

/* P1 口的定时器 2 交替功能位 */
__sbit __at (0x91) T2EX ;
__sbit __at (0x90) T2   ;
#endif /* SNCC_COMPAT_REG52_T2__ */
`;

const PORT_BITS = `#ifndef SNCC_COMPAT_PORT_BITS__
#define SNCC_COMPAT_PORT_BITS__
/* 引脚位名（P0_0 ~ P3_7）：reg51/reg52 里没有这些名字，两边同时 include 也不冲突 */
${portBits()}
#endif /* SNCC_COMPAT_PORT_BITS__ */
`;

const INTRINS_BODY = `/* Keil C51 的内联函数（SDCC 里用等价的 C 写法实现，名字和用法保持一致） */

/* 空指令：机器码就是一条 NOP */
#define _nop_() __asm__("nop")

/* 循环移位：返回 循环左移/右移 n 位后的值（n 按类型的位数取余） */
static unsigned char _crol_(unsigned char c, unsigned int n)
{
    n &= 7;
    if (n == 0) return c;
    return (unsigned char)((unsigned char)(c << n) | (unsigned char)(c >> (8 - n)));
}

static unsigned char _cror_(unsigned char c, unsigned int n)
{
    n &= 7;
    if (n == 0) return c;
    return (unsigned char)((unsigned char)(c >> n) | (unsigned char)(c << (8 - n)));
}

static unsigned int _irol_(unsigned int v, unsigned int n)
{
    n &= 15;
    if (n == 0) return v;
    return (unsigned int)((unsigned int)(v << n) | (unsigned int)(v >> (16 - n)));
}

static unsigned int _iror_(unsigned int v, unsigned int n)
{
    n &= 15;
    if (n == 0) return v;
    return (unsigned int)((unsigned int)(v >> n) | (unsigned int)(v << (16 - n)));
}

static unsigned long _lrol_(unsigned long v, unsigned int n)
{
    n &= 31;
    if (n == 0) return v;
    return (unsigned long)((unsigned long)(v << n) | (unsigned long)(v >> (32 - n)));
}

static unsigned long _lror_(unsigned long v, unsigned int n)
{
    n &= 31;
    if (n == 0) return v;
    return (unsigned long)((unsigned long)(v >> n) | (unsigned long)(v << (32 - n)));
}

/* 测试位并清零：返回该位原来的值，然后把它清 0（DS18B20 常用） */
#define _testbit_(b) ((b) ? ((b) = 0, 1) : 0)
`;

const ABSACC_BODY = `/* Keil absacc.h 的绝对地址访问宏：XBYTE[0x7f00] = x 就是读写片外 0x7f00 */
#define CBYTE ((unsigned char volatile __code  *) 0)
#define DBYTE ((unsigned char volatile __data  *) 0)
#define PBYTE ((unsigned char volatile __pdata *) 0)
#define XBYTE ((unsigned char volatile __xdata *) 0)

#define CWORD ((unsigned int volatile __code  *) 0)
#define DWORD ((unsigned int volatile __data  *) 0)
#define PWORD ((unsigned int volatile __pdata *) 0)
#define XWORD ((unsigned int volatile __xdata *) 0)
`;

const STDIO_BODY = `#include <stdarg.h>

int printf(const char *fmt, ...);
int sprintf(char *buf, const char *fmt, ...);
int puts(const char *s);

/*
 * SDCC 自带的运行库没有 putchar / getchar，printf 打印需要它们。
 * 这里给了一个走串口的默认版本（等待 TI、发 SBUF）——和 Keil 的默认行为一样，
 * 要求你的 main 里先把串口配好（SCON / TMOD / TH1 / TR1），否则会停在等待 TI。
 *
 * 如果你自己写了 putchar / getchar（很多课本这么教），在本文件 #include <stdio.h>
 * 的【前面】加一行：#define SNCC_NO_STDIO_UART
 */
#ifndef SNCC_NO_STDIO_UART
#ifndef SNCC_STDIO_UART_IMPL
#define SNCC_STDIO_UART_IMPL
__sfr __at (0x99) __sncc_sbuf ;
__sbit __at (0x99) __sncc_ti ;
__sbit __at (0x98) __sncc_ri ;

int putchar(int c)
{
    while (!__sncc_ti) ;
    __sncc_ti = 0;
    __sncc_sbuf = (unsigned char)c;
    return c;
}

int getchar(void)
{
    while (!__sncc_ri) ;
    __sncc_ri = 0;
    return __sncc_sbuf;
}
#endif /* SNCC_STDIO_UART_IMPL */
#endif /* SNCC_NO_STDIO_UART */
`;

function outerHeader(name: string, body: string): string {
  const macro = GUARD + name.toUpperCase().replace(/[.\-]/g, '_') + '__';
  return (
    `/* ${name}.h —— SNCC 内置兼容头文件（和 Keil 的名字保持一致） */\n` +
    `#ifndef ${macro}\n#define ${macro}\n\n` +
    body +
    `\n#endif /* ${macro} */\n`
  );
}

/** 兼容头文件表：键是文件名，值是文件全文。服务的编译步骤要把它们写进 include 目录再 -I 过去。 */
export const COMPAT_HEADERS_IMPL: Readonly<Record<string, string>> = {
  'reg51.h': outerHeader('reg51', REG51_CORE),
  'reg52.h': outerHeader('reg52', REG51_CORE + '\n' + T2_EXTRA),
  // STC 板子（课本视频里 #include <REGX52.H>）常用的 8052 头文件名；
  // Windows 上按文件名查不区分大小写，学生写大写 REGX52.H 也能找到这个文件
  'regx52.h': outerHeader('regx52', REG51_CORE + '\n' + T2_EXTRA + '\n' + PORT_BITS),
  'at89x51.h': outerHeader('at89x51', REG51_CORE + '\n' + PORT_BITS),
  'at89x52.h': outerHeader('at89x52', REG51_CORE + '\n' + T2_EXTRA + '\n' + PORT_BITS),
  'intrins.h': outerHeader('intrins', INTRINS_BODY),
  'absacc.h': outerHeader('absacc', ABSACC_BODY),
  'stdio.h': outerHeader('stdio', STDIO_BODY),
};

// ---------------------------------------------------------------------------
// 头文件符号表（Q48）：给学生源码里的 sbit 撞名检查和「是不是 P1？」大小写提示用。
// 从上面几份头文件正文里抽出所有 __sfr / __sfr16 / __sbit 定义的名字，模块加载时算一次，
// 之后只读（convertKeilToSdcc 必须是纯函数，不能每次调用都重算）。
// 查表用小写名字当键；值里保留头文件里的原始写法（P1 就显示 P1，不是 p1）。
// ---------------------------------------------------------------------------

/** 一处定义：在哪个头文件里、名字照头文件里的写法 */
export interface CompatSymbolOccurrence {
  file: string;
  name: string;
}

/** 名字（小写键）→ 它在头文件里的所有定义处 */
function scanHeaderSymbols(): Map<string, CompatSymbolOccurrence[]> {
  const map = new Map<string, CompatSymbolOccurrence[]>();
  for (const [file, text] of Object.entries(COMPAT_HEADERS_IMPL)) {
    for (const m of text.matchAll(/\b__sfr(?:16)?\s+__at\s*\([^)]*\)\s*(\w+)|\b__sbit\s+__at\s*\([^)]*\)\s*(\w+)/g)) {
      const name = m[1] ?? m[2] ?? '';
      if (!name || name.startsWith('__')) continue; // 内部名（__sncc_ti 这类）学生撞不上
      const key = name.toLowerCase();
      const list = map.get(key);
      if (list) {
        if (!list.some((o) => o.file === file)) list.push({ file, name });
      } else {
        map.set(key, [{ file, name }]);
      }
    }
  }
  return map;
}

/** 头文件里定义过的所有名字。撞名检查和大小写提示共用 */
export const COMPAT_HEADER_SYMBOLS: ReadonlyMap<string, readonly CompatSymbolOccurrence[]> = scanHeaderSymbols();

/** 头文件里的 sfr / sfr16：小写名字键 → 地址和头文件里的原始写法。
 *  sbit 的基址认不出来时，按它判断「是已知寄存器但地址不能按位」（TMOD/TH0 这类） */
function scanHeaderSfrAddrs(): Map<string, { addr: number; name: string }> {
  const map = new Map<string, { addr: number; name: string }>();
  for (const text of Object.values(COMPAT_HEADERS_IMPL)) {
    for (const m of text.matchAll(/\b__sfr(?:16)?\s+__at\s*\((0[xX][0-9a-fA-F]+|\d+)\)\s*(\w+)/g)) {
      const name = m[2] ?? '';
      if (!name || name.startsWith('__')) continue;
      const key = name.toLowerCase();
      if (!map.has(key)) map.set(key, { addr: Number(m[1]), name });
    }
  }
  return map;
}

/** 头文件里的 sfr/sfr16 地址表 */
export const COMPAT_HEADER_SFR_ADDRS: ReadonlyMap<string, { addr: number; name: string }> = scanHeaderSfrAddrs();

/** 头文件里的 sbit：小写名字键 → 位地址和头文件里的原始写法。
 *  学生重定义头文件里已有的位时，用它判断「是不是同一个位」——同一个位就教他删掉这行直接用，
 *  不用换名字（Q52，R5 g07/g08） */
function scanHeaderSbitAddrs(): Map<string, { addr: number; name: string }> {
  const map = new Map<string, { addr: number; name: string }>();
  for (const text of Object.values(COMPAT_HEADERS_IMPL)) {
    for (const m of text.matchAll(/\b__sbit\s+__at\s*\((0[xX][0-9a-fA-F]+|\d+)\)\s*(\w+)/g)) {
      const name = m[2] ?? '';
      if (!name || name.startsWith('__')) continue;
      const key = name.toLowerCase();
      if (!map.has(key)) map.set(key, { addr: Number(m[1]), name });
    }
  }
  return map;
}

/** 头文件里的 sbit 位地址表 */
export const COMPAT_HEADER_SBIT_ADDRS: ReadonlyMap<string, { addr: number; name: string }> = scanHeaderSbitAddrs();

