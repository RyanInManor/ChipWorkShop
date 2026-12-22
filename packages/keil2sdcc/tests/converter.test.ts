/**
 * 转换器单测：把要覆盖的 Keil C51 写法一条条固定下来。
 * 行数守约（转换前后行数一致、语句还在同一行）在多个用例里反复断言。
 */
import { describe, it, expect } from 'vitest';
import { detectDialect, convertKeilToSdcc } from '../src/index';
import type { ConvertResult } from '../src/types';

function conv(src: string): ConvertResult {
  return convertKeilToSdcc({ source: src, filename: 'main.c' });
}

describe('detectDialect', () => {
  it('Keil 专属写法认出来', () => {
    expect(detectDialect('sbit LED = P1^0;\n')).toBe('keil');
    expect(detectDialect('sfr P1 = 0x90;\n')).toBe('keil');
    expect(detectDialect('sfr16 DPTR = 0x82;\n')).toBe('keil');
    expect(detectDialect('unsigned char code t[4] = {0};\n')).toBe('keil');
    expect(detectDialect('unsigned char xdata buf[10];\n')).toBe('keil');
    expect(detectDialect('unsigned char bdata f;\n')).toBe('keil');
    expect(detectDialect('unsigned char x _at_ 0x30;\n')).toBe('keil');
    expect(detectDialect('void f(void) interrupt 1 using 1 {}\n')).toBe('keil');
    expect(detectDialect('bit flag;\n')).toBe('keil');
    expect(detectDialect('void g(char c) reentrant {}\n')).toBe('keil');
    expect(detectDialect('#include <reg52.h>\n')).toBe('keil');
    expect(detectDialect('#include <intrins.h>\n')).toBe('keil');
    expect(detectDialect('#include <absacc.h>\n')).toBe('keil');
    expect(detectDialect('#pragma SRC\n')).toBe('keil');
    expect(detectDialect('#pragma SMALL\n')).toBe('keil');
  });

  it('SDCC 写法不误判', () => {
    expect(detectDialect('unsigned char __code t[4] = {0};\nvoid main(void) {}\n')).toBe('sdcc');
    expect(detectDialect('__sbit __at (0x90) LED;\n')).toBe('sdcc');
    expect(detectDialect('__sfr __at (0x90) P1x;\n')).toBe('sdcc');
    expect(detectDialect('unsigned char __at (0x30) x;\n')).toBe('sdcc');
    expect(detectDialect('void f(void) __interrupt(1) __using(1) {}\n')).toBe('sdcc');
    expect(detectDialect('unsigned char __xdata buf[10];\n')).toBe('sdcc');
    expect(detectDialect('void main(void) { unsigned char t = 0; while (1) t++; }\n')).toBe('sdcc');
  });

  it('成员访问和注释、字符串里的词不触发', () => {
    expect(detectDialect('unsigned char d; d.data = 1; d.code = 2;\n')).toBe('sdcc');
    expect(detectDialect('unsigned char *p; p->data = 1;\n')).toBe('sdcc');
    expect(detectDialect('/* code xdata sbit data */\nvoid main(void) {}\n')).toBe('sdcc');
    expect(detectDialect('printf("code xdata sbit");\n')).toBe('sdcc');
    expect(detectDialect("putchar('x');\n")).toBe('sdcc');
  });
});

describe('sbit 转换', () => {
  it('sbit 名字 = SFR^位 → __sbit __at (地址)', () => {
    const r = conv('sbit LED = P1^0;\nvoid main(void) { LED = 1; }\n');
    expect(r.source).toContain('__sbit __at (0x90) LED;');
    expect(r.findings.some((f) => f.line === 1 && f.kind === 'sbit')).toBe(true);
  });

  it('用户 sfr 声明的名字也能当基址', () => {
    const r = conv('sfr MYPORT = 0xA0;\nsbit SW = MYPORT^5;\nvoid main(void) { SW = 0; }\n');
    expect(r.source).toContain('__sfr __at (0xA0) MYPORT;');
    expect(r.source).toContain('__sbit __at (0xA5) SW;');
  });

  it('SDCC 风格 __sfr 声明的名字也能当基址（混写文件）', () => {
    const r = conv('__sfr __at (0xB0) CUSTOM;\nsbit X = CUSTOM^2;\nvoid main(void) { X = 1; }\n');
    expect(r.source).toContain('__sbit __at (0xB2) X;');
  });

  it('sbit 名字 = 绝对位地址', () => {
    const r = conv('sbit CY2 = 0xD7;\nvoid main(void) { CY2 = 1; }\n');
    expect(r.source).toContain('__sbit __at (0xD7) CY2;');
  });

  it('sbit 名字 = bdata变量^位（含数组下标）', () => {
    const src =
      'unsigned char bdata flags;\n' +
      'unsigned char bdata buf[4];\n' +
      'sbit run = flags^3;\n' +
      'sbit b = buf[1]^2;\n' +
      'void main(void) { run = 1; b = 0; }\n';
    const r = conv(src);
    expect(r.source).toContain('__data __at (0x20) flags;');
    expect(r.source).toContain('__data __at (0x21) buf[4];');
    expect(r.source).toContain('__sbit __at (0x3) run;'); // (0x20-0x20)*8+3
    expect(r.source).toContain('__sbit __at (0x12) b;'); // buf[1] 在 0x22：(0x22-0x20)*8+2 = 18
  });

  it('认不出的 sbit 基址留诊断，行保持原样', () => {
    const r = conv('sbit LED = UNKNOWN^0;\nvoid main(void) { LED = 1; }\n');
    expect(r.source).toContain('sbit LED = UNKNOWN^0;');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0].line).toBe(1);
    expect(r.diagnostics[0].severity).toBe('error');
  });
});

