/**
 * 电路体检：说出这份电路「乱在哪」，并给一个 0~100 的整齐度分数。
 * 纯函数，只读 CircuitDoc；判定口径见 geom.ts 头上的说明（照 work/A4/audit.ts 校准过、但不依赖窗口大小）。
 *
 * 分数的算法（全乱 0、全整齐 100）：
 *   扣分项按「给学生添的麻烦」定权重——点不到 / 穿件 / 叠件直接违反例程的摆线标准（规矩：每根线至少 60% 点得到、
 *   元件外框中心点下去选中的是它自己、不同网络的线不叠在一起），扣得重；离格 / 没对齐只是看着不整齐，扣得轻：
 *     - 一个元件外框中心点不到自己        −4
 *     - 一对元件外框互相压着              −5
 *     - 一根线穿过别人的外框（线×元件计）  −4
 *     - 一根线点得到的长度不到 60%         −4
 *     - 一处不同网络的线共线叠在一起       −3
 *     - 一个元件坐标不在拖动网格上（2 的倍数） −1，这类最多扣 10
 *     - 一个元件和同类型的同排 / 同列差着几个像素 −1，这类最多扣 10
 *   penalty 全部加起来（最多 100），分数 = 100 − penalty。
 *     - 一对异网导线交叉（X 形相交）    −0.25，这类最多扣 15
 *   交叉不影响通电，扣得最轻；但学生眼里的「乱」大头就是交叉和斜线，所以也计分（2026-12-18 加）。
 *   扣分的原始值（不封底）用 penaltyOf 单独给出来：分数在电路很乱时会封到 0，
 *   比较整理前后「到底好了多少」得用不封底的 penalty（tidyCircuit 判退步用它）。
 */
import { JUNCTION_TYPE, type CircuitDoc } from '@sncc/circuit';
import { defOf, labelFor } from '../circuitUtil';
import {
  buildWorld,
  ENDPOINT_NEAR,
  overlapLen,
  partCenterClickable,
  probeRoute,
  segCross,
  type Route,
  type World,
  type WorldPart,
} from './geom';
import type { Pt } from '../circuitUtil';

/** 拖动元件的吸附格（Canvas.tsx 里的 GRID）：坐标是它的倍数算「在格上」 */
export const PART_GRID = 2;
/** 同排 / 同列判定：坐标差不超过这么多算「差几个像素」（引脚间距 20 的一半再多一点） */
export const ALIGN_TOL = 12;

/** 扣分权重（见文件头说明） */
export const SCORE_WEIGHTS = {
  unclickablePart: 4,
  overlapPair: 5,
  through: 4,
  below60: 4,
  overlapNet: 3,
  offGrid: 1,
  offGridCap: 10,
  misaligned: 1,
  misalignedCap: 10,
  crossPair: 0.25,
  crossPairCap: 15,
};

export interface TidyReport {
  parts: number;
  wires: number;
  /** 坐标不在 2 的倍数网格上的元件 */
  offGrid: string[];
  /** 互相压着的元件对（后面的外框把前面的外框中心盖住了——点下去选不中自己的那一种） */
  overlapPairs: Array<[string, string]>;
  /** 同类型同排 / 同列里差着几个像素的元件（该对齐没对齐） */
  misaligned: string[];
  /** 线穿过了不是它两端的元件（线×元件） */
  through: Array<{ wire: string; part: string; len: number }>;
  /** 不同网络的线共线叠在一起的对 */
  overlapNet: Array<{ a: string; b: string; len: number }>;
  /** 异网导线交叉的对（X 形相交；共线叠线不算，那归 overlapNet） */
  crossPairs: Array<{ a: string; b: string }>;
  /** 点得到的长度不到 60% 的线 */
  below60: Array<{ id: string; ratio: number }>;
  /** 外框中心点下去选不中自己的元件 */
  unclickableParts: string[];
  /** 各类问题的数目（对比整理前后用） */
  counts: {
    offGrid: number;
    overlapPairs: number;
    misaligned: number;
    through: number;
    overlapNet: number;
    crossPairs: number;
    below60: number;
    unclickableParts: number;
  };
  /** 整齐度 0~100（全乱 0、全整齐 100；算法见文件头） */
  score: number;
  /** 最低的几根线的可点比例（报告用） */
  worstWires: Array<{ id: string; ratio: number }>;
}

/** 元件坐标在不在拖动网格（2 的倍数）上 */
export function onGrid(x: number, y: number): boolean {
  return x % PART_GRID === 0 && y % PART_GRID === 0;
}

