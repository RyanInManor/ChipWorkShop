/**
 * 资料速查（reference）的纯逻辑测试：计算器公式、内容完整性、引脚表、搜索条目、跳转锚点。
 * 面板组件（ReferencePanel）是界面，照规矩不走这套，由无头实例截图验。
 */
import { describe, expect, it } from 'vitest';
import { baudCalc, delayLoopK, hex2, machineCycleUs, timerInit, BAUD_PRESETS, FOSC_PRESETS } from '../src/reference/calc';
import { DIP40_ROWS, MCU_PINS } from '../src/reference/pinout';
import { wiringSvg } from '../src/reference/wiring';
import { isAnchorValid, KEYWORDS, parseAnchor, REF_SECTIONS, refSearchItems, WIRE_TABLES } from '../src/reference/data';
import { consumeReferenceAnchor, openReference, referenceAnchorParsed } from '../src/reference/state';

// ── 计算器：定时器初值 ──

describe('计算器：定时器初值（公式与内核 mcs51 一致）', () => {
  it('方式 1、11.0592MHz、50ms：TH=0x4C TL=0x00（帮助中心实测值）', () => {
    const r = timerInit(11059200, 1, 50_000);
    expect(r.ok).toBe(true);
    expect(r.ticks).toBe(46080); // 50ms ÷ 1.0850694µs ≈ 46080
    expect(r.th).toBe(0x4c);
    expect(r.tl).toBe(0x00);
    expect(r.errorPct).toBeCloseTo(0, 6);
  });

  it('方式 1 想要的时间在两个机器周期之间时，取最近初值并报实际误差', () => {
    const r = timerInit(12000000, 1, 1234); // 12MHz：一个机器周期 1µs，1234µs = 1234 个整周期，正好
    expect(r.ticks).toBe(1234);
    expect(r.errorPct).toBeCloseTo(0, 6);
    const r2 = timerInit(12000000, 1, 1234.6); // 四舍五入到 1235
    expect(r2.ticks).toBe(1235);
    expect(r2.actualUs).toBeCloseTo(1235, 3);
  });

  it('方式 0 是 13 位：TH 放高 8 位、TL 只用低 5 位（内核按 (TH<<5)|(TL&0x1F) 读）', () => {
    const r = timerInit(12000000, 0, 1000); // 12MHz 1000µs = 1000 个周期 → 初值 8192−1000 = 7192
    expect(r.ticks).toBe(1000);
    expect(r.th).toBe((7192 >> 5) & 0xff); // 224
    expect(r.tl).toBe(7192 & 0x1f); // 24
    // 用内核的读法还原初值
    expect((r.th << 5) | (r.tl & 0x1f)).toBe(7192);
  });

  it('方式 2 是 8 位自动重装：TH、TL 同值', () => {
    const r = timerInit(11059200, 2, 100);
    expect(r.ok).toBe(true);
    expect(r.th).toBe(r.tl);
    expect(256 - r.th).toBe(r.ticks);
  });

  it('超过计数上限时拒绝并说明换方式 1', () => {
    const r = timerInit(11059200, 2, 1000);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('方式 1');
    const r2 = timerInit(11059200, 0, 9_000_000); // 9 秒远超 13 位
    expect(r2.ok).toBe(false);
  });

  it('机器周期 = 12 ÷ fosc', () => {
    expect(machineCycleUs(11059200)).toBeCloseTo(1.0850694, 6);
    expect(machineCycleUs(12000000)).toBeCloseTo(1, 6);
  });
});

// ── 计算器：波特率 ──

