/**
 * Q52 单测：R5 复核查出的漏网问题（转换器 sbit 侧）。
 * N5：b14 只教置 1/清 0 没教读；b09 对 SP、SBUF 也给「SP |= 0x01」这种没意义的建议；
 *     g07/g08 学生照课本抄的 sbit（EA、T2EX）和头文件是同一个位，却教他「换个名字」；
 *     g02 include 写的是 REG52.H，提示里却写 reg52.h，同一屏两种拼法。
 * 现象全部照 R5 真编译采集的输出抄（work/Q/r5-q48-verify/out/probe.txt）。
 */
import { describe, it, expect } from 'vitest';
import { convertKeilToSdcc } from '../src/index';

function conv(src: string) {
  return convertKeilToSdcc({ source: src, filename: 'main.c' });
}

describe('Q52 · N5 不能按位用的建议要教「读」（R5 b14）', () => {
  it('TMOD^0 的文案和 hint 里都要有读的写法 (TMOD & 0x01) != 0', () => {
    const r = conv('#include <reg52.h>\nsbit GATE = TMOD^0;\nvoid main(void) { if (GATE) P1 = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('TMOD 不能按位用');
    expect(errs[0].message).toContain('(TMOD & 0x01) != 0');
    expect(errs[0].hint).toContain('TMOD |= 0x01');
    expect(errs[0].hint).toContain('(TMOD & 0x01) != 0');
  });
});

describe('Q52 · N5 SP、SBUF 这类整字节寄存器不再教「|= 某一位」（R5 b09）', () => {
  it('SP^0 → 说它只能整字节读写，不给 SP |= 0x01 的建议', () => {
    const r = conv('#include <reg52.h>\nsbit s0 = SP^0;\nvoid main(void) {}\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('SP 不能按位用');
    expect(errs[0].message + errs[0].hint).not.toContain('SP |= 0x01');
    expect(errs[0].message).toContain('整');
  });

  it('SBUF^0 同样；TMOD 这类控制寄存器还是给掩码写法（回归）', () => {
    const r = conv('#include <reg52.h>\nsbit s1 = SBUF^0;\nsbit g = TMOD^0;\nvoid main(void) {}\n');
    const sbuf = r.diagnostics.find((d) => d.line === 2);
    expect(sbuf?.message + (sbuf?.hint ?? '')).not.toContain('SBUF |= 0x01');
    const tmod = r.diagnostics.find((d) => d.line === 3);
    expect(tmod?.message).toContain('TMOD |= 0x01');
  });
});

describe('Q52 · N5 和头文件同一个位的 sbit：教删掉这行，不是教改名（R5 g07/g08）', () => {
  it('sbit EA = IE^7; 和 reg52.h 的 EA（0xAF）是同一个位 → 这行删掉直接用', () => {
    const r = conv('#include <reg52.h>\nsbit EA = IE^7;\nvoid main(void) { EA = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('EA');
    expect(errs[0].message).toContain('reg52.h');
    expect(errs[0].message).toContain('删掉');
    expect(errs[0].message + errs[0].hint).not.toContain('换一个');
    expect(errs[0].hint).toContain('IE^7');
  });

  it('sbit T2EX = P1^1; 和 reg52.h 的 T2EX（0x92）同一个位 → 同样', () => {
    const r = conv('#include <reg52.h>\nsbit T2EX = P1^1;\nvoid main(void) {}\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('删掉');
  });

  it('同名但位不一样（sbit EA = P1^0;）还是教换一个（回归，不误伤）', () => {
    const r = conv('#include <reg52.h>\nsbit EA = P1^0;\nvoid main(void) {}\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 2);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('换');
    expect(errs[0].message + errs[0].hint).not.toContain('删掉');
  });
});

describe('Q52 · N5 头文件名照学生写的拼法显示（R5 g02）', () => {
  it('#include <REG52.H> 时，撞名提示里写 REG52.H，不写 reg52.h', () => {
    const r = conv('#include <REG52.H>\nunsigned char bdata flags;\nsbit F0 = flags^0;\nvoid main(void) { F0 = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 3);
    expect(errs.length).toBe(1);
    expect(errs[0].message).toContain('REG52.H');
    expect(errs[0].message + (errs[0].hint ?? '')).not.toContain('reg52.h');
  });

  it('小写 include 的提示还是 reg52.h（回归）', () => {
    const r = conv('#include <reg52.h>\nunsigned char bdata flags;\nsbit F0 = flags^0;\nvoid main(void) { F0 = 1; }\n');
    const errs = r.diagnostics.filter((d) => d.severity === 'error' && d.line === 3);
    expect(errs[0].message).toContain('reg52.h');
  });
});
