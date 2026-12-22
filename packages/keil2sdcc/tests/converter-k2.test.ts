/**
 * K2 课本例程压测：16 段贴近真实课本 / 开发板例程（普中、TX-1C 风格，自写非原文）的 Keil C51 代码。
 * 每段走 detectDialect → convertKeilToSdcc → 真 SDCC 编译（SDCC 参数与 service 的 COMMON_FLAGS 一致；
 * 本机没装 SDCC 时编译段自动跳过，转换断言照常跑）。
 * 铁约：转换前后行数必须一致（同一条语句还在同一行）。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPAT_HEADERS, convertKeilToSdcc, detectDialect, parseSdccOutput } from '../src/index';
import type { SdccDiagnostic } from '../src/types';

const SDCC_BIN = resolve(process.env['USERPROFILE'] ?? process.env['HOME'] ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin');
const SDCC_EXE = join(SDCC_BIN, process.platform === 'win32' ? 'sdcc.exe' : 'sdcc');
const hasSdcc = existsSync(SDCC_EXE);

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = join(pkgRoot, 'fixtures');
const buildRoot = join(pkgRoot, 'tmp', 'build-k2');
const includeDir = join(pkgRoot, 'tmp', 'include-k2');

/** 与 service/src/compile.ts 的 COMMON_FLAGS 等价 */
const DEFAULT_ARGS = [
  '-mmcs51',
  '--std-sdcc99',
  '--model-small',
  '--iram-size',
  '256',
  '--code-size',
  '8192',
  '--disable-warning',
  '182',
];

interface K2Case {
  file: string;
  label: string;
  /** 期望转换器有没有改动 */
  changed: boolean;
  /** 期望 findings 分类计数（kind → 次数），精确比较 */
  findings: Record<string, number>;
  /** 转换结果必须包含的片段（转换到位的实证） */
  contains?: string[];
  /** 转换结果必须不再包含的片段（如改掉的旧写法） */
  notContains?: string[];
  /** 原文里不该被动过的片段（转换后仍在） */
  keeps?: string[];
}