describe('计算器：波特率（uartBitCycles 的公式）', () => {
  it('11.0592MHz 9600：TH1=0xFD，零误差', () => {
    const r = baudCalc(11059200, 9600, 0);
    expect(r.ok).toBe(true);
    expect(r.th1).toBe(0xfd);
    expect(r.actualBaud).toBeCloseTo(9600, 6);
    expect(r.errorPct).toBeCloseTo(0, 6);
  });

  it('11.0592MHz 19200 要 SMOD=1 才准（0xFD）', () => {
    const r1 = baudCalc(11059200, 19200, 1);
    expect(r1.ok).toBe(true);
    expect(r1.th1).toBe(0xfd);
    expect(r1.actualBaud).toBeCloseTo(19200, 6);
  });

  it('12MHz 9600：+8.5% 误差（会乱码的那一档）', () => {
    const r = baudCalc(12000000, 9600, 0);
    expect(r.th1).toBe(0xfd);
    expect(r.actualBaud).toBeCloseTo(10416.667, 1);
    expect(r.errorPct).toBeCloseTo(8.5, 1);
  });

  it('12MHz 19200：重装值 2，误差 −18.6%', () => {
    const r = baudCalc(12000000, 19200, 0);
    expect(r.th1).toBe(0xfe);
    expect(r.actualBaud).toBeCloseTo(15625, 0);
    expect(r.errorPct).toBeCloseTo(-18.6, 1);
  });

  it('算不出的组合给中文提示而不是硬给一个数', () => {
    const r = baudCalc(11059200, 115200, 0); // 重装值 256−11059200/(384×115200)=256−0.25≈255.75 → 256 超界
    expect(r.ok).toBe(false);
    expect(r.message).toContain('重装值');
  });
});

// ── 计算器：软件延时 ──

describe('计算器：软件延时（examples/shared.ts 的实测关系）', () => {
  it('11.0592MHz → K=130（和例程 DELAY_K 一致）', () => {
    const r = delayLoopK(11059200, 500);
    expect(r.ok).toBe(true);
    expect(r.k).toBe(130);
  });

  it('12MHz → K=141；误差由四舍五入决定', () => {
    const r = delayLoopK(12000000, 1000);
    expect(r.k).toBe(141); // (1000 − 13) ÷ 7 = 141.0
    expect(r.actualMs).toBeCloseTo(1000, 0);
  });
});

describe('计算器：显示辅助', () => {
  it('hex2 两位十六进制大写', () => {
    expect(hex2(0x4c)).toBe('0x4C');
    expect(hex2(0)).toBe('0x00');
    expect(hex2(255)).toBe('0xFF');
  });

  it('预设档位齐全', () => {
    expect(BAUD_PRESETS).toContain(9600);
    expect(BAUD_PRESETS).toContain(19200);
    expect(FOSC_PRESETS.map((f) => f.hz)).toEqual(expect.arrayContaining([11059200, 12000000]));
  });
});

// ── 内容完整性 ──

