/**
 * Q34（按键与蜂鸣器综合例程）的端到端测试：真编译（SDCC）+ 真仿真，断言看得见的现象。
 *  - key-state-toggle：S17、S18 各自翻转自己的灯，按两下回到原状态
 *  - key-two-flow：S17 启停、S18 换档，档位换了流水速度跟着变
 *  - keypad-calc：3 + 5 = 显示 8（另有负数、除 0、清零）
 *  - buzzer-song：蜂鸣器脚上量得到不同频率的方波，唱完歇一秒
 *  - synth-piano：按住某个键蜂鸣器频率对、松开停（S20 走 P0.5 那条路也量）
 * 接线作证（computeNets）在最后一个 describe（静态，不需要 SDCC）。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import { computeNets, pinKey } from '../src/circuitUtil';
import type { CircuitDoc } from '@sncc/circuit';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

const tMs = (f: SimFrame): number => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** 教学板上的灯按 label 找：D201~D208，尾数 = P1 位号 + 1 */
function lampOn(r: RunResult, f: SimFrame, bit: number): boolean {
  const id = r.partsByLabel[`D${201 + bit}`];
  if (!id) throw new Error(`电路里找不到灯 D${201 + bit}`);
  return ((f.parts[id]?.view ?? {}) as { on?: boolean }).on === true;
}

/** 无源蜂鸣器的运行态（BZ401）：{ on, frequency } */
function buzzerView(r: RunResult, f: SimFrame): { on?: boolean; frequency?: number } {
  const id = r.partsByLabel.BZ401;
  if (!id) throw new Error('电路里找不到蜂鸣器 BZ401');
  return (f.parts[id]?.view ?? {}) as { on?: boolean; frequency?: number };
}

/** 数码管的余辉视图（DS1）：digitSegments[i] = 位 i 最近一次点亮的段码 */
interface Seg4View {
  digits: boolean[];
  digitSegments: boolean[][];
}
const segView = (r: RunResult, f: SimFrame): Seg4View => f.parts[r.partsByLabel.DS1].view as Seg4View;

const frameAt = (r: RunResult, ms: number): SimFrame => {
  const f = r.frames.find((x) => tMs(x) >= ms);
  if (!f) throw new Error(`没有 ${ms}ms 的帧（最后 ${tMs(r.frames[r.frames.length - 1]).toFixed(0)}ms）`);
  return f;
};

/** 共阴段码 → 字符（够这几个例程用；blank = 全灭） */
const SEG_SHAPES: Array<[string, number]> = [
  ['0', 0x3f], ['1', 0x06], ['2', 0x5b], ['3', 0x4f], ['4', 0x66],
  ['5', 0x6d], ['6', 0x7d], ['7', 0x07], ['8', 0x7f], ['9', 0x6f],
  ['-', 0x40],
];
const shapeOf = (ch: string): boolean[] => {
  if (ch === ' ') return new Array<boolean>(8).fill(false);
  const hit = SEG_SHAPES.find(([c]) => c === ch);
  if (!hit) throw new Error(`段码表里没有 ${ch}`);
  return Array.from({ length: 8 }, (_, i) => ((hit[1] >> i) & 1) === 1);
};
const expectDigit = (segs: boolean[] | undefined, ch: string, what: string): void => {
  expect(segs, what).toEqual(shapeOf(ch));
};

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** 矩阵键盘按一键（按下 / 松开两个动作） */
const keyTap = (k: string, atMs: number, hold = 150): Array<{ atMs: number; partLabel: string; control: string; value: boolean }> => [
  { atMs, partLabel: 'KP1', control: `key:${k}`, value: true },
  { atMs: atMs + hold, partLabel: 'KP1', control: `key:${k}`, value: false },
];

const skipNoSdcc = !hasSdcc();

// ───────────────────────── 例程 1：按键单击改变状态 ─────────────────────────

