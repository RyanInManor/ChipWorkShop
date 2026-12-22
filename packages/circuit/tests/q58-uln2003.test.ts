/**
 * Q58：ULN2003 七路达林顿驱动阵列（走元件插座，parts/extra/uln2003.ts）。
 *
 * 模型出处与期望值：onsemi ULN2003A/D 数据手册（PDF 在 work/Q/q58-uln2003/datasheet/），
 * 期望值全部用独立脚本 work/Q/q58-uln2003/calc_model.py 算过（节点电压法 + 二极管开关迭代，
 * 和引擎同一类分段线性算法但代码独立），不心算。
 *
 * 钉住的考点：
 * - 7 路各自「输入高 → 输出拉低」「输入低 → 输出悬空（上拉电阻说了算）」；
 * - 输入门槛 ≈2V（1k 分压扫：40% 档 1.94V 不通、45% 档 2.18V 通）；
 * - 输入负载（OFF 段 7.7kΩ；5V 硬驱动输入电流 ≈0.91mA）；
 * - 51 准双向口直驱：引脚掉到 ≈2.13V、输入电流 ≈0.29mA，通道照常通；P0 开漏直驱不通；
 * - 输出灌电流：LED（≈4.5mA）、21Ω（≈192mA）、10Ω 绕组（≈383mA）、4.7Ω 超 500mA 报诊断；
 * - COM 续流二极管：COM 接地（错误接法）把悬空输出钳到 ≈1.5V，COM 接 VCC（正常）不影响。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc, type PartInst, type Wire } from '../src/index';
import { CLK, msToCycles, part, vOf, wire, writePort } from './helpers';

// ── 期望值（calc_model.py 的输出，写死当基准） ──
const IN_STIFF5_V = 4.9999; // vcc 元件（0.1Ω 内阻）直驱 in1 的引脚电压
const IN_STIFF5_MA = 0.9127; // 输入电流（OFF 段 7.7kΩ + 导通段 (5−2)/11.4k）
const POT40_V = 1.9395; // 1k 分压 40% 档（Vth=2.0V 经 240Ω）加载后的引脚电压 → 不通
const POT45_V = 2.1762; // 45% 档（Vth=2.25V 经 247.5Ω）→ 通
const MCU_P1_V = 2.1267; // 51 准双向口（10kΩ 上拉）直驱的引脚电压
const MCU_P1_MA = 0.2873; // 输入电流
const LED_MA = 4.536; // 470Ω+红灯（2.0V+25Ω）+ 输出 0.75V+1Ω 的回路电流
const LED_VOUT = 0.7545; // 导通时 out1 的电压
const OFF_PU_V = 4.99995; // 截止 + 10k 上拉：输出≈5V（上拉说了算）
const ON_PU_MA = 0.425; // 导通 + 10k 上拉的灌电流
const ON_PU_V = 0.7504;
const COM_GND_V = 1.5009; // COM 接地 + 截止 + 10k 上拉：续流二极管钳位
// 灌电流台里 in1 和负载电阻各接一个 vcc 符号：引擎把所有 vcc 并成一条母线（0.05Ω），
// 输入电流也在母线上压一点，期望值按共母线算（calc_model.py 第 9 组）
const HEAVY21_MA = 192.7; // 21Ω 拉到 5V
const HEAVY21_V = 0.9427; // ≈ 手册 VCE(sat) typ 0.95V @ 200mA
const MOTOR10_MA = 384.6; // 10Ω 绕组
const MOTOR10_V = 1.1346;

/** 期望值换算（LED 回路）：I = (5−2.0−0.75)/(470+25+1)，V_out = 0.75 + I×1 —— calc_model.py 同款 */
function viewOf(sim: CircuitSim, id: string): { on: boolean[]; sinkMa: number[] } {
  const v = sim.getStates()[id]?.view as { on?: boolean[]; sinkMa?: number[] } | undefined;
  return { on: v?.on ?? [], sinkMa: v?.sinkMa ?? [] };
}
function pinState(sim: CircuitSim, ref_: string): { voltage: number; current: number } {
  const st = sim.probeAll()[ref_.replace('.', ':')];
  return { voltage: st?.voltage ?? Number.NaN, current: st?.current ?? 0 };
}

