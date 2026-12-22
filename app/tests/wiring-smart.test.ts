/**
 * 「聪明走线」接进画布的守卫（主会话 2026-12-17）：
 *   a. 14 个内置例程每根线的形状必须和接入前（wireRoute 的 Z 形）逐点相同——
 *      新路由器整批重走会让四个密集例程更乱（见 work/WI/metrics.json），所以只在「线要穿件」时才出手；
 *   b. Z 形穿过第三个元件时要绕开：不进那个元件外扩 6px 的框、两端还在引脚上、两次算出来一样；
 *   c. 原样保留的线登记进车道账本后，绕路的线不会叠在它上面；
 *   d. 14 个内置例程的「连线体检」一条都不报——正确的电路不能被标红；
 *   e. 14 个例程全部走一遍要够快（画布每次改动都会重算）。
 */
import { describe, expect, test } from 'vitest';
import { PART_DEFS, type CircuitDoc, type PartInst, type PinRef } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { defOf, partSize, pinPositions, wireRoute, type Pt } from '../src/circuitUtil';
import { MAX_DETOURS, SMART_SPACING, createSmartRouter, wiringWarnings, type SmartEnd } from '../src/wiring';
import { expectWithinLimit } from '../../packages/circuit/tests/timing';

interface PinAt extends SmartEnd {
  ref: PinRef;
}

function part(id: string, type: string, x: number, y: number): PartInst {
  return { id, type, x, y, props: { ...PART_DEFS[type].defaultProps } };
}

function docOf(parts: PartInst[]): CircuitDoc {
  return { version: 1, parts, wires: [] };
}

function pinsOf(doc: CircuitDoc): PinAt[] {
  const out: PinAt[] = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    for (const p of pinPositions(inst, def)) out.push({ x: p.x, y: p.y, ref: { part: inst.id, pin: p.name } });
  }
  return out;
}

function pinOf(doc: CircuitDoc, partId: string, pin: string): PinAt {
  const p = pinsOf(doc).find((q) => q.ref.part === partId && q.ref.pin === pin);
  if (!p) throw new Error(`元件 ${partId} 没有引脚 ${pin}`);
  return p;
}

/** 一条折线进入某个元件占位框（外扩 margin）超过 2px 就算穿 */
function entersBox(pts: Pt[], id: string, doc: CircuitDoc, margin: number): boolean {
  const inst = doc.parts.find((p) => p.id === id);
  const def = inst ? defOf(inst) : undefined;
  if (!inst || !def) return false;
  const ps = partSize(inst, def);
  const x0 = inst.x - margin, y0 = inst.y - margin, x1 = inst.x + ps.w + margin, y1 = inst.y + ps.h + margin;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    let len = -1;
    if (ay === by) {
      if (ay > y0 && ay < y1) len = Math.min(Math.max(ax, bx), x1) - Math.max(Math.min(ax, bx), x0);
    } else if (ax === bx) {
      if (ax > x0 && ax < x1) len = Math.min(Math.max(ay, by), y1) - Math.max(Math.min(ay, by), y0);
    }
    if (len > 2) return true;
  }
  return false;
}

/** 两条横平竖直的折线共线重叠的最长一段 */
function collinearOverlap(p: Pt[], q: Pt[]): number {
  let worst = 0;
  for (let i = 1; i < p.length; i++) {
    for (let j = 1; j < q.length; j++) {
      const [ax, ay] = p[i - 1], [bx, by] = p[i];
      const [cx, cy] = q[j - 1], [dx, dy] = q[j];
      if (ay === by && cy === dy && ay === cy) worst = Math.max(worst, Math.min(Math.max(ax, bx), Math.max(cx, dx)) - Math.max(Math.min(ax, bx), Math.min(cx, dx)));
      if (ax === bx && cx === dx && ax === cx) worst = Math.max(worst, Math.min(Math.max(ay, by), Math.max(cy, dy)) - Math.max(Math.min(ay, by), Math.min(cy, dy)));
    }
  }
  return worst;
}

