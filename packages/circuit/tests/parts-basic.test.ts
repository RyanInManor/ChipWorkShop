/**
 * 基础元件：NPN 驱动 LED、PNP 做共阳位选、电位器、拨动开关、拨码开关。
 */
import { describe, expect, it } from 'vitest';
import { simOf, part, wire, writePort, vOf } from './helpers';

describe('NPN 三极管驱动 LED', () => {
  it('基极给高 → 饱和导通，LED 亮；给低 → 灭', () => {
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('resistor', 'rb', { resistance: 1000 }),
        part('resistor', 'rc', { resistance: 470 }),
        part('led', 'd1'),
        part('npn', 'q1', { beta: 100 }),
      ],
      [
        wire('u1.P10', 'rb.a'),
        wire('rb.b', 'q1.b'),
        wire('q1.e', 'g1.gnd'),
        wire('v1.vcc', 'rc.a'),
        wire('rc.b', 'd1.a'),
        wire('d1.k', 'q1.c'),
      ],
    );
    const led = () => sim.getStates()['d1'].view as { on: boolean; current: number };
    const q = () => sim.getStates()['q1'].view as { mode: string };

    writePort(sim, 'u1', 1, 0xff, 100); // 基极 1（10k 上拉 + 1k → Ib ≈ 0.39mA）
    expect(q().mode).toBe('sat'); // Ib×β=39mA >> LED 要的 6mA → 饱和
    const st = led();
    expect(st.current).toBeGreaterThan(5); // (5-2-0.2)/478 ≈ 5.9mA
    expect(st.on).toBe(true);

    writePort(sim, 'u1', 1, 0xfe, 200); // 基极 0
    expect(led().on).toBe(false);
    expect(q().mode).toBe('off');
  });

  it('NPN 不接基极电阻时 be 结导通压降约 0.7V', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('npn', 'q1'), part('resistor', 'rb', { resistance: 4700 })],
      [wire('u1.P10', 'rb.a'), wire('rb.b', 'q1.b'), wire('q1.e', 'g1.gnd')],
    );
    writePort(sim, 'u1', 1, 0xff, 100);
    const vbe = vOf(sim, 'q1.b') - vOf(sim, 'q1.e');
    expect(vbe).toBeGreaterThan(0.6);
    expect(vbe).toBeLessThan(0.85);
  });
});

describe('PNP 三极管做共阳数码管位选', () => {
  it('基极给低 → 导通给 com 供电；给高 → 断开', () => {
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('resistor', 'rb', { resistance: 1000 }),
        part('pnp', 'q1', { beta: 100 }),
        part('sevenseg1', 'ds1', { common: 'anode' }),
        part('resistor', 'ra', { resistance: 470 }),
      ],
      [
        wire('v1.vcc', 'q1.e'),
        wire('u1.P20', 'rb.a'),
        wire('rb.b', 'q1.b'),
        wire('q1.c', 'ds1.com'),
        wire('ds1.a', 'ra.a'),
        wire('ra.b', 'u1.P10'),
      ],
    );
    const seg = () => (sim.getStates()['ds1'].view as { segments: boolean[] }).segments[0];

    // P2.0 = 0 → PNP 导通；P1.0 = 0 → a 段亮
    writePort(sim, 'u1', 2, 0xfe, 100);
    writePort(sim, 'u1', 1, 0xfe, 110);
    expect(seg()).toBe(true);
    const comV = vOf(sim, 'ds1.com');
    expect(comV).toBeGreaterThan(4.5); // 饱和压降小，com ≈ VCC-0.2

    // P2.0 = 1 → PNP 关断，段灭；com 没了供电来源，悬空（NaN）或接近 0
    writePort(sim, 'u1', 2, 0xff, 200);
    expect(seg()).toBe(false);
    const comOff = vOf(sim, 'ds1.com');
    expect(Number.isNaN(comOff) || comOff < 1).toBe(true);
  });
});

describe('电位器', () => {
  it('中间位置 w = 2.5V；拖到 a 端 = VCC', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('pot', 'rp1', { resistance: 10000 })],
      [wire('v1.vcc', 'rp1.a'), wire('rp1.b', 'g1.gnd')],
    );
    expect(vOf(sim, 'rp1.w')).toBeCloseTo(2.5, 2);
    const view = () => (sim.getStates()['rp1'].view as { ratio: number }).ratio;
    expect(view()).toBeCloseTo(0.5, 5);

    sim.setControl('rp1', 'drag', 0); // 滑到 a 端
    expect(view()).toBe(0);
    expect(vOf(sim, 'rp1.w')).toBeCloseTo(5, 2);

    sim.setControl('rp1', 'drag', 1); // 滑到 b 端
    expect(vOf(sim, 'rp1.w')).toBeCloseTo(0, 2);
  });
});

describe('拨动开关 sw3', () => {
  it('公共端 2：拨到一边 1-2 通，另一边 2-3 通', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('sw3', 'sw1')],
      [wire('sw1.2', 'g1.gnd'), wire('sw1.1', 'u1.P10'), wire('sw1.3', 'u1.P11')],
    );
    // 初始位置 0：1-2 通 → P10 读 0，P11 读 1
    expect(sim.readMcuPort('u1', 1, 100) & 1).toBe(0);
    expect(sim.readMcuPort('u1', 1, 100) & 2).toBe(2);
    // 拨过去：2-3 通
    sim.setControl('sw1', 'toggle', 0);
    expect(sim.readMcuPort('u1', 1, 200) & 1).toBe(1);
    expect(sim.readMcuPort('u1', 1, 200) & 2).toBe(0);
    // 再拨回来
    sim.setControl('sw1', 'toggle', 0);
    expect(sim.readMcuPort('u1', 1, 300) & 1).toBe(0);
  });
});

describe('4 位拨码开关 dip4', () => {
  it('第 i 位接通脚 i 和脚 i+4', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('dip4', 'sw1')],
      [wire('sw1.1', 'g1.gnd'), wire('sw1.5', 'u1.P10'), wire('sw1.2', 'g1.gnd'), wire('sw1.6', 'u1.P11')],
    );
    // 全 OFF：P10、P11 都读 1（上拉）
    expect(sim.readMcuPort('u1', 1, 100) & 3).toBe(3);
    // 打开第 1 位（脚1-脚5）→ P10 读 0
    sim.setControl('sw1', 'bit:0', true);
    expect(sim.readMcuPort('u1', 1, 200) & 1).toBe(0);
    expect(sim.readMcuPort('u1', 1, 200) & 2).toBe(2);
    // 打开第 2 位
    sim.setControl('sw1', 'bit:1', true);
    expect(sim.readMcuPort('u1', 1, 300) & 3).toBe(0);
    // 关掉第 1 位
    sim.setControl('sw1', 'bit:0', false);
    expect(sim.readMcuPort('u1', 1, 400) & 1).toBe(1);
    expect(sim.readMcuPort('u1', 1, 400) & 2).toBe(0);
    const view = sim.getStates()['sw1'].view as { positions: boolean[] };
    expect(view.positions).toEqual([false, true, false, false]);
  });
});
