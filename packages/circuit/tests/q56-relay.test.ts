/**
 * Q56：继电器（relay，走元件插座 parts/extra/relay.ts）。
 * 建模口径和期望值的出处见 relay.ts 文件头（SRD 系列数据手册：线圈 70Ω、吸合 ≤75% 额定、
 * 触点 ≤100mΩ、吸合 ≤10ms / 释放 ≤5ms）；期望值全部用脚本算过（work/Q/q56-relay/calc_expect.py），
 * 里面把电源符号的 0.1Ω 内阻和三极管 be 结的 25Ω 线性模型都算进去了，不心算。
 *
 * 三件实测的事（测试钉住）：
 *  1. 51 准双向口直接接线圈：引脚电压塌到 0.035V、线圈 0.5mA —— 吸不动（教学重点）；
 *  2. 经 NPN 三极管（1kΩ 基极电阻、β=200，S8050 一档）驱动：线圈 4.66V ≥ 3.75V，过 10ms 吸合；
 *     同样的接法 β=100 时三极管停在放大区，线圈只有 2.73V —— 吸不动（口线 10k 上拉供不了
 *     更大的基极电流，这是模型的真实行为，也是「为什么基极电流不够就带不动」的注脚）；
 *  3. 吸合后 COM–NO 上的 LED 得电（6.04mA）、COM–NC 上的 LED 断电；释放时反过来。
 * 另有回差（吸合值 75% / 释放值 30% 之间保持原状）和吸合/释放延时的边界。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc } from '../src/index';
import { CLK, issuesOf, msToCycles, part, vOf, wire } from './helpers';
import {
  RELAY_CONTACT_R,
  RELAY_DROPOUT_RATIO,
  RELAY_OPERATE_MS,
  RELAY_PICKUP_RATIO,
  RELAY_RELEASE_MS,
  relayDropout,
  relayPickup,
} from '../src/parts/extra/relay';

/** 期望值（calc_expect.py 算的，写死在这里当基准） */
const DIRECT_PIN_V = 0.0347567; // 直接驱动：引脚电压 = (5/10k)/(1/10k+1/70)
const DIRECT_MA = 0.496524; // 直接驱动：线圈电流
const NPN_PIN_V = 1.09977; // 三极管驱动：引脚电压（10k 上拉 + 1k + be 结串联分掉 5V）
const NPN_COIL_V = 4.66019; // 三极管驱动 β=200：线圈电压（饱和）
const NPN_COIL_MA = 66.574; // 三极管驱动 β=200：线圈电流
const ACTIVE_COIL_V = 2.73016; // 三极管驱动 β=100：线圈电压（放大区，吸不动）
const LOAD_MA = 6.04254; // 触点闭合时 LED 回路电流（线圈 71mA 同轨，电源内阻 0.1Ω 算进去了）
const COM_V = 4.99226; // COM 电位
const NC_V = 4.99166; // NC 电位（COM − 触点压降 0.604mV）
const LED_A_V = 2.15167; // LED 正极电位

function viewOf(sim: CircuitSim, id: string): { energized?: boolean; coilVolts?: number | null; coilMa?: number; comNo?: boolean; comNc?: boolean } {
  return (sim.getStates()[id]?.view ?? {}) as never;
}

function pinOf(sim: CircuitSim, id: string, pin: string): number {
  return sim.getStates()[id]?.pins[pin]?.current ?? Number.NaN;
}

function ledView(sim: CircuitSim, id: string): { on?: boolean; current?: number } {
  return (sim.getStates()[id]?.view ?? {}) as never;
}

/** 51 直接驱动台：P1.0 → 线圈(A→B) → GND（MCU 上电锁存全是 1，10kΩ 上拉） */
function directDriveDoc(): CircuitDoc {
  return {
    version: 1,
    parts: [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('relay', 'rly1')],
    wires: [wire('u1.P10', 'rly1.a'), wire('rly1.b', 'g1.gnd')],
  };
}

