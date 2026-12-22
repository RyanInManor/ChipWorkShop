/**
 * 整理电路用的几何小工具：元件外框、导线折线、穿件 / 叠线 / 点不到的判定。
 * 判定口径按逐点量过的点中结果校准，但**不依赖窗口大小**：
 * 全部用世界坐标算，导线命中描边的半宽取固定的 5（屏幕 10px、缩放 1 时对应的世界半宽）。
 * 所以这里的数字和无头浏览器里量的会差一点（那边还要考虑画布裁掉的部分），相对比较（整理前 vs 后）是准的。
 */
import { defOf, partSize, pinPositions, wireRoute, type Pt } from '../circuitUtil';
import type { CircuitDoc, PartDef, PartInst, PinDef, Wire } from '@sncc/circuit';

/** 元件的可点外框（元件库里 size 那么大的一块透明矩形，画在导线上面）。转过 90° / 270° 的元件宽高是对调的，按 partSize 算 */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function partBox(inst: PartInst, def: PartDef): Box {
  const ps = partSize(inst, def);
  return { x0: inst.x, y0: inst.y, x1: inst.x + ps.w, y1: inst.y + ps.h };
}

export function boxArea(b: Box): number {
  return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
}

/** 两框相交区（不相交返回 null） */
export function boxIntersection(a: Box, b: Box): Box | null {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

export interface WorldPart {
  inst: PartInst;
  def: PartDef;
  box: Box;
}

/** 一份电路的世界坐标快照：每个元件的外框、每个引脚的位置、每根线的折线 */
export interface World {
  parts: WorldPart[];
  /** 引脚键 part:pin → 位置 */
  pins: Map<string, { x: number; y: number; part: string }>;
  /** 所有引脚的位置（点不到判定用：pin-hit 圆压在导线上面） */
  allPins: Array<{ x: number; y: number; part: string }>;
  routes: Route[];
}

export interface Route {
  wire: Wire;
  pts: Pt[];
  /** 折线总长 */
  len: number;
  /** 到第 i 段为止的累计长度（采样用） */
  cum: number[];
  /** 两端引脚键 */
  a: string;
  b: string;
  /** 两端的元件 id */
  endParts: [string, string];
  /** 画布上的叠放次序（doc.wires 的下标）：排在前面的导线画在下面，盖不住别人 */
  order: number;
}

/** 引脚键（和 circuitUtil.pinKey 一致，这里不引它省一次循环依赖） */
export function keyOf(part: string, pin: string): string {
  return `${part}:${pin}`;
}

/** 汇总一份电路的世界坐标（pinPositions 考虑翻转；wireRoute 照拐点 / 自动走线算折线） */
export function buildWorld(doc: CircuitDoc): World {
  const parts: WorldPart[] = [];
  const pins = new Map<string, { x: number; y: number; part: string }>();
  const allPins: Array<{ x: number; y: number; part: string }> = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    parts.push({ inst, def, box: partBox(inst, def) });
    for (const p of pinPositions(inst, def)) {
      const rec = { x: p.x, y: p.y, part: inst.id };
      pins.set(keyOf(inst.id, p.name), rec);
      allPins.push(rec);
    }
  }
  const routes: Route[] = [];
  for (const w of doc.wires) {
    const a = pins.get(keyOf(w.a.part, w.a.pin));
    const b = pins.get(keyOf(w.b.part, w.b.pin));
    if (!a || !b) continue;
    const pts = wireRoute(w, a, b);
    let len = 0;
    const cum: number[] = [0];
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(len);
    }
    routes.push({ wire: w, pts, len, cum, a: keyOf(w.a.part, w.a.pin), b: keyOf(w.b.part, w.b.pin), endParts: [w.a.part, w.b.part], order: routes.length });
  }
  return { parts, pins, allPins, routes };
}

