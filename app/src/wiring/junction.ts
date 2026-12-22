/**
 * 接线点（T 形分支）：把一根已有的导线在线身上某一点拆成两根，中间放一个「接线点」元件，新线的头接到它上面。
 * 画布在「拖着的线头松手落在一根导线上」时调 splitWireAt：传进那根线此刻显示的折线 pts（两端是引脚的位置，
 * 中间是拐点或自动走线的拐角），它把线在离 (x, y) 最近的点上拆开。
 *
 * 约定：
 *  - 拆开后两根线都写显式拐点（物化），和拆之前的折线逐点重合——新线 id 的自动走线错位量和原来那根
 *    不一样，不写拐点的话形状会跳。拆出来正好是直线（拐点列表为空）时，放一个线段中点当拐点，
 *    强制显式走线，还是同一条直线。
 *  - 接线点是元件库里一种没有工厂的「隐形元件」（一个无源引脚，外框 0×0，位置就是那个点），
 *    所以仿真引擎一个字都不用改——几根线都接到它的引脚上就自然同网。
 *  - 离两端引脚太近（< 6，本来该吸到引脚上）或找不到那根线时回 null。
 *  - 拆分点旁边（< 2）已经有接线点就复用它：原线照样拆开，两根都接到它，不叠两个点。
 */
import { JUNCTION_PIN, JUNCTION_TYPE, type CircuitDoc, type PartInst, type PinRef, type Wire } from '@sncc/circuit';
import { newId } from '../circuitUtil';

export interface SplitResult {
  /** 拆好以后的新文档（不改传进来的那份） */
  doc: CircuitDoc;
  /** 接线点的引脚：新线的另一头接它 */
  pin: PinRef;
}

type Pt = [number, number];

/** 判成「同一个点」的距离（拆分点的浮点尾巴比这小得多） */
const SAME_EPS = 0.25;
/** 拆分点离两端引脚这么近就不拆：该让画布把线头吸到引脚上 */
const ENDPOINT_GRAB = 6;
/** 附近已有接线点（这么近以内）就复用它，不叠两个点 */
const REUSE_RADIUS = 2;

interface NearestHit {
  /** 段号（0 = P0→P1 那段） */
  index: number;
  /** 折线上离查询点最近的点 */
  q: Pt;
  dist: number;
}

/** 折线上离 (px, py) 最近的点：把查询点投影到每一段上取最近的（t 截在 0~1） */
function nearestOnPolyline(pts: Pt[], px: number, py: number): NearestHit | null {
  let best: NearestHit | null = null;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    let t = len2 ? ((px - x1) * vx + (py - y1) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q: Pt = [x1 + t * vx, y1 + t * vy];
    const dist = Math.hypot(px - q[0], py - q[1]);
    if (!best || dist < best.dist) best = { index: i - 1, q, dist };
  }
  return best;
}

function nearPt(p1: Pt, p2: Pt): boolean {
  return Math.abs(p1[0] - p2[0]) < SAME_EPS && Math.abs(p1[1] - p2[1]) < SAME_EPS;
}

/**
 * 一段拆开的线的拐点列表：传入完整折线（首尾是两个引脚 / 接线点位置），取中间不重复的点。
 * 中间一个点都不剩（拆出来是直线）时放一个线段中点当拐点——强制显式走线，
 * 否则这根新线会回自动走线（错位量按新 id 算），形状就不是拆之前的这条直线了。
 */
function viaOf(full: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 1; i < full.length - 1; i++) {
    const p = full[i];
    const last = out[out.length - 1];
    if (last && nearPt(last, p)) continue;
    if (nearPt(p, full[0]) || nearPt(p, full[full.length - 1])) continue;
    out.push([p[0], p[1]]);
  }
  while (out.length && nearPt(out[0], full[0])) out.shift();
  while (out.length && nearPt(out[out.length - 1], full[full.length - 1])) out.pop();
  if (out.length) return out;
  const s = full[0];
  const e = full[full.length - 1];
  return [[(s[0] + e[0]) / 2, (s[1] + e[1]) / 2]];
}

/**
 * 把一根导线在线身上离 (x, y) 最近的点拆成两根，中间放一个接线点（纯函数，不改传进来的 doc）。
 * 拆不成的情况（找不到线、拆分点吸去了引脚那边）回 null。
 * 拆分点旁边已经有接线点时复用它：拆分点落在它的位置上，两根线都精确接到它，不生成第二个点。
 */