/** 三极管驱动台：P1.0 → 1kΩ → NPN 基极；线圈(A→VCC、B→集电极)；发射极 → GND。β 是 S8050 一档的 200 */
function npnDriveDoc(beta = 200): CircuitDoc {
  return {
    version: 1,
    parts: [
      part('stc89c52rc', 'u1'),
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'r1', { resistance: 1000 }),
      part('npn', 'q1', { beta }),
      part('relay', 'rly1'),
    ],
    wires: [
      wire('u1.P10', 'r1.a'),
      wire('r1.b', 'q1.b'),
      wire('rly1.a', 'v1.vcc'),
      wire('rly1.b', 'q1.c'),
      wire('q1.e', 'g1.gnd'),
    ],
  };
}

/** 触点负载台：VCC → COM；NO → 470Ω → LED1 → GND；NC → 470Ω → LED2 → GND；线圈直接接 5V（同轨） */
function contactLoadDoc(): CircuitDoc {
  return {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('relay', 'rly1'),
      part('resistor', 'r2', { resistance: 470 }),
      part('led', 'd1'),
      part('resistor', 'r3', { resistance: 470 }),
      part('led', 'd2'),
    ],
    wires: [
      wire('v1.vcc', 'rly1.com'),
      wire('rly1.no', 'r2.a'),
      wire('r2.b', 'd1.a'),
      wire('d1.k', 'g1.gnd'),
      wire('rly1.nc', 'r3.a'),
      wire('r3.b', 'd2.a'),
      wire('d2.k', 'g1.gnd'),
      wire('v1.vcc', 'rly1.a'),
      wire('rly1.b', 'g1.gnd'),
    ],
  };
}

