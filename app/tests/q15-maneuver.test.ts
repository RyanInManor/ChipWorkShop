/**
 * Q15 画布机动性的纯函数单元测试（2026-12-18）：
 *   - edgePanVelocity  拖到画布边缘的自动平移判速
 *   - viewWorldAt      自动平移那一帧「鼠标底下的世界坐标」
 *   - toggleInSelection  Shift+点击的加选 / 减选
 *   - allPartIds       Ctrl+A 全选（接线点不算）
 *   - fitViewTo        缩放到选中的取景算法
 * 都是 circuitUtil.ts 里新增的纯函数，不动任何已有行为。
 */
import { describe, expect, it } from 'vitest';
import { JUNCTION_TYPE, type CircuitDoc, type PartInst } from '@sncc/circuit';
import { NOTE_FONT, NOTE_PAD, allPartIds, edgePanVelocity, fitViewTo, noteBox, noteLayout, toggleInSelection, viewWorldAt, wrapNote } from '../src/circuitUtil';

const RECT = { left: 100, top: 50, right: 900, bottom: 650 }; // 800×600 的画布

describe('edgePanVelocity：拖到边缘的自动平移判速', () => {
  const v = (x: number, y: number): { vx: number; vy: number } => edgePanVelocity(x, y, RECT, 24, 900);

  it('画布正中间：不平移', () => {
    expect(v(500, 350)).toEqual({ vx: 0, vy: 0 });
  });

  it('离右边缘 12px（一半）：往右、半速', () => {
    const r = v(888, 350);
    expect(r.vx).toBeCloseTo(450, 5); // 900 * (24-12)/24
    expect(r.vy).toBe(0);
  });

  it('贴着右边缘：满速往右', () => {
    expect(v(900, 350).vx).toBeCloseTo(900, 5);
  });

  it('已经拖出右边缘 30px：仍按满速封顶', () => {
    expect(v(930, 350).vx).toBeCloseTo(900, 5);
  });

  it('离边缘 24px 整：正好不动', () => {
    expect(v(876, 350).vx).toBe(0);
  });

  it('左边缘往左、下边缘往下，方向别反', () => {
    expect(v(112, 350).vx).toBeLessThan(0);
    expect(v(500, 638).vy).toBeGreaterThan(0);
    expect(v(500, 62).vy).toBeLessThan(0);
  });

  it('角落里两个方向同时给', () => {
    const r = v(910, 660);
    expect(r.vx).toBeCloseTo(900, 5);
    expect(r.vy).toBeCloseTo(900, 5);
  });
});