describe.skipIf(skipNoSdcc)('key-state-toggle 按键单击改变状态', () => {
  test('S17、S18 各自翻转自己的灯：按两下回到原状态，另一盏不受打扰；其余 6 盏全程不亮', async () => {
    const r = await runExample('key-state-toggle', {
      ms: 1600,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 500, partLabel: 'S17', control: 'press', value: false },
        { atMs: 700, partLabel: 'S18', control: 'press', value: true },
        { atMs: 900, partLabel: 'S18', control: 'press', value: false },
        { atMs: 1100, partLabel: 'S17', control: 'press', value: true },
        { atMs: 1300, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);

    const at = (ms: number): SimFrame => frameAt(r, ms);
    expect(lampOn(r, at(250), 0), '上电两盏都灭').toBe(false);
    expect(lampOn(r, at(250), 1), '上电两盏都灭').toBe(false);
    expect(lampOn(r, at(600), 0), 'S17 按一下：D201 亮').toBe(true);
    expect(lampOn(r, at(600), 1), 'S18 还没按：D202 灭').toBe(false);
    expect(lampOn(r, at(800), 0), '按 S18 不打扰 D201：还亮着').toBe(true);
    expect(lampOn(r, at(800), 1), 'S18 按一下：D202 亮').toBe(true);
    expect(lampOn(r, at(1000), 0), '两盏都亮').toBe(true);
    expect(lampOn(r, at(1000), 1), '两盏都亮').toBe(true);
    expect(lampOn(r, at(1400), 0), 'S17 再按一下：D201 回到灭（按两下回原状态）').toBe(false);
    expect(lampOn(r, at(1400), 1), 'S18 没再按：D202 保持亮').toBe(true);
    // 程序只动 P1.0 / P1.1：其余 6 盏全程不亮
    for (let bit = 2; bit < 8; bit++) {
      for (const f of r.frames) {
        if (tMs(f) <= 25) continue;
        expect(lampOn(r, f, bit), `t=${tMs(f).toFixed(0)}ms D${201 + bit} 不该亮`).toBe(false);
      }
    }
  }, 120000);
});

// ───────────────────────── 例程 2：双按键控制流水灯 ─────────────────────────

describe.skipIf(skipNoSdcc)('key-two-flow 双按键控制流水灯', () => {
  test('S18 换档后流水速度跟着变（快≈150ms/步 → 中≈300 → 慢≈600）；S17 按一下停、全灭', async () => {
    const r = await runExample('key-two-flow', {
      ms: 5800,
      sampleMs: 10,
      steps: [
        { atMs: 1200, partLabel: 'S18', control: 'press', value: true },
        { atMs: 1400, partLabel: 'S18', control: 'press', value: false },
        { atMs: 2400, partLabel: 'S18', control: 'press', value: true },
        { atMs: 2750, partLabel: 'S18', control: 'press', value: false },
        { atMs: 4500, partLabel: 'S17', control: 'press', value: true },
        { atMs: 5150, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);

    // 亮的位置变化序列：一步一位，从 P1.0 起按 +1 mod 8 循环
    const changes: Array<{ t: number; bit: number }> = [];
    let lastState = -2;
    for (const f of r.frames) {
      const t = tMs(f);
      if (t < 25) continue; // 复位残态：P1 全 1，等程序写入
      const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => lampOn(r, f, bit));
      const state = on.length === 1 ? on[0] : -1; // -1 = 全灭（或残态），不是恰好一盏
      if (state !== lastState) {
        changes.push({ t, bit: state });
        lastState = state;
      }
    }
    // 变化只在「恰好一盏亮 <-> 灭」之间发生；把灭的帧滤掉，留下亮位序列
    const litSeq = changes.filter((c) => c.bit >= 0);
    expect(litSeq[0].bit, '第一个亮的是 D201').toBe(0);
    for (let i = 1; i < litSeq.length; i++) {
      expect(litSeq[i].bit, `第 ${i} 次换位应为 P1.${(litSeq[i - 1].bit + 1) % 8}`).toBe((litSeq[i - 1].bit + 1) % 8);
    }
    expect(litSeq.length, '5.8 秒里换位次数要够量速度').toBeGreaterThanOrEqual(14);

    // 流水期间任何采样帧都恰好一盏亮（S17 按住的那段也保持上一格）
    for (const f of r.frames) {
      const t = tMs(f);
      if (t <= 25 || t >= 3900) continue;
      const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => lampOn(r, f, bit));
      expect(on, `t=${t.toFixed(0)}ms 流水期间应恰好一盏亮`).toHaveLength(1);
    }

    // 三个档位的步进间隔（换档按下去以后留出一步的生效时间再开窗口）
    const gapsIn = (from: number, to: number): number[] => {
      const inWin = litSeq.filter((c) => c.t >= from && c.t <= to).map((c) => c.t);
      return inWin.slice(1).map((t, i) => t - inWin[i]);
    };
    const fast = gapsIn(400, 1150);
    expect(fast.length, '快档窗口里至少 3 个间隔').toBeGreaterThanOrEqual(3);
    expect(median(fast), `快档 ≈150ms/步（实测 ${median(fast).toFixed(0)}ms）`).toBeGreaterThan(120);
    expect(median(fast)).toBeLessThan(185);
    const mid = gapsIn(1500, 2350);
    expect(mid.length, '中档窗口里至少 2 个间隔').toBeGreaterThanOrEqual(2);
    expect(median(mid), `中档 ≈300ms/步（实测 ${median(mid).toFixed(0)}ms）`).toBeGreaterThan(240);
    expect(median(mid)).toBeLessThan(365);
    const slow = gapsIn(2760, 4400);
    expect(slow.length, '慢档窗口里至少 1 个间隔').toBeGreaterThanOrEqual(1);
    expect(median(slow), `慢档 ≈600ms/步（实测 ${median(slow).toFixed(0)}ms）`).toBeGreaterThan(480);
    expect(median(slow)).toBeLessThan(725);
    expect(median(fast), '档位确实换了：快 < 中 < 慢').toBeLessThan(median(mid));
    expect(median(mid)).toBeLessThan(median(slow));

    // S17 按下后：不再换位，最后全灭
    const lateChanges = litSeq.filter((c) => c.t > 4020);
    expect(lateChanges, '按停之后不该再有换位').toEqual([]);
    for (const f of r.frames) {
      if (tMs(f) < 5300) continue;
      for (let bit = 0; bit < 8; bit++) {
        expect(lampOn(r, f, bit), `t=${tMs(f).toFixed(0)}ms 停止后 D${201 + bit} 该灭`).toBe(false);
      }
    }
  }, 180000);
});

// ───────────────────────── 例程 3：简易计算器 ─────────────────────────

describe.skipIf(skipNoSdcc)('keypad-calc 简易计算器', () => {
  test('3 + 5 = 显示 8；输入过程 3、5 也各自显示', async () => {
    const r = await runExample('keypad-calc', {
      ms: 2000,
      sampleMs: 20,
      steps: [...keyTap('3', 300), ...keyTap('A', 700), ...keyTap('5', 1100), ...keyTap('#', 1500, 200)],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    // 按 3 之后（松手、还没按 A）：显示 3
    expectDigit(segView(r, frameAt(r, 600)).digitSegments[3], '3', '输入 3 后最右一位');
    expectDigit(segView(r, frameAt(r, 600)).digitSegments[2], ' ', '高位该熄灭');
    // 按 A 之后：记下 3，仍显示 3
    expectDigit(segView(r, frameAt(r, 1000)).digitSegments[3], '3', '按加号后显示被加数');
    // 按 5 之后：显示 5
    expectDigit(segView(r, frameAt(r, 1400)).digitSegments[3], '5', '输入 5 后');
    // 等号之后：8
    const fin = segView(r, r.frames[r.frames.length - 1]);
    expectDigit(fin.digitSegments[3], '8', '3+5 的结果');
    for (const i of [0, 1, 2]) expectDigit(fin.digitSegments[i], ' ', `结果 8：位 ${i + 1} 该熄灭`);
  }, 120000);

  test('9 ÷ 3 = 3；4 − 9 = −5（最左一位点小数点当负号）；5 ÷ 0 显示 ----；* 清零', async () => {
    const div = await runExample('keypad-calc', {
      ms: 1600,
      sampleMs: 20,
      steps: [...keyTap('9', 300), ...keyTap('D', 600), ...keyTap('3', 900), ...keyTap('#', 1200)],
    });
    expectCompileOk(div);
    expect(div.stops).toEqual([]);
    expectDigit(segView(div, div.frames[div.frames.length - 1]).digitSegments[3], '3', '9÷3 的结果');

    const neg = await runExample('keypad-calc', {
      ms: 1600,
      sampleMs: 20,
      steps: [...keyTap('4', 300), ...keyTap('B', 600), ...keyTap('9', 900), ...keyTap('#', 1200)],
    });
    expectCompileOk(neg);
    const nf = segView(neg, neg.frames[neg.frames.length - 1]);
    expect(nf.digitSegments[0], '负号 = 最左一位只点小数点（dp）').toEqual([false, false, false, false, false, false, false, true]);
    expectDigit(nf.digitSegments[3], '5', '|−5| 的个位');
    expectDigit(nf.digitSegments[1], ' ', '中间位熄灭');
    expectDigit(nf.digitSegments[2], ' ', '中间位熄灭');

    const div0 = await runExample('keypad-calc', {
      ms: 1600,
      sampleMs: 20,
      steps: [...keyTap('5', 300), ...keyTap('D', 600), ...keyTap('0', 900), ...keyTap('#', 1200)],
    });
    expectCompileOk(div0);
    const df = segView(div0, div0.frames[div0.frames.length - 1]);
    for (const i of [0, 1, 2, 3]) expectDigit(df.digitSegments[i], '-', `除 0：位 ${i + 1} 显示 -`);

    const clear = await runExample('keypad-calc', {
      ms: 1200,
      sampleMs: 20,
      steps: [...keyTap('7', 300), ...keyTap('*', 600)],
    });
    expectCompileOk(clear);
    const cf = segView(clear, clear.frames[clear.frames.length - 1]);
    expectDigit(cf.digitSegments[3], '0', '清零后显示 0');
    expectDigit(cf.digitSegments[2], ' ', '高位熄灭');
  }, 240000);
});

// ───────────────────────── 例程 4：蜂鸣器播放音乐 ─────────────────────────

describe.skipIf(skipNoSdcc)('buzzer-song 蜂鸣器播放音乐', () => {
  const target = { C5: 523.25, G5: 783.99, A5: 880.0 };

  test('响约 6.4 秒唱完一遍，歇一秒再从头；响段里蜂鸣器自报“在响”', async () => {
    const r = await runExample('buzzer-song', { ms: 7200, sampleMs: 10 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    // 曲子 14 个音（12 个一拍 + 2 个两拍 ×400ms ≈ 6.4s）+ 休止 1s：响段应从上电很快开始
    const onFrames = r.frames.filter((f) => buzzerView(r, f).on === true);
    const offLate = r.frames.filter((f) => {
      const t = tMs(f);
      return t >= 6550 && t <= 7150 && buzzerView(r, f).on !== true;
    });
    expect(onFrames.length, '整曲大部分时间都在响').toBeGreaterThan(300);
    expect(tMs(r.frames.find((f) => buzzerView(r, f).on === true) ?? r.frames[0]), '很快开始响').toBeLessThanOrEqual(150);
    expect(offLate.length, '唱完歇一秒：6.55~7.15s 里应有一段不响').toBeGreaterThanOrEqual(20);
    // 歇止之前（5.5~6.2s）仍在响（最后一个音 do 拖两拍）
    const tailOn = r.frames.filter((f) => {
      const t = tMs(f);
      return t >= 5700 && t <= 6200 && buzzerView(r, f).on === true;
    });
    expect(tailOn.length, '尾音阶段还在响').toBeGreaterThan(20);
  }, 120000);

  test('do / sol / la 三个音的方波频率各对各的（蜂鸣器元件 40ms 窗自估频率，±10%），且 do < sol < la', async () => {
    const r = await runExample('buzzer-song', { ms: 2100, sampleMs: 5 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    // 音的时点（delay_ms 一拍 ≈ 400.8ms）：do[401,802] sol[1202,1603] la[1603,2004]
    const freqAt = (from: number, to: number): number => {
      const xs = r.frames
        .filter((f) => {
          const t = tMs(f);
          return t >= from && t <= to;
        })
        .map((f) => buzzerView(r, f).frequency)
        .filter((v): v is number => typeof v === 'number' && v > 0);
      expect(xs.length, `${from}~${to}ms 窗口里该有带频率的采样`).toBeGreaterThan(10);
      return median(xs);
    };
    const c = freqAt(480, 760);
    const g = freqAt(1290, 1560);
    const a = freqAt(1660, 1950);
    for (const [name, got, want] of [
      ['do C5', c, target.C5],
      ['sol G5', g, target.G5],
      ['la A5', a, target.A5],
    ] as const) {
      const off = Math.abs(got - want) / want;
      expect(off, `${name} 目标 ${want}Hz，实测 ${got.toFixed(1)}Hz，偏差 ${(off * 100).toFixed(1)}% 要 <10%`).toBeLessThan(0.1);
    }
    expect(c, 'do < sol < la').toBeLessThan(g);
    expect(g).toBeLessThan(a);
  }, 120000);
});

// ───────────────────────── 例程 5：简易电子琴 ─────────────────────────

describe.skipIf(skipNoSdcc)('synth-piano 简易电子琴', () => {
  test('按住 S17 响 do（≈523Hz）、松开停；按住 S19 响 mi（≈659Hz）、松开停', async () => {
    const r = await runExample('synth-piano', {
      ms: 3000,
      sampleMs: 5,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 1200, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1500, partLabel: 'S19', control: 'press', value: true },
        { atMs: 2400, partLabel: 'S19', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const onIn = (from: number, to: number): number =>
      r.frames.filter((f) => {
        const t = tMs(f);
        return t >= from && t <= to && buzzerView(r, f).on === true;
      }).length;
    const offIn = (from: number, to: number): number =>
      r.frames.filter((f) => {
        const t = tMs(f);
        return t >= from && t <= to && buzzerView(r, f).on !== true;
      }).length;
    expect(onIn(360, 1190), '按住 S17 期间在响').toBeGreaterThan(100);
    expect(offIn(1290, 1450), '松开以后停').toBeGreaterThan(20);
    expect(onIn(1600, 2350), '按住 S19 期间在响').toBeGreaterThan(100);
    expect(offIn(2500, 2980), '松开以后停').toBeGreaterThan(20);

    const freqAt = (from: number, to: number): number => {
      const xs = r.frames
        .filter((f) => {
          const t = tMs(f);
          return t >= from && t <= to;
        })
        .map((f) => buzzerView(r, f).frequency)
        .filter((v): v is number => typeof v === 'number' && v > 0);
      expect(xs.length, `${from}~${to}ms 窗口里该有带频率的采样`).toBeGreaterThan(30);
      return median(xs);
    };
    const c = freqAt(500, 1000);
    const e = freqAt(1700, 2200);
    expect(Math.abs(c - 523.25) / 523.25, `do 目标 523.25Hz，实测 ${c.toFixed(1)}Hz`).toBeLessThan(0.1);
    expect(Math.abs(e - 659.25) / 659.25, `mi 目标 659.25Hz，实测 ${e.toFixed(1)}Hz`).toBeLessThan(0.1);
    expect(c, 'do < mi').toBeLessThan(e);
  }, 120000);

  test('S20（走 P0.5 那条路）按住响 fa（≈698Hz）、松开停：J1 插到 P0.5 的接法在仿真里成立', async () => {
    const r = await runExample('synth-piano', {
      ms: 1500,
      sampleMs: 5,
      steps: [
        { atMs: 300, partLabel: 'S20', control: 'press', value: true },
        { atMs: 1000, partLabel: 'S20', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const onIn = (from: number, to: number): number =>
      r.frames.filter((f) => {
        const t = tMs(f);
        return t >= from && t <= to && buzzerView(r, f).on === true;
      }).length;
    const offIn = (from: number, to: number): number =>
      r.frames.filter((f) => {
        const t = tMs(f);
        return t >= from && t <= to && buzzerView(r, f).on !== true;
      }).length;
    expect(onIn(360, 990), '按住 S20 期间在响').toBeGreaterThan(80);
    expect(offIn(1100, 1450), '松开以后停').toBeGreaterThan(20);
    const xs = r.frames
      .filter((f) => {
        const t = tMs(f);
        return t >= 450 && t <= 850;
      })
      .map((f) => buzzerView(r, f).frequency)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    expect(xs.length, '按住期间该有带频率的采样').toBeGreaterThan(30);
    const f = median(xs);
    expect(Math.abs(f - 698.46) / 698.46, `fa 目标 698.46Hz，实测 ${f.toFixed(1)}Hz`).toBeLessThan(0.1);
  }, 120000);
});

// ───────────────────────── 接线作证（静态，不需要 SDCC） ─────────────────────────

describe('Q34 例程的接线（computeNets）', () => {
  const byId = (id: string): CircuitDoc => {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (!ex) throw new Error(`找不到例程 ${id}`);
    return ex.project.circuit;
  };
  const netOf = (doc: CircuitDoc, label: string, pin: string): number => {
    const nets = computeNets(doc);
    const hit = doc.parts.find((p) => p.label === label);
    if (!hit) throw new Error(`电路里没有 ${label}`);
    const net = nets.netOf.get(pinKey({ part: hit.id, pin }));
    if (net === undefined) throw new Error(`${label}.${pin} 不在任何网络里`);
    return net;
  };

  test('synth-piano：S17→P3.2、S18→P3.3、S19→P3.4、S20→P0.5；蜂鸣器串 P3.5→R401→Q401→BZ401', () => {
    const doc = byId('synth-piano');
    expect(netOf(doc, 'S17', '4'), 'S17 ↔ P3.2').toBe(netOf(doc, 'U1', 'P32'));
    expect(netOf(doc, 'S18', '4'), 'S18 ↔ P3.3').toBe(netOf(doc, 'U1', 'P33'));
    expect(netOf(doc, 'S19', '3'), 'S19 ↔ P3.4').toBe(netOf(doc, 'U1', 'P34'));
    expect(netOf(doc, 'S20', '3'), 'S20 ↔ P0.5（J1 那条路）').toBe(netOf(doc, 'U1', 'P05'));
    expect(netOf(doc, 'S20', '3'), 'S20 不在 P3.5 上').not.toBe(netOf(doc, 'U1', 'P35'));
    expect(netOf(doc, 'U1', 'P35'), 'P3.5（J2）↔ R401.b').toBe(netOf(doc, 'R401', 'b'));
    expect(netOf(doc, 'R401', 'a'), 'R401 ↔ Q401.b').toBe(netOf(doc, 'Q401', 'b'));
    expect(netOf(doc, 'Q401', 'c'), 'Q401.c ↔ 蜂鸣器 +').toBe(netOf(doc, 'BZ401', '+'));
    expect(netOf(doc, 'BZ401', '-'), '蜂鸣器 − 接地，不与 + 同网').not.toBe(netOf(doc, 'BZ401', '+'));
  });

  test('keypad-calc：键盘行列接 P2、数码管段接 P1（共用驱动）、位选接 P0', () => {
    const doc = byId('keypad-calc');
    for (let i = 0; i < 4; i++) {
      expect(netOf(doc, 'KP1', `r${i + 1}`), `r${i + 1} ↔ P2.${i}`).toBe(netOf(doc, 'U1', `P2${i}`));
      expect(netOf(doc, 'KP1', `c${i + 1}`), `c${i + 1} ↔ P2.${7 - i}`).toBe(netOf(doc, 'U1', `P2${7 - i}`));
    }
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].forEach((seg, bit) => {
      expect(netOf(doc, 'DS1', seg), `段 ${seg} ↔ 驱动输出 D${201 + bit}`).toBe(netOf(doc, `D${201 + bit}`, 'a'));
    });
    ['d1', 'd2', 'd3', 'd4'].forEach((d, i) => {
      expect(netOf(doc, 'DS1', d), `${d} ↔ P0.${3 - i}`).toBe(netOf(doc, 'U1', `P0${3 - i}`));
    });
  });

  test('key-state-toggle / key-two-flow：S17↔P3.2、S18↔P3.3，灯在 P1（共用驱动）', () => {
    const doc = byId('key-state-toggle');
    expect(netOf(doc, 'S17', '4'), 'S17 ↔ P3.2').toBe(netOf(doc, 'U1', 'P32'));
    expect(netOf(doc, 'S18', '4'), 'S18 ↔ P3.3').toBe(netOf(doc, 'U1', 'P33'));
    const doc2 = byId('key-two-flow');
    expect(netOf(doc2, 'S17', '4'), 'S17 ↔ P3.2').toBe(netOf(doc2, 'U1', 'P32'));
    expect(netOf(doc2, 'S18', '4'), 'S18 ↔ P3.3').toBe(netOf(doc2, 'U1', 'P33'));
  });
});
