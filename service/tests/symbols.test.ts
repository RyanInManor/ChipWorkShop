/**
 * 编译符号表测试：用真 SDCC 编 3 个测试程序，把 parseSymbols 的结果和 .map/.sym 原文对账。
 * 找不到 SDCC 就整个跳过（CI / 没装工具链的机器上不挂）。
 * 3 个程序覆盖：全局 unsigned char / unsigned int / 数组、bit / sbit、data / idata / xdata / pdata、
 * 函数、code 常量表、大存储模式、兼容头文件的 SFR 黑名单。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPAT_HEADERS } from '@sncc/keil2sdcc';
import type { SymbolEntry } from '@sncc/protocol';
import { compile } from '../src/compile';
import { parseSymbols } from '../src/symbols';
import { findSdcc } from '../src/toolchain';

const sdcc = findSdcc();
const hasSdcc = !!sdcc.binDir;

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-symbols-'));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** 和 service/src/compile.ts 里的编译参数保持一致（模型开关另传） */
function runSdcc(tag: string, source: string, extraFlags: string[] = []): { map: string; sym: string } {
  const includeDir = path.join(dir, 'include');
  fs.mkdirSync(includeDir, { recursive: true });
  for (const [name, content] of Object.entries(COMPAT_HEADERS)) {
    fs.writeFileSync(path.join(includeDir, name), content, 'utf8');
  }
  // ★ 必须叫 main.c：SDCC 的产物名跟输入文件名走（main-p1.c 会生成 main-p1.map）
  void tag;
  fs.writeFileSync(path.join(dir, 'main.c'), source, 'utf8');
  const run = spawnSync(path.join(sdcc.binDir!, 'sdcc.exe'), [
    '-mmcs51', '--std-sdcc99', '--iram-size', '256', '--code-size', '8192', '--disable-warning', '182',
    '-I', 'include', ...extraFlags, 'main.c',
  ], {
    cwd: dir, // ★ SDCC 把产物写到“当前工作目录”，必须把 cwd 锁在临时目录里
    env: { ...process.env, PATH: sdcc.path },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
  });
  expect(run.error).toBeUndefined();
  const read = (name: string): string => {
    try {
      return fs.readFileSync(path.join(dir, name), 'utf8');
    } catch {
      return '';
    }
  };
  return { map: read('main.map'), sym: read('main.sym') };
}

function find(symbols: SymbolEntry[], name: string): SymbolEntry {
  const s = symbols.find((e) => e.name === name);
  if (!s) throw new Error(`符号 ${name} 没解析出来。全部：${symbols.map((e) => e.name).join(', ')}`);
  return s;
}