describe('viewWorldAt：平移缩放后鼠标底下的世界坐标', () => {
  it('按 translate/scale 反算', () => {
    const w = viewWorldAt({ x: 100, y: 50, scale: 0.5 }, 200, 150);
    expect(w.x).toBeCloseTo(200, 9);
    expect(w.y).toBeCloseTo(200, 9);
  });

  it('画面往右挪 30px，同一个屏幕点底下的世界坐标往左退 30/scale', () => {
    const before = viewWorldAt({ x: 60, y: 40, scale: 0.4 }, 300, 200);
    const after = viewWorldAt({ x: 90, y: 40, scale: 0.4 }, 300, 200);
    expect(before.x - after.x).toBeCloseTo(30 / 0.4, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('和 zoomAt 的锚点公式互为逆运算（画面缩放后锚点底下的世界坐标不变）', () => {
    // zoomAt（Canvas.tsx 同款）：让 (mx,my) 底下的世界点在缩放前后不动
    const v0 = { x: 80, y: 60, scale: 0.4 };
    const mx = 400;
    const my = 300;
    const anchor = viewWorldAt(v0, mx, my);
    const s2 = 0.8;
    const v1 = { scale: s2, x: mx - ((mx - v0.x) / v0.scale) * s2, y: my - ((my - v0.y) / v0.scale) * s2 };
    const again = viewWorldAt(v1, mx, my);
    expect(again.x).toBeCloseTo(anchor.x, 9);
    expect(again.y).toBeCloseTo(anchor.y, 9);
  });
});

describe('toggleInSelection：Shift 加选 / 减选', () => {
  it('没选着：加进去，别的保持原样', () => {
    expect(toggleInSelection(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
  });

  it('已经选着：去掉它，其余保持', () => {
    expect(toggleInSelection(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });

  it('最后一个也能被 Shift 点掉（变成空选择）', () => {
    expect(toggleInSelection(['a'], 'a')).toEqual([]);
  });

  it('不改传入的数组', () => {
    const cur = ['a', 'b'];
    toggleInSelection(cur, 'a');
    expect(cur).toEqual(['a', 'b']);
  });
});

describe('allPartIds：全选不算接线点', () => {
  const part = (id: string, type = 'res'): PartInst => ({ id, type, x: 0, y: 0, props: {} });
  const doc: CircuitDoc = {
    version: 1,
    parts: [part('p1'), part('j1', JUNCTION_TYPE), part('p2')],
    wires: [],
  };

  it('只回真实元件，接线点排除', () => {
    expect(allPartIds(doc)).toEqual(['p1', 'p2']);
  });

  it('空电路：空数组', () => {
    expect(allPartIds({ version: 1, parts: [], wires: [] })).toEqual([]);
  });
});

describe('fitViewTo：缩放到选中的取景', () => {
  const B = { minX: 100, minY: 200, maxX: 300, maxY: 400 }; // 200×200 的范围

  it('中间档：正好框住、四周留 pad、范围居中', () => {
    const v = fitViewTo(B, 800, 600, { pad: 50, minScale: 0.1, maxScale: 4 });
    expect(v.scale).toBeCloseTo(Math.min(700 / 200, 500 / 200), 9); // = 2.5
    // 范围中心 (200, 300) 应落在画布中心 (400, 300)
    const cx = v.x + 200 * v.scale;
    const cy = v.y + 300 * v.scale;
    expect(cx).toBeCloseTo(400, 9);
    expect(cy).toBeCloseTo(300, 9);
  });

  it('范围很小：倍数封在 maxScale，不无限放大', () => {
    const v = fitViewTo({ minX: 0, minY: 0, maxX: 8, maxY: 10 }, 800, 600, { pad: 50, minScale: 0.1, maxScale: 4 });
    expect(v.scale).toBe(4);
  });

  it('范围很大：倍数兜底在 minScale，不缩没', () => {
    const v = fitViewTo({ minX: 0, minY: 0, maxX: 9000, maxY: 9000 }, 800, 600, { pad: 50, minScale: 0.1, maxScale: 4 });
    // 两个边里更紧的是高边（(600-100)/9000 ≈ 0.056），低于 minScale 0.1 → 兜在 0.1
    expect(v.scale).toBeCloseTo(0.1, 9);
  });
});

describe('wrapNote / noteLayout / noteBox：画布注记的排版（Q15）', () => {
  it('短的一行不折行', () => {
    expect(wrapNote('要插着', 16)).toEqual(['要插着']);
  });

  it('长的按显示宽度折成几行（全角字算 1，半角算 0.55）', () => {
    const lines = wrapNote('P3.5—R401 这根线 = 板上的跳线帽 J2，要插着蜂鸣器才响', 16);
    expect(lines.length).toBe(2);
    for (const line of lines) {
      const units = [...line].reduce((u, ch) => u + (/[\u2E80-\u9FFF\uFF00-\uFFEF\u2014]/.test(ch) ? 1 : 0.55), 0);
      expect(units).toBeLessThanOrEqual(16.5);
    }
  });

  it('带换行的按换行断', () => {
    expect(wrapNote('第一行\n第二行', 16)).toEqual(['第一行', '第二行']);
  });

  it('排版结果给得出卡片宽高，noteBox 加上内边距就是占的范围', () => {
    const L = noteLayout({ text: 'P3.5—R401 这根线 = 板上的跳线帽 J2，要插着蜂鸣器才响' });
    expect(L.lines.length).toBe(2);
    expect(L.w).toBeGreaterThan(0);
    expect(L.h).toBe(L.lines.length * NOTE_FONT * 1.5);
    const b = noteBox({ x: 760, y: 636, text: 'P3.5—R401 这根线 = 板上的跳线帽 J2，要插着蜂鸣器才响' });
    expect(b.minX).toBeCloseTo(760 - NOTE_PAD, 9);
    expect(b.maxX).toBeCloseTo(760 + L.w + NOTE_PAD, 9);
    expect(b.maxY).toBeCloseTo(636 + L.h + NOTE_PAD, 9);
  });
});
