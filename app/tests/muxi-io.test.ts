/**
 * 木西板公共电路模块（X0b）的测试：独立按键 S17~S20 + 无源蜂鸣器（J2 + R401 + Q401 + BZ401）。
 * 电路用 app/src/examples/muxi-io.ts 的 muxiKey / muxiBuzzer 搭，单片机用 muxi.ts 的 muxiMcu(b)
 * （摆法和例程一致：(1080,400)，P3.2~P3.5 在左边缘 y 620~680）。
 *
 *  - 按键：真 SDCC 跑「P3 = 0xFF 后死循环」的最小程序，看帧快照 ports[3].pin 的对应位：
 *    不按是 1、按下（steps 里 control:'press'）是 0、松开又是 1。四颗键各测一遍（同一张电路）。
 *  - 蜂鸣器：真 SDCC 跑「T0 方式 1 中断翻转 P3.5」（写法照 games/buzzer/core.ts 的 generateCode，
 *    半周期 171 个机器周期 ≈ 2.7kHz，重装值已按中断开销补 10 个周期），300ms 里蜂鸣器 view 报「响」
 *    且频率在 2000~4000Hz；对照组程序 P3.5 一直给 1（PNP 不导通），不响。
 *  - 走线体检：照 app/tests/example-wire-health.test.ts 的静态算法（原文件的 analyze 不导出，这里照抄），
 *    四条判据：每根导线 ≥60% 的长度点得到；元件外框中心点下去选中的是它自己；
 *    导线不穿过不是它两端的元件外框；不同网络的导线不共线重叠。两张电路各检一遍，报告最低点中率。
 *    这两条是纯静态检查，不需要 SDCC。
 */
import { describe, expect, test } from 'vitest';
import { PART_DEFS } from '@sncc/circuit';
import type { CircuitDoc, PartDef, PartInst } from '@sncc/circuit';
import type { SimFrame } from '../src/sim/protocol';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { CircuitBuilder } from '../src/examples/build';
import { CLOCK } from '../src/examples/shared';
import { muxiMcu } from '../src/examples/muxi';
import { muxiBuzzer, muxiKey } from '../src/examples/muxi-io';
import { computeNets, wireRoute, pinPositions, defOf, pinKey, labelFor } from '../src/circuitUtil';

// ───────────────────────── 电路 ─────────────────────────

/** 四颗独立按键的电路：S17~S20 分别接 P3.2~P3.5，另一头接地 */
function keyCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  for (const n of [17, 18, 19, 20] as const) muxiKey(b, u, n);
  return b.doc();
}

/** 无源蜂鸣器那一串：P3.5 →（J2）→ R401 → Q401 → BZ401 → GND，发射极挂 VCC */
function buzzerCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiBuzzer(b, u);
  return b.doc();
}

const KEY_SRC = `#include <reg52.h>

void main(void)
{
    P3 = 0xFF;   // 口线锁存器全 1：读引脚就是读外部（按键另一头接地，按下读 0）
    while (1);
}
`;

// 半周期 = 11059200/24/2700 ≈ 171 个机器周期；重装值 = 65536-171+10（中断开销补偿，照 core.ts 的量法）
// = 65375 = 0xFF5F。翻转两次一个周期 → 约 2.7kHz。
const TONE_SRC = `#include <reg52.h>

sbit BEEP = P3^5;     // PNP 基极串 1kΩ 接在 P3.5：给 0 导通、给 1 截止，方波才响

void timer0_isr(void) interrupt 1
{
    TH0 = 0xFF;       // 先装重装值再翻，音才准（半周期约 171 个机器周期 ≈ 2.7kHz）
    TL0 = 0x5F;
    BEEP = ~BEEP;     // 翻一次 = 半个周期
}

void main(void)
{
    TMOD = 0x01;      // T0 方式 1：16 位定时器
    TH0 = 0xFF;
    TL0 = 0x5F;
    ET0 = 1;          // 允许 T0 中断
    EA = 1;           // 中断总开关
    TR0 = 1;          // 启动定时器
    while (1);
}
`;

const SILENT_SRC = `#include <reg52.h>

sbit BEEP = P3^5;

void main(void)
{
    BEEP = 1;         // 一直给 1：PNP 不导通，蜂鸣器不响
    while (1);
}
`;