const CASES: K2Case[] = [
  {
    file: 'k2-01_typedef_table.c',
    label: 'typedef u8/u16 + u8 code smgduan[17] 段码表',
    changed: true,
    findings: { sbit: 1, storage: 1, include: 1, other: 1 },
    contains: ['u8 __code smgduan[17]', '__sbit __at (0x90) LED', 'LED = !LED;'],
    notContains: ['~LED'],
  },
  {
    file: 'k2-02_decoder_sbit.c',
    label: '74HC138 选位 sbit LSA/LSB/LSC = P2^2/3/4',
    changed: true,
    findings: { sbit: 3, storage: 2, include: 1 },
    contains: [
      '__sbit __at (0xA2) LSA',
      '__sbit __at (0xA3) LSB',
      '__sbit __at (0xA4) LSC',
    ],
  },
  {
    file: 'k2-03_lcd1602_macro.c',
    label: 'LCD1602：宏数据口 + 带参数宏 + uchar 宏简写',
    changed: true,
    findings: { sbit: 3, include: 1 },
    contains: [
      '__sbit __at (0xA6) LCD1602_RS',
      '__sbit __at (0xA5) LCD1602_RW',
      '__sbit __at (0xA7) LCD1602_E_PIN',
    ],
    keeps: [
      '#define LCD1602_DATAPINS P0',
      '#define LCD1602_E(x) { if (x) LCD1602_E_PIN = 1; else LCD1602_E_PIN = 0; }',
      'void LcdWriteData(uchar dat)',
    ],
  },
  {
    file: 'k2-04_matrix_key_case.c',
    label: '矩阵键盘：switch (Key_value) + case (0x07): + sbit KEY1 = P3^1',
    changed: true,
    findings: { sbit: 1, storage: 2, include: 1 },
    contains: [
      '__sbit __at (0xB1) KEY1',
      'u8 __code scanLine[4]',
      'case (0x07): KeyValue = 1; break;',
    ],
  },
  {
    file: 'k2-05_timer0_isr.c',
    label: 'void Timer0Routine() interrupt 1：空括号补 (void)，~LED 改 !LED',
    changed: true,
    findings: { sbit: 1, interrupt: 2, include: 1, other: 1 },
    contains: ['void Timer0Routine(void) __interrupt(1)', 'LED = !LED;'],
    notContains: ['~LED'],
  },
  {
    file: 'k2-06_uart_isr_using.c',
    label: 'interrupt 3/4/5 三个中断 + using 1 + xdata 环形缓冲',
    changed: true,
    findings: { storage: 1, interrupt: 6, using: 1, include: 1 },
    contains: [
      'void UARTRoutine(void) __interrupt(4)',
      'void Timer1Routine(void) __interrupt(3) __using(1)',
      'void Timer2Routine(void) __interrupt(5)',
      'u8 __xdata rxBuf[16]',
    ],
  },
  {
    file: 'k2-07_intrins_shift.c',
    label: '大写 include + _crol_/_nop_/while(--a)/~(0x01<<i)，无 Keil 关键字不改',
    changed: false,
    findings: { include: 2 },
    contains: ['#include <REG52.H>', '#include <INTRINS.H>', 'led = _crol_(led, 1);', 'P1 = ~(0x01 << i);'],
  },
  {
    file: 'k2-08_storage_qualifiers.c',
    label: 'data/idata/pdata/xdata + extern + 原型 + 数组参数 + code 指针',
    changed: true,
    findings: { storage: 9, include: 1 },
    contains: [
      'u8 __data fastVar = 1;',
      'u8 __idata midVar = 2;',
      'u8 __pdata pageVar = 3;',
      'u16 __xdata bigBuf[16];',
      'u8 __code romTab[8]',
      'u8 __code *romPtr;',
      'void fillBig(u16 __xdata *dst, u8 n)',
      'u8 __idata localFast[4]',
      'u8 __xdata localPage[4];',
      'u16 sumTable(const u8 *p, u8 n)',
    ],
  },
  {
    file: 'k2-09_reentrant_funcptr.c',
    label: 'reentrant 递归 + 函数指针变量（reentrant 不能上函数指针）',
    changed: true,
    findings: { other: 1, include: 1 },
    contains: ['u16 fib(u8 n) __reentrant', 'u8 doubleIt(u8 v)', 'u8 (*op)(u8);'],
  },
  {
    file: 'k2-10_pragma_uppercase.c',
    label: '#pragma 三连 + 大写 include',
    changed: true,
    findings: { pragma: 3, include: 2, storage: 1 },
    contains: ['// SNCC', '#include <REG52.H>', '#include <INTRINS.H>', 'u8 __code tab[4]'],
  },
  {
    file: 'k2-11_absacc.c',
    label: 'absacc：XBYTE / DBYTE / PBYTE / CBYTE',
    changed: false, // 正文没有 Keil 关键字，absacc 的宏靠兼容头原样可用
    findings: { include: 2 },
    contains: ['XBYTE[0x7f00] = 0xa5;', 'DBYTE[0x40] = 0x5a;', 'CBYTE[0x0100]'],
  },
  {
    file: 'k2-12_stdio_sprintf.c',
    label: 'stdio：sprintf + printf',
    changed: true,
    findings: { storage: 1, include: 2 },
    contains: ['char __xdata line[32];', 'n = sprintf(line, "sec=%d", (int)seconds);', 'printf("%s (%d)\\r\\n", line, n);'],
  },
  {
    file: 'k2-13_delay_macro_vararg.c',
    label: 'do-while 延时宏 + 可变参数宏（##__VA_ARGS__）',
    changed: false, // 关键写法都在 #define 行里，转换器不碰预处理行
    findings: { include: 3 },
    keeps: [
      '#define DELAY_MS(n)  do { unsigned int _k2cnt_ = (n); while (--_k2cnt_) { _nop_(); } } while (0)',
      '#define LOG(fmt, ...) printf("[LOG] " fmt "\\r\\n", ##__VA_ARGS__)',
    ],
  },
  {
    file: 'k2-14_bitfield_struct.c',
    label: '位域结构体（SDCC mcs51 实测支持）+ sbit',
    changed: true,
    findings: { sbit: 1, storage: 1, include: 1 },
    contains: ['__sbit __at (0xA3) BEEP', 'u8 __code beepTab[2]', 'u8 run:1;', 'u16 seconds:7;'],
  },
  {
    file: 'k2-15_regx52_tx1c.c',
    label: 'TX-1C：REGX52.H + dula/wela + delay(uint z)',
    changed: true,
    findings: { sbit: 2, storage: 1, include: 1 },
    contains: [
      '#include <REGX52.H>',
      '__sbit __at (0xA6) dula',
      '__sbit __at (0xA7) wela',
      'uchar __code table[]',
      'void delay(uint z)',
    ],
  },
  {
    file: 'k2-16_fp_table_code.c',
    label: '函数指针表 void (code *frameTab[2])(void)：code 挪到 * 后面',
    changed: true,
    findings: { storage: 4, include: 1 }, // face0/face1 的 code、括号里的 code、idata work
    contains: [
      'void (* __code frameTab[2])(void) = {loadFace0, loadFace1};',
      'u8 __code face0[8]',
      'u8 __idata work[8];',
    ],
  },
];

