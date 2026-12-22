/**
 * 自动走线：学生随手拉一根线、「帮我整理」重新走线时算形状用的纯函数（只读 CircuitDoc）。
 *
 * 和 circuitUtil.wireRoute（旧自动走线，一个 Z 形）的差别：这一套按元件占位框（partSize，含旋转/翻转）绕行——
 *   - 任何一段都不进任何元件的占位框（留 margin 边距，默认 8；A4 体检的「穿件」标准就是这么量的）；
 *   - 出脚先沿引脚外法线直行 ≥stub（默认 24）再拐，不从元件身侧直接拐走（串口 / 舵机 / 按键地都栽过的坑）；
 *   - 主体走线铺在间距 spacing 的方格上（默认按画布缩放取 ≥10/scale：导线的命中描边宽 10 屏幕像素，
 *     相邻两条车道都要能单独点中）；批量走线时逐根占用车道，后走的绝不和先走的共线叠在一起；
 *   - A* 带拐弯罚分，尽量少拐弯；交叉不是错（A4 之后例程里本来就有 184 处），踩到别的线经过的
 *     格子只加一点罚分，能躲就躲、躲不开就交叉。
 * 格子对齐让「占用车道」可以精确记账；引脚一般不在格子上——出脚段先把线引到格子上再交给 A*。
 * 元件围死了走不通时退回 wireRoute 的 Z 形，保证永远有得画（记不了账，但不会没线）。
 */
import { type CircuitDoc, type PinRef } from '@sncc/circuit';
import { defOf, partSize, pinKey, pinPositions, wirePoints, type Pt } from '../circuitUtil';

// ───────────────────────── 对外参数 ─────────────────────────

export interface RouteOptions {
  /** 画布当前的缩放倍数：车道间距按「≥ 10 / scale」取（Canvas 的导线命中描边 10 屏幕像素宽，见 canvas.css .wire-hit） */
  scale?: number;
  /** 元件占位框的避让边距（世界像素）。默认 8——要求是 ≥6，放宽一点免得贴着框边走 */
  margin?: number;
  /** 出脚直段的最短长度（世界像素）。默认 24 */
  stub?: number;
  /** 车道间距（世界像素）。不传按 scale 算（见 laneSpacing） */
  spacing?: number;
  /** 调试挂钩：哪根线没绕成、为什么。正式接入不用传 */
  debug?: (msg: string) => void;
}

/** 走线的任一端：引脚（正常连线），或一个裸坐标（拖线预览里还没吸附到引脚的那一头） */
export type WireEnd = PinRef | { x: number; y: number };

const DEFAULT_MARGIN = 8;
const DEFAULT_STUB = 24;
/** 主体走线离别的引脚中心至少这么远：引脚命中圆 r=6（Canvas.tsx .pin-hit），留一点余量 */
const PIN_CLEAR = 6.6;
/** 拐弯的代价（≈3 个格子）：少拐弯优先于路短一点 */
const TURN_COST = 40;
/** 踩到别的线经过的格子的代价：交叉不是错，但能少则少 */
const CROSS_COST = 10;
/** 出脚段 / 主体段和已有的线共线重叠超过这个长度就换候选（叠线）；A4 标准 d 按 >1.5 判，这里卡得更紧一点 */
const OVERLAP_MIN = 1.4;
/** 出脚直行长度的候选数：基础长度往后逐格再加，都撞了才认输 */
const EXIT_TRIES = 4;

/** 车道间距：相邻两条平行车道都要能单独点中（命中半宽 5/scale，间距 ≥ 10/scale），再放宽 2 */
export function laneSpacing(scale?: number): number {
  const s = scale && scale > 0.05 ? scale : 1;
  return Math.max(12, Math.ceil(10 / s) + 2);
}

// ───────────────────────── 几个小几何（都是横平竖直的段）─────────────────────────

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const inflate = (b: Box, m: number): Box => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });

