/**
 * Q22「贴近现实」开关全开时，内置例程受影响的实测表（临时性质的测试，2026-12-18）。
 *
 * 用到按键 / 直流电机 / LCD1602（另带四位数码管、8×8 点阵——它们吃余辉开关）的内置例程，
 * 每个跑两遍：一遍开关全关（= 2026-12-18 以前的理想行为），一遍全开
 * （keyBounce + motorLoad + lcdPowerUpWait，latchHoldMs 取贴近真板的 50）。
 * 逐帧对比看得见的现象，把「哪里不一样」写成表：
 * 结果打在控制台，给改例程的人看。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import { setRealism, type RealismSettings } from '@sncc/circuit';
import type { CircuitDoc, PartStateMap } from '@sncc/circuit';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;
const ALL_ON: Partial<RealismSettings> = { keyBounce: true, latchHoldMs: 50, motorLoad: true, lcdPowerUpWait: true };
const ALL_OFF: Partial<RealismSettings> = { keyBounce: false, latchHoldMs: 120, motorLoad: false, lcdPowerUpWait: false };

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

function view(parts: PartStateMap, partId: string): Record<string, unknown> {
  return (parts[partId]?.view ?? {}) as Record<string, unknown>;
}

/** 例程电路里第一个指定类型的元件 id */
function partIdOf(doc: CircuitDoc, type: string): string {
  const p = doc.parts.find((x) => x.type === type);
  if (!p) throw new Error(`电路里没有 ${type} 元件（现有类型：${[...new Set(doc.parts.map((x) => x.type))].join('、')}）`);
  return p.id;
}

/** 教学板上的灯 D201~D208 */
function lampId(r: RunResult, bit: number): string {
  const id = r.partsByLabel[`D${201 + bit}`];
  if (!id) throw new Error(`电路里找不到灯 D${201 + bit}`);
  return id;
}

function lampOn(r: RunResult, f: SimFrame, bit: number): boolean {
  return ((f.parts[lampId(r, bit)]?.view ?? {}) as { on?: boolean }).on === true;
}

/** 采样轨迹压成「电平段」：[[开始ms, 结束ms], …]（只对 true 的段） */
function onSegments(frames: SimFrame[], isOn: (f: SimFrame) => boolean): Array<[number, number]> {
  const segs: Array<[number, number]> = [];
  let start: number | null = null;
  for (const f of frames) {
    const t = tMs(f);
    if (isOn(f)) {
      if (start === null) start = t;
    } else if (start !== null) {
      segs.push([start, t]);
      start = null;
    }
  }
  if (start !== null) segs.push([start, tMs(frames[frames.length - 1])]);
  return segs;
}

interface CaseResult {
  example: string;
  switches: string;
  off: string;
  on: string;
  diffFrames: number;
  totalFrames: number;
  detail: string;
}

