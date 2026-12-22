/**
 * Q50「带回画面」的门槛（2026-12-19 整套冒烟之后定的）：只管「看不见」的。
 *  - 撤销 / 重做换回来的东西：要整个在画面里才算看见了（边上留 4 像素）；
 *  - 拖出去松手的元件：看得见一半以上就不动——整套冒烟里「拖着元件走、途中转方向、松手」那条把单片机拖到紧贴
 *    画布右边缘松手，一部分在画面外，以前（第一版）这也滚，画面一松手就滑走，太爱动。
 * 这里钉 boxShown（按面积算看得见几成）的各种情形。
 */
import { describe, expect, test } from 'vitest';
import { boxShown } from '../src/canvas/reveal';

const v = { x: 0, y: 0, scale: 1 };
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY });

describe('boxShown：这块范围在画面里看得见几成', () => {
  test('整个在画面里、边上留够 → 1', () => {
    expect(boxShown(v, box(100, 100, 200, 200), 800, 600, 4)).toBe(1);
    expect(boxShown(v, box(4, 4, 796, 596), 800, 600, 4)).toBe(1);
  });

  test('被画面边切掉一截 → 按面积算（右边出去 30，看得见 100/130）', () => {
    expect(boxShown(v, box(700, 100, 830, 200), 800, 600)).toBeCloseTo(100 / 130, 6);
    expect(boxShown(v, box(700, 100, 830, 200), 800, 600, 4)).toBeCloseTo(96 / 130, 6);
  });

  test('正好一半在画面外 → 0.5；全在画面外 → 0', () => {
    expect(boxShown(v, box(600, 100, 1000, 200), 800, 600)).toBeCloseTo(0.5, 6);
    expect(boxShown(v, box(900, 100, 1000, 200), 800, 600)).toBe(0);
    expect(boxShown(v, box(100, -50, 200, 0), 800, 600)).toBe(0);
  });

  test('整个在画面里、但离边不到 4 像素（算看不见）：留 4 的那一版不到 1，不留的是 1', () => {
    expect(boxShown(v, box(795, 100, 799, 200), 800, 600, 4)).toBeCloseTo(0.25, 6);
    expect(boxShown(v, box(795, 100, 799, 200), 800, 600)).toBe(1);
  });

  test('两个方向都出去：按两个方向各自看得见的比例相乘', () => {
    expect(boxShown(v, box(600, 400, 1000, 800), 800, 600)).toBeCloseTo(0.25, 6);
  });

  test('没有宽度的范围（一根竖着的线）：在画面里就是 1，出去了就是 0，不会因为除不尽变成「永远看不见」', () => {
    expect(boxShown(v, box(400, 100, 400, 200), 800, 600)).toBe(1);
    expect(boxShown(v, box(400, 100, 400, 200), 800, 600, 4)).toBe(1);
    expect(boxShown(v, box(900, 100, 900, 200), 800, 600)).toBe(0);
    expect(boxShown(v, box(100, 100, 200, 100), 800, 600)).toBe(1);
  });

  test('倍数要算进去；画布还没排好版（宽为 0）当作看得见', () => {
    expect(boxShown({ x: 0, y: 0, scale: 2 }, box(0, 0, 100, 100), 800, 600)).toBe(1);
    expect(boxShown({ x: 0, y: 0, scale: 2 }, box(0, 0, 500, 100), 800, 600)).toBeCloseTo(0.8, 6);
    expect(boxShown(v, box(9000, 9000, 9100, 9100), 0, 600)).toBe(1);
    expect(boxShown(v, box(9000, 9000, 9100, 9100), 800, -1)).toBe(1);
  });
});
