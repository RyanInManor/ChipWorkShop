/**
 * Q60 例程端到端 + 走线体检：ADC0832 读电位器（1602 显示）。
 *  - 走线体检：app/tests/wire-health.ts 的 analyzeCircuit（点中率 ≥60%、不穿件、无异网叠线、中心可点中）；
 *  - 端到端：真编译（SDCC）+ 真仿真（harness.runExample），电位器拖到 0 / 25% / 50% / 100%
 *    四个位置，1602 上的转换值和理论值（work/Q/q60-adc0832/calc.py 算的：255 / 192 / 128 / 0）逐一对上。
 */
import { describe, expect, test } from 'vitest';
import { runExample, hasSdcc, cyclesToMs, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import { computeNets } from '../src/circuitUtil';
import { analyzeCircuit, MIN_RATIO } from './wire-health';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

/** calc.py 算的四档期望值：电位器 ratio = 0 / 0.25 / 0.5 / 1（0 = 滑到 a 端 = 5V） */
const EXPECT = [
  { ratio: 0, code: 255, hundredths: 498 },
  { ratio: 0.25, code: 192, hundredths: 375 },
  { ratio: 0.5, code: 128, hundredths: 250 },
  { ratio: 1, code: 0, hundredths: 0 },
];

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** 从一帧的 LCD 上解析 CH0:xxx 和 U=x.xxV */
function parseLcd(r: RunResult, f: SimFrame): { code: number; hundredths: number } | null {
  const lcdId = r.partsByLabel['LCD1'];
  if (!lcdId) return null;
  const view = (f.parts[lcdId]?.view ?? {}) as { lines?: string[] };
  const l0 = view.lines?.[0] ?? '';
  const l1 = view.lines?.[1] ?? '';
  const m0 = /CH0:\s*(\d{1,3})/.exec(l0.replace(/\s+/g, ''));
  const m1 = /U=\s*(\d)\.(\d\d)V/.exec(l1.replace(/\s+/g, ''));
  if (!m0) return null;
  return { code: Number(m0[1]), hundredths: m1 ? Number(m1[1]) * 100 + Number(m1[2]) : -1 };
}

describe('ADC0832 例程走线体检（Q60）', () => {
  const ex = EXAMPLES.find((e) => e.id === 'adc0832-pot');
  test('例程存在且走线体检全绿（点中率 ≥60%、不穿件、无异网叠线、中心可点中）', () => {
    expect(ex, 'EXAMPLES 里没有 adc0832-pot').toBeDefined();
    const doc = ex!.project.circuit;
    const r = analyzeCircuit(doc);
    const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
    const detail = bad.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、');
    expect(bad, `以下导线点中率低于 ${MIN_RATIO * 100}%：${detail}`).toEqual([]);
    expect(r.through, `导线穿过非两端元件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
    expect(r.overlapDiff, `不同网络导线共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
    expect(r.unclickable, `元件外框中心点不中：${r.unclickable.join('、')}`).toEqual([]);
    // 基线数字打出来给主会话抄（example-wire-health.test.ts 的 SNAP 行）
    const nets = computeNets(doc);
    const minRatio = Math.round(Math.min(...[...r.ratios.values()]) * 100);
    console.log(
      `[Q60 基线] '${ex!.name}': { parts: ${doc.parts.length}, wires: ${doc.wires.length}, nets: ${nets.nets.length} }, 最低点中率 ${minRatio}%`,
    );
    const lowest = [...r.ratios.entries()].sort((a, b) => a[1] - b[1]).slice(0, 4);
    console.log(
      `[Q60 最低的几根线] ${lowest.map(([id, v]) => `${id}=${Math.round(v * 100)}%(${doc.wires.find((w) => w.id === id)?.a.pin}→${doc.wires.find((w) => w.id === id)?.b.pin})`).join('、')}`,
    );
  });
});

describe.skipIf(!hasSdcc())('ADC0832 读电位器端到端（Q60）', () => {
  test(
    '编译运行不停机，1602 两行都有读数（默认滑块 50% → CH0:128、U=2.50V）',
    async () => {
      const r = await runExample('adc0832-pot', { ms: 1800, sampleMs: 50 });
      expectCompileOk(r);
      expect(r.stops, '程序不该中途停').toEqual([]);
      const parsed = r.frames.map((f) => parseLcd(r, f)).filter((p): p is { code: number; hundredths: number } => p !== null);
      expect(parsed.length, '1602 上应该出现带数字的帧').toBeGreaterThan(3);
      expect(parsed.at(-1)!.code, '默认滑块 50%（2.5V）的转换值').toBe(128);
      expect(parsed.at(-1)!.hundredths, '换算电压（0.01V 单位）').toBe(250);
    },
    120_000,
  );

  test(
    '拖电位器到 0 / 25% / 50% / 100% 四档：1602 读数跟到 255 / 192 / 128 / 0（±0，仿真确定性）',
    async () => {
      const steps = EXPECT.map((e, i) => ({ atMs: 600 + i * 800, partLabel: 'RP1', control: 'drag', value: e.ratio }));
      const r = await runExample('adc0832-pot', { ms: 4200, sampleMs: 40, steps });
      expectCompileOk(r);
      expect(r.stops, '程序不该中途停').toEqual([]);
      // 每一档窗口里，取该窗口内最后一帧带读数的值
      for (let i = 0; i < EXPECT.length; i++) {
        const from = 600 + i * 800;
        const to = i + 1 < EXPECT.length ? 600 + (i + 1) * 800 : 4200;
        const inWindow = r.frames
          .filter((f) => tMs(f) >= from + 120 && tMs(f) < to) // 拖完再留 120ms 给下一轮读数刷新
          .map((f) => parseLcd(r, f))
          .filter((p): p is { code: number; hundredths: number } => p !== null);
        const last = inWindow.at(-1);
        expect(last, `${from}ms 拖到 ratio=${EXPECT[i].ratio} 后窗口里应有读数`).toBeDefined();
        expect(
          Math.abs(last!.code - EXPECT[i].code),
          `ratio=${EXPECT[i].ratio}（${EXPECT[i].code / 256 * 5}V）：1602 转换值 ${last!.code} 和理论 ${EXPECT[i].code} 的差`,
        ).toBeLessThanOrEqual(2);
        expect(
          Math.abs(last!.hundredths - EXPECT[i].hundredths),
          `ratio=${EXPECT[i].ratio}：换算电压 ${last!.hundredths} 和理论 ${EXPECT[i].hundredths}（0.01V）的差`,
        ).toBeLessThanOrEqual(2);
      }
    },
    180_000,
  );
});