function load(doc: CircuitDoc): CircuitSim {
  const sim = new CircuitSim();
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

describe('元件库里的继电器（Q56，走插座）', () => {
  it('类型 id 是 relay，中文名，归在「声动」分类，5 个脚：A/B/COM/NO/NC', () => {
    const def = PART_DEFS['relay'];
    expect(def, '元件库里没有继电器（插座还是空的？）').toBeDefined();
    expect(def.name).toBe('继电器');
    expect(def.category).toBe('output');
    expect(def.refPrefix).toBe('RLY');
    expect(listParts().map((d) => d.type)).toContain('relay');
    expect(def.pins.map((p) => p.name)).toEqual(['a', 'b', 'com', 'no', 'nc']);
    expect(def.pins.map((p) => [p.x, p.y])).toEqual([
      [30, 0],
      [30, 88],
      [120, 16],
      [120, 40],
      [120, 64],
    ]);
  });

  it('参数：额定电压 5V/12V 两档、线圈电阻默认 70Ω；阈值纯函数 75% / 30%', () => {
    expect(PART_DEFS['relay'].defaultProps).toMatchObject({ ratedVoltage: 5, coilResistance: 70 });
    const sel = PART_DEFS['relay'].propDefs.find((p) => p.key === 'ratedVoltage');
    expect(sel?.type).toBe('select');
    expect(sel?.options?.map((o) => o.value)).toEqual([5, 12]);
    expect(relayPickup(5)).toBe(3.75);
    expect(relayDropout(5)).toBeCloseTo(1.5, 10);
    expect(relayPickup(12)).toBe(9);
    expect(relayDropout(12)).toBeCloseTo(3.6, 10);
    expect(RELAY_PICKUP_RATIO).toBe(0.75);
    expect(RELAY_DROPOUT_RATIO).toBe(0.3);
    expect(RELAY_CONTACT_R).toBe(0.1);
    expect(RELAY_OPERATE_MS).toBe(10);
    expect(RELAY_RELEASE_MS).toBe(5);
  });

  it('画法：线圈上标额定电压和电阻，触点标 COM/NO/NC；运行态吸合时出「吸合」标记', () => {
    const def = PART_DEFS['relay'];
    const svg = def.svg({ id: 't1', type: 'relay', x: 0, y: 0, props: { ratedVoltage: 5, coilResistance: 70 } } as never);
    expect(svg).toContain('5V');
    expect(svg).toContain('70Ω');
    expect(svg).toContain('COM');
    expect(svg).toContain('NO');
    expect(svg).toContain('NC');
    expect(svg).toContain('线圈');
    // 12V 档画法跟着变
    const svg12 = def.svg({ id: 't1', type: 'relay', x: 0, y: 0, props: { ratedVoltage: 12, coilResistance: 320 } } as never);
    expect(svg12).toContain('12V');
    expect(svg12).toContain('320Ω');
    // 释放态没有吸合标记；吸合态有
    const off = def.svgState?.({ id: 't1', type: 'relay', x: 0, y: 0, props: {} } as never, { energized: false });
    expect(off ?? '').not.toContain('吸合');
    const on = def.svgState?.({ id: 't1', type: 'relay', x: 0, y: 0, props: {} } as never, { energized: true });
    expect(on ?? '').toContain('吸合');
  });
});

describe('实测一：51 口线直接接线圈，带不动（Q56）', () => {
  it('P1.0 锁存 1（10k 上拉）挂 70Ω 线圈：引脚电压塌到 0.035V、线圈 0.5mA，50ms 后仍不吸合', () => {
    const sim = load(directDriveDoc());
    expect(vOf(sim, 'u1.P10')).toBeCloseTo(DIRECT_PIN_V, 4);
    expect(vOf(sim, 'rly1.a')).toBeCloseTo(DIRECT_PIN_V, 4);
    expect(pinOf(sim, 'rly1', 'b'), '线圈电流').toBeCloseTo(DIRECT_MA, 4);
    const v = viewOf(sim, 'rly1');
    expect(v.energized, '0.035V 远够不着吸合值 3.75V').toBe(false);
    sim.advance(msToCycles(50));
    expect(viewOf(sim, 'rly1').energized).toBe(false);
    // 界面的诊断也在提醒「带不动」
    expect(issuesOf(sim).some((m) => m.includes('没吸合') && m.includes('三极管'))).toBe(true);
  });
});

describe('实测二：经 NPN 三极管驱动，吸合（Q56）', () => {
  it('β=200（S8050 一档）：线圈 4.66V ≥ 吸合值 3.75V；吸合延时到点才翻（9215 周期不翻、9216 翻）', () => {
    const sim = load(npnDriveDoc(200));
    expect(vOf(sim, 'u1.P10'), '引脚电压（10k 上拉被基极回路拉低）').toBeCloseTo(NPN_PIN_V, 4);
    const v = viewOf(sim, 'rly1');
    expect(v.coilVolts).toBeCloseTo(NPN_COIL_V, 3);
    expect(pinOf(sim, 'rly1', 'b'), '线圈电流').toBeCloseTo(NPN_COIL_MA, 2);
    expect(v.energized, '电压够了但要等吸合时间').toBe(false);
    // 10ms = 9216 个机器周期（11.0592MHz）；到点前一个周期还不许翻
    sim.advance(msToCycles(RELAY_OPERATE_MS) - 1);
    expect(viewOf(sim, 'rly1').energized).toBe(false);
    sim.advance(msToCycles(RELAY_OPERATE_MS));
    const after = viewOf(sim, 'rly1');
    expect(after.energized).toBe(true);
    expect(after.comNo).toBe(true);
    expect(after.comNc).toBe(false);
  });

  it('β=100 时同样的接法停在放大区：线圈只有 2.73V，够不着 3.75V，吸不动', () => {
    const sim = load(npnDriveDoc(100));
    expect(vOf(sim, 'u1.P10')).toBeCloseTo(NPN_PIN_V, 4); // 基极回路一样，引脚电压一样
    expect(viewOf(sim, 'rly1').coilVolts, 'β·ib ≈ 39mA 撑不住 66mA').toBeCloseTo(ACTIVE_COIL_V, 2);
    sim.advance(msToCycles(50));
    expect(viewOf(sim, 'rly1').energized).toBe(false);
  });

  it('口线给 0（三极管截止）：线圈两端 ≈0V，已吸合的也会释放（释放延时 5ms）', () => {
    const sim = load(npnDriveDoc(200));
    sim.advance(msToCycles(20)); // 先吸合
    expect(viewOf(sim, 'rly1').energized).toBe(true);
    // P1 整口写 0：三极管截止，线圈两端掉到 ≈0V（低于释放值 1.5V）
    const t = msToCycles(30);
    sim.onMcuPortWrite('u1', 1, 0x00, t);
    sim.advance(t + msToCycles(RELAY_RELEASE_MS) - 1);
    expect(viewOf(sim, 'rly1').energized, '电压掉下去也要等释放时间').toBe(true);
    sim.advance(t + msToCycles(RELAY_RELEASE_MS));
    expect(viewOf(sim, 'rly1').energized).toBe(false);
  });
});

describe('实测三：触点开关负载（Q56）', () => {
  it('释放时 NC 上的 LED 亮（6.04mA）、NO 上的灭；吸合后反过来，触点压降只有 0.6mV', () => {
    const sim = load(contactLoadDoc());
    // 释放态：COM–NC 通
    expect(ledView(sim, 'd2').on, 'NC 灯该亮').toBe(true);
    expect(ledView(sim, 'd2').current).toBeCloseTo(LOAD_MA, 2);
    expect(ledView(sim, 'd1').on, 'NO 灯该灭').toBe(false);
    expect(vOf(sim, 'rly1.com')).toBeCloseTo(COM_V, 4);
    expect(vOf(sim, 'rly1.nc')).toBeCloseTo(NC_V, 4);
    expect(vOf(sim, 'd2.a')).toBeCloseTo(LED_A_V, 2);
    // 线圈接在 5V 上，过 10ms 吸合
    sim.advance(msToCycles(RELAY_OPERATE_MS));
    expect(viewOf(sim, 'rly1').energized).toBe(true);
    expect(ledView(sim, 'd1').on, 'NO 灯该亮').toBe(true);
    expect(ledView(sim, 'd1').current).toBeCloseTo(LOAD_MA, 2);
    expect(ledView(sim, 'd2').on, 'NC 灯该灭').toBe(false);
    expect(vOf(sim, 'rly1.no')).toBeCloseTo(NC_V, 4);
    expect(vOf(sim, 'd1.a')).toBeCloseTo(LED_A_V, 2);
  });
});

describe('回差和阈值（Q56）', () => {
  /** 电位器带线圈台：VCC → 电位器(A→W) → 线圈(A→B) → GND；W→B 那半段悬空 */
  function potCircuit(): CircuitSim {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('pot', 'rp1'), part('relay', 'rly1')],
      wires: [wire('v1.vcc', 'rp1.a'), wire('rp1.w', 'rly1.a'), wire('rly1.b', 'g1.gnd')],
    };
    sim.load(doc);
    sim.start(CLK);
    return sim;
  }
  /** 线圈电压 = 350/(ra+70.1)（电源内阻 0.1Ω 算进去了；calc_expect.py 的回差表） */
  const coilV = { r001: 4.36954, r003: 3.4965, r006: 2.69024, r02: 1.29582 };

  it('4.37V（≥3.75V）吸合；2.69V（中间）保持吸着；1.30V（≤1.5V）释放', () => {
    const sim = potCircuit();
    let t = 0;
    sim.setControl('rp1', 'drag', 0.001);
    t += msToCycles(20);
    sim.advance(t);
    expect(viewOf(sim, 'rly1').energized, '4.37V 该吸合').toBe(true);
    sim.setControl('rp1', 'drag', 0.006); // 线圈 2.69V，落在回差带里
    t += msToCycles(40);
    sim.advance(t);
    expect(vOf(sim, 'rly1.a')).toBeCloseTo(coilV.r006, 3);
    expect(viewOf(sim, 'rly1').energized, '回差带里保持原状（还吸着）').toBe(true);
    sim.setControl('rp1', 'drag', 0.02); // 线圈 1.30V，低于释放值 1.5V
    t += msToCycles(20);
    sim.advance(t);
    expect(viewOf(sim, 'rly1').energized, '该释放了').toBe(false);
  });

  it('从释放态进入回差带（2.69V、3.50V）不许自己吸起来', () => {
    const sim = potCircuit();
    let t = 0;
    sim.setControl('rp1', 'drag', 0.006); // 线圈 2.69V：够不着吸合值
    t += msToCycles(40);
    sim.advance(t);
    expect(vOf(sim, 'rly1.a')).toBeCloseTo(coilV.r006, 3);
    expect(viewOf(sim, 'rly1').energized).toBe(false);
    sim.setControl('rp1', 'drag', 0.003); // 线圈 3.50V：还是 < 3.75V
    t += msToCycles(40);
    sim.advance(t);
    expect(vOf(sim, 'rly1.a')).toBeCloseTo(coilV.r003, 3);
    expect(viewOf(sim, 'rly1').energized).toBe(false);
  });
});

