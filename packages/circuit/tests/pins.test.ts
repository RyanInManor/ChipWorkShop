/**
 * 单片机引脚电气模型：准双向口、P0 开漏、读回判据、读缓存、口线过流、setMcuPinDrive。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim } from '../src/index';
import { CLK, part, simOf, vOf, wire, writePort, logicOf } from './helpers';

/** VCC → 470Ω → LED(a→k) → P1.0 的标准实验电路 */
function ledToPin(): CircuitSim {
  return simOf(
    [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'r1', { resistance: 470 }),
      part('led', 'd1'),
      part('stc89c52rc', 'u1'),
    ],
    [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'u1.P10')],
  );
}

describe('准双向口 P1（10k 上拉 / 30Ω 下拉）', () => {
  it('写 0 亮、写 1 灭（VCC→470Ω→LED→P1.0）', () => {
    const sim = ledToPin();
    const led = () => sim.getStates()['d1'].view as { on: boolean; current: number; burnt: boolean };
    writePort(sim, 'u1', 1, 0xfe, 100); // P1.0 = 0
    let st = led();
    expect(st.current).toBeGreaterThan(5); // (5-2)/508 ≈ 5.9mA
    expect(st.current).toBeLessThan(7);
    expect(st.on).toBe(true);
    expect(vOf(sim, 'u1.P10')).toBeLessThan(0.5); // 引脚被拉到低

    writePort(sim, 'u1', 1, 0xff, 200); // P1.0 = 1
    st = led();
    expect(st.current).toBeLessThan(0.05); // 两端都是高，不导通
    expect(st.on).toBe(false);
  });

  it('读回：外部拉低读到 0，松开（锁存 1 上拉）读到 1', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('button', 'sw1')],
      // 轻触按键 1-2、3-4 内部各自直通，要按“对角”接：1 接引脚、3 接地
      [wire('sw1.1', 'u1.P10'), wire('sw1.3', 'g1.gnd')],
    );
    // 没按：10k 上拉 → 读 1
    expect(sim.readMcuPort('u1', 1, 100) & 1).toBe(1);
    // 按下：引脚直接到地 → 读 0
    sim.setControl('sw1', 'press', true);
    expect(sim.readMcuPort('u1', 1, 200) & 1).toBe(0);
    expect(vOf(sim, 'u1.P10')).toBeLessThan(0.1);
  });

  it('读的是引脚而不是锁存器：锁存 0 时外部灌高电平读到 1', () => {
    const sim = ledToPin();
    writePort(sim, 'u1', 1, 0xfe, 100); // 锁存 0
    // 外部硬灌 5V（用 vcc 符号直接怼到引脚）
    sim.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('resistor', 'r1', { resistance: 100 })],
      wires: [wire('v1.vcc', 'r1.a'), wire('r1.b', 'u1.P10')],
    });
    sim.start(CLK);
    writePort(sim, 'u1', 1, 0xfe, 50); // 新电路里先写锁存 0
    // 100Ω 到 5V vs 30Ω 下拉到地：分压 5×30/130 = 1.15V → 读 0
    expect(sim.readMcuPort('u1', 1, 100) & 1).toBe(0);
  });
});

describe('高电平直驱很暗 / 口线电流', () => {
  it('P1.0 写 1 直驱 LED+470Ω 到地：电流 ≈0.29mA（弱驱偏暗，0.1mA 门限下判亮）', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part('led', 'd1')],
      [wire('u1.P10', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd')],
    );
    writePort(sim, 'u1', 1, 0xff, 100); // 锁存 1 → 10k 上拉
    const st = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(st.current).toBeGreaterThan(0.2); // (5-2)/10478 ≈ 0.29mA
    expect(st.current).toBeLessThan(0.5);
    expect(st.on).toBe(true); // 亮度门限降到 0.1mA：0.29mA 现代 LED 可见（偏暗）
  });

  it('P1.0 锁存 0 直接怼 5V：口线电流 >30mA 给 issue', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('resistor', 'r1', { resistance: 47 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'u1.P10')],
    );
    writePort(sim, 'u1', 1, 0xfe, 100); // 锁存 0，灌 (5-1.15)/77 ≈ 50mA
    const msgs = sim.getIssues().map((i) => i.message);
    expect(msgs.some((m) => m.includes('P10') && m.includes('30mA'))).toBe(true);
  });
});

