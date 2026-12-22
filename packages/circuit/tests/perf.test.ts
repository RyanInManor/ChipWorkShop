/**
 * 性能红线：动态扫描场景下 onMcuPortWrite 平均 ≤ 0.5ms；readMcuPort 走缓存 ≤ 1µs。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim } from '../src/index';
import { part, wire, writePort, msToCycles, CLK, usToCycles } from './helpers';
import type { CircuitDoc, PartInst, Wire } from '../src/index';

/** 8×8 点阵（行扫 P2、列扫 P0 带 10k 上拉）+ 四位数码管（段 P1 经 2k、位选 P3） */
function buildScanBench(): CircuitSim {
  const parts: PartInst[] = [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('matrix8x8', 'm1'), part('sevenseg4', 'ds1')];
  const wires: Wire[] = [];
  // 点阵
  for (let i = 0; i < 8; i++) {
    wires.push(wire(`m1.r${i + 1}`, `u1.P2${i}`));
    parts.push(part('resistor', `rp${i}`, { resistance: 10000 }));
    wires.push(wire('v1.vcc', `rp${i}.a`), wire(`rp${i}.b`, `m1.c${i + 1}`), wire(`m1.c${i + 1}`, `u1.P0${i}`));
  }
  // 数码管：段经 2k 接 P1，位选 d1~d4 接 P3.0~3
  const segs = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
  segs.forEach((seg, i) => {
    parts.push(part('resistor', `rs${seg}`, { resistance: 2000 }));
    wires.push(wire(`ds1.${seg}`, `rs${seg}.a`), wire(`rs${seg}.b`, `u1.P1${i}`));
  });
  for (let d = 0; d < 4; d++) wires.push(wire(`ds1.d${d + 1}`, `u1.P3${d}`));

  const sim = new CircuitSim();
  const doc: CircuitDoc = { version: 1, parts, wires };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

describe('性能', () => {
  it('动态扫描：一次 onMcuPortWrite 引起的重解平均 ≤ 0.5ms', () => {
    const sim = buildScanBench();
    // 先量一次解的规模（节点数合理）
    const probeCount = Object.keys(sim.probeAll()).length;
    expect(probeCount).toBeGreaterThan(60); // 点阵16 + 数码管12 + MCU38 + 电阻

    const rounds = 60;
    const t0 = performance.now();
    for (let r = 0; r < rounds; r++) {
      const base = msToCycles(r * 2);
      // 模拟一拍扫描：4 次口线写（位选、段码、行、列）
      writePort(sim, 'u1', 3, ~(1 << (r % 4)) & 0xff, base);
      writePort(sim, 'u1', 1, 0xfe, base + 5);
      writePort(sim, 'u1', 2, ~(1 << (r % 8)) & 0xff, base + 10);
      writePort(sim, 'u1', 0, 0xff, base + 15);
    }
    const perWrite = (performance.now() - t0) / (rounds * 4);
    console.log(`[perf] onMcuPortWrite 平均 ${perWrite.toFixed(3)}ms（红线 0.5ms）`);
    expect(perWrite, `平均 ${perWrite.toFixed(3)}ms/次写`).toBeLessThan(0.5);
  });

  it('readMcuPort 走缓存：平均 ≤ 1µs', () => {
    const sim = buildScanBench();
    writePort(sim, 'u1', 1, 0xfe, 100);
    // 预热
    for (let i = 0; i < 1000; i++) sim.readMcuPort('u1', i & 3, 200 + i);
    const n = 50000;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) sim.readMcuPort('u1', i & 3, 300 + i);
    const perCall = (performance.now() - t0) / n; // ms
    console.log(`[perf] readMcuPort 平均 ${(perCall * 1000).toFixed(4)}µs（红线 1µs）`);
    expect(perCall * 1000, `平均 ${(perCall * 1000).toFixed(3)}µs/次读`).toBeLessThan(1);
  });

  it('扫一个周期（advance 16ms）耗时可接受（< 50ms，含所有定时事件）', () => {
    const sim = buildScanBench();
    writePort(sim, 'u1', 1, 0xfe, 100);
    const t0 = performance.now();
    sim.advance(msToCycles(16));
    const cost = performance.now() - t0;
    console.log(`[perf] advance(16ms) 耗时 ${cost.toFixed(1)}ms`);
    expect(cost, `advance(16ms) 耗时 ${cost.toFixed(1)}ms`).toBeLessThan(50);
  });
});
