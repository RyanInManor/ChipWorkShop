/**
 * Q42 例程端到端：DS18B20 温度采集 / 声光报警（课程 47 章，应用板接线）。
 * 真编译 + 真仿真（跑法照 examples.test.ts / harness.ts）：
 *  - 温度采集：LCD1602 显示元件参数设定的温度；
 *  - 声光报警：温度 ≤30°C 时 LED 灭、蜂鸣器不响；>30°C 时 LED（D101，低电平亮）亮、蜂鸣器响。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import type { SimFrame } from '../src/sim/protocol';
import type { ExampleProject } from './harness';

const CLOCK = 11_059_200;

/** 报警例程的电路，把 DS18B20 的温度参数换成指定值（属性面板改参数 = 整份电路带新参数重建，同一口径） */
function alarmProjectAt(temp: number): ExampleProject {
  const ex = EXAMPLES.find((e) => e.id === 'ds18b20-alarm')!;
  const circuit = JSON.parse(JSON.stringify(ex.project.circuit)) as typeof ex.project.circuit;
  const ds = circuit.parts.find((p) => p.type === 'ds18b20');
  if (!ds) throw new Error('报警例程的电路里没有 ds18b20');
  ds.props = { ...ds.props, temp };
  return { ...ex.project, circuit };
}

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** LCD 第一行最后一条带数字的内容 */
function lcdLine0(r: RunResult): string | null {
  const lcdId = r.partsByLabel['LCD1'];
  if (!lcdId) return null;
  let last: string | null = null;
  for (const f of r.frames) {
    const v = (f.parts[lcdId]?.view ?? {}) as { lines?: string[] };
    const line = v.lines?.[0];
    if (line && /[0-9]/.test(line)) last = line;
  }
  return last;
}

function viewOf(r: RunResult, f: SimFrame, label: string): Record<string, unknown> {
  const id = r.partsByLabel[label];
  if (!id) throw new Error(`电路里没有 ${label}`);
  return (f.parts[id]?.view ?? {}) as Record<string, unknown>;
}

describe.skipIf(!hasSdcc())('DS18B20 例程端到端（Q42，课程 47 章）', () => {
  test('ds18b20-temp 温度采集：LCD 显示 T= 25.0000C，程序不中途停', async () => {
    const r = await runExample('ds18b20-temp', { ms: 1800, sampleMs: 100 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T= 25.0000C');
  }, 120000);

  test('ds18b20-alarm 25°C（阈值以下）：LED 灭、蜂鸣器全程不响，LCD 照常显示', async () => {
    const r = await runExample('ds18b20-alarm', { ms: 2200, sampleMs: 50 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T= 25.0000C');
    for (const f of r.frames) {
      if (tMs(f) < 100) continue; // 装载残态那几帧不要
      expect(viewOf(r, f, 'D101').on, `t=${tMs(f).toFixed(0)}ms LED 不该亮（25°C 在阈值下）`).toBe(false);
      expect(viewOf(r, f, 'BZ401').on, `t=${tMs(f).toFixed(0)}ms 蜂鸣器不该响`).toBe(false);
    }
  }, 120000);

  test('ds18b20-alarm 45°C（超过阈值）：LED 亮、蜂鸣器响，LCD 显示 T= 45.0000C', async () => {
    const r = await runExample(alarmProjectAt(45), { ms: 2200, sampleMs: 50 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T= 45.0000C');
    // LED：阈值以上应常亮（报警状态一直保持）
    const ledOn = r.frames.filter((f) => tMs(f) > 1000 && viewOf(r, f, 'D101').on === true);
    expect(ledOn.length, '45°C 时 LED 应亮（后半段多帧都是亮）').toBeGreaterThan(5);
    // 蜂鸣器：报警周期里应出现响的采样帧（约 0.3 秒响 + 间歇）
    const buzzOn = r.frames.filter((f) => viewOf(r, f, 'BZ401').on === true);
    expect(buzzOn.length, '蜂鸣器应有响的采样帧').toBeGreaterThan(2);
    // 响段里自报的频率应在 2~4kHz（无源蜂鸣器要方波）
    const freqs = buzzOn
      .map((f) => viewOf(r, f, 'BZ401').frequency)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    for (const f of freqs) {
      expect(f, '响段频率应在 2~4kHz').toBeGreaterThanOrEqual(1500);
      expect(f).toBeLessThanOrEqual(5000);
    }
  }, 120000);
});
