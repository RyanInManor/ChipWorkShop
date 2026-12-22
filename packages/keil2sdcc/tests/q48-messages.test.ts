/**
 * Q48 单测：报错翻译补漏（R9 体检 1/2/3/4/5/6/7/9 号问题的翻译侧）。
 * 原文全部照 R9 真编译采集的输出抄（work/Q/r9-errors/out/detail-a.txt）。
 */
import { describe, it, expect } from 'vitest';
import { translateSdccMessage, parseSdccOutput } from '../src/index';

/** 学生可见文字里不许出现的“元话语”（跟学生解释我们没翻译 / 请反馈给我们） */
const META_WORDS = ['反馈给我们', '补翻译'];

describe('Q48 · 忘了 #include <intrins.h> 就用 _nop_()（R9 第 1 条）', () => {
  it('链接器原文（R9 c29 实测 __nop_）→ 直接说补 intrins.h，不说查拼写', () => {
    const t = translateSdccMessage("?ASlink-Warning-Undefined Global '__nop_' referenced by module 'main'");
    expect(t).not.toBeNull();
    expect(t!.zh).toContain('intrins.h');
    expect(t!.zh).toContain('_nop_');
    expect(t!.hint).toContain('#include <intrins.h>');
    for (const w of META_WORDS) expect(t!.zh + (t!.hint ?? '')).not.toContain(w);
  });

  it('warning 112 原文（R9 c29 实测 _nop_）→ 同样指向 intrins.h', () => {
    const t = translateSdccMessage("warning 112: function '_nop_' implicit declaration");
    expect(t).not.toBeNull();
    expect(t!.zh).toContain('intrins.h');
    expect(t!.zh).not.toContain('原型');
    expect(t!.hint).not.toContain('拼错');
  });

  it('别的函数没定义不受影响（回归：还是原来的查拼写话术）', () => {
    const t = translateSdccMessage("?ASlink-Warning-Undefined Global '_delayms' referenced by module 'main'");
    expect(t!.zh).toContain('delayms');
    expect(t!.zh).toContain('定义');
    expect(t!.zh).not.toContain('intrins.h');
    const t2 = translateSdccMessage("warning 112: function 'dely' implicit declaration");
    expect(t2!.zh).toContain('没声明');
    expect(t2!.hint).toContain('拼错');
  });
});

describe('Q48 · error 50（bit 数组）与兜底元话语（R9 第 2 条）', () => {
  it('error 50 原文（R9 c33 实测）→ 中文说明 bit 不能做数组，给能编过的改法', () => {
    const t = translateSdccMessage("error 50: Array or Pointer to bit|sbit|sfr not allowed.'flags'");
    expect(t).not.toBeNull();
    expect(t!.zh).toContain('flags');
    expect(t!.zh).toContain('bit');
    expect(t!.zh).not.toMatch(/Array or Pointer/);
    expect(t!.hint).toContain('bdata');
    for (const w of META_WORDS) expect(t!.zh + (t!.hint ?? '')).not.toContain(w);
  });

  it('兜底的 error 规则不再说「反馈给我们补翻译」（原文在「编译器原文」小字里本来就有）', () => {
    const t = translateSdccMessage('error 999: Something unheard of here');
    expect(t).not.toBeNull();
    expect(t!.zh).toContain('999');
    for (const w of META_WORDS) expect(t!.zh).not.toContain(w);
  });
});

describe('Q48 · Keil 漏网提示不再叫学生反馈文件（R9 第 3 条）', () => {
  it('error 1 declaration ignored at sbit 的 hint 换成说人话', () => {
    const t = translateSdccMessage("error 1: Syntax error, declaration ignored at 'sbit'");
    expect(t).not.toBeNull();
    for (const w of META_WORDS) expect((t!.hint ?? '') + t!.zh).not.toContain(w);
    expect(t!.zh).toContain('sbit');
  });

  it('整条 Keil 漏网（没有规则命中）也一样', () => {
    const t = translateSdccMessage('declaration ignored at interrupt');
    if (t) for (const w of META_WORDS) expect((t!.hint ?? '') + t!.zh).not.toContain(w);
  });
});

describe('Q48 · sbit TMOD^0 的改法不再教坏人（R9 第 4 条，翻译侧回归）', () => {
  it('TMOD/TH0 这类名字走「不能按位用」的 error，转换器不再给「先 sfr 声明」的 hint', () => {
    // 见 q48-converter.test.ts；这里只回归：认不出的名字（P9）还是原来的报错
    const r = parseSdccOutput(
      ['main.c:8: warning 278: return type of function omitted, assuming int', 'main.c:8: error 1: Syntax error, declaration ignored at \'sbit\''].join('\n'),
      'main.c',
    );
    expect(r).toHaveLength(2);
  });
});

