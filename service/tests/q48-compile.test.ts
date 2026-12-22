/**
 * Q48 编译链路测试（真调 SDCC）：R9 体检里「编译链路侧」的修复逐条复现。
 * SDCC 不在本机时整组跳过（和 fixtures 真编译测试同一约定）。
 * 修复前每条都是红的（R9 的原始证据在 work/Q/r9-errors/out/）。
 */
import { describe, it, expect } from 'vitest';
import { compile } from '../src/compile';
import { findSdcc } from '../src/toolchain';

const hasSdcc = !!findSdcc().binDir;
const d = describe.skipIf(!hasSdcc);

/** R9 c29：用了 _nop_() 忘了 #include <intrins.h> */
const C29 = '#include <reg52.h>\n\nvoid main(void)\n{\n    P1 = 0x00;\n    _nop_();\n    P1 = 0xFF;\n    while (1);\n}\n';
/** R9 c34：声明了 delayms 没写函数体 */
const C34 = '#include <reg52.h>\n\nsbit LED = P1^0;\n\nvoid delayms(unsigned int t);\n\nvoid main(void)\n{\n    delayms(100);\n    LED = 0;\n    while (1);\n}\n';
/** R9 c09：sbit 位号 8/9 */
const C09 = '#include <reg52.h>\n\nsbit A = P1^8;\nsbit B = P1^9;\n\nvoid main(void)\n{\n    A = 0;\n    B = 1;\n    while (1);\n}\n';
/** R9 c10：TMOD^0 / TH0^1（非位寻址寄存器） */
const C10 = '#include <reg52.h>\n\nsbit GATE = TMOD^0;\nsbit TFc = TH0^1;\n\nvoid main(void)\n{\n    TMOD = 0x01;\n    GATE = 1;\n    while (1);\n}\n';
/** R9 c14 的最小化：sbit 名字撞 reg52.h 里已有的 F0 */
const C14MIN = '#include <reg52.h>\n\nunsigned char bdata flags;\nsbit F0 = flags^0;\n\nvoid main(void)\n{\n    F0 = 1;\n    while (1);\n}\n';
/** R9 c16：中文弯引号 */
const C16 = '#include <reg52.h>\n#include <stdio.h>\n\nvoid main(void)\n{\n    printf(\u201cON\u201d);\n    while (1);\n}\n';
/** R9 c25：reg51.h 用 T2 寄存器（照 R9 用例原文，注释里就提到「改成 #include <reg52.h>」——判 include 要看代码不看注释） */
const C25 = '/*\n【错在哪】包含了 reg51.h（普通 8051，没有定时器 2），却用了 T2CON、RCAP2L 这些 52 才有的寄存器。\n【老师期望】把头文件改成 #include <reg52.h>。\n（R9 报错体检用例）\n*/\n#include <reg51.h>\n\nvoid main(void)\n{\n    T2CON = 0x04;\n    RCAP2L = 0x66;\n    while (1);\n}\n';
/** R9 c08：大小写拼错 */
const C08 = '#include <reg52.h>\n\nvoid main(void)\n{\n    p1 = 0xFF;\n    while (1);\n}\n';
/** R9 c33：bit 数组 */
const C33 = '#include <reg52.h>\n\nbit flags[8];\n\nvoid main(void)\n{\n    flags[0] = 1;\n    while (1);\n}\n';

d('Q48 · 忘 #include <intrins.h> 用 _nop_()（R9 第 1 条）', () => {
  it('列表里有红色 error，直说补 intrins.h（以前 0 红 3 黄）', () => {
    const r = compile({ source: C29, model: 'small' });
    expect(r.ok).toBe(false);
    const red = r.diagnostics.filter((x) => x.severity === 'error');
    expect(red.length).toBeGreaterThan(0);
    expect(red.some((x) => x.zh.includes('intrins.h'))).toBe(true);
    // 提示不再教学生加原型（照做也编不过）
    expect(r.diagnostics.some((x) => (x.zh + (x.hint ?? '')).includes('原型'))).toBe(false);
  });
});

