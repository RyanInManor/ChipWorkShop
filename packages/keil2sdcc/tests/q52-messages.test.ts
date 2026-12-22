/**
 * Q52 单测：R5 复核查出的漏网问题（翻译侧）。
 * N1：学生自己的函数叫 nop，被 `_*nop_?` 规则误伤成「缺 intrins.h」——只有真内建 _nop_ 算。
 * N3：_crol_ / _cror_ / _testbit_ 忘了 intrins.h 还在教「加原型」（照做编不过）；warning 84
 *     把 _nop_ 当变量教人赋初值（照做更糟）。
 * N4：bit *p 也报 error 50，文案只说了「数组」。
 * N5：warning 127 的措辞（j01）；大小写建议从字符串字面量里找候选（i03）；同一句「区分大小写」说两遍（c08）。
 * 原文全部照 R5 真编译采集的输出抄（work/Q/r5-q48-verify/out/probe*.txt）。
 */
import { describe, it, expect } from 'vitest';
import { translateSdccMessage, parseSdccOutput } from '../src/index';

describe('Q52 · N1 只有真内建 _nop_ 才算缺 intrins.h（R5 j14/j19）', () => {
  it("学生自己的函数 'nop' 没声明 → 还是原来的「没声明/拼错」话术，不提 intrins.h", () => {
    const t = translateSdccMessage("warning 112: function 'nop' implicit declaration");
    expect(t!.zh).toContain('nop');
    expect(t!.zh).toContain('没声明');
    expect(t!.zh + (t!.hint ?? '')).not.toContain('intrins');
    expect(t!.hint).toContain('拼错');
  });

  it("变体 'nop_' / '_nop'（R5 的 j17 脸型）也不算缺 intrins.h", () => {
    for (const fn of ['nop_', '_nop']) {
      const t = translateSdccMessage(`warning 112: function '${fn}' implicit declaration`);
      expect(t!.zh + (t!.hint ?? ''), fn).not.toContain('intrins');
    }
  });

  it("链接器符号 '_nop'（学生自己的 nop，R5 j19 实测）→ 走「链接时找不到」的原话术", () => {
    const t = translateSdccMessage("?ASlink-Warning-Undefined Global '_nop' referenced by module 'main'");
    expect(t!.zh).toContain('nop');
    expect(t!.zh).toContain('没找到定义');
    expect(t!.zh + (t!.hint ?? '')).not.toContain('intrins');
  });

  it("真内建：112 的 '_nop_' 和链接器的 '__nop_' 仍然指向 intrins.h（Q48 的行为不回退）", () => {
    const t1 = translateSdccMessage("warning 112: function '_nop_' implicit declaration");
    expect(t1!.zh).toContain('intrins.h');
    const t2 = translateSdccMessage("?ASlink-Warning-Undefined Global '__nop_' referenced by module 'main'");
    expect(t2!.zh).toContain('intrins.h');
    expect(t2!.zh).toContain('_nop_');
  });
});

describe('Q52 · N3 内建函数家族忘了 intrins.h 要给出路（R5 j05/j06/j20）', () => {
  it.each(['_crol_', '_cror_', '_testbit_', '_irol_', '_lrol_'])(
    'warning 112: %s → 直说补 #include <intrins.h>，不再教「加原型/查拼写」',
    (fn) => {
      const t = translateSdccMessage(`warning 112: function '${fn}' implicit declaration`);
      expect(t!.zh).toContain('intrins.h');
      expect(t!.zh).toContain(fn);
      expect(t!.zh + (t!.hint ?? '')).not.toContain('原型');
      expect(t!.hint).not.toContain('拼错');
      expect(t!.hint).toContain('#include <intrins.h>');
    },
  );

  it('链接器符号 __crol_（学生照旧话术自己写了原型时的下场）→ 同样指向 intrins.h', () => {
    const t = translateSdccMessage("?ASlink-Warning-Undefined Global '__crol_' referenced by module 'main'");
    expect(t!.zh).toContain('intrins.h');
    expect(t!.zh).toContain('_crol_');
  });
});