describe('sfr / sfr16 转换', () => {
  it('sfr 名字 = 地址 → __sfr __at (地址)', () => {
    const r = conv('sfr AUD = 0xA0;\nvoid main(void) { AUD = 0; }\n');
    expect(r.source).toContain('__sfr __at (0xA0) AUD;');
    expect(r.findings[0].kind).toBe('sfr');
  });

  it('sfr16 → __sfr16 __at', () => {
    const r = conv('sfr16 T2 = 0xCC;\nvoid main(void) { T2 = 0; }\n');
    expect(r.source).toContain('__sfr16 __at (0xCC) T2;');
  });
});

describe('bdata 变量', () => {
  it('按出现顺序分配 0x20、0x21…；多声明符拆成多个 __at', () => {
    const src = 'unsigned char bdata a, b;\nunsigned int bdata c;\nvoid main(void) { a = 1; b = 2; c = 3; }\n';
    const r = conv(src);
    expect(r.source).toContain('__data __at (0x20) a, __data __at (0x21) b;');
    expect(r.source).toContain('__data __at (0x22) c;'); // int 占 2 字节
    expect(r.source.split('\n')).toHaveLength(src.split('\n').length);
  });

  it('位寻址区放不下时报诊断', () => {
    const src = 'unsigned char bdata a[15];\nunsigned char bdata b[4];\nvoid main(void) { a[0] = 1; }\n';
    const r = conv(src);
    expect(r.diagnostics.some((d) => d.message.includes('放不下'))).toBe(true);
    expect(r.diagnostics[0].line).toBe(2);
  });

  it('指向 bdata 的指针和存在 bdata 的指针按 __data 处理', () => {
    const r = conv('unsigned char bdata * p;\nunsigned char * bdata q;\nvoid main(void) { *p = 1; *q = 2; }\n');
    expect(r.source).toContain('unsigned char __data * p;');
    expect(r.source).toContain('unsigned char * __data q;');
  });
});

describe('interrupt / using', () => {
  it('interrupt n using m → __interrupt(n) __using(m)', () => {
    const r = conv('void t0(void) interrupt 1 using 1 { TH0 = 0; }\nvoid main(void) { while (1); }\n');
    expect(r.source).toContain('void t0(void) __interrupt(1) __using(1)');
    expect(r.findings.some((f) => f.kind === 'interrupt')).toBe(true);
    expect(r.findings.some((f) => f.kind === 'using')).toBe(true);
  });

  it('写在函数头换行之后也能转（同一行内就地替换）', () => {
    const src = 'void ext0(void)\n  interrupt 0\n{\n  P1 = 0;\n}\nvoid main(void) { while (1); }\n';
    const r = conv(src);
    const lines = r.source.split('\n');
    expect(lines).toHaveLength(src.split('\n').length);
    expect(lines[1]).toContain('__interrupt(0)');
  });

  it('外部中断 0 和串口中断号都保留', () => {
    const r = conv('void a(void) interrupt 0 {}\nvoid b(void) interrupt 4 {}\nvoid main(void) { while (1); }\n');
    expect(r.source).toContain('__interrupt(0)');
    expect(r.source).toContain('__interrupt(4)');
  });
});

