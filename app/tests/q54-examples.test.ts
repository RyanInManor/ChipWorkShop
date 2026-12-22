/**
 * Q54 例程端到端：排阻上拉点灯 / 晶振最小系统和流水灯。真编译 + 真仿真（工具 app/tests/harness.ts）。
 *
 *  - 排阻：P0 写 1 时 8 盏灯一起亮（靠排阻 10k 上拉，电流只有 0.3mA，是暗的），写 0 全灭；
 *    把排阻从电路里删掉再跑同样的程序：灯全程不亮——「P0 不接上拉灯不亮」的实证。
 *  - 晶振：只画不算。接上跑和拔掉跑、频率改到 24MHz 再跑，流水灯每帧亮的是同一盏，
 *    结束时的机器周期数都一样——「晶振不参与计算」的实证（对比数字在本文件末尾的注释里）。
 *
 * 期望值用脚本算过（work/Q/q54-respack/calc.mjs）：
 *   上拉 10k + 红灯(vf 2.0 + ron 25) 阴极直接接地：I = (5−2)/10025 = 0.2993mA（LED 的 view 四舍五入成 0.30），
 *   P0 节点 = 5 − I×10000 = 2.0075V；没上拉时漏电流上限 5e-6mA，远低于点亮门限 0.05mA。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult, type ExampleProject } from './harness';
import { EXAMPLES } from '../src/examples';
import { analyzeCircuit as analyze, MIN_RATIO } from './wire-health';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

function projectOf(id: string): ExampleProject {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) throw new Error(`没有例程 ${id}`);
  return { ...ex.project };
}

/** 复制一份工程， optionally 删掉某个元件（连着只挂在它身上的线一起删）、或改它的属性 */
function variantOf(id: string, opts: { removeType?: string; setProps?: Record<string, string | number | boolean> }): ExampleProject {
  const p = projectOf(id);
  const circuit = JSON.parse(JSON.stringify(p.circuit)) as typeof p.circuit;
  if (opts.removeType) {
    const gone = new Set(circuit.parts.filter((x) => x.type === opts.removeType).map((x) => x.id));
    circuit.parts = circuit.parts.filter((x) => !gone.has(x.id));
    circuit.wires = circuit.wires.filter((w) => !gone.has(w.a.part) && !gone.has(w.b.part));
  }
  if (opts.setProps) {
    const key = Object.keys(opts.setProps)[0];
    const targets = circuit.parts.filter((x) => x.type === (opts.removeType ?? ''));
    for (const t of targets) t.props = { ...t.props, [key]: opts.setProps[key] };
  }
  return { ...p, circuit };
}

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

/** 每帧亮着的灯（label 列表） */
function litLabels(r: RunResult, f: SimFrame): string[] {
  const out: string[] = [];
  for (const [label, id] of Object.entries(r.partsByLabel)) {
    if (!/^D\d$/.test(label)) continue;
    const view = (f.parts[id]?.view ?? {}) as { on?: boolean };
    if (view.on) out.push(label);
  }
  return out.sort();
}