describe('资料内容：结构与完整性', () => {
  it('八节齐全、id 唯一、每节末尾都有「依据」行', () => {
    expect(REF_SECTIONS.map((s) => s.id)).toEqual(['pins', 'regs', 'wiring', 'calc', 'faq-compile', 'faq-symptom', 'keywords', 'sncc']);
    const ids = new Set(REF_SECTIONS.map((s) => s.id));
    expect(ids.size).toBe(REF_SECTIONS.length);
    for (const s of REF_SECTIONS) {
      const srcNotes = s.blocks.filter((b) => b.type === 'note' && b.tone === 'src');
      expect(srcNotes.length, `${s.id} 要有一条依据行`).toBeGreaterThanOrEqual(1);
      const last = s.blocks[s.blocks.length - 1];
      expect(last.type === 'note' && last.tone === 'src', `${s.id} 的依据行要放最后`).toBe(true);
      expect(s.keywords.length, `${s.id} 要给搜索关键词`).toBeGreaterThan(0);
    }
  });

  it('寄存器一节覆盖任务点名的全部寄存器', () => {
    const regs = REF_SECTIONS.find((s) => s.id === 'regs')!;
    const heads = regs.blocks.filter((b) => b.type === 'h').map((b) => (b as { text: string }).text).join('\n');
    for (const name of ['TMOD', 'TCON', 'SCON', 'PCON', 'IE', 'IP', 'TH0 / TL0 / TH1 / TL1', 'SBUF', 'P0 / P1 / P2 / P3']) {
      expect(heads).toContain(name);
    }
  });

  it('编译报错 ≥15 条且原文非空；现象排查 ≥12 条', () => {
    const compile = REF_SECTIONS.find((s) => s.id === 'faq-compile')!;
    const heads = compile.blocks.filter((b) => b.type === 'h');
    expect(heads.length).toBeGreaterThanOrEqual(15);
    const raws = compile.blocks.filter((b) => b.type === 'code').map((b) => (b as { code: string }).code);
    expect(raws.length).toBe(heads.length); // 每条一个原文
    for (const raw of raws) {
      expect(raw.length).toBeGreaterThan(5);
      expect(raw).toMatch(/error|syntax|warning|ASlink/i);
    }
    const symptom = REF_SECTIONS.find((s) => s.id === 'faq-symptom')!;
    const steps = symptom.blocks.filter((b) => b.type === 'steps');
    expect(steps.length).toBeGreaterThanOrEqual(12);
    for (const st of steps) expect((st as { items: string[] }).items.length).toBeGreaterThanOrEqual(2);
  });

  it('关键字覆盖任务点名的清单', () => {
    const kws = KEYWORDS.map((k) => k.kw);
    for (const need of ['sbit', 'sfr', 'interrupt', 'code', 'xdata', 'idata', 'data', 'bit', 'volatile']) {
      expect(kws).toContain(need);
    }
    expect(new Set(kws).size).toBe(kws.length);
    for (const k of KEYWORDS) {
      expect(k.what.length).toBeGreaterThan(4);
      expect(k.example).toContain(k.kw);
    }
  });

  it('接线：八种接线表齐全，每种至少两行', () => {
    const kinds = Object.keys(WIRE_TABLES);
    expect(kinds.sort()).toEqual(['button', 'buzzer', 'keypad', 'lcd', 'led', 'seg1', 'seg4', 'uart']);
    for (const k of kinds) {
      expect(WIRE_TABLES[k as keyof typeof WIRE_TABLES].rows.length).toBeGreaterThanOrEqual(2);
      expect(WIRE_TABLES[k as keyof typeof WIRE_TABLES].head).toEqual(['从', '到', '说明']);
    }
  });

  it('接线图：八张 SVG 都生成、里面没有 undefined / NaN', () => {
    for (const k of Object.keys(WIRE_TABLES)) {
      const svg = wiringSvg(k as keyof typeof WIRE_TABLES);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).not.toMatch(/undefined|NaN/);
    }
  });
});

// ── 引脚数据 ──

describe('引脚数据：与元件定义一致的 38 脚 + DIP-40 对照 40 脚', () => {
  it('38 个脚：左 19 右 19、名字唯一、行号在 0~19', () => {
    expect(MCU_PINS).toHaveLength(38);
    expect(MCU_PINS.filter((p) => p.side === 'L')).toHaveLength(19);
    expect(MCU_PINS.filter((p) => p.side === 'R')).toHaveLength(19);
    const names = MCU_PINS.map((p) => p.name);
    expect(new Set(names).size).toBe(38);
    for (const p of MCU_PINS) {
      expect(p.row).toBeGreaterThanOrEqual(0);
      expect(p.row).toBeLessThanOrEqual(19);
      expect(p.desc.length).toBeGreaterThan(3);
      expect(p.note.length).toBeGreaterThan(3);
    }
    // 和元件定义的关键事实一致
    const names2 = new Set(names);
    for (const must of ['P10', 'P17', 'P30', 'P37', 'RST', 'XTAL1', 'XTAL2', 'P00', 'P07', 'P20', 'P27', 'EA', 'VCC', 'GND']) {
      expect(names2.has(must), `元件里必须有 ${must}`).toBe(true);
    }
  });

  it('真机脚号：非空的互不重复、都在 1~40；DIP-40 表 40 行按顺序', () => {
    const dips = MCU_PINS.map((p) => p.dip).filter((d): d is number => d != null);
    expect(new Set(dips).size).toBe(dips.length);
    for (const d of dips) {
      expect(d).toBeGreaterThanOrEqual(1);
      expect(d).toBeLessThanOrEqual(40);
    }
    // 关键脚号（标准 8051 封装；这些数值进内容前逐个核过教材通用排布）
    expect(MCU_PINS.find((p) => p.name === 'RST')?.dip).toBe(9);
    expect(MCU_PINS.find((p) => p.name === 'P30')?.dip).toBe(10);
    expect(MCU_PINS.find((p) => p.name === 'XTAL2')?.dip).toBe(18);
    expect(MCU_PINS.find((p) => p.name === 'XTAL1')?.dip).toBe(19);
    expect(MCU_PINS.find((p) => p.name === 'P00')?.dip).toBe(39);
    expect(MCU_PINS.find((p) => p.name === 'EA')?.dip).toBe(31);
    expect(MCU_PINS.find((p) => p.name === 'VCC')?.dip).toBe(40);
    expect(MCU_PINS.find((p) => p.name === 'GND')?.dip).toBe(20);
    expect(DIP40_ROWS).toHaveLength(40);
    DIP40_ROWS.forEach((row, i) => expect(row[0]).toBe(String(i + 1)));
  });
});

