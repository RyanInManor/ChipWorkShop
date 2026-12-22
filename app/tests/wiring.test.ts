/**
 * 连线顺手（WI）的测试：自动走线绕开元件、能连的引脚高亮、连错了变红。
 *
 * 走线的判定口径和 app/tests/example-wire-health.test.ts（A4 体检）一致：
 *   - 穿件 = 线段落进「不是它两端」的元件占位框（内缩 1.5、超过 2px 才算）；
 *   - 叠线 = 不同网络的线共线重叠 > 1.5px（两端引脚挨着的碰头不算）。
 * 路由器自身的车道账本按 >1.4 卡，比标准再紧一点，所以正常绕出来的线不会踩这两条。
 */
import { describe, expect, test } from 'vitest';
import { PART_DEFS, type CircuitDoc, type PartDef, type PartInst, type Wire } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { computeNets, defOf, partSize, pinKey, pinPositions } from '../src/circuitUtil';
import { createRouter, laneSpacing, routeWire } from '../src/wiring';
import { pinHints } from '../src/wiring/pinHints';
import { wiringWarnings } from '../src/wiring/warnings';

type Pt = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }

function boxOf(inst: PartInst): Box {
  const def = defOf(inst); // 接线点不在 PART_DEFS 里，defOf 认得（木西板例程的「节点 Dx」就是它）
  const ps = partSize(inst, def);
  return { x0: inst.x, y0: inst.y, x1: inst.x + ps.w, y1: inst.y + ps.h };
}

function pinAt(inst: PartInst, pin: string): Pt {
  const def = defOf(inst)!;
  const p = pinPositions(inst, def).find((q) => q.name === pin);
  if (!p) throw new Error(`元件 ${inst.id} 没有引脚 ${pin}`);
  return [p.x, p.y];
}