describe('Q52 · N3 warning 84 把 _nop_ 当变量教人赋初值（R5 c29 第 3 条）', () => {
  it("84 的变量是 _nop_ → 指回 intrins.h，不再教 unsigned char _nop_ = 0;", () => {
    const t = translateSdccMessage("warning 84: 'auto' variable '_nop_' may be used before initialization");
    expect(t!.zh).toContain('intrins.h');
    expect(t!.zh + (t!.hint ?? '')).not.toContain('unsigned char _nop_');
    expect(t!.zh + (t!.hint ?? '')).not.toContain('赋初值');
  });

  it('普通变量的 84 不受影响（回归）', () => {
    const t = translateSdccMessage("warning 84: 'auto' variable 'n' may be used before initialization");
    expect(t!.zh).toContain('n');
    expect(t!.hint).toContain('unsigned char n = 0;');
  });
});

describe('Q52 · N4 error 50：bit 不能做数组，也不能做指针（R5 s02）', () => {
  it("bit *p（R5 s02 实测原文）→ 文案里两种都不行", () => {
    const t = translateSdccMessage("error 50: Array or Pointer to bit|sbit|sfr not allowed.'p'");
    expect(t!.zh).toContain('p');
    expect(t!.zh).toContain('不能做成数组');
    expect(t!.zh).toContain('不能做成指针');
    expect(t!.zh).not.toMatch(/Array or Pointer/);
  });

  it('bit 数组（R9 c33）的旧断言不回退：还是中文、带名字、给 bdata 改法', () => {
    const t = translateSdccMessage("error 50: Array or Pointer to bit|sbit|sfr not allowed.'flags'");
    expect(t!.zh).toContain('flags');
    expect(t!.hint).toContain('bdata');
  });
});

describe('Q52 · N5 warning 127 措辞不写死「函数要的是指针」（R5 j01）', () => {
  it("p = x; 这种「数字赋给指针」也能对上，且不再一口咬定「多半是连带出来的」", () => {
    const t = translateSdccMessage('warning 127: non-pointer type cast to generic pointer');
    expect(t!.zh).not.toContain('函数要的是指针');
    expect(t!.zh).toContain('指针');
    expect(t!.zh).not.toMatch(/多半是同一行前面的错连带出来的/);
    expect(t!.zh).not.toMatch(/SDCC 警告/);
  });
});

describe('Q52 · N5 大小写建议不认字符串字面量里的名字（R5 i03）', () => {
  it('printf("Temp") 里的 Temp 不算候选：temp 没定义时不再说「是不是 Temp？」', () => {
    const src = '#include <reg52.h>\n#include <stdio.h>\nvoid main(void)\n{\n    printf("Temp");\n    temp = 1;\n    while (1);\n}\n';
    const out = "main.c:6: error 20: Undefined identifier 'temp'\n";
    const diags = parseSdccOutput(out, 'main.c', src);
    expect(diags[0].zh).toContain('temp');
    expect(diags[0].hint ?? '').not.toContain('是不是 Temp');
  });

  it('真的只差大小写的变量还是能认出来（回归：unsigned char Temp 在源码里）', () => {
    const src = '#include <reg52.h>\nvoid main(void)\n{\n    unsigned char Temp = 0;\n    temp = 1;\n    while (1);\n}\n';
    const out = "main.c:5: error 20: Undefined identifier 'temp'\n";
    const diags = parseSdccOutput(out, 'main.c', src);
    expect(diags[0].hint).toContain('是不是 Temp');
  });
});

describe('Q52 · N5 「C 语言区分大小写」只说一遍（R5 c08）', () => {
  it('命中大小写建议时，整条 hint 里这句话只出现一次', () => {
    const src = '#include <reg52.h>\nvoid main(void) { p1 = 0xFF; }\n';
    const out = "main.c:2: error 20: Undefined identifier 'p1'\n";
    const diags = parseSdccOutput(out, 'main.c', src);
    const hint = diags[0].hint ?? '';
    expect(hint).toContain('是不是 P1');
    expect((hint.match(/区分大小写/g) ?? []).length).toBe(1);
  });
});