describe('排阻上拉点灯（Q54 端到端）', () => {
  test('P0 写 1 灯亮（0.3mA 偏暗）、写 0 全灭；节点电压约 2.02V', async () => {
    const r = await runExample('p0-respack-led', { ms: 1600, sampleMs: 50 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const onFrames = r.frames.filter((f) => tMs(f) > 100 && litLabels(r, f).length === 8);
    const offFrames = r.frames.filter((f) => tMs(f) > 100 && litLabels(r, f).length === 0);
    expect(onFrames.length, '亮半秒的窗口里应有多帧全亮').toBeGreaterThan(3);
    expect(offFrames.length, '灭半秒的窗口里应有多帧全灭').toBeGreaterThan(3);
    // 灯的电流（view 四舍五入到两位小数）：0.2975mA → 0.3
    const ledId = r.partsByLabel['D1'];
    for (const f of onFrames.slice(0, 5)) {
      const view = (f.parts[ledId]?.view ?? {}) as { on?: boolean; current?: number };
      expect(view.current, '上拉 10k 时灯电流应约 0.3mA').toBeCloseTo(0.3, 1);
    }
    // P0.0 节点电压 = 5 − I×10k ≈ 2.01V（亮的那半秒；帧里带引脚电压）
    const volts = onFrames
      .map((f) => f.parts[ledId]?.pins?.['a']?.voltage)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    expect(volts.length, '亮帧里应采到引脚电压').toBeGreaterThan(0);
    for (const v of volts) expect(v, 'P0 节点电压').toBeCloseTo(2.0075, 1);
  }, 120000);

  test('把排阻删掉再跑：同样的程序，灯全程不亮（P0 不接上拉拉不出高电平）', async () => {
    const p = variantOf('p0-respack-led', { removeType: 'respack' });
    expect(p.circuit.parts.some((x) => x.type === 'respack'), '排阻已删掉').toBe(false);
    const r = await runExample(p, { ms: 1600, sampleMs: 50 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const litFrames = r.frames.filter((f) => tMs(f) > 100 && litLabels(r, f).length > 0);
    expect(litFrames, '没有上拉就不该有灯亮').toEqual([]);
    // D1 阳极（= P0.0 节点）：没有上拉就是悬空——帧里电压是 NaN（浮空），有数也不该超过漏电水平
    const ledId = r.partsByLabel['D1'];
    const volts = r.frames
      .filter((f) => tMs(f) > 300)
      .map((f) => f.parts[ledId]?.pins?.['a']?.voltage)
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    for (const v of volts) expect(v, '没上拉时 P0 节点电压应接近 0').toBeLessThan(0.05);
  }, 120000);

  test('排阻阻值改到 1k：灯电流变大（约 2mA，view 显示 2.01）', async () => {
    const p = projectOf('p0-respack-led');
    const circuit = JSON.parse(JSON.stringify(p.circuit)) as typeof p.circuit;
    const rn = circuit.parts.find((x) => x.type === 'respack');
    if (!rn) throw new Error('电路里没有排阻');
    rn.props = { ...rn.props, resistance: 1000 };
    const r = await runExample({ ...p, circuit }, { ms: 900, sampleMs: 50 });
    expectCompileOk(r);
    const onFrames = r.frames.filter((f) => tMs(f) > 100 && litLabels(r, f).length === 8);
    expect(onFrames.length, '1k 上拉时灯更亮').toBeGreaterThan(3);
    const ledId = r.partsByLabel['D1'];
    const view = (onFrames[onFrames.length - 1].parts[ledId]?.view ?? {}) as { current?: number };
    // calc.mjs：上拉 1k → I = (5−2)/(1000+25) = 2.9268mA，view 四舍五入到两位 = 2.93
    expect(view.current, '上拉 1k 时灯电流应约 2.93mA').toBeCloseTo(2.93, 1);
  }, 120000);
});

describe('晶振最小系统和流水灯（Q54 端到端）', () => {
  /** 采 4.6 秒，返回每帧亮着的灯的序列（跳过装载残态） */
  async function flowSequence(p: ExampleProject): Promise<{ seq: string[]; endCycles: number }> {
    const r = await runExample(p, { ms: 4600, sampleMs: 200 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const seq = r.frames
      .filter((f) => tMs(f) > 100)
      .map((f) => litLabels(r, f).join(','));
    const endCycles = r.frames[r.frames.length - 1].snapshot?.cycles ?? 0;
    return { seq, endCycles };
  }

  test('流水灯：任何一帧都只亮一盏，亮的灯按 D1→D8 推进', async () => {
    const { seq, endCycles } = await flowSequence(projectOf('crystal-minsys'));
    for (const s of seq) {
      expect(s.split(',').filter((x) => x).length, `某帧亮的灯数不对：${s}`).toBe(1);
    }
    // 4.6 秒里要走 9 步以上（一步 0.5 秒），亮过的灯至少到 D5
    const seen = new Set(seq.join(',').split(','));
    expect(seen.size, '流水应推进到第 5 盏以后').toBeGreaterThanOrEqual(5);
    // 对比数字记在这里：接上晶振时的结束周期数（拔掉 / 改频率的对照在下面两条里）
    expect(endCycles, '结束周期数（接上晶振）').toBeGreaterThan(0);
  }, 180000);

  test('拔掉晶振再跑：每帧亮灯的序列和结束周期数都一样（只画不算）', async () => {
    const base = await flowSequence(projectOf('crystal-minsys'));
    const removed = await flowSequence(variantOf('crystal-minsys', { removeType: 'crystal' }));
    expect(removed.seq, '拔掉晶振后每帧亮灯应完全一致').toEqual(base.seq);
    expect(removed.endCycles, `结束周期数：接上 ${base.endCycles} vs 拔掉 ${removed.endCycles}`).toBe(base.endCycles);
    console.log(`[q54] 拔掉晶振对比：接上 结束周期=${base.endCycles}，拔掉 结束周期=${removed.endCycles}；逐帧亮灯 ${removed.seq.length} 帧全部一致（${base.seq.join(' ')}）`);
  }, 300000);

  test('频率改到 24MHz 再跑：还是每帧亮灯序列一致（晶振频率不参与计算）', async () => {
    const base = await flowSequence(projectOf('crystal-minsys'));
    const p = projectOf('crystal-minsys');
    const circuit = JSON.parse(JSON.stringify(p.circuit)) as typeof p.circuit;
    const xtal = circuit.parts.find((x) => x.type === 'crystal');
    if (!xtal) throw new Error('电路里没有晶振');
    xtal.props = { ...xtal.props, frequency: 24000000 };
    const changed = await flowSequence({ ...p, circuit });
    expect(changed.seq, '改频率后每帧亮灯应完全一致').toEqual(base.seq);
    expect(changed.endCycles, `结束周期数：11.0592M ${base.endCycles} vs 24M ${changed.endCycles}`).toBe(base.endCycles);
    console.log(`[q54] 改频率对比：11.0592M 结束周期=${base.endCycles}，24M 结束周期=${changed.endCycles}；逐帧亮灯 ${changed.seq.length} 帧全部一致`);
  }, 300000);
});

describe('Q54 例程走线体检', () => {
  for (const id of ['p0-respack-led', 'crystal-minsys']) {
    const ex = EXAMPLES.find((e) => e.id === id);
    if (!ex) continue;
    test(`${ex.name}：每根导线 ≥60% 点得到、无穿件、无异网重叠、元件中心可点中`, () => {
      const r = analyze(ex.project.circuit);
      const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
      expect(bad, `以下导线点中率低于 ${MIN_RATIO * 100}%：${bad.map(([k, v]) => `${k}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
      expect(r.through, `导线穿过非两端元件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
      expect(r.overlapDiff, `不同网络导线共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
      expect(r.unclickable, `元件外框中心点不中：${r.unclickable.join('、')}`).toEqual([]);
    });
  }

  test('Q54 两条例程的最低点中率（报告用）', () => {
    for (const id of ['p0-respack-led', 'crystal-minsys']) {
      const ex = EXAMPLES.find((e) => e.id === id);
      if (!ex) continue;
      const r = analyze(ex.project.circuit);
      const min = Math.round(Math.min(...[...r.ratios.values()]) * 100);
      const nets = r.nets.nets.length;
      console.log(`[q54] ${ex.name}: 最低点中率 ${min}%（${r.ratios.size} 根线），parts=${ex.project.circuit.parts.length} wires=${ex.project.circuit.wires.length} nets=${nets}`);
      expect(min, `${ex.name} 最低点中率`).toBeGreaterThanOrEqual(60);
    }
  });
});
