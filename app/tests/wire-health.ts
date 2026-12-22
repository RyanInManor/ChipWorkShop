/**
 * 内置例程走线体检（A4）：对全部内置例程静态计算
 *   a. 每根导线 ≥60% 的长度点得到（沿线采样点是否落在遮挡物里）；
 *   b. 每个元件外框中心点下去选中的是它自己；
 *   c. 任何导线不穿过「不是它两端」的元件外框；
 *   d. 不同网络导线不共线重叠。
 * 各例程自己的测试直接调 analyzeCircuit(doc)，别再抄算法（2026-12-17 从 example-wire-health.test.ts 里抽出来的）。
 *
 * 静态算法照逐点实测的点击结果校准：
 *   - 采样点沿线取（0.05..0.95，步长 2%），坐标按屏幕像素取整后再回到世界坐标；
 *   - 遮挡物：其他元件的外框（含边界）、所有引脚的命中圆（半径 6 世界像素）、
 *     排在后面的导线的命中描边（10 屏幕像素 ≈ 5/scale 世界像素）；
 *   - 视图：装载例程自动适应窗口（Canvas.tsx fitView：面板 871×718、上下留白、上限 1.5）。
 * 与浏览器实测（ui-shot + ui-hitmeasure）对过：14 个例程逐根导线的点中率一致
 * （最低点中率逐例相等；曾对不上的 8×8 w10——竖线贴着两片芯片外框左缘、
 *   静态 83% / 浏览器 56%——已把线挪进 706 的空档，两边都量得 88%）。
 * 占位框按转过 / 翻过以后的尺寸算（partSize），和界面里的命中框、缩放一致。
 */
import { computeNets, wireRoute, pinPositions, partSize, defOf, pinKey, labelFor } from '../src/circuitUtil';
import { JUNCTION_TYPE, type CircuitDoc, type PartDef, type PartInst } from '@sncc/circuit';

export const PANEL_W = 871;
export const PANEL_H = 718;
export const PANEL_LEFT = 320;
export const PANEL_TOP = 90;
export const PIN_R = 6;
export const MIN_RATIO = 0.6;
export const MIN_THROUGH = 2; // 穿件长度阈值（px），小于它不算穿（贴边不算）
export const MIN_OVERLAP = 1.5; // 共线重叠阈值（px）

type Pt = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }

export function fitScale(doc: CircuitDoc): number {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def); // 占位框按转过/翻过以后的算
    minX = Math.min(minX, inst.x);
    minY = Math.min(minY, inst.y - 20);
    maxX = Math.max(maxX, inst.x + ps.w);
    maxY = Math.max(maxY, inst.y + ps.h);
  }
  return Math.max(0.1, Math.min(4, Math.min((PANEL_W - 100) / (maxX - minX), (PANEL_H - 100) / (maxY - minY), 1.5)));
}

interface Route { id: string; pts: Pt[]; len: number; cum: number[]; a: string; b: string; net: number | undefined; order: number }