const expectCompileOk = (r: RunResult): void => {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
};

/** 帧的真实时刻（毫秒）。不限速跑，墙钟不可信，用内核周期数换算 */
const tMs = (f: SimFrame): number => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);

/** 帧快照里 P3 口引脚电平的某一位（bit2=P3.2 … bit5=P3.5） */
function p3Bit(f: SimFrame, bit: number): number {
  const pin = f.snapshot?.ports?.[3]?.pin ?? 0;
  return pin & (1 << bit) ? 1 : 0;
}

// ───────────────────────── 独立按键 ─────────────────────────

/** n(17~20) → P3 口的位号：S17=P3.2 … S20=P3.5 */
const KEY_BIT: Record<17 | 18 | 19 | 20, number> = { 17: 2, 18: 3, 19: 4, 20: 5 };

describe.skipIf(!hasSdcc())('木西板独立按键 S17~S20', () => {
  for (const n of [17, 18, 19, 20] as const) {
    test(`S${n}（P3.${KEY_BIT[n]}）：不按读 1，按下读 0，松开又是 1`, async () => {
      const r = await runExample(
        { source: KEY_SRC, circuit: keyCircuit(), clockHz: CLOCK, model: 'small' },
        {
          ms: 900,
          sampleMs: 10,
          steps: [
            { atMs: 300, partLabel: `S${n}`, control: 'press', value: true },
            { atMs: 600, partLabel: `S${n}`, control: 'press', value: false },
          ],
        },
      );
      expectCompileOk(r);
      expect(r.stops, '程序不该中途停').toEqual([]);
      expect(r.frames.length, '10ms 采样 900ms 该有不少帧').toBeGreaterThan(50);
      const bit = KEY_BIT[n];
      let seen1Before = 0;
      let seen0During = 0;
      let seen1After = 0;
      for (const f of r.frames) {
        const t = tMs(f);
        const v = p3Bit(f, bit);
        if (t > 20 && t < 280) {
          expect(v, `t=${t.toFixed(0)}ms 没按时应读 1`).toBe(1);
          seen1Before++;
        } else if (t > 320 && t < 580) {
          expect(v, `t=${t.toFixed(0)}ms 按住期间应读 0`).toBe(0);
          seen0During++;
        } else if (t > 620) {
          expect(v, `t=${t.toFixed(0)}ms 松开后应读回 1`).toBe(1);
          seen1After++;
        }
      }
      expect(seen1Before).toBeGreaterThan(10);
      expect(seen0During).toBeGreaterThan(10);
      expect(seen1After).toBeGreaterThan(10);
    }, 120000);
  }
});

// ───────────────────────── 无源蜂鸣器 ─────────────────────────

/** 蜂鸣器元件的 view（{ on, frequency }） */
function buzzerView(r: RunResult): Array<{ t: number; on: boolean; frequency: number }> {
  const bzId = r.partsByLabel['BZ401'];
  expect(bzId, '电路里应有 label 为 BZ401 的蜂鸣器').toBeTruthy();
  return r.frames.map((f) => {
    const v = (f.parts[bzId]?.view ?? {}) as { on?: boolean; frequency?: number };
    return { t: tMs(f), on: v.on === true, frequency: typeof v.frequency === 'number' ? v.frequency : 0 };
  });
}

describe.skipIf(!hasSdcc())('木西板无源蜂鸣器（J2 + R401 + Q401 + BZ401）', () => {
  test('T0 中断翻转 P3.5（约 2.7kHz）：300ms 里蜂鸣器报「响」，频率 2000~4000Hz', async () => {
    const r = await runExample(
      { source: TONE_SRC, circuit: buzzerCircuit(), clockHz: CLOCK, model: 'small' },
      { ms: 300, sampleMs: 20 },
    );
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const vs = buzzerView(r);
    const late = vs.filter((v) => v.t >= 100); // 前 ~50ms 频率窗口还没攒够沿，看 100ms 以后的
    expect(late.length).toBeGreaterThan(3);
    console.log(`[蜂鸣器] 100ms 以后各帧频率：${late.map((v) => v.frequency).join(', ')} Hz`);
    for (const v of late) {
      expect(v.on, `t=${v.t.toFixed(0)}ms 输出方波时蜂鸣器应在响`).toBe(true);
      expect(v.frequency, `t=${v.t.toFixed(0)}ms 频率 ${v.frequency}Hz 应在 2000~4000Hz`).toBeGreaterThanOrEqual(2000);
      expect(v.frequency).toBeLessThanOrEqual(4000);
    }
  }, 120000);

  test('P3.5 一直给 1（PNP 不导通）：蜂鸣器不响', async () => {
    const r = await runExample(
      { source: SILENT_SRC, circuit: buzzerCircuit(), clockHz: CLOCK, model: 'small' },
      { ms: 300, sampleMs: 20 },
    );
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const vs = buzzerView(r);
    for (const v of vs) {
      if (v.t < 20) continue; // 第 0 帧是刚装载的状态
      expect(v.on, `t=${v.t.toFixed(0)}ms 没有方波就不该响`).toBe(false);
      expect(v.frequency, `t=${v.t.toFixed(0)}ms 没有方波频率应为 0`).toBe(0);
    }
  }, 120000);
});

