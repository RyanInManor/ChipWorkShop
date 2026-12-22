/**
 * 手快的一下点击不能丢（12-18 作者：「大按钮都没效果的，全面审核」）。
 *
 * 按下和松开之间一刀仿真都没跑过（手很快；或者界面卡了一下，按下和松开挤在一起送到仿真线程——冒烟里「瞬间点一下」
 * 在机器忙时就漏过一次），以前单片机根本没见到按键按下：按键在电路里是一段「按下才通」的路，没人读它就等于没按。
 * 现在按下至少保持 MIN_PRESS_MS 的仿真时间再松开（真按键按一下也至少十几毫秒）。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { SimEngine } from '../src/sim/engine';
import type { SimFrame } from '../src/sim/protocol';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';
import { msToCycles } from './harness';

/** 没有 SDCC 就编译不了，整组跳过 */
const skipNoSdcc = !findSdcc().status.found;

function build(exampleId: string) {
  const project = EXAMPLES.find((e) => e.id === exampleId)!.project;
  const res = compile({ source: project.source, model: project.model });
  const frames: SimFrame[] = [];
  const engine = new SimEngine({
    onFrame: (f) => frames.push(f),
    onStopped: () => {},
  });
  engine.load({ hex: res.hex ?? '', circuit: project.circuit, clockHz: project.clockHz, xramSize: 0, addrLines: res.addrLines ?? [] });
  const partId = (label: string): string => {
    const p = project.circuit.parts.find((q) => q.label === label);
    if (!p) throw new Error(`电路里找不到 ${label}`);
    return p.id;
  };
  const ms = (n: number): number => msToCycles(n, project.clockHz);
  return { project, res, frames, engine, partId, ms };
}

type Built = ReturnType<typeof build>;

const view = (b: Built, f: SimFrame, id: string): Record<string, unknown> => (f.parts[id]?.view ?? {}) as Record<string, unknown>;