export function analyzeCircuit(doc: CircuitDoc) {
  const scale = fitScale(doc);
  const hitHalf = 5 / scale;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def);
    minX = Math.min(minX, inst.x);
    minY = Math.min(minY, inst.y - 20);
    maxX = Math.max(maxX, inst.x + ps.w);
    maxY = Math.max(maxY, inst.y + ps.h);
  }
  const tx = (PANEL_W - (maxX - minX) * scale) / 2 - minX * scale;
  const ty = (PANEL_H - (maxY - minY) * scale) / 2 - minY * scale;

  const boxes = new Map<string, { inst: PartInst; def: PartDef; box: Box; w: number; h: number }>();
  const allPins: Array<{ x: number; y: number; part: string; name: string }> = [];
  doc.parts.forEach((inst) => {
    const def = defOf(inst);
    if (!def) return;
    const ps = partSize(inst, def);
    // 接线点是 0×0 的隐形元件：不挡鼠标、没有「点上去选不选得中」这回事，只留它的引脚
    if (inst.type !== JUNCTION_TYPE) boxes.set(inst.id, { inst, def, w: ps.w, h: ps.h, box: { x0: inst.x, y0: inst.y, x1: inst.x + ps.w, y1: inst.y + ps.h } });
    for (const p of pinPositions(inst, def)) allPins.push({ x: p.x, y: p.y, part: inst.id, name: p.name });
  });
  const inBox = (px: number, py: number, box: Box, pad: number): boolean =>
    px >= box.x0 - pad && px <= box.x1 + pad && py >= box.y0 - pad && py <= box.y1 + pad;
  const nets = computeNets(doc);

  const routes: Route[] = [];
  for (const w of doc.wires) {
    const pa = allPins.find((p) => p.part === w.a.part && p.name === w.a.pin);
    const pb = allPins.find((p) => p.part === w.b.part && p.name === w.b.pin);
    if (!pa || !pb) continue;
    const pts = wireRoute(w, pa, pb);
    let len = 0;
    const cum: number[] = [0];
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(len);
    }
    routes.push({ id: w.id, pts, len, cum, a: pinKey(w.a), b: pinKey(w.b), net: nets.netOf.get(pinKey(w.a)), order: routes.length });
  }

  // a. 每根导线的点中率
  const ratios = new Map<string, number>();
  const through: Array<{ wire: string; part: string; type: string; len: number }> = [];
  const overlapDiff: Array<{ a: string; b: string; len: number }> = [];
  let crossDiff = 0;
  const crossPairs: Array<{ a: string; b: string }> = [];
  for (const route of routes) {
    const { pts, len, cum } = route;
    let ok = 0;
    let n = 0;
    for (let g = 0.05; g < 1; g += 0.02) {
      const d = len * g;
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      const segLen = cum[i] - cum[i - 1] || 1;
      const t = (d - cum[i - 1]) / segLen;
      const wx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
      const wy = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
      const sx = Math.round(PANEL_LEFT + tx + wx * scale);
      const sy = Math.round(PANEL_TOP + ty + wy * scale);
      const px = (sx - PANEL_LEFT - tx) / scale;
      const py = (sy - PANEL_TOP - ty) / scale;
      n++;
      let blocked = false;
      for (const [, { box }] of boxes) {
        if (inBox(px, py, box, 0)) { blocked = true; break; }
      }
      if (!blocked && allPins.some((p) => Math.hypot(p.x - px, p.y - py) <= PIN_R)) blocked = true;
      if (!blocked) {
        for (const o of routes) {
          if (o.order <= route.order) continue;
          let best = Infinity;
          for (let k = 1; k < o.pts.length; k++) {
            const [x1, y1] = o.pts[k - 1];
            const [x2, y2] = o.pts[k];
            const vx = x2 - x1, vy = y2 - y1;
            const l2 = vx * vx + vy * vy;
            let tt = l2 ? ((px - x1) * vx + (py - y1) * vy) / l2 : 0;
            tt = Math.max(0, Math.min(1, tt));
            best = Math.min(best, Math.hypot(px - (x1 + tt * vx), py - (y1 + tt * vy)));
          }
          if (best <= hitHalf) { blocked = true; break; }
        }
      }
      if (!blocked) ok++;
    }
    ratios.set(route.id, n ? ok / n : 1);
  }

  // c. 穿件（非两端元件的外框）
  const segRectLen = (p1: Pt, p2: Pt, r: Box): number => {
    let t0 = 0, t1 = 1;
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    for (const [pp, qq] of [[-dx, p1[0] - r.x0], [dx, r.x1 - p1[0]], [-dy, p1[1] - r.y0], [dy, r.y1 - p1[1]]] as Array<[number, number]>) {
      if (pp === 0) { if (qq < 0) return 0; continue; }
      const t = qq / pp;
      if (pp < 0) { if (t > t1) return 0; if (t > t0) t0 = t; } else { if (t < t0) return 0; if (t < t1) t1 = t; }
    }
    return (t1 - t0) * Math.hypot(dx, dy);
  };
  for (const r of routes) {
    const endParts = new Set([r.a.split(':')[0], r.b.split(':')[0]]);
    for (let seg = 1; seg < r.pts.length; seg++) {
      const p1 = r.pts[seg - 1], p2 = r.pts[seg];
      for (const [pid, { inst, box }] of boxes) {
        const inset: Box = { x0: box.x0 + 1.5, y0: box.y0 + 1.5, x1: box.x1 - 1.5, y1: box.y1 - 1.5 };
        const L = segRectLen(p1, p2, inset);
        if (L <= MIN_THROUGH) continue;
        if (!endParts.has(pid)) through.push({ wire: r.id, part: pid, type: inst.type, len: Math.round(L) });
      }
    }
  }

  // d. 不同网络导线共线重叠 + 异网交叉
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.75;
  const collinearOverlap = (p1: Pt, p2: Pt, q1: Pt, q2: Pt): number => {
    const det = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[1] - r[1]) - (s[1] - r[1]) * (t[0] - r[0]);
    if (Math.abs(det(p1, p2, q1)) > 0.5 || Math.abs(det(p1, p2, q2)) > 0.5) return 0;
    const dot = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[0] - r[0]) + (s[1] - r[1]) * (t[1] - r[1]);
    const l2 = dot(p1, p2, p2);
    if (!l2) return 0;
    const proj = (p: Pt): number => dot(p1, p2, p) / l2;
    const a = [proj(q1), proj(q2)].sort((x, y) => x - y);
    return (Math.min(a[1], 1) - Math.max(a[0], 0)) * Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  };
  const cross = (p1: Pt, p2: Pt, q1: Pt, q2: Pt): boolean => {
    const det = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[1] - r[1]) - (s[1] - r[1]) * (t[0] - r[0]);
    const d1 = det(q1, q2, p1), d2 = det(q1, q2, p2), d3 = det(p1, p2, q1), d4 = det(p1, p2, q2);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const A = routes[i], B = routes[j];
      const sameNet = A.net !== undefined && A.net === B.net;
      for (let s = 1; s < A.pts.length; s++) {
        for (let t = 1; t < B.pts.length; t++) {
          const p1 = A.pts[s - 1], p2 = A.pts[s], q1 = B.pts[t - 1], q2 = B.pts[t];
          if (near(p1, q1) || near(p1, q2) || near(p2, q1) || near(p2, q2)) continue;
          if (!sameNet) {
            const ov = collinearOverlap(p1, p2, q1, q2);
            if (ov > MIN_OVERLAP) overlapDiff.push({ a: A.id, b: B.id, len: Math.round(ov) });
            if (cross(p1, p2, q1, q2)) {
              crossDiff++;
              crossPairs.push({ a: A.id, b: B.id });
            }
          }
        }
      }
    }
  }

  // b. 元件外框中心点下去选中的是它自己（照 ui-hitmeasure 的实际行为：
  // 中心取 body <g> 的包围盒中心——标签文字把包围盒上探 17px，宽度按字数估）
  const unclickable: string[] = [];
  const LABEL_TOP = 17;
  const order = new Map<string, number>();
  [...boxes.keys()].forEach((k, i) => order.set(k, i));
  for (const [id, { inst, w, h, box }] of boxes) {
    const label = labelFor(inst, doc);
    const centers: Array<[number, number]> = [5.5, 6.8, 8].map((cw) => {
      const gw = Math.max(w, label.length * cw);
      return [gw / 2, (h - LABEL_TOP) / 2];
    });
    let ok = true;
    for (const [ccx, ccy] of centers) {
      const sx = Math.round(PANEL_LEFT + tx + (inst.x + ccx) * scale);
      const sy = Math.round(PANEL_TOP + ty + (inst.y + ccy) * scale);
      const px = (sx - PANEL_LEFT - tx) / scale;
      const py = (sy - PANEL_TOP - ty) / scale;
      let good = inBox(px, py, box, -0.5);
      if (good) {
        for (const [oid, o] of boxes) {
          if (oid === id) continue;
          if ((order.get(oid) ?? 0) <= (order.get(id) ?? 0)) continue;
          if (inBox(px, py, o.box, 0)) { good = false; break; }
        }
      }
      if (good && allPins.some((p) => p.part !== id && Math.hypot(p.x - px, p.y - py) <= PIN_R)) good = false;
      if (!good) ok = false;
    }
    if (!ok) unclickable.push(id);
  }

  return { scale, ratios, through, overlapDiff, crossDiff, crossPairs, unclickable, routes, nets, boxes };
}
