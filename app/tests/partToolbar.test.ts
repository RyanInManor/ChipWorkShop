/**
 * 选中元件的小按钮条「摆位」纯函数测试：不引 React、不渲染 DOM，只跑 partToolbarPlace。
 * 要守住的约定（作者挑的方向）：
 *  - 默认贴在选区上方、靠右（右边缘对齐选区右边缘），离选区 8 像素
 *  - 上面放不下放下面；横向越界收进窗口；怎么都放不下也整条在窗口里（这时才允许压选区）
 *  - 四角、紧贴上边、紧贴右边、窗口比按钮条还窄这些怪位置都不出窗、不压选区（除非实在放不下）
 */
import { describe, expect, test } from 'vitest';
import { placeToolbar, type ToolbarAnchor } from '../src/partToolbarPlace';

const VP = { w: 2560, h: 1440 }; // 作者的 4K 屏、150% 缩放后的窗口口径
const TB = { w: 150, h: 38 }; // 五个 28px 按钮的胶囊条（实测口径，见 partToolbar.css）
const GAP = 8;

/** 按钮条矩形（摆完后它占的地方） */
function barOf(left: number, top: number) {
  return { x0: left, y0: top, x1: left + TB.w, y1: top + TB.h };
}

/** 整条都在窗口里（允许正好贴着边） */
function expectInsideViewport(left: number, top: number, vw = VP.w, vh = VP.h) {
  const b = barOf(left, top);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(b.x1).toBeLessThanOrEqual(vw + 1e-9);
  expect(b.y1).toBeLessThanOrEqual(vh + 1e-9);
}

/** 不压住选区（有 1e-9 的浮点容差；贴着算不压） */
function expectNoOverlap(left: number, top: number, anchor: ToolbarAnchor) {
  const b = barOf(left, top);
  const a = { x0: anchor.x, y0: anchor.y, x1: anchor.x + anchor.w, y1: anchor.y + anchor.h };
  const overlap = b.x0 < a.x1 - 1e-9 && b.x1 > a.x0 + 1e-9 && b.y0 < a.y1 - 1e-9 && b.y1 > a.y0 + 1e-9;
  expect(overlap).toBe(false);
}

describe('placeToolbar · 常规位置', () => {
  test('窗口正中的选区：贴上方、靠右、离 8 像素、不压选区', () => {
    const anchor = { x: 1200, y: 700, w: 120, h: 60 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(anchor.x + anchor.w - TB.w);
    expect(p.top).toBe(anchor.y - GAP - TB.h);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('多选的外接框（很大很宽）：照样贴上方靠右', () => {
    const anchor = { x: 100, y: 320, w: 1800, h: 260 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(anchor.x + anchor.w - TB.w);
    expect(p.top).toBe(anchor.y - GAP - TB.h);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('下面的空间比上面多得多时，仍然优先上面（默认就是上面）', () => {
    const anchor = { x: 300, y: 900, w: 100, h: 60 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
  });
});

describe('placeToolbar · 贴边与四角', () => {
  test('选区紧贴窗口上边：上面放不下 → 放下方', () => {
    const anchor = { x: 900, y: 0, w: 140, h: 70 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('below');
    expect(p.top).toBe(anchor.y + anchor.h + GAP);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('选区紧贴窗口右边：靠右对齐后正好收在窗口里', () => {
    const anchor = { x: VP.w - 120, y: 500, w: 120, h: 60 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(VP.w - TB.w);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('左上角：放下方、横向收进窗口', () => {
    const anchor = { x: 0, y: 0, w: 60, h: 40 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('below');
    expect(p.left).toBe(0);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('右上角：放下方、右边缘对齐窗口右边', () => {
    const anchor = { x: VP.w - 60, y: 0, w: 60, h: 40 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('below');
    expect(p.left).toBe(VP.w - TB.w);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('左下角：上面放得下 → 贴上方，横向收进窗口', () => {
    const anchor = { x: 0, y: VP.h - 40, w: 60, h: 40 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(0);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('右下角：贴上方、右边缘对齐', () => {
    const anchor = { x: VP.w - 60, y: VP.h - 40, w: 60, h: 40 };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(VP.w - TB.w);
    expectInsideViewport(p.left, p.top);
    expectNoOverlap(p.left, p.top, anchor);
  });

  test('机房屏 1366x768 的四角也不出窗', () => {
    const vp = { w: 1366, h: 768 };
    const corners: ToolbarAnchor[] = [
      { x: 0, y: 0, w: 60, h: 40 },
      { x: vp.w - 60, y: 0, w: 60, h: 40 },
      { x: 0, y: vp.h - 40, w: 60, h: 40 },
      { x: vp.w - 60, y: vp.h - 40, w: 60, h: 40 },
    ];
    for (const anchor of corners) {
      const p = placeToolbar(anchor, vp, TB, GAP);
      expectInsideViewport(p.left, p.top, vp.w, vp.h);
      expectNoOverlap(p.left, p.top, anchor);
    }
  });
});

describe('placeToolbar · 实在放不下', () => {
  test('窗口比按钮条还窄：横向收不住，贴窗口左边（left = 0），右边探出去是无奈之举', () => {
    const anchor = { x: 400, y: 300, w: 80, h: 50 };
    const p = placeToolbar(anchor, { w: 120, h: 800 }, TB, GAP);
    expect(p.left).toBe(0);
    expect(p.top).toBe(254); // 上面放得下：照常贴上方
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.top + TB.h).toBeLessThanOrEqual(800);
  });

  test('窗口比按钮条窄、选区又在下面：贴上方，竖向整条在窗口里', () => {
    const anchor = { x: 60, y: 700, w: 60, h: 40 };
    const p = placeToolbar(anchor, { w: 120, h: 800 }, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.left).toBe(0);
    expect(p.top).toBe(654);
    expect(p.top + TB.h).toBeLessThanOrEqual(800);
  });

  test('选区一直探到窗口底外：贴上方、top 收进窗口', () => {
    const anchor = { x: 100, y: 200, w: 80, h: 500 };
    const vp = { w: 800, h: 120 };
    const p = placeToolbar(anchor, vp, TB, GAP);
    expect(p.side).toBe('above');
    expect(p.top).toBe(vp.h - TB.h); // 整条收进窗口
    expectInsideViewport(p.left, p.top, vp.w, vp.h);
  });

  test('选区占满整个窗口：挑空得多的一边，整条在窗口里', () => {
    const anchor = { x: 0, y: 0, w: VP.w, h: VP.h };
    const p = placeToolbar(anchor, VP, TB, GAP);
    expectInsideViewport(p.left, p.top);
    expect(['above', 'below']).toContain(p.side);
    expect(p.top).toBe(Math.max(0, VP.h - TB.h));
  });

  test('gap = 0：按钮条底边正好贴着选区顶边', () => {
    const anchor = { x: 500, y: 400, w: 100, h: 60 };
    const p = placeToolbar(anchor, VP, TB, 0);
    expect(p.side).toBe('above');
    expect(p.top + TB.h).toBe(anchor.y);
  });
});
