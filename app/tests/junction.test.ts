/**
 * 接线点（T 形分支）的测试（12-17）：
 *  - splitWireAt：拆开后两根线的折线逐点重合（手排拐点 / 自动走线 / 拐角上拆都算）、
 *    离引脚太近回 null、找不到线回 null、旁边已有接线点复用、颜色继承、不改传入的 doc；
 *  - pruneJunctions：0 根 / 1 根线的接线点自动清掉（链式回落也清）；
 *  - connectToWire / addWire：接线点一端不判重，普通引脚判重照旧；
 *  - 网络：三根线接到同一个接线点 computeNets 说同网；仿真引擎里也同网（LED 亮度同直接连线）；
 *  - tidy：接线点原地不动、理线不把它身上的手排拐点拽走、电气不变；体检不扣接线点的分；
 *  - 存取：例程不含接线点；存档（文件）和草稿（localStorage）带接线点都能原样读回来；
 *  - 库：接线点不进元件库清单、不在 PART_DEFS。
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { CircuitSim, JUNCTION_PIN, JUNCTION_TYPE, PART_DEFS, listParts, type CircuitDoc, type LedState, type PartInst, type Wire } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { computeNets, defOf, distToPolyline, pinPosition, wireRoute, type Pt } from '../src/circuitUtil';
import { demoJunctionDoc, pruneJunctions, splitWireAt } from '../src/wiring/junction';
import { addWire, connectToWire, parseProjectContent, undoCircuit } from '../src/actions';
import { describeChange, resetCircuitHistory } from '../src/circuitHistory';
import { appStore, flushDraft } from '../src/store';
import { tidyCircuit } from '../src/tidy/tidyCircuit';
import { tidyReport } from '../src/tidy/tidyReport';

// ───────────────────────── 小工具 ─────────────────────────

const res = (id: string, x: number, y: number): PartInst => ({ id, type: 'resistor', x, y, props: { resistance: 470 } });
const ledP = (id: string, x: number, y: number): PartInst => ({ id, type: 'led', x, y, props: { color: 'red', vf: 2 } });
const vccP = (id: string, x: number, y: number): PartInst => ({ id, type: 'vcc', x, y, props: {} });
const gndP = (id: string, x: number, y: number): PartInst => ({ id, type: 'gnd', x, y, props: {} });
const junc = (id: string, x: number, y: number): PartInst => ({ id, type: JUNCTION_TYPE, x, y, props: {} });

const ref = (part: string, pin: string) => ({ part, pin });
const mkWire = (id: string, a: [string, string], b: [string, string], via?: Pt[]): Wire => ({ id, a: ref(a[0], a[1]), b: ref(b[0], b[1]), ...(via ? { via } : {}) });

/** 元件某个引脚在画布上的位置（测试里所有坐标都从这一处算，不手抄） */
function pinOf(doc: CircuitDoc, partId: string, pin: string): Pt {
  const inst = doc.parts.find((p) => p.id === partId);
  if (!inst) throw new Error(`doc 里没有元件 ${partId}`);
  const p = pinPosition(inst, defOf(inst), pin);
  if (!p) throw new Error(`${partId} 没有引脚 ${pin}`);
  return [p.x, p.y];
}