describe('存储类关键字', () => {
  it('五个关键字 → __前缀；两种指针声明都对', () => {
    const src =
      'unsigned char code t[4] = {0};\n' +
      'unsigned char data fast;\n' +
      'unsigned char idata mid;\n' +
      'unsigned char pdata page;\n' +
      'unsigned char xdata big[10];\n' +
      'unsigned char xdata * p;\n' +
      'unsigned char * xdata q;\n' +
      'void main(void) { fast = t[0] + big[0]; *p = mid; *q = page; }\n';
    const r = conv(src);
    expect(r.source).toContain('unsigned char __code t[4]');
    expect(r.source).toContain('unsigned char __data fast;');
    expect(r.source).toContain('unsigned char __idata mid;');
    expect(r.source).toContain('unsigned char __pdata page;');
    expect(r.source).toContain('unsigned char __xdata big[10];');
    expect(r.source).toContain('unsigned char __xdata * p;');
    expect(r.source).toContain('unsigned char * __xdata q;');
  });

  it('声明位置的关键字一律当关键字处理（Keil 里它们不能当标识符）', () => {
    const r = conv('unsigned char code data = 1;\nvoid main(void) { data = 2; }\n');
    expect(r.source).toContain('unsigned char __code __data = 1;');
  });

  it('成员访问（. 和 ->）后面的名字不动', () => {
    const src =
      'struct dev { unsigned char addr; unsigned char kind; };\n' +
      'void main(void) { struct dev d; unsigned char *p = 0; d.addr = 1; p = &d.kind; *p = 2; }\n';
    const r = conv(src);
    expect(r.source).toBe(src); // 没有成员叫这些关键字，但整段不该有任何改动 → 原样
    expect(r.changed).toBe(false);
  });

  it('p->data、obj.code 这类成员名不转换', () => {
    const src =
      'struct dev { unsigned char code; unsigned int data; };\n' +
      'void main(void) { struct dev d; struct dev *p = &d; d.code = 1; p->data = 2; }\n';
    // 注意：结构体定义里的成员名 code/data 在 Keil 里本来就非法（是关键字），
    // 按“声明位置一律当关键字”的约定会被转换；但 . / -> 后面的访问保持不动。
    const r = conv(src);
    expect(r.source).toContain('d.code = 1;');
    expect(r.source).toContain('p->data = 2;');
    expect(r.source).not.toContain('d.__code');
    expect(r.source).not.toContain('->__data');
  });

  it('注释和字符串、字符字面量里的词不动', () => {
    const src =
      '// data code xdata sbit bdata\n' +
      '/* xdata code */\n' +
      'const char *s = "code data xdata";\n' +
      "char c = 'x';\n" +
      'unsigned char __code t[1] = {1};\n' +
      'void main(void) { putchar(*s); c = c; t[0] = 0; }\n';
    const r = conv(src);
    expect(r.source).toContain('"code data xdata"');
    expect(r.source).toContain('// data code xdata sbit bdata');
    expect(r.source).toContain('/* xdata code */');
  });
});

describe('bit 类型 / reentrant', () => {
  it('bit 变量和返回 bit 的函数 → __bit', () => {
    const src = 'bit flag;\nbit check(void) { return flag; }\nvoid main(void) { flag = check(); }\n';
    const r = conv(src);
    expect(r.source).toContain('__bit flag;');
    expect(r.source).toContain('__bit check(void)');
    expect(r.source).not.toMatch(/\bbit flag/);
  });

  it('reentrant → __reentrant', () => {
    const r = conv('unsigned char f(unsigned char n) reentrant { return n; }\nvoid main(void) { f(1); }\n');
    expect(r.source).toContain(') __reentrant');
  });

  it('结构体成员名叫 bit 的场合：成员访问不误伤', () => {
    // Keil 里 bit 是关键字，成员名叫 bit 的结构体只会出现在 SDCC 侧；这里只保证访问处不动
    const r = conv('struct s { unsigned char num; };\nvoid main(void) { struct s v; v.num = 1; }\n');
    expect(r.changed).toBe(false);
  });
});

describe('_at_ / #pragma / include', () => {
  it('_at_ 地址（跟 ; 和 = 两种）→ __at (地址)，且 __at 挪到名字前面', () => {
    const src =
      'unsigned char x _at_ 0x30;\n' +
      'unsigned char buf[8] _at_ 0x50;\n' +
      'unsigned char y _at_ 0x40;\n' +
      'void main(void) { x = 1; y = buf[0]; }\n';
    const r = conv(src);
    expect(r.source).toContain('unsigned char __at (0x30) x;');
    expect(r.source).toContain('unsigned char __at (0x50) buf[8];');
    expect(r.findings.some((f) => f.kind === 'at')).toBe(true);
  });

  it('#pragma 整行变注释，行数不变', () => {
    const src = '#pragma SRC\n#pragma OT(6)\nvoid main(void) {}\n';
    const r = conv(src);
    expect(r.source.split('\n')).toHaveLength(src.split('\n').length);
    expect(r.source).toContain('// SNCC');
    expect(r.findings.filter((f) => f.kind === 'pragma')).toHaveLength(2);
  });

  it('内置兼容头文件的 include 记一条 finding，源码不动', () => {
    const r = conv('#include <reg52.h>\n#include <intrins.h>\n#include "mycfg.h"\nvoid main(void) {}\n');
    const inc = r.findings.filter((f) => f.kind === 'include');
    expect(inc.map((f) => f.line).sort()).toEqual([1, 2]);
    expect(r.source).toContain('#include <reg52.h>');
    expect(r.source).toContain('#include "mycfg.h"');
  });
});