/** 基本台：ULN2003 + 地，其余自己加 */
function bench(parts: PartInst[], wires: Wire[]): CircuitSim {
  const all = [part('uln2003', 'x1'), part('gnd', 'g1'), ...parts];
  const sim = new CircuitSim();
  const doc: CircuitDoc = { version: 1, parts: all, wires: [...wires, wire('x1.gnd', 'g1.gnd')] };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

describe('ULN2003 的元件定义（Q58，走插座）', () => {
  it('类型 id uln2003，中文名，归「逻辑芯片」栏，前缀 UL，16 个脚按 DIP 真实脚序', () => {
    const def = PART_DEFS['uln2003'];
    expect(def, '元件库里没有 ULN2003（插座还是空的？）').toBeDefined();
    expect(def.name).toBe('ULN2003 驱动阵列');
    expect(def.category).toBe('logic');
    expect(def.refPrefix).toBe('UL');
    expect(listParts().map((d) => d.type)).toContain('uln2003');
    // DIP-16 真实脚序：左列 1~7=IN1~IN7，8=GND，9=COM，右列从上到下 16~10=OUT1~OUT7
    expect(def.pins.map((p) => p.name)).toEqual([
      'in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7', 'gnd', 'com',
      'out1', 'out2', 'out3', 'out4', 'out5', 'out6', 'out7',
    ]);
    expect(def.pins.filter((p) => p.kind === 'input').length).toBe(7);
    expect(def.pins.filter((p) => p.kind === 'output').length).toBe(7);
    expect(def.pins.filter((p) => p.kind === 'power').map((p) => p.name)).toEqual(['gnd', 'com']);
    // 脚号写在引脚说明里，别让学生对着手册数
    expect(def.pins[0].description).toContain('1 脚');
    expect(def.pins[7].description).toContain('8 脚');
    expect(def.pins[8].description).toContain('9 脚');
    expect(def.pins[9].description).toContain('16 脚');
    expect(def.pins[15].description).toContain('10 脚');
  });

  it('画法：芯片名、引脚名都在，运行态按通道点亮小圆点', () => {
    const inst = { id: 't1', type: 'uln2003', x: 0, y: 0, props: {} } as never;
    const svg = PART_DEFS['uln2003'].svg(inst);
    for (const s of ['ULN2003', 'IN1', 'IN7', 'OUT1', 'OUT7', 'GND', 'COM', '7 路达林顿驱动']) {
      expect(svg).toContain(s);
    }
    const stateSvg = PART_DEFS['uln2003'].svgState?.(inst, { on: [true, false, false, false, false, false, false] });
    expect(stateSvg).toContain('#3ecf6e'); // 导通的通道亮绿色点
  });
});

describe('输入级：负载、门槛、通道开关（Q58）', () => {
  it('5V 硬驱动：输入电流 ≈0.91mA（OFF 段 7.7kΩ + 导通段），通道导通，其余 6 路不受影响', () => {
    const sim = bench([part('vcc', 'v1')], [wire('v1.vcc', 'x1.in1')]);
    expect(vOf(sim, 'x1.in1')).toBeCloseTo(IN_STIFF5_V, 2);
    expect(-pinState(sim, 'x1.in1').current).toBeCloseTo(IN_STIFF5_MA, 2);
    const on = viewOf(sim, 'x1').on;
    expect(on[0]).toBe(true);
    expect(on.slice(1)).toEqual([false, false, false, false, false, false]);
  });

  it('门槛 ≈2V：1k 分压 40% 档（引脚 1.94V）不通，45% 档（2.18V）通', () => {
    // 40% 档：rTop=600（VCC→中点）、rBot=400（中点→GND），Vth=2.0V、Rth=240Ω
    const off = bench(
      [part('vcc', 'v1'), part('resistor', 'r1', { resistance: 600 }), part('resistor', 'r2', { resistance: 400 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'r2.a'), wire('r2.a', 'x1.in1'), wire('r2.b', 'g1.gnd')],
    );
    expect(vOf(off, 'x1.in1')).toBeCloseTo(POT40_V, 2);
    expect(viewOf(off, 'x1').on[0]).toBe(false);
    // 45% 档：rTop=550、rBot=450，Vth=2.25V、Rth=247.5Ω
    const on = bench(
      [part('vcc', 'v1'), part('resistor', 'r1', { resistance: 550 }), part('resistor', 'r2', { resistance: 450 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'r2.a'), wire('r2.a', 'x1.in1'), wire('r2.b', 'g1.gnd')],
    );
    expect(vOf(on, 'x1.in1')).toBeCloseTo(POT45_V, 2);
    expect(viewOf(on, 'x1').on[0]).toBe(true);
  });

  it('7 路各自独立：7 个输入全接高，7 路全导通', () => {
    const sim = bench(
      [part('vcc', 'v1')],
      ['in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7'].map((p) => wire('v1.vcc', `x1.${p}`)),
    );
    expect(viewOf(sim, 'x1').on).toEqual([true, true, true, true, true, true, true]);
  });
});

describe('51 直驱（这个元件最要紧的考点，Q58）', () => {
  it('准双向口（10kΩ 上拉）直驱 in1：引脚掉到 ≈2.13V、输入电流 ≈0.29mA，够 2V 门槛，通道照常通', () => {
    const sim = bench([part('stc89c52rc', 'u1')], [wire('u1.P10', 'x1.in1')]);
    expect(vOf(sim, 'u1.P10')).toBeCloseTo(MCU_P1_V, 2);
    expect(-pinState(sim, 'x1.in1').current).toBeCloseTo(MCU_P1_MA, 2);
    expect(viewOf(sim, 'x1').on[0]).toBe(true);
    // 程序把 P1 清 0（30Ω 下拉）：通道断开
    writePort(sim, 'u1', 1, 0x00, msToCycles(10));
    expect(viewOf(sim, 'x1').on[0]).toBe(false);
    // P1 = 0x7F：只有 P1.0 接了 in1，但 in2~in7 悬空会被各自的口线拉高吗——不会，没接线
    // 这里改成把 7 路全接上，写 0x7F 验「7 路各自输入高 → 输出低」
  });

  it('P0 开漏直驱不行：P0.0（锁存 1 = 开漏）接 in2，通道不通——P0 要加上拉', () => {
    const sim = bench(
      [part('stc89c52rc', 'u1')],
      [wire('u1.P10', 'x1.in1'), wire('u1.P00', 'x1.in2')],
    );
    expect(viewOf(sim, 'x1').on[0]).toBe(true); // P1.0 准双向口：通
    expect(viewOf(sim, 'x1').on[1]).toBe(false); // P0.0 开漏：不通
    expect(vOf(sim, 'u1.P00')).toBeLessThan(0.01); // 引脚几乎没有电压
  });

  it('P1 写 0x7F：接了的 7 路全部「输入高 → 输出低」', () => {
    const sim = bench(
      [part('stc89c52rc', 'u1')],
      [1, 2, 3, 4, 5, 6, 7].map((b) => wire(`u1.P1${b - 1}`, `x1.in${b}`)),
    );
    writePort(sim, 'u1', 1, 0x7f, msToCycles(10));
    expect(viewOf(sim, 'x1').on).toEqual([true, true, true, true, true, true, true]);
    writePort(sim, 'u1', 1, 0x40, msToCycles(20));
    expect(viewOf(sim, 'x1').on).toEqual([false, false, false, false, false, false, true]);
  });
});

describe('输出级：只能拉低，灌电流点亮负载（Q58）', () => {
  it('LED 低电平亮：VCC→470Ω→LED→OUT1，通道导通时 ≈4.5mA、OUT1 ≈0.75V', () => {
    const sim = bench(
      [
        part('vcc', 'v1'),
        part('resistor', 'r1', { resistance: 470 }),
        part('led', 'd1', { color: 'red' }),
        part('vcc', 'v2'),
      ],
      [wire('v2.vcc', 'x1.in1'), wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'x1.out1')],
    );
    const led = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(led.on).toBe(true);
    expect(led.current).toBeCloseTo(LED_MA, 1);
    expect(vOf(sim, 'x1.out1')).toBeCloseTo(LED_VOUT, 2);
  });

  it('输入低 → 输出不被拉高：10k 上拉把 OUT1 拉到 ≈5V，芯片自己不吸不放', () => {
    const sim = bench([part('vcc', 'v1'), part('resistor', 'r1', { resistance: 10000 })], [
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'x1.out1'),
    ]);
    expect(vOf(sim, 'x1.out1')).toBeGreaterThan(4.99);
    expect(Math.abs(pinState(sim, 'x1.out1').current)).toBeLessThan(0.001);
    expect(viewOf(sim, 'x1').on[0]).toBe(false);
  });

  it('导通 + 10k 上拉：OUT1 ≈0.75V、灌 ≈0.42mA（上拉电流全进芯片）', () => {
    const sim = bench([part('vcc', 'v1'), part('vcc', 'v2'), part('resistor', 'r1', { resistance: 10000 })], [
      wire('v2.vcc', 'x1.in1'),
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'x1.out1'),
    ]);
    expect(vOf(sim, 'x1.out1')).toBeCloseTo(ON_PU_V, 2);
    expect(-pinState(sim, 'x1.out1').current).toBeCloseTo(ON_PU_MA, 2);
  });

  it('灌电流跟得上手册的饱和特性：21Ω ≈192mA/0.94V（手册 0.95V@200mA），10Ω ≈383mA/1.13V', () => {
    const sim21 = bench([part('vcc', 'v1'), part('vcc', 'v2'), part('resistor', 'r1', { resistance: 21 })], [
      wire('v2.vcc', 'x1.in1'),
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'x1.out1'),
    ]);
    expect(vOf(sim21, 'x1.out1')).toBeCloseTo(HEAVY21_V, 2);
    expect(-pinState(sim21, 'x1.out1').current).toBeCloseTo(HEAVY21_MA, 0);
    const sim10 = bench([part('vcc', 'v1'), part('vcc', 'v2'), part('resistor', 'r1', { resistance: 10 })], [
      wire('v2.vcc', 'x1.in1'),
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'x1.out1'),
    ]);
    expect(vOf(sim10, 'x1.out1')).toBeCloseTo(MOTOR10_V, 2);
    expect(-pinState(sim10, 'x1.out1').current).toBeCloseTo(MOTOR10_MA, 0);
  });

  it('单路超 500mA（手册连续上限）会报诊断', () => {
    const sim = bench([part('vcc', 'v1'), part('vcc', 'v2'), part('resistor', 'r1', { resistance: 4.7 })], [
      wire('v2.vcc', 'x1.in1'),
      wire('v1.vcc', 'r1.a'),
      wire('r1.b', 'x1.out1'),
    ]);
    expect(-pinState(sim, 'x1.out1').current).toBeGreaterThan(500);
    expect(sim.getIssues().some((i) => i.message.includes('500mA'))).toBe(true);
  });
});

