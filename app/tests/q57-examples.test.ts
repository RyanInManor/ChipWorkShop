/**
 * Q57（74HC138 流水灯）例程测试：走线体检 + 端到端（真编译真仿真）。
 *
 * 走线体检：每根导线 ≥60% 点得到、不穿件、不同网络不重叠、元件中心点得中（算法在 wire-health.ts）。
 * 端到端：编译 → 仿真跑到 4.2 秒，钉住流水灯的次序（Y0→Y7 每路半秒）和按键总开关
 * （3.9 秒按下 KEY1 → G1 被拉到地 → 8 路全高、灯全灭）。
 * 期望的时间窗按 delay_ms(500) = 500.8ms 算（DELAY_K 的校准见 app/src/examples/shared.ts）。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import { computeNets } from '../src/circuitUtil';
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

const EX = EXAMPLES.find((e) => e.id === 'hc138-chase');
if (!EX) throw new Error('找不到例程 hc138-chase');

/** 某一帧里 74HC138 的运行态（selected：选中的那路 Y，-1 = 没选中） */
function hcView(r: RunResult, f: SimFrame): { selected: number; enabled: boolean; powered: boolean } {
  const id = r.partsByLabel['HC1'];
  if (!id) throw new Error('电路里没有 HC1');
  return (f.parts[id]?.view ?? {}) as { selected: number; enabled: boolean; powered: boolean };
}

/** 某一帧里第 i 盏灯的状态 */
function ledOf(r: RunResult, f: SimFrame, i: number): { on: boolean; current: number } {
  const id = r.partsByLabel[`D${i}`];
  if (!id) throw new Error(`电路里没有 D${i}`);
  return (f.parts[id]?.view ?? {}) as { on: boolean; current: number };
}

describe('Q57 74HC138 流水灯：走线体检', () => {
  test('每根导线 ≥60% 点得到、无穿件、无异网重叠、元件中心可点中', () => {
    const r = analyze(EX.project.circuit);
    const sorted = [...r.ratios.entries()].sort((a, b) => a[1] - b[1]);
    console.log('走线体检：', r.ratios.size, '根线，最低', Math.round(sorted[0][1] * 100) + '%', '（', sorted[0][0], '）；次低', Math.round(sorted[1][1] * 100) + '%');
    const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
    if (r.through.length > 0) {
      for (const t of r.through) {
        const route = r.routes.find((x) => x.id === t.wire);
        console.log('THROUGH', t.wire, '穿', t.type, t.len, 'px; route=', JSON.stringify(route?.pts), '; pins=', route?.a, '->', route?.b);
      }
      for (const p of EX.project.circuit.parts) {
        if (p.type === 'vcc' || p.type === 'gnd') console.log('PART', p.id, p.type, 'at', p.x, p.y);
      }
    }
    if (bad.length > 0) {
      const worst = [...r.ratios.entries()].sort((a, b) => a[1] - b[1]).slice(0, 8);
      console.log('点中率最低的几根：', worst.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、'));
    }
    expect(bad, `以下导线点中率低于 ${MIN_RATIO * 100}%：${bad.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
    expect(r.through, `导线穿过非两端元件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
    expect(r.overlapDiff, `不同网络导线共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
    expect(r.unclickable, `元件外框中心点不中：${r.unclickable.join('、')}`).toEqual([]);
  });

  test('电气结构：33 个元件、35 根导线（给主会话的基线行，改动后要同步改这里）', () => {
    expect(EX.project.circuit.parts.length).toBe(33);
    expect(EX.project.circuit.wires.length).toBe(35);
    const nets = computeNets(EX.project.circuit);
    console.log('Q57 基线：parts', EX.project.circuit.parts.length, 'wires', EX.project.circuit.wires.length, 'nets', nets.nets.length);
    expect(nets.nets.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasSdcc())('Q57 74HC138 流水灯：端到端（真编译 + 真仿真）', () => {
  test('编译通过，Y0→Y7 依次轮流点亮（每路半秒）', async () => {
    const r = await runExample('hc138-chase', { ms: 3500, sampleMs: 40 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    // 各路点亮的标志帧：Y0 [60,450]，Y1 [560,950]，Y2 [1060,1450]，Y3 [1560,1950]，Y4 [2060,2450]，Y5 [2560,2950]，Y6 [3060,3400]
    const windows: Array<[number, number, number]> = [
      [0, 60, 450],
      [1, 560, 950],
      [2, 1060, 1450],
      [3, 1560, 1950],
      [4, 2060, 2450],
      [5, 2560, 2950],
      [6, 3060, 3400],
    ];
    for (const [i, t0, t1] of windows) {
      const framesIn = r.frames.filter((f) => tMs(f) >= t0 && tMs(f) <= t1);
      expect(framesIn.length, `Y${i} 的时间窗 [${t0},${t1}] 里要有采样帧`).toBeGreaterThan(2);
      const lows = framesIn.filter((f) => hcView(r, f).selected === i);
      expect(lows.length, `时间窗 [${t0},${t1}] 里 Y${i} 应该是被选中的（低电平）`).toBeGreaterThan(0);
      const lit = framesIn.filter((f) => ledOf(r, f, i).on);
      expect(lit.length, `时间窗 [${t0},${t1}] 里 D${i} 应亮`).toBeGreaterThan(0);
      // 同一窗里别的灯不该亮（流水，不是齐亮）
      const othersLit = framesIn.filter((f) => {
        for (let j = 0; j < 8; j++) {
          if (j !== i && ledOf(r, f, j).on) return true;
        }
        return false;
      });
      expect(othersLit.length, `时间窗 [${t0},${t1}] 里只该 D${i} 亮`).toBe(0);
    }
    // 亮的那帧电流在 5.5mA 附近（脚本算出 5.5046mA）
    const litFrame = r.frames.find((f) => ledOf(r, f, 0).on);
    expect(litFrame).toBeTruthy();
    expect(ledOf(r, litFrame!, 0).current, 'D0 亮时的回路电流 ≈5.5mA').toBeGreaterThan(4);
    expect(ledOf(r, litFrame!, 0).current).toBeLessThan(7);
  }, 120000);

  test('3.9 秒按下 KEY1（总开关）：G1 断开使能，8 路全高、灯全灭，按住期间一直灭', async () => {
    const r = await runExample('hc138-chase', {
      ms: 4600,
      sampleMs: 40,
      steps: [{ atMs: 3900, partLabel: 'KEY1', control: 'press', value: true }],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    // 按下前一刻还在流水（Y7 窗 [3506,4006]）
    const before = r.frames.filter((f) => tMs(f) >= 3700 && tMs(f) < 3890);
    expect(before.length, '按下前要有采样帧').toBeGreaterThan(1);
    expect(before.some((f) => hcView(r, f).selected === 7), '按下前 Y7 在流水').toBe(true);
    // 按下后：全灭（4010ms 起算留出反应时间）
    const after = r.frames.filter((f) => tMs(f) >= 4010);
    expect(after.length, '按下后要有采样帧').toBeGreaterThan(3);
    for (const f of after) {
      expect(hcView(r, f).enabled, `t=${tMs(f).toFixed(0)}ms 使能应断开`).toBe(false);
      expect(hcView(r, f).selected, `t=${tMs(f).toFixed(0)}ms 不该有选中路`).toBe(-1);
      for (let i = 0; i < 8; i++) {
        expect(ledOf(r, f, i).on, `t=${tMs(f).toFixed(0)}ms D${i} 应灭`).toBe(false);
      }
    }
  }, 120000);
});