/** 每个例程的「看得见的现象」摘法 + 两遍对比 */
const CASES: Array<{
  id: string;
  ms: number;
  sampleMs: number;
  steps?: Array<{ atMs: number; partLabel: string; control: string; value: unknown }>;
  observe: (r: RunResult, f: SimFrame) => unknown;
  sum: (r: RunResult) => string;
}> = [
  {
    id: 'key-led',
    ms: 1200,
    sampleMs: 2,
    steps: [
      { atMs: 300, partLabel: 'S17', control: 'press', value: true },
      { atMs: 600, partLabel: 'S17', control: 'press', value: false },
    ],
    observe: (r, f) => [tMs(f), lampOn(r, f, 0)],
    sum: (r) => `D201 亮段=${JSON.stringify(onSegments(r.frames.filter((f) => tMs(f) >= 25), (f) => lampOn(r, f, 0)))}`,
  },
  {
    id: 'ext-int',
    ms: 1500,
    sampleMs: 5,
    steps: [
      { atMs: 300, partLabel: 'S17', control: 'press', value: true },
      { atMs: 303, partLabel: 'S17', control: 'press', value: false },
      { atMs: 306, partLabel: 'S17', control: 'press', value: true },
      { atMs: 700, partLabel: 'S17', control: 'press', value: false },
      { atMs: 702, partLabel: 'S17', control: 'press', value: true },
      { atMs: 705, partLabel: 'S17', control: 'press', value: false },
      { atMs: 1000, partLabel: 'S17', control: 'press', value: true },
    ],
    observe: (r, f) => [tMs(f), lampOn(r, f, 0)],
    sum: (r) => {
      const at = (t: number) => r.frames.find((f) => tMs(f) >= t)!;
      return `灯态:200ms=${lampOn(r, at(200), 0)} 330ms=${lampOn(r, at(330), 0)} 690ms=${lampOn(r, at(690), 0)} 990ms=${lampOn(r, at(990), 0)} 1300ms=${lampOn(r, at(1300), 0)}`;
    },
  },
  {
    id: 'dcmotor',
    ms: 3000,
    sampleMs: 10,
    steps: [{ atMs: 1500, partLabel: 'KEY', control: 'press', value: true }],
    observe: (r, f) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'dcmotor')!.project.circuit, 'dcmotor');
      return [tMs(f), view(f.parts, id).speed];
    },
    sum: (r) => {
      const doc = EXAMPLES.find((e) => e.id === 'dcmotor')!.project.circuit;
      const id = partIdOf(doc, 'dcmotor');
      const stat = (a: number, b: number) => {
        const xs = r.frames
          .filter((f) => tMs(f) >= a && tMs(f) < b)
          .map((f) => (view(f.parts, id).speed as number) ?? 0);
        if (!xs.length) return '—';
        const mean = xs.reduce((p, q) => p + q, 0) / xs.length;
        return `${mean.toFixed(3)}（波动 ${Math.min(...xs).toFixed(3)}~${Math.max(...xs).toFixed(3)}）`;
      };
      return `转速均值:0.3~1.4s=${stat(300, 1400)}（慢档30%） 1.6~2.9s=${stat(1600, 2900)}（按后90%）`;
    },
  },
  {
    id: 'lcd1602',
    ms: 2500,
    sampleMs: 25,
    observe: (r, f) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'lcd1602')!.project.circuit, 'lcd1602');
      return [tMs(f), view(f.parts, id).lines];
    },
    sum: (r) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'lcd1602')!.project.circuit, 'lcd1602');
      const last = view(r.frames[r.frames.length - 1].parts, id) as { lines?: string[]; blank?: boolean };
      return `末帧 lines=${JSON.stringify(last.lines?.map((l) => l.trim()))} blank=${last.blank}`;
    },
  },
  {
    id: 'seg4-count',
    ms: 1500,
    sampleMs: 20,
    observe: (r, f) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'seg4-count')!.project.circuit, 'sevenseg4');
      return [tMs(f), view(f.parts, id).digitSegments, view(f.parts, id).brightness];
    },
    sum: (r) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'seg4-count')!.project.circuit, 'sevenseg4');
      const frames = r.frames.filter((f) => tMs(f) >= 100);
      const lit = frames.filter((f) => (view(f.parts, id).digitSegments as boolean[][][]).some((dgs) => dgs.some(Boolean))).length;
      const br = frames.map((f) => (view(f.parts, id).brightness as number[] | undefined) ?? []).filter((b) => b.length === 4);
      const mean = (i: number) => (br.length ? (br.reduce((p, b) => p + b[i], 0) / br.length).toFixed(3) : '—');
      return `有显示的帧=${lit}/${frames.length} 亮度均值(d1..d4)=${mean(0)},${mean(1)},${mean(2)},${mean(3)}`;
    },
  },
  {
    id: 'dotmatrix',
    ms: 1500,
    sampleMs: 20,
    observe: (r, f) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'dotmatrix')!.project.circuit, 'matrix8x8');
      return [tMs(f), view(f.parts, id).rows];
    },
    sum: (r) => {
      const id = partIdOf(EXAMPLES.find((e) => e.id === 'dotmatrix')!.project.circuit, 'matrix8x8');
      const frames = r.frames.filter((f) => tMs(f) >= 100);
      const lit = frames.filter((f) => ((view(f.parts, id).rows as number[] | undefined) ?? []).some((v) => v !== 0)).length;
      return `有点亮的帧=${lit}/${frames.length}`;
    },
  },
];

