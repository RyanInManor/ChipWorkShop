/**
 * R1 独立复核测试：光敏电阻（ldr）+ 热敏电阻（ntc）（复核 extra/sensor.ts，不改实现）。
 *
 * 期望值全部由 work/Q/r1-chips/calc_r1.py 独立算出写死（不抄实现者的 calc.py）：
 *  - LDR 按 GL5528 一档：R(lux) = R10·(10/lux)^γ，R10 = 12kΩ（手册亮阻 10~20kΩ@10lux 的中点）、
 *    γ = 0.6（GL55 系列 0.6~0.7 区间）、暗阻 1MΩ 封底（手册 ≥1MΩ，多源交叉：tinkered.ai /
 *    microcontroller.hu 的 GL55 系列手册 PDF）。
 *  - NTC 按 MF52 103F3950：R(T) = R25·exp(B·(1/T − 1/T25))，R25 = 10kΩ、B25/50 = 3950、
 *    工作档 −40~+125°C（mcnicsensor.com 的 MF52A datasheet）。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, type CircuitDoc } from '../src/index';
import { CLK, part, wire, vOf } from './helpers';
import {
  LDR_R10, LDR_GAMMA, LDR_DARK_R, ldrResistance,
  NTC_R25, NTC_B, NTC_MIN_C, NTC_MAX_C, ntcResistance,
} from '../src/parts/extra/sensor';

// ───────── calc_r1.py 独立算好的期望值（写死） ─────────
const LDR_R = { 0: 1_000_000, 1: 47772.86, 10: 12000, 50: 4568.77, 100: 3014.26 } as const;
const NTC_R = { '-40': 401859.72, 0: 33620.6, 25: 10000, 100: 697.52, 125: 358.83 } as const;
// 分压中点电压：5V 上 / 10k 下；LDR 在上 → V = 5·10k/(R+10k)
const LDR_V = { 0: 0.0495, 10: 2.27273, 50: 3.43201, 100: 3.84194 } as const;
// 分压中点电压：5V 上 10k 下 / NTC 在下 → V = 5·R/(10k+R)
const NTC_V = { '-40': 4.8786, 0: 3.85375, 25: 2.5, 100: 0.32602, 125: 0.1732 } as const;

/** 光敏在上（vcc → ldr → 中点 → 10k → gnd） */
function benchLdr(brightness: number): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('ldr', 'rg1', { brightness }),
      part('resistor', 'r1', { resistance: 10000 }),
    ],
    wires: [
      wire('v1.vcc', 'rg1.a'),
      wire('rg1.b', 'r1.a'),
      wire('r1.b', 'g1.gnd'),
    ],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

/** 热敏在下（vcc → 10k → 中点 → ntc → gnd） */
function benchNtc(temp: number): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('ntc', 'rt1', { temp }),
      part('resistor', 'r1', { resistance: 10000 }),
    ],
    wires: [
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'rt1.a'),
      wire('rt1.b', 'g1.gnd'),
    ],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

// ───────────────────────── 阻值公式 ─────────────────────────

