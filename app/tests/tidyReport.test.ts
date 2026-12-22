/**
 * 电路体检（tidyReport）的单元测试：各种「乱」认不认得出、分数是不是全整齐 100 / 全乱接近 0。
 * 全部用真实的元件库（PART_DEFS）和 CircuitBuilder 搭电路，不引 React、不碰 store。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { CircuitBuilder } from '../src/examples/build';
import { mcu } from '../src/examples/shared';
import { penaltyOf, scoreOf, tidyReport } from '../src/tidy/tidyReport';
import type { CircuitDoc } from '@sncc/circuit';

/** 一盏灯 + 一个电阻 + 电源地（照例程 ledToVcc 的标准摆法），再从 MCU 接一根线：整整齐齐的小电路 */
function tidySmall(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140);
  const led = b.ledToVcc(170, 200);
  b.wire(led, 'k', u, 'P10');
  return b.doc();
}

describe('tidyReport：整齐的电路', () => {
  test('标准摆法的小电路：没有问题、100 分', () => {
    const r = tidyReport(tidySmall());
    expect(r.counts).toEqual({ offGrid: 0, overlapPairs: 0, misaligned: 0, through: 0, overlapNet: 0, crossPairs: 0, below60: 0, unclickableParts: 0 });
    expect(r.score).toBe(100);
  });

  test('内置的流水灯例程：没有问题、100 分（它是「本来就整齐」的标杆）', () => {
    const r = tidyReport(EXAMPLES.find((e) => e.id === 'flow-led')!.project.circuit);
    expect(r.counts.offGrid).toBe(0);
    expect(r.counts.overlapPairs).toBe(0);
    expect(r.counts.misaligned).toBe(0);
    expect(r.counts.through).toBe(0);
    expect(r.counts.overlapNet).toBe(0);
    expect(r.counts.below60).toBe(0);
    expect(r.counts.unclickableParts).toBe(0);
    expect(r.score).toBe(100);
  });
});