/** 点到折线的最短距离 */
export function distToPolyline(px: number, py: number, pts: Pt[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    let t = len2 ? ((px - x1) * vx + (py - y1) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
    if (d < best) best = d;
  }
  return best;
}

/** 线段 p1→p2 落在矩形 r 里的长度（李绑斯基裁剪；不相交返回 0） */
export function segRectLen(p1: Pt, p2: Pt, r: Box): number {
  let t0 = 0;
  let t1 = 1;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const edges: Array<[number, number]> = [
    [-dx, p1[0] - r.x0],
    [dx, r.x1 - p1[0]],
    [-dy, p1[1] - r.y0],
    [dy, r.y1 - p1[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return 0;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return 0;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return 0;
      if (t < t1) t1 = t;
    }
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

/** 两条共线的线段的重叠长度（不共线返回 0） */
export function collinearOverlap(p1: Pt, p2: Pt, q1: Pt, q2: Pt): number {
  const det = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[1] - r[1]) - (s[1] - r[1]) * (t[0] - r[0]);
  if (Math.abs(det(p1, p2, q1)) > 0.5 || Math.abs(det(p1, p2, q2)) > 0.5) return 0;
  const dot = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[0] - r[0]) + (s[1] - r[1]) * (t[1] - r[1]);
  const l2 = dot(p1, p2, p2);
  if (!l2) return 0;
  const proj = (p: Pt): number => dot(p1, p2, p) / l2;
  const a = [proj(q1), proj(q2)].sort((x, y) => x - y);
  const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  return (Math.min(a[1], 1) - Math.max(a[0], 0)) * len;
}

/** 线段相交判定（返回交点；不相交返回 null） */
export function segCross(p1: Pt, p2: Pt, q1: Pt, q2: Pt): Pt | null {
  const det = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[1] - r[1]) - (s[1] - r[1]) * (t[0] - r[0]);
  const d1 = det(q1, q2, p1);
  const d2 = det(q1, q2, p2);
  const d3 = det(p1, p2, q1);
  const d4 = det(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const t = d3 / (d3 - d4);
    return [q1[0] + t * (q2[0] - q1[0]), q1[1] + t * (q2[1] - q1[1])];
  }
  return null;
}

// ── 判定的几个常数（和 audit.ts / 画布一致）──

/** pin-hit 圆的半径（世界坐标），引脚层画在最上面、压住导线 */
export const PIN_R = 6;
/** 穿件判定：外框先内缩这么多（贴边擦过不算） */
export const THROUGH_INSET = 1.5;
/** 穿件判定：穿进外框超过这个长度才算一根 */
export const THROUGH_MIN = 2;
/** 异网叠线：共线重叠超过这个长度算一处 */
export const OVERLAP_MIN = 1.5;
/** 两个端点离得比这近就不算叠线（同一引脚上的线碰头是正常的） */
export const ENDPOINT_NEAR = 0.75;
/** 点不到判定：别的导线的命中描边半宽（世界坐标；屏幕 10px、缩放 1 的对应值） */
export const WIRE_HIT_HALF = 5;
/** 元件名文字把包围盒往上探的大概高度（Canvas.tsx 里 label 画在 y=-7、11px 粗体） */
export const LABEL_TOP = 17;
/** 沿线采样的比例点（和 audit 一致：5%、7%、…、95%） */
export const SAMPLES: number[] = Array.from({ length: 47 }, (_, i) => 0.05 + i * 0.02);

export interface RouteProbe {
  /** 每根线能点到的比例（0~1） */
  ratio: number;
  /** 穿过不是它两端的元件：几处（线×元件）、一共穿进去多长 */
  through: Array<{ part: string; len: number }>;
  /** 穿过自己两端元件（仅供参考，不计分） */
  selfThroughLen: number;
}

function inBox(px: number, py: number, b: Box): boolean {
  return px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1;
}

/** 线段上离端点 p 最近的点离 q 足够近吗（叠线判定排除同引脚碰头） */
function nearPt(p: Pt, q: Pt): boolean {
  return Math.hypot(p[0] - q[0], p[1] - q[1]) < ENDPOINT_NEAR;
}

/**
 * 给一根线的折线做体检（在给定的世界里）：
 *  - ratio：按长度采样，采样点落在任何元件外框里 / 任何引脚的 pin-hit 圆里 / 排在它后面的导线命中描边里 = 被挡住。
 *  - through：穿进「不是它两端」的元件外框（内缩 1.5、超过 2 才算）
 * 比较两条候选走线时（pickRoute）传 opts：
 *  - excludeEnds：两端各这么大的比例段不采样（短的线两头被自己的元件框盖住的比例天然更大，不掐头去尾没法比）；
 *  - excludeEndParts：把「自己两端元件」的外框和引脚从遮挡里排除——线总要进到自己的引脚上，
 *    被自己两端的元件挡住是躲不掉的常数，比较两条候选时只看「别人的东西挡了多少」。
 */
export function probeRoute(route: Route, world: World, opts?: { excludeEnds?: number; excludeEndParts?: [string, string] }): RouteProbe {
  const { pts, len, cum } = route;
  const ex = opts?.excludeEndParts;
  let ok = 0;
  const samples = opts?.excludeEnds ? SAMPLES.filter((g) => g > opts.excludeEnds! && g < 1 - opts.excludeEnds!) : SAMPLES;
  const n = samples.length;
  for (const g of samples) {
    const d = len * g;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const segLen = cum[i] - cum[i - 1] || 1;
    const t = (d - cum[i - 1]) / segLen;
    const wx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
    const wy = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
    let covered = false;
    for (const p of world.parts) {
      if (ex && route.endParts.includes(p.inst.id)) continue;
      if (inBox(wx, wy, p.box)) {
        covered = true;
        break;
      }
    }
    if (!covered) {
      for (const p of world.allPins) {
        if (ex && route.endParts.includes(p.part)) continue;
        if (Math.hypot(p.x - wx, p.y - wy) <= PIN_R) {
          covered = true;
          break;
        }
      }
    }
    if (!covered) {
      for (const o of world.routes) {
        if (o.order <= route.order) continue; // 排在下面的导线盖不住它（画布 z 序：导线层按 doc.wires 顺序画）
        if (distToPolyline(wx, wy, o.pts) <= WIRE_HIT_HALF) {
          covered = true;
          break;
        }
      }
    }
    if (!covered) ok++;
  }
  const through: Array<{ part: string; len: number }> = [];
  let selfThroughLen = 0;
  for (let seg = 1; seg < pts.length; seg++) {
    const p1 = pts[seg - 1];
    const p2 = pts[seg];
    for (const p of world.parts) {
      const inset: Box = {
        x0: p.box.x0 + THROUGH_INSET,
        y0: p.box.y0 + THROUGH_INSET,
        x1: p.box.x1 - THROUGH_INSET,
        y1: p.box.y1 - THROUGH_INSET,
      };
      const L = segRectLen(p1, p2, inset);
      if (L <= THROUGH_MIN) continue;
      if (route.endParts.includes(p.inst.id)) selfThroughLen += L;
      else {
        const found = through.find((q) => q.part === p.inst.id);
        if (found) found.len += L;
        else through.push({ part: p.inst.id, len: L });
      }
    }
  }
  return { ratio: n ? ok / n : 1, through, selfThroughLen };
}

/** 两根线的折线之间的异网共线重叠总长（同引脚碰头不算） */
export function overlapLen(A: Route, B: Route): number {
  let total = 0;
  for (let s = 1; s < A.pts.length; s++) {
    for (let t = 1; t < B.pts.length; t++) {
      const p1 = A.pts[s - 1];
      const p2 = A.pts[s];
      const q1 = B.pts[t - 1];
      const q2 = B.pts[t];
      if (nearPt(p1, q1) || nearPt(p1, q2) || nearPt(p2, q1) || nearPt(p2, q2)) continue;
      const ov = collinearOverlap(p1, p2, q1, q2);
      if (ov > OVERLAP_MIN) total += ov;
    }
  }
  return total;
}

/** 元件「外框中心点下去选中的是它自己」吗（照 audit 的口径：名文字把包围盒上探，算几个候选中心都要选到自己；label 传 labelFor 的结果） */
export function partCenterClickable(idx: number, wp: WorldPart, world: World, label: string): boolean {
  const { inst, def, box } = wp;
  const ps = partSize(inst, def);
  const centers: Array<[number, number]> = [5.5, 6.8, 8].map((cw) => {
    const gw = Math.max(ps.w, label.length * cw);
    return [inst.x + gw / 2, inst.y + (ps.h - LABEL_TOP) / 2];
  });
  for (const [cx, cy] of centers) {
    if (!(cx >= box.x0 + 0.5 && cx <= box.x1 - 0.5 && cy >= box.y0 + 0.5 && cy <= box.y1 - 0.5)) return false;
    for (let j = 0; j < world.parts.length; j++) {
      if (j <= idx) continue; // 排在前面的被后面的压
      if (inBox(cx, cy, world.parts[j].box)) return false;
    }
    for (const p of world.allPins) {
      if (p.part !== inst.id && Math.hypot(p.x - cx, p.y - cy) <= PIN_R) return false;
    }
  }
  return true;
}

/** 引脚位置表（整理里挪元件后重算线端点用） */
export function pinMap(doc: CircuitDoc): Map<string, { x: number; y: number }> {
  const m = new Map<string, { x: number; y: number }>();
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    for (const p of pinPositions(inst, def)) m.set(keyOf(inst.id, p.name), { x: p.x, y: p.y });
  }
  return m;
}

/** 元件的引脚定义（整理里算引脚原始坐标用） */
export function pinDef(def: PartDef, name: string): PinDef | undefined {
  return def.pins.find((p) => p.name === name);
}