describe('COM 续流二极管（Q58）', () => {
  it('COM 接地（错误接法）+ 输出截止 + 10k 上拉：输出被钳到 ≈1.5V，抬不起来', () => {
    const sim = bench(
      [part('vcc', 'v1'), part('resistor', 'r1', { resistance: 10000 })],
      [wire('x1.com', 'g1.gnd'), wire('v1.vcc', 'r1.a'), wire('r1.b', 'x1.out1')],
    );
    expect(vOf(sim, 'x1.out1')).toBeCloseTo(COM_GND_V, 2);
    expect(viewOf(sim, 'x1').on[0]).toBe(false);
  });

  it('COM 接 VCC（正常接法）：通道导通点 LED 时钳位不掺和，COM 脚电流为 0', () => {
    const sim = bench(
      [
        part('vcc', 'v1'),
        part('resistor', 'r1', { resistance: 470 }),
        part('led', 'd1', { color: 'red' }),
        part('vcc', 'v2'),
      ],
      [
        wire('x1.com', 'v1.vcc'),
        wire('v2.vcc', 'x1.in1'),
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'd1.a'),
        wire('d1.k', 'x1.out1'),
      ],
    );
    const led = sim.getStates()['d1'].view as { on: boolean };
    expect(led.on).toBe(true);
    expect(vOf(sim, 'x1.out1')).toBeCloseTo(LED_VOUT, 2);
    expect(Math.abs(pinState(sim, 'x1.com').current)).toBeLessThan(0.001);
  });
});