export interface AlignCluster {
  /** 'row' = 同一排（y 相近、左右排开）；'col' = 同一列 */
  axis: 'row' | 'col';
  type: string;
  /** 参与这排 / 列的元件 id */
  ids: string[];
  /** 应该对齐到的坐标 */
  target: number;
  /** 差着几个像素的成员 */
  misaligned: Array<{ id: string; from: number; to: number }>;
}

/**
 * 找「同类型的同排 / 同列」：同类型的元件里，y 相近（差 ≤ ALIGN_TOL）且左右排开（外框不相交）的是一排；
 * x 相近且上下排开的是一列。一排 / 列里坐标不统一的，算出该对齐到的位置（取多数，平票取中间值，再吸附到网格）。
 * 只找同类型的：例程里不同类型的元件本来就有意错开（电阻比灯高 10 这种），不能拉齐。
 */
export function findAlignClusters(parts: WorldPart[]): AlignCluster[] {
  const byType = new Map<string, WorldPart[]>();
  for (const p of parts) byType.set(p.inst.type, [...(byType.get(p.inst.type) ?? []), p]);
  const clusters: AlignCluster[] = [];
  for (const [type, group] of byType) {
    if (group.length < 2) continue;
    clusters.push(...clustersFor(group, type, 'row'), ...clustersFor(group, type, 'col'));
  }
  return clusters;
}

function clustersFor(group: WorldPart[], type: string, axis: 'row' | 'col'): AlignCluster[] {
  // row：按 y 聚类，x 排开；col：按 x 聚类，y 排开
  const byCoord = (p: WorldPart): number => (axis === 'row' ? p.inst.y : p.inst.x);
  const spans = (p: WorldPart): [number, number] =>
    axis === 'row' ? [p.box.x0, p.box.x1] : [p.box.y0, p.box.y1];
  const sorted = [...group].sort((a, b) => byCoord(a) - byCoord(b));
  const out: AlignCluster[] = [];
  let cluster: WorldPart[] = [];
  const flush = (): void => {
    if (cluster.length < 2) {
      cluster = [];
      return;
    }
    // 同排 / 列要求沿排的方向互不搭界（外框相交 = 叠件，归「叠件」管，不归「对齐」管）
    const disjoint = ((): boolean => {
      const arr = [...cluster].sort((a, b) => spans(a)[0] - spans(b)[0]);
      for (let i = 1; i < arr.length; i++) {
        if (arr[i].box.x0 < arr[i - 1].box.x1 - 0.5) return false;
      }
      return true;
    })();
    if (axis === 'col') {
      // 列：要 y 方向排开
      const arr = [...cluster].sort((a, b) => a.box.y0 - b.box.y0);
      const disjointY = arr.every((p, i) => i === 0 || p.box.y0 >= arr[i - 1].box.y1 - 0.5);
      if (!disjointY) {
        cluster = [];
        return;
      }
    } else if (!disjoint) {
      cluster = [];
      return;
    }
    const coords = cluster.map(byCoord);
    const counts = new Map<number, number>();
    for (const c of coords) counts.set(c, (counts.get(c) ?? 0) + 1);
    const maxCount = Math.max(...counts.values());
    let candidates = [...counts.entries()].filter(([, n]) => n === maxCount).map(([c]) => c).sort((a, b) => a - b);
    let target = candidates[Math.floor((candidates.length - 1) / 2)];
    // 目标也吸附到网格上（2 的倍数），别把元件挪到半格上
    target = Math.round(target / PART_GRID) * PART_GRID;
    const misaligned = cluster
      .filter((p) => byCoord(p) !== target && Math.abs(byCoord(p) - target) <= ALIGN_TOL)
      .map((p) => ({ id: p.inst.id, from: byCoord(p), to: target }));
    if (misaligned.length) out.push({ axis, type, ids: cluster.map((p) => p.inst.id), target, misaligned });
    cluster = [];
  };
  for (const p of sorted) {
    if (cluster.length && byCoord(p) - byCoord(cluster[cluster.length - 1]) > ALIGN_TOL) flush();
    cluster.push(p);
  }
  flush();
  return out;
}

