/**
 * 电路找茬（spot-fault）的测试。
 *
 * 核心：每道题把「有毛病的电路」和「修好的电路」各真跑一遍引擎——
 * 断言毛病版目标不成立、修好版成立。面板上画的现象用的就是同一套跑法（games/spot/run.ts）。
 * 纯电路题用电路引擎同步跑；代码题用本机 SDCC 真编译 + 完整仿真引擎跑（SDCC 缺席时整组跳过）。
 */
import { describe, expect, test } from 'vitest';
import type { PartStateMap } from '@sncc/circuit';
import { SPOT_QUESTIONS, phenomenonOf, type SpotQuestion } from '../src/games/spot/questions';
import { runPureCircuit, runWithCode } from '../src/games/spot/run';
import {
  LEVEL_SCORE,
  LEVEL_TIME_MS,
  SCORE_PER_SECOND_LEFT,
  WRONG_PENALTY_MS,
  finalScore,
  loadSpotProgress,
  mergeProgress,
  saveSpotProgress,
  type QuestionResult,
  type SpotProgress,
} from '../src/games/spot/game';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';

const qById = (id: string): SpotQuestion => {
  const q = SPOT_QUESTIONS.find((x) => x.id === id);
  if (!q) throw new Error(`题库里没有 ${id}`);
  return q;
};

/** 元件运行态里的 view（LED 的 {on, burnt}、蜂鸣器的 {on} 这类） */
function view(states: PartStateMap, partId: string): Record<string, unknown> {
  return (states[partId]?.view ?? {}) as Record<string, unknown>;
}

function partOf(q: SpotQuestion, which: 'broken' | 'fixed', predicate: (type: string) => boolean): string {
  const doc = which === 'broken' ? q.broken : q.fixed;
  const p = doc.parts.find((x) => predicate(x.type));
  if (!p) throw new Error(`${q.id} 的${which === 'broken' ? '毛病版' : '修好版'}电路里找不到元件`);
  return p.id;
}

const ledOf = (q: SpotQuestion, which: 'broken' | 'fixed'): string => partOf(q, which, (t) => t === 'led');

// ───────────────────────── 题库健全性 ─────────────────────────

describe('题库健全性', () => {
  test('12 关，编号唯一，三档难度 4 / 5 / 3', () => {
    expect(SPOT_QUESTIONS).toHaveLength(12);
    expect(new Set(SPOT_QUESTIONS.map((q) => q.id)).size).toBe(12);
    expect(SPOT_QUESTIONS.filter((q) => q.tier === 'basic')).toHaveLength(4);
    expect(SPOT_QUESTIONS.filter((q) => q.tier === 'mid')).toHaveLength(5);
    expect(SPOT_QUESTIONS.filter((q) => q.tier === 'hard')).toHaveLength(3);
    // 玩的顺序：入门在前、挑战在后
    const order = SPOT_QUESTIONS.map((q) => q.tier).join(',');
    expect(order).toBe('basic,basic,basic,basic,mid,mid,mid,mid,mid,hard,hard,hard');
  });

  test('每道题：修法恰好一个对的；目标、干扰项都在毛病版电路里；goal 里的元件两张图都有', () => {
    for (const q of SPOT_QUESTIONS) {
      expect(q.fixes.length, q.id).toBeGreaterThanOrEqual(2);
      expect(q.fixes.length, q.id).toBeLessThanOrEqual(3);
      expect(q.fixes.filter((f) => f.ok), `${q.id} 应恰好一个正确修法`).toHaveLength(1);
      const inDoc = (id: string, doc: typeof q.broken): boolean =>
        doc.parts.some((p) => p.id === id) || doc.wires.some((w) => w.id === id);
      for (const id of [...q.targetIds, ...q.decoyIds]) {
        expect(inDoc(id, q.broken), `${q.id} 的 ${id} 应在毛病版电路里`).toBe(true);
      }
      expect(q.targetIds.some((id) => q.decoyIds.includes(id)), `${q.id} 目标和干扰项不应重叠`).toBe(false);
      if (q.goal.part) {
        expect(q.broken.parts.some((p) => p.id === q.goal.part), `${q.id} goal.part 在毛病版里`).toBe(true);
        expect(q.fixed.parts.some((p) => p.id === q.goal.part), `${q.id} goal.part 在修好版里`).toBe(true);
      }
      // 代码题：预按的按键这类操作在两张图里都要点得到（元件 id 两个版本一致）
      for (const c of q.run?.controls ?? []) {
        expect(q.broken.parts.some((p) => p.id === c.part), `${q.id} controls 在毛病版里`).toBe(true);
        expect(q.fixed.parts.some((p) => p.id === c.part), `${q.id} controls 在修好版里`).toBe(true);
      }
    }
  });
});