describe('直流电机和 GND（Q58）', () => {
  it('电机（+ 接 VCC、− 接 OUT1）：通道断开时两端压差≈0 不转，导通时 ≈4.25V 转起来', () => {
    const on = bench(
      [part('vcc', 'v1'), part('vcc', 'v2'), part('dcmotor', 'm1')],
      [wire('v2.vcc', 'x1.in1'), wire('v1.vcc', 'm1.+'), wire('m1.-', 'x1.out1')],
    );
    on.advance(msToCycles(100));
    const motorOn = on.getStates()['m1'].view as { speed: number };
    expect(vOf(on, 'x1.out1')).toBeCloseTo(0.7500, 2);
    expect(motorOn.speed).toBeGreaterThan(0.5);
    const off = bench(
      [part('vcc', 'v1'), part('dcmotor', 'm1')],
      [wire('v1.vcc', 'm1.+'), wire('m1.-', 'x1.out1')],
    );
    off.advance(msToCycles(100));
    const motorOff = off.getStates()['m1'].view as { speed: number };
    expect(vOf(off, 'x1.out1')).toBeGreaterThan(4.99); // 悬空被电机的 100k 输入拉向 5V
    expect(motorOff.speed).toBeLessThan(0.05);
  });

  it('GND（8 脚）不接线：整片不工作（通道不通）+ 诊断提醒', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('uln2003', 'x1'), part('vcc', 'v1')],
      wires: [wire('v1.vcc', 'x1.in1')],
    };
    sim.load(doc);
    sim.start(CLK);
    expect(viewOf(sim, 'x1').on[0]).toBe(false);
    expect(sim.getIssues().some((i) => i.message.includes('GND'))).toBe(true);
  });
});