/** 一根线在文档里实际画出来的折线（画布同款算法） */
function routeOf(doc: CircuitDoc, wireId: string): Pt[] {
  const w = doc.wires.find((q) => q.id === wireId);
  if (!w) throw new Error(`doc 里没有线 ${wireId}`);
  const a = pinOf(doc, w.a.part, w.a.pin);
  const b = pinOf(doc, w.b.part, w.b.pin);
  return wireRoute(w, { x: a[0], y: a[1] }, { x: b[0], y: b[1] });
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** 拆完的形状和原来逐点重合：拼起来的每个点都落在原折线上，原折线的每个点也都落在拼起来的折线上 */
function expectSameShape(before: Pt[], after: Pt[]): void {
  expect(near(after[0][0], before[0][0]) && near(after[0][1], before[0][1])).toBe(true);
  const lastA = before[before.length - 1];
  const lastB = after[after.length - 1];
  expect(near(lastA[0], lastB[0]) && near(lastA[1], lastB[1])).toBe(true);
  for (const q of after) {
    expect(distToPolyline(q[0], q[1], before), `拼出来的点 ${q} 不在原折线上`).toBeLessThan(1e-6);
  }
  for (const q of before) {
    expect(distToPolyline(q[0], q[1], after), `原折线的点 ${q} 不在新折线上`).toBeLessThan(1e-6);
  }
}

/** 两根拆出来的线拼回一条折线（接线点那个公共点只留一份） */
function joinedRoute(doc: CircuitDoc, idA: string, idB: string): Pt[] {
  return [...routeOf(doc, idA), ...routeOf(doc, idB).slice(1)];
}

/** 手排拐点的示例电路：r1.a → r2.a，走 (60,140)→(60,200)→(200,200)→(260,200) */
function manualViaDoc(): { doc: CircuitDoc; pts: Pt[] } {
  const doc: CircuitDoc = {
    version: 1,
    parts: [res('r1', 60, 120), res('r2', 260, 180)], // a 脚 = (60,140) / (260,200)
    wires: [mkWire('w1', ['r1', 'a'], ['r2', 'a'], [[60, 200], [200, 200]])],
  };
  return { doc, pts: routeOf(doc, 'w1') };
}

/** 拆完断言：接线点在拆分点上、两根新线都带显式拐点、拼起来和原折线逐点重合 */
function expectSplitOk(r: NonNullable<ReturnType<typeof splitWireAt>>, doc0: CircuitDoc, pts: Pt[], at: Pt): void {
  expect(doc0.wires.length).toBe(1); // 传入的 doc 没被改（纯函数）
  expect(r.doc.wires.length).toBe(2);
  const wA = r.doc.wires.find((w) => w.a.part !== r.pin.part)!;
  const wB = r.doc.wires.find((w) => w.b.part !== r.pin.part)!;
  expect(wA.b).toEqual(r.pin);
  expect(wB.a).toEqual(r.pin);
  expect((wA.via ?? []).length).toBeGreaterThan(0); // 都带显式拐点（不回自动走线——新 id 的错位量不一样，会跳形状）
  expect((wB.via ?? []).length).toBeGreaterThan(0);
  expectSameShape(pts, joinedRoute(r.doc, wA.id, wB.id));
  const j = r.doc.parts.find((p) => p.id === r.pin.part)!;
  expect(near(j.x, at[0]) && near(j.y, at[1])).toBe(true);
  expect(r.pin.pin).toBe(JUNCTION_PIN);
}

// ───────────────────────── splitWireAt ─────────────────────────

describe('splitWireAt：拆线 + 接线点', () => {
  test('线身中段拆开：两根线拼起来和原折线逐点重合，接线点钉在拆分点上，颜色继承', () => {
    const { doc, pts } = manualViaDoc();
    const colored: CircuitDoc = { ...doc, wires: [{ ...doc.wires[0], color: '#30a46c' }] };
    const r = splitWireAt(colored, 'w1', pts, 60, 170); // 第 1 段（竖段）正中间
    expect(r).not.toBeNull();
    if (!r) return;
    expectSplitOk(r, colored, pts, [60, 170]);
    expect(r.doc.wires.every((w) => w.color === '#30a46c')).toBe(true);
  });

  test('拆在拐角上：不留长度为 0 的段，形状照旧', () => {
    const { doc, pts } = manualViaDoc();
    const r = splitWireAt(doc, 'w1', pts, 60, 200); // 正好是第一个拐角
    expect(r).not.toBeNull();
    if (!r) return;
    const wA = r.doc.wires.find((w) => w.a.part !== r!.pin.part)!;
    const wB = r.doc.wires.find((w) => w.b.part !== r!.pin.part)!;
    expectSameShape(pts, joinedRoute(r.doc, wA.id, wB.id));
    const route = joinedRoute(r.doc, wA.id, wB.id);
    for (let i = 1; i < route.length; i++) {
      expect(Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1])).toBeGreaterThan(0.5); // 没有长度为 0 的段
    }
  });

  test('自动走线的线（没有 via）拆开：形状照旧', () => {
    const doc: CircuitDoc = { version: 1, parts: [res('r1', 60, 120), res('r2', 260, 180)], wires: [mkWire('w1', ['r1', 'a'], ['r2', 'a'])] };
    const pts = routeOf(doc, 'w1'); // 画布看到的就是这个（Z 形自动线）
    const r = splitWireAt(doc, 'w1', pts, (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2); // 第 1 段正中间
    expect(r).not.toBeNull();
    if (!r) return;
    const wA = r.doc.wires.find((w) => w.a.part !== r!.pin.part)!;
    const wB = r.doc.wires.find((w) => w.b.part !== r!.pin.part)!;
    expectSameShape(pts, joinedRoute(r.doc, wA.id, wB.id));
  });

  test('离两端引脚太近：回 null（那一下该把线头吸到引脚上）', () => {
    const { doc, pts } = manualViaDoc();
    expect(splitWireAt(doc, 'w1', pts, 60, 141)).toBeNull(); // 距 r1.a (60,140) 只有 1
    expect(splitWireAt(doc, 'w1', pts, 260, 201)).toBeNull(); // 距 r2.a (260,200) 只有 1
  });

  test('找不到那根线 / 折线不合法：回 null', () => {
    const { doc, pts } = manualViaDoc();
    expect(splitWireAt(doc, 'no-such-wire', pts, 60, 170)).toBeNull();
    expect(splitWireAt(doc, 'w1', [pts[0]], 60, 170)).toBeNull();
    expect(splitWireAt(doc, 'w1', [], 60, 170)).toBeNull();
  });

  test('旁边已有接线点（<2）：复用它，两根线都接到它，不生成第二个点', () => {
    const { doc, pts } = manualViaDoc();
    const first = splitWireAt(doc, 'w1', pts, 60, 170)!;
    const doc1 = first!.doc;
    const j = doc1.parts.find((p) => p.type === JUNCTION_TYPE)!;
    expect([j.x, j.y]).toEqual([60, 170]);
    // 第二根线正好从接线点旁边经过（拆分点落在离它 <2 的地方）：复用，不叠第二个点
    const doc2: CircuitDoc = { ...doc1, wires: [...doc1.wires, mkWire('w2', ['r1', 'b'], ['r2', 'b'], [[60, 170]])] };
    const pts2 = routeOf(doc2, 'w2'); // (140,140) → (60,170) → (340,200)，正经过接线点
    const second = splitWireAt(doc2, 'w2', pts2, 60.9, 170)!;
    expect(second).not.toBeNull();
    expect(second!.doc.parts.filter((p) => p.type === JUNCTION_TYPE).length).toBe(1); // 还是只有那一个点
    expect(second!.pin.part).toBe(j.id);
    // w2 拆成的两根也都接到它：现在接线点上挂 4 根线
    expect(second!.doc.wires.filter((w) => w.a.part === j.id || w.b.part === j.id).length).toBe(4);
  });
});