describe('Q48 · error 0 / error 177（R9 第 5 条）', () => {
  it('重复定义不是 putchar 时，不再冒出 putchar 的建议', () => {
    const t = translateSdccMessage("error 0: Duplicate symbol 'F0', symbol IGNORED");
    expect(t!.zh).toContain('F0');
    expect(t!.zh).not.toContain('putchar');
  });

  it('重复定义是 putchar 时，保留 stdio 的说明（回归）', () => {
    const t = translateSdccMessage("error 0: Duplicate symbol 'putchar', symbol IGNORED");
    expect(t!.zh).toContain('putchar');
    expect(t!.zh).toContain('SNCC_NO_STDIO_UART');
  });

  it('error 177 在头文件里时（parseSdccOutput 知道文件名），中文指到头文件，不让学生去自己代码里找行号', () => {
    const out = 'main.c:18: error 0: Duplicate symbol \'F0\', symbol IGNORED\ninclude/reg52.h:70: error 177: previously defined here\n';
    const diags = parseSdccOutput(out, 'main.c');
    const d177 = diags.find((d) => d.code === '177');
    expect(d177).toBeDefined();
    expect(d177!.file).toBe('reg52.h');
    expect(d177!.zh).toContain('reg52.h');
    expect(d177!.zh).toContain('换个');
  });

  it('error 177 在自己文件里时（同文件重复定义），保留原来的「第一次定义在这里」', () => {
    const out = 'main.c:5: error 0: Duplicate symbol \'count\', symbol IGNORED\nmain.c:3: error 177: previously defined here\n';
    const diags = parseSdccOutput(out, 'main.c');
    const d177 = diags.find((d) => d.code === '177');
    expect(d177!.zh).toContain('第一次定义');
  });
});

describe('Q48 · reg51.h 里用 T2 寄存器（R9 第 6 条）', () => {
  const SRC51 = '#include <reg51.h>\nvoid main(void) { T2CON = 0x04; }\n';

  it('include 了 reg51.h 时，T2CON 没定义 → 直说换成 reg52.h', () => {
    const out = "main.c:2: error 20: Undefined identifier 'T2CON'\n";
    const diags = parseSdccOutput(out, 'main.c', SRC51);
    expect(diags[0].zh).toContain('reg51.h');
    expect(diags[0].zh).toContain('T2CON');
    expect(diags[0].zh).toContain('reg52.h');
    expect(diags[0].hint).toContain('#include <reg52.h>');
  });

  it('RCAP2L / TH2 / TL2 / T2MOD 同一组', () => {
    for (const name of ['RCAP2L', 'TH2', 'TL2', 'T2MOD', 'RCAP2H']) {
      const out = `main.c:2: error 20: Undefined identifier '${name}'\n`;
      const diags = parseSdccOutput(out, 'main.c', SRC51);
      expect(diags[0].zh).toContain('reg52.h');
    }
  });

  it('注释里提到 reg52.h 不算 include 了 reg52.h（R9 c25 的课件注释就是这么写的）', () => {
    const srcWithComment =
      '/*\n【老师期望】把头文件改成 #include <reg52.h>。\n*/\n#include <reg51.h>\nvoid main(void) { T2CON = 0x04; }\n';
    const out = "main.c:10: error 20: Undefined identifier 'T2CON'\n";
    const diags = parseSdccOutput(out, 'main.c', srcWithComment);
    expect(diags[0].zh).toContain('reg51.h');
    expect(diags[0].zh).toContain('reg52.h');
  });

  it('include 的是 reg52.h 时（不该发生），保留原翻译（回归）', () => {
    const out = "main.c:2: error 20: Undefined identifier 'T2CON'\n";
    const diags = parseSdccOutput(out, 'main.c', '#include <reg52.h>\nvoid main(void) { T2CON = 0x04; }\n');
    expect(diags[0].zh).not.toContain('换成');
  });

  it('没给 source 参数时保留原翻译（旧调用方不受影响）', () => {
    const out = "main.c:2: error 20: Undefined identifier 'T2CON'\n";
    const diags = parseSdccOutput(out, 'main.c');
    expect(diags[0].zh).toContain('没有定义');
  });
});

describe('Q48 · 大小写 hint（R9 第 7 条）', () => {
  it('源码/头文件里有只差大小写的名字 → 直说「是不是 P1？」并提区分大小写', () => {
    const out = "main.c:10: error 20: Undefined identifier 'p1'\n";
    const diags = parseSdccOutput(out, 'main.c', '#include <reg52.h>\nvoid main(void) { p1 = 0xFF; }\n');
    expect(diags[0].hint).toContain('是不是 P1');
    expect(diags[0].hint).toContain('大小写');
  });

  it('找不到只差大小写的名字 → 也补一句区分大小写', () => {
    const out = "main.c:10: error 20: Undefined identifier 'zzzz'\n";
    const diags = parseSdccOutput(out, 'main.c', '#include <reg52.h>\nvoid main(void) { zzzz = 0; }\n');
    expect(diags[0].hint).toContain('大小写');
  });

  it('别的报错不受影响（error 33 照旧）', () => {
    const diags = parseSdccOutput('main.c:2: error 33: Attempt to assign value to a constant variable (=)\n', 'main.c', 'x');
    expect(diags[0].zh).toContain('常量');
  });
});

describe('Q48 · warning 127 中文（R9 第 9 条）', () => {
  it('R9 c16 实测原文 → 中文，不再整句英文兜底', () => {
    const t = translateSdccMessage('warning 127: non-pointer type cast to generic pointer');
    expect(t).not.toBeNull();
    expect(t!.zh).not.toMatch(/SDCC 警告/);
    expect(t!.zh).not.toContain('non-pointer');
    expect(t!.zh.length).toBeGreaterThan(0);
  });
});
