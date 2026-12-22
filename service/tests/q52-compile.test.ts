/**
 * Q52 编译链路测试（真调 SDCC）：R5 复核查出的漏网问题。
 * N1：学生自己的函数叫 nop，被误判成「缺 intrins.h」，合法程序编不了（R5 j14/j16/j19/j22/j23）。
 * N2：弯单引号的提示红黄矛盾，黄条说换英文单引号、红条说换成英文双引号（R5 k01/k02/k08/k10）。
 * N3：_crol_ / _cror_ / _testbit_ 忘了头文件还是死路（R5 j05/j06/j20）；c29 第 3 条教人给 _nop_ 赋初值。
 * N4：bit *p 被说成「数组」（R5 s02）。
 * N5：b14 掩码建议没教读；b09 对 SP 也教 |= 某一位。
 * 用例照 R5 的 probe-cases 原样抄（work/Q/r5-q48-verify/probe-cases*）。
 * SDCC 不在本机时整组跳过（和 q48-compile.test.ts 同一约定）。
 */
import { describe, it, expect } from 'vitest';
import { compile } from '../src/compile';
import { findSdcc } from '../src/toolchain';

const hasSdcc = !!findSdcc().binDir;
const d = describe.skipIf(!hasSdcc);

/** R5 j14：自己的函数叫 nop，定义在 main 后面（合法程序） */
const J14 = '#include <reg52.h>\nvoid main(void)\n{\n    P1 = 0;\n    nop();\n    while (1);\n}\nvoid nop(void)\n{\n    P1 = 1;\n}\n';
/** R5 j19：把 _nop_ 敲成了 nop（没定义任何函数） */
const J19 = '#include <reg52.h>\nvoid main(void)\n{\n    P1 = 0;\n    nop();\n    P1 = 1;\n    while (1);\n}\n';
/** R5 j22：j19 加了 intrins.h（还是没定义 nop） */
const J22 = '#include <reg52.h>\n#include <intrins.h>\nvoid main(void)\n{\n    P1 = 0;\n    nop();\n    P1 = 1;\n    while (1);\n}\n';
/** R5 j23：j14 加了 intrins.h（nop 自己有定义，合法） */
const J23 = '#include <reg52.h>\n#include <intrins.h>\nvoid main(void)\n{\n    P1 = 0;\n    nop();\n    while (1);\n}\nvoid nop(void)\n{\n    P1 = 1;\n}\n';
/** R9 c29：真内建 _nop_ 忘了 intrins.h（回归：还是要红、还是要指 intrins.h） */
const C29 = '#include <reg52.h>\n\nvoid main(void)\n{\n    P1 = 0x00;\n    _nop_();\n    P1 = 0xFF;\n    while (1);\n}\n';
/** R5 k01：弯单引号 ch = ‘A’ */
const K01 = '#include <reg52.h>\nvoid main(void)\n{\n    unsigned char ch;\n    ch = \u2018A\u2019;\n    P1 = ch;\n    while (1);\n}\n';
/** R5 k02：一行两件事——A 在弯单引号里，UNDEFVAR 是真的没定义 */
const K02 = '#include <reg52.h>\nvoid main(void)\n{\n    unsigned char ch = 65;\n    if (ch == \u2018A\u2019) UNDEFVAR = 1;\n    while (1);\n}\n';
/** R5 k10：UNDEF 在弯引号外面，同一行还有弯单引号 */
const K10 = '#include <reg52.h>\nunsigned char ch;\nvoid main(void)\n{\n    UNDEF = 1; ch = \u2018A\u2019;\n    P1 = ch;\n    while (1);\n}\n';
/** R5 j05：_crol_ 忘了 intrins.h */
const J05 = '#include <reg52.h>\nvoid main(void)\n{\n    unsigned char a = 1;\n    a = _crol_(a, 1);\n    P1 = a;\n    while (1);\n}\n';
/** R5 j06：_testbit_ 忘了 intrins.h */
const J06 = '#include <reg52.h>\nbit f;\nvoid main(void)\n{\n    if (_testbit_(f)) P1 = 1;\n    while (1);\n}\n';
/** R5 j20：_cror_ 忘了 intrins.h */
const J20 = '#include <reg52.h>\nvoid main(void)\n{\n    P1 = _cror_(P1, 1);\n    while (1);\n}\n';
/** R5 s02：bit 指针 */
const S02 = '#include <reg52.h>\nbit *p;\n\nvoid main(void)\n{\n    while (1);\n}\n';
/** R5 b14：删掉 sbit 后要读那一位 */
const B14 = '#include <reg52.h>\nsbit GATE = TMOD^0;\nvoid main(void)\n{\n    unsigned char n;\n    if (GATE) n = 1;\n    n = GATE;\n    while (1);\n}\n';
/** R5 b09：SP、SBUF、AUXR 都想按位用 */
const B09 = '#include <reg52.h>\nsbit s0 = SP^0;\nsbit s1 = SBUF^0;\nsbit s2 = AUXR^0;\n\nvoid main(void)\n{\n    while (1);\n}\n';