// ───────────────────────── 清理：0/1 根线的接线点 ─────────────────────────

describe('pruneJunctions：没用的接线点自动清掉', () => {
  test('0 根线：删点；1 根线：删点连带删线（那根本来就哪儿都不通）', () => {
    const doc: CircuitDoc = {
      version: 1,
      parts: [res('r1', 60, 120), junc('j0', 40, 40), junc('j1', 100, 200)],
      wires: [mkWire('w1', ['j1', JUNCTION_PIN], ['r1', 'a'])],
    };
    const out = pruneJunctions(doc);
    expect(out.parts.map((p) => p.id)).toEqual(['r1']);
    expect(out.wires.length).toBe(0);
  });

  test('2 根线（分支被删了）：两根接回一根，画出来的折线一点不差，接线点清掉', () => {
    // 接线点在两根线的 a 端还是 b 端，四种组合都要并得对
    const combos: Array<[boolean, boolean]> = [
      [false, true],
      [false, false],
      [true, true],
      [true, false],
    ];
    for (const [jAtA1, jAtA2] of combos) {
      const doc: CircuitDoc = {
        version: 1,
        parts: [res('r1', 60, 120), res('r2', 260, 180), junc('j1', 100, 200)],
        wires: [
          jAtA1 ? mkWire('w1', ['j1', JUNCTION_PIN], ['r1', 'a'], [[100, 160]]) : mkWire('w1', ['r1', 'a'], ['j1', JUNCTION_PIN], [[100, 160]]),
          jAtA2 ? mkWire('w2', ['j1', JUNCTION_PIN], ['r2', 'a'], [[180, 200]]) : mkWire('w2', ['r2', 'a'], ['j1', JUNCTION_PIN], [[180, 200]]),
        ],
      };
      const r1 = routeOf(doc, 'w1');
      const r2 = routeOf(doc, 'w2');
      const out = pruneJunctions(doc);
      expect(out.parts.map((p) => p.id).sort(), `组合 ${String(jAtA1)}/${String(jAtA2)}`).toEqual(['r1', 'r2']);
      expect(out.wires.length).toBe(1);
      const m = out.wires[0];
      expect(m.id).toBe('w1');
      expect([`${m.a.part}:${m.a.pin}`, `${m.b.part}:${m.b.pin}`].sort()).toEqual(['r1:a', 'r2:a']);
      const rm = routeOf(out, 'w1');
      for (const q of rm) expect(Math.min(distToPolyline(q[0], q[1], r1), distToPolyline(q[0], q[1], r2)), `并出来的点 ${q} 不在原来的两根线上`).toBeLessThan(1e-6);
      for (const q of [...r1, ...r2]) expect(distToPolyline(q[0], q[1], rm), `原来的点 ${q} 不在并出来的线上`).toBeLessThan(1e-6);
    }
  });

  test('T 形分支删掉分支那根：剩下两根并回拆之前的那一根（形状和拆之前逐点重合）', () => {
    const { doc, pts } = manualViaDoc();
    const r = splitWireAt(doc, 'w1', pts, 60, 170);
    if (!r) throw new Error('拆线失败');
    const withBranch: CircuitDoc = { ...r.doc, parts: [...r.doc.parts, res('r2', 260, 180)], wires: [...r.doc.wires, mkWire('w3', [r.pin.part, JUNCTION_PIN], ['r2', 'b'], [[200, 170]])] };
    expect(pruneJunctions(withBranch)).toBe(withBranch); // 三根线：正经的 T 形分支，不动
    const kept = pruneJunctions({ ...withBranch, wires: withBranch.wires.filter((w) => w.id !== 'w3') });
    expect(kept.parts.some((p) => p.type === JUNCTION_TYPE)).toBe(false);
    expect(kept.wires.length).toBe(1);
    expectSameShape(pts, routeOf(kept, kept.wires[0].id));
  });

  test('两根线颜色不一样：不并，接线点和两根线都原样留着；颜色一样就并、颜色留着', () => {
    const base = (): CircuitDoc => ({
      version: 1,
      parts: [res('r1', 60, 120), res('r2', 260, 180), junc('j1', 100, 200)],
      wires: [
        { ...mkWire('w1', ['r1', 'a'], ['j1', JUNCTION_PIN]), color: '#30a46c' },
        { ...mkWire('w2', ['j1', JUNCTION_PIN], ['r2', 'a']), color: '#e5484d' },
      ],
    });
    const diff = base();
    expect(pruneJunctions(diff)).toBe(diff);
    const same = base();
    same.wires[1].color = '#30a46c';
    const out = pruneJunctions(same);
    expect(out.wires.length).toBe(1);
    expect(out.wires[0].color).toBe('#30a46c');
  });

  test('两头都在同一个接线点上的线（哪儿都不通）：连点带线一起清', () => {
    const doc: CircuitDoc = {
      version: 1,
      parts: [res('r1', 60, 120), junc('j1', 100, 200)],
      wires: [mkWire('w9', ['j1', JUNCTION_PIN], ['j1', JUNCTION_PIN], [[140, 240]])],
    };
    const out = pruneJunctions(doc);
    expect(out.parts.map((p) => p.id)).toEqual(['r1']);
    expect(out.wires.length).toBe(0);
  });

  test('链式回落：拆掉一个点让它邻居也只剩一根线时，继续清到稳定', () => {
    // j2 只剩 1 根（通向 j1）；j1 有 2 根（r1 + j2）。先清 j2，j1 就只剩 1 根，也要清。
    const doc: CircuitDoc = {
      version: 1,
      parts: [res('r1', 60, 120), junc('j1', 100, 200), junc('j2', 140, 260)],
      wires: [mkWire('w1', ['r1', 'a'], ['j1', JUNCTION_PIN]), mkWire('w2', ['j1', JUNCTION_PIN], ['j2', JUNCTION_PIN])],
    };
    const out = pruneJunctions(doc);
    expect(out.parts.filter((p) => p.type === JUNCTION_TYPE).length).toBe(0);
    expect(out.wires.length).toBe(0);
  });
});

