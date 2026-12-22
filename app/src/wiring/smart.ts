/**
 * 接进画布用的「聪明走线」（主会话 2026-12-17 写）。
 *
 * 规矩：默认还是原来的 Z 形（circuitUtil.wireRoute）；**只有 Z 形要穿过别的元件时**，才让新的路由器（route.ts）绕一下。
 * 为什么不整体换成新路由器：拿 14 个内置例程整批重走量过（work/WI/metrics.json、对照页 work/WI/demo/shots）——
 * 10 个例程不变或更好，但流水灯 / LCD1602 / 矩阵键盘 / 拨码开关四个排得密的反而更乱（最低点中率 0%、出现叠线）。
 * 所以例程和学生已经画好的线一律保持原样，新路由器只在「线要穿件」时出手。
 *
 * - 车道间距用固定值（不跟着画面缩放走）：不然放大缩小画面时线的形状会跳；
 * - 绕不成的线退回原来的 Z 形（和没接这一层时一模一样），保证永远有得画；
 * - 原样保留的线也登记进路由器的车道账本：后走的那根要绕路时，不会叠在已有的线上；
 * - 「穿件」的口径和 A4 的例程体检（app/tests/example-wire-health.test.ts）一样：进入别的元件占位框超过 2 像素才算穿。
 *   试过把框外扩 8（想让贴着引脚尖走的线也绕）：四位数码管例程 12 根没拐点的线全被触发、一共要 1.2 秒，不划算，退回来了。
 *   例程里没有拐点的线一根都不触发（有测试守着：app/tests/wiring-smart.test.ts）。
 */
import type { CircuitDoc, PinRef } from '@sncc/circuit';
import { defOf, partSize, wireRoute, type Pt } from '../circuitUtil';
import { createRouter, laneSpacing, type Router } from './route';

/** 一根线的某一端：引脚的位置（带 ref = 接在引脚上；ref 的元件不算「被穿」），或者拖线时还没吸附的裸坐标 */
export interface SmartEnd {
  x: number;
  y: number;
  ref?: PinRef;
}

export interface SmartRouter {
  /** 给一根线算折线（含两端坐标），形状和 wireRoute 一样 */
  route(id: string, a: SmartEnd, b: SmartEnd): Pt[];
  /**
   * 拖线预览专用（WI2）：形状和 route() 一模一样，但**一个字都不往车道账本登记**。
   * 为什么要有它：拖线预览每一帧都算一次，route() 会把上一帧的预览形状登记成「已占用的车道」，
   * 下一帧就得为躲自己上一帧的鬼影换一条平行车道——拖起来预览一格一格跳。preview() 的绕行
   * 在一台一次性的内层路由器上做（已有的线照样登记进去让着它），算完账本就扔。
   * opts.skipWireId：线头正吸着的那根导线（WI2）——绕到它身上去的时候，它自己登记的车道
   * 会把终点周围堵死，A* 只好把整张格子搜一遍（四位数码管上量出过 5 秒的帧）；绕它的时候
   * 把它自己的账本条目拿掉。opts 不保证白嫖：绕路累计超过 ~120ms 就降级（之后只画 Z 形），
   * 宁可预览穿件也不许拖一次线卡上几秒——正式线还是走 route()，不受这个降级影响。
   */
  preview(id: string, a: SmartEnd, b: SmartEnd, opts?: { skipWireId?: string }): Pt[];
  /** 把一条已经定形的折线登记成「占用的车道」：之后绕路的线不许叠在它上面。id 是它属于哪根线（preview 跳过用） */
  occupy(pts: Pt[], id?: string): void;
  /** 到现在为止绕了路的线有几根 */
  detoured(): number;
  /** 到现在为止想绕但没绕成、退回 Z 形的线有几根 */
  fallbacks(): number;
}

/** 进入元件占位框超过这么多像素才算「穿」（和 A4 体检一个口径；贴着框边走不算） */
export const THROUGH_MIN = 2;
/** 固定车道间距：按缩放 1 算，不跟着画面缩放变 */
export const SMART_SPACING = laneSpacing(1);
/**
 * 拖线预览绕路的累计耗时预算（毫秒，WI2）：一轮拖线里所有 preview 的绕路加起来超过它就降级成 Z 形。
 * 只约束预览（正式线走 route() 不受限）——A* 撞上被堵死的终点能烧掉几秒（量过），宁可少绕一次也不许卡帧。
 */
export const PREVIEW_BUDGET_MS = 120;
/**
 * 一轮里最多绕这么多根：绕一根要跑一次 A*，密的地方一根近 100 毫秒；画布每次改动都要重算，
 * 不设上限的话一张乱七八糟的大图会卡。超出的线照旧画 Z 形。
 */
export const MAX_DETOURS = 16;