describe('K2 课本例程：方言检测 + 转换守约', () => {
  it.each(CASES)('$label', (c: K2Case) => {
    const original = readFileSync(join(fixturesDir, c.file), 'utf8');
    expect(detectDialect(original), '应当识别为 Keil 方言').toBe('keil');

    const r = convertKeilToSdcc({ source: original, filename: c.file });
    expect(r.diagnostics, '转换器不该报诊断：' + JSON.stringify(r.diagnostics)).toEqual([]);
    expect(r.changed).toBe(c.changed);
    // 铁约：行数一一对应（同一条语句转换前后在同一行）
    expect(r.source.split('\n')).toHaveLength(original.split('\n').length);
    // findings 分类计数精确比较
    const got: Record<string, number> = {};
    for (const f of r.findings) got[f.kind] = (got[f.kind] ?? 0) + 1;
    expect(got, 'findings 分类计数不符').toEqual(c.findings);
    for (const s of c.contains ?? []) {
      expect(r.source, `转换结果应包含：${s}`).toContain(s);
    }
    for (const s of c.notContains ?? []) {
      expect(r.source, `转换结果不应再有：${s}`).not.toContain(s);
    }
    for (const s of c.keeps ?? []) {
      expect(r.source, `这段不该被动过：${s}`).toContain(s);
    }
  });

  it('detectDialect 认大写文件名的 Keil 头文件', () => {
    expect(detectDialect('#include <REG52.H>\n')).toBe('keil');
    expect(detectDialect('#include <INTRINS.H>\n')).toBe('keil');
    expect(detectDialect('#include <REGX52.H>\n')).toBe('keil');
    expect(detectDialect('#include <At89x52.H>\n')).toBe('keil');
    // 内置兼容头里没有的名字不误报
    expect(detectDialect('#include <stdio.h>\nvoid main(void) {}\n')).toBe('sdcc');
  });

  it('函数指针括号里的存储类挪到 * 后面（单元用例，独立于 fixture）', () => {
    const src =
      'typedef void (code *TaskFn)(void);\n' +
      'void (data *p)(void);\n' +
      'void main(void) { TaskFn t = 0; t = t; p = 0; }\n';
    const r = conv(src);
    expect(r.source).toContain('typedef void (* __code TaskFn)(void);');
    expect(r.source).toContain('void (* __data p)(void);');
    // 强制转换里 * 后面没有名字，不挪：留给 convertStorage 原位处理（实测 SDCC 认这种摆法）
    const cast = conv('unsigned char code *cp;\nvoid main(void) { cp = (unsigned char code *)0x0100; }\n');
    expect(cast.source).toContain('unsigned char __code *cp;');
    expect(cast.source).toContain('(unsigned char __code *)0x0100');
  });

  it('中断函数头和 interrupt 分两行写时，上一行的空括号也补 (void)', () => {
    const src = 'void T0()\n  interrupt 1\n{\n  TH0 = 0;\n}\nvoid main(void) { while (1); }\n';
    const r = conv(src);
    const lines = r.source.split('\n');
    expect(lines[0]).toContain('void T0(void)');
    expect(lines[1]).toContain('__interrupt(1)');
    expect(lines).toHaveLength(src.split('\n').length);
  });

  it('普通函数的空括号不动（只有中断服务函数才补）', () => {
    const r = conv('void foo() { }\nvoid main(void) { foo(); }\n');
    expect(r.source).toContain('void foo()');
    expect(r.changed).toBe(false);
  });

  it('~位变量 → !位变量：sbit 声明的名字，一字符换一字符', () => {
    const src = 'sbit LED = P1^0;\nvoid main(void) { LED = ~LED; if (~LED) { LED = 0; } }\n';
    const r = conv(src);
    expect(r.source).toContain('LED = !LED;');
    expect(r.source).toContain('if (!LED)');
    expect(r.source).not.toContain('~LED');
    // 一字符换一字符：改写的那一行长度不变（sbit 声明行本身会变长，这是 sbit 转换的正常行为）
    const lines = r.source.split('\n');
    expect(lines[1]).toBe('void main(void) { LED = !LED; if (!LED) { LED = 0; } }');
    expect(r.findings.some((f) => f.kind === 'other' && f.detail.includes('位变量'))).toBe(true);
  });

  it('bit 类型变量一样改；8 位口和普通变量的 ~ 不动', () => {
    const src =
      'sbit LED = P1^0;\n' +
      'bit flag;\n' +
      '__bit done;\n' +
      'unsigned char x;\n' +
      'void main(void) { flag = ~flag; done = ~done; P1 = ~P1; x = ~x; LED = 1; }\n';
    const r = conv(src);
    expect(r.source).toContain('flag = !flag;');
    expect(r.source).toContain('done = !done;');
    expect(r.source).toContain('P1 = ~P1;');   // 整口取反语义正确，不动
    expect(r.source).toContain('x = ~x;');     // 普通变量不动
    expect(r.source).not.toContain('~flag');
  });

  it('while (~KEY) / 表达式里的 ~位变量 也改；成员访问和函数名不误伤', () => {
    const src =
      'sbit KEY = P3^1;\n' +
      'sbit BEEP = P2^3;\n' +
      'unsigned char beepTable(bit on) reentrant { return on ? 1 : 0; }\n' +
      'void main(void) { while (~KEY) { } P0 = beepTable(~BEEP); }\n';
    const r = conv(src);
    expect(r.source).toContain('while (!KEY)');
    expect(r.source).toContain('beepTable(!BEEP)');
    expect(r.source).not.toContain('~KEY');
  });

  it('没有位变量的文件，~ 一个都不动', () => {
    const src = '#include <REG52.H>\nvoid main(void) { P1 = ~(0x01 << 2); while (--P1) { } }\n';
    const r = conv(src);
    expect(r.changed).toBe(false);
    expect(r.source).toContain('P1 = ~(0x01 << 2);');
  });
});

