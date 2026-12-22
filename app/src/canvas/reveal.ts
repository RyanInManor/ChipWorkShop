/**
 * 把东西带回画面（2026-12-19 作者定的）：撤销 / 重做把元件换回原来的位置，或者拖着元件拖出画布松手，
 * 那个位置在屏幕外的话，画布自己滚过去让它出现。以前元件是回来了，但眼前什么都没有，
 * 学生以为没撤销成（12-19 画布复核：平移走 1153px 以后撤销，还原的元件落在屏幕外 1000 多像素的地方）。
 * 这里只有纯函数：算「这一步换回来的是哪些」和「视图该挪到哪」，动画面的是 Canvas.tsx。
 */
import type { CircuitDoc } from '@sncc/circuit';
import { fitViewTo } from '../circuitUtil';

export interface ViewLike {
  x: number;
  y: number;
  scale: number;
}

export interface WorldBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** 这一步换回画面里的元件：after 里有、before 里没有的，加上两边都有但位置 / 旋转 / 翻转变了的。
 *  只看这几个字段，只改了参数、显示名的不算（它还在原地） */
export function restoredIds(before: CircuitDoc, after: CircuitDoc): string[] {
  const old = new Map(before.parts.map((p) => [p.id, p] as const));
  const out: string[] = [];
  for (const p of after.parts) {
    const q = old.get(p.id);
    if (!q || q.x !== p.x || q.y !== p.y || (q.rot ?? 0) !== (p.rot ?? 0) || JSON.stringify(q.flip ?? null) !== JSON.stringify(p.flip ?? null)) out.push(p.id);
  }
  return out;
}

/** 这一步换回来的导线：after 里有、before 里没有的 */
export function restoredWireIds(before: CircuitDoc, after: CircuitDoc): string[] {
  const old = new Set(before.wires.map((w) => w.id));
  return after.wires.filter((w) => !old.has(w.id)).map((w) => w.id);
}

/**
 * 这块范围在画面里看得见几成（0~1，按面积算；画面四周 slack 像素不算数）。带回画面只管「看不见」的，拿它比门槛：
 * 撤销 / 重做换回来的东西要 1（整个看得见，边上留 4 像素）；拖出去松手的元件看得见一半以上就不动。
 * 某一轴上没有长度（一根竖线的左右边界重合）只看在不在画面里，不会因为除不尽变成「永远看不见」。
 */
export function boxShown(view: ViewLike, box: WorldBox, vw: number, vh: number, slack = 0): number {
  if (!(vw > 0) || !(vh > 0)) return 1;
  const along = (s0: number, s1: number, size: number): number => {
    if (s1 - s0 <= 1e-6) return s0 >= slack && s0 <= size - slack ? 1 : 0;
    return Math.max(0, Math.min(1, (Math.min(s1, size - slack) - Math.max(s0, slack)) / (s1 - s0)));
  };
  return (
    along(view.x + box.minX * view.scale, view.x + box.maxX * view.scale, vw) *
    along(view.y + box.minY * view.scale, view.y + box.maxY * view.scale, vh)
  );
}

/**
 * 把一块世界坐标范围带进画面。屏幕坐标 = view.x + 世界坐标 × view.scale（y 同理），vw / vh 是画布的像素宽高。
 *  - 已经整个落在画面里（四周留 pad）→ 不动，原样返回传进来的那个对象；
 *  - 现在的倍数放得下 → 只平移最少的那点距离：哪一边出界就挪到正好留 pad，没出界的那一轴不动，倍数不变；
 *  - 放不下 → 缩小到正好放下（只降不升，不低于 minScale），摆在画面中间、四周各留 pad。
 * vw / vh 不是正数（画布还没排好版）→ 不动。
 */
export function revealBox(view: ViewLike, box: WorldBox, vw: number, vh: number, opts: { pad: number; minScale: number }): ViewLike {
  if (!(vw > 0) || !(vh > 0)) return view;
  const { pad } = opts;
  const sx0 = view.x + box.minX * view.scale;
  const sy0 = view.y + box.minY * view.scale;
  const sx1 = view.x + box.maxX * view.scale;
  const sy1 = view.y + box.maxY * view.scale;
  if (sx0 >= pad && sy0 >= pad && sx1 <= vw - pad && sy1 <= vh - pad) return view;
  const dx = sx0 < pad ? pad - sx0 : sx1 > vw - pad ? vw - pad - sx1 : 0;
  const dy = sy0 < pad ? pad - sy0 : sy1 > vh - pad ? vh - pad - sy1 : 0;
  if (sx1 - sx0 + pad * 2 <= vw && sy1 - sy0 + pad * 2 <= vh) return { x: view.x + dx, y: view.y + dy, scale: view.scale };
  return fitViewTo(box, vw, vh, { pad, minScale: opts.minScale, maxScale: view.scale });
}
