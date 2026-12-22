/**
 * Q38「介绍 × 实现」对不上的六条修法（2026-12-18）：
 *  1. MCU 的「晶振频率」元件参数是死参数 → 删掉 propDef（时钟只跟工程级设置走）；
 *  2. dip4 的「上电默认合上」（props.on）没有面板入口 → 加 on1~on4 勾选（老的 on 字符串照认）；
 *  3. 步进电机的 IN1~IN4 指示灯从不变化 → view 带出每个输入脚电平，灯跟着亮灭；
 *  4. 舵机并不要求 50Hz（只看脉宽）→ 用一条慢刷新也能转的测试把放宽记下来（配合介绍改口）；
 *  5. LCD1602 的 A/K 背光脚没有电气模型 → 一只 Vf≈4V 的二极管（两颗 LED 串联）+ 100Ω，
 *     亮不亮、耗多少电流都看得见；接反不导通。
 *  6. 直流电机介绍与行为一致 → 纯文字，不改实现（这条没有电路测试，见 app/tests/q38-help-copy.test.ts）。
 */
import { describe, expect, it } from 'vitest';
import { listParts } from '../src/index';
import { simOf, part, wire, writePort, msToCycles, usToCycles, vOf } from './helpers';

describe('Q38-1 MCU 晶振频率死参数', () => {
  it('元件定义里不再有「晶振频率」参数（顶栏已经有晶振选择）', () => {
    const def = listParts().find((d) => d.type === 'stc89c52rc');
    expect(def).toBeTruthy();
    expect(def!.propDefs.some((p) => p.key === 'clockHz')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(def!.defaultProps, 'clockHz')).toBe(false);
  });

  it('旧工程里 MCU 带着 clockHz 属性（内置例程就是这么存的）装载、仿真都不报错', () => {
    const sim = simOf([part('gnd', 'g1'), part('stc89c52rc', 'u1', { clockHz: 12000000, showPower: true })], []);
    expect(sim.getStates()['u1']).toBeTruthy();
    writePort(sim, 'u1', 1, 0xfe, 100);
    expect(vOf(sim, 'u1.P10')).toBeLessThan(0.8); // 写 0 = 强下拉
  });
});

describe('Q38-2 拨码开关上电默认合上（面板可设）', () => {
  /** vcc → 1kΩ → 脚1；脚5 → 100kΩ 弱下拉到地。第 1 位合上时几乎没电流（只走 100k），
   *  脚1/脚5 都 ≈5V；断开时脚5 被 100k 拉到 0V */
  function build(props?: Record<string, string | number | boolean>) {
    return simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'r1', { resistance: 1000 }),
        part('resistor', 'r2', { resistance: 100000 }),
        part('dip4', 'sw1', props),
      ],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'sw1.1'), wire('sw1.5', 'r2.a'), wire('r2.b', 'g1.gnd')],
    );
  }

  it('新参数 on1：上电第 1 位就是合上的，脚 5 量到 ≈5V；view.positions 同步', () => {
    const sim = build({ on1: true });
    expect(vOf(sim, 'sw1.5')).toBeGreaterThan(4.5);
    const view = sim.getStates()['sw1'].view as { positions?: boolean[] };
    expect(view.positions).toEqual([true, false, false, false]);
  });

  it('没勾的位仍是断开的：on3 只合第 3 位（脚 5 = 0V）', () => {
    const sim = build({ on3: true });
    expect(vOf(sim, 'sw1.5')).toBeLessThan(0.05);
    const view = sim.getStates()['sw1'].view as { positions?: boolean[] };
    expect(view.positions).toEqual([false, false, true, false]);
  });

  it('内置例程的老写法 props.on = "1,3" 照样认（兼容旧工程）', () => {
    const sim = build({ on: '1,3' });
    const view = sim.getStates()['sw1'].view as { positions?: boolean[] };
    expect(view.positions).toEqual([true, false, true, false]);
  });
});