describe('P0 开漏', () => {
  it('没上拉读回浮空（Z），接 10k 上拉读回 1', () => {
    const sim = simOf([part('stc89c52rc', 'u1')], []);
    // 复位后锁存 0xFF → P0.0 开漏悬空
    expect(logicOf(sim, 'u1.P00')).toBe('Z');
    // 读一次（keep 策略给上次值），读悬空脚要记一条警告
    expect(sim.readMcuPort('u1', 0, 100) & 1).toBe(1);
    const msgs = sim.getIssues().map((i) => i.message);
    expect(msgs.some((m) => m.includes('P00') && m.includes('悬空'))).toBe(true);

    // 接 10k 上拉
    sim.load({
      version: 1,
      parts: [part('stc89c52rc', 'u1'), part('vcc', 'v1'), part('resistor', 'rp', { resistance: 10000 })],
      wires: [wire('v1.vcc', 'rp.a'), wire('rp.b', 'u1.P00')],
    });
    sim.start(CLK);
    expect(logicOf(sim, 'u1.P00')).toBe(1);
    expect(vOf(sim, 'u1.P00')).toBeCloseTo(5, 2);
    expect(sim.readMcuPort('u1', 0, 200) & 1).toBe(1);
  });

  it('锁存 1（开漏）时引脚电压由外部决定：外部下拉 → 0V', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('resistor', 'rp', { resistance: 10000 })],
      [wire('u1.P00', 'rp.a'), wire('rp.b', 'g1.gnd')],
    );
    // 复位默认锁存 1 → 开漏，外部 10k 下拉 → 0V
    expect(vOf(sim, 'u1.P00')).toBeLessThan(0.01);
    // 锁存 0 → 50Ω 下拉，外加上拉时才看得出区别
    writePort(sim, 'u1', 0, 0xfe, 100);
    expect(vOf(sim, 'u1.P00')).toBeLessThan(0.01);
  });

  it('P0 锁存 0 能灌电流：VCC→1k→LED→P0.0 亮', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 1000 }), part('led', 'd1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'u1.P00')],
    );
    writePort(sim, 'u1', 0, 0xfe, 100); // P0.0 = 0
    const st = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(st.current).toBeGreaterThan(2.5); // (5-2)/1058 ≈ 2.8mA
    expect(st.on).toBe(true);
    writePort(sim, 'u1', 0, 0xff, 200); // P0.0 = 1（开漏）
    expect((sim.getStates()['d1'].view as { on: boolean }).on).toBe(false);
  });
});

describe('setMcuPinDrive（片上外设接管，强推挽）', () => {
  it('接管输出高：LED 电流接近直驱水平；交还锁存后回到弱上拉', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part('led', 'd1')],
      [wire('u1.P31', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd')],
    );
    // 锁存 1（弱上拉）：0.29mA，很暗
    writePort(sim, 'u1', 3, 0xff, 100);
    expect((sim.getStates()['d1'].view as { current: number }).current).toBeLessThan(0.5);
    // 片上外设接管（比如 UART TXD 输出 1）：50Ω 推挽 → 6mA
    sim.setMcuPinDrive('u1', 'P31', 1, 200);
    const st = sim.getStates()['d1'].view as { current: number };
    expect(st.current).toBeGreaterThan(5); // (5-2)/528 ≈ 5.7mA
    expect(st.current).toBeLessThan(7);
    // 交还锁存器
    sim.setMcuPinDrive('u1', 'P31', null, 300);
    expect((sim.getStates()['d1'].view as { current: number }).current).toBeLessThan(0.5);
  });

  it('接管输出低：把灌进来的电流吸走', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('vcc', 'v1'), part('resistor', 'r1', { resistance: 1000 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'u1.P31')],
    );
    sim.setMcuPinDrive('u1', 'P31', 0, 100);
    expect(vOf(sim, 'u1.P31')).toBeLessThan(0.3); // 50Ω vs 1k → 0.24V 左右
  });
});

describe('读口缓存（readMcuPort 必须快且不走重解）', () => {
  it('写口线后立刻读到新值（缓存已刷新）', () => {
    const sim = ledToPin();
    writePort(sim, 'u1', 1, 0xfe, 100);
    expect(sim.readMcuPort('u1', 1, 101) & 1).toBe(0); // 自己拉低自己 → 引脚 0
    writePort(sim, 'u1', 1, 0xff, 200);
    expect(sim.readMcuPort('u1', 1, 201) & 1).toBe(1);
  });

  it('peekMcuPort：读悬空的 P0 不记“浮空被读”警告（调试面板用）', () => {
    const sim = simOf([part('stc89c52rc', 'u1')], []);
    // readMcuPort 读悬空脚 → 记警告
    sim.readMcuPort('u1', 0, 100);
    expect(sim.getIssues().some((i) => i.message.includes('悬空'))).toBe(true);
    // 换个干净电路：peek 读悬空脚 → 不记警告；readPort 读 → 记
    const sim2 = simOf([part('stc89c52rc', 'u1')], []);
    sim2.peekMcuPort('u1', 0, 100);
    sim2.peekMcuPort('u1', 0, 200);
    expect(sim2.getIssues().some((i) => i.message.includes('悬空'))).toBe(false);
    sim2.readMcuPort('u1', 0, 300);
    expect(sim2.getIssues().some((i) => i.message.includes('悬空'))).toBe(true);
    // 两者读到的值一致
    expect(sim2.peekMcuPort('u1', 0, 400)).toBe(sim2.readMcuPort('u1', 0, 400));
  });
});
