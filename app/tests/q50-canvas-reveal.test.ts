/**
 * Q50 B（2026-12-19 定的）：撤销换回来的东西落在屏幕外时，画布自己滚过去把它带回来
 * （12-19 画布复核：平移走 1153px 再撤销，还原的元件停在屏幕外 1000 多像素的地方）。
 * 这里钉住纯函数：这一步换回来了哪些（restoredIds / restoredWireIds）、视图该挪到哪（revealBox）。
 */
import { describe, expect, test } from 'vitest';
import type { CircuitDoc, PartInst, Wire } from '@sncc/circuit';
import { restoredIds, restoredWireIds, revealBox, type ViewLike, type WorldBox } from '../src/canvas/reveal';

const part = (id: string, x: number, y: number, extra: Partial<PartInst> = {}): PartInst => ({ id, type: 'led', x, y, ...extra });
const wireOf = (id: string): Wire => ({ id, a: { part: 'pa', pin: 'a' }, b: { part: 'pb', pin: 'k' } });
const doc = (parts: PartInst[] = [], wires: Wire[] = []): CircuitDoc => ({ version: 1, parts, wires });

describe('restoredIds：这一步换回画面里的元件', () => {
  test('新增的算；删掉的不算（after 里没有就不提）；没动的不算', () => {
    const before = doc([part('keep', 10, 10), part('gone', 50, 50)]);
    const after = doc([part('keep', 10, 10), part('new', 90, 90)]);
    expect([...restoredIds(before, after)].sort()).toEqual(['new']);
  });

  test('挪了位置（x 或 y）的算', () => {
    const before = doc([part('mx', 10, 10), part('my', 100, 100)]);
    const after = doc([part('mx', 20, 10), part('my', 100, 130)]);
    expect([...restoredIds(before, after)].sort()).toEqual(['mx', 'my']);
  });

  test('只改参数 / 显示名的不算（它还在原地）', () => {
    const before = doc([part('p', 10, 10, { props: { color: 'red' }, label: 'LED1' })]);
    const after = doc([part('p', 10, 10, { props: { color: 'blue' }, label: 'LED2' })]);
    expect(restoredIds(before, after)).toEqual([]);
  });

  test('旋转 / 翻转的算', () => {
    const rotBefore = doc([part('r', 10, 10, { rot: 0 })]);
    const rotAfter = doc([part('r', 10, 10, { rot: 1 })]);
    expect(restoredIds(rotBefore, rotAfter)).toEqual(['r']);
    const flipBefore = doc([part('f', 10, 10)]);
    const flipAfter = doc([part('f', 10, 10, { flip: { h: true } })]);
    expect(restoredIds(flipBefore, flipAfter)).toEqual(['f']);
  });
});

describe('restoredWireIds：这一步换回来的导线', () => {
  test('after 里新出现的算；只改了走线（同一根 id）不算', () => {
    const before = doc([], [wireOf('w1'), wireOf('w2'), { ...wireOf('w9'), via: [[1, 1]] }]);
    const after = doc([], [wireOf('w2'), wireOf('w3'), wireOf('w9')]);
    expect([...restoredWireIds(before, after)].sort()).toEqual(['w3']);
  });
});