/** 给一份电路做体检 */
export function tidyReport(doc: CircuitDoc): TidyReport {
  const world: World = buildWorld(doc);
  const offGrid: string[] = [];
  const overlapPairs: Array<[string, string]> = [];
  const unclickableParts: string[] = [];
  const through: Array<{ wire: string; part: string; len: number }> = [];
  const overlapNet: Array<{ a: string; b: string; len: number }> = [];
  const below60: Array<{ id: string; ratio: number }> = [];
  const worstWires: Array<{ id: string; ratio: number }> = [];

  for (const wp of world.parts) {
    // 接线点不是元件：不扣「离格 / 叠件 / 点不到」的分（它钉在导线身上，位置本来就不在格上）
    if (wp.inst.type === JUNCTION_TYPE) continue;
    if (!onGrid(wp.inst.x, wp.inst.y)) offGrid.push(wp.inst.id);
  }
  // 「叠件」的判定照点选的实际情况来：外框比画出来的符号大一圈（整个外框都是可点区），
  // 例程里本来就有意让外框贴着甚至搭着摆（横排电阻上下紧挨着，外框搭 20 像素、符号并不重叠）。
  // 所以只算「排在后面的外框把前面的外框中心盖住了」的对——这才是点下去选不中自己的那一种。
  for (let i = 0; i < world.parts.length; i++) {
    if (world.parts[i].inst.type === JUNCTION_TYPE) continue;
    for (let j = i + 1; j < world.parts.length; j++) {
      if (world.parts[j].inst.type === JUNCTION_TYPE) continue;
      const a = world.parts[i];
      const b = world.parts[j];
      const ca = { x: (a.box.x0 + a.box.x1) / 2, y: (a.box.y0 + a.box.y1) / 2 };
      const cb = { x: (b.box.x0 + b.box.x1) / 2, y: (b.box.y0 + b.box.y1) / 2 };
      const aCovered = inBoxOf(ca, b.box);
      const bCovered = inBoxOf(cb, a.box);
      if (aCovered || bCovered) overlapPairs.push([a.inst.id, b.inst.id]);
    }
  }
  for (let i = 0; i < world.parts.length; i++) {
    if (world.parts[i].inst.type === JUNCTION_TYPE) continue;
    if (!partCenterClickable(i, world.parts[i], world, labelFor(world.parts[i].inst, doc))) unclickableParts.push(world.parts[i].inst.id);
  }
  for (const route of world.routes) {
    const probe = probeRoute(route, world);
    for (const t of probe.through) through.push({ wire: route.wire.id, part: t.part, len: Math.round(t.len) });
    if (probe.ratio < 0.6) below60.push({ id: route.wire.id, ratio: probe.ratio });
    worstWires.push({ id: route.wire.id, ratio: probe.ratio });
  }
  // 异网叠线：两个网络的线共线叠在一起（同网的线并排是正常的，不算）
  const netOfRoute = routeNetOf(doc, world);
  for (let i = 0; i < world.routes.length; i++) {
    for (let j = i + 1; j < world.routes.length; j++) {
      const A = world.routes[i];
      const B = world.routes[j];
      const na = netOfRoute.get(A.wire.id);
      const nb = netOfRoute.get(B.wire.id);
      if (na === undefined || nb === undefined || na === nb) continue;
      const ov = overlapLen(A, B);
      if (ov > 0) overlapNet.push({ a: A.wire.id, b: B.wire.id, len: Math.round(ov) });
    }
  }
  const misaligned = findAlignClusters(world.parts.filter((p) => p.inst.type !== JUNCTION_TYPE)).flatMap((c) => c.misaligned.map((m) => m.id));
  // 异网交叉：两个不同网络的导线的折线段真正相交成 X（共线叠线不算，那归 overlapNet；同引脚碰头不算）
  const crossPairs = crossPairsOf(world.routes, netOfRoute);

  const counts = {
    offGrid: offGrid.length,
    overlapPairs: overlapPairs.length,
    misaligned: [...new Set(misaligned)].length,
    through: through.length,
    overlapNet: overlapNet.length,
    crossPairs: crossPairs.length,
    below60: below60.length,
    unclickableParts: unclickableParts.length,
  };
  return {
    parts: world.parts.length,
    wires: world.routes.length,
    offGrid,
    overlapPairs,
    misaligned: [...new Set(misaligned)],
    through,
    overlapNet,
    crossPairs,
    below60,
    unclickableParts,
    counts,
    score: scoreOf(counts),
    worstWires: worstWires.sort((a, b) => a.ratio - b.ratio).slice(0, 5),
  };
}

function inBoxOf(p: { x: number; y: number }, b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
}

/** 扣分的原始值（不封底、不取整）：分数在很乱时会封到 0，比较「整理前后好了多少」要用这个 */
export function penaltyOf(counts: TidyReport['counts']): number {
  return (
    SCORE_WEIGHTS.unclickablePart * counts.unclickableParts +
    SCORE_WEIGHTS.overlapPair * counts.overlapPairs +
    SCORE_WEIGHTS.through * counts.through +
    SCORE_WEIGHTS.below60 * counts.below60 +
    SCORE_WEIGHTS.overlapNet * counts.overlapNet +
    Math.min(SCORE_WEIGHTS.offGridCap, SCORE_WEIGHTS.offGrid * counts.offGrid) +
    Math.min(SCORE_WEIGHTS.misalignedCap, SCORE_WEIGHTS.misaligned * counts.misaligned) +
    Math.min(SCORE_WEIGHTS.crossPairCap, SCORE_WEIGHTS.crossPair * counts.crossPairs)
  );
}