export function splitWireAt(doc: CircuitDoc, wireId: string, pts: Array<[number, number]>, x: number, y: number): SplitResult | null {
  const wire = doc.wires.find((w) => w.id === wireId);
  if (!wire || pts.length < 2) return null;
  const hit = nearestOnPolyline(pts, x, y);
  if (!hit) return null;
  // 旁边已经有接线点：复用它，拆分点改用它真正的位置（两根线都正好画到这个点上）
  const reuse = doc.parts.find(
    (p) => p.type === JUNCTION_TYPE && Math.abs(p.x - hit.q[0]) < REUSE_RADIUS && Math.abs(p.y - hit.q[1]) < REUSE_RADIUS,
  );
  let segIndex = hit.index;
  let jpt: Pt;
  if (reuse) {
    const rhit = nearestOnPolyline(pts, reuse.x, reuse.y);
    if (!rhit) return null;
    segIndex = rhit.index;
    jpt = [reuse.x, reuse.y];
  } else {
    jpt = [hit.q[0], hit.q[1]];
  }
  // 离两端引脚太近：这一下本来是想把线头吸到引脚上，不是要T 分支
  const aPt = pts[0];
  const bPt = pts[pts.length - 1];
  if (Math.hypot(jpt[0] - aPt[0], jpt[1] - aPt[1]) < ENDPOINT_GRAB || Math.hypot(jpt[0] - bPt[0], jpt[1] - bPt[1]) < ENDPOINT_GRAB) return null;

  // 前半「原 a → 接线点」、后半「接线点 → 原 b」：完整折线拼起来就是原来的 pts
  // （q 落在第 segIndex 段 P[k]→P[k+1] 上：前半 = P[0..k] + 接线点，后半 = 接线点 + P[k+1..n]；
  //   恰好落在拐角上时由 viaOf 去掉重复点，不留长度为 0 的段）
  const firstFull: Pt[] = [...pts.slice(0, segIndex + 1).map((p) => [p[0], p[1]] as Pt), jpt];
  const secondFull: Pt[] = [jpt, ...pts.slice(segIndex + 1).map((p) => [p[0], p[1]] as Pt)];
  const via1 = viaOf(firstFull);
  const via2 = viaOf(secondFull);

  let jid: string;
  let parts: PartInst[];
  if (reuse) {
    jid = reuse.id;
    parts = doc.parts;
  } else {
    jid = newId('j');
    parts = [...doc.parts, { id: jid, type: JUNCTION_TYPE, x: jpt[0], y: jpt[1], props: {} }];
  }
  const jref: PinRef = { part: jid, pin: JUNCTION_PIN };
  const w1: Wire = { id: newId('w'), a: wire.a, b: jref, via: via1 };
  const w2: Wire = { id: newId('w'), a: jref, b: wire.b, via: via2 };
  if (wire.color) {
    w1.color = wire.color;
    w2.color = wire.color;
  }
  const wires: Wire[] = [];
  for (const w of doc.wires) {
    if (w.id !== wireId) {
      wires.push(w);
      continue;
    }
    wires.push(w1, w2);
  }
  return { doc: { ...doc, parts, wires }, pin: jref };
}

/**
 * 把已经不像分支的接线点收掉（纯函数）：
 *  - 只剩 0 或 1 根线：连同那根线一起清掉（只剩 1 根的时候那根线一头悬空，哪儿都不通）；
 *  - 正好 2 根线：它只是「一根线中间的一个点」了（比如分支被删了）——两根接回一根，
 *    拐点原样接起来（接线点那个位置也写进拐点），画出来的线一个像素都不动，接线点清掉；
 *  - 循环到不再有可收的为止（收掉一个点可能让邻居也只剩 2 根 / 1 根）。
 * 两根线颜色不一样时不并（并了就得给其中一根换颜色），点留着。
 * 删接线点 / 删元件时它上面的线照删元件的规矩连带删（deleteSelection 里调）。
 */