// ───────────────────────── 动作：connectToWire / addWire 判重 ─────────────────────────

describe('connectToWire + addWire：接线点一端不判重', () => {
  beforeEach(() => {
    appStore.set({
      project: {
        name: '测试',
        source: '',
        clockHz: 11059200,
        model: 'small',
        circuit: manualViaDoc().doc,
      },
    });
  });

  test('connectToWire：拆线 + 接线一次完成，三根线共享同一个接线点、同网', () => {
    const pts = routeOf(appStore.get().project.circuit, 'w1');
    connectToWire(ref('r2', 'b'), 'w1', pts, 60, 170);
    const doc = appStore.get().project.circuit;
    const js = doc.parts.filter((p) => p.type === JUNCTION_TYPE);
    expect(js.length).toBe(1);
    expect(doc.wires.length).toBe(3); // 原线拆成 2 根 + 新线 1 根
    const nets = computeNets(doc);
    const netOf = (partId: string, pin: string): number => nets.netOf.get(`${partId}:${pin}`)!;
    expect(netOf('r2', 'b')).toBe(netOf('r1', 'a'));
    expect(netOf('r2', 'b')).toBe(netOf(js[0].id, JUNCTION_PIN));
  });

  test('addWire：接到接线点不判重（点天生接多根线）；普通引脚判重照旧', () => {
    const pts = routeOf(appStore.get().project.circuit, 'w1');
    connectToWire(ref('r2', 'b'), 'w1', pts, 60, 170);
    const j = appStore.get().project.circuit.parts.find((p) => p.type === JUNCTION_TYPE)!;
    const n0 = appStore.get().project.circuit.wires.length;
    addWire(ref('r1', 'b'), ref(j.id, JUNCTION_PIN));
    addWire(ref('r1', 'b'), ref(j.id, JUNCTION_PIN)); // 同一对再连一次：接线点一端 → 放行
    expect(appStore.get().project.circuit.wires.length).toBe(n0 + 2);
    // 普通引脚：重复线照样被挡
    const n1 = appStore.get().project.circuit.wires.length;
    addWire(ref('r1', 'a'), ref('r2', 'a'));
    addWire(ref('r1', 'a'), ref('r2', 'a'));
    expect(appStore.get().project.circuit.wires.length).toBe(n1 + 1);
  });

  test('拆分点离引脚太近：connectToWire 不动电路', () => {
    const before = appStore.get().project.circuit;
    const pts = routeOf(before, 'w1');
    connectToWire(ref('r2', 'b'), 'w1', pts, 60, 141);
    expect(appStore.get().project.circuit).toBe(before);
  });

  test('拆线和接线是**一步**：撤销一次回到拆之前；提示说「在导线上接出分支」，不把接线点说成元件', () => {
    resetCircuitHistory();
    const before = appStore.get().project.circuit;
    const pts = routeOf(before, 'w1');
    const id = connectToWire(ref('r2', 'b'), 'w1', pts, 60, 170, { id: 'wpreview' });
    expect(id).toBe('wpreview');
    const after = appStore.get().project.circuit;
    expect(describeChange(before, after)).toBe('在导线上接出分支');
    expect(undoCircuit()).toBe(true);
    expect(appStore.get().project.circuit).toBe(before);
    expect(describeChange(after, before)).toBe('删除 2 根导线');
  });

  test('带着预览的 id 和拖出来的拐点：正式线就是预览那根（接线点位置上的拐点去掉）', () => {
    const pts = routeOf(appStore.get().project.circuit, 'w1');
    connectToWire(ref('r2', 'b'), 'w1', pts, 60, 170, { id: 'wpreview', via: [[200, 170], [60, 170]] });
    const w = appStore.get().project.circuit.wires.find((x) => x.id === 'wpreview');
    if (!w) throw new Error('新线不在');
    expect(w.via).toEqual([[200, 170]]);
    expect(w.b.pin).toBe(JUNCTION_PIN);
    expect(appStore.get().selectedWire).toBe('wpreview');
  });
});

