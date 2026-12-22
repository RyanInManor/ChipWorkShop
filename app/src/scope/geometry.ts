/**
 * 示波器的画图几何（Q25）：纯函数，输入数据和尺寸，输出坐标，单独可测。
 * 这里不知道 Canvas、皮肤、React 的存在；怎么上色、怎么描线是 ScopePanel 的事。
 */
import { S_HIGH, S_LOW, S_Z } from './ring';

/** 屏幕横向分几格（时间刻度的格数，也是触发点 1/4 位置的参照） */
export const SCOPE_DIVS = 10;
/** 触发点放在画面横向的什么位置（1/4） */
export const TRIGGER_FRACTION = 0.25;

/** 一路的采样数据：相对窗口起点的边沿表（拍平成 [序号, 新状态, 序号, 新状态, …]）+ 窗口起点的状态 */
export interface ChannelSamples {
  /** 窗口起点（绝对机器周期） */
  startCycle: number;
  /** 窗口里的样本数 */
  count: number;
  /** 窗口起点的电平状态（S_LOW / S_HIGH / S_Z） */
  startState: number;
  /** 边沿表：[相对起点的样本序号, 变到的状态, …]，序号严格递增 */
  edges: Array<number>;
}

/** 一路画出来要的东西：几段互不相连的阶梯折线 + 「不定」段的横条 */
export interface ChannelDrawing {
  /** 阶梯折线：被「不定」带隔开的地方分成几段，每段是拍平的坐标 [x1,y1,x2,y2, …]，段内首尾相接 */
  line: Array<Array<number>>;
  /** 「不定」的斜纹带，每段 [x1, x2]（竖跨整个中带） */
  zBands: Array<number>;
  /** 中带的上下 y（画斜纹带时用） */
  zBandY: Array<number>;
}

/** 绝对周期号 → 画布 x 像素（超出窗口会算出界外的 x，调用方自己裁） */
export function cycleToX(cycle: number, startCycle: number, count: number, width: number): number {
  return ((cycle - startCycle) / count) * width;
}

/**
 * 一路的边沿表 → 阶梯折线 + 不定带。
 * 电平在边沿处竖直跳变（先横走到边沿、再竖跳，和真示波器一样）；
 * 「不定」不画阶梯线，画成行高中间三分之一的横条（ScopePanel 往里面填斜纹）。
 */
export function channelGeometry(
  s: ChannelSamples,
  /** 这一行的高电平 y（低电平 y = highY + rowH） */
  highY: number,
  /** 行高（高电平线到低电平线的距离） */
  rowH: number,
  width: number,
): ChannelDrawing {
  const yHigh = highY;
  const yLow = highY + rowH;
  const zTop = highY + rowH / 3;
  const zBot = highY + (rowH * 2) / 3;
  const polylines: Array<Array<number>> = [];
  let line: Array<number> = [];
  const zBands: number[] = [];
  const xOf = (rel: number): number => cycleToX(rel, 0, s.count, width);
  const yOf = (st: number): number => (st === S_HIGH ? yHigh : yLow);

  let state = s.startState;
  if (state === S_Z) zBands.push(0);
  else line.push(0, yOf(state));

  const nEdges = s.edges.length >> 1;
  for (let e = 0; e < nEdges; e++) {
    const nx = xOf(s.edges[e * 2]);
    const next = s.edges[e * 2 + 1];
    if (state === S_Z) {
      // 斜纹带画到边沿为止；出带时起新的折线段（等它收住再进 polylines，别重复收）
      if (next !== S_Z) {
        zBands.push(nx);
        line = [nx, yOf(next)];
      }
    } else {
      line.push(nx, yOf(state)); // 横走到边沿
      if (next !== S_Z) {
        if (next !== state) line.push(nx, yOf(next)); // 竖跳
      } else {
        zBands.push(nx); // 进「不定」：这一段折线到这里收住，斜纹带从 nx 开始
        polylines.push(line);
        line = [];
      }
    }
    state = next;
  }
  // 收尾：画到窗口最右
  if (state === S_Z) {
    zBands.push(width);
    if (line.length > 0) polylines.push(line);
  } else {
    if (line.length === 0) line = [width, yOf(state)];
    else line.push(width, yOf(state));
    polylines.push(line);
  }

  // 奇数个坐标说明没闭合的带，补到最右（防御，正常收尾已经闭了）
  if (zBands.length % 2 === 1) zBands.push(width);
  const bands: Array<number> = [];
  for (let i = 0; i + 1 < zBands.length; i += 2) {
    if (zBands[i + 1] - zBands[i] > 0.5) bands.push(zBands[i], zBands[i + 1]);
  }
  return { line: polylines, zBands: bands, zBandY: [zTop, zBot] };
}

/** 时间刻度：每格一根刻度线，返回每格的 x 和刻度文字（最后一格带单位） */
export function timeTicks(msPerDiv: number, width: number): Array<{ x: number; label: string }> {
  const out: Array<{ x: number; label: string }> = [];
  for (let i = 1; i <= SCOPE_DIVS; i++) {
    const x = (width / SCOPE_DIVS) * i;
    out.push({ x, label: divLabel(msPerDiv * i, i === SCOPE_DIVS) });
  }
  return out;
}

/** 格数对应的毫秒数 → 刻度文字：0.1、0.5、1、5、20……最后一根带「ms」 */
export function divLabel(ms: number, withUnit: boolean): string {
  const v = Math.round(ms * 10) / 10;
  const num = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return withUnit ? `${num}ms` : num;
}

/**
 * 按触发边沿算画面的窗口（绝对周期号）。
 * 找 edges 里最后一个匹配极性的边沿，把窗口起点放到它前面 span/4 的地方（触发点落在画面 1/4 处）；
 * 窗口起点不许早于 oldest（缓冲里最老的样本），够不到时贴着 oldest。
 * 没有匹配的边沿回 null（调用方退回「最新一屏」的画法）。
 */
export function triggerWindow(
  /** 边沿表（绝对周期号）：[周期, 新状态, …]，周期升序 */
  edges: Array<number>,
  /** 要找的极性：S_HIGH = 上升沿（0→1），S_LOW = 下降沿（1→0） */
  polarity: number,
  /** 窗口总长（周期数） */
  spanCycles: number,
  /** 缓冲里最老的周期号（窗口起点下限） */
  oldest: number,
  /** 触发搜索的起点：只认这个周期之后的边沿（「单次」用）；不填 = 不限 */
  searchFrom = Number.NEGATIVE_INFINITY,
): { startCycle: number; triggerCycle: number } | null {
  let hit = -1;
  let prevState: number | null = null;
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const c = edges[i];
    const st = edges[i + 1];
    if (c < searchFrom) {
      prevState = st;
      continue;
    }
    if (prevState !== null && st !== prevState) {
      const isRise = prevState === S_LOW && st === S_HIGH;
      const isFall = prevState === S_HIGH && st === S_LOW;
      if ((polarity === S_HIGH && isRise) || (polarity === S_LOW && isFall)) hit = c;
    }
    prevState = st;
  }
  if (hit < 0) return null;
  let start = hit - spanCycles * TRIGGER_FRACTION;
  if (start < oldest) start = oldest;
  return { startCycle: start, triggerCycle: hit };
}