describe('tidyReport：认得出各种乱', () => {
  test('离格：元件坐标不是拖动网格（2）的倍数', () => {
    const doc = tidySmall();
    doc.parts[0].x = 303; // MCU 拖到了奇数坐标上（正常拖动到不了，从别处粘来的会有）
    const r = tidyReport(doc);
    expect(r.offGrid).toContain(doc.parts[0].id);
    expect(r.counts.offGrid).toBe(1);
    expect(r.score).toBe(99); // 一类最多扣 10，一个只扣 1
  });

  test('叠件：一盏灯压在另一盏灯上（前面的中心被后面的外框盖住）', () => {
    const b = new CircuitBuilder();
    const u = mcu(b, 300, 140);
    const led1 = b.ledToVcc(170, 200);
    const led2 = b.ledToVcc(700, 400);
    b.wire(led1, 'k', u, 'P10');
    b.wire(led2, 'k', u, 'P11');
    const doc = b.doc();
    // 把第二盏灯拖到第一盏灯身上（中心盖住）
    const p1 = doc.parts.find((p) => p.id === led1.id)!;
    const p2 = doc.parts.find((p) => p.id === led2.id)!;
    p2.x = p1.x + 4;
    p2.y = p1.y + 6;
    const r = tidyReport(doc);
    expect(r.counts.overlapPairs).toBe(1);
    expect(r.overlapPairs).toEqual([[led1.id, led2.id]]);
    // 中心被盖住的那盏灯也点不中自己
    expect(r.unclickableParts).toContain(led1.id);
  });

  test('没对齐：同一排的灯差几个像素', () => {
    const b = new CircuitBuilder();
    // 一排三盏灯（左右排开），中间那盏往下差了 6 个像素
    b.place('led', 'k', 700, 400);
    const mid = b.place('led', 'k', 820, 406);
    b.place('led', 'k', 940, 400);
    const r = tidyReport(b.doc());
    expect(r.counts.misaligned).toBe(1);
    expect(r.misaligned).toEqual([mid.id]);
    // 分数：只扣这一类
    expect(r.score).toBe(99);
  });

  test('穿件：线从别的元件外框里穿过去', () => {
    const b = new CircuitBuilder();
    const va = b.vccAt(300, 260);
    const victim = b.vccAt(450, 220); // 待在中路上、被穿过去的
    const vb = b.vccAt(600, 260);
    // 手排一根线：从 va 出发斜着穿过 victim 的外框再到 vb
    b.wireVia(va, 'vcc', vb, 'vcc', [[450, 200], [455, 240]]);
    void victim;
    const r = tidyReport(b.doc());
    expect(r.counts.through).toBe(1);
    expect(r.through[0].part).toBe(victim.id);
    expect(r.score).toBeLessThan(100);
  });

  test('点不到：贴着元件外框边走的线，长度全被外框盖住', () => {
    const b = new CircuitBuilder();
    const u = mcu(b, 300, 140);
    // P10 → P11：两个脚都在 MCU 左边缘上，自动走线贴着外框边走，全程被外框盖住
    b.wire(u, 'P10', u, 'P11');
    const r = tidyReport(b.doc());
    expect(r.counts.below60).toBe(1);
    expect(r.worstWires[0].ratio).toBeLessThan(0.1);
  });

  test('全乱的电路分数接近 0（一坨元件堆在一起、连着的线全被埋住）', () => {
    const b = new CircuitBuilder();
    const u = mcu(b, 300, 140);
    const leds: ReturnType<typeof b.add>[] = [];
    for (let i = 0; i < 8; i++) {
      const led = b.add('led', 320 + (i % 2) * 30, 150 + i * 10);
      leds.push(led);
      b.wire(led, 'k', u, `P1${i}`);
    }
    const r = tidyReport(b.doc());
    expect(r.counts.overlapPairs).toBeGreaterThanOrEqual(8);
    expect(r.counts.unclickableParts).toBeGreaterThanOrEqual(6);
    expect(r.score).toBeLessThanOrEqual(10);
  });

  test('异网交叉认得出：两根不同网络的线十字相交记一对', () => {
    const b = new CircuitBuilder();
    const u = mcu(b, 300, 140);
    // wire1：P10(300,160) → 右去 (400,160) → 回 P11(300,180)，横段在 y=160；
    // wire2：P20(440,160) → 左去 (380,160) → 下 (380,180) → 回 P21(440,180)，竖段 x=380 和 wire1 的斜回段十字相交。
    // 两根线各自成网（P10/P11 一对、P20/P21 一对，互不相同；vcc/gnd 才按名字全局同网）。
    b.wireVia(u, 'P10', u, 'P11', [[400, 160]]);
    b.wireVia(u, 'P20', u, 'P21', [[380, 160], [380, 180]]);
    const r = tidyReport(b.doc());
    expect(r.counts.crossPairs).toBeGreaterThanOrEqual(1);
    expect(r.crossPairs.length).toBe(r.counts.crossPairs);
    // 交叉扣分：0.25/对 —— 有交叉的分数必须比满分的低
    expect(r.score).toBeLessThan(100);
  });

  test('交叉的扣分封顶 15：一张满纸 X 的图也只扣 15 分（scoreOf 口径）', () => {
    const counts = { offGrid: 0, overlapPairs: 0, misaligned: 0, through: 0, overlapNet: 0, crossPairs: 100, below60: 0, unclickableParts: 0 };
    expect(scoreOf(counts)).toBe(85); // 100 对 × 0.25 = 25，封顶扣 15
  });

  test('penaltyOf 是不封底的扣分：很乱的电路分数封 0 时，penalty 还能比出「谁更乱」', () => {
    const b = new CircuitBuilder();
    const u = mcu(b, 300, 140);
    for (let i = 0; i < 10; i++) {
      const led = b.add('led', 320 + (i % 2) * 30, 150 + i * 12);
      b.wire(led, 'k', u, `P1${i}`);
    }
    const r = tidyReport(b.doc());
    expect(r.score).toBe(0); // 分数封底
    expect(penaltyOf(r.counts)).toBeGreaterThan(100); // 扣分原样露出（比分数细）
  });
});

describe('tidyReport：分数的口径', () => {
  test('15 个内置例程的分数都在 0~100 里', () => {
    for (const ex of EXAMPLES) {
      const r = tidyReport(ex.project.circuit);
      expect(r.score, ex.name).toBeGreaterThanOrEqual(0);
      expect(r.score, ex.name).toBeLessThanOrEqual(100);
      expect(r.parts, ex.name).toBe(ex.project.circuit.parts.length);
      expect(r.wires, ex.name).toBe(ex.project.circuit.wires.length);
    }
  });
});