// ───────────────────────── 网络 + 仿真引擎 ─────────────────────────

/** LED 经接线点接到电源/地的小电路（和 directCircuit 电气上等价，只是中间多了个接线点） */
function junctionCircuit(): CircuitDoc {
  const parts = [vccP('pw', 60, 40), res('pr', 60, 120), ledP('pl', 100, 220), gndP('pg', 80, 320), junc('pj', 140, 170)];
  const wires = [
    mkWire('w1', ['pw', 'vcc'], ['pr', 'a'], [[80, 140]]),
    mkWire('w2', ['pr', 'b'], ['pj', JUNCTION_PIN], [[140, 155]]),
    mkWire('w3', ['pj', JUNCTION_PIN], ['pl', 'a'], [[140, 220]]),
    mkWire('w4', ['pl', 'k'], ['pg', 'gnd'], [[120, 320]]),
  ];
  return { version: 1, parts, wires };
}

/** 同一个电路，直接一根线连过去（没有接线点） */
function directCircuit(): CircuitDoc {
  const parts = [vccP('pw', 60, 40), res('pr', 60, 120), ledP('pl', 100, 220), gndP('pg', 80, 320)];
  const wires = [
    mkWire('w1', ['pw', 'vcc'], ['pr', 'a'], [[80, 140]]),
    mkWire('w2', ['pr', 'b'], ['pl', 'a'], [[140, 220]]),
    mkWire('w3', ['pl', 'k'], ['pg', 'gnd'], [[120, 320]]),
  ];
  return { version: 1, parts, wires };
}

