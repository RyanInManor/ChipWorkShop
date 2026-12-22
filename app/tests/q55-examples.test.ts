/**
 * Q55 例程端到端（真编译 + 真仿真，跑法照 q42-examples.test.ts / harness.ts）：
 *  - 走线体检：两个例程每根线 ≥60% 点得到、不穿件、无异网共线重叠、元件中心点得中（wire-health）；
 *  - rgb-led-cycle 七彩循环：按仿真时间核对画布颜色顺序（红绿蓝黄青紫白灭，每色约 0.5 秒）；
 *  - cap-decouple-leds 去耦电容和流水灯：四盏灯轮流亮，两只电容挂在电源上不碍事。
 * 时间窗按 delay_ms 实测口径（shared.ts 的 DELAY_K=130，500ms ≈ 500.8ms），判断只取窗口中段。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { computeNets } from '../src/circuitUtil';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { analyzeCircuit as analyze, MIN_RATIO } from './wire-health';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

function viewOf(r: RunResult, f: SimFrame, label: string): Record<string, unknown> {
  const id = r.partsByLabel[label];
  if (!id) throw new Error(`电路里没有 ${label}`);
  return (f.parts[id]?.view ?? {}) as Record<string, unknown>;
}

describe('Q55 例程走线体检', () => {
  for (const id of ['rgb-led-cycle', 'cap-decouple-leds']) {
    const ex = EXAMPLES.find((e) => e.id === id);
    test(`${ex?.name ?? id}：每根线 ≥60% 点得到、无穿件、无异网重叠、中心点得中`, () => {
      expect(ex, `例程 ${id} 不在清单里`).toBeTruthy();
      const r = analyze(ex!.project.circuit);
      const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
      expect(bad, `点中率不达标：${bad.map(([w, v]) => `${w}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
      expect(r.through, `穿件：${r.through.map((t) => `${t.wire}穿${t.type}`).join('、')}`).toEqual([]);
      expect(r.overlapDiff, `异网共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b}`).join('、')}`).toEqual([]);
      expect(r.unclickable, `中心点不中：${r.unclickable.join('、')}`).toEqual([]);
      const nets = computeNets(ex!.project.circuit);
      // 打给基线行抄用（主会话贴进 example-wire-health.test.ts 的 SNAP）
      console.log(
        `[Q55 基线] ${ex!.name}: { parts: ${ex!.project.circuit.parts.length}, wires: ${ex!.project.circuit.wires.length}, nets: ${nets.nets.length} }，最低点中率 ${Math.round(Math.min(...[...r.ratios.values()]) * 100)}%（${r.ratios.size} 根线）`,
      );
    });
  }
});

describe.skipIf(!hasSdcc())('RGB LED 七彩循环端到端（Q55）', () => {
  test('rgb-led-cycle：编译运行不停，画布颜色按 红绿蓝黄青紫白灭 循环，每色约半秒', async () => {
    const r = await runExample('rgb-led-cycle', { ms: 4600, sampleMs: 100 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const rgbId = r.partsByLabel['RGB1'];
    expect(rgbId, '电路里该有 RGB1').toBeTruthy();
    // 每种颜色的窗口中段各取一帧核对（delay_ms(500) ≈ 500.8ms，留 ±60ms 余量）
    const expectColors = ['红', '绿', '蓝', '黄', '青', '紫', '白', '灭'];
    expectColors.forEach((want, k) => {
      const mid = k * 501 + 250;
      const f = r.frames.find((fr) => Math.abs(tMs(fr) - mid) <= 60);
      expect(f, `${want} 的窗口（约 ${mid}ms）里该有采样帧`).toBeTruthy();
      const v = viewOf(r, f!, 'RGB1') as { colorName?: string };
      expect(v.colorName, `t≈${tMs(f!).toFixed(0)}ms 画布颜色`).toBe(want);
    });
    // 亮着的每一路电流都要够点亮真板（≥4mA）：51 口给 0 是 30Ω 下拉强灌电流，
    // 330Ω 限流下应有 7.79 / 7.27 / 5.19 mA（calc.py §10）；靠 10kΩ 弱上拉的共阴直驱只有 0.2~0.3mA
    const vWhite = viewOf(r, r.frames.find((fr) => Math.abs(tMs(fr) - 3256) <= 60)!, 'RGB1') as {
      r?: { on: boolean; current: number };
      g?: { on: boolean; current: number };
      b?: { on: boolean; current: number };
    };
    for (const ch of ['r', 'g', 'b'] as const) {
      expect(vWhite[ch]?.on, `白光时 ${ch} 路该亮`).toBe(true);
      expect(vWhite[ch]?.current, `${ch} 路电流（真板点得亮的量级）`).toBeGreaterThanOrEqual(4);
    }
    // 第二圈开头回到红
    const f2 = r.frames.find((fr) => Math.abs(tMs(fr) - (8 * 501 + 250)) <= 60);
    if (f2) {
      const v = viewOf(r, f2, 'RGB1') as { colorName?: string };
      expect(v.colorName, '第二圈开头该回到红').toBe('红');
    }
  }, 120000);
});

describe.skipIf(!hasSdcc())('去耦电容和流水灯端到端（Q55）', () => {
  test('cap-decouple-leds：编译运行不停，四盏灯轮流亮，电容视图正常、电压 5V', async () => {
    const r = await runExample('cap-decouple-leds', { ms: 2500, sampleMs: 60 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    // 流水灯窗口：300ms 一盏，取每盏窗口中段核对
    const windows = [
      { label: 'D1', from: 30, to: 270 },
      { label: 'D2', from: 330, to: 570 },
      { label: 'D3', from: 630, to: 870 },
      { label: 'D4', from: 930, to: 1170 },
    ];
    for (const w of windows) {
      const inWindow = r.frames.filter((f) => tMs(f) >= w.from && tMs(f) <= w.to);
      expect(inWindow.length, `${w.label} 的窗口里该有采样帧`).toBeGreaterThan(0);
      for (const f of inWindow) {
        const v = viewOf(r, f, w.label) as { on?: boolean };
        expect(v.on, `t=${tMs(f).toFixed(0)}ms ${w.label} 该亮（流水灯在这个窗口轮到它）`).toBe(true);
      }
      // 别的灯在这盏的窗口里应该是灭的（取窗口正中一帧核对）
      const mid = r.frames.find((f) => Math.abs(tMs(f) - (w.from + w.to) / 2) < 30);
      if (mid) {
        for (const other of windows) {
          if (other.label === w.label) continue;
          const v = viewOf(r, mid, other.label) as { on?: boolean };
          expect(v.on, `t=${tMs(mid).toFixed(0)}ms ${other.label} 不该亮`).toBe(false);
        }
      }
    }
    // 两只电容：挂在电源上，两端 5V，视图里的容量文字对
    for (const [label, text] of [['C1', '10µF'], ['C2', '100nF']] as const) {
      const v = viewOf(r, r.frames[r.frames.length - 1], label) as { volts?: number; capacityText?: string };
      expect(v.capacityText, `${label} 的容量`).toBe(text);
      // 电源符号有 0.1Ω 内阻，整板电流让它掉零点几毫伏，这里按 0.01V 精度核对
      expect(v.volts, `${label} 两端电压`).toBeCloseTo(5, 2);
    }
  }, 120000);
});
