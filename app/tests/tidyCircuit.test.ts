/**
 * 一键整理（tidyCircuit）的单元测试。
 * 铁的保证：
 *  - 电气完全不变（15 个内置例程 + 手造乱电路：网络成员、每根线的两端引脚一模一样）；
 *  - 整理完没有哪一类问题比整理前多（逐类对比体检数）；
 *  - 分数不降；
 *  - 本来就整齐的电路（流水灯）整理完一个字节都不变；再整理一遍没有任何新改动（幂等）。
 */
import { describe, expect, test } from 'vitest';
import { computeNets, pinKey, wireRoute } from '../src/circuitUtil';
import { EXAMPLES } from '../src/examples';
import { CircuitBuilder } from '../src/examples/build';
import { mcu } from '../src/examples/shared';
import { describeChanges, sameElectrics, tidyCircuit } from '../src/tidy/tidyCircuit';
import { tidyReport, type TidyReport } from '../src/tidy/tidyReport';
import type { CircuitDoc } from '@sncc/circuit';

/** 摆法和拐点的签名（判断「电路动没动」用；props / label / flip 不在比较里） */
function layoutSig(doc: CircuitDoc): string {
  return JSON.stringify({
    parts: doc.parts.map((p) => [p.id, p.x, p.y]),
    via: doc.wires.map((w) => [w.id, w.via ?? null]),
  });
}

/** 有哪几类问题整理后变多了（必须为空） */
function regressions(b: TidyReport['counts'], a: TidyReport['counts']): string[] {
  const out: string[] = [];
  for (const k of Object.keys(b) as Array<keyof TidyReport['counts']>) if (a[k] > b[k]) out.push(k);
  return out;
}

describe('tidyCircuit：14 个内置例程', () => {
  for (const ex of EXAMPLES) {
    test(`${ex.name}：电气不变、没有一类问题变多、分数不降`, () => {
      const doc = ex.project.circuit;
      const r = tidyCircuit(doc);
      expect(r.ok, ex.name).toBe(true);
      if (!r.ok) return;
      // 电气完全不变：网络成员一根毫毛都不能动
      expect(sameElectrics(doc, r.circuit!), ex.name).toBe(true);
      const na = computeNets(doc);
      const nb = computeNets(r.circuit!);
      const keys = new Set([...na.netOf.keys(), ...nb.netOf.keys()]);
      for (const k of keys) expect(nb.netOf.get(k), `${ex.name} ${k}`).toBe(na.netOf.get(k));
      // 没有一类问题变多
      expect(regressions(r.before.counts, r.after!.counts), ex.name).toEqual([]);
      // 分数不降
      expect(r.after!.score, ex.name).toBeGreaterThanOrEqual(r.before.score);
    });

    test(`${ex.name}：再整理一遍没有任何新改动（幂等）`, () => {
      const doc = ex.project.circuit;
      const once = tidyCircuit(doc);
      expect(once.ok).toBe(true);
      const twice = tidyCircuit(once.circuit!);
      expect(twice.ok).toBe(true);
      expect(twice.circuit === once.circuit || layoutSig(twice.circuit!) === layoutSig(once.circuit!), ex.name).toBe(true);
    });
  }

  test('流水灯（本来就整齐的标杆）：整理完一个字节都不变', () => {
    const doc = EXAMPLES.find((e) => e.id === 'flow-led')!.project.circuit;
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    expect(r.circuit).toBe(doc); // 原样返回（同一个引用）
    expect(r.changeSummary).toBe('');
  });
});

/** 手造乱电路 1：把流水灯拖歪（元件拖出格、排里差出来、两盏灯叠在一起） */
function messyFlowLed(): CircuitDoc {
  const doc = JSON.parse(JSON.stringify(EXAMPLES.find((e) => e.id === 'flow-led')!.project.circuit)) as CircuitDoc;
  const leds = doc.parts.filter((p) => p.type === 'led');
  leds[2].x += 6; // 同一列里差出去半个格
  leds[2].y += 5; // 顺手拖歪（奇数坐标 = 离格）
  leds[4].y += 10; // 往下拖了一格又没放稳
  leds[6].x = leds[5].x + 4;
  leds[6].y = leds[5].y + 20; // 叠到上一盏灯身上（中心被盖住）
  return doc;
}

