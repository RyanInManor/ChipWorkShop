/**
 * Q30：光敏电阻（ldr）+ 热敏电阻（ntc）——走元件插座（parts/extra/sensor.ts）。
 * 阻值按真实器件的典型曲线：GL5528 型光敏电阻（亮阻 10~20kΩ@10lux、暗阻 1MΩ、γ=0.6）、
 * NTC 10kΩ B=3950（B 值公式）。期望值全部用脚本算过（work/Q/q30-sensors/calc.py），不心算。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc } from '../src/index';
import { CLK, part, vOf, wire } from './helpers';

/** 期望值（calc.py 算的，写死在这里当基准） */
const LDR_DARK_R = 1_000_000; // 全黑（亮度 0）：手册暗阻 1MΩ
const LDR_R10 = 12_000; // 亮度 10（=10lux，手册亮阻基准，取 10~20kΩ 中点）
const LDR_R100 = 3_014.3; // 亮度 100（=100lux）：12000×(10/100)^0.6
const NTC_R25 = 10_000; // 25°C
const NTC_R_M40 = 401_859.7; // −40°C：10000·exp(3950(1/233.15−1/298.15))
const NTC_R_125 = 358.8; // 125°C：10000·exp(3950(1/398.15−1/298.15))

/** 光敏电阻分压台：VCC → ldr(a→b) → 中点 → 10kΩ → GND。中点 = 5×10000/(R+10000) */
function ldrDivider(brightness: number): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('ldr', 'x1', { brightness }),
      part('resistor', 'r1', { resistance: 10000 }),
    ],
    wires: [wire('v1.vcc', 'x1.a'), wire('x1.b', 'r1.a'), wire('r1.b', 'g1.gnd')],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

/** 热敏电阻分压台：VCC → 10kΩ → 中点 → ntc(a→b) → GND。中点 = 5×R/(10000+R) */
function ntcDivider(temp: number): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('ntc', 'x1', { temp }),
      part('resistor', 'r1', { resistance: 10000 }),
    ],
    wires: [wire('v1.vcc', 'r1.a'), wire('r1.b', 'x1.a'), wire('x1.b', 'g1.gnd')],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

function resistanceOf(sim: CircuitSim, id: string): number {
  const v = sim.getStates()[id]?.view as { resistance?: number } | undefined;
  return v?.resistance ?? Number.NaN;
}

describe('元件库里的光敏电阻 / 热敏电阻（Q30，走插座）', () => {
  it('类型 id 是 ldr / ntc，中文名，归在「传感·时钟·存储」分类', () => {
    const ldr = PART_DEFS['ldr'];
    const ntc = PART_DEFS['ntc'];
    expect(ldr, '元件库里没有光敏电阻（插座还是空的？）').toBeDefined();
    expect(ntc, '元件库里没有热敏电阻（插座还是空的？）').toBeDefined();
    expect(ldr.name).toBe('光敏电阻');
    expect(ntc.name).toBe('热敏电阻');
    expect(ldr.category).toBe('sense');
    expect(ntc.category).toBe('sense');
    // 元件库清单里确实能列出来
    expect(listParts().map((d) => d.type)).toContain('ldr');
    expect(listParts().map((d) => d.type)).toContain('ntc');
    // 两脚元件，都是 passive
    expect(ldr.pins.map((p) => p.name)).toEqual(['a', 'b']);
    expect(ntc.pins.map((p) => p.name)).toEqual(['a', 'b']);
    expect(ldr.pins.every((p) => p.kind === 'passive')).toBe(true);
    expect(ntc.pins.every((p) => p.kind === 'passive')).toBe(true);
  });

  it('参数：光敏电阻默认亮度 50（0~100），热敏电阻默认 25°C（−40~125）', () => {
    expect(PART_DEFS['ldr'].defaultProps).toMatchObject({ brightness: 50 });
    expect(PART_DEFS['ntc'].defaultProps).toMatchObject({ temp: 25 });
    expect(PART_DEFS['ldr'].propDefs[0]).toMatchObject({ key: 'brightness', min: 0, max: 100 });
    expect(PART_DEFS['ntc'].propDefs[0]).toMatchObject({ key: 'temp', min: -40, max: 125 });
  });

  it('画法：标着当前阻值，光敏电阻带亮度、热敏电阻带温度，能区分开', () => {
    const ldrSvg = PART_DEFS['ldr'].svg({ id: 't1', type: 'ldr', x: 0, y: 0, props: { brightness: 50 } } as never);
    const ntcSvg = PART_DEFS['ntc'].svg({ id: 't1', type: 'ntc', x: 0, y: 0, props: { temp: 25 } } as never);
    expect(ldrSvg).toContain('亮度');
    expect(ldrSvg).toContain('kΩ');
    expect(ntcSvg).toContain('温度');
    expect(ntcSvg).toContain('kΩ');
    // 缩到 41% 也认得出：两个的画法不能一样
    expect(ldrSvg).not.toBe(ntcSvg);
    // 阻值跟着参数变（画的时候读 props）
    const darkSvg = PART_DEFS['ldr'].svg({ id: 't1', type: 'ldr', x: 0, y: 0, props: { brightness: 0 } } as never);
    expect(darkSvg).toContain('MΩ');
    const hotSvg = PART_DEFS['ntc'].svg({ id: 't1', type: 'ntc', x: 0, y: 0, props: { temp: 100 } } as never);
    expect(hotSvg).toContain('Ω');
  });
});

