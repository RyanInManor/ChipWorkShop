/**
 * Q54：排阻（respack，8 路）+ 晶振（crystal，只画不算）——走元件插座（parts/extra/respack.ts / crystal.ts）。
 *
 * 排阻：每一路对公共端都是一个阻值 = 属性 resistance 的电阻。期望值全部用脚本算过
 * （work/Q/q54-respack/calc.mjs，不心算）：
 *   测试台 VCC →10kΩ→ 通道 → com →GND：R=10k → 中点 2.5V / 0.25mA；R=1k → 0.454545V / 0.454545mA；
 *   R=100k → 4.545455V / 0.045455mA。
 * 晶振：两脚开路。开路台 VCC→10kΩ→a，b→10kΩ→GND：开路时 a=5V（短路才会变成 2.5V）、b=0V。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc } from '../src/index';
import { CLK, part, vOf, wire } from './helpers';

/** 期望值（calc.mjs 算的，写死在这里当基准） */
const MID_10K = 2.5;
const MID_1K = 0.4545454545;
const MID_100K = 4.5454545455;
const I_10K = 0.25;
const I_1K = 0.4545454545;
const I_100K = 0.0454545455;

/** 测试台：VCC → 10kΩ 串联电阻 → 排阻全部 8 路；com → GND。8 路同时量，互不影响 */
function packBench(resistance: number): CircuitSim {
  const parts = [part('vcc', 'v1'), part('gnd', 'g1'), part('respack', 'rn1', { resistance })];
  const wires = [wire('rn1.com', 'g1.gnd')];
  for (let i = 1; i <= 8; i++) {
    parts.push(part('resistor', `r${i}`, { resistance: 10000 }));
    wires.push(wire('v1.vcc', `r${i}.a`), wire(`r${i}.b`, `rn1.${i}`));
  }
  const sim = new CircuitSim();
  const doc: CircuitDoc = { version: 1, parts, wires };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

function viewOf(sim: CircuitSim, id: string): { resistance?: number; comCurrentMa?: number; channelMa?: number[] } {
  return (sim.getStates()[id]?.view ?? {}) as { resistance?: number; comCurrentMa?: number; channelMa?: number[] };
}

describe('元件库里的排阻 / 晶振（Q54，走插座）', () => {
  it('类型 id 是 respack / crystal，中文名，归「基础元件」栏，编号前缀 RN / X', () => {
    const rp = PART_DEFS['respack'];
    const xt = PART_DEFS['crystal'];
    expect(rp, '元件库里没有排阻（插座还是空的？）').toBeDefined();
    expect(xt, '元件库里没有晶振（插座还是空的？）').toBeDefined();
    expect(rp.name).toBe('排阻（8 位）');
    expect(xt.name).toBe('晶振');
    expect(rp.category).toBe('basic');
    expect(xt.category).toBe('basic');
    expect(rp.refPrefix).toBe('RN');
    expect(xt.refPrefix).toBe('X');
    expect(listParts().map((d) => d.type)).toContain('respack');
    expect(listParts().map((d) => d.type)).toContain('crystal');
  });

  it('排阻 9 个脚：公共端 com + 8 路（1~8），全是 passive', () => {
    const pins = PART_DEFS['respack'].pins;
    expect(pins.map((p) => p.name)).toEqual(['com', '1', '2', '3', '4', '5', '6', '7', '8']);
    expect(pins.every((p) => p.kind === 'passive')).toBe(true);
    expect(pins.find((p) => p.name === 'com')).toMatchObject({ x: 0, y: 90 });
    expect(pins.find((p) => p.name === '8')).toMatchObject({ x: 100, y: 160 });
  });

  it('晶振 2 个脚 a/b，passive；频率属性默认 11.0592MHz，备选 6/12/24', () => {
    const pins = PART_DEFS['crystal'].pins;
    expect(pins.map((p) => p.name)).toEqual(['a', 'b']);
    expect(pins.every((p) => p.kind === 'passive')).toBe(true);
    expect(PART_DEFS['crystal'].defaultProps).toMatchObject({ frequency: 11059200 });
    const pd = PART_DEFS['crystal'].propDefs[0];
    expect(pd.key).toBe('frequency');
    expect(pd.options?.map((o) => Number(o.value))).toEqual([6000000, 11059200, 12000000, 24000000]);
  });

  it('排阻默认阻值 10kΩ，可改（1 ~ 10MΩ）；晶振帮助里写清「仿真不用接」', () => {
    expect(PART_DEFS['respack'].defaultProps).toMatchObject({ resistance: 10000 });
    const pd = PART_DEFS['respack'].propDefs[0];
    expect(pd).toMatchObject({ key: 'resistance', min: 1, max: 1e7, unit: 'Ω' });
    expect(PART_DEFS['crystal'].description).toContain('仿真里不用接');
  });

  it('画法：排阻标阻值和 COM、晶振标频率，两者能区分开', () => {
    const rpSvg = PART_DEFS['respack'].svg({ id: 't1', type: 'respack', x: 0, y: 0, props: { resistance: 10000 } } as never);
    const xtSvg = PART_DEFS['crystal'].svg({ id: 't1', type: 'crystal', x: 0, y: 0, props: { frequency: 11059200 } } as never);
    expect(rpSvg).toContain('10kΩ×8');
    expect(rpSvg).toContain('COM');
    expect(xtSvg).toContain('11.0592MHz');
    expect(rpSvg).not.toBe(xtSvg);
    // 画法跟着参数走
    const rp2 = PART_DEFS['respack'].svg({ id: 't1', type: 'respack', x: 0, y: 0, props: { resistance: 4700 } } as never);
    expect(rp2).toContain('4.7kΩ×8');
    const xt2 = PART_DEFS['crystal'].svg({ id: 't1', type: 'crystal', x: 0, y: 0, props: { frequency: 12000000 } } as never);
    expect(xt2).toContain('12MHz');
  });
});

describe('排阻的电气（Q54）：每一路对 com 都是一个等于设定值的电阻', () => {
  it('8 路同时量：R=10k → 中点 2.5V；1% 以内', () => {
    const sim = packBench(10000);
    for (let i = 1; i <= 8; i++) {
      expect(vOf(sim, `rn1.${i}`), `通道 ${i} 中点电压`).toBeCloseTo(MID_10K, 3); // 1% = 0.025V，这里钉到 1mV
    }
    expect(vOf(sim, 'rn1.com')).toBeCloseTo(0, 4);
    // 通道电流（pinCurrent，mA）：0.25mA
    const view = viewOf(sim, 'rn1');
    for (const ma of view.channelMa ?? []) expect(ma, '通道电流').toBeCloseTo(I_10K, 3);
    // 公共端总电流 = 8 × 0.25
    expect(view.comCurrentMa).toBeCloseTo(8 * I_10K, 3);
  });

  it('改阻值生效：R=1k → 中点 0.454545V；R=100k → 4.545455V（1% 以内）', () => {
    const sim1k = packBench(1000);
    for (let i = 1; i <= 8; i++) {
      expect(vOf(sim1k, `rn1.${i}`)).toBeCloseTo(MID_1K, 3);
    }
    expect(viewOf(sim1k, 'rn1').resistance).toBe(1000);
    const sim100k = packBench(100000);
    for (let i = 1; i <= 8; i++) {
      expect(vOf(sim100k, `rn1.${i}`)).toBeCloseTo(MID_100K, 3);
    }
    const view = viewOf(sim100k, 'rn1');
    expect(view.channelMa?.[0]).toBeCloseTo(I_100K, 4);
    // 电压反推的阻值和设定一致（1% 以内）：分压公式 v = 5·R/(10000+R) → R = 10000·v/(5−v)
    const v = vOf(sim100k, 'rn1.4');
    const rBack = (v * 10000) / (5 - v);
    expect(rBack / 100000).toBeCloseTo(1, 2);
  });

  it('没接的脚不出问题：只接 3 路，没接的路停在公共端电位（0V、没有电流），已接的路照常', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('respack', 'rn1', { resistance: 10000 }),
        part('resistor', 'r1', { resistance: 10000 }),
        part('resistor', 'r2', { resistance: 10000 }),
        part('resistor', 'r3', { resistance: 10000 }),
      ],
      wires: [
        wire('rn1.com', 'g1.gnd'),
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'rn1.1'),
        wire('v1.vcc', 'r2.a'),
        wire('r2.b', 'rn1.2'),
        wire('v1.vcc', 'r3.a'),
        wire('r3.b', 'rn1.3'),
      ],
    };
    sim.load(doc);
    sim.start(CLK);
    expect(vOf(sim, 'rn1.1')).toBeCloseTo(MID_10K, 3);
    expect(vOf(sim, 'rn1.2')).toBeCloseTo(MID_10K, 3);
    expect(vOf(sim, 'rn1.3')).toBeCloseTo(MID_10K, 3);
    // 没接的 7 脚：模型里它通过自己的电阻连着 com，com=0V 时它也停在 0V，没有电流、没有 NaN
    expect(vOf(sim, 'rn1.7'), '没接的 7 脚停在 com 电位').toBeCloseTo(0, 4);
    expect(Number.isNaN(vOf(sim, 'rn1.7'))).toBe(false);
    expect(vOf(sim, 'rn1.com')).toBeCloseTo(0, 4);
    // 已接 3 路：通道电流 0.25mA；com 总电流 = 3 × 0.25（没接的路没有电流）
    const view = viewOf(sim, 'rn1');
    expect(view.channelMa?.[0]).toBeCloseTo(I_10K, 3);
    expect(view.channelMa?.[6], '没接的 7 脚电流为 0').toBeCloseTo(0, 5);
    expect(view.comCurrentMa).toBeCloseTo(3 * I_10K, 3);
    expect(sim.getIssues().filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('排阻当 P0 上拉（例程的接法）：VCC → 通道 → 节点 → LED(直接接地)，节点 2.0075V、灯亮', () => {
    // 期望（calc.mjs）：I = (5−2)/(10000+25) = 0.299252mA，节点 = 5 − I×10000 = 2.007481V
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('respack', 'rn1', { resistance: 10000 }),
        part('led', 'd1', { color: 'red' }),
      ],
      wires: [
        wire('v1.vcc', 'rn1.1'),
        wire('rn1.com', 'd1.a'),
        wire('d1.k', 'g1.gnd'),
      ],
    };
    sim.load(doc);
    sim.start(CLK);
    expect(vOf(sim, 'rn1.com')).toBeCloseTo(2.007481, 3);
    expect(vOf(sim, 'd1.a')).toBeCloseTo(2.007481, 3);
    const led = sim.getStates()['d1'].view as { on?: boolean; current?: number };
    expect(led.on, '有 10k 上拉就该亮（0.3mA > 0.05mA 门限）').toBe(true);
    // view 里的电流四舍五入到两位小数（LED 的现成行为）：0.299252 → 0.3
    expect(led.current).toBeCloseTo(0.3, 2);
  });
});