describe('R1 核 LDR/NTC 阻值公式（对照手册）', () => {
  it('常量与手册锚点一致：R10=12k（GL5528 亮阻 10~20k 中点）、γ=0.6、暗阻 1M、R25=10k、B=3950', () => {
    expect(LDR_R10).toBe(12000);
    expect(LDR_GAMMA).toBe(0.6);
    expect(LDR_DARK_R).toBe(1_000_000);
    expect(NTC_R25).toBe(10_000);
    expect(NTC_B).toBe(3950);
    expect(NTC_MIN_C).toBe(-40);
    expect(NTC_MAX_C).toBe(125);
  });

  it('LDR 关键点阻值（calc_r1.py：γ 模型）——全黑封底、基准点、亮端', () => {
    expect(ldrResistance(0)).toBe(1_000_000); // 全黑 = 暗阻封底
    expect(ldrResistance(10)).toBeCloseTo(LDR_R[10], 4); // 基准点 = R10
    expect(ldrResistance(1)).toBeCloseTo(LDR_R[1], 1); // 1lux = R10·10^0.6 = 47772.86
    expect(ldrResistance(50)).toBeCloseTo(LDR_R[50], 1); // 4568.77
    expect(ldrResistance(100)).toBeCloseTo(LDR_R[100], 1); // 3014.26
  });

  it('LDR 越界夹取：负值→全黑、超 100→夹 100、非有限数（NaN/Infinity）→默认 50（实现的选择：非有限一律当没给）', () => {
    expect(ldrResistance(-5)).toBe(1_000_000);
    expect(ldrResistance(150)).toBeCloseTo(LDR_R[100], 1);
    expect(ldrResistance(Number.NaN)).toBeCloseTo(LDR_R[50], 1);
    expect(ldrResistance(Number.POSITIVE_INFINITY)).toBeCloseTo(LDR_R[50], 1);
  });

  it('NTC 关键点阻值（calc_r1.py：B 值公式）——端点与基准', () => {
    expect(ntcResistance(25)).toBeCloseTo(NTC_R[25], 3); // 25°C 正好 10k
    expect(ntcResistance(0)).toBeCloseTo(NTC_R[0], 1); // 33620.6
    expect(ntcResistance(-40)).toBeCloseTo(NTC_R['-40'], 1); // 401859.72
    expect(ntcResistance(100)).toBeCloseTo(NTC_R[100], 1); // 697.52
    expect(ntcResistance(125)).toBeCloseTo(NTC_R[125], 1); // 358.83
  });

  it('NTC 越界夹取：超 -40/125 夹到端点、非法→默认 25；温度越高阻值越小', () => {
    expect(ntcResistance(-50)).toBeCloseTo(NTC_R['-40'], 1);
    expect(ntcResistance(130)).toBeCloseTo(NTC_R[125], 1);
    expect(ntcResistance(Number.NaN)).toBeCloseTo(NTC_R[25], 3);
    expect(ntcResistance(10)).toBeGreaterThan(ntcResistance(30)); // NTC 方向
    expect(ldrResistance(10)).toBeGreaterThan(ldrResistance(90)); // 光越强阻越小
  });
});

// ───────────────────────── 真电路端到端 ─────────────────────────

describe('R1 核 LDR/NTC 分压电路（端到端电压）', () => {
  it('LDR 在上 + 10k 下：亮度 0/10/50/100 的中点电压与 calc_r1.py 一致', () => {
    expect(vOf(benchLdr(0), 'r1.a')).toBeCloseTo(LDR_V[0], 3); // 0.0495
    expect(vOf(benchLdr(10), 'r1.a')).toBeCloseTo(LDR_V[10], 3); // 2.27273
    expect(vOf(benchLdr(50), 'r1.a')).toBeCloseTo(LDR_V[50], 3); // 3.43201
    expect(vOf(benchLdr(100), 'r1.a')).toBeCloseTo(LDR_V[100], 3); // 3.84194
  });

  it('NTC 在下 + 10k 上：温度 -40/0/25/100/125 的中点电压与 calc_r1.py 一致', () => {
    expect(vOf(benchNtc(-40), 'r1.b')).toBeCloseTo(NTC_V['-40'], 3); // 4.8786
    expect(vOf(benchNtc(0), 'r1.b')).toBeCloseTo(NTC_V[0], 3); // 3.85375
    expect(vOf(benchNtc(25), 'r1.b')).toBeCloseTo(NTC_V[25], 3); // 2.5
    expect(vOf(benchNtc(100), 'r1.b')).toBeCloseTo(NTC_V[100], 3); // 0.32602
    expect(vOf(benchNtc(125), 'r1.b')).toBeCloseTo(NTC_V[125], 3); // 0.1732
  });

  it('props 里塞越界值：电路端也夹取（亮度 300 → 按 100 算；温度 999 → 按 125 算）', () => {
    expect(vOf(benchLdr(300), 'r1.a')).toBeCloseTo(LDR_V[100], 3);
    expect(vOf(benchNtc(999), 'r1.b')).toBeCloseTo(NTC_V[125], 3);
  });

  it('props 缺失/非法：亮度默认 50、温度默认 25', () => {
    const s1 = new CircuitSim();
    s1.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('ldr', 'rg1'), part('resistor', 'r1', { resistance: 10000 })],
      wires: [wire('v1.vcc', 'rg1.a'), wire('rg1.b', 'r1.a'), wire('r1.b', 'g1.gnd')],
    });
    s1.start(CLK);
    expect(vOf(s1, 'r1.a')).toBeCloseTo(LDR_V[50], 3);
    const s2 = new CircuitSim();
    s2.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('ntc', 'rt1', { temp: 'abc' }), part('resistor', 'r1', { resistance: 10000 })],
      wires: [wire('v1.vcc', 'r1.a'), wire('r1.b', 'rt1.a'), wire('rt1.b', 'g1.gnd')],
    });
    s2.start(CLK);
    expect(vOf(s2, 'r1.b')).toBeCloseTo(NTC_V[25], 3);
  });
});