describe('parseSymbols（真 SDCC）', () => {
  it.skipIf(!hasSdcc)('P1 小模式：char/int/数组/data/xdata/bit/sbit/code 表/函数 + SFR 黑名单', () => {
    const { map, sym } = runSdcc('p1', `#include <regx52.h>

unsigned char counter = 0;
unsigned int total = 0;
unsigned char buf[10];
int signed_val = -5;
__data unsigned char dvar = 7;
__xdata unsigned char xvar = 9;
__bit flag = 0;
__sbit __at (0x90) LED;

__code unsigned char TABLE[] = {0,1,2,3,4,5,6,7};

void delay(unsigned int n)
{
  while (n--) { counter++; }
}

void main(void)
{
  unsigned char local = 3;
  LED = 0;
  flag = 1;
  delay(100);
  total = counter + local + signed_val;
  buf[0] = dvar + xvar;
  while (1) { delay(50); }
}
`);
    const symbols = parseSymbols(map, sym);
    const by = (name: string) => find(symbols, name);

    // data 空间：地址和大小与 main.map 的 DSEG 段原文一致（counter@08、total@09、buf@0B、signed_val@15、dvar@17）
    expect(by('counter')).toMatchObject({ space: 'data', addr: 0x08, size: 1, isFunction: false });
    expect(by('total')).toMatchObject({ space: 'data', addr: 0x09, size: 2 });
    expect(by('buf')).toMatchObject({ space: 'data', addr: 0x0b, size: 10 });
    expect(by('signed_val')).toMatchObject({ space: 'data', addr: 0x15, size: 2 });
    expect(by('dvar')).toMatchObject({ space: 'data', addr: 0x17 }); // DSEG 最后一个，大小推不出
    expect(by('dvar').size).toBeUndefined();

    expect(by('xvar')).toMatchObject({ space: 'xdata', addr: 0x0001, size: 1 });
    expect(by('flag')).toMatchObject({ space: 'bit', addr: 0x00, size: 1 }); // 只在 .sym 里的位变量
    expect(by('LED')).toMatchObject({ space: 'bit', addr: 0x90, size: 1 }); // 用户 sbit（绝对地址）
    expect(by('TABLE')).toMatchObject({ space: 'code', addr: 0xbe, isFunction: false });
    expect(by('delay')).toMatchObject({ space: 'code', addr: 0x75, isFunction: true });
    expect(by('main')).toMatchObject({ space: 'code', addr: 0x8b, isFunction: true });

    // 头文件的 SFR / 位名不该混进来；SDCC 内部符号（__ 开头）也不该有
    for (const bad of ['P0', 'P1', 'P3_4', 'TCON', 'SP', 'B', 'ACC', 'EA', 'T2CON', 'RXD', 'TI', 'RI']) {
      expect(symbols.some((s) => s.name === bad), `不该出现 ${bad}`).toBe(false);
    }
    expect(symbols.every((s) => !s.name.startsWith('__'))).toBe(true);
  });

  it.skipIf(!hasSdcc)('P2 小模式：idata 变量 + 多个位变量 + 未初始化 / 初始化的 xdata', () => {
    const { map, sym } = runSdcc('p2', `__bit bflag0;
__bit bflag1 = 1;
__bit bflag2;
unsigned char c1 = 1;
__idata unsigned char ivar = 3;
__idata unsigned int ivar2;
__xdata unsigned char xu;
__xdata unsigned int xi = 0x1234;
__xdata unsigned char xarr[16];
unsigned int u1 = 2;

void f1(void) { bflag1 = 0; xu = c1 + ivar; }
void f2(unsigned char n) { u1 = n; }
void main(void)
{
  bflag2 = 1;
  ivar2 = 0x5678;
  xarr[0] = 1;
  f1();
  f2(3);
  while (1) { u1++; }
}
`);
    const symbols = parseSymbols(map, sym);
    const by = (name: string) => find(symbols, name);

    expect(by('c1')).toMatchObject({ space: 'data', addr: 0x08, size: 1 });
    expect(by('u1')).toMatchObject({ space: 'data', addr: 0x09, size: 2 }); // 大小靠和 idata 相邻符号的地址差推出
    expect(by('ivar')).toMatchObject({ space: 'idata', addr: 0x0b, size: 1 });
    expect(by('ivar2')).toMatchObject({ space: 'idata', addr: 0x0c, size: 2 });
    expect(by('xu')).toMatchObject({ space: 'xdata', addr: 0x0001, size: 1 });
    expect(by('xarr')).toMatchObject({ space: 'xdata', addr: 0x0002, size: 16 });
    expect(by('xi')).toMatchObject({ space: 'xdata', addr: 0x0012, size: 2 });
    expect(by('bflag0')).toMatchObject({ space: 'bit', addr: 0x00, size: 1 });
    expect(by('bflag1')).toMatchObject({ space: 'bit', addr: 0x01, size: 1 });
    expect(by('bflag2')).toMatchObject({ space: 'bit', addr: 0x02, size: 1 });
    expect(by('f1').isFunction).toBe(true);
    expect(by('f2').isFunction).toBe(true);
    expect(by('main').isFunction).toBe(true);
  });

  it.skipIf(!hasSdcc)('P3 大模式：pdata 变量换算成片外地址 + code 常量 + 中断函数', () => {
    const { map, sym } = runSdcc('p3', `__pdata unsigned char pv;
__pdata unsigned int pvi;
unsigned int uv = 0x1234;
__code unsigned int ctab[] = {1, 2, 3};
const char *msg = "hi";

void t0isr(void) __interrupt(1) { pv++; }

void main(void)
{
  pv = 1; pvi = uv;
  while (1) { uv++; }
}
`, ['--model-large', '--xram-size', '1024']);
    const symbols = parseSymbols(map, sym);
    const by = (name: string) => find(symbols, name);

    // pdata 的符号值是页内偏移，物理地址 = 页号*256 + 偏移（PSEG 页基址 1 → pv 在 0x100）
    expect(by('pv')).toMatchObject({ space: 'xdata', addr: 0x0100, size: 1 });
    expect(by('pvi')).toMatchObject({ space: 'xdata', addr: 0x0101, size: 2 });
    expect(by('uv')).toMatchObject({ space: 'xdata', addr: 0x0004, size: 2 });
    expect(by('msg')).toMatchObject({ space: 'xdata', addr: 0x0006, size: 3 }); // 指针 3 字节（区大小补的）
    expect(by('ctab')).toMatchObject({ space: 'code', isFunction: false });
    expect(by('t0isr').isFunction).toBe(true);
    expect(by('main').isFunction).toBe(true);
  });

  it.skipIf(!hasSdcc)('compile() 的返回值带上 symbols（集成）', () => {
    const r = compile({ source: 'unsigned char hit = 5;\nvoid main(void) { while (1) { hit++; } }' });
    expect(r.ok).toBe(true);
    expect(r.symbols!.some((s) => s.name === 'hit' && s.space === 'data')).toBe(true);
    // 编完构建目录已删，符号表是提前解析好的
    expect(r.symbols!.length).toBeGreaterThan(0);
  });
});

describe('parseSymbols（坏输入不炸）', () => {
  it('空文本 / 缺文件（读不到就传空串）→ 空表', () => {
    expect(parseSymbols('', '')).toEqual([]);
    expect(parseSymbols('', 'not a sym file')).toEqual([]);
  });

  it('全是无关行 → 空表', () => {
    expect(parseSymbols('ASxxxx Linker V03.00\nValue  Global\n-----\n', 'ASxxxx Assembler\n')).toEqual([]);
  });

  it('只有 .sym（没有 .map）→ 位变量按基址 0 解析', () => {
    const sym = [
      'ASxxxx Assembler V02.00',
      'Symbol Table',
      ' A _flag      000000 GR',
      ' 9 _b0        000000 GR',
      ' 9 _b1        000001 GR',
      ' E ___sdcc_program_startup 000003 GR', // 汇编层 ___ 开头（_ + SDCC 内部 __），丢弃
    ].join('\n');
    const symbols = parseSymbols('', sym);
    expect(symbols).toEqual([
      { name: 'b0', addr: 0, space: 'bit', isFunction: false, size: 1 },
      { name: 'flag', addr: 0, space: 'bit', isFunction: false, size: 1 },
      { name: 'b1', addr: 1, space: 'bit', isFunction: false, size: 1 },
    ]);
  });
});
