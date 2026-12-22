/**
 * Q28 单测：sbit 位号 / bdata 位号与下标 / 绝对位地址的范围检查。
 * 背景：以前 P1^9 悄悄算成 0x99（指向别的寄存器的位），编译照过、程序行为全错。
 * 每个错误用例都断言：①产出 severity='error' 的中文诊断 ②这一行没有被转换（改错了就不能给出新地址）。
 */
import { describe, it, expect } from 'vitest';
import { convertKeilToSdcc } from '../src/index';

function conv(src: string) {
  return convertKeilToSdcc({ source: src, filename: 'main.c' });
}

describe('Q28 sbit 位号查范围', () => {
  it('位号 0~7 照常转换（回归：别把对的拦下来）', () => {
    const r = conv('#include <reg52.h>\nsbit LED = P1^0;\nvoid main(void) { LED = 0; }\n');
    expect(r.diagnostics).toEqual([]);
    expect(r.source).toContain('__sbit __at (0x90) LED;');
  });

  it('P1^9 → error：位号只能是 0~7，这一行不转换', () => {
    const r = conv('#include <reg52.h>\nsbit LED = P1^9;\nvoid main(void) { LED = 0; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('位号 9');
    expect(errs[0].message).toContain('0~7');
    expect(errs[0].hint).toContain('0~7');
    // 出错的行保持原样（不能给出一个悄悄算错的地址）
    expect(r.source).toContain('sbit LED = P1^9;');
    expect(r.source).not.toContain('__sbit');
  });

  it('P1^10（两位数）→ 同样报错', () => {
    const r = conv('#include <reg52.h>\nsbit KEY = P3^10;\nvoid main(void) { KEY = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('位号 10');
  });

  it('SFR 名字写错 → 保留原有的「认不出来」报错（回归确认）', () => {
    const r = conv('#include <reg52.h>\nsbit LED = P9^1;\nvoid main(void) { LED = 0; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('认不出');
  });

  it('非位寻址地址上的用户 sfr → 拦下报中文 error（Q48 改了旧约定：照字面换算会写进别的寄存器，主会话 12-19 定为拦）', () => {
    const r = conv('sfr WEIRD = 0x96;\nsbit w = WEIRD^1;\nvoid main(void) { w = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('WEIRD 不能按位用');
    // 这一行不再换算出错误位地址
    expect(r.source).not.toContain('__sbit');
  });
});

describe('Q28 bdata 变量的位号 / 下标', () => {
  it('char bdata 的位号 0~7 照常转换；^8 报错', () => {
    const ok = conv('unsigned char bdata x;\nsbit f = x^7;\nvoid main(void) { f = 1; }\n');
    expect(ok.diagnostics).toEqual([]);
    expect(ok.source).toContain('__sbit __at (0x7) f;');

    const bad = conv('unsigned char bdata x;\nsbit f = x^8;\nvoid main(void) { f = 1; }\n');
    const errs = bad.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('位号 8');
    expect(errs[0].message).toContain('0 ~ 7');
    expect(bad.source).toContain('sbit f = x^8;');
  });

  it('int bdata 的位号 0~15 合法（^12 转换、^16 报错）', () => {
    const ok = conv('unsigned int bdata i;\nsbit h = i^12;\nvoid main(void) { h = 1; }\n');
    expect(ok.diagnostics).toEqual([]);
    expect(ok.source).toMatch(/__sbit __at \(0xC\) h;/i);

    const bad = conv('unsigned int bdata i;\nsbit h = i^16;\nvoid main(void) { h = 1; }\n');
    const errs = bad.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('位号 16');
    expect(errs[0].message).toContain('0 ~ 15');
  });

  it('bdata 数组下标超出声明个数 → error；范围内照常转换', () => {
    const ok = conv('unsigned char bdata buf[2];\nsbit f = buf[1]^3;\nvoid main(void) { f = 1; }\n');
    expect(ok.diagnostics).toEqual([]);
    // buf[1] 在 0x21，位地址 = (0x21-0x20)*8 + 3 = 0xB（转换器的 16 进制不带前导零）
    expect(ok.source).toContain('__sbit __at (0xB) f;');

    const bad = conv('unsigned char bdata buf[2];\nsbit f = buf[2]^0;\nvoid main(void) { f = 1; }\n');
    const errs = bad.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('下标 2');
    expect(errs[0].message).toContain('只声明了 2 个元素');
  });
});

describe('Q28 绝对位地址查范围', () => {
  it('0x95 照常转换；0x200 报错', () => {
    const ok = conv('sbit TI2 = 0x95;\nvoid main(void) { TI2 = 0; }\n');
    expect(ok.diagnostics).toEqual([]);
    expect(ok.source).toContain('__sbit __at (0x95) TI2;');

    const bad = conv('sbit X = 0x200;\nvoid main(void) { X = 0; }\n');
    const errs = bad.diagnostics.filter((d) => d.severity === 'error');
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('0x200');
    expect(errs[0].message).toContain('0x00 ~ 0xFF');
    expect(bad.source).toContain('sbit X = 0x200;');
  });
});