describe('网络与仿真引擎', () => {
  test('三根线接到同一个接线点：computeNets 说它们同网（电阻 / LED 的另一头各自成网）', () => {
    const doc = junctionCircuit();
    const nets = computeNets(doc);
    const ids = new Set(['pr:b', 'pj:pin', 'pl:a'].map((k) => nets.netOf.get(k)));
    expect(ids.size).toBe(1); // 接线点把这三处连成一网
    expect(nets.netOf.get('pw:vcc')).not.toBe(ids.values().next().value); // 电阻 a 脚那头是另一个网
    expect(nets.wireCount.get('pj:pin')).toBe(2);
  });

  test('仿真引擎：接线点和直接连线一个样（灯亮、电流一致、接点和电阻同电位、没有诊断）', () => {
    const s1 = new CircuitSim();
    s1.load(junctionCircuit());
    s1.start(1000);
    const s2 = new CircuitSim();
    s2.load(directCircuit());
    s2.start(1000);
    const led1 = s1.getStates().pl?.view as LedState | undefined;
    const led2 = s2.getStates().pl?.view as LedState | undefined;
    expect(led1?.on).toBe(true);
    expect(led2?.on).toBe(true);
    expect(Math.abs((led1?.current ?? 0) - (led2?.current ?? 0))).toBeLessThan(0.2);
    const probe1 = s1.probeAll();
    expect(probe1['pj:pin'].voltage).toBeCloseTo(probe1['pr:b'].voltage, 6);
    expect(probe1['pj:pin'].voltage).toBeCloseTo(probe1['pl:a'].voltage, 6);
    expect(s1.getIssues().length).toBe(0);
  });
});

// ───────────────────────── tidy / 体检 ─────────────────────────

describe('帮我整理与体检：接线点不是元件', () => {
  test('整理：接线点原地不动，它身上的手排拐点不被拽走，电气一个引脚都不变', () => {
    const doc = junctionCircuit();
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    const out = r.circuit!;
    const j0 = doc.parts.find((p) => p.id === 'pj')!;
    const j1 = out.parts.find((p) => p.id === 'pj')!;
    expect([j1.x, j1.y]).toEqual([j0.x, j0.y]); // 原地不动（位置本来就在导线上，不在格上）
    for (const id of ['w2', 'w3']) {
      // 接在接线点上的线保持显式拐点（回自动走线会把形状从点上拽走）
      const w = out.wires.find((q) => q.id === id)!;
      expect((w.via ?? []).length).toBeGreaterThan(0);
      const old = doc.wires.find((q) => q.id === id)!;
      expect(JSON.stringify(w.via)).toBe(JSON.stringify(old.via));
    }
    expect(out.wires.length).toBe(doc.wires.length);
    // 电气：每个引脚的网络归属和整理前一模一样
    const n0 = computeNets(doc);
    const n1 = computeNets(out);
    for (const p of doc.parts) {
      const def = defOf(p);
      if (!def) continue;
      for (const pin of def.pins) {
        expect(n1.netOf.get(`${p.id}:${pin.name}`), `${p.id}:${pin.name}`).toBe(n0.netOf.get(`${p.id}:${pin.name}`));
      }
    }
  });

  test('体检：接线点不进「离格」的账（它钉在导线上，本来就不在格上）', () => {
    const report = tidyReport(junctionCircuit());
    expect(report.counts.offGrid).toBe(0); // (140,170) 不在 2 的倍数格上，但接线点不扣分
    expect(report.parts).toBe(5);
  });
});

