/**
 * Q25 波形页：画图几何（app/src/scope/geometry.ts）的单测。
 * 阶梯线坐标、「不定」斜纹带、时间刻度文字、触发点 1/4 对齐——都是纯函数，单独验。
 */
import { describe, expect, test } from 'vitest';
import { channelGeometry, cycleToX, divLabel, timeTicks, triggerWindow, SCOPE_DIVS, TRIGGER_FRACTION } from '../src/scope/geometry';
import { S_HIGH, S_LOW, S_Z } from '../src/scope/ring';

describe('cycleToX 周期号 → 像素', () => {
  test('线性换算，窗口两端对齐', () => {
    expect(cycleToX(0, 0, 1000, 1000)).toBe(0);
    expect(cycleToX(500, 0, 1000, 1000)).toBe(500);
    expect(cycleToX(1000, 0, 1000, 1000)).toBe(1000);
    expect(cycleToX(1050, 50, 1000, 500)).toBe(500);
  });
});

describe('channelGeometry 阶梯线', () => {
  const W = 1000;
  const HIGH_Y = 10;
  const ROW_H = 20;

  test('全程高 / 全程低：一条横线，高度对', () => {
    const hi = channelGeometry({ startCycle: 0, count: 100, startState: S_HIGH, edges: [] }, HIGH_Y, ROW_H, W);
    expect(hi.line).toEqual([[0, HIGH_Y, W, HIGH_Y]]);
    expect(hi.zBands).toEqual([]);
    const lo = channelGeometry({ startCycle: 0, count: 100, startState: S_LOW, edges: [] }, HIGH_Y, ROW_H, W);
    expect(lo.line).toEqual([[0, HIGH_Y + ROW_H, W, HIGH_Y + ROW_H]]);
  });

  test('中间翻转一次：横走到边沿、竖跳、再横走到最右（先横后竖，像示波器）', () => {
    const g = channelGeometry({ startCycle: 0, count: 100, startState: S_LOW, edges: [50, S_HIGH] }, HIGH_Y, ROW_H, W);
    expect(g.line).toEqual([[0, 30, 500, 30, 500, 10, 1000, 10]]);
  });

  test('两个边沿（一个脉冲）：脉冲宽度和位置按样本序号换算', () => {
    const g = channelGeometry({ startCycle: 0, count: 100, startState: S_LOW, edges: [20, S_HIGH, 40, S_LOW] }, HIGH_Y, ROW_H, W);
    expect(g.line).toEqual([[0, 30, 200, 30, 200, 10, 400, 10, 400, 30, 1000, 30]]);
  });

  test('「不定」画成中间三分之一的带，不画阶梯线；折线在带两边断开', () => {
    const zTop = HIGH_Y + ROW_H / 3;
    const zBot = HIGH_Y + (ROW_H * 2) / 3;
    const g = channelGeometry({ startCycle: 0, count: 100, startState: S_LOW, edges: [30, S_Z, 60, S_HIGH] }, HIGH_Y, ROW_H, W);
    expect(g.zBandY).toEqual([zTop, zBot]);
    expect(g.zBands).toEqual([300, 600]); // x：样本 30 → 300px，样本 60 → 600px
    // 左边一段低电平；带子里不画线；带子右边从跳变后的高度重新起一段
    expect(g.line).toEqual([[0, 30, 300, 30], [600, 10, 1000, 10]]);
  });

  test('从头就是「不定」，到最后才回高', () => {
    const g = channelGeometry({ startCycle: 0, count: 100, startState: S_Z, edges: [80, S_HIGH] }, HIGH_Y, ROW_H, W);
    expect(g.zBands).toEqual([0, 800]);
    expect(g.line).toEqual([[800, 10, 1000, 10]]);
  });

  test('零宽度的「不定」段不进 zBands（防御）', () => {
    // 在样本 0 当场变高：带子 0~0 宽 0，丢掉
    const g = channelGeometry({ startCycle: 0, count: 100, startState: S_Z, edges: [0, S_HIGH] }, HIGH_Y, ROW_H, W);
    expect(g.zBands).toEqual([]);
    expect(g.line).toEqual([[0, 10, 1000, 10]]);
  });
});

describe('时间刻度', () => {
  test('10 格，最后一格带 ms', () => {
    const ticks = timeTicks(1, 1000);
    expect(ticks).toHaveLength(SCOPE_DIVS);
    expect(ticks[0]).toEqual({ x: 100, label: '1' });
    expect(ticks[4]).toEqual({ x: 500, label: '5' });
    expect(ticks[9]).toEqual({ x: 1000, label: '10ms' });
  });

  test('小数时基的文字是一位小数', () => {
    expect(divLabel(0.1, false)).toBe('0.1');
    expect(divLabel(0.5 * 10, true)).toBe('5ms');
    expect(divLabel(0.1 * 10, true)).toBe('1ms');
  });
});

describe('triggerWindow 触发点 1/4 对齐', () => {
  test('找最后一个上升沿，窗口起点 = 沿 − span/4', () => {
    // 边沿表（绝对周期）：100 低→高、300 高→低、500 低→高、700 高→低
    const edges = [100, S_HIGH, 300, S_LOW, 500, S_HIGH, 700, S_LOW];
    const hit = triggerWindow(edges, S_HIGH, 400, 0);
    expect(hit?.triggerCycle).toBe(500);
    expect(hit?.startCycle).toBe(500 - 100); // span 400 的 1/4 = 100
  });

  test('下降沿找的是 1→0', () => {
    const edges = [100, S_HIGH, 300, S_LOW, 500, S_HIGH];
    expect(triggerWindow(edges, S_LOW, 400, 0)?.triggerCycle).toBe(300);
  });

  test('沿太靠前时窗口起点贴住 oldest（缓冲没那么多历史）', () => {
    // 第一个边沿带前置状态（20 是低），50 的上升沿能被认出来
    const edges = [20, S_LOW, 50, S_HIGH, 100, S_LOW];
    const hit = triggerWindow(edges, S_HIGH, 400, 80);
    expect(hit?.triggerCycle).toBe(50);
    expect(hit?.startCycle).toBe(80);
  });

  test('searchFrom（「单次」从某刻起等）：只认它之后的沿', () => {
    const edges = [100, S_HIGH, 300, S_LOW, 500, S_HIGH, 700, S_LOW];
    expect(triggerWindow(edges, S_HIGH, 400, 0, 600)).toBeNull(); // 600 之后没有上升沿
    expect(triggerWindow(edges, S_HIGH, 400, 0, 450)?.triggerCycle).toBe(500);
    // searchFrom 之前的沿只用来知道「之前是什么状态」，不算命中
    expect(triggerWindow(edges, S_HIGH, 400, 0, 100)?.triggerCycle).toBe(500);
  });

  test('没有匹配的沿回 null（画最新一屏兜底）', () => {
    expect(triggerWindow([], S_HIGH, 400, 0)).toBeNull();
    expect(triggerWindow([100, S_HIGH, 200, S_LOW], S_HIGH, 400, 0)).toBeNull();
  });

  test('触发位置常量是 1/4', () => {
    expect(TRIGGER_FRACTION).toBe(0.25);
  });
});
