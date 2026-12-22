/**
 * 例程载入后的缩放策略（Q46）。
 *
 * 现状（默认 'fit'）：例程装进来画布自动「适应整图」，1366×768 机房屏上流水灯这类大电路会缩到 35%，
 * 元件名、引脚名全是糊点。'readable' 档在这个「适应整图」算出的缩放太小时（< 0.6）不再缩到底，
 * 停在 0.6 并把单片机放到画布中心（电路里没有单片机就居中到电路中心），同时提示按 F 看全图。
 *
 * 开关：localStorage['sncc.exampleZoom'] = 'fit'（默认，行为和以前逐像素一样）| 'readable'。
 * 纯函数都在这（可单测）；画布那头的接入只在 components/Canvas.tsx 的 fit 及例程载入调用点。
 */

export type ExampleZoomMode = 'fit' | 'readable';

/** 本地存储的键名（设置里读写它） */
export const EXAMPLE_ZOOM_KEY = 'sncc.exampleZoom';

/** 'readable' 档允许的最小缩放：低于它就停在 0.6（任务定的阈值） */
export const EXAMPLE_ZOOM_MIN = 0.6;

/** 提示文案：适应整图的快捷键是 F（画布键盘快捷 + 工具条「把整个电路摆到中间（F）」按钮，同一件事） */
export const EXAMPLE_ZOOM_HINT = '电路比屏幕大：按 F 看全图';

/** 开关值只认 'readable'，其余（没写、'fit'、写坏了的）一律按默认 'fit' */
export function parseExampleZoomMode(raw: string | null | undefined): ExampleZoomMode {
  return raw === 'readable' ? 'readable' : 'fit';
}

/** 读现在的开关（读不到 localStorage 就按默认 'fit'） */
export function exampleZoomMode(): ExampleZoomMode {
  try {
    return parseExampleZoomMode(localStorage.getItem(EXAMPLE_ZOOM_KEY));
  } catch {
    return 'fit';
  }
}

export interface ExampleZoomInput {
  /** 开关档位 */
  mode: ExampleZoomMode;
  /** 「适应整图」算出的缩放 */
  fitScale: number;
  /** 画布（可视区）宽高，屏幕像素 */
  vw: number;
  vh: number;
  /** 要摆到画布中心的点（世界坐标）：有单片机=单片机中心，没有=电路包围盒中心 */
  focus: { x: number; y: number };
}

export interface ExampleZoomResult {
  scale: number;
  x: number;
  y: number;
  /** 要不要弹「电路比屏幕大」的提示 */
  hint: boolean;
}

/**
 * 算例程载入后的最终视图。返回 null = 沿用「适应整图」的原样（'fit' 档、或 fitScale 已经够大），
 * 调用方就一字不差地用 fit 自己的结果——这条路径必须和没有这个功能时逐像素一致。
 */
export function exampleZoomApply(i: ExampleZoomInput): ExampleZoomResult | null {
  if (i.mode !== 'readable') return null;
  if (!(i.fitScale < EXAMPLE_ZOOM_MIN)) return null;
  const scale = EXAMPLE_ZOOM_MIN;
  return {
    scale,
    x: i.vw / 2 - i.focus.x * scale,
    y: i.vh / 2 - i.focus.y * scale,
    hint: true,
  };
}

/** 画布 fit 回调的形状（Canvas.tsx 的 post 参数；独立写出来免得互相 import） */
export type ExampleZoomPost = (
  fitScale: number,
  vw: number,
  vh: number,
  fx: number,
  fy: number,
) => { scale: number; x: number; y: number } | null;

/**
 * 例程载入时给 fit 用的后处理：开关不是 'readable' 就返回 null（fit 一字不差照旧）；
 * 是就包一层——缩放太小停在 0.6、单片机/电路中心摆到画布中间，需要时通过 onHint 弹提示。
 */
export function exampleZoomPost(onHint: (text: string) => void): ExampleZoomPost | null {
  const mode = exampleZoomMode();
  if (mode !== 'readable') return null;
  return (fitScale, vw, vh, fx, fy) => {
    const r = exampleZoomApply({ mode, fitScale, vw, vh, focus: { x: fx, y: fy } });
    if (!r) return null;
    if (r.hint) onHint(EXAMPLE_ZOOM_HINT);
    return { scale: r.scale, x: r.x, y: r.y };
  };
}