d('Q52 · N1 自己的函数叫 nop 不再被判成缺 intrins.h（R5 j14/j16/j23）', () => {
  it('j14（nop 定义在 main 后面）→ 能编过', () => {
    const r = compile({ source: J14, model: 'small' });
    expect(r.ok).toBe(true);
    expect(r.diagnostics.some((x) => (x.zh + (x.hint ?? '')).includes('intrins'))).toBe(false);
  });
  it('j23（j14 + intrins.h）→ 也能编过', () => {
    const r = compile({ source: J23, model: 'small' });
    expect(r.ok).toBe(true);
  });
  it('c29 回归：真内建 _nop_ 忘了头文件还是红色、还是指 intrins.h', () => {
    const r = compile({ source: C29, model: 'small' });
    expect(r.ok).toBe(false);
    const red = r.diagnostics.filter((x) => x.severity === 'error');
    expect(red.length).toBeGreaterThan(0);
    expect(red.some((x) => x.zh.includes('intrins.h'))).toBe(true);
  });
  it('c29 回归：第 3 条黄提醒（84）不再教 unsigned char _nop_ = 0;', () => {
    const r = compile({ source: C29, model: 'small' });
    const w84 = r.diagnostics.find((x) => x.code === '84');
    expect(w84).toBeDefined();
    expect(w84!.zh + (w84!.hint ?? '')).not.toContain('unsigned char _nop_');
    expect(w84!.zh + (w84!.hint ?? '')).not.toContain('赋初值');
    expect(w84!.zh).toContain('intrins.h');
  });
});

d('Q52 · N1 敲错成 nop 的（R5 j19/j22）→ 说「没找到定义」，不给 intrins 的死路', () => {
  it('j19：错误里说的是 nop 没找到定义，不是缺 intrins.h', () => {
    const r = compile({ source: J19, model: 'small' });
    expect(r.ok).toBe(false);
    const texts = r.diagnostics.map((x) => x.zh + (x.hint ?? '')).join('\n');
    expect(texts).toContain('nop');
    expect(texts).toContain('没找到定义');
    expect(texts).not.toContain('intrins');
  });
  it('j22：加了 intrins.h 也一样（nop 本来就没定义）', () => {
    const r = compile({ source: J22, model: 'small' });
    expect(r.ok).toBe(false);
    const texts = r.diagnostics.map((x) => x.zh + (x.hint ?? '')).join('\n');
    expect(texts).not.toContain('intrins');
    expect(texts).toContain('没找到定义');
  });
});