// ───────────────────────── 走线体检（静态，不需要 SDCC） ─────────────────────────
// 算法照 app/tests/example-wire-health.test.ts 抄（那边不导出），判据和阈值一字不改：
//   a. 每根导线 ≥60% 的长度点得到（沿线采样点不落在任何元件外框、引脚命中圆(半径6)、
//      排在后面的导线命中描边(5/scale 世界像素)里）；
//   b. 每个元件外框中心点下去选中的是它自己（中心照 ui-hitmeasure 的实际行为：
//      body 包围盒中心，标签文字把包围盒上探 17px、宽度按字数估）；
//   c. 导线不穿过「不是它两端」的元件外框（内缩 1.5px、长度 >2px 才算穿）；
//   d. 不同网络的导线不共线重叠（>1.5px 才算）。

const PANEL_W = 871;
const PANEL_H = 718;
const PANEL_LEFT = 320;
const PANEL_TOP = 90;
const PIN_R = 6;
const MIN_RATIO = 0.6;
const MIN_THROUGH = 2;
const MIN_OVERLAP = 1.5;

type Pt = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }

function fitScale(doc: CircuitDoc): number {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    minX = Math.min(minX, inst.x);
    minY = Math.min(minY, inst.y - 20);
    maxX = Math.max(maxX, inst.x + def.size.w);
    maxY = Math.max(maxY, inst.y + def.size.h);
  }
  return Math.max(0.1, Math.min(4, Math.min((PANEL_W - 100) / (maxX - minX), (PANEL_H - 100) / (maxY - minY), 1.5)));
}

interface Route { id: string; pts: Pt[]; len: number; cum: number[]; a: string; b: string; net: number | undefined; order: number }

