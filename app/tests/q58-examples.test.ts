/**
 * Q58：ULN2003 例程端到端（真编译 + 真仿真，跑法照 harness.ts）+ 走线体检。
 *
 * 例程「ULN2003 驱动灯和电机」：P1.0→IN1→OUT1 接电机、P1.1→IN2→OUT2 接灯（低电平亮）。
 * 程序让电机和灯轮流开（各 0.3 秒）；按住 KEY1 输入全拉低、全停；松开接着轮流。
 * 走线体检：点中率 ≥60%、不穿件、不同网络不重叠、元件中心可点中（app/tests/wire-health.ts）。
 */
import { describe, expect, it, test } from 'vitest';
import { setRealism } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { analyzeCircuit, MIN_RATIO } from './wire-health';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';

const CLOCK = 11_059_200;
const EX = EXAMPLES.find((e) => e.id === 'uln2003-driver');

describe('ULN2003 例程走线体检（Q58）', () => {
  it('每根线点中率 ≥60%、不穿件、不共线重叠、中心可点中', () => {
    if (!EX) throw new Error('例程 uln2003-driver 不在清单里');
    const r = analyzeCircuit(EX.project.circuit);
    const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
    expect(bad, `点中率低于 ${MIN_RATIO * 100}%：${bad.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
    expect(r.through, `穿件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
    expect(r.overlapDiff, `共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
    expect(r.unclickable, `中心点不中：${r.unclickable.join('、')}`).toEqual([]);
    // 最低点中率（报告用）
    const min = Math.min(...r.ratios.values());
    expect(min, '最低点中率应 ≥75%（比 60% 的门槛多留余量）').toBeGreaterThanOrEqual(0.75);
  });
});

function tMs(f: { snapshot?: { cycles?: number } }): number {
  return cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

describe.skipIf(!hasSdcc())('ULN2003 例程端到端（Q58）', () => {
  test('电机和灯轮流开各 0.3 秒；按住 KEY1 全停；松开恢复轮流', async () => {
    const r = await runExample('uln2003-driver', {
      ms: 3200,
      sampleMs: 50,
      steps: [
        { atMs: 1100, partLabel: 'KEY1', control: 'press', value: true },
        { atMs: 2600, partLabel: 'KEY1', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const ledId = r.partsByLabel['LED1'];
    const motorId = r.partsByLabel['M1'];
    if (!ledId || !motorId) throw new Error(`电路里找不到 LED1/M1（有的：${Object.keys(r.partsByLabel).join('、')}）`);
    const ledOn = (f: (typeof r.frames)[number]) => ((f.parts[ledId]?.view ?? {}) as { on?: boolean }).on === true;
    const motorSpd = (f: (typeof r.frames)[number]) => ((f.parts[motorId]?.view ?? {}) as { speed?: number }).speed ?? 0;

    // 电机相（0~300ms、600~900ms）：电机在转、灯灭
    const motorPhase = r.frames.filter((f) => tMs(f) > 80 && tMs(f) < 280 && !ledOn(f) && motorSpd(f) > 0.5);
    expect(motorPhase.length, '前 0.3 秒应是电机相（电机转、灯灭）').toBeGreaterThan(2);
    // 灯相（300~600ms）：灯亮、电机停（12ms 惯性，50ms 后只剩 2.6%）
    const ledPhase = r.frames.filter((f) => tMs(f) > 350 && tMs(f) < 580 && ledOn(f) && motorSpd(f) < 0.1);
    expect(ledPhase.length, '0.3~0.6 秒应是灯相（灯亮、电机停）').toBeGreaterThan(2);
    // 第二个电机相：600~900ms 电机又转起来
    const motorPhase2 = r.frames.filter((f) => tMs(f) > 650 && tMs(f) < 880 && !ledOn(f) && motorSpd(f) > 0.5);
    expect(motorPhase2.length, '0.6~0.9 秒回到电机相').toBeGreaterThan(2);
    // 按住 KEY1（1100ms 按下，最迟 1201ms 生效）：全程全停
    const pressed = r.frames.filter((f) => tMs(f) > 1300 && tMs(f) < 2500);
    expect(pressed.length, '按住期间应有采样帧').toBeGreaterThan(10);
    for (const f of pressed) {
      expect(ledOn(f), `t=${tMs(f).toFixed(0)}ms 按住期间灯不该亮`).toBe(false);
      expect(motorSpd(f), `t=${tMs(f).toFixed(0)}ms 按住期间电机不该转`).toBeLessThan(0.05);
    }
    // 松开（2600ms）：回到电机相
    const after = r.frames.filter((f) => tMs(f) > 2700 && tMs(f) < 3000 && !ledOn(f) && motorSpd(f) > 0.5);
    expect(after.length, '松开后应恢复电机相').toBeGreaterThan(2);
  }, 120000);

  test('例程里是小电机：开着「电机算真实负载」时，经 OUT1 灌的电流在 20~60mA（口线直接驱动时输入只有 0.29mA，真芯片只带得动这么多）', async () => {
    // 2026-12-21 主会话加：原来电机用默认的 10Ω 绕组，开着真实负载时要吃约 390mA。真芯片输入 0.29mA 时灌不动这么多
    // （手册：灌 200mA 要 0.93mA 输入），仿真里却满速转——例程得是真板上也成立的样子。
    // 默认配置里电机不算真实负载（不耗电流），所以要先把「电机算真实负载」打开再量，量完马上关回去。
    setRealism({ motorLoad: true });
    let r: RunResult;
    try {
      r = await runExample('uln2003-driver', { ms: 600, sampleMs: 20 });
    } finally {
      setRealism({ motorLoad: false });
    }
    expectCompileOk(r);
    const ulnId = r.partsByLabel['ULN1'];
    const motorId = r.partsByLabel['M1'];
    if (!ulnId || !motorId) throw new Error(`电路里找不到 ULN1/M1（有的：${Object.keys(r.partsByLabel).join('、')}）`);
    const sink = (f: (typeof r.frames)[number]): number => ((f.parts[ulnId]?.view ?? {}) as { sinkMa?: number[] }).sinkMa?.[0] ?? 0;
    const motorPhase = r.frames.filter((f) => tMs(f) > 150 && tMs(f) < 280);
    expect(motorPhase.length, '电机相要有采样帧').toBeGreaterThan(3);
    const worst = Math.max(...motorPhase.map(sink));
    console.log(`Q58 实测：电机经 OUT1 灌 ${worst.toFixed(1)}mA`);
    expect(worst, `电机经 OUT1 灌 ${worst.toFixed(1)}mA：要大于 20mA（真在带电机）`).toBeGreaterThan(20);
    expect(worst, `电机经 OUT1 灌 ${worst.toFixed(1)}mA：要小于 60mA（口线直驱带得动的小电机）`).toBeLessThan(60);
  }, 120000);
});