d('Q48 · 链接失败升 error（R9 第 8 条）', () => {
  it('c34（声明没定义）：以前 0 红 1 黄，现在 ASlink 的 undefined global 是红色', () => {
    const r = compile({ source: C34, model: 'small' });
    expect(r.ok).toBe(false);
    const red = r.diagnostics.filter((x) => x.severity === 'error');
    expect(red.length).toBeGreaterThan(0);
    expect(red.some((x) => x.zh.includes('delayms'))).toBe(true);
  });
});

d('Q48 · 同一行诊断排序（R9 第 3 条）', () => {
  it('c09：位号 8 的中文转换器诊断排在 SDCC 噪音前面', () => {
    const r = compile({ source: C09, model: 'small' });
    const line3 = r.diagnostics.filter((x) => x.line === 3);
    expect(line3.length).toBeGreaterThan(0);
    expect(line3[0].message).toContain('位号 8');
    // 「请把这个文件反馈给我们」不许给学生看
    expect(r.diagnostics.some((x) => (x.zh + (x.hint ?? '')).includes('反馈给我们'))).toBe(false);
  });
  it('c10：TMOD 不能按位用排在同一条线的 SDCC 噪音前面', () => {
    const r = compile({ source: C10, model: 'small' });
    const line3 = r.diagnostics.filter((x) => x.line === 3);
    expect(line3.length).toBeGreaterThan(0);
    expect(line3[0].message).toContain('TMOD 不能按位用');
    // 以前那条「在这个 sbit 之前用 sfr 声明它」不再出现
    expect(r.diagnostics.some((x) => (x.zh + (x.hint ?? '')).includes('用 sfr 声明它'))).toBe(false);
  });
});

d('Q48 · sbit 撞 reg52.h 的名字（R9 第 5 条）', () => {
  it('c14 最小化：第一条诊断直说 F0 是 reg52.h 里已有的，编译不通过', () => {
    const r = compile({ source: C14MIN, model: 'small' });
    expect(r.ok).toBe(false);
    const line4 = r.diagnostics.filter((x) => x.line === 4);
    expect(line4[0].message).toContain('F0');
    expect(line4[0].message).toContain('reg52.h');
    expect(line4[0].severity).toBe('error');
  });
});

d('Q48 · 中文引号连带（R9 第 9 条）', () => {
  it('c16：“ON”没有定义的那条 hint 指到中文引号，warning 127 有中文', () => {
    const r = compile({ source: C16, model: 'small' });
    const e20 = r.diagnostics.find((x) => x.code === '20');
    expect(e20).toBeDefined();
    expect(e20!.zh + ' ' + (e20!.hint ?? '')).toContain('引号');
    const w127 = r.diagnostics.find((x) => x.code === '127');
    expect(w127).toBeDefined();
    expect(w127!.zh).not.toMatch(/SDCC 警告/);
    expect(w127!.zh).not.toContain('non-pointer');
  });
});

d('Q48 · reg51.h 用 T2（R9 第 6 条）与大小写（R9 第 7 条）', () => {
  it('c25：T2CON 没定义 → 直说换 reg52.h', () => {
    const r = compile({ source: C25, model: 'small' });
    const e = r.diagnostics.find((x) => x.code === '20' && x.zh.includes('T2CON'));
    expect(e).toBeDefined();
    expect(e!.zh).toContain('reg51.h');
    expect(e!.zh).toContain('reg52.h');
  });
  it('c08：p1 的 hint 直说「是不是 P1」并提大小写', () => {
    const r = compile({ source: C08, model: 'small' });
    const e = r.diagnostics.find((x) => x.code === '20');
    expect(e).toBeDefined();
    expect(e!.hint).toContain('是不是 P1');
    expect(e!.hint).toContain('大小写');
  });
});

d('Q48 · error 50 bit 数组（R9 第 2 条）', () => {
  it('c33：中文说明 + bdata 改法，界面文字里不再有「反馈给我们/补翻译」', () => {
    const r = compile({ source: C33, model: 'small' });
    expect(r.ok).toBe(false);
    const visible = r.diagnostics.map((x) => x.zh + (x.hint ?? '')).join('\n');
    expect(visible).toContain('bit');
    expect(visible).toContain('bdata');
    expect(visible).not.toContain('反馈给我们');
    expect(visible).not.toContain('补翻译');
    const e50 = r.diagnostics.find((x) => x.code === '50');
    expect(e50).toBeDefined();
    expect(e50!.zh).toContain('flags');
  });
});