// ───────────────────────── 元件定义与画法 ─────────────────────────

describe('R1 核 LDR/NTC 元件定义与画法', () => {
  it('元件库登记：type / 分类 / 独占前缀（RG、RT 不和电阻 R 重号）', () => {
    const ldr = PART_DEFS['ldr'];
    const ntc = PART_DEFS['ntc'];
    expect(ldr.type).toBe('ldr');
    expect(ldr.category).toBe('sense');
    expect(ldr.refPrefix).toBe('RG');
    expect(ntc.type).toBe('ntc');
    expect(ntc.category).toBe('sense');
    expect(ntc.refPrefix).toBe('RT');
    expect(ldr.refPrefix).not.toBe(ntc.refPrefix);
    expect(['U', 'V', 'G', 'R', 'RP', 'LED', 'Q']).not.toContain(ldr.refPrefix);
    expect(['U', 'V', 'G', 'R', 'RP', 'LED', 'Q']).not.toContain(ntc.refPrefix);
  });

  it('两脚无极性、参数范围与手册档一致（亮度 0~100、温度 -40~125）', () => {
    const ldr = PART_DEFS['ldr'];
    const ntc = PART_DEFS['ntc'];
    expect(ldr.pins.map((p) => p.name)).toEqual(['a', 'b']);
    expect(ntc.pins.map((p) => p.name)).toEqual(['a', 'b']);
    const bp = ldr.propDefs.find((p) => p.key === 'brightness');
    expect(bp?.min).toBe(0);
    expect(bp?.max).toBe(100);
    const tp = ntc.propDefs.find((p) => p.key === 'temp');
    expect(tp?.min).toBe(-40);
    expect(tp?.max).toBe(125);
    expect(tp?.unit).toBe('°C');
  });

  it('画法：光敏有「亮度」和阻值文字 + 两道向下的箭头；热敏有「温度」「t°」和阻值文字；无违禁词', () => {
    const inst = (props: Record<string, number>): unknown => ({
      id: 'T', type: 'ldr', x: 0, y: 0, rot: 0, flip: {}, props,
    });
    const ldrSvg = PART_DEFS['ldr'].svg(inst({ brightness: 10 }) as never);
    expect(ldrSvg).toContain('亮度 10');
    expect(ldrSvg).toContain('12kΩ'); // GL5528 基准点 10lux = 12kΩ
    expect(ldrSvg).toContain('Ω');
    expect(ldrSvg).not.toContain('<svg');
    // 暗端 1MΩ
    const darkSvg = PART_DEFS['ldr'].svg(inst({ brightness: 0 }) as never);
    expect(darkSvg).toContain('1MΩ');
    const ntcSvg = PART_DEFS['ntc'].svg(inst({ temp: 25 }) as never);
    expect(ntcSvg).toContain('温度 25');
    expect(ntcSvg).toContain('t°');
    expect(ntcSvg).toContain('10kΩ'); // 25°C 的阻值
    const hotSvg = PART_DEFS['ntc'].svg(inst({ temp: 125 }) as never);
    expect(hotSvg).toContain('358.8Ω'); // calc_r1.py：125°C = 358.83
    for (const d of [PART_DEFS['ldr'].description, PART_DEFS['ntc'].description]) {
      expect(d).not.toMatch(/OP|管理员|权限/);
    }
  });

  it('描述文案与手册数据的口径一致：GL5528 全黑 1MΩ/很亮约 3kΩ；NTC 25°C 10kΩ、B=3950', () => {
    expect(PART_DEFS['ldr'].description).toContain('GL5528');
    expect(PART_DEFS['ldr'].description).toContain('1MΩ');
    expect(PART_DEFS['ldr'].description).toContain('3kΩ');
    expect(PART_DEFS['ntc'].description).toContain('10kΩ');
    expect(PART_DEFS['ntc'].description).toContain('3950');
  });
});
