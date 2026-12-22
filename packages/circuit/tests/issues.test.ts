/**
 * 诊断（getIssues）：LED 烧毁、电源短路、没串电阻、LCD 没电、浮空警告、振荡告警。
 */
import { describe, expect, it } from 'vitest';
import { simOf, part, simOf as build, wire, writePort } from './helpers';

function msgs(sim: ReturnType<typeof build>): string[] {
  return sim.getIssues().map((i) => i.message);
}

describe('LED 诊断', () => {
  it('直接接 5V-GND 没电阻：烧毁（error），点开始仿真后复位', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('led', 'd1')],
      [wire('v1.vcc', 'd1.a'), wire('d1.k', 'g1.gnd')],
    );
    const st = sim.getStates()['d1'].view as { burnt: boolean; on: boolean };
    expect(st.burnt).toBe(true);
    const issues = sim.getIssues();
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('烧毁'))).toBe(true);
    // 重新开始仿真 → 复位，但马上又烧（电路没变）
    sim.start(11059200);
    expect((sim.getStates()['d1'].view as { burnt: boolean }).burnt).toBe(true);
  });

  it('串了 100Ω：电流偏大给 warning（没串限流电阻），但不算烧', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 100 }), part('led', 'd1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd')],
    );
    const st = sim.getStates()['d1'].view as { burnt: boolean };
    expect(st.burnt).toBe(false);
    expect(msgs(sim).some((m) => m.includes('限流电阻'))).toBe(true);
    // 正常 470Ω：没有任何 LED 诊断
    const good = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part('led', 'd1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd')],
    );
    expect(msgs(good).some((m) => m.includes('LED'))).toBe(false);
  });
});

describe('电源对地短路', () => {
  it('VCC 直接连 GND：error（电流远超 200mA）', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1')],
      [wire('v1.vcc', 'g1.gnd')],
    );
    const issues = sim.getIssues();
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('短路'))).toBe(true);
  });

  it('正常供电没有短路诊断', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 1000 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'g1.gnd')],
    );
    expect(msgs(sim).some((m) => m.includes('短路'))).toBe(false);
  });
});

describe('结构问题', () => {
  it('导线接到不存在的引脚：error', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('resistor', 'r1')],
      [wire('r1.a', 'g1.gnd'), wire('r1.b', 'u9.P99')],
    );
    expect(msgs(sim).some((m) => m.includes('不存在的引脚'))).toBe(true);
  });

  it('未知元件类型：error', () => {
    const sim = simOf([part('npn5551x', 'q9')], []);
    expect(msgs(sim).some((m) => m.includes('不认识的元件类型'))).toBe(true);
  });
});

describe('LCD 诊断', () => {
  it('vdd 没接电源：error 提示不显示', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('lcd1602', 'lcd1')],
      [wire('lcd1.vss', 'u1.P10')],
    );
    expect(msgs(sim).some((m) => m.includes('LCD1602') && m.includes('没接电源'))).toBe(true);
  });

  it('接好电源后诊断消失', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('lcd1602', 'lcd1')],
      [wire('lcd1.vdd', 'v1.vcc'), wire('lcd1.vss', 'g1.gnd')],
    );
    expect(msgs(sim).some((m) => m.includes('没接电源'))).toBe(false);
  });
});

describe('单片机诊断', () => {
  it('口线电流超 30mA：warning', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('resistor', 'r1', { resistance: 100 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'u1.P10')],
    );
    writePort(sim, 'u1', 1, 0xfe, 100); // P1.0 锁存 0，灌 (5-1.15)/77 ≈ 50mA
    expect(msgs(sim).some((m) => m.includes('P10') && m.includes('30mA'))).toBe(true);
  });

  it('事件：新诊断出现发 issue 事件，全清掉发 null（诊断惰性刷新：getIssues 时发事件）', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('led', 'd1'), part('resistor', 'r1', { resistance: 470 })],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd'), wire('d1.k', 'g1.gnd')],
    );
    const events: Array<{ type: string; issue: unknown }> = [];
    sim.subscribe((ev) => {
      if (ev.type === 'issue') events.push({ type: ev.type, issue: ev.issue });
    });
    // 把 LED 换成短路：VCC 直连 GND → 新诊断出现（诊断挪到了 getIssues 惰性刷新，
    // settle 里不再每次都算诊断——事件随 getIssues 刷出来）
    sim.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1')],
      wires: [wire('v1.vcc', 'g1.gnd')],
    });
    sim.start(11059200);
    sim.getIssues();
    const afterAdd = events.filter((e) => e.issue !== null);
    expect(afterAdd.length).toBeGreaterThan(0);
    // 修好电路 → 诊断清空 → null 事件
    sim.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 1000 })],
      wires: [wire('v1.vcc', 'r1.a'), wire('r1.b', 'g1.gnd')],
    });
    sim.start(11059200);
    sim.getIssues();
    expect(events.some((e) => e.issue === null)).toBe(true);
    expect(sim.getIssues().length).toBe(0);
  });
});