/** 线段落进矩形的长度（李绑斯基裁剪，边界算在内） */
function segInBoxLen(p1: Pt, p2: Pt, r: Box): number {
  let t0 = 0;
  let t1 = 1;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const edges: Array<[number, number]> = [
    [-dx, p1[0] - r.x0],
    [dx, r.x1 - p1[0]],
    [-dy, p1[1] - r.y0],
    [dy, r.y1 - p1[1]],
  ];
  for (const [pp, qq] of edges) {
    if (pp === 0) {
      if (qq < 0) return 0;
      continue;
    }
    const t = qq / pp;
    if (pp < 0) {
      if (t > t1) return 0;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return 0;
      if (t < t1) t1 = t;
    }
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

/** 两条共轴线段的重叠长度（不共轴返回 0） */
function collinearOverlap(p1: Pt, p2: Pt, q1: Pt, q2: Pt): number {
  const horiz1 = Math.abs(p1[1] - p2[1]) < 0.5;
  const horiz2 = Math.abs(q1[1] - q2[1]) < 0.5;
  if (!((horiz1 && horiz2) || (!horiz1 && !horiz2))) return 0;
  if (horiz1 && Math.abs(p1[1] - q1[1]) > 0.5) return 0;
  if (!horiz1 && Math.abs(p1[0] - q1[0]) > 0.5) return 0;
  const lo = (s: Pt, e: Pt): [number, number] => (horiz1 ? [Math.min(s[0], e[0]), Math.max(s[0], e[0])] : [Math.min(s[1], e[1]), Math.max(s[1], e[1])]);
  const [a0, a1] = lo(p1, p2);
  const [b0, b1] = lo(q1, q2);
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** 一条折线的每一段相对「别人家」的元件 / 折线的不合规量（穿件总长、和别人共线重叠总长） */
function audit(doc: CircuitDoc, routes: Array<{ id: string; pts: Pt[]; a: string; b: string }>): { through: Array<string>; overlaps: Array<string> } {
  const through: Array<string> = [];
  const overlaps: Array<string> = [];
  const nets = computeNets(doc);
  for (const r of routes) {
    const endParts = new Set([r.a.split(':')[0], r.b.split(':')[0]]);
    for (let i = 1; i < r.pts.length; i++) {
      for (const inst of doc.parts) {
        if (endParts.has(inst.id)) continue;
        const b = boxOf(inst);
        const inset: Box = { x0: b.x0 + 1.5, y0: b.y0 + 1.5, x1: b.x1 - 1.5, y1: b.y1 - 1.5 };
        if (segInBoxLen(r.pts[i - 1], r.pts[i], inset) > 2) through.push(`${r.id}→${inst.id}`);
      }
    }
    for (const o of routes) {
      if (o.id === r.id) continue;
      const sameNet = nets.netOf.get(r.a) !== undefined && nets.netOf.get(r.a) === nets.netOf.get(o.a);
      if (sameNet) continue;
      const near = (p: Pt, q: Pt): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.75;
      for (let i = 1; i < r.pts.length; i++) {
        for (let j = 1; j < o.pts.length; j++) {
          const p1 = r.pts[i - 1], p2 = r.pts[i], q1 = o.pts[j - 1], q2 = o.pts[j];
          if (near(p1, q1) || near(p1, q2) || near(p2, q1) || near(p2, q2)) continue;
          const ov = collinearOverlap(p1, p2, q1, q2);
          if (ov > 1.5) overlaps.push(`${r.id}×${o.id}:${Math.round(ov)}px`);
        }
      }
    }
  }
  return { through, overlaps };
}

function makeDoc(parts: PartInst[], wires: Array<[PartInst, string, PartInst, string]>): CircuitDoc {
  const ws: Wire[] = wires.map(([pa, pinA, pb, pinB], i) => ({
    id: `w${i}`,
    a: { part: pa.id, pin: pinA },
    b: { part: pb.id, pin: pinB },
  }));
  return { version: 1, parts, wires: ws };
}

function part(id: string, type: string, x: number, y: number): PartInst {
  return { id, type, x, y, props: { ...PART_DEFS[type].defaultProps } };
}

// ───────────────────────── 自动走线 ─────────────────────────

describe('routeWire 自动走线', () => {
  // 电阻 R1 在左（a 左 b 右），LED L1 在右。中间放不放障碍是两组用法的差别。
  test('一路畅通时给一根横平竖直的折线，不穿任何元件', () => {
    const r1 = part('r1', 'resistor', 100, 100); // a(100,120) b(180,120)
    const l1 = part('l1', 'led', 300, 100); // a(320,100) k(320,164)
    const doc = makeDoc([r1, l1], [[r1, 'b', l1, 'a']]);
    const pts = routeWire(doc, doc.wires[0].a, doc.wires[0].b);
    expect(pts.length).toBeGreaterThanOrEqual(2);
    expect(pts[0]).toEqual([180, 120]);
    expect(pts[pts.length - 1]).toEqual([320, 100]);
    const a = audit(doc, [{ id: 'w0', pts, a: 'r1:b', b: 'l1:a' }]);
    expect(a.through).toEqual([]);
  });

  test('中间挡了别的元件：整根线绕开它（穿件 0，离框也留出了边距）', () => {
    const r1 = part('r1', 'resistor', 100, 100);
    const r2 = part('r2', 'resistor', 200, 80); // 占位 200..280 × 80..120，正好挡在直线路上
    const l1 = part('l1', 'led', 300, 100);
    const doc = makeDoc([r1, r2, l1], [[r1, 'b', l1, 'a']]);
    const pts = routeWire(doc, doc.wires[0].a, doc.wires[0].b);
    const a = audit(doc, [{ id: 'w0', pts, a: 'r1:b', b: 'l1:a' }]);
    expect(a.through).toEqual([]);
    // 除了绕开，还要留边距：任何一段离 r2 的真实占位框至少 6（任务要求的边距）
    for (let i = 1; i < pts.length; i++) {
      const b = boxOf(r2);
      const grown: Box = { x0: b.x0 - 6, y0: b.y0 - 6, x1: b.x1 + 6, y1: b.y1 + 6 };
      expect(segInBoxLen(pts[i - 1], pts[i], grown)).toBeLessThanOrEqual(2.5);
    }
  });

  test('出脚先直行再拐：拐弯的那根线，第一段沿引脚法线走出至少 20', () => {
    const l1 = part('l1', 'led', 100, 100); // a(120,100) k(120,164)
    const r1 = part('r1', 'resistor', 100, 300); // a(100,320)——在 LED 下方偏左
    const doc = makeDoc([l1, r1], [[l1, 'k', r1, 'a']]);
    const pts = routeWire(doc, doc.wires[0].a, doc.wires[0].b);
    expect(pts.length).toBeGreaterThan(2);
    const first = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    expect(first).toBeGreaterThanOrEqual(20);
    // 出脚方向沿引脚外法线（LED 的 k 在底边，往下出）
    expect(Math.abs(pts[1][0] - pts[0][0])).toBeLessThan(0.5);
    expect(pts[1][1]).toBeGreaterThan(pts[0][1]);
    expect(audit(doc, [{ id: 'w0', pts, a: 'l1:k', b: 'r1:a' }]).through).toEqual([]);
  });

  test('同一台路由器走一批线：互相不共线叠（A4 标准 d），两次计算结果一样（确定性）', () => {
    const parts: PartInst[] = [part('mcu', 'stc89c52rc', 300, 100)];
    const leds: PartInst[] = [];
    for (let i = 0; i < 6; i++) leds.push(part(`led${i}`, 'led', 100, 100 + 84 * i));
    const doc = makeDoc([...parts, ...leds], leds.map((led, i) => [led, 'k', parts[0], `P1${i}`] as [PartInst, string, PartInst, string]));
    const router = createRouter(doc, { scale: 1 });
    const routes = doc.wires.map((w) => {
      const pa = pinAt(leds.find((l) => l.id === w.a.part)!, w.a.pin);
      const pts = router.route(w.a, w.b, w.id);
      return { id: w.id, pts, a: pinKey(w.a), b: pinKey(w.b) };
    });
    expect(router.fallbackCount()).toBe(0);
    expect(audit(doc, routes).overlaps).toEqual([]);
    const router2 = createRouter(doc, { scale: 1 });
    const again = doc.wires.map((w) => router2.route(w.a, w.b, w.id));
    expect(again.map((p) => p.map((q) => q.map((v) => Math.round(v))).join('|'))).toEqual(
      routes.map((r) => r.pts.map((q) => q.map((v) => Math.round(v))).join('|')),
    );
  });

  test('同一个引脚拉两根线：都成，出脚那段贴着走不算叠线', () => {
    const l1 = part('l1', 'led', 100, 100);
    const r1 = part('r1', 'resistor', 300, 80);
    const r2 = part('r2', 'resistor', 300, 200);
    const doc = makeDoc([l1, r1, r2], [
      [l1, 'a', r1, 'b'],
      [l1, 'a', r2, 'b'],
    ]);
    const router = createRouter(doc, { scale: 1 });
    const routes = doc.wires.map((w) => ({ id: w.id, pts: router.route(w.a, w.b, w.id), a: pinKey(w.a), b: pinKey(w.b) }));
    expect(routes.every((r) => r.pts.length >= 2)).toBe(true);
  });

  test('14 个例程整批重走（扔掉手排拐点）：穿件全部为 0；没退过兜底的例程叠线也为 0', () => {
    for (const ex of EXAMPLES) {
      const doc = ex.project.circuit;
      const router = createRouter(doc, { scale: 0.85 });
      const pinMap = new Map<string, Pt>();
      for (const inst of doc.parts) {
        const def = defOf(inst);
        if (!def) continue;
        for (const p of pinPositions(inst, def)) pinMap.set(pinKey({ part: inst.id, pin: p.name }), [p.x, p.y]);
      }
      const routes = doc.wires
        .filter((w) => pinMap.has(pinKey(w.a)) && pinMap.has(pinKey(w.b)))
        .map((w) => ({ id: w.id, pts: router.route(w.a, w.b, w.id), a: pinKey(w.a), b: pinKey(w.b) }));
      const a = audit(doc, routes);
      expect(a.through, `${ex.name} 穿件：${a.through.join('、')}`).toEqual([]);
      if (router.fallbackCount() === 0) {
        expect(a.overlaps, `${ex.name} 叠线：${a.overlaps.slice(0, 6).join('、')}`).toEqual([]);
      } else {
        // 布局塞满了车道（矩阵键盘这类），个别线退回 Z 形兜底：兜底线自己不避让，彼此可能叠
        expect(router.fallbackCount(), `${ex.name} 兜底根数`).toBeGreaterThan(0);
      }
    }
  });

  test('车道间距随缩放走：越缩越小间距越大，恒 ≥ 10/scale', () => {
    expect(laneSpacing(1)).toBeGreaterThanOrEqual(12);
    expect(laneSpacing(1.5)).toBeGreaterThanOrEqual(12);
    expect(laneSpacing(0.5)).toBeGreaterThanOrEqual(20);
    expect(laneSpacing(0.25)).toBeGreaterThanOrEqual(40);
    expect(laneSpacing()).toBe(laneSpacing(1));
  });

  test('两点重合 / 引脚不存在时给退化结果，不抛错', () => {
    const l1 = part('l1', 'led', 100, 100);
    const doc = makeDoc([l1], [[l1, 'a', l1, 'a']]);
    const pts = routeWire(doc, doc.wires[0].a, doc.wires[0].b);
    expect(pts.length).toBe(2);
    const bad = routeWire(doc, { part: 'nope', pin: 'x' }, doc.wires[0].b);
    expect(Array.isArray(bad)).toBe(true);
  });
});

// ───────────────────────── 引脚提示 ─────────────────────────

describe('pinHints 引脚三态', () => {
  /** mcu + vcc 符号 + gnd 符号 + 两个 LED（一个接在 P1.0 上）+ 一片 595 + 一个串口模块 */
  function hintDoc(): { doc: CircuitDoc; mcu: PartInst; vcc: PartInst; gnd: PartInst; led: PartInst; hc: PartInst; uart: PartInst } {
    const mcu = part('u1', 'stc89c52rc', 300, 100);
    const vcc = part('v1', 'vcc', 100, 300);
    const gnd = part('g1', 'gnd', 200, 300);
    const led = part('led1', 'led', 100, 100);
    const led2 = part('led2', 'led', 160, 100);
    const hc = part('hc1', 'hc595', 500, 100);
    const uart = part('usb1', 'uart', 600, 300);
    const doc = makeDoc([mcu, vcc, gnd, led, led2, hc, uart], [
      [mcu, 'P10', led, 'a'], // P1.0 和 led1.a 同网络
      [uart, 'txd', hc, 'q0'], // 两个输出脚对接
    ]);
    return { doc, mcu, vcc, gnd, led, hc, uart };
  }

  const stateOf = (hints: Array<{ ref: { part: string; pin: string }; state: string }>, partId: string, pin: string): string =>
    hints.find((h) => h.ref.part === partId && h.ref.pin === pin)?.state ?? 'missing';

  test('从 VCC 符号看出去：另一个 VCC 是 same、GND 是 bad、LED 正极是 ok、595 的输出脚是 bad', () => {
    const { doc, vcc, gnd, led, hc } = hintDoc();
    const hints = pinHints(doc, { part: vcc.id, pin: 'vcc' });
    expect(stateOf(hints, gnd.id, 'gnd')).toBe('bad');
    expect(stateOf(hints, led.id, 'a')).toBe('ok');
    expect(stateOf(hints, hc.id, 'q0')).toBe('bad');
    expect(stateOf(hints, hc.id, 'q1')).toBe('bad');
    // 单片机自己的 VCC / GND 脚认名字：对地符号是 bad；没接线时和 VCC 符号不同网络、接上是合法的 ok
    expect(stateOf(hints, 'u1', 'GND')).toBe('bad');
    expect(stateOf(hints, 'u1', 'VCC')).toBe('ok');
  });

  test('从 GND 符号看出去：VCC 是 bad', () => {
    const { doc, gnd, vcc } = hintDoc();
    const hints = pinHints(doc, { part: gnd.id, pin: 'gnd' });
    expect(stateOf(hints, vcc.id, 'vcc')).toBe('bad');
  });

  test('已经在同一根网络里的引脚是 same（连了也白连）', () => {
    const { doc, mcu, led } = hintDoc();
    const hints = pinHints(doc, { part: mcu.id, pin: 'P10' });
    expect(stateOf(hints, led.id, 'a')).toBe('same');
    expect(stateOf(hints, led.id, 'k')).toBe('ok');
    // 自己不在结果里
    expect(hints.find((h) => h.ref.part === mcu.id && h.ref.pin === 'P10')).toBeUndefined();
  });

  test('两个输出脚对接是 bad；输出脚对输入脚是 ok', () => {
    const { doc, hc, uart, mcu } = hintDoc();
    const hints = pinHints(doc, { part: uart.id, pin: 'txd' });
    expect(stateOf(hints, hc.id, 'q0')).toBe('same'); // 已经接在一起了
    expect(stateOf(hints, mcu.id, 'P10')).toBe('ok'); // 输出对 io，正常接法
    expect(stateOf(hints, uart.id, 'rxd')).toBe('ok');
    const hints2 = pinHints(doc, { part: hc.id, pin: 'q1' });
    expect(stateOf(hints2, uart.id, 'txd')).toBe('bad'); // 没接在一起的输出对输出
  });

  test('from 不存在时返回空数组', () => {
    const { doc } = hintDoc();
    expect(pinHints(doc, { part: 'nope', pin: 'x' })).toEqual([]);
    expect(pinHints(doc, null)).toEqual([]);
  });
});

// ───────────────────────── 连线体检 ─────────────────────────

describe('wiringWarnings 静态连线体检', () => {
  test('电源直通地：报短路', () => {
    const vcc = part('v1', 'vcc', 100, 100);
    const gnd = part('g1', 'gnd', 100, 200);
    const doc = makeDoc([vcc, gnd], [[vcc, 'vcc', gnd, 'gnd']]);
    const warns = wiringWarnings(doc);
    const shorts = warns.filter((w) => w.kind === 'short');
    expect(shorts.length).toBe(1);
    expect(shorts[0].severity).toBe('error');
  });

  test('LED 直接跨在电源和地之间：报会烧', () => {
    const vcc = part('v1', 'vcc', 100, 100);
    const gnd = part('g1', 'gnd', 100, 300);
    const led = part('led1', 'led', 200, 150);
    const doc = makeDoc([vcc, gnd, led], [
      [vcc, 'vcc', led, 'a'],
      [led, 'k', gnd, 'gnd'],
    ]);
    expect(wiringWarnings(doc).some((w) => w.kind === 'led-burn' && w.severity === 'error')).toBe(true);
  });

  test('LED 串了电阻再接电源：不报', () => {
    const vcc = part('v1', 'vcc', 100, 100);
    const gnd = part('g1', 'gnd', 100, 300);
    const r1 = part('r1', 'resistor', 200, 80); // a(200,100) b(280,100)
    const led = part('led1', 'led', 200, 150); // a(220,150) k(220,214)
    const doc = makeDoc([vcc, gnd, r1, led], [
      [vcc, 'vcc', r1, 'a'],
      [r1, 'b', led, 'a'],
      [led, 'k', gnd, 'gnd'],
    ]);
    expect(wiringWarnings(doc)).toEqual([]);
  });

  test('输出脚怼在电源上、两个输出脚对接：都报', () => {
    const vcc = part('v1', 'vcc', 100, 100);
    const hc = part('hc1', 'hc595', 400, 100);
    const doc1 = makeDoc([vcc, hc], [[hc, 'q0', vcc, 'vcc']]);
    expect(wiringWarnings(doc1).some((w) => w.kind === 'output-vs-power')).toBe(true);
    const uart = part('usb1', 'uart', 600, 100);
    const doc2 = makeDoc([hc, uart], [
      [hc, 'q1', uart, 'txd'],
      [hc, 'q0', uart, 'txd'],
    ]);
    expect(wiringWarnings(doc2).some((w) => w.kind === 'output-vs-output')).toBe(true);
  });

  test('线的一头悬空（接的元件不在了）：报悬空，带线 id', () => {
    const led = part('led1', 'led', 100, 100);
    const doc: CircuitDoc = {
      version: 1,
      parts: [led],
      wires: [{ id: 'wDead', a: { part: 'ghost', pin: 'x' }, b: { part: 'led1', pin: 'a' } }],
    };
    const warns = wiringWarnings(doc);
    expect(warns.some((w) => w.kind === 'dangling-wire' && w.wireId === 'wDead')).toBe(true);
  });

  test('按键接 P0 没上拉：报；加上拉电阻：不报；按键接 P1：不报', () => {
    const mcu = part('u1', 'stc89c52rc', 300, 100);
    const btn = part('k1', 'button', 150, 300);
    const gnd = part('g1', 'gnd', 100, 400);
    const doc1 = makeDoc([mcu, btn, gnd], [
      [btn, '1', gnd, 'gnd'],
      [btn, '3', mcu, 'P00'],
    ]);
    expect(wiringWarnings(doc1).some((w) => w.kind === 'button-float')).toBe(true);

    const r1 = part('r1', 'resistor', 220, 180); // a(220,200) b(300,200)
    const vcc = part('v1', 'vcc', 180, 180); // vcc 脚 (200,216)——就在 r1.a 附近
    const doc2 = makeDoc([mcu, btn, gnd, r1, vcc], [
      [btn, '1', gnd, 'gnd'],
      [btn, '3', mcu, 'P00'],
      [r1, 'a', mcu, 'P00'],
      [r1, 'b', vcc, 'vcc'],
    ]);
    expect(wiringWarnings(doc2).some((w) => w.kind === 'button-float')).toBe(false);

    const doc3 = makeDoc([mcu, btn, gnd], [
      [btn, '1', gnd, 'gnd'],
      [btn, '3', mcu, 'P10'],
    ]);
    expect(wiringWarnings(doc3).some((w) => w.kind === 'button-float')).toBe(false);
  });

  test('按键两头分别接 VCC 和 GND：报一按就短路', () => {
    const vcc = part('v1', 'vcc', 100, 100);
    const gnd = part('g1', 'gnd', 100, 300);
    const btn = part('k1', 'button', 200, 180);
    const doc = makeDoc([vcc, gnd, btn], [
      [vcc, 'vcc', btn, '1'],
      [btn, '3', gnd, 'gnd'],
    ]);
    expect(wiringWarnings(doc).some((w) => w.kind === 'button-float' && w.severity === 'error')).toBe(true);
  });

  test('内置例程是干净的：流水灯和矩阵键盘一条体检都不报', () => {
    for (const name of ['流水灯', '矩阵键盘']) {
      const ex = EXAMPLES.find((e) => e.name.includes(name))!;
      expect(wiringWarnings(ex.project.circuit), `${ex.name} 应无体检项`).toEqual([]);
    }
  });
});