describe('revealBox：把一块范围带进画面（vw 800、vh 600、pad 40）', () => {
  const O = { pad: 40, minScale: 0.2 };
  const view = (x: number, y: number, scale: number): ViewLike => ({ x, y, scale });

  test('已经整个落在留白框里 → 原样返回同一个对象', () => {
    const v = view(0, 0, 1);
    const box: WorldBox = { minX: 100, minY: 100, maxX: 200, maxY: 150 }; // 屏幕 [100..200]×[100..150]，留白框 [40..760]×[40..560]
    expect(revealBox(v, box, 800, 600, O)).toBe(v);
  });

  test('只在右外 → 往左挪到右边正好留 pad，y 不动、倍数不变', () => {
    const r = revealBox(view(0, 0, 1), { minX: 100, minY: 100, maxX: 800, maxY: 150 }, 800, 600, O);
    expect(r).toEqual({ x: -40, y: 0, scale: 1 }); // 760 - 800 = -40；挪完屏幕 [60..760]
  });

  test('只在左外 → 往右挪到左边正好留 pad', () => {
    const r = revealBox(view(0, 0, 1), { minX: -100, minY: 100, maxX: 200, maxY: 150 }, 800, 600, O);
    expect(r).toEqual({ x: 140, y: 0, scale: 1 }); // 40 - (-100) = 140
  });

  test('上外 / 下外各挪各的', () => {
    const up = revealBox(view(0, 0, 1), { minX: 100, minY: -50, maxX: 200, maxY: 100 }, 800, 600, O);
    expect(up).toEqual({ x: 0, y: 90, scale: 1 }); // 40 - (-50) = 90
    const down = revealBox(view(0, 0, 1), { minX: 100, minY: 500, maxX: 200, maxY: 600 }, 800, 600, O);
    expect(down).toEqual({ x: 0, y: -40, scale: 1 }); // 560 - 600 = -40
  });

  test('两轴同时出界 → 两轴各挪各的，倍数不变', () => {
    const r = revealBox(view(0, 0, 1), { minX: -50, minY: 100, maxX: 650, maxY: 600 }, 800, 600, O);
    expect(r).toEqual({ x: 90, y: -40, scale: 1 }); // x: 40-(-50)=90；y: 560-600=-40；挪完 [40..740]×[60..560]
  });

  test('只露一半在边上 → 挪进露出的那半边', () => {
    const r = revealBox(view(0, 0, 1), { minX: 700, minY: 100, maxX: 900, maxY: 200 }, 800, 600, O);
    expect(r).toEqual({ x: -140, y: 0, scale: 1 }); // 760 - 900 = -140；挪完屏幕 [560..760]，右边缘正好贴 pad
  });

  test('放不下 → 只缩不升（不低于 minScale），范围缩在画面中间、四周各留 pad', () => {
    const r = revealBox(view(0, 0, 2), { minX: 0, minY: 0, maxX: 1000, maxY: 600 }, 800, 600, O);
    expect(r.scale).toBeLessThanOrEqual(2); // 倍数只降不升
    expect(r.scale).toBeGreaterThan(0.2); // 没缩到底：正好放下
    expect(r.scale).toBeCloseTo(0.72, 9); // 宽是瓶颈：720/1000
    // 范围的屏幕矩形落在留白框 [40..760]×[40..560] 里
    expect(r.x).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(r.x + 1000 * r.scale).toBeLessThanOrEqual(760 + 1e-6);
    expect(r.y).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(r.y + 600 * r.scale).toBeLessThanOrEqual(560 + 1e-6);
    // 居中：盒心 (500, 300) 落在画面中心 (400, 300)
    expect(r.x + 500 * r.scale).toBeCloseTo(400, 6);
    expect(r.y + 300 * r.scale).toBeCloseTo(300, 6);
  });

  test('缩到 minScale 还放不下 → 停在 minScale，照样居中', () => {
    const r = revealBox(view(0, 0, 2), { minX: 0, minY: 0, maxX: 1000, maxY: 600 }, 800, 600, { pad: 40, minScale: 1 });
    expect(r.scale).toBe(1); // 卡在 minScale 上（宽度要缩到 0.72 才放得下，不让它再缩了）
    expect(r.scale).toBeLessThanOrEqual(2);
    expect(r.x + 500 * r.scale).toBeCloseTo(400, 6); // 盒心在画面中心
    expect(r.y + 300 * r.scale).toBeCloseTo(300, 6);
    expect(r.x).toBeLessThan(40); // 放不下就是放不下：矩形确实出了留白框
  });

  test('vw 不是正数 → 原样返回同一个对象（vh 是负数也一样）', () => {
    const v = view(0, 0, 1);
    const box: WorldBox = { minX: -500, minY: -500, maxX: 500, maxY: 500 };
    expect(revealBox(v, box, 0, 600, O)).toBe(v);
    expect(revealBox(v, box, 800, -5, O)).toBe(v);
  });
});
