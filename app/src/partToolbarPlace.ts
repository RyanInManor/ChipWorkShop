/**
 * 选中元件的小按钮条摆在哪里：纯函数、不碰 DOM。
 * 输入输出全是「窗口」坐标（CSS 像素，左上角是 0,0）——画布自己被 transform 缩放没关系，
 * 调用方先把选区换算成窗口坐标再传进来（换算公式见 work/RB/summary.md 的接入建议）。
 */

/** 选区在窗口里的外接框（多选时是所有选中元件的外接框），getBoundingClientRect 的口径 */
export interface ToolbarAnchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 窗口可用范围（左上角是 0,0），一般传 { w: window.innerWidth, h: window.innerHeight } */
export interface ToolbarViewport {
  w: number;
  h: number;
}

/** 按钮条自己的尺寸 */
export interface ToolbarSize {
  w: number;
  h: number;
}

/** 摆放结果：left/top 是按钮条左上角在窗口里的位置；side 说明贴在选区上边还是下边 */
export interface ToolbarPlacement {
  left: number;
  top: number;
  side: 'above' | 'below';
}

/**
 * 摆放规则（和组件上的约定一致）：
 *  - 默认贴在选区上方、靠右：按钮条的右边缘对齐选区的右边缘，底边离选区顶边 gap 像素
 *  - 上面放不下（会探出窗口顶）就放选区下方，同样靠右、离 gap 像素
 *  - 横向越界（选区本身探出了窗口）就整个收进窗口：先贴右边不够就往左挪，左边也不够就贴窗口左边
 *  - 上下都放不下：哪边空得多就贴哪边，整个收进窗口——这时候可能压住选区（实在放不下）
 */
export function placeToolbar(anchor: ToolbarAnchor, viewport: ToolbarViewport, toolbarSize: ToolbarSize, gap: number): ToolbarPlacement {
  const vw = Math.max(0, viewport.w);
  const vh = Math.max(0, viewport.h);
  const tw = Math.max(0, toolbarSize.w);
  const th = Math.max(0, toolbarSize.h);
  const g = Math.max(0, gap);

  // 横向：靠右（右边缘对齐选区右边缘），越界就收进窗口
  const maxLeft = Math.max(0, vw - tw);
  const rightAligned = anchor.x + anchor.w - tw;
  const left = Math.min(Math.max(rightAligned, 0), maxLeft);

  const aboveTop = anchor.y - g - th;
  const belowTop = anchor.y + anchor.h + g;
  const maxTop = Math.max(0, vh - th);

  if (aboveTop >= 0) {
    // 上面放得下：贴上面（top 最多收到窗口里，防选区整个在窗口外下面的怪情况）
    return { left, top: Math.min(aboveTop, maxTop), side: 'above' };
  }
  if (belowTop + th <= vh) {
    // 上面放不下、下面放得下：贴下面
    return { left, top: Math.max(belowTop, 0), side: 'below' };
  }
  // 上下都放不下：哪边空得多贴哪边，整个收进窗口（可能压住选区）
  const roomAbove = anchor.y - g;
  const roomBelow = vh - (anchor.y + anchor.h) - g;
  if (roomBelow >= roomAbove) {
    return { left, top: Math.max(0, Math.min(belowTop, maxTop)), side: 'below' };
  }
  return { left, top: Math.max(0, Math.min(aboveTop, maxTop)), side: 'above' };
}