/** 三个电阻排成一行（a 左 b 右，脚在 y+20）：中间那个挡住左右两个之间的直线 */
function rowOfResistors(): { doc: CircuitDoc; r1: PartInst; r2: PartInst; r3: PartInst; leftB: PinAt; rightA: PinAt } {
  const r1 = part('r1', 'resistor', 100, 100); // a(100,120) b(180,120)
  const r2 = part('r2', 'resistor', 220, 100); // 占 220~300 × 100~140
  const r3 = part('r3', 'resistor', 360, 100); // a(360,120)
  const doc = docOf([r1, r2, r3]);
  return { doc, r1, r2, r3, leftB: pinOf(doc, 'r1', 'b'), rightA: pinOf(doc, 'r3', 'a') };
}

describe('聪明走线（原 Z 形不穿件照旧，要穿才绕）', () => {
  test('14 个内置例程：没有手排拐点的线，形状和接入前（wireRoute）逐点相同，一根都不用绕；带拐点的照旧走拐点', () => {
    const bad: string[] = [];
    let wires = 0;
    let withVia = 0;
    for (const ex of EXAMPLES) {
      const doc = ex.project.circuit;
      const pins = pinsOf(doc);
      const smart = createSmartRouter(doc);
      for (const w of doc.wires) {
        const a = pins.find((p) => p.ref.part === w.a.part && p.ref.pin === w.a.pin);
        const b = pins.find((p) => p.ref.part === w.b.part && p.ref.pin === w.b.pin);
        if (!a || !b) continue;
        if (w.via && w.via.length) {
          // 画布对带拐点的线不走聪明走线（Canvas.tsx 的 hasVia），这里只确认拐点原样
          withVia++;
          expect(wireRoute(w, a, b)).toEqual([[a.x, a.y], ...w.via, [b.x, b.y]]);
          continue;
        }
        wires++;
        const before = wireRoute(w, a, b);
        const after = smart.route(w.id, a, b);
        if (JSON.stringify(before) !== JSON.stringify(after)) bad.push(`${ex.name} / ${w.id}`);
      }
      if (smart.detoured() !== 0 || smart.fallbacks() !== 0) bad.push(`${ex.name}：绕了 ${smart.detoured()} 根、退回 ${smart.fallbacks()} 根`);
    }
    expect(bad, bad.join('；')).toEqual([]);
    expect(wires).toBeGreaterThan(10);
    expect(withVia).toBeGreaterThan(150);
  });

  test('Z 形要穿过第三个元件时绕开它：不进它的框（外扩 6px）、两端还在引脚上、两次算出来一样', () => {
    const { doc, r2, leftB, rightA } = rowOfResistors();
    expect(leftB).toMatchObject({ x: 180, y: 120 });
    expect(rightA).toMatchObject({ x: 360, y: 120 });
    // 先确认前提：原来的 Z 形确实穿过了中间那个电阻
    expect(entersBox(wireRoute({ id: 'w1' }, leftB, rightA), 'r2', doc, 0)).toBe(true);
    const smart = createSmartRouter(doc);
    const pts = smart.route('w1', leftB, rightA);
    expect(pts[0]).toEqual([leftB.x, leftB.y]);
    expect(pts[pts.length - 1]).toEqual([rightA.x, rightA.y]);
    expect(entersBox(pts, 'r2', doc, 6)).toBe(false);
    expect(entersBox(pts, 'r1', doc, 0)).toBe(false);
    expect(entersBox(pts, 'r3', doc, 0)).toBe(false);
    // 横平竖直
    for (let i = 1; i < pts.length; i++) expect(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1]).toBe(true);
    expect(smart.detoured()).toBe(1);
    expect(createSmartRouter(doc).route('w1', leftB, rightA)).toEqual(pts);
  });

  test('原样保留的线登记进车道账本以后，绕路的那根不叠在它上面', () => {
    const base = rowOfResistors();
    // 单独绕的时候走的是上面 y=84 这条车道（中间电阻顶边 100，留 8 的边距，车道间距 12）
    const alone = createSmartRouter(base.doc).route('w1', base.leftB, base.rightA);
    expect(alone).toEqual([[180, 120], [204, 120], [204, 84], [336, 84], [336, 120], [360, 120]]);
    // 现在那条车道上横着一根已经画好的线：r4 的两个脚之间的短线（y=84，x 200~280）
    const doc = docOf([...base.doc.parts, part('r4', 'resistor', 200, 64)]);
    const r4a = pinOf(doc, 'r4', 'a');
    const r4b = pinOf(doc, 'r4', 'b');
    expect(r4a).toMatchObject({ x: 200, y: 84 });
    const smart = createSmartRouter(doc);
    const kept = smart.route('w0', r4a, r4b);
    expect(smart.detoured()).toBe(0); // 它自己不穿件，原样保留
    const detour = smart.route('w1', base.leftB, base.rightA);
    expect(smart.detoured()).toBe(1);
    expect(entersBox(detour, 'r2', doc, 6)).toBe(false);
    expect(entersBox(detour, 'r4', doc, 0)).toBe(false);
    expect(JSON.stringify(detour)).not.toBe(JSON.stringify(alone)); // 被迫换了道
    expect(collinearOverlap(kept, detour)).toBeLessThanOrEqual(1.4);
  });

  test('绕不成的时候退回原来的 Z 形（永远有得画）', () => {
    const base = rowOfResistors();
    // 中间电阻上下左右再贴着塞四个元件，把缝挤窄
    const doc = docOf([...base.doc.parts, part('t1', 'resistor', 220, 64), part('b1', 'resistor', 220, 140), part('l1', 'resistor', 140, 100), part('rr', 'resistor', 300, 100)]);
    const smart = createSmartRouter(doc);
    const pts = smart.route('w1', base.leftB, base.rightA);
    const before = wireRoute({ id: 'w1' }, base.leftB, base.rightA);
    // 要么绕成了（不穿中间那个），要么就是原来的 Z 形——不能是第三种形状
    const detoured = smart.detoured() === 1;
    expect(detoured ? !entersBox(pts, 'r2', doc, 0) : JSON.stringify(pts) === JSON.stringify(before)).toBe(true);
    expect(smart.detoured() + smart.fallbacks()).toBe(1);
    expect(pts[0]).toEqual([base.leftB.x, base.leftB.y]);
    expect(pts[pts.length - 1]).toEqual([base.rightA.x, base.rightA.y]);
  });

  test('短路的红框和红光带落在闯祸的那根线上（不是排在前面的别的电源符号）', () => {
    const wire = (id: string, a: PartInst, pa: string, b: PartInst, pb: string) => ({ id, a: { part: a.id, pin: pa }, b: { part: b.id, pin: pb } });
    // v1 → LED → g1 是一路（没串电阻，但没有直通）；真正短路的是排在后面的 v2 → g2 那根线
    const v1 = part('v1', 'vcc', 80, 60), l1 = part('l1', 'led', 200, 150), g1 = part('g1', 'gnd', 200, 300);
    const v2 = part('v2', 'vcc', 440, 60), g2 = part('g2', 'gnd', 440, 300);
    const doc: CircuitDoc = { version: 1, parts: [v1, l1, g1, v2, g2], wires: [wire('w1', v1, 'vcc', l1, 'a'), wire('w2', l1, 'k', g1, 'gnd'), wire('w3', v2, 'vcc', g2, 'gnd')] };
    const short = wiringWarnings(doc).find((w) => w.kind === 'short');
    expect(short).toBeDefined();
    expect(short!.partId).toBe('v2');
    expect(short!.wireId).toBe('w3');
    // 没有 v1 / LED 那一路、只有 LED 直跨电源：报的是「会烧」，红框在 LED 上
    const burn = wiringWarnings({ version: 1, parts: [v1, l1, g1], wires: [wire('w1', v1, 'vcc', l1, 'a'), wire('w2', l1, 'k', g1, 'gnd')] });
    expect(burn.map((w) => w.kind)).toEqual(['led-burn']);
    expect(burn[0].partId).toBe('l1');
  });

  test('拖线预览的一头还没吸附到引脚（裸坐标）时也算得出来', () => {
    const { doc, leftB } = rowOfResistors();
    const pts = createSmartRouter(doc).route('__draft', leftB, { x: 420, y: 60 });
    expect(pts[0]).toEqual([leftB.x, leftB.y]);
    expect(pts[pts.length - 1]).toEqual([420, 60]);
  });

  test('车道间距是固定值（不跟着画面缩放变），放大缩小时线的形状不跳', () => {
    expect(SMART_SPACING).toBeGreaterThanOrEqual(12);
    const { doc, leftB, rightA } = rowOfResistors();
    expect(createSmartRouter(doc).route('w1', leftB, rightA)).toEqual(createSmartRouter(doc).route('w1', leftB, rightA));
  });

  test('一轮里绕路的根数有上限：乱七八糟的大图不会每一根都去跑 A*，超出的照旧画 Z 形', () => {
    const parts: PartInst[] = [];
    for (let i = 0; i < MAX_DETOURS + 4; i++) {
      const y = 100 + i * 80;
      parts.push(part(`a${i}`, 'resistor', 100, y), part(`m${i}`, 'resistor', 220, y), part(`c${i}`, 'resistor', 360, y));
    }
    const doc = docOf(parts);
    const smart = createSmartRouter(doc);
    const t0 = performance.now();
    for (let i = 0; i < MAX_DETOURS + 4; i++) {
      const pts = smart.route(`w${i}`, pinOf(doc, `a${i}`, 'b'), pinOf(doc, `c${i}`, 'a'));
      expect(pts[0]).toEqual([180, 120 + i * 80]);
      expect(pts[pts.length - 1]).toEqual([360, 120 + i * 80]);
    }
    expect(smart.detoured()).toBe(MAX_DETOURS);
    expect(smart.fallbacks()).toBe(4);
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  test('14 个内置例程的连线体检一条都不报（正确的电路不能被标红）', () => {
    const bad: string[] = [];
    for (const ex of EXAMPLES) {
      for (const w of wiringWarnings(ex.project.circuit)) bad.push(`${ex.name}：[${w.kind}] ${w.message}（${w.partId ?? w.wireId ?? ''}）`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  // 这条量的是墙钟时间：全量测试 8 个进程一起跑、机器又忙的时候会被挤过线（12-17 量出过 412ms，单独跑是 ~190ms），
  // 所以走 expectWithinLimit：忙时自动重试一次，阈值不动，重试才过的会打一行「[重试才过]」。
  // （0.4.5 以前用的是 vitest 自带的 { retry: 2 }：重试成功了报告里只打一个 ✓，看不出它是重试才过的）
  // 照界面（Canvas.tsx）的做法：带手排拐点的线直接按拐点走（wireRoute），只有没拐点的线才问聪明走线。
  // 2026-12-17 例程改照教材板接线后线数翻倍（518 根），但多出来的几乎都是带拐点的；量的是聪明走线真正的开销。
  test('全部例程走一遍够快（画布每次改动都会重算）', async () => {
    const measure = () => {
      const t0 = performance.now();
      let wires = 0;
      let manual = 0;
      for (const ex of EXAMPLES) {
        const doc = ex.project.circuit;
        const pins = pinsOf(doc);
        const smart = createSmartRouter(doc);
        for (const w of doc.wires) {
          const a = pins.find((p) => p.ref.part === w.a.part && p.ref.pin === w.a.pin);
          const b = pins.find((p) => p.ref.part === w.b.part && p.ref.pin === w.b.pin);
          if (a && b) {
            if (w.via && w.via.length) {
              wireRoute({ id: w.id, via: w.via }, a, b);
              manual++;
            } else {
              smart.route(w.id, a, b);
            }
          }
          wires++;
        }
        wiringWarnings(doc);
      }
      return { ms: performance.now() - t0, wires, manual };
    };
    const first = measure();
    expect(first.wires).toBeGreaterThan(20);
    await expectWithinLimit(() => measure().ms, 400, `${first.wires} 根线（其中 ${first.manual} 根带拐点）走了`);
  });
});