// ───────────────────────── 入门（纯电路） ─────────────────────────

describe('入门档：引擎验证', () => {
  test('led-reverse LED 接反：毛病版不亮，对调后亮（约 6mA）', () => {
    const q = qById('led-reverse');
    const bad = runPureCircuit(q.broken, q.run);
    expect(view(bad.states, q.goal.part!).on).toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    const v = view(good.states, q.goal.part!) as { on: boolean; current: number; burnt: boolean };
    expect(v.on).toBe(true);
    expect(v.current).toBeGreaterThan(0.5);
    expect(v.burnt).toBe(false);
  });

  test('bz-no-gnd 蜂鸣器负极悬空：毛病版不响，接地后响', () => {
    const q = qById('bz-no-gnd');
    const bad = runPureCircuit(q.broken, q.run);
    expect(view(bad.states, q.goal.part!).on).toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    expect(view(good.states, q.goal.part!).on).toBe(true);
  });

  test('led-burn 没串限流电阻：毛病版烧掉（burnt），串 470Ω 后正常亮', () => {
    const q = qById('led-burn');
    const bad = runPureCircuit(q.broken, q.run);
    const vb = view(bad.states, q.goal.part!) as { on: boolean; burnt: boolean };
    expect(vb.burnt, '没串电阻的灯应该烧了').toBe(true);
    expect(vb.on).toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    const vg = view(good.states, q.goal.part!) as { on: boolean; burnt: boolean; current: number };
    expect(vg.on).toBe(true);
    expect(vg.burnt).toBe(false);
    expect(vg.current).toBeGreaterThan(1);
    expect(vg.current).toBeLessThan(30);
  });

  test('seg-com 共阴管 COM 接了 VCC：全黑；改接 GND 后三段亮', () => {
    const q = qById('seg-com');
    const bad = runPureCircuit(q.broken, q.run);
    expect((view(bad.states, q.goal.part!).segments as boolean[]).filter(Boolean)).toHaveLength(0);
    const good = runPureCircuit(q.fixed, q.run);
    const segs = view(good.states, q.goal.part!).segments as boolean[];
    expect(segs.filter(Boolean).length).toBeGreaterThanOrEqual(3);
  });
});

// ───────────────────────── 进阶（纯电路） ─────────────────────────