describe('Q38-3 步进电机 IN1~IN4 指示灯', () => {
  function build() {
    return simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('stepper28byj48', 'st1')],
      [
        wire('st1.in1', 'u1.P10'),
        wire('st1.in2', 'u1.P11'),
        wire('st1.in3', 'u1.P12'),
        wire('st1.in4', 'u1.P13'),
      ],
    );
  }

  it('view 带出每个输入脚的电平：P1 = 0xf1 → 只有 IN1 亮', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xf1, 100);
    const view = sim.getStates()['st1'].view as { levels?: boolean[] };
    expect(view.levels).toEqual([true, false, false, false]);
  });

  it('八拍走一步后灯换着亮；全部写 1 → 四颗全亮', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xf3, 100); // IN1、IN2
    let view = sim.getStates()['st1'].view as { levels?: boolean[] };
    expect(view.levels).toEqual([true, true, false, false]);
    writePort(sim, 'u1', 1, 0xff, 150);
    view = sim.getStates()['st1'].view as { levels?: boolean[] };
    expect(view.levels).toEqual([true, true, true, true]);
  });

  it('状态层把亮的那几颗画出来（点别人的灯颜色），灭的不画（静态层本来就是暗的）', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xf1, 100);
    const view = sim.getStates()['st1'].view;
    const def = listParts().find((d) => d.type === 'stepper28byj48')!;
    const html = def.svgState!(part('stepper28byj48', 'st1'), view);
    expect(html).toContain('ff5240'); // 亮灯色（照 74HC595 输出灯的画法）
    // 只亮 1 颗：亮灯圆心只出现一次
    expect((html.match(/fill="#ff5240"/g) ?? []).length).toBe(1);
    const htmlOff = def.svgState!(part('stepper28byj48', 'st1'), { angle: 0, levels: [false, false, false, false] });
    expect(htmlOff).not.toContain('ff5240');
  });
});

describe('Q38-4 舵机刷新频率不限（介绍改口的依据）', () => {
  function build() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('servo', 'sg1')],
      [wire('sg1.signal', 'u1.P10'), wire('sg1.vcc', 'v1.vcc'), wire('sg1.gnd', 'g1.gnd')],
    );
  }

  it('20Hz 刷新（周期 50ms）、脉宽 1.5ms → 照样转到 90°', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xfe, 100); // 先到低，第一个上升沿才有起点
    let t = 110;
    for (let i = 0; i < 3; i++) {
      const high = usToCycles(1500);
      writePort(sim, 'u1', 1, 0xff, t);
      writePort(sim, 'u1', 1, 0xfe, t + high);
      t += high + msToCycles(48.5);
    }
    expect((sim.getStates()['sg1'].view as { targetAngle: number }).targetAngle).toBe(90);
  });
});

describe('Q38-5 LCD1602 背光电气模型', () => {
  /** 和内置 LCD 例程一样的接法：5V → 100Ω → A；K → 地 */
  function buildBacklight() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 100 }), part('lcd1602', 'lcd1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'lcd1.a'), wire('lcd1.k', 'g1.gnd')],
    );
  }

  it('照课本接好：背光亮（view.backlight = true），电流约 5mA，电流从 A 进 K 出', () => {
    const sim = buildBacklight();
    const view = sim.getStates()['lcd1'].view as { backlight?: boolean; backlightMa?: number };
    expect(view.backlight).toBe(true);
    expect(view.backlightMa).toBeGreaterThan(3);
    expect(view.backlightMa).toBeLessThan(8);
    const probe = sim.probeAll();
    expect(probe['lcd1:a'].current).toBeLessThan(-1); // 电流流进元件（负 = 流入）
    expect(probe['lcd1:k'].current).toBeGreaterThan(1);
  });

  it('直接 A → 5V、K → 地（忘了串电阻）：按模型里的模块内阻约 10mA，照样亮', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('lcd1602', 'lcd1')],
      [wire('v1.vcc', 'lcd1.a'), wire('lcd1.k', 'g1.gnd')],
    );
    const view = sim.getStates()['lcd1'].view as { backlight?: boolean; backlightMa?: number };
    expect(view.backlight).toBe(true);
    expect(view.backlightMa).toBeGreaterThan(5);
    expect(view.backlightMa).toBeLessThan(20);
  });

  it('A / K 接反不导通：背光不亮、没有电流', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 100 }), part('lcd1602', 'lcd1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'lcd1.k'), wire('lcd1.a', 'g1.gnd')],
    );
    const view = sim.getStates()['lcd1'].view as { backlight?: boolean; backlightMa?: number };
    expect(view.backlight).toBe(false);
    expect(view.backlightMa ?? 0).toBeLessThan(0.1);
  });

  it('A / K 悬空：背光不亮（和以前一样，屏幕照常显示）', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('lcd1602', 'lcd1')],
      [wire('v1.vcc', 'lcd1.vdd'), wire('lcd1.vss', 'g1.gnd')],
    );
    const view = sim.getStates()['lcd1'].view as { backlight?: boolean; powered?: boolean };
    expect(view.backlight).toBe(false);
    expect(view.powered).toBe(true); // 屏幕逻辑供电照常，不背光影响的
  });
});