/** 线段落在矩形里的长度（李绑斯基裁剪；贴着边也算在内——调用方把矩形先缩小 0.5，给贴边一点余地） */
function segInBoxLen(p1: Pt, p2: Pt, r: Box): number {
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

function distToSeg(px: number, py: number, p1: Pt, p2: Pt): number {
  const vx = p2[0] - p1[0];
  const vy = p2[1] - p1[1];
  const l2 = vx * vx + vy * vy;
  let t = l2 ? ((px - p1[0]) * vx + (py - p1[1]) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (p1[0] + t * vx), py - (p1[1] + t * vy));
}

/** 段的走向：0=+x 1=+y 2=-x 3=-y；斜段返回 -1（正常不会出现） */
function dirOf(p1: Pt, p2: Pt): number {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 0 : 2;
  return dy >= 0 ? 1 : 3;
}

/** 两条共轴线段的重叠长度（不共轴返回 0）；只共点不算重叠 */
function collinearOverlap(p1: Pt, p2: Pt, q1: Pt, q2: Pt): number {
  const horiz1 = Math.abs(p1[1] - p2[1]) < 0.5;
  const horiz2 = Math.abs(q1[1] - q2[1]) < 0.5;
  const vert1 = Math.abs(p1[0] - p2[0]) < 0.5;
  const vert2 = Math.abs(q1[0] - q2[0]) < 0.5;
  if (!((horiz1 && horiz2) || (vert1 && vert2))) return 0;
  if (horiz1 && Math.abs(p1[1] - q1[1]) > 0.5) return 0;
  if (vert1 && Math.abs(p1[0] - q1[0]) > 0.5) return 0;
  const lo1 = horiz1 ? Math.min(p1[0], p2[0]) : Math.min(p1[1], p2[1]);
  const hi1 = horiz1 ? Math.max(p1[0], p2[0]) : Math.max(p1[1], p2[1]);
  const lo2 = horiz1 ? Math.min(q1[0], q2[0]) : Math.min(q1[1], q2[1]);
  const hi2 = horiz1 ? Math.max(q1[0], q2[0]) : Math.max(q1[1], q2[1]);
  return Math.max(0, Math.min(hi1, hi2) - Math.max(lo1, lo2));
}

/** 去掉重复点、合并共线的中间点（和 circuitUtil 内部的 tidyPoints 同一套口径） */
function simplifyPts(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 0.5 && Math.abs(last[1] - p[1]) < 0.5) continue;
    out.push([p[0], p[1]]);
    while (out.length >= 3) {
      const a = out[out.length - 3];
      const b = out[out.length - 2];
      const c = out[out.length - 1];
      const straight =
        (Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - c[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - c[1]) < 0.5);
      if (!straight) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

const DIRS: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

// ───────────────────────── 路由器 ─────────────────────────

export interface Router {
  /** 给一条连线算折线（含两端引脚坐标）。同一台路由器按调用顺序占用车道，多根线互不叠 */
  route(a: WireEnd, b: WireEnd, id?: string): Pt[];
  /** 到目前为止退回 Z 形兜底的根数（0 = 每根都按规矩绕成了；调用方可以拿它当「这批布局挤不挤」的信号） */
  fallbackCount(): number;
  /**
   * 把一条已经定好的折线登记成「占用的车道」：之后 route 出来的线不许和它共线叠。
   * 主会话接入时用（smart.ts）：原样保留的 Z 形线、拖线之前已经画好的线，都要先登记进来。
   */
  occupy(pts: Pt[]): void;
}

/** 建一台路由器：把元件外框和引脚算一遍，之后每根线都从这里走（批量走线、整理助手用） */
export function createRouter(doc: CircuitDoc, opts: RouteOptions = {}): Router {
  const G = opts.spacing ?? laneSpacing(opts.scale);
  const denseG = Math.max(6, Math.ceil(5 / (opts.scale && opts.scale > 0.05 ? opts.scale : 1)) + 2);
  let gNow = G;
  const margin = opts.margin ?? DEFAULT_MARGIN;
  const stubLen = opts.stub ?? DEFAULT_STUB;
  const clear = margin - 0.5; // 判定框再缩半像素：正好贴着边距线走不算撞
  const why = opts.debug ?? (() => {});

  interface PartRec {
    id: string;
    /** 真实占位框（点选判定用这个） */
    box: Box;
    /** 标准避让框：占位框外扩 margin（判定再缩半像素，贴着边距线走不算撞） */
    blocked: Box;
    /** 宽松避让框：只外扩 2（穿过判定要求 ≥1.5 不进框，2 是还守得住的最小边距）——标准边距挤不下时才用 */
    blockedLoose: Box;
  }
  const parts: PartRec[] = [];
  const pins: Array<{ x: number; y: number; part: string; key: string }> = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def); // 占位框按转过以后的算（转 90°/270° 宽高对调），别拿 def.size 拼
    const box: Box = { x0: inst.x, y0: inst.y, x1: inst.x + ps.w, y1: inst.y + ps.h };
    parts.push({ id: inst.id, box, blocked: inflate(box, clear), blockedLoose: inflate(box, 2) });
    for (const p of pinPositions(inst, def)) pins.push({ x: p.x, y: p.y, part: inst.id, key: pinKey({ part: inst.id, pin: p.name }) });
  }
  // 当前这一轮的避让口径（route() 逐级放宽：标准边距 → 2px 边距 → 2px 且不看引脚圆）
  let useLoose = false;
  let pinClearNow = PIN_CLEAR;
  const boxOf = (p: PartRec): Box => (useLoose ? p.blockedLoose : p.blocked);

  // 已占用的车道：格子边 O(1) 查、格子点记交叉罚分、所有段按「轴线:坐标」分桶查共线重叠
  const usedEdges = new Set<string>();
  const usedNodes = new Set<string>();
  /** 已登记的段；tag 是它属于哪根「出脚」的引脚键（同一根引脚上的多根线，出脚那几段允许贴着走） */
  interface SegRec {
    p1: Pt;
    p2: Pt;
    tag?: string;
  }
  const segBuckets = new Map<string, SegRec[]>();

  const onGrid = (v: number): boolean => Math.abs(v / gNow - Math.round(v / gNow)) < 1e-6;
  const nodeKey = (p: Pt): string => `${Math.round(p[0] / gNow)},${Math.round(p[1] / gNow)}`;
  const bucketKey = (p1: Pt, p2: Pt): string | null => {
    if (Math.abs(p1[1] - p2[1]) < 0.5) return `h${Math.round(p1[1] * 2) / 2}`;
    if (Math.abs(p1[0] - p2[0]) < 0.5) return `v${Math.round(p1[0] * 2) / 2}`;
    return null;
  };
  const edgeKey = (p1: Pt, p2: Pt): string => {
    const a = nodeKey(p1);
    const b = nodeKey(p2);
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  };

  /** 候选段和已登记的段共线叠了吗（myTags 里的引脚键豁免：同一引脚的几根线在出脚处本来就贴在一起） */
  const overlapsUsed = (p1: Pt, p2: Pt, myTags: string[] = []): boolean => {
    const k = bucketKey(p1, p2);
    if (!k) return false;
    for (const seg of segBuckets.get(k) ?? []) {
      if (seg.tag && myTags.includes(seg.tag)) continue;
      if (collinearOverlap(p1, p2, seg.p1, seg.p2) > OVERLAP_MIN) return true;
    }
    return false;
  };

  /**
   * 把一条折线的每一段登记成「已占用」（折线用没合并共线点的那份，逐格登记才准）。
   * headTags / tailTags：开头 / 结尾几段（出脚段）归哪个引脚管——同一引脚再拉一根线时，
   * 出脚段允许贴着已登记的走（学生在同一个引脚上接两根线，画布上本来就该叠在引脚旁边）。
   */
  const register = (pts: Pt[], headTags: Array<string | undefined>, tailTags: Array<string | undefined>): void => {
    const n = pts.length;
    for (let i = 1; i < n; i++) {
      const p1 = pts[i - 1];
      const p2 = pts[i];
      const k = bucketKey(p1, p2);
      if (!k) continue;
      const rec: SegRec = { p1, p2, tag: headTags[i - 1] ?? tailTags[n - 1 - i] };
      const list = segBuckets.get(k);
      if (list) list.push(rec);
      else segBuckets.set(k, [rec]);
      if (onGrid(p1[0]) && onGrid(p1[1]) && onGrid(p2[0]) && onGrid(p2[1])) {
        usedEdges.add(edgeKey(p1, p2));
        usedNodes.add(nodeKey(p1));
        usedNodes.add(nodeKey(p2));
      }
    }
  };

  /** 一段线干不干净：不进别人的占位框、不压别的引脚、不和已走的线共线叠。不干净时说清是哪样东西挡的（调试用）。
   * graze：这个点落在某个元件的真实占位框里时，那个元件不算这段的阻碍——
   * 例程里有故意叠着摆的元件（数码管那列电阻一个个摞着），引脚会长在邻居的框里，出脚免不了贴着它 */
  const segClear = (p1: Pt, p2: Pt, allowParts: Set<string>, excludePins: string[], myTags: string[] = [], graze?: Pt): string | null => {
    for (const part of parts) {
      if (allowParts.has(part.id)) continue;
      if (graze && part.box.x0 <= graze[0] && graze[0] <= part.box.x1 && part.box.y0 <= graze[1] && graze[1] <= part.box.y1) continue;
      if (segInBoxLen(p1, p2, boxOf(part)) > 0.5) return `框:${part.id}`;
    }
    if (pinClearNow > 0) {
      for (const pin of pins) {
        if (excludePins.includes(pin.key)) continue;
        if (distToSeg(pin.x, pin.y, p1, p2) < pinClearNow) return `脚:${pin.key}`;
      }
    }
    const ov = overlapsUsed(p1, p2, myTags);
    return ov ? '叠线' : null;
  };

  const cellFree = (x: number, y: number): boolean => {
    for (const part of parts) {
      const b = boxOf(part);
      if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return false;
    }
    return true;
  };

  interface Exit {
    segs: Array<[Pt, Pt]>;
    node: Pt;
    dir: number;
  }

  /**
   * 出脚：从引脚沿外法线直行（≥stubLen，落到第一根格线上），再垂直横移到最近的格子交点。
   * 法线取「引脚相对元件中心的座向」：横着偏就左右出、竖着偏就上下出——引脚基本都长在框边上。
   * 直行先试「落到格线上」的标准长度（stubLen 起步，不行再远一格）；都撞了就退到更短的碎步——
   * 引脚挤在窄缝里（元件之间只留了十几像素的空档，比如串口例程 P3.0 旁边的走线通道）时，
   * 出脚直段只能有多长走多长，出了脚马上交给 A* 往空档外绕。
   * 返回的是**候选清单**（按优先级排好）：A* 走不通时换下一个出口再试，别急着退回 Z 形。
   */
  const buildExit = (p: { x: number; y: number }, partId: string | undefined, excludePins: string[]): Exit[] => {
    const inst = partId ? doc.parts.find((q) => q.id === partId) : undefined;
    const def = inst ? defOf(inst) : undefined;
    if (!inst || !def) return []; // 裸坐标的端点没有元件可出，走 buildEntry
    const ps = partSize(inst, def);
    const dx = p.x - (inst.x + ps.w / 2);
    const dy = p.y - (inst.y + ps.h / 2);
    const allow = new Set<string>([inst.id]); // 出脚段允许经过自己元件的身体（引脚长在框上，总会碰到一点）
    const myTags = excludePins; // 同一个引脚上的几根线，出脚处允许贴着已登记的走
    const graze: Pt = [p.x, p.y]; // 引脚长在邻居的框里（叠着摆的元件）时，邻居不算出脚段的阻碍
    const out: Exit[] = [];
    const fails: string[] = [];
    /** 从 E2（直行段的头）接到最近的格子交点：L 形一 ~ 两段，两种先后都试，选干净的 */
    const entryNode = (e2: Pt, segsOut: Array<[Pt, Pt]>): boolean => {
      const xs = [...new Set([Math.floor(e2[0] / gNow), Math.ceil(e2[0] / gNow)])];
      const ys = [...new Set([Math.floor(e2[1] / gNow), Math.ceil(e2[1] / gNow)])];
      const nodes: Pt[] = [];
      for (const gx of xs) for (const gy of ys) nodes.push([gx * gNow, gy * gNow]);
      nodes.sort((a, b) => Math.hypot(a[0] - e2[0], a[1] - e2[1]) - Math.hypot(b[0] - e2[0], b[1] - e2[1]));
      for (const n of nodes) {
        if (Math.abs(n[0] - e2[0]) + Math.abs(n[1] - e2[1]) < 0.5) {
          // 直行段头正好在格点上：不用接；但这个点得是空的（缩进元件避让框里的碎步出脚没用）
          return cellFree(n[0], n[1]);
        }
        if (!cellFree(n[0], n[1])) continue;
        for (const mid of [[n[0], e2[1]], [e2[0], n[1]]] as Pt[]) {
          const s1r = segClear(e2, mid, allow, excludePins, myTags, graze);
          if (s1r) continue;
          const s2r = segClear(mid, n, allow, excludePins, myTags, graze);
          if (s2r) continue;
          segsOut.push([e2, mid], [mid, n]);
          return true;
        }
      }
      return false;
    };
    const buildFor = (axis: 'h' | 'v', sign: number): void => {
      // 引脚长在元件身子里时，直行长度加到能走出框 + 边距
      let base = stubLen;
      const inside =
        axis === 'h' ? (sign > 0 ? inst.x + ps.w - p.x : p.x - inst.x) : sign > 0 ? inst.y + ps.h - p.y : p.y - inst.y;
      if (inside > 0) base = Math.max(base, inside + margin + 2);
      const pAxis = axis === 'h' ? p.x : p.y;
      // 直行长度候选：先「格线对齐的标准长度」（升序），再补「碎步」（从 base 往下，短的可能刚好塞进窄缝）
      const lens: number[] = [];
      for (let k = 0; k < EXIT_TRIES; k++) {
        const line = sign > 0 ? (Math.ceil((pAxis + base) / gNow) + k) * gNow : (Math.floor((pAxis - base) / gNow) - k) * gNow;
        lens.push(Math.abs(line - pAxis));
      }
      const fine = Math.max(2, Math.round(gNow / 4));
      for (let L = base - fine; L >= 2; L -= fine) lens.push(L);
      const tried = new Set<string>();
      for (const L of lens) {
        if (tried.has(String(L))) continue;
        tried.add(String(L));
        const e2: Pt = axis === 'h' ? [p.x + sign * L, p.y] : [p.x, p.y + sign * L];
        const r1 = segClear([p.x, p.y], e2, allow, excludePins, myTags, graze);
        if (r1) {
          fails.push(`${axis}${sign > 0 ? '+' : '-'}L${Math.round(L)}:${r1}`);
          continue;
        }
        const segs: Array<[Pt, Pt]> = [[[p.x, p.y], e2]];
        if (!entryNode(e2, segs)) {
          fails.push(`${axis}${sign > 0 ? '+' : '-'}L${Math.round(L)}:接不上格点`);
          continue;
        }
        const last = segs[segs.length - 1];
        out.push({ segs, node: last[1], dir: dirOf(last[0], last[1]) });
        if (out.length >= 8) return;
      }
    };
    const axis: 'h' | 'v' = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
    const sign = axis === 'h' ? (dx >= 0 ? 1 : -1) : dy >= 0 ? 1 : -1;
    buildFor(axis, sign);
    if (out.length < 8) {
      // 主座向的候选不够：换侧面出（另一个座向的两个方向都试，朝分量大的那边优先）
      const other: 'h' | 'v' = axis === 'h' ? 'v' : 'h';
      const c = other === 'h' ? dx : dy;
      for (const s of c >= 0 ? [1, -1] : [-1, 1]) {
        buildFor(other, s);
        if (out.length >= 8) break;
      }
    }
    if (!out.length) why(`出脚失败 ${partId}@${p.x},${p.y}: ${fails.slice(0, 12).join(' | ')}`);
    return out;
  };

  /** 裸坐标端点（拖线预览还没吸附到引脚的那头）：从最近的格子交点接进格子，L 形两段。同样给候选清单 */
  const buildEntry = (p: { x: number; y: number }, excludePins: string[]): Exit[] => {
    const gx = Math.round(p.x / gNow);
    const gy = Math.round(p.y / gNow);
    const cands: Pt[] = [];
    for (let r = 0; r <= 2; r++) {
      for (let ddx = -r; ddx <= r; ddx++) {
        for (let ddy = -r; ddy <= r; ddy++) {
          if (Math.max(Math.abs(ddx), Math.abs(ddy)) !== r) continue;
          cands.push([(gx + ddx) * gNow, (gy + ddy) * gNow]);
        }
      }
      if (cands.length >= 9) break;
    }
    const out: Exit[] = [];
    for (const n of cands) {
      if (!cellFree(n[0], n[1])) continue;
      for (const mid of [[n[0], p.y], [p.x, n[1]]] as Pt[]) {
        const s1r = segClear([p.x, p.y], mid, new Set<string>(), excludePins, excludePins);
        if (s1r) continue;
        const s2r = segClear(mid, n, new Set<string>(), excludePins, excludePins);
        if (s2r) continue;
        out.push({ segs: [[[p.x, p.y], mid], [mid, n]], node: n, dir: dirOf(mid, n) });
        break;
      }
      if (out.length >= 4) break;
    }
    return out;
  };

  /** A* 主体：在间距 G 的格子上从 start 走到 goal，带拐弯罚分，避开占位框 / 引脚 / 已占车道。先小搜索区，不行再扩大 */
  const astar = (start: Pt, startDir: number, goal: Pt, excludePins: string[]): Pt[] | null => {
    for (const reach of [8 * gNow, 20 * gNow]) {
      const found = astarOnce(start, startDir, goal, excludePins, reach);
      if (found) return found;
    }
    return null;
  };

  const astarOnce = (start: Pt, startDir: number, goal: Pt, excludePins: string[], reach: number): Pt[] | null => {
    const x0 = Math.floor((Math.min(start[0], goal[0]) - reach) / gNow);
    const x1 = Math.ceil((Math.max(start[0], goal[0]) + reach) / gNow);
    const y0 = Math.floor((Math.min(start[1], goal[1]) - reach) / gNow);
    const y1 = Math.ceil((Math.max(start[1], goal[1]) + reach) / gNow);
    const nx = x1 - x0 + 1;
    const ny = y1 - y0 + 1;
    if (nx <= 0 || ny <= 0 || nx * ny > 90000) return null;
    const idxOf = (x: number, y: number): number => (y - y0) * nx + (x - x0);
    const sIdx = idxOf(Math.round(start[0] / gNow), Math.round(start[1] / gNow));
    const gIdx = idxOf(Math.round(goal[0] / gNow), Math.round(goal[1] / gNow));
    if (sIdx === gIdx) return [start];
    const blocked = new Uint8Array(nx * ny);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        if (!cellFree(gx * gNow, gy * gNow)) blocked[idxOf(gx, gy)] = 1;
      }
    }
    const world = (idx: number): Pt => [((idx % nx) + x0) * gNow, (Math.floor(idx / nx) + y0) * gNow];
    const dist = new Float64Array(nx * ny * 4).fill(Infinity);
    const prev = new Int32Array(nx * ny * 4).fill(-1);
    // 二叉堆：优先级一致时按下标平局，同样的输入永远算出同一条线
    const heap: Array<[number, number]> = [];
    const push = (f: number, idx: number): void => {
      heap.push([f, idx]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] < heap[i][0] || (heap[p][0] === heap[i][0] && heap[p][1] <= heap[i][1])) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = (): [number, number] | undefined => {
      if (!heap.length) return undefined;
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && (heap[l][0] < heap[m][0] || (heap[l][0] === heap[m][0] && heap[l][1] < heap[m][1]))) m = l;
          if (r < heap.length && (heap[r][0] < heap[m][0] || (heap[r][0] === heap[m][0] && heap[r][1] < heap[m][1]))) m = r;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    };
    const st = sIdx * 4 + startDir;
    dist[st] = 0;
    push(0, st);
    const goalCell = gIdx;
    for (;;) {
      const top = pop();
      if (!top) return null;
      const [, cur] = top;
      if (Math.floor(cur / 4) === goalCell) {
        // 回溯：攒出格子点序列
        const nodes: number[] = [];
        let i = cur;
        while (i >= 0 && Math.floor(i / 4) !== sIdx) {
          nodes.push(Math.floor(i / 4));
          i = prev[i];
        }
        nodes.push(sIdx);
        nodes.reverse();
        return nodes.map(world);
      }
      const cell = Math.floor(cur / 4);
      const dir = cur % 4;
      const d = dist[cur];
      const [cx, cy] = world(cell);
      for (let nd = 0; nd < 4; nd++) {
        const [ddx, ddy] = DIRS[nd];
        const gx = Math.round(cx / gNow) + ddx;
        const gy = Math.round(cy / gNow) + ddy;
        if (gx < x0 || gx > x1 || gy < y0 || gy > y1) continue;
        const nIdx = idxOf(gx, gy);
        if (blocked[nIdx]) continue;
        const np: Pt = [gx * gNow, gy * gNow];
        let hitBox = false;
        for (const part of parts) {
          if (segInBoxLen([cx, cy], np, boxOf(part)) > 0.5) {
            hitBox = true;
            break;
          }
        }
        if (hitBox) continue;
        let hitPin = false;
        for (const pin of pins) {
          if (excludePins.includes(pin.key)) continue;
          if (pinClearNow > 0 && distToSeg(pin.x, pin.y, [cx, cy], np) < pinClearNow) {
            hitPin = true;
            break;
          }
        }
        if (hitPin) continue;
        if (usedEdges.has(edgeKey([cx, cy], np))) continue;
        if (overlapsUsed([cx, cy], np)) continue;
        const cost = gNow + (nd !== dir ? TURN_COST : 0) + (usedNodes.has(nodeKey(np)) ? CROSS_COST : 0);
        const ndi = nIdx * 4 + nd;
        const ndist = d + cost;
        if (ndist < dist[ndi]) {
          dist[ndi] = ndist;
          prev[ndi] = cur;
          const h = Math.abs(goal[0] - np[0]) + Math.abs(goal[1] - np[1]);
          push(ndist + h, ndi);
        }
      }
    }
  };

  const endPos = (e: WireEnd): { x: number; y: number; part: string | undefined; key: string } | null => {
    if ('part' in e) {
      const pin = pins.find((p) => p.key === pinKey(e));
      return pin ? { x: pin.x, y: pin.y, part: pin.part, key: pin.key } : null;
    }
    return { x: e.x, y: e.y, part: undefined, key: '' };
  };

  let fallbacks = 0; // 退回 Z 形兜底的根数（fallbackCount 给调用方看这批布局挤不挤）
  const route = (a: WireEnd, b: WireEnd, id?: string): Pt[] => {
    const pa = endPos(a);
    const pb = endPos(b);
    // 兜底 Z 形也登记占用车道：它自己顾不上避让，但别让后面正规走线的线再叠上来
    const fb = (): Pt[] => {
      fallbacks++;
      const pts: Pt[] = pa && pb ? wirePoints(pa.x, pa.y, pb.x, pb.y, 0) : pa ? [[pa.x, pa.y]] : [];
      if (pts.length > 1) register(pts, [pa?.key || undefined], [pb?.key || undefined]);
      return pts;
    }
    if (!pa || !pb) return fb();
    if (Math.abs(pa.x - pb.x) < 0.5 && Math.abs(pa.y - pb.y) < 0.5) return [
      [pa.x, pa.y],
      [pb.x, pb.y],
    ];
    const excludePins = [pa.key, pb.key].filter(Boolean);
    // 直达捷径：正好在同一横线 / 竖线上、一路干净 → 一根直线。
    // 两端自己的元件只许「碰一下」（线头落在框边上），不许整段从身体里穿过去——那就得绕行了；
    // 引脚长在邻居的框里（叠着摆的元件）时，邻居不算阻碍
    if (Math.abs(pa.x - pb.x) < 0.5 || Math.abs(pa.y - pb.y) < 0.5) {
      const seg: [Pt, Pt] = [
        [pa.x, pa.y],
        [pb.x, pb.y],
      ];
      const contains = (pt: Pt, box: Box): boolean => box.x0 <= pt[0] && pt[0] <= box.x1 && box.y0 <= pt[1] && pt[1] <= box.y1;
      let ok = true;
      for (const part of parts) {
        const own = part.id === pa.part || part.id === pb.part;
        // 两端的元件、和「引脚长在它框里」的叠件邻居：按真实框查（贴边可以、穿身不行）；
        // 别的元件按避让框查（边距内不许进）
        const near = own || contains([pa.x, pa.y], part.box) || contains([pb.x, pb.y], part.box);
        if (segInBoxLen(seg[0], seg[1], near ? part.box : boxOf(part)) > (near ? 2.5 : 0.5)) {
          ok = false;
          break;
        }
      }
      if (
        ok &&
        (pinClearNow <= 0 ||
          pins.every((pin) => excludePins.includes(pin.key) || distToSeg(pin.x, pin.y, seg[0], seg[1]) >= pinClearNow)) &&
        !overlapsUsed(seg[0], seg[1], excludePins)
      ) {
        register(seg, [pa.key || undefined], [pb.key || undefined]);
        return seg;
      }
    }
    // 三档尝试，一档比一档挤：标准边距 + 避开引脚圆 → 2px 边距 + 少避一点 → 2px 边距、不看引脚圆。
    // 挤的档走出来的线贴元件近（点中率吃亏），但好过退回「直接穿过元件」的 Z 形
    let chosen: { ea: Exit; eb: Exit; mid: Pt[] } | null = null;
    for (const mode of [0, 1, 2, 3] as const) {
      gNow = mode === 3 ? denseG : G;
      useLoose = mode >= 1;
      pinClearNow = mode === 0 ? PIN_CLEAR : mode === 1 ? 3 : 0;
      const exitsA = pa.part ? buildExit(pa, pa.part, excludePins) : buildEntry(pa, excludePins);
      const exitsB = pb.part ? buildExit(pb, pb.part, excludePins) : buildEntry(pb, excludePins);
      // 出口两两组合着试：A* 走不通多半是一头的出口被堵了，换一个出口再来，别急着认输
      for (const ea of exitsA.slice(0, 4)) {
        for (const eb of exitsB.slice(0, 4)) {
          const mid = astar(ea.node, ea.dir, eb.node, excludePins);
          if (mid) {
            chosen = { ea, eb, mid };
            break;
          }
        }
        if (chosen) break;
      }
      if (chosen) break;
      if (mode < 2 && (exitsA.length || exitsB.length)) {
        why(`第${mode}档走不通：${pa.part ?? '?'} → ${pb.part ?? '?'}（${pa.x},${pa.y} → ${pb.x},${pb.y}），放宽一档再试`);
      }
    }
    gNow = G;
    useLoose = false;
    pinClearNow = PIN_CLEAR;
    if (!chosen) {
      why(`三档都走不通：${pa.part ?? '?'} → ${pb.part ?? '?'}（${pa.x},${pa.y} → ${pb.x},${pb.y}），退回 Z 形`);
      return fb();
    }
    // 拼整条：引脚 → 出脚段 → 格子主体 → 对面出脚段（倒着接回去）→ 引脚
    const { ea, eb, mid } = chosen;
    const raw: Pt[] = [[pa.x, pa.y]];
    for (const [, q] of ea.segs) raw.push(q);
    // 中段的终点（= 对面出口的格点）也要拼进去：出脚段是从引脚往外建的，第一段从引脚出发，
    // 不经过这个格点——漏了它，格子主体和出脚段之间就斜着连过去了
    for (let i = 1; i < mid.length; i++) raw.push(mid[i]);
    // 对面的出脚段倒着接回去：中段终点已经是它的格点（segs 最后一头），中间只需要补各段的起点，
    // 最后一个起点就是引脚本身、由下面那行补——别重复 push 引脚，不然标签错位（叠线误判的根源）
    for (let k = eb.segs.length - 1; k >= 1; k--) raw.push(eb.segs[k][0]);
    raw.push([pb.x, pb.y]);
    // 出脚段登记上引脚的标签：同一个引脚再拉一根线时，出脚那几段允许贴着走
    const segCount = raw.length - 1;
    const headTags: Array<string | undefined> = [];
    for (let s = 0; s < segCount; s++) headTags.push(s < ea.segs.length ? pa.key || undefined : undefined);
    const tailTags: Array<string | undefined> = [];
    for (let s = 0; s < segCount; s++) tailTags.push(s < eb.segs.length ? pb.key || undefined : undefined);
    register(raw, headTags, tailTags);
    return simplifyPts(raw);
  };

  /** 登记一条已定形的折线（没有引脚标签：谁都得让着它） */
  const occupy = (pts: Pt[]): void => {
    if (pts.length > 1) register(pts, [], []);
  };

  return { route, fallbackCount: () => fallbacks, occupy };
}

/** 单根连线的自动走线（便捷入口）：临时建一台路由器走这一根。批量走线请用 createRouter 共享车道账本 */
export function routeWire(doc: CircuitDoc, a: WireEnd, b: WireEnd, opts?: RouteOptions & { id?: string }): Pt[] {
  return createRouter(doc, opts).route(a, b, opts?.id);
}