// ───────────────────────── 库与例程：接线点不是元件 ─────────────────────────

describe('元件库 / 例程：接线点不露面', () => {
  test('不进元件库清单（listParts），不在 PART_DEFS', () => {
    expect(PART_DEFS[JUNCTION_TYPE]).toBeUndefined();
    expect(listParts().some((d) => d.type === JUNCTION_TYPE)).toBe(false);
  });

  test('例程里的接线点都是在干活的：每个至少接着 2 根线（木西板例程拿它当「节点 Dx」，别的例程没有）', () => {
    for (const ex of EXAMPLES) {
      const doc = ex.project.circuit;
      for (const j of doc.parts.filter((p) => p.type === JUNCTION_TYPE)) {
        const n = doc.wires.filter((w) => w.a.part === j.id || w.b.part === j.id).length;
        expect(n, `${ex.name} 的接线点 ${j.id}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  test('demoJunctionDoc：带一个接线点，接它的线有 3 根，computeNets 同网', () => {
    const doc = demoJunctionDoc();
    const j = doc.parts.filter((p) => p.type === JUNCTION_TYPE);
    expect(j.length).toBe(1);
    expect(doc.wires.filter((w) => w.a.part === j[0].id || w.b.part === j[0].id).length).toBe(3);
    const nets = computeNets(doc);
    const n = nets.netOf.get(`${j[0].id}:${JUNCTION_PIN}`);
    expect(nets.netOf.get('jdemo-res:b')).toBe(n);
    expect(nets.netOf.get('jdemo-led:a')).toBe(n);
    expect(nets.netOf.get('jdemo-btn:1')).toBe(n);
  });
});

// ───────────────────────── 存取：存档 / 草稿 ─────────────────────────

describe('存取：带接线点的文档原样存、原样读', () => {
  test('存档内容（{sncc, project}）读回来：接线点还在、坐标分毫不动', () => {
    const project = {
      name: '带接点的实验',
      source: 'void main() {}',
      circuit: junctionCircuit(),
      clockHz: 11059200,
      model: 'small' as const,
    };
    const r = parseProjectContent(JSON.stringify({ sncc: '1', project }));
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    const j = r.project.circuit.parts.find((p) => p.type === JUNCTION_TYPE);
    expect(j).toBeDefined();
    expect([j!.x, j!.y]).toEqual([140, 170]);
    expect(r.project.circuit.wires.length).toBe(4);
  });

  test('草稿（localStorage）写进去再读回来：接线点还在（loadStoredProject 的校验认它）', async () => {
    // 测试环境是 node，本来没有 localStorage：装一个假的了再写草稿（照 projectDraft.test 的做法）
    const backing = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, String(v));
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => backing.clear(),
      key: (i: number) => [...backing.keys()][i] ?? null,
      get length() {
        return backing.size;
      },
    });
    try {
      appStore.set({
        project: { name: '草稿', source: '', clockHz: 11059200, model: 'small', circuit: junctionCircuit() },
      });
      flushDraft();
      expect(backing.get('sncc.project.v1') ?? '').toContain('junction'); // 草稿真的写下去了
      // 重新加载 store 模块：走真的 loadStoredProject 读回路径
      vi.resetModules();
      const fresh = await import('../src/store');
      const circuit = fresh.appStore.get().project.circuit;
      const j = circuit.parts.find((p) => p.type === JUNCTION_TYPE);
      expect(j).toBeDefined();
      expect([j!.x, j!.y]).toEqual([140, 170]);
      expect(circuit.wires.length).toBe(4);
      // 导线也原样：显式拐点没被丢
      const w2 = circuit.wires.find((w) => w.id === 'w2');
      expect(w2?.via).toEqual([[140, 155]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
