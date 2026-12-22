/**
 * 测试公共工具：搭电路、连导线、驱动单片机。
 */
import { CircuitSim } from '../src/index';
import type { CircuitDoc, PartInst, PinRef, Wire } from '../src/index';

export const CLK = 11059200;

/** 机器周期数 = 秒 × fosc / 12 */
export function msToCycles(ms: number): number {
  return Math.round((ms * 1e-3 * CLK) / 12);
}
export function usToCycles(us: number): number {
  return Math.max(1, Math.round((us * 1e-6 * CLK) / 12));
}

let wireSeq = 0;

export function part(
  type: string,
  id: string,
  props?: Record<string, string | number | boolean>,
): PartInst {
  return { id, type, x: 0, y: 0, props };
}

/** 'u1.P10' 这样的引用 → PinRef */
export function ref(ref_: string): PinRef {
  const i = ref_.indexOf('.');
  return { part: ref_.slice(0, i), pin: ref_.slice(i + 1) };
}

export function wire(a: string, b: string): Wire {
  wireSeq++;
  return { id: `w${wireSeq}`, a: ref(a), b: ref(b) };
}

export function simOf(parts: PartInst[], wires: Wire[]): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = { version: 1, parts, wires };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

/** 简单的分压测试台 */
export function divider(r1: number, r2: number): CircuitSim {
  return simOf(
    [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'r1', { resistance: r1 }),
      part('resistor', 'r2', { resistance: r2 }),
    ],
    [wire('v1.vcc', 'r1.a'), wire('r1.b', 'r2.a'), wire('r2.b', 'g1.gnd')],
  );
}

/** 写口线并推进时间（返回调用后的周期，方便链式排时间线） */
export function writePort(
  sim: CircuitSim,
  mcuId: string,
  port: number,
  latch: number,
  cycle: number,
): number {
  sim.onMcuPortWrite(mcuId, port, latch, cycle);
  return cycle;
}

/** 读某个引脚电压（'u1.P10' 形式） */
export function vOf(sim: CircuitSim, ref_: string): number {
  const key = ref_.replace('.', ':');
  return sim.probeAll()[key]?.voltage ?? Number.NaN;
}

export function logicOf(sim: CircuitSim, ref_: string): number | 'Z' {
  return sim.probeAll()[ref_.replace('.', ':')]?.logic ?? 'Z';
}

export function issuesOf(sim: CircuitSim): string[] {
  return sim.getIssues().map((i) => i.message);
}