describe('光敏电阻的阻值和分压（Q30）', () => {
  it('两端和基准点：全黑 1MΩ、亮度 10 = 12kΩ、亮度 100 ≈ 3.01kΩ', () => {
    expect(resistanceOf(ldrDivider(0), 'x1')).toBe(LDR_DARK_R);
    expect(resistanceOf(ldrDivider(10), 'x1')).toBe(LDR_R10);
    expect(resistanceOf(ldrDivider(100), 'x1')).toBeCloseTo(LDR_R100, 0);
    // 越亮阻值越小：50（=50lux，4.57kΩ）比基准 12kΩ 小、比很亮的 3.01kΩ 大
    expect(resistanceOf(ldrDivider(50), 'x1')).toBeCloseTo(4568.8, 0);
    expect(resistanceOf(ldrDivider(50), 'x1')).toBeLessThan(LDR_R10);
    expect(resistanceOf(ldrDivider(50), 'x1')).toBeGreaterThan(LDR_R100);
  });

  it('分压中点电压和手算一致：全黑 ≈ 0.049V，亮度 10 = 2.27V，亮度 100 ≈ 3.84V', () => {
    // 5×10000/(R+10000)：R=1M → 0.049505；R=12k → 2.272727；R=3.014k → 3.841938
    expect(vOf(ldrDivider(0), 'x1.b')).toBeCloseTo(0.0495, 3);
    expect(vOf(ldrDivider(10), 'x1.b')).toBeCloseTo(2.2727, 3);
    expect(vOf(ldrDivider(100), 'x1.b')).toBeCloseTo(3.8419, 3);
  });

  it('越亮中点电压越高（光敏电阻在上），改参数立刻生效', () => {
    const v0 = vOf(ldrDivider(0), 'x1.b');
    const v50 = vOf(ldrDivider(50), 'x1.b');
    const v100 = vOf(ldrDivider(100), 'x1.b');
    expect(v100).toBeGreaterThan(v50);
    expect(v50).toBeGreaterThan(v0);
  });
});

describe('热敏电阻的阻值和分压（Q30）', () => {
  it('两端和基准点：25°C = 10kΩ、−40°C ≈ 401.9kΩ、125°C ≈ 358.8Ω', () => {
    expect(resistanceOf(ntcDivider(25), 'x1')).toBe(NTC_R25);
    expect(resistanceOf(ntcDivider(-40), 'x1')).toBeCloseTo(NTC_R_M40, 0);
    expect(resistanceOf(ntcDivider(125), 'x1')).toBeCloseTo(NTC_R_125, 0);
    expect(resistanceOf(ntcDivider(0), 'x1')).toBeGreaterThan(NTC_R25); // 33.6kΩ，比 25°C 大
  });

  it('分压中点电压和手算一致（10k 在上、NTC 在下）：−40°C ≈ 4.88V，25°C = 2.5V，100°C ≈ 0.33V', () => {
    // 5×R/(10000+R)：R=401.9k → 4.878599；R=10k → 2.5；R=697.5 → 0.326019
    expect(vOf(ntcDivider(-40), 'x1.a')).toBeCloseTo(4.8786, 3);
    expect(vOf(ntcDivider(25), 'x1.a')).toBeCloseTo(2.5, 3);
    expect(vOf(ntcDivider(100), 'x1.a')).toBeCloseTo(0.326, 3);
  });

  it('越热中点电压越低（NTC 在下），改参数立刻生效', () => {
    const vcold = vOf(ntcDivider(0), 'x1.a');
    const vhot = vOf(ntcDivider(100), 'x1.a');
    expect(vhot).toBeLessThan(vcold);
    // 25°C 恰好是 10kΩ：和上面的 10k 电阻对半分，中点 2.5V
    expect(vOf(ntcDivider(25), 'x1.a')).toBeCloseTo(2.5, 3);
  });
});
