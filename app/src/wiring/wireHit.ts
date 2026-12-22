/**
 * 拖线时「线头能不能落到某根已有导线上」的纯几何判定（WI2 2026-12-17）。
 *
 * 画布在拖线 / 点-点等第二个点时，除了吸附引脚，还要找「线身上离鼠标最近的点」：
 *   - nearestPointOnWire：一条折线上离查询点最近的点（点到每一段的垂足，斜段也算，端点顶到头）；
 *   - wireAt：一堆候选折线里挑最近的，距离超过 maxDist（世界单位，调用方用 屏幕像素/scale 换算）回 null。
 * 不读 CircuitDoc、不碰 React——折线由调用方从画布当前显示的导线几何里拿（Canvas.tsx 的 wireGeom），
 * 保证「吸到的地方」和「看到的线」永远是同一条。
 */

/** 折线上离查询点最近的一个点：坐标、世界距离、所在段号（p1 = pts[i-1]，p2 = pts[seg]） */
export interface PointOnWire {
  x: number;
  y: number;
  dist: number;
  seg: number;
}

/** 点到一条折线的最近点：逐段算垂足（钳在段内），取最近的。折线少于两个点回 null */
export function nearestPointOnWire(pts: ReadonlyArray<readonly [number, number]>, qx: number, qy: number): PointOnWire | null {
  if (!pts || pts.length < 2) return null;
  let best: PointOnWire | null = null;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const l2 = vx * vx + vy * vy;
    let t = l2 > 0 ? ((qx - x1) * vx + (qy - y1) * vy) / l2 : 1; // 零长段：就近点算段尾
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = x1 + t * vx;
    const y = y1 + t * vy;
    const d = Math.hypot(qx - x, qy - y);
    if (!best || d < best.dist) best = { x, y, dist: d, seg: i };
  }
  return best;
}

/** wireAt 的候选：一根导线的编号和它此刻显示的折线 */
export interface WireCandidate {
  id: string;
  pts: ReadonlyArray<readonly [number, number]>;
}

/** 命中结果：哪根线、线身上哪个点 */
export interface WireHit {
  id: string;
  x: number;
  y: number;
  dist: number;
}

/** 在候选折线里找离 (qx, qy) 最近的一根：距离 ≤ maxDist（世界单位）才要，都够不着回 null */
export function wireAt(wires: ReadonlyArray<WireCandidate>, qx: number, qy: number, maxDist: number): WireHit | null {
  let best: WireHit | null = null;
  for (const w of wires) {
    const p = nearestPointOnWire(w.pts, qx, qy);
    if (!p) continue;
    if (p.dist > maxDist) continue;
    if (!best || p.dist < best.dist) best = { id: w.id, x: p.x, y: p.y, dist: p.dist };
  }
  return best;
}