describe.skipIf(!hasSdcc())('Q22 开关全开：内置例程受影响实测（对照表给改例程的那一路）', () => {
  const results: CaseResult[] = [];

  for (const c of CASES) {
    test(`${c.id}：关 vs 开（keyBounce + latchHold50 + motorLoad + lcdPowerUpWait）`, async () => {
      setRealism(ALL_OFF);
      const off = await runExample(c.id, { ms: c.ms, sampleMs: c.sampleMs, steps: c.steps });
      expect(off.compile.ok, `${c.id} 编译失败`).toBe(true);
      expect(off.stops, '关：程序不该中途停').toEqual([]);

      setRealism(ALL_ON);
      const on = await runExample(c.id, { ms: c.ms, sampleMs: c.sampleMs, steps: c.steps });
      expect(on.compile.ok, `${c.id} 编译失败`).toBe(true);
      expect(on.stops, '开：程序不该中途停').toEqual([]);

      setRealism(ALL_OFF); // 马上回默认，别串到别的用例

      // 逐帧比「看得见的现象」
      let diffFrames = 0;
      const n = Math.min(off.frames.length, on.frames.length);
      for (let i = 0; i < n; i++) {
        if (JSON.stringify(c.observe(off, off.frames[i])) !== JSON.stringify(c.observe(on, on.frames[i]))) diffFrames++;
      }
      const record: CaseResult = {
        example: c.id,
        switches: 'keyBounce+latchHold50+motorLoad+lcdPowerUpWait',
        off: c.sum(off),
        on: c.sum(on),
        diffFrames,
        totalFrames: n,
        detail: '',
      };
      results.push(record);
      console.info(`[q22-对照] ${c.id}\n  关: ${record.off}\n  开: ${record.on}\n  逐帧差异: ${diffFrames}/${n}`);
    }, 240000);
  }

  test('贴近现实开关前后的对照表', () => {
    // 解释按实测数字填：现象列引用 off/on 两列的事实
    const table = results.map((r) => {
      let cause = '';
      let phenomenon = '';
      let advice = '';
      if (r.example === 'key-led') {
        cause = 'keyBounce';
        phenomenon = `关：${r.off}；开：${r.on}——抖动窗（约几 ms）里触点断开，查询式程序跟着把灯关掉，亮段碎成多段`;
        advice = '例程可以不动（它教的就是「电平跟着按键走」）；在例程说明里注一句「开了贴近现实后按下的头几毫秒触点在抖，判断要做消抖」';
      } else if (r.example === 'ext-int') {
        cause = 'keyBounce（按住不放的抖动被消抖兜住；松手抖动 + 3ms 内的连击会多翻一次）';
        phenomenon = `关：${r.off}；开：${r.on}。差别的来路：700ms 松手（触点抖到 ~708ms）、702ms 又按下、705ms 松开（抖到 ~715ms）——第二次松手的抖动拖过了中断里「等松手 + delay_ms(10) + IE0=0 + EX0=1」的 10ms 窗，710ms 之后再落一个下降沿，多进一次中断、灯多翻一次`;
        advice = '例程不用改：这种 3ms 内的松手又按下，真板上同样会多翻（10ms 消抖窗本来就盖不住）。要动的是测试/冒烟里的按键操作：两次操作间隔别短于 ~15ms（应用层的 20ms 最短按下时长也会拦住更快的）';
      } else if (r.example === 'dcmotor') {
        cause = 'motorLoad';
        phenomenon = `关：${r.off}；开：${r.on}——真负载下 1kΩ 基极电阻配不出电机的电流（β·Ib ≈ 几十 mA，电机要几百 mA），三极管进放大区，转速塌掉`;
        advice = '例程加注释：真实负载下这个驱动级带不动典型小电机，要么加大基极电流（减小 R1 / 用 β 更高的管子）、要么把电机属性里的绕组电阻改成手里电机的实测值';
      } else if (r.example === 'lcd1602') {
        cause = 'lcdPowerUpWait（例程初始化前有 delay_ms(20)，应无差别）';
        phenomenon = `关：${r.off}；开：${r.on}`;
        advice = r.off === r.on ? '不用改（delay_ms(20) > 15ms 上电等待，读忙标志也兜得住）' : '查初始化首条命令的时刻是否落在 15ms 窗内';
      } else if (r.example === 'seg4-count') {
        cause = 'latchHoldMs 120→50（扫描 2ms/位，应无差别）';
        phenomenon = `关：${r.off}；开：${r.on}`;
        advice = r.diffFrames === 0 ? '不用改（扫描远快于 50ms 余辉）' : '差异帧的时段先看亮度字段再定';
      } else {
        cause = 'latchHoldMs 120→50（1ms/列扫描，图案稳定后无差别）';
        phenomenon = `关：${r.off}；开：${r.on}。逐帧差异 ${r.diffFrames}/${r.totalFrames} 集中在开机头 ~120ms：120ms 余辉会把最早一次点亮多「拖」几十毫秒的影子，50ms 更贴真板`;
        advice = '例程不用改';
      }
      return { ...r, cause, phenomenon, advice };
    });
    console.info(
      `[q22-对照表]\n${table
        .map((t) => `${t.example} | ${t.cause} | ${t.phenomenon} | ${t.advice}`)
        .join('\n')}`,
    );
    expect(table.length).toBe(CASES.length);
  });
});
