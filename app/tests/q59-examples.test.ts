/**
 * Q59 例程端到端 + 走线体检：超声波测距（1602 显示距离）。
 * 真编译 + 真仿真（跑法照 harness.ts / q42-examples.test.ts）：
 *  - 电路走线用 app/tests/wire-health.ts 的 analyzeCircuit 静态量（点中率 / 穿件 / 共线重叠 / 中心可点中）；
 *  - 距离属性 5 / 50 / 200 厘米各跑一遍：LCD 第二行 D = xxx.x cm 和属性差 ≤1 厘米；
 *    三档读数互不相同 = 改属性读数跟着变（属性面板改参数 = 整份电路带新参数重建，同一口径）。
 * 期望值用 work/Q/q59-hcsr04/calc.mjs 算好写死：引擎 Echo 宽度 = round(距离×58µs×11.0592/12) 周期，
 * 代码换算 0.01cm 数 = 周期数 × 15625 ÷ 8352（零偏差时应显示 5.0 / 50.0 / 200.0）；±1cm 允许
 * 编译器代码生成带来的 ±53 周期以内偏差，不心算、不现算。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { computeNets } from '../src/circuitUtil';
import { analyzeCircuit as analyze, MIN_RATIO } from './wire-health';
import { runExample, hasSdcc, type RunResult, type ExampleProject } from './harness';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;
const EXAMPLE_ID = 'hcsr04-lcd';

/** 报警例程的电路，把 HC-SR04 的距离参数换成指定值（属性面板改参数 = 整份电路带新参数重建，同一口径） */
function projectAt(distance: number): ExampleProject {
  const ex = EXAMPLES.find((e) => e.id === EXAMPLE_ID)!;
  const circuit = JSON.parse(JSON.stringify(ex.project.circuit)) as typeof ex.project.circuit;
  const sr = circuit.parts.find((p) => p.type === 'hcsr04');
  if (!sr) throw new Error('测距例程的电路里没有 hcsr04');
  sr.props = { ...sr.props, distance };
  return { ...ex.project, circuit };
}