describe('tidyCircuit：手造乱电路', () => {
  test('拖歪的流水灯：没有一类问题变多、分数不降、电气不变、确实动过', () => {
    const doc = messyFlowLed();
    const before = tidyReport(doc);
    expect(before.score).toBeLessThan(100);
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(regressions(before.counts, r.after!.counts)).toEqual([]);
    expect(r.after!.score).toBeGreaterThanOrEqual(before.score);
    expect(sameElectrics(doc, r.circuit!)).toBe(true);
    expect(r.changes!.snapped.length + r.changes!.aligned.length + r.changes!.separated.length + r.changes!.rewired.length).toBeGreaterThan(0);
    expect(r.after!.counts.offGrid).toBe(0);
  });

  test('绕远路的线：去掉绕路拐点，走线变短，连接的两端不变', () => {
    const b = new CircuitBuilder();
    const v1 = b.vccAt(300, 600);
    const v2 = b.vccAt(600, 600);
    // 手排一根绕大弯的线：先甩到画布右边 1000，再绕回来（这段路中间什么都没有，自动走线又短又直）
    const doc: CircuitDoc = {
      version: 1,
      parts: b.parts,
      wires: [{ id: 'w-detour', a: { part: v1.id, pin: 'vcc' }, b: { part: v2.id, pin: 'vcc' }, via: [[1000, 500], [1000, 700]] }],
    };
    const before = tidyReport(doc);
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(regressions(before.counts, r.after!.counts)).toEqual([]);
    expect(sameElectrics(doc, r.circuit!)).toBe(true);
    expect(r.changes!.rewired).toContain('w-detour');
    const w = r.circuit!.wires.find((q) => q.id === 'w-detour')!;
    expect(w.via ?? []).toEqual([]); // 拐点去掉了，回到自动走线
    expect(w.a).toEqual({ part: v1.id, pin: 'vcc' });
    expect(w.b).toEqual({ part: v2.id, pin: 'vcc' });
    // 新走线确实比绕路的短（自动走线是一根 300 的直线，绕路的有一千多）
    const pts = wireRoute(w, { x: 300, y: 600 }, { x: 600, y: 600 });
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    expect(len).toBeLessThan(400);
  });

  test('两块元件叠在一起：挪开之后中心互不遮盖，挪动是最小幅度', () => {
    const b = new CircuitBuilder();
    const l1 = b.place('led', 'k', 700, 400);
    const l2 = b.place('led', 'k', 704, 406); // 叠在 l1 身上
    const doc = b.doc();
    const byId = new Map(doc.parts.map((p) => [p.id, p]));
    const before = tidyReport(doc);
    expect(before.counts.overlapPairs).toBe(1);
    expect(before.unclickableParts).toContain(l1.id);
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(regressions(before.counts, r.after!.counts)).toEqual([]);
    expect(r.after!.counts.overlapPairs).toBe(0);
    expect(r.after!.counts.unclickableParts).toBe(0);
    expect(r.changes!.separated.length).toBeGreaterThanOrEqual(1);
    // 挪开是「最小幅度」：挪完还在原来那一带（挪动不超过 100）
    const moved = r.circuit!.parts.find((p) => p.id === l2.id)!;
    expect(Math.abs(moved.x - byId.get(l2.id)!.x)).toBeLessThanOrEqual(100);
    expect(Math.abs(moved.y - byId.get(l2.id)!.y)).toBeLessThanOrEqual(100);
    expect(sameElectrics(doc, r.circuit!)).toBe(true);
  });

  test('同一排差几个像素的灯：对齐到多数派的那一行', () => {
    const b = new CircuitBuilder();
    b.place('led', 'k', 700, 400);
    const mid = b.place('led', 'k', 820, 406);
    b.place('led', 'k', 940, 400);
    const doc = b.doc();
    const byId = new Map(doc.parts.map((p) => [p.id, p]));
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changes!.aligned).toEqual([mid.id]);
    expect(r.after!.counts.misaligned).toBe(0);
    // 挪的是很小的一段（不超过一格引脚距），落回网格上
    const moved = r.circuit!.parts.find((p) => p.id === mid.id)!;
    expect(Math.abs(moved.y - byId.get(mid.id)!.y)).toBeLessThanOrEqual(12);
    expect(moved.y % 2).toBe(0);
    expect(sameElectrics(doc, r.circuit!)).toBe(true);
  });

  test('空电路：不用整理', () => {
    const r = tidyCircuit({ version: 1, parts: [], wires: [] });
    expect(r.ok).toBe(true);
    expect(r.changeSummary).toBe('');
    expect(r.circuit).toEqual({ version: 1, parts: [], wires: [] });
  });

  test('同一次整理最多跑一遍：改完的电路再体检，没有新问题冒出来', () => {
    const r = tidyCircuit(messyFlowLed());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const again = tidyReport(r.circuit!);
    expect(regressions(r.after!.counts, again.counts)).toEqual([]);
  });
});

describe('sameElectrics：电气守卫自己也要可靠', () => {
  test('只挪位置不改连接 → true', () => {
    const doc = EXAMPLES.find((e) => e.id === 'key-led')!.project.circuit;
    const moved: CircuitDoc = { ...doc, parts: doc.parts.map((p) => ({ ...p, x: p.x + 100 })) };
    expect(sameElectrics(doc, moved)).toBe(true);
  });

  test('线的一端换了个引脚 → false', () => {
    const doc = EXAMPLES.find((e) => e.id === 'key-led')!.project.circuit;
    const tampered: CircuitDoc = { ...doc, wires: doc.wires.map((w, i) => (i === 0 ? { ...w, b: { ...w.b, pin: 'P12' } } : w)) };
    expect(sameElectrics(doc, tampered)).toBe(false);
  });

  test('网络指纹用 pinKey 拼出来是稳定的', () => {
    const doc = EXAMPLES.find((e) => e.id === 'key-led')!.project.circuit;
    const n = computeNets(doc);
    expect(n.nets.every((net) => net.pins.every((p) => typeof pinKey(p) === 'string'))).toBe(true);
  });
});
