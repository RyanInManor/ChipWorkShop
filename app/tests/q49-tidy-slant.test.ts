/**
 * Q49 A：「帮我整理」不许把横平竖直的线整理出斜段（2026-12-19；R3 复核的结论 2）。
 * 复现：流水灯 → 拖 D201 (+80,+80)、拖 V1 (-70,+50) → 点「帮我整理」→ 明明整理前 0 个斜段，整理后冒出 6 个（w17 / w18 / w26 各两段）。
 * 这里用真例程在逻辑层复现（不用浏览器），钉住两件事：
 *   1. 整理以后全图没有新的斜段（整理前有斜线的，整理后不许比原来多）；
 *   2. 整理出来的结果再整理一遍不会变（幂等，顺带守住「补直角」不会每次多插拐点）。
 */
import { describe, expect, test } from 'vitest';
import type { CircuitDoc } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { appStore, type Project } from '../src/store';
import { moveParts } from '../src/actions';
import { defOf, hasSlantSeg, pinKey, pinPositions, wireRoute } from '../src/circuitUtil';
import { tidyCircuit } from '../src/tidy/tidyCircuit';

/** 把一份电路放进仓库（moveParts 作用在仓库里的工程上），返回它 */
const load = (circuit: CircuitDoc): CircuitDoc => {
  const project: Project = { name: 'q49', source: '', circuit: structuredClone(circuit), clockHz: 11059200, model: 'small' };
  appStore.set({ project });
  return appStore.get().project.circuit;
};

/** 一份电路里带斜段的线（每一段要么水平要么竖直，容差 0.5 世界单位；自动线按它此刻的走法算） */
const slantWires = (doc: CircuitDoc): string[] => {
  const pinAt = new Map<string, { x: number; y: number }>();
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    for (const p of pinPositions(inst, def)) pinAt.set(pinKey({ part: inst.id, pin: p.name }), { x: p.x, y: p.y });
  }
  const bad: string[] = [];
  for (const w of doc.wires) {
    const a = pinAt.get(pinKey(w.a));
    const b = pinAt.get(pinKey(w.b));
    if (!a || !b) continue;
    if (hasSlantSeg(wireRoute(w, a, b))) bad.push(w.id);
  }
  return bad;
};

const example = (id: string): CircuitDoc => {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) throw new Error(`没有编号 ${id} 的例程`);
  return ex.project.circuit;
};

describe('「帮我整理」不许整理出斜段（流水灯，R3 的原复现）', () => {
  test('拖过 D201 (+80,+80) 和 V1 (-70,+50) 以后整理：整理前 0 个斜段，整理后也必须是 0', () => {
    const doc = load(example('flow-led'));
    expect(doc.parts.some((p) => p.id === 'p2')).toBe(true);
    moveParts(['p2'], 80, 80);
    moveParts(['p5'], -70, 50);
    const messy = appStore.get().project.circuit;
    expect(slantWires(messy)).toEqual([]); // 拖动本身不出斜段（Q41 守着的）
    const r = tidyCircuit(messy);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(slantWires(r.circuit!)).toEqual([]);
  });
});

describe('例程原样整理：斜段不许比整理前多', () => {
  // R3 报的另外两个：直流电机整理「吸 1 个元件到格子」后 1 个斜段；8×8 点阵整理后 2 个斜段
  for (const id of ['flow-led', 'dcmotor', 'dotmatrix']) {
    test(id, () => {
      const before = example(id);
      const r = tidyCircuit(before);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(slantWires(r.circuit!).length).toBeLessThanOrEqual(slantWires(before).length);
    });
  }
});

describe('整理完的结果再整理一遍不变（补直角不许每次多插拐点）', () => {
  test('流水灯拖乱 → 整理 → 再整理：线和拐点一模一样', () => {
    const doc = load(example('flow-led'));
    moveParts(['p2'], 80, 80);
    moveParts(['p5'], -70, 50);
    const messy = appStore.get().project.circuit;
    const once = tidyCircuit(messy);
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    const twice = tidyCircuit(once.circuit!);
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(JSON.stringify(twice.circuit!.wires.map((w) => w.via ?? null))).toBe(JSON.stringify(once.circuit!.wires.map((w) => w.via ?? null)));
  });
});
