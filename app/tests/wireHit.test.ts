/**
 * 「线头落到导线上」的纯几何守卫（WI2 2026-12-17）：
 *   - nearestPointOnWire：横段 / 竖段 / 斜段 / 拐点 / 零长段的最近点都要对；
 *   - wireAt：多根候选里挑最近的一根、超出 maxDist 回 null、吸到的点确实在线身上。
 */
import { describe, expect, test } from 'vitest';
import { nearestPointOnWire, wireAt } from '../src/wiring/wireHit';

describe('nearestPointOnWire（折线上离查询点最近的点）', () => {
  test('横段：垂足就在段上，距离是竖直差', () => {
    const p = nearestPointOnWire(
      [
        [0, 0],
        [100, 0],
      ],
      40,
      7,
    );
    expect(p).not.toBeNull();
    expect(p!.x).toBe(40);
    expect(p!.y).toBe(0);
    expect(p!.dist).toBe(7);
    expect(p!.seg).toBe(1);
  });

  test('垂足掉在段外时钳到端点', () => {
    const p = nearestPointOnWire(
      [
        [0, 0],
        [100, 0],
      ],
      130,
      4,
    );
    expect(p!.x).toBe(100);
    expect(p!.y).toBe(0);
    expect(p!.dist).toBeCloseTo(Math.hypot(30, 4), 10);
    const q = nearestPointOnWire(
      [
        [0, 0],
        [100, 0],
      ],
      -8,
      0,
    );
    expect(q!.x).toBe(0);
    expect(q!.dist).toBe(8);
  });

  test('竖段 / 斜段也算（拖线头从斜着方向靠近）', () => {
    const v = nearestPointOnWire(
      [
        [10, 0],
        [10, 50],
      ],
      16,
      20,
    );
    expect(v!.x).toBe(10);
    expect(v!.y).toBe(20);
    expect(v!.dist).toBe(6);
    const d = nearestPointOnWire(
      [
        [0, 0],
        [40, 40],
      ],
      30,
      10,
    );
    // 到直线 x=y 的垂足是 (20, 20)
    expect(d!.x).toBe(20);
    expect(d!.y).toBe(20);
    expect(d!.dist).toBeCloseTo(Math.SQRT2 * 10, 10);
  });

  test('多段折线：取最近的一段；正好在拐点上吸到拐点', () => {
    const pts: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 100],
    ];
    const near = nearestPointOnWire(pts, 90, 9);
    expect(near!.seg).toBe(1);
    expect(near!.dist).toBe(9);
    const corner = nearestPointOnWire(pts, 108, 105);
    expect(corner!.x).toBe(100);
    expect(corner!.y).toBe(100);
    expect(corner!.dist).toBeCloseTo(Math.hypot(8, 5), 10);
  });

  test('零长段不算数（都缩到一个点时回那个点）；折线太短回 null', () => {
    expect(nearestPointOnWire([[5, 5]], 0, 0)).toBeNull();
    expect(nearestPointOnWire([], 0, 0)).toBeNull();
    const p = nearestPointOnWire(
      [
        [5, 5],
        [5, 5],
      ],
      8,
      5,
    );
    expect(p!.x).toBe(5);
    expect(p!.y).toBe(5);
    expect(p!.dist).toBe(3);
  });
});

describe('wireAt（一堆候选线里挑最近的）', () => {
  const wires = [
    { id: 'w1', pts: [[0, 0], [100, 0]] as Array<[number, number]> },
    { id: 'w2', pts: [[0, 30], [100, 30]] as Array<[number, number]> },
    {
      id: 'w3',
      pts: [
        [50, 30],
        [50, 100],
      ] as Array<[number, number]>,
    },
  ];

  test('挑最近的：两根都在范围内时近的赢', () => {
    const hit = wireAt(wires, 40, 8, 12);
    expect(hit!.id).toBe('w1');
    expect(hit!.y).toBe(0);
    const hit2 = wireAt(wires, 40, 24, 12);
    expect(hit2!.id).toBe('w2');
    expect(hit2!.y).toBe(30);
  });

  test('都够不着（超过 maxDist）回 null', () => {
    expect(wireAt(wires, 40, 8, 5)).toBeNull();
    expect(wireAt(wires, 200, 200, 12)).toBeNull();
    expect(wireAt([], 0, 0, 12)).toBeNull();
  });

  test('T 形口附近：竖线段也在候选里（连接到线身的点）', () => {
    const hit = wireAt(wires, 50, 44, 12);
    expect(hit!.id).toBe('w3');
    expect(hit!.x).toBe(50);
    expect(hit!.y).toBe(44);
  });

  test('吸到的点确实落在线身上（拿它回查距离应为 0）', () => {
    const hit = wireAt(wires, 47, 9, 12)!;
    const back = nearestPointOnWire(wires.find((w) => w.id === hit.id)!.pts, hit.x, hit.y)!;
    expect(back.dist).toBeLessThan(1e-9);
  });
});