function tMs(frame: SimFrame): number {
  return (frame.snapshot?.cycles ?? 0) * 12000 / CLOCK;
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** LCD 第二行最后一条带 D= 的内容 */
function lcdLine1(r: RunResult): string | null {
  const lcdId = r.partsByLabel['LCD1'];
  if (!lcdId) return null;
  let last: string | null = null;
  for (const f of r.frames) {
    const v = (f.parts[lcdId]?.view ?? {}) as { lines?: string[] };
    const line = v.lines?.[1];
    if (line && line.includes('D')) last = line;
  }
  return last;
}

/** 从 D = xxx.x cm 里抠出厘米数 */
function readCm(line: string | null): number | null {
  if (!line) return null;
  const m = /D\s*=\s*(\d+)\.(\d)\s*cm/.exec(line.replace(/\s+/g, ' '));
  if (!m) return null;
  return Number(`${m[1]}.${m[2]}`);
}

describe('超声波测距例程走线体检（Q59）', () => {
  const ex = EXAMPLES.find((e) => e.id === EXAMPLE_ID)!;
  const a = analyze(ex.project.circuit);

  test('每根导线点中率 ≥60%、不穿件、不同网络不共线重叠、元件中心点得中', () => {
    const worst = [...a.ratios.entries()].sort((x, y) => x[1] - y[1])[0];
    expect(worst[1], `最低点中率 ${a.ratios.get(worst[0])?.toFixed(2)}（${worst[0]}）`).toBeGreaterThanOrEqual(MIN_RATIO);
    expect(a.through, `穿件：${JSON.stringify(a.through)}`).toEqual([]);
    expect(a.overlapDiff, `异网共线重叠：${JSON.stringify(a.overlapDiff)}`).toEqual([]);
    expect(a.unclickable, `点不中的元件：${a.unclickable.join('、')}`).toEqual([]);
  });

  test('电气结构基线（parts/wires/nets，主会话拿去登记 example-wire-health 和 tidyGuard）', () => {
    const nets = computeNets(ex.project.circuit);
    const snap = { parts: ex.project.circuit.parts.length, wires: ex.project.circuit.wires.length, nets: nets.netOf.size };
    console.log('Q59 基线：', JSON.stringify(snap));
    expect(snap.parts).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasSdcc())('超声波测距例程端到端（Q59）', () => {
  for (const dist of [5, 50, 200]) {
    test(`距离 ${dist}cm：LCD 显示 D = ${dist}.0 cm（±1 厘米内），程序不中途停`, async () => {
      const r = await runExample(projectAt(dist), { ms: 2500, sampleMs: 100 });
      expectCompileOk(r);
      expect(r.stops, '程序不该中途停（卡在等回波 = 没触发到）').toEqual([]);
      const line = lcdLine1(r);
      expect(line, 'LCD 第二行要有 D = … cm').toContain('D');
      const cm = readCm(line);
      expect(cm, `LCD 显示：${line?.trim()}`).not.toBeNull();
      console.log(`Q59 实测：属性 ${dist}cm → LCD「${line?.trim()}」= ${cm}cm（差 ${Math.abs(cm! - dist).toFixed(1)}cm）`);
      expect(Math.abs(cm! - dist), `显示 ${cm}cm vs 属性 ${dist}cm，差 ${Math.abs(cm! - dist).toFixed(1)}cm`).toBeLessThanOrEqual(1);
    }, 120000);
  }

  test('改属性读数跟着变：同一份代码，5cm 和 200cm 的读数不同（各自贴着自己的属性）', async () => {
    const r5 = await runExample(projectAt(5), { ms: 2000, sampleMs: 200 });
    const r200 = await runExample(projectAt(200), { ms: 2000, sampleMs: 200 });
    expectCompileOk(r5);
    expectCompileOk(r200);
    const a = readCm(lcdLine1(r5));
    const b = readCm(lcdLine1(r200));
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(b! - a!, `5cm 显示 ${a}、200cm 显示 ${b}，两档要拉开`).toBeGreaterThan(100);
  }, 180000);

  test('去掉两次测距之间的延时（测完立刻再测，最常见的教程写法）：照样一直测，不卡在等回波', async () => {
    // 2026-12-21 主会话加：原来 60ms 内的触发一律不理，这种写法第一次测完就永远等不到回波。
    // 真件是 Echo 落下就能再测，仿真不能比真件多一个「卡死」。
    const base = projectAt(10);
    const cut = base.source.replace(/^[ \t]*delay_ms\(200\);[^\n]*\n/m, '');
    expect(cut, '例程源码里要找得到那句 delay_ms(200)').not.toBe(base.source);
    const r = await runExample({ ...base, source: cut }, { ms: 2500, sampleMs: 5 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const srId = r.partsByLabel['SR1'];
    expect(srId, '电路里要有 HC-SR04（SR1）').toBeTruthy();
    // 每 5ms 取一帧，数有多少帧正赶上回波高。一圈循环约 20ms（刷 LCD 慢），回波高 0.58ms；
    // 一直测下去的话 500 帧里会有十几帧赶上；卡在等回波的话第一次测完以后一帧也赶不上
    let high = 0;
    for (const f of r.frames) {
      const v = (f.parts[srId]?.view ?? {}) as { echoHigh?: boolean };
      if (v.echoHigh) high += 1;
    }
    console.log(`Q59 不延时写法：${r.frames.length} 帧里 ${high} 帧赶上回波高`);
    expect(r.frames.length, '取样帧数').toBeGreaterThan(300);
    expect(high, '一直有回波（不卡）').toBeGreaterThanOrEqual(3);
    const line = lcdLine1(r);
    const cm = readCm(line);
    expect(cm, `LCD 显示：${line?.trim()}`).not.toBeNull();
    expect(Math.abs(cm! - 10), `不延时时读数还是 10cm（显示 ${cm}）`).toBeLessThanOrEqual(1);
  }, 120000);
});