describe('晶振的电气（Q54）：两脚之间是开路，接不接都不影响仿真', () => {
  /** 开路台：VCC →10kΩ→ a；b →10kΩ→ GND。开路 → a=5V、b=0V；若两脚短路 → a=b=2.5V */
  function openBench(freq: number): CircuitSim {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('crystal', 'x1', { frequency: freq }),
        part('resistor', 'r1', { resistance: 10000 }),
        part('resistor', 'r2', { resistance: 10000 }),
      ],
      wires: [wire('v1.vcc', 'r1.a'), wire('r1.b', 'x1.a'), wire('x1.b', 'r2.a'), wire('r2.b', 'g1.gnd')],
    };
    sim.load(doc);
    sim.start(CLK);
    return sim;
  }

  it('开路：a 点 = 5V（短路才会掉到 2.5V），b 点 = 0V，两只 10k 里都没有电流', () => {
    const sim = openBench(11059200);
    expect(vOf(sim, 'x1.a')).toBeCloseTo(5.0, 4);
    expect(vOf(sim, 'x1.b')).toBeCloseTo(0.0, 4);
    const view = sim.getStates()['x1'].view as { frequency?: number };
    expect(view.frequency).toBe(11059200);
  });

  it('频率随便改（6M / 24M / 没填）：电气上完全一样，还是开路', () => {
    for (const f of [6000000, 24000000]) {
      const sim = openBench(f);
      expect(vOf(sim, 'x1.a'), `频率 ${f}`).toBeCloseTo(5.0, 4);
      expect(vOf(sim, 'x1.b')).toBeCloseTo(0.0, 4);
    }
    const sim = openBench(undefined as unknown as number);
    expect(vOf(sim, 'x1.a')).toBeCloseTo(5.0, 4);
  });

  it('接在单片机 XTAL 脚上（最小系统的接法）：装得下、解得动，不接也一样', () => {
    const mkDoc = (withCrystal: boolean): CircuitDoc => {
      const parts = [part('stc89c52rc', 'u1', { showPower: true }), part('vcc', 'v1'), part('gnd', 'g1')];
      const wires = [wire('u1.VCC', 'v1.vcc'), wire('u1.GND', 'g1.gnd')];
      if (withCrystal) {
        parts.push(part('crystal', 'x1'));
        wires.push(wire('x1.a', 'u1.XTAL1'), wire('x1.b', 'u1.XTAL2'));
      }
      return { version: 1, parts, wires };
    };
    const withC = new CircuitSim();
    withC.load(mkDoc(true));
    withC.start(CLK);
    const noC = new CircuitSim();
    noC.load(mkDoc(false));
    noC.start(CLK);
    // XTAL 脚浮空（NaN），晶振接不接都一样
    expect(Number.isNaN(vOf(withC, 'u1.XTAL1'))).toBe(true);
    expect(Number.isNaN(vOf(noC, 'u1.XTAL1'))).toBe(true);
    // 单片机照常工作：写 P1 锁存再读回来，两边一致
    withC.onMcuPortWrite('u1', 1, 0x0f, 10);
    noC.onMcuPortWrite('u1', 1, 0x0f, 10);
    withC.advance(20);
    noC.advance(20);
    expect(withC.readMcuPort('u1', 1, 30)).toBe(0x0f);
    expect(noC.readMcuPort('u1', 1, 30)).toBe(0x0f);
    // 都没有 error 级诊断
    expect(withC.getIssues().filter((x) => x.severity === 'error')).toEqual([]);
    expect(noC.getIssues().filter((x) => x.severity === 'error')).toEqual([]);
  });
});