function analyze(doc: CircuitDoc) {
  const scale = fitScale(doc);
  const hitHalf = 5 / scale;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    minX = Math.min(minX, inst.x);
    minY = Math.min(minY, inst.y - 20);
    maxX = Math.max(maxX, inst.x + def.size.w);
    maxY = Math.max(maxY, inst.y + def.size.h);
  }
  const tx = (PANEL_W - (maxX - minX) * scale) / 2 - minX * scale;
  const ty = (PANEL_H - (maxY - minY) * scale) / 2 - minY * scale;

  const boxes = new Map<string, { inst: PartInst; def: PartDef; box: Box }>();
  const allPins: Array<{ x: number; y: number; part: string; name: string }> = [];
  doc.parts.forEach((inst) => {
    const def = defOf(inst);
    if (!def) return;
    boxes.set(inst.id, { inst, def, box: { x0: inst.x, y0: inst.y, x1: inst.x + def.size.w, y1: inst.y + def.size.h } });
    for (const p of pinPositions(inst, def)) allPins.push({ x: p.x, y: p.y, part: inst.id, name: p.name });
  });
  const inBox = (px: number, py: number, box: Box, pad: number): boolean =>
    px >= box.x0 - pad && px <= box.x1 + pad && py >= box.y0 - pad && py <= box.y1 + pad;
  const nets = computeNets(doc);

  const routes: Route[] = [];
  for (const w of doc.wires) {
    const pa = allPins.find((p) => p.part === w.a.part && p.name === w.a.pin);
    const pb = allPins.find((p) => p.part === w.b.part && p.name === w.b.pin);
    if (!pa || !pb) continue;
    const pts = wireRoute(w, pa, pb);
    let len = 0;
    const cum: number[] = [0];
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(len);
    }
    routes.push({ id: w.id, pts, len, cum, a: pinKey(w.a), b: pinKey(w.b), net: nets.netOf.get(pinKey(w.a)), order: routes.length });
  }

  // a. 每根导线的点中率
  const ratios = new Map<string, number>();
  const through: Array<{ wire: string; part: string; type: string; len: number }> = [];
  const overlapDiff: Array<{ a: string; b: string; len: number }> = [];
  for (const route of routes) {
    const { pts, len, cum } = route;
    let ok = 0;
    let n = 0;
    for (let g = 0.05; g < 1; g += 0.02) {
      const d = len * g;
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      const segLen = cum[i] - cum[i - 1] || 1;
      const t = (d - cum[i - 1]) / segLen;
      const wx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
      const wy = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
      const sx = Math.round(PANEL_LEFT + tx + wx * scale);
      const sy = Math.round(PANEL_TOP + ty + wy * scale);
      const px = (sx - PANEL_LEFT - tx) / scale;
      const py = (sy - PANEL_TOP - ty) / scale;
      n++;
      let blocked = false;
      for (const [, { box }] of boxes) {
        if (inBox(px, py, box, 0)) { blocked = true; break; }
      }
      if (!blocked && allPins.some((p) => Math.hypot(p.x - px, p.y - py) <= PIN_R)) blocked = true;
      if (!blocked) {
        for (const o of routes) {
          if (o.order <= route.order) continue;
          let best = Infinity;
          for (let k = 1; k < o.pts.length; k++) {
            const [x1, y1] = o.pts[k - 1];
            const [x2, y2] = o.pts[k];
            const vx = x2 - x1, vy = y2 - y1;
            const l2 = vx * vx + vy * vy;
            let tt = l2 ? ((px - x1) * vx + (py - y1) * vy) / l2 : 0;
            tt = Math.max(0, Math.min(1, tt));
            best = Math.min(best, Math.hypot(px - (x1 + tt * vx), py - (y1 + tt * vy)));
          }
          if (best <= hitHalf) { blocked = true; break; }
        }
      }
      if (!blocked) ok++;
    }
    ratios.set(route.id, n ? ok / n : 1);
  }

  // c. 穿件（非两端元件的外框）
  const segRectLen = (p1: Pt, p2: Pt, r: Box): number => {
    let t0 = 0, t1 = 1;
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    for (const [pp, qq] of [[-dx, p1[0] - r.x0], [dx, r.x1 - p1[0]], [-dy, p1[1] - r.y0], [dy, r.y1 - p1[1]]] as Array<[number, number]>) {
      if (pp === 0) { if (qq < 0) return 0; continue; }
      const t = qq / pp;
      if (pp < 0) { if (t > t1) return 0; if (t > t0) t0 = t; } else { if (t < t0) return 0; if (t < t1) t1 = t; }
    }
    return (t1 - t0) * Math.hypot(dx, dy);
  };
  for (const r of routes) {
    const endParts = new Set([r.a.split(':')[0], r.b.split(':')[0]]);
    for (let seg = 1; seg < r.pts.length; seg++) {
      const p1 = r.pts[seg - 1], p2 = r.pts[seg];
      for (const [pid, { inst, box }] of boxes) {
        const inset: Box = { x0: box.x0 + 1.5, y0: box.y0 + 1.5, x1: box.x1 - 1.5, y1: box.y1 - 1.5 };
        const L = segRectLen(p1, p2, inset);
        if (L <= MIN_THROUGH) continue;
        if (!endParts.has(pid)) through.push({ wire: r.id, part: pid, type: inst.type, len: Math.round(L) });
      }
    }
  }

  // d. 不同网络导线共线重叠
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.75;
  const collinearOverlap = (p1: Pt, p2: Pt, q1: Pt, q2: Pt): number => {
    const det = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[1] - r[1]) - (s[1] - r[1]) * (t[0] - r[0]);
    if (Math.abs(det(p1, p2, q1)) > 0.5 || Math.abs(det(p1, p2, q2)) > 0.5) return 0;
    const dot = (r: Pt, s: Pt, t: Pt): number => (s[0] - r[0]) * (t[0] - r[0]) + (s[1] - r[1]) * (t[1] - r[1]);
    const l2 = dot(p1, p2, p2);
    if (!l2) return 0;
    const proj = (p: Pt): number => dot(p1, p2, p) / l2;
    const a = [proj(q1), proj(q2)].sort((x, y) => x - y);
    return (Math.min(a[1], 1) - Math.max(a[0], 0)) * Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  };
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const A = routes[i], B = routes[j];
      const sameNet = A.net !== undefined && A.net === B.net;
      for (let s = 1; s < A.pts.length; s++) {
        for (let t = 1; t < B.pts.length; t++) {
          const p1 = A.pts[s - 1], p2 = A.pts[s], q1 = B.pts[t - 1], q2 = B.pts[t];
          if (near(p1, q1) || near(p1, q2) || near(p2, q1) || near(p2, q2)) continue;
          if (!sameNet) {
            const ov = collinearOverlap(p1, p2, q1, q2);
            if (ov > MIN_OVERLAP) overlapDiff.push({ a: A.id, b: B.id, len: Math.round(ov) });
          }
        }
      }
    }
  }

  // b. 元件外框中心点下去选中的是它自己
  const unclickable: string[] = [];
  const LABEL_TOP = 17;
  const order = new Map<string, number>();
  [...boxes.keys()].forEach((k, i) => order.set(k, i));
  for (const [id, { inst, def, box }] of boxes) {
    const label = labelFor(inst, doc);
    const centers: Array<[number, number]> = [5.5, 6.8, 8].map((cw) => {
      const gw = Math.max(def.size.w, label.length * cw);
      return [gw / 2, (def.size.h - LABEL_TOP) / 2];
    });
    let ok = true;
    for (const [ccx, ccy] of centers) {
      const sx = Math.round(PANEL_LEFT + tx + (inst.x + ccx) * scale);
      const sy = Math.round(PANEL_TOP + ty + (inst.y + ccy) * scale);
      const px = (sx - PANEL_LEFT - tx) / scale;
      const py = (sy - PANEL_TOP - ty) / scale;
      let good = inBox(px, py, box, -0.5);
      if (good) {
        for (const [oid, o] of boxes) {
          if (oid === id) continue;
          if ((order.get(oid) ?? 0) <= (order.get(id) ?? 0)) continue;
          if (inBox(px, py, o.box, 0)) { good = false; break; }
        }
      }
      if (good && allPins.some((p) => p.part !== id && Math.hypot(p.x - px, p.y - py) <= PIN_R)) good = false;
      if (!good) ok = false;
    }
    if (!ok) unclickable.push(id);
  }

  return { scale, ratios, through, overlapDiff, unclickable };
}