function conv(src: string) {
  return convertKeilToSdcc({ source: src, filename: 'main.c' });
}

beforeAll(() => {
  rmSync(buildRoot, { recursive: true, force: true });
  mkdirSync(includeDir, { recursive: true });
  mkdirSync(buildRoot, { recursive: true });
  // 兼容头文件写进 include 目录，编译时 -I 过去（本机服务上线后也是这么干）
  for (const [name, body] of Object.entries(COMPAT_HEADERS)) {
    writeFileSync(join(includeDir, name), body);
  }
});

function fmtDiags(diags: SdccDiagnostic[]): string {
  return diags
    .map((d) => `  ${d.file}:${d.line}${d.column !== undefined ? ':' + d.column : ''} [${d.severity}${d.code ? ' ' + d.code : ''}] ${d.message}\n    中文：${d.zh}${d.hint ? '\n    改法：' + d.hint : ''}`)
    .join('\n');
}

if (!hasSdcc) {
  it('SDCC 未安装（%USERPROFILE%\\.platformio\\packages\\toolchain-sdcc 不在），K2 fixtures 真编译跳过；转换断言照常跑', () => {
    console.log('[跳过说明] 本机没找到 SDCC，K2 fixtures 真编译没跑。');
    expect(hasSdcc).toBe(false);
  });
} else {
  describe('K2 fixtures 真编译（本机 SDCC 4.4.0，默认参数）', () => {
    it.each(CASES)('$label → 0 error', (c: K2Case) => {
      const original = readFileSync(join(fixturesDir, c.file), 'utf8');
      const stem = basename(c.file, '.c');
      const buildDir = join(buildRoot, stem);
      mkdirSync(buildDir, { recursive: true });

      const r = convertKeilToSdcc({ source: original, filename: c.file });
      writeFileSync(join(buildDir, stem + '.c'), r.source);

      const env = { ...process.env };
      env['PATH'] = SDCC_BIN + delimiter + (env['PATH'] ?? '');
      const res = spawnSync(SDCC_EXE, [...DEFAULT_ARGS, '-I' + includeDir, stem + '.c'], {
        cwd: buildDir,
        env,
        encoding: 'utf8',
        timeout: 90_000,
      });
      const output = (res.stdout ?? '') + '\n' + (res.stderr ?? '');
      const diags = parseSdccOutput(output, stem + '.c');
      const errors = diags.filter((d) => d.severity === 'error');
      expect(errors, `应 0 error，实际：\n${fmtDiags(diags)}`).toEqual([]);

      // 「~位变量 → !位变量」改写效果的反汇编实证（课本定时器闪灯最关键的一条）：
      // 转换后的翻转必须是 CPL（读位取反写位），不能是 SETB（永远置 1，灯不闪）
      if (c.file === 'k2-05_timer0_isr.c') {
        const asm = readFileSync(join(buildDir, stem + '.asm'), 'utf8');
        expect(asm, '翻转应编译成 CPL 位（取反）').toMatch(/cpl\s+_LED/i);
        expect(asm, '翻转不能编译成 SETB（永远置 1，灯不闪）').not.toMatch(/setb\s+_LED/i);
      }
    });

    it('汇总：K2 每个 fixture 的转换说明（findings 分类计数）', () => {
      const lines: string[] = [];
      for (const c of CASES) {
        const original = readFileSync(join(fixturesDir, c.file), 'utf8');
        const r = convertKeilToSdcc({ source: original, filename: c.file });
        const byKind: Record<string, number> = {};
        for (const f of r.findings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
        lines.push(`${c.file}  changed=${String(r.changed)}  ${JSON.stringify(byKind)}`);
      }
      console.log('[K2 转换说明汇总]\n' + lines.join('\n'));
      expect(lines).toHaveLength(CASES.length);
    });
  });
}