/** 由扣分数算整齐度（权重与上限见文件头） */
export function scoreOf(counts: TidyReport['counts']): number {
  return Math.max(0, 100 - Math.min(100, penaltyOf(counts)));
}

/** 异网交叉对：两根不同网络导线的折线段真正相交成 X（共线不算、同引脚碰头不算，口径和 app/tests/wire-health.ts 一致） */
function crossPairsOf(routes: Route[], netOfRoute: Map<string, number>): Array<{ a: string; b: string }> {
  // 包围盒粗筛：包围盒都不搭界的两根线不可能交叉
  const bbox = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
  for (const r of routes) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of r.pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    bbox.set(r.wire.id, { x0, y0, x1, y1 });
  }
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < ENDPOINT_NEAR;
  const out: Array<{ a: string; b: string }> = [];
  for (let i = 0; i < routes.length; i++) {
    const A = routes[i];
    const na = netOfRoute.get(A.wire.id);
    for (let j = i + 1; j < routes.length; j++) {
      const B = routes[j];
      const nb = netOfRoute.get(B.wire.id);
      if (na === undefined || nb === undefined || na === nb) continue;
      const ba = bbox.get(A.wire.id)!;
      const bb = bbox.get(B.wire.id)!;
      if (ba.x0 > bb.x1 || bb.x0 > ba.x1 || ba.y0 > bb.y1 || bb.y0 > ba.y1) continue;
      let found = false;
      for (let s = 1; s < A.pts.length && !found; s++) {
        for (let t = 1; t < B.pts.length && !found; t++) {
          const p1 = A.pts[s - 1];
          const p2 = A.pts[s];
          const q1 = B.pts[t - 1];
          const q2 = B.pts[t];
          if (near(p1, q1) || near(p1, q2) || near(p2, q1) || near(p2, q2)) continue;
          if (segCross(p1, p2, q1, q2)) found = true;
        }
      }
      if (found) out.push({ a: A.wire.id, b: B.wire.id });
    }
  }
  return out;
}

/** 每根线所属的网络号（同两端引脚同网；这里用并查集的简化版：只要两根线共享任一引脚就算同网） */
export function routeNetOf(doc: CircuitDoc, world: World): Map<string, number> {
  // 不引 computeNets（它算的是引脚级网络，线级同网判定用它就够了）：并查集按引脚键合并
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let cur = k;
    for (;;) {
      const p = parent.get(cur);
      if (p === undefined || p === cur) {
        parent.set(cur, cur);
        return cur;
      }
      cur = p;
    }
  };
  for (const w of doc.wires) {
    const ka = world.pins.has(`${w.a.part}:${w.a.pin}`) ? `${w.a.part}:${w.a.pin}` : null;
    const kb = world.pins.has(`${w.b.part}:${w.b.pin}`) ? `${w.b.part}:${w.b.pin}` : null;
    if (!ka || !kb) continue;
    const ra = find(ka);
    const rb = find(kb);
    if (ra !== rb) parent.set(ra, rb);
  }
  // VCC / GND 符号按名字全局相连（和 computeNets 一致）
  const powerRoots = new Map<string, string>();
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def || (inst.type !== 'vcc' && inst.type !== 'gnd')) continue;
    for (const pin of def.pins) {
      if (pin.name !== 'vcc' && pin.name !== 'gnd') continue;
      const k = `${inst.id}:${pin.name}`;
      if (!world.pins.has(k)) continue;
      const r = find(k);
      if (!powerRoots.has(pin.name)) powerRoots.set(pin.name, r);
      else {
        const r0 = powerRoots.get(pin.name)!;
        if (r0 !== r) parent.set(r, r0);
      }
    }
  }
  const rootToNet = new Map<string, number>();
  const out = new Map<string, number>();
  for (const w of doc.wires) {
    const ka = `${w.a.part}:${w.a.pin}`;
    const kb = `${w.b.part}:${w.b.pin}`;
    if (!world.pins.has(ka) || !world.pins.has(kb)) continue;
    const root = find(ka);
    let net = rootToNet.get(root);
    if (net === undefined) {
      net = rootToNet.size;
      rootToNet.set(root, net);
    }
    out.set(w.id, net);
  }
  return out;
}
