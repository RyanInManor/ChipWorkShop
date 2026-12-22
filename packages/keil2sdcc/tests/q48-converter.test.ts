/**
 * Q48 单测：转换器 sbit 两处新检查（R9 第 4、5 条）。
 * 4：对不是位寻址的 SFR 用 sbit（TMOD^0 / TH0^1 / 用户声明的 0x96 地址）——以前照字面换算出错误位地址（Q28 留的待定，主会话定谳：拦）。
 * 5：sbit 的名字和头文件里已有的撞了（B、F0 这些）——给中文 error 直说换名字。
 */
import { describe, it, expect } from 'vitest';
import { convertKeilToSdcc } from '../src/index';

function conv(src: string) {
  return convertKeilToSdcc({ source: src, filename: 'main.c' });
}

describe('Q48 · 非 8 整除地址的 SFR 不能 sbit（R9 第 4 条）', () => {
  it('TMOD^0 → 中文 error：不能按位用，给 |= / &= ~ 的写法；这一行不转换', () => {
    const r = conv('#include <reg52.h>\nsbit GATE = TMOD^0;\nvoid main(void) { TMOD = 0x01; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('TMOD 不能按位用');
    expect(errs[0].message).toContain('|=');
    expect(errs[0].message).toContain('&= ~');
    expect(errs[0].hint).toContain('TMOD |= 0x01');
    // 拦下：不能给出一个悄悄算错位地址的转换
    expect(r.source).toContain('sbit GATE = TMOD^0;');
    expect(r.source).not.toContain('__sbit');
  });

  it('TH0^1 → 同样拦（mask 跟着位号走：0x02）', () => {
    const r = conv('#include <reg52.h>\nsbit TFc = TH0^1;\nvoid main(void) {}\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('TH0 不能按位用');
    expect(errs[0].hint).toContain('TH0 |= 0x02');
  });

  it('位号还超了 7 的时候，话里说清两条都不行', () => {
    const r = conv('#include <reg52.h>\nsbit X = TMOD^9;\nvoid main(void) {}\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('TMOD 不能按位用');
    expect(r.source).not.toContain('__sbit');
  });

  it('用户声明的非 8 整除地址 sfr（0x96^1）→ 改按新规矩拦（Q28 留的待定，主会话定谳：拦）', () => {
    const r = conv('sfr WEIRD = 0x96;\nsbit w = WEIRD^1;\nvoid main(void) { w = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('WEIRD 不能按位用');
    expect(r.source).toContain('sbit w = WEIRD^1;');
    expect(r.source).not.toContain('__sbit');
  });

  it('回归：位寻址的口照常转换（P1^0 不误拦）', () => {
    const r = conv('#include <reg52.h>\nsbit LED = P1^0;\nvoid main(void) { LED = 0; }\n');
    expect(r.diagnostics).toEqual([]);
    expect(r.source).toContain('__sbit __at (0x90) LED;');
  });

  it('回归：用户声明的 8 整除地址 sfr 照常转换', () => {
    const r = conv('sfr MYREG = 0xB0;\nsbit p = MYREG^3;\nvoid main(void) { p = 1; }\n');
    expect(r.diagnostics).toEqual([]);
    expect(r.source).toContain('__sbit __at (0xB3) p;');
  });
});

describe('Q48 · sbit 撞头文件里已有的名字（R9 第 5 条）', () => {
  it('sbit F0 = flags^0; 且 include 了 reg52.h → error 直说 F0 是 reg52.h 的，给换名建议；转换照做', () => {
    const src = '#include <reg52.h>\nunsigned char bdata flags;\nsbit F0 = flags^0;\nvoid main(void) { F0 = 1; }\n';
    const r = conv(src);
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 3);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('F0');
    expect(errs[0].message).toContain('reg52.h');
    expect(errs[0].message).toContain('换');
    // 转换照做（地址是对的，学生换了名字就能用）
    expect(r.source).toContain('__sbit __at (0x0) F0;');
  });

  it('sbit B = P1^0;（撞 reg52.h 的 B 寄存器）同样报', () => {
    const r = conv('#include <reg52.h>\nsbit B = P1^0;\nvoid main(void) { B = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('B ');
    expect(errs[0].message).toContain('reg52.h');
  });

  it('没 include 任何兼容头文件时不报撞名（名字本来就没定义，走原来的路）', () => {
    const r = conv('unsigned char bdata flags;\nsbit F0 = flags^0;\nvoid main(void) { F0 = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(0);
  });

  it('不撞的名字（P10）不报', () => {
    const r = conv('#include <reg52.h>\nsbit P10 = P1^0;\nvoid main(void) { P10 = 1; }\n');
    expect(r.diagnostics).toEqual([]);
  });

  it('reg51.h 撞名时说的是 reg51.h（include 的是哪个就说哪个）', () => {
    const r = conv('#include <reg51.h>\nsbit F0 = PSW^0;\nvoid main(void) { F0 = 1; }\n');
    // 等等：PSW^0 本来就是 F0 的位地址 0xD5，这里学生是给同一个位再起名
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('reg51.h');
  });
});
