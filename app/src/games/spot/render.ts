/**
 * 把一张 CircuitDoc 画成静态 SVG 的排版计算（找茬面板用）。
 * 元件外观直接用元件库的 svg / svgState（经 partMarkup 处理翻转），线自动走横平竖直，
 * 多根线交汇的引脚打结点——和主画布一个画法。这里只算，不渲染；渲染在 panel.tsx。
 */
import type { CircuitDoc, PartDef, PartInst, PartStateMap } from '@sncc/circuit';
import { defOf, partMarkup, partSize, pinPositions, pathOf, wireRoute } from '../../circuitUtil';

export interface SfPartBox {
  inst: PartInst;
  def: PartDef;
  /** 占位框左上角（画布坐标） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 静态外观 + 运行态叠加（灯亮、数码管段亮……），一段 SVG 内层标记 */
  markup: string;
  /** 显示名（自己起了名用名，没有用中文名） */
  label: string;
}

export interface SfWirePath {
  id: string;
  d: string;
}

export interface SfScene {
  /** viewBox（已留边距） */
  vx: number;
  vy: number;
  vw: number;
  vh: number;
  parts: SfPartBox[];
  wires: SfWirePath[];
  /** 三根线以上交汇的引脚位置（打结点） */
  junctions: Array<{ x: number; y: number }>;
}

const PAD = 18;

export function renderScene(doc: CircuitDoc, states: PartStateMap | null): SfScene {
  const parts: SfPartBox[] = [];
  const pinPos = new Map<string, { x: number; y: number }>();
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const { w, h } = partSize(inst, def);
    const state = states ? states[inst.id]?.view : undefined;
    const markup = partMarkup(def.svg(inst), inst, def) + (def.svgState && state !== undefined ? partMarkup(def.svgState(inst, state), inst, def) : '');
    parts.push({ inst, def, x: inst.x, y: inst.y, w, h, markup, label: inst.label ?? def.name });
    x0 = Math.min(x0, inst.x);
    y0 = Math.min(y0, inst.y);
    x1 = Math.max(x1, inst.x + w);
    y1 = Math.max(y1, inst.y + h);
    for (const p of pinPositions(inst, def)) pinPos.set(`${inst.id}:${p.name}`, { x: p.x, y: p.y });
  }
  const wires: SfWirePath[] = [];
  const wireCount = new Map<string, number>();
  for (const w of doc.wires) {
    const a = pinPos.get(`${w.a.part}:${w.a.pin}`);
    const b = pinPos.get(`${w.b.part}:${w.b.pin}`);
    if (!a || !b) continue;
    const pts = wireRoute(w, a, b);
    wires.push({ id: w.id, d: pathOf(pts) });
    for (const k of [`${w.a.part}:${w.a.pin}`, `${w.b.part}:${w.b.pin}`]) wireCount.set(k, (wireCount.get(k) ?? 0) + 1);
    for (const [px, py] of pts) {
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
  }
  const junctions: Array<{ x: number; y: number }> = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    for (const p of pinPositions(inst, def)) {
      if ((wireCount.get(`${inst.id}:${p.name}`) ?? 0) >= 2) junctions.push({ x: p.x, y: p.y });
    }
  }
  if (!Number.isFinite(x0)) {
    return { vx: 0, vy: 0, vw: 100, vh: 100, parts, wires, junctions };
  }
  return { vx: x0 - PAD, vy: y0 - PAD, vw: x1 - x0 + PAD * 2, vh: y1 - y0 + PAD * 2, parts, wires, junctions };
}