interface Box {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 这条折线有没有穿进 skip 以外的元件占位框（横平竖直的折线）；穿了就回那个元件的编号 */
export function crossesParts(pts: Pt[], boxes: Box[], skip: Array<string | undefined>): string | null {
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    for (const b of boxes) {
      if (skip.includes(b.id)) continue;
      let len = -1;
      if (y0 === y1) {
        // 横段：整段在框的上下边之间（正好压在边线上不算），和框的左右范围有重叠
        if (y0 > b.y0 && y0 < b.y1) len = Math.min(Math.max(x0, x1), b.x1) - Math.max(Math.min(x0, x1), b.x0);
      } else if (x0 === x1) {
        if (x0 > b.x0 && x0 < b.x1) len = Math.min(Math.max(y0, y1), b.y1) - Math.max(Math.min(y0, y1), b.y0);
      }
      if (len > THROUGH_MIN) return b.id;
    }
  }
  return null;
}

/**
 * 建一台「聪明走线」：元件占位框算一遍（含转过 / 翻过的，走 partSize），之后每根线都从这里走。
 * shiftOf：元件此刻的额外偏移（拖动 / 整理动画），不传就是文档里的位置。
 */
export function createSmartRouter(doc: CircuitDoc, shiftOf?: (partId: string) => { dx: number; dy: number } | null): SmartRouter {
  const boxes: Box[] = [];
  let shifted = false;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def);
    const off = shiftOf?.(inst.id) ?? null;
    if (off) shifted = true;
    boxes.push({ id: inst.id, x0: inst.x + (off?.dx ?? 0), y0: inst.y + (off?.dy ?? 0), x1: inst.x + ps.w + (off?.dx ?? 0), y1: inst.y + ps.h + (off?.dy ?? 0) });
  }
  // 路由器用到才建（一根线都不用绕的时候就完全不建）；建之前原样保留的线先记着，建完一并登记进去
  let inner: Router | null = null;
  const kept: Array<Pt[]> = [];
  /** 显式 occupy() 进来的所有折线（preview 的一次性路由器每次都要从这份重建账本） */
  const registered: Array<{ pts: Pt[]; id?: string }> = [];
  let detourCount = 0;
  let fallbackCount = 0;
  /** preview 绕路的累计耗时：超过预算就降级（之后只画 Z 形），不许拖一次线把帧拖到秒级 */
  let previewCostMs = 0;
  let degraded = false;
  const shiftedDoc = (): CircuitDoc =>
    shifted
      ? { ...doc, parts: doc.parts.map((p) => { const o = shiftOf!(p.id); return o ? { ...p, x: p.x + o.dx, y: p.y + o.dy } : p; }) }
      : doc;
  const router = (): Router => {
    if (!inner) {
      inner = createRouter(shiftedDoc(), { spacing: SMART_SPACING });
      for (const k of kept) inner.occupy(k);
      kept.length = 0;
    }
    return inner;
  };
  const occupy = (pts: Pt[], id?: string): void => {
    if (pts.length < 2) return;
    registered.push({ pts, id });
    if (inner) inner.occupy(pts);
    else kept.push(pts);
  };
  const toEnd = (e: SmartEnd) => (e.ref ? { part: e.ref.part, pin: e.ref.pin } : { x: e.x, y: e.y });
  return {
    route(id, a, b) {
      const z = wireRoute({ id }, a, b);
      if (!crossesParts(z, boxes, [a.ref?.part, b.ref?.part])) {
        occupy(z);
        return z;
      }
      // 这一轮绕的根数到顶了：后面的照旧画 Z 形（至少把它登记进车道账本，别的绕路的线让着它）
      if (detourCount >= MAX_DETOURS) {
        fallbackCount++;
        occupy(z);
        return z;
      }
      const r = router();
      const before = r.fallbackCount();
      const pts = r.route(toEnd(a), toEnd(b), id);
      if (r.fallbackCount() > before) {
        // 没绕成：还是画原来的 Z 形（路由器已经把它自己那版 Z 形记了账，和这根是同一条路）
        fallbackCount++;
        return z;
      }
      detourCount++;
      return pts;
    },
    preview(id, a, b, opts) {
      const z = wireRoute({ id }, a, b);
      // 不穿件：照旧画 Z 形，账本一个字不登记
      if (!crossesParts(z, boxes, [a.ref?.part, b.ref?.part])) return z;
      // 降级中（或预算已花完）：预览退回 Z 形，宁穿件不卡帧；doc / 折线一变包装器重建，降级自动解除
      if (degraded || previewCostMs > PREVIEW_BUDGET_MS) {
        degraded = true;
        return z;
      }
      // 要绕：一次性的内层路由器（已有的线全部登记进去让着它），算完就扔，账本不留预览的痕迹
      const oneOff = createRouter(shiftedDoc(), { spacing: SMART_SPACING });
      for (const r of registered) {
        if (opts?.skipWireId && r.id && r.id === opts.skipWireId) continue;
        oneOff.occupy(r.pts);
      }
      const t0 = performance.now();
      const pts = oneOff.route(toEnd(a), toEnd(b), id);
      previewCostMs += performance.now() - t0;
      return pts;
    },
    occupy,
    detoured: () => detourCount,
    fallbacks: () => fallbackCount,
  };
}