describe('12V 档与属性（Q56）', () => {
  it('额定 12V：吸合值 9V——线圈接 5V（15.6mA）不吸合；线圈电阻跟属性走', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('relay', 'rly1', { ratedVoltage: 12, coilResistance: 320 })],
      wires: [wire('v1.vcc', 'rly1.a'), wire('rly1.b', 'g1.gnd')],
    };
    sim.load(doc);
    sim.start(CLK);
    const v = viewOf(sim, 'rly1');
    expect(v.coilVolts).toBeCloseTo(4.99844, 3);
    expect(pinOf(sim, 'rly1', 'b'), '5V / 320Ω ≈ 15.62mA，电流不小但电压够不着 9V').toBeCloseTo(15.6201, 2);
    sim.advance(msToCycles(50));
    expect(viewOf(sim, 'rly1').energized, '5V 够不着 12V 档的吸合值 9V').toBe(false);
  });

  it('线圈 B 脚没接东西：没有回路，线圈电压 0V、保持释放', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('vcc', 'v1'), part('relay', 'rly1')],
      wires: [wire('v1.vcc', 'rly1.a')],
    };
    sim.load(doc);
    sim.start(CLK);
    sim.advance(msToCycles(30));
    const v = viewOf(sim, 'rly1');
    expect(v.energized).toBe(false);
    expect(v.coilVolts, 'A、B 等电位，线圈上没有电压').toBe(0);
    expect(vOf(sim, 'rly1.a')).toBeCloseTo(5, 2);
  });

  // 12-20 主会话核对时发现的：引脚说明写着「线圈不分正负」，可吸合判断原来用的是带符号的 A−B，两头接反就永远吸不了
  it('线圈两头接反（B 接 5V、A 接地）照样吸合；线圈电压显示的是大小（约 4.99V）', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('relay', 'rly1')],
      wires: [wire('v1.vcc', 'rly1.b'), wire('rly1.a', 'g1.gnd')],
    };
    sim.load(doc);
    sim.start(CLK);
    sim.advance(msToCycles(30));
    const v = viewOf(sim, 'rly1');
    expect(v.energized, '反着接线圈也要吸合').toBe(true);
    expect(v.comNo).toBe(true);
    // 5V 减去电源 0.1Ω 内阻上约 71mA 的压降：5 × 70 / 70.1
    expect(v.coilVolts).toBeCloseTo((5 * 70) / 70.1, 2);
  });
});