describe.skipIf(skipNoSdcc)('手快的一下点击', () => {
  test('按键控制 LED：按下和松开挤在同一瞬间，灯也要亮一下（按下至少保持 20 毫秒仿真时间）', () => {
    const b = build('key-led');
    expect(b.res.ok, JSON.stringify(b.res.diagnostics ?? [])).toBe(true);
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    const t0 = b.ms(300);
    b.engine.runToCycle(t0);
    b.frames.length = 0;
    b.engine.setControl(key, 'press', true);
    b.engine.setControl(key, 'press', false);
    // 这一瞬间按键还该是按着的（松开推迟了）
    expect(view(b, b.engine.frame(), key).closed, '刚点完，按键不该已经松开').toBe(true);
    b.engine.runToCycle(t0 + b.ms(80), b.ms(2));
    const lit = b.frames.filter((f) => (f.snapshot?.cycles ?? 0) > t0 && view(b, f, lamp).on === true).map((f) => (f.snapshot?.cycles ?? 0) / b.ms(1));
    expect(lit.length, '点击之后灯要亮过').toBeGreaterThan(3);
    const start = lit[0] - 300;
    const end = lit[lit.length - 1] - 300;
    expect(start, `灯从第 ${start.toFixed(1)} 毫秒亮起`).toBeLessThan(14);
    expect(end, `灯亮到第 ${end.toFixed(1)} 毫秒`).toBeGreaterThanOrEqual(16);
    expect(end, `灯亮到第 ${end.toFixed(1)} 毫秒`).toBeLessThan(36);
    // 80 毫秒以后灯是灭的（松开没有丢）
    expect(view(b, b.frames[b.frames.length - 1], lamp).on, '80 毫秒以后灯该灭了').toBe(false);
    expect(view(b, b.engine.frame(), key).closed).toBe(false);
  }, 120000);

  test('外部中断：瞬间点一下按键，灯也翻转一次', () => {
    const b = build('ext-int');
    expect(b.res.ok, JSON.stringify(b.res.diagnostics ?? [])).toBe(true);
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    b.engine.runToCycle(b.ms(300));
    const before = view(b, b.engine.frame(), lamp).on;
    b.engine.setControl(key, 'press', true);
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(b.ms(600), b.ms(5));
    const after = view(b, b.engine.frame(), lamp).on;
    expect(after, '点一下以后灯要翻转').not.toBe(before);
    // 再瞬间点一下：翻回去
    b.engine.setControl(key, 'press', true);
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(b.ms(900), b.ms(5));
    expect(view(b, b.engine.frame(), lamp).on, '再点一下翻回去').toBe(before);
  }, 120000);

  test('按住超过 20 毫秒的，松手照旧：不多按也不少按', () => {
    const b = build('key-led');
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    const t0 = b.ms(300);
    b.engine.runToCycle(t0);
    b.frames.length = 0;
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(t0 + b.ms(60), b.ms(2));
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(t0 + b.ms(120), b.ms(2));
    const lit = b.frames.filter((f) => view(b, f, lamp).on === true).map((f) => (f.snapshot?.cycles ?? 0) / b.ms(1) - 300);
    expect(lit.length).toBeGreaterThan(15);
    expect(lit[lit.length - 1], `按住 60 毫秒，灯亮到第 ${lit[lit.length - 1].toFixed(1)} 毫秒`).toBeLessThan(76);
    expect(lit[lit.length - 1]).toBeGreaterThan(50);
  }, 120000);

  test('按下和松开挤在一起、中间正好插了一刀（界面卡了一下，工作线程的定时器又正好到点）：也要按满 20 毫秒', () => {
    // 12-19 整套冒烟抓到的：瞬间点一下偶尔漏（v0.4.0 的构建上也漏，13 遍红 3 遍）。以前只认「一刀都没跑过」，
    // 按下和松开之间要是正好跑了一刀（限速时约 4 毫秒一刀），按键只通了约 4 毫秒就松，带消抖的例程把它当抖动扔了
    const b = build('key-led');
    expect(b.res.ok, JSON.stringify(b.res.diagnostics ?? [])).toBe(true);
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    const t0 = b.ms(300);
    b.engine.runToCycle(t0);
    b.frames.length = 0;
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(t0 + b.ms(4)); // 中间插了一刀
    b.engine.setControl(key, 'press', false);
    expect(view(b, b.engine.frame(), key).closed, '刚点完（中间只跑了一刀），按键不该已经松开').toBe(true);
    b.engine.runToCycle(t0 + b.ms(80), b.ms(2));
    const lit = b.frames.filter((f) => (f.snapshot?.cycles ?? 0) > t0 && view(b, f, lamp).on === true).map((f) => (f.snapshot?.cycles ?? 0) / b.ms(1));
    expect(lit.length, '点击之后灯要亮过').toBeGreaterThan(3);
    const end = lit[lit.length - 1] - 300;
    expect(end, `灯亮到第 ${end.toFixed(1)} 毫秒`).toBeGreaterThanOrEqual(16);
    expect(end, `灯亮到第 ${end.toFixed(1)} 毫秒`).toBeLessThan(36);
    expect(view(b, b.frames[b.frames.length - 1], lamp).on, '80 毫秒以后灯该灭了').toBe(false);
  }, 120000);

  test('带消抖的例程（按键单击改变状态）：瞬间点一下、中间插了一刀，灯也要翻转', () => {
    const b = build('key-state-toggle');
    expect(b.res.ok, JSON.stringify(b.res.diagnostics ?? [])).toBe(true);
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    b.engine.runToCycle(b.ms(300));
    const before = view(b, b.engine.frame(), lamp).on;
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(b.ms(304)); // 按下和松开之间正好跑了一刀
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(b.ms(600), b.ms(1)); // 每毫秒记一帧：推迟的松开在 320 毫秒那一刀之后生效，第二下才算新的一下
    expect(view(b, b.engine.frame(), lamp).on, '点一下以后灯要翻转').not.toBe(before);
    // 再点一下：翻回去
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(b.ms(604));
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(b.ms(900), b.ms(1));
    expect(view(b, b.engine.frame(), lamp).on, '再点一下翻回去').toBe(before);
  }, 120000);

  test('按住够 20 毫秒的，松手立刻生效（不多按）', () => {
    // 按住 25 毫秒再松：松开那一下不推迟。以前这个判定看的是「中间跑没跑过刀」，现在看按了多久，这一条钉住它
    const b = build('key-led');
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    const t0 = b.ms(300);
    b.engine.runToCycle(t0);
    b.frames.length = 0;
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(t0 + b.ms(25), b.ms(1)); // 按住的这 25 毫秒也每毫秒记一帧
    b.engine.setControl(key, 'press', false);
    expect(view(b, b.engine.frame(), key).closed, '按住 25 毫秒以后松手，按键要立刻松开').toBe(false);
    b.engine.runToCycle(t0 + b.ms(60), b.ms(1));
    const lit = b.frames.filter((f) => view(b, f, lamp).on === true).map((f) => (f.snapshot?.cycles ?? 0) / b.ms(1) - 300);
    expect(lit[lit.length - 1], `按住 25 毫秒，灯亮到第 ${lit[lit.length - 1].toFixed(1)} 毫秒`).toBeLessThan(30);
    expect(lit[lit.length - 1]).toBeGreaterThan(22);
  }, 120000);

  test('挤在一起的一下之后又按住：先头推迟的松开要作废，不然按住到一半会自己松开', () => {
    const b = build('key-led');
    const key = b.partId('S17');
    const lamp = b.partId('D201');
    b.engine.run();
    const t0 = b.ms(300);
    b.engine.runToCycle(t0);
    b.frames.length = 0;
    b.engine.setControl(key, 'press', true);
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(t0 + b.ms(5));
    b.engine.setControl(key, 'press', true);
    b.engine.runToCycle(t0 + b.ms(80), b.ms(2));
    // 第 5~80 毫秒是按住的：这段时间里灯不能灭
    const offWhileHeld = b.frames.filter((f) => {
      const t = (f.snapshot?.cycles ?? 0) / b.ms(1) - 300;
      return t > 16 && t < 78 && view(b, f, lamp).on !== true;
    });
    expect(offWhileHeld.length, '按住期间灯灭了').toBe(0);
    b.engine.setControl(key, 'press', false);
    b.engine.runToCycle(t0 + b.ms(120), b.ms(2));
    expect(view(b, b.engine.frame(), lamp).on, '松开以后灯灭').toBe(false);
  }, 120000);

  test('没在运行时：按下就按下、松开就松开，不推迟', () => {
    const b = build('key-led');
    const key = b.partId('S17');
    b.engine.setControl(key, 'press', true);
    expect(view(b, b.engine.frame(), key).closed).toBe(true);
    b.engine.setControl(key, 'press', false);
    expect(view(b, b.engine.frame(), key).closed).toBe(false);
  }, 120000);
});