export function pruneJunctions(doc: CircuitDoc): CircuitDoc {
  for (;;) {
    const jIds = new Set(doc.parts.filter((p) => p.type === JUNCTION_TYPE).map((p) => p.id));
    if (!jIds.size) return doc;
    const at = new Map<string, Wire[]>();
    const hang = (id: string, w: Wire): void => {
      const list = at.get(id);
      if (list) list.push(w);
      else at.set(id, [w]);
    };
    for (const w of doc.wires) {
      if (jIds.has(w.a.part)) hang(w.a.part, w);
      // 两头都在同一个接线点上的线（哪儿都不通的环）只记一次：按「只剩它一根」收掉
      if (jIds.has(w.b.part) && w.a.part !== w.b.part) hang(w.b.part, w);
    }
    let next: CircuitDoc | null = null;
    for (const j of doc.parts) {
      if (!jIds.has(j.id)) continue;
      const ws = at.get(j.id) ?? [];
      if (ws.length <= 1) {
        next = { ...doc, parts: doc.parts.filter((p) => p.id !== j.id), wires: doc.wires.filter((w) => !ws.includes(w)) };
        break;
      }
      if (ws.length === 2) {
        const merged = mergeThrough(ws[0], ws[1], j);
        if (merged) {
          next = {
            ...doc,
            parts: doc.parts.filter((p) => p.id !== j.id),
            wires: doc.wires.flatMap((w) => (w === ws[0] ? [merged] : w === ws[1] ? [] : [w])),
          };
          break;
        }
      }
    }
    if (!next) return doc;
    doc = next;
  }
}

/**
 * 把都接在接线点 j 上的两根线接成一根（任意方向：接线点在线的 a 端还是 b 端都行）。
 * 新线用第一根线的 id；接线点的位置写进拐点，所以折线和原来两根拼起来一模一样。
 * 两根线都有颜色而且不一样时返回 null（不并）。
 */
function mergeThrough(w1: Wire, w2: Wire, j: PartInst): Wire | null {
  if (w1.color && w2.color && w1.color !== w2.color) return null;
  const jpt: Pt = [j.x, j.y];
  /** 这根线从「另一端」走到接线点的拐点（不含另一端的引脚位置，含接线点） */
  const tail = (w: Wire): Pt[] => {
    const via = (w.via ?? []).map((p) => [p[0], p[1]] as Pt);
    return w.a.part === j.id ? [...via.reverse(), jpt] : [...via, jpt];
  };
  const t1 = tail(w1);
  const t2 = tail(w2);
  // w2 从接线点走回它的另一端：反过来、去掉重复的接线点
  const back2 = [...t2].reverse().slice(1);
  const color = w1.color ?? w2.color;
  return { id: w1.id, a: w1.a.part === j.id ? w1.b : w1.a, b: w2.a.part === j.id ? w2.b : w2.a, via: [...t1, ...back2], ...(color ? { color } : {}) };
}

/**
 * 给主会话演示 / 截图用的示例文档：电源 → 电阻 → 接线点 → LED → 地，
 * 接线点上还分支到一个轻触按键（按下 = 把接线点接到地，灯灭）。带显式拐点，形状就是画布上看到的样子。
 */
export function demoJunctionDoc(): CircuitDoc {
  const jid = 'jdemo1';
  return {
    version: 1,
    parts: [
      { id: 'jdemo-vcc', type: 'vcc', x: 60, y: 40, props: {} },
      { id: 'jdemo-res', type: 'resistor', x: 60, y: 120, props: { resistance: 470 } },
      { id: 'jdemo-led', type: 'led', x: 100, y: 220, props: { color: 'red', vf: 2 } },
      { id: 'jdemo-gnd', type: 'gnd', x: 80, y: 320, props: {} },
      { id: 'jdemo-btn', type: 'button', x: 240, y: 180, props: {} },
      { id: 'jdemo-gnd2', type: 'gnd', x: 260, y: 260, props: {} },
      { id: jid, type: JUNCTION_TYPE, x: 140, y: 190, props: {} },
    ],
    wires: [
      { id: 'jdemo-w1', a: { part: 'jdemo-vcc', pin: 'vcc' }, b: { part: 'jdemo-res', pin: 'a' }, via: [[80, 140]] },
      { id: 'jdemo-w2', a: { part: 'jdemo-res', pin: 'b' }, b: { part: jid, pin: JUNCTION_PIN }, via: [[140, 165]] },
      { id: 'jdemo-w3', a: { part: jid, pin: JUNCTION_PIN }, b: { part: 'jdemo-led', pin: 'a' }, via: [[140, 220]] },
      { id: 'jdemo-w4', a: { part: jid, pin: JUNCTION_PIN }, b: { part: 'jdemo-btn', pin: '1' }, via: [[190, 190]] },
      { id: 'jdemo-w5', a: { part: 'jdemo-btn', pin: '2' }, b: { part: 'jdemo-gnd2', pin: 'gnd' }, via: [[240, 260]] },
      { id: 'jdemo-w6', a: { part: 'jdemo-led', pin: 'k' }, b: { part: 'jdemo-gnd', pin: 'gnd' }, via: [[120, 320]] },
    ],
  };
}