describe('纯函数性与守约', () => {
  it('纯 SDCC 源码逐字节原样返回（changed=false）', () => {
    const src =
      '__sfr __at (0x90) P1;\n__sbit __at (0x90) LED;\nunsigned char __code t[2] = {1, 2};\nvoid main(void) { LED = t[0]; }\n';
    const r = conv(src);
    expect(r.changed).toBe(false);
    expect(r.source).toBe(src);
    expect(r.findings).toHaveLength(0);
    expect(r.diagnostics).toHaveLength(0);
  });

  it('混写文件只改 Keil 部分', () => {
    const src = '__code unsigned char a[2] = {0};\nunsigned char code b[2] = {0};\nvoid main(void) { a[0] = b[0]; }\n';
    const r = conv(src);
    expect(r.source).toContain('__code unsigned char a[2]');
    expect(r.source).toContain('unsigned char __code b[2]');
  });

  it('转换两次结果一样（幂等；include 行让方言仍显示 keil，但字节不变）', () => {
    const src = '#include <reg52.h>\nsbit LED = P1^0;\nunsigned char code t[2] = {1,2};\nvoid main(void) { LED = t[0]; }\n';
    const once = conv(src);
    const twice = conv(once.source);
    expect(twice.changed).toBe(false);
    expect(twice.source).toBe(once.source);
    // 没有 include 的纯转换结果，第二次检测就是 sdcc
    const plain = '#include <intrins.h>\nsbit LED = P1^0;\n';
    const plainOnce = conv(plain).source.replace('#include <intrins.h>\n', '');
    expect(conv(plainOnce).dialect).toBe('sdcc');
    expect(conv(plainOnce).source).toBe(plainOnce);
  });

  it('行数守约：转换前后行数一致，语句还在同一行', () => {
    const src =
      '#include <reg52.h>\n\n' +
      'unsigned char code seg[10] = {0xC0,0xF9};\n' +
      'sbit digit = P2^0;\n' +
      'unsigned char bdata flags;\n' +
      'sbit run = flags^0;\n' +
      'void t0(void) interrupt 1 using 1\n' +
      '{\n' +
      '  TH0 = 0xFC;\n' +
      '}\n' +
      'void main(void) { run = 1; digit = 0; P1 = seg[0]; while (1); }\n';
    const r = conv(src);
    expect(r.source.split('\n')).toHaveLength(src.split('\n').length);
    const outLines = r.source.split('\n');
    expect(outLines[2]).toContain('__code seg[10]');
    expect(outLines[3]).toContain('__sbit __at (0xA0) digit');
    expect(outLines[5]).toContain('__sbit __at (0x0) run');
    expect(outLines[6]).toContain('__interrupt(1) __using(1)');
  });

  it('CRLF 行尾保持不变', () => {
    const src = '#include <reg52.h>\r\nunsigned char code t[1] = {0};\r\nvoid main(void) { P1 = t[0]; }\r\n';
    const r = conv(src);
    expect(r.source).toContain('\r\n');
    expect(r.source.split('\r\n')).toHaveLength(4);
  });

  it('多次调用互不污染（纯函数）', () => {
    // Q48 改了旧约定：0x96 不能被 8 整除，这个 sbit 现在拦下报中文 error（原约定是照字面换算出 0x97）。
    // 纯函数性照旧验：第二次全新调用里 WEIRD 不应该还认识
    const first = conv('sfr WEIRD = 0x96;\nsbit w = WEIRD^1;\nvoid main(void) { w = 1; }\n');
    expect(first.diagnostics.some((d) => d.severity === 'error' && d.message.includes('WEIRD 不能按位用'))).toBe(true);
    expect(first.source).not.toContain('__sbit');
    // 换一个全新调用，WEIRD 不应该还认识
    const second = conv('sbit w2 = WEIRD^1;\nvoid main(void) { w2 = 1; }\n');
    expect(second.diagnostics).toHaveLength(1);
  });
});
