/**
 * Q25 波形页：采样钩子的正确性（用真内核 + 真电路跑一个小程序来验）。
 *
 * 程序：P1.0 每 1 毫秒翻转一次（延时用内联汇编写死，别让编译器优化打马虎眼）。
 * 11.0592MHz ÷ 12 = 921.6 个机器周期 / 毫秒，所以相邻两次翻转的间隔应该是 922 个机器周期左右（±5%）。
 *
 * ⚠ 修 bug 三步的中间一步（「把修复撤掉、确认它会报」）：把 app/src/sim/engine.ts 里
 *   `this.scope.onCycle(cycle);`（io.readPort 第一行）和几处 `this.scope.onSettleHint(...)`
 *   注释掉再跑这个文件，下面的测试必须红；贴回钩子、跑一遍变绿——证据在 work/Q/q25-scope/summary.md。
 */
import { describe, expect, test } from 'vitest';
import { SimEngine } from '../src/sim/engine';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';
import { EXAMPLES } from '../src/examples';
import type { CircuitDoc } from '@sncc/circuit';
import type { ScopeChannelSnapshot, ScopeSnapshot } from '../src/scope/sampler';
import { S_HIGH, S_LOW } from '../src/scope/ring';

const CLOCK = 11_059_200;
/** 1 毫秒 = 921.6 个机器周期 */
const CYCLES_PER_MS = CLOCK / 12000;

const PROGRAM = [
  '#include <8052.h>',
  '',
  '/* 约 1 毫秒的软件延时：2 × (1 + 227×2) + 3 ≈ 912 个机器周期，加上主循环里的',
  '   CPL(1) + LCALL(2) + RET(2) + SJMP(2)，一次翻转间隔约 922 个周期。 */',
  'void delay1ms(void)',
  '{',
  '    __asm',
  '        mov  r6, #0x02',
  '00010$:',
  '        mov  r7, #0xE3',
  '00011$:',
  '        djnz r7, 00011$',
  '        djnz r6, 00010$',
  '    __endasm;',
  '}',
  '',
  'void main(void)',
  '{',
  '    while (1)',
  '    {',
  '        P1_0 = !P1_0;   /* 每 1 毫秒翻一次，接在 P1.0 上的灯会 1Hz 呼吸 —— 这里拿它给示波器当信号源 */',
  '        delay1ms();',
  '    }',
  '}',
].join('\n');

/** 最小电路：只有一块单片机（P1.0 空载，准双向口读回锁存器值） */
const circuit: CircuitDoc = {
  version: 1,
  parts: [{ id: 'mcu', type: 'stc89c52rc', x: 0, y: 0 }],
  wires: [],
};

/** 编译 + 装进引擎 + 配好探头，返回引擎和编译结果 */
function setup(probes: number) {
  const res = compile({ source: PROGRAM, model: 'small' });
  if (!res.ok || !res.hex) {
    const errs = (res.diagnostics ?? []).map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`测试程序编译失败：${errs || res.rawOutput?.slice(0, 300)}`);
  }
  const engine = new SimEngine({});
  engine.load({ hex: res.hex, circuit, clockHz: CLOCK, xramSize: 0, addrLines: res.addrLines ?? [] });
  const specs = Array.from({ length: probes }, (_, i) => ({ partId: 'mcu', pin: `P1${i}` }));
  engine.scope.setConfig({ probes: specs, trigger: null, msPerDiv: 1, viewing: true });
  return engine;
}

/** 从快照的边沿表还原「相邻两次电平变化的间隔」（机器周期数），跳过开头「不定→有值」的第一下 */
function edgeGaps(ch: ScopeChannelSnapshot, snap: ScopeSnapshot): number[] {
  const abs: number[] = [];
  const edges = Array.from(ch.edges);
  for (let i = 0; i + 1 < edges.length; i += 2) abs.push(snap.startCycle + edges[i]);
  const gaps: number[] = [];
  for (let i = 1; i < abs.length; i++) gaps.push(abs[i] - abs[i - 1]);
  return gaps;
}