describe('进阶档：引擎验证', () => {
  test('key-to-vcc 按键另一头接了 VCC：按住仍读到 1；改接地后按住读到 0、松开 1', () => {
    const q = qById('key-to-vcc');
    const pinOf = (states: PartStateMap): number | 'Z' => states[q.goal.part!]!.pins['P32'].logic;
    // 毛病版：图里按键已按住（q.run.controls），引脚还是 1
    const bad = runPureCircuit(q.broken, q.run);
    expect(pinOf(bad.states), '接 VCC 的按键按住也应是 1').toBe(1);
    // 修好版：按住 = 0
    const goodPressed = runPureCircuit(q.fixed, q.run);
    expect(pinOf(goodPressed.states), '改接地后按住应是 0').toBe(0);
    // 修好版：松开 = 1（内部上拉）
    const goodFree = runPureCircuit(q.fixed, { ms: q.run?.ms });
    expect(pinOf(goodFree.states), '松开应是 1').toBe(1);
  });

  test('bz-type 无源蜂鸣器当有源用：直流供电不响；换成有源的就响', () => {
    const q = qById('bz-type');
    const bad = runPureCircuit(q.broken, q.run);
    expect(view(bad.states, q.goal.part!).on).toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    expect(view(good.states, q.goal.part!).on).toBe(true);
  });

  test('seg-digit 四位数码管位选 D1 没接：全黑；D1 接地后第 1 位亮三段', () => {
    const q = qById('seg-digit');
    const bad = runPureCircuit(q.broken, q.run);
    const vb = (view(bad.states, q.goal.part!).digitSegments ?? []) as boolean[][];
    expect(vb.every((segs) => (segs ?? []).every((s) => !s)), '位选悬空应四位全黑').toBe(true);
    const good = runPureCircuit(q.fixed, q.run);
    const vg = (view(good.states, q.goal.part!).digitSegments ?? []) as boolean[][];
    expect((vg[0] ?? []).filter(Boolean).length, '第 1 位应亮 3 段').toBeGreaterThanOrEqual(3);
    // 其他三位仍然不该亮（位选只开了 D1）
    expect(vg.slice(1).every((segs) => (segs ?? []).every((s) => !s))).toBe(true);
  });

  test('p0-pull P0 没上拉：开漏输出 1 点不亮灯；加上拉后亮', () => {
    const q = qById('p0-pull');
    const bad = runPureCircuit(q.broken, q.run);
    expect(view(bad.states, q.goal.part!).on, '没上拉时 P0 拉不亮灯').toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    const v = view(good.states, q.goal.part!) as { on: boolean; current: number };
    expect(v.on).toBe(true);
    expect(v.current, '1kΩ 上拉 + 220Ω 限流：电流应在 1~10mA').toBeGreaterThan(1);
    expect(v.current).toBeLessThan(10);
  });

  test('led-series 两个 3V LED 串一起：5V 供电谁都不亮；拆成并联两支路都亮', () => {
    const q = qById('led-series');
    const bad = runPureCircuit(q.broken, q.run);
    const badIds = q.broken.parts.filter((p) => p.type === 'led').map((p) => p.id);
    expect(badIds, '毛病版里应有两盏灯').toHaveLength(2);
    for (const id of badIds) expect(view(bad.states, id).on, '串联时谁都不亮').toBe(false);
    const good = runPureCircuit(q.fixed, q.run);
    const goodIds = q.fixed.parts.filter((p) => p.type === 'led').map((p) => p.id);
    expect(goodIds).toHaveLength(2);
    for (const id of goodIds) expect(view(good.states, id).on, '并联后两盏都亮').toBe(true);
  });
});

// ───────────────────────── 挑战（代码 + 电路，真编译） ─────────────────────────

const skipNoSdcc = !findSdcc().status.found;
const localCompile = (source: string, model: 'small' | 'large') => compile({ source, model });

describe.skipIf(skipNoSdcc)('挑战档：真编译 + 真仿真验证', () => {
  test('uart-cross 串口线没交叉：电脑收不到一个字节；交叉接好后收到 Hello', async () => {
    const q = qById('uart-cross');
    expect(q.code, '这道题应有参考程序').toBeTruthy();
    const bad = await runWithCode(q.broken, q.code!, { goalPart: 'none', ms: q.codeRun!.ms }, localCompile);
    expect(bad.ok, `毛病版应编译通过：${bad.error ?? ''}`).toBe(true);
    expect(bad.serial, '直排接法应一个字节都收不到').toBe('');
    const good = await runWithCode(q.fixed, q.fixedCode ?? q.code!, { goalPart: 'none', ms: q.codeRun!.ms }, localCompile);
    expect(good.ok).toBe(true);
    expect(good.serial, '交叉接好应收到开机问候').toContain('Hello');
  }, 120000);

  test('timer-tr0 定时器没启动：灯一直灭；补上 TR0=1 后灯在闪', async () => {
    const q = qById('timer-tr0');
    const bad = await runWithCode(q.broken, q.code!, { goalPart: q.goal.part!, ms: q.codeRun!.ms, sampleMs: q.codeRun!.sampleMs }, localCompile);
    expect(bad.ok).toBe(true);
    expect(bad.transitions, '没启动定时器应一次都不闪').toBe(0);
    expect(bad.goalSamples.every((s) => !s.on), '灯应一直灭着').toBe(true);
    const good = await runWithCode(q.fixed, q.fixedCode!, { goalPart: q.goal.part!, ms: q.codeRun!.ms, sampleMs: q.codeRun!.sampleMs }, localCompile);
    expect(good.ok).toBe(true);
    expect(good.transitions, '50ms 翻一次，400ms 里至少 5 次').toBeGreaterThanOrEqual(5);
  }, 120000);

  test('active-low 点亮写反：LED=1 灯不亮；LED=0 灯亮', async () => {
    const q = qById('active-low');
    const bad = await runWithCode(q.broken, q.code!, { goalPart: q.goal.part!, ms: q.codeRun!.ms }, localCompile);
    expect(bad.ok).toBe(true);
    expect(view(bad.states, q.goal.part!).on, '写 1 应不亮（低电平点亮）').toBe(false);
    const good = await runWithCode(q.fixed, q.fixedCode!, { goalPart: q.goal.part!, ms: q.codeRun!.ms }, localCompile);
    expect(good.ok).toBe(true);
    expect(view(good.states, q.goal.part!).on, '写 0 应点亮').toBe(true);
  }, 120000);
});