d('Q52 · N2 弯单引号：按真的引号种类给改法（R5 k01/k08）', () => {
  it('k01：红条教换英文单引号，不再教换双引号', () => {
    const r = compile({ source: K01, model: 'small' });
    const e20 = r.diagnostics.find((x) => x.code === '20');
    expect(e20).toBeDefined();
    expect(e20!.zh).toContain('单引号');
    expect(e20!.zh).toContain("'");
    expect(e20!.zh + (e20!.hint ?? '')).not.toContain('英文双引号');
    expect(e20!.zh + (e20!.hint ?? '')).not.toContain('英文引号 "');
    expect(e20!.hint).toContain("'");
  });
  it('k08（if (ch == ‘A’)）同样', () => {
    const k08 = '#include <reg52.h>\nunsigned char ch;\nvoid main(void)\n{\n    ch = 65;\n    P1 = 0;\n    if (ch == \u2018A\u2019) P1 = 1;\n    while (1);\n}\n';
    const r = compile({ source: k08, model: 'small' });
    const e20 = r.diagnostics.find((x) => x.code === '20');
    expect(e20).toBeDefined();
    expect(e20!.zh).toContain('单引号');
    expect(e20!.zh + (e20!.hint ?? '')).not.toContain('英文双引号');
  });
});

d('Q52 · N2 名字不在弯引号里时，不冒领「被引号吞掉」（R5 k02/k10）', () => {
  it('k02：UNDEFVAR 真的没定义，维持「没定义」的原话术，不再说被引号吞掉', () => {
    const r = compile({ source: K02, model: 'small' });
    const undef = r.diagnostics.find((x) => x.code === '20' && /UNDEFVAR/.test(x.message));
    expect(undef).toBeDefined();
    expect(undef!.zh).toContain('UNDEFVAR');
    expect(undef!.zh + (undef!.hint ?? '')).not.toContain('吞掉');
    // 引号里的 A 还是走引号的文案
    const a = r.diagnostics.find((x) => x.code === '20' && /'A'/.test(x.message));
    expect(a).toBeDefined();
    expect(a!.zh).toContain('单引号');
  });
  it('k10：UNDEF 在弯引号外面，同样维持原话术', () => {
    const r = compile({ source: K10, model: 'small' });
    const undef = r.diagnostics.find((x) => x.code === '20' && /'UNDEF'/.test(x.message));
    expect(undef).toBeDefined();
    expect(undef!.zh + (undef!.hint ?? '')).not.toContain('吞掉');
  });
});

d('Q52 · N3 内建函数忘了 intrins.h 要给出路（R5 j05/j06/j20）', () => {
  it.each([
    ['_crol_', J05],
    ['_testbit_', J06],
    ['_cror_', J20],
  ])('%s 的 112 提醒直说补 #include <intrins.h>', (fn, src) => {
    const r = compile({ source: src as string, model: 'small' });
    expect(r.ok).toBe(false);
    const w112 = r.diagnostics.find((x) => x.code === '112');
    expect(w112).toBeDefined();
    expect(w112!.zh).toContain('intrins.h');
    expect(w112!.zh).toContain(fn as string);
    expect(w112!.zh + (w112!.hint ?? '')).not.toContain('原型');
    const texts = r.diagnostics.map((x) => x.zh + (x.hint ?? '')).join('\n');
    expect(texts).toContain('#include <intrins.h>');
  });
});

d('Q52 · N4 bit 指针不再说成「数组」（R5 s02）', () => {
  it('s02：bit *p; 的 error 50 文案两种都说清', () => {
    const r = compile({ source: S02, model: 'small' });
    const e50 = r.diagnostics.find((x) => x.code === '50');
    expect(e50).toBeDefined();
    expect(e50!.zh).toContain('p');
    expect(e50!.zh).toContain('不能做成数组');
    expect(e50!.zh).toContain('不能做成指针');
  });
});

d('Q52 · N5 编译链路上的掩码建议（R5 b14/b09）', () => {
  it('b14：TMOD^0 的建议里有读的写法', () => {
    const r = compile({ source: B14, model: 'small' });
    const conv1 = r.diagnostics.find((x) => x.line === 2 && x.severity === 'error');
    expect(conv1).toBeDefined();
    expect(conv1!.zh).toContain('(TMOD & 0x01) != 0');
  });
  it('b09：SP 的建议不再教 SP |= 0x01', () => {
    const r = compile({ source: B09, model: 'small' });
    const sp = r.diagnostics.find((x) => x.line === 2 && x.severity === 'error');
    expect(sp).toBeDefined();
    expect(sp!.zh + (sp!.hint ?? '')).not.toContain('SP |= 0x01');
  });
});