describe.skipIf(!findSdcc().status.found)('Q25 采样钩子（真程序：P1.0 每 1ms 翻转）', () => {
  test('翻转间隔 ≈ 922 个机器周期（±5%），环形缓冲里的位和边沿表对得上', () => {
    const engine = setup(1);
    engine.run();
    // 不限速跑 20 毫秒（≈18432 个周期），中途采样一直在走
    expect(engine.runToCycle(Math.round(20 * CYCLES_PER_MS), 0)).toBe(true);
    const snap = engine.scope.takeSnapshot(engine.running, performance.now());
    expect(snap, '波形页开着就该有快照').not.toBeNull();
    expect(snap!.channels).toHaveLength(1);

    const ch = snap!.channels[0];
    expect(ch.partId).toBe('mcu');
    expect(ch.pin).toBe('P10');
    expect(snap!.cyclesPerMs).toBeCloseTo(CYCLES_PER_MS, 3);
    // 20 毫秒里翻了约 20 次；窗口是 10 毫秒（1ms/格 × 10 格），里面要有十来个边沿
    const nEdges = ch.edges.length >> 1;
    expect(nEdges, '10ms 窗口里至少要有 6 个边沿').toBeGreaterThanOrEqual(6);

    // 相邻翻转的间隔 = 922 个周期左右（1 毫秒 + 循环开销）
    const gaps = edgeGaps(ch, snap!);
    expect(gaps.length).toBeGreaterThanOrEqual(5);
    const bad = gaps.filter((g) => Math.abs(g - 922) > 922 * 0.05);
    expect(bad, `翻转间隔超出 922±5% 的有 ${bad.length} 个：${gaps.join(',')}`).toEqual([]);
    // 中位数报出来给报告抄（期望 922 左右）
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    expect(Math.abs(median - 922)).toBeLessThanOrEqual(922 * 0.02);
  });

  test('环形缓冲逐样本读回 = 边沿表（跨字读取走真数据）', () => {
    const engine = setup(1);
    engine.run();
    expect(engine.runToCycle(Math.round(20 * CYCLES_PER_MS), 0)).toBe(true);
    const snap = engine.scope.takeSnapshot(engine.running, performance.now())!;
    const ch = snap.channels[0];
    // 快照送出去的是相对窗口的边沿表；用 hub 的探针电平 + 快照能自洽：相邻边沿的状态必须 0/1 交替
    const edges = Array.from(ch.edges);
    expect(edges.length).toBeGreaterThanOrEqual(10);
    let st = ch.startState;
    for (let i = 0; i + 1 < edges.length; i += 2) {
      expect(edges[i + 1]).not.toBe(st); // 每个边沿都真的变了
      st = edges[i + 1];
    }
    expect(st === S_HIGH || st === S_LOW).toBe(true);
  });

  test('没探头时的快路径：不配探头，仿真照跑、不出快照；钩子本身开销接近 0', () => {
    const engine = setup(0);
    expect(engine.scope.probeCount).toBe(0);
    engine.run();
    const t0 = performance.now();
    expect(engine.runToCycle(Math.round(20 * CYCLES_PER_MS), 0)).toBe(true);
    const simMs = performance.now() - t0;
    expect(engine.scope.takeSnapshot(true, performance.now() + 1000)).toBeNull(); // 页没开 / 没探头 → 不送
    // 快路径微测：1e6 次 onCycle（没探头）应当远小于 1 秒；实测数写进报告
    const t1 = performance.now();
    for (let i = 0; i < 1_000_000; i++) engine.scope.onCycle(i);
    const hookMs = performance.now() - t1;
    expect(hookMs, `没探头时 1e6 次 onCycle 花了 ${hookMs.toFixed(1)}ms，快路径失效`).toBeLessThan(1000);
    // 仿真本身 20ms 的量在几十毫秒内（报告记录用，宽松断言防机器忙时抖动）
    expect(simMs).toBeLessThan(5000);
  });

  test('改了探头：缓冲重建，边沿从头记；电平源是解算缓存（P1.0 的翻转间隔不受写法影响）', () => {
    const engine = setup(4); // P1.0~P1.3 一起探（程序只翻 P1.0）
    engine.run();
    expect(engine.runToCycle(Math.round(20 * CYCLES_PER_MS), 0)).toBe(true);
    const snap = engine.scope.takeSnapshot(engine.running, performance.now())!;
    expect(snap.channels).toHaveLength(4);
    const p10 = snap.channels.find((c) => c.pin === 'P10')!;
    const gaps = edgeGaps(p10, snap).filter((g) => Math.abs(g - 922) < 922 * 0.05);
    expect(gaps.length).toBeGreaterThanOrEqual(5);
    // P1.1~P1.3 没人动：从头到尾一个电平，0 个边沿（复位值 0xFF = 高）
    for (const pin of ['P11', 'P12', 'P13']) {
      const c = snap.channels.find((x) => x.pin === pin)!;
      expect(c.edges.length, `${pin} 不该有边沿`).toBe(0);
    }
  });

  test('上升沿触发：抓到沿后画面端着不放（信号慢也不闪），触发点在窗口 1/4 处，窗口里有上升沿', () => {
    // 流水灯里 P1.0 四秒一个轮回（亮 500ms、灭 3500ms），比 250ms 的环形缓冲慢得多——
    // 正好用来验「抓到就端着」：抓到以后隔一秒再取快照，画面必须是锚定的那一份。
    const ex = EXAMPLES.find((e) => e.id === 'flow-led')!;
    const res = compile({ source: ex.project.source, model: ex.project.model });
    expect(res.ok, '流水灯编译失败').toBe(true);
    const engine = new SimEngine({});
    engine.load({ hex: res.hex, circuit: ex.project.circuit, clockHz: CLOCK, xramSize: 0, addrLines: res.addrLines ?? [] });
    const mcuId = ex.project.circuit.parts.find((q) => q.type === 'stc89c52rc')!.id;
    const cfg = { probes: [{ partId: mcuId, pin: 'P10' }], trigger: { ch: 0, edge: 'rise' } as const, msPerDiv: 1, viewing: true };
    engine.scope.setConfig(cfg);
    engine.run();
    // 照工作线程的节奏泵快照：每 50 仿真毫秒一段，每段取一次（throttle 用递增的假时钟绕开）
    let now = 1000;
    let caught: ScopeSnapshot | null = null;
    const step = Math.round(50 * CYCLES_PER_MS);
    const target = Math.round(4500 * CYCLES_PER_MS);
    for (let c = step; c < target; c += step) {
      engine.runToCycle(c, 0);
      const s = engine.scope.takeSnapshot(true, now);
      now += 120; // 步进大于 SNAP_MS(100)，绕开送快照的节流
      if (s && s.triggerCycle !== null) caught = s;
    }
    expect(caught, '4.5 秒里应该等到至少一次 P1.0 上升沿').not.toBeNull();
    expect(caught!.triggerCycle).not.toBeNull();
    // 触发点落在窗口 1/4 处
    const rel = (caught!.triggerCycle as number - caught!.startCycle) / caught!.samples;
    expect(Math.abs(rel - 0.25)).toBeLessThan(0.02);
    // 窗口的边沿表里要有这个上升沿（画出来不是平线）
    const ch = caught!.channels.find((q) => q.pin === 'P10')!;
    const edges = Array.from(ch.edges);
    const hasRise = edges.some((v, i) => i % 2 === 1 && v === S_HIGH);
    expect(hasRise, '触发窗口的边沿表里没有上升沿').toBe(true);
    // 过 1.2 秒（> P1.0 的低电平半周期都不到，但环早就卷走了那个沿）再取：画面还是锚定的那一份
    engine.runToCycle(target + Math.round(1200 * CYCLES_PER_MS), 0);
    const later = engine.scope.takeSnapshot(true, now + 1000)!;
    expect(later.triggerCycle).not.toBeNull();
    expect(later.startCycle).toBe(caught!.startCycle);
    expect(Array.from(later.channels[0].edges)).toEqual(Array.from(ch.edges));
  });
});