// ───────────────────────── 现象文案 ─────────────────────────

describe('phenomenonOf：跑完的结果翻译成学生看得懂的话', () => {
  test('灯不亮 / 亮 / 烧了，蜂鸣器响不响，引脚悬空', () => {
    const ql = qById('led-reverse');
    const bad = runPureCircuit(ql.broken, ql.run);
    expect(phenomenonOf(ql, bad)).toBe('灯不亮');
    const good = runPureCircuit(ql.fixed, ql.run);
    expect(phenomenonOf(ql, good)).toContain('灯亮着');

    const qb = qById('bz-no-gnd');
    expect(phenomenonOf(qb, runPureCircuit(qb.broken, qb.run))).toBe('不响');
    expect(phenomenonOf(qb, runPureCircuit(qb.fixed, qb.run))).toContain('响了');

    const qburn = qById('led-burn');
    expect(phenomenonOf(qburn, runPureCircuit(qburn.broken, qburn.run))).toContain('烧了');

    const qk = qById('key-to-vcc');
    expect(phenomenonOf(qk, runPureCircuit(qk.broken, qk.run))).toContain('P32 = 1');
  });
});

// ───────────────────────── 规则和存档 ─────────────────────────

describe('计分和进度存档', () => {
  test('常量：每关 90 秒，点错扣 10 秒', () => {
    expect(LEVEL_TIME_MS).toBe(90_000);
    expect(WRONG_PENALTY_MS).toBe(10_000);
  });

  test('finalScore：过一关 100 分 + 剩余秒数 ×2；没过的关不计分', () => {
    const rs: QuestionResult[] = [
      { id: 'a', ok: true, timeLeftMs: 60_000, wrong: 0 }, // 100 + 60×2 = 220
      { id: 'b', ok: true, timeLeftMs: 0, wrong: 3 }, // 100（压线过关）
      { id: 'c', ok: false, timeLeftMs: 0, wrong: 1 }, // 0
    ];
    expect(finalScore(rs)).toBe(LEVEL_SCORE * 2 + 120 + 0);
    expect(finalScore(rs)).toBe(320);
    expect(SCORE_PER_SECOND_LEFT).toBe(2);
  });

  test('mergeProgress：并过关卡（去重）、局数 +1、最高分取大', () => {
    const prev: SpotProgress = { best: 300, clearedIds: ['led-reverse', 'bz-no-gnd'], runs: 2 };
    const rs: QuestionResult[] = [
      { id: 'bz-no-gnd', ok: true, timeLeftMs: 10_000, wrong: 0 }, // 已经过过，不重复
      { id: 'seg-com', ok: true, timeLeftMs: 5_000, wrong: 1 },
    ];
    const next = mergeProgress(prev, rs, 250);
    expect(next.best).toBe(300);
    expect(next.clearedIds.filter((x) => x === 'bz-no-gnd')).toHaveLength(1);
    expect(next.clearedIds).toContain('seg-com');
    expect(next.clearedIds).toHaveLength(3);
    expect(next.runs).toBe(3);
  });

  test('进度存档读写走 sncc.spotfault.v1，坏数据当没有', () => {
    const store = new Map<string, string>();
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = fake;
    try {
      expect(loadSpotProgress().best).toBe(0);
      saveSpotProgress({ best: 420, clearedIds: ['led-reverse'], runs: 1 });
      expect(store.get('sncc.spotfault.v1')).toContain('420');
      expect(loadSpotProgress().best).toBe(420);
      expect(loadSpotProgress().clearedIds).toEqual(['led-reverse']);
      store.set('sncc.spotfault.v1', '{{坏数据');
      expect(loadSpotProgress().best).toBe(0);
    } finally {
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  });
});