// ── 锚点与搜索条目 ──

describe('锚点与搜索条目', () => {
  it('parseAnchor / isAnchorValid：节、块、表格行锚点都认得，坏的给 false', () => {
    expect(parseAnchor('pins')).toEqual({ sectionId: 'pins', blockIndex: null, rowIndex: null });
    expect(parseAnchor('regs#4')).toEqual({ sectionId: 'regs', blockIndex: 4, rowIndex: null });
    expect(parseAnchor('keywords#1:5')).toEqual({ sectionId: 'keywords', blockIndex: 1, rowIndex: 5 });
    expect(isAnchorValid('pins')).toBe(true);
    expect(isAnchorValid('sncc')).toBe(true);
    expect(isAnchorValid('pins#0')).toBe(true);
    expect(isAnchorValid('no-such')).toBe(false);
    expect(isAnchorValid('pins#999')).toBe(false);
    expect(isAnchorValid('keywords#1:5')).toBe(true);
    expect(isAnchorValid('keywords#1:99')).toBe(false);
  });

  it('每一节、每个小节、每个关键字都是一条搜索条目，锚点唯一、标题副标题非空', () => {
    const items = refSearchItems();
    expect(new Set(items.map((i) => i.anchor)).size).toBe(items.length);
    expect(items.length).toBeGreaterThanOrEqual(REF_SECTIONS.length);
    for (const s of REF_SECTIONS) {
      expect(items.some((i) => i.anchor === s.id), `节 ${s.id} 要有条目`).toBe(true);
    }
    let hCount = 0;
    for (const s of REF_SECTIONS) for (const b of s.blocks) if (b.type === 'h') hCount += 1;
    const hAnchors = items.filter((i) => i.anchor.includes('#')).length;
    expect(hAnchors).toBeGreaterThanOrEqual(hCount);
    for (const kw of KEYWORDS) {
      expect(items.some((i) => i.title === kw.kw), `关键字 ${kw.kw} 要有条目`).toBe(true);
    }
    for (const i of items) {
      expect(i.title.length).toBeGreaterThan(0);
      expect(i.subtitle.length).toBeGreaterThan(0);
    }
  });

  it('openReference：合法锚点记下来，坏的忽略；消费一次就清掉', async () => {
    let notified = 0;
    openReference('regs#4');
    // 订阅在 openReference 之后才挂也能读到当前值
    const { subscribeReferenceAnchor } = await import('../src/reference/state');
    const off = subscribeReferenceAnchor(() => {
      notified += 1;
    });
    openReference('faq-compile#6');
    expect(notified).toBe(1);
    expect(referenceAnchorParsed()).toEqual({ sectionId: 'faq-compile', blockIndex: 6, rowIndex: null });
    expect(consumeReferenceAnchor()).toBe('faq-compile#6');
    expect(consumeReferenceAnchor()).toBeNull();
    openReference('garbage-nope');
    expect(referenceAnchorParsed()).toBeNull();
    off();
  });

  it('全局搜索来源：每条目有唯一 key、run 是函数；选中会调 openReference', async () => {
    const source = (await import('../src/home/searchSources/reference')).default;
    const entries = source();
    expect(entries.length).toBe(refSearchItems().length);
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key.startsWith('reference:')).toBe(true);
      expect(e.group).toBe('资料');
      expect(typeof e.run).toBe('function');
    }
    // 点一条不会抛（openReference 只记锚点 + 惰性打开面板）
    expect(() => entries[0].run()).not.toThrow();
    consumeReferenceAnchor(); // 收掉上面 run() 留下的锚点，别串到别的用例
  });
});