/** 跑四条判据，返回最低点中率（百分数） */
function expectWireHealth(name: string, doc: CircuitDoc): number {
  const r = analyze(doc);
  const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
  expect(bad, `${name}：以下导线点中率低于 ${MIN_RATIO * 100}%：${bad.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
  expect(r.through, `${name}：导线穿过非两端元件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
  expect(r.overlapDiff, `${name}：不同网络导线共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
  expect(r.unclickable, `${name}：元件外框中心点不中：${r.unclickable.join('、')}`).toEqual([]);
  const min = Math.round(Math.min(...[...r.ratios.values()]) * 100);
  console.log(`[走线体检] ${name}：${r.ratios.size} 根导线，最低点中率 ${min}%`);
  return min;
}

describe('木西板模块走线体检（静态）', () => {
  test('四键电路：≥60% 点得到 / 无穿件 / 无异网重叠 / 中心可点中', () => {
    const min = expectWireHealth('四键电路', keyCircuit());
    expect(min, '最低点中率不该贴着及格线').toBeGreaterThanOrEqual(60);
  });

  test('蜂鸣器电路：≥60% 点得到 / 无穿件 / 无异网重叠 / 中心可点中', () => {
    const min = expectWireHealth('蜂鸣器电路', buzzerCircuit());
    expect(min).toBeGreaterThanOrEqual(60);
  });

  test('元件库里有 button / pnp / buzzer_passive（防呆）', () => {
    expect(PART_DEFS['button']).toBeTruthy();
    expect(PART_DEFS['pnp']).toBeTruthy();
    expect(PART_DEFS['buzzer_passive']).toBeTruthy();
  });
});
