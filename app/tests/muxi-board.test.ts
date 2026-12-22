/**
 * 教材板公共电路模块（app/src/examples/muxi.ts）：接线核对 + 走线体检 + 真程序跑一遍。
 * 电路按 work\BOARD\muxi-spec.md 的接线搭：P1 → 跟随器 → 节点 Dx → 灯 → 拨码开关 SW1 → 地，给 1 亮；
 * 数码管的段 / 点阵的行接在同一个 Dx 上，位 / 列接 P0。
 */
import { describe, expect, it } from 'vitest';
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../src/examples/build';
import { CLOCK } from '../src/examples/shared';
import { muxiP0ToBottom, muxiLedChain, muxiMcu, muxiTapsToTop } from '../src/examples/muxi';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { cyclesToMs, hasSdcc, runExample } from './harness';

function ledBoard(dipOn = true): { doc: CircuitDoc; dip: string } {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  const { dip } = muxiLedChain(b, u, dipOn ? undefined : { dipOn: false });
  return { doc: b.doc(), dip: dip.id };
}

/** 数码管正着放：段引脚在上沿（接 8 路输出）、位选引脚在下沿（接 P0） */
function segBoard(): { doc: CircuitDoc; dip: string } {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  // 用显示器件时拨码开关拨 OFF（板上的用法）：灯的回路断开，每一路的电流全给段
  const { taps, dip } = muxiLedChain(b, u, { dipOn: false });
  const ds = b.add('sevenseg4', 512, 620, undefined, 'DS1');
  muxiTapsToTop(b, taps, ds, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']);
  muxiP0ToBottom(b, u, ds, ['d4', 'd3', 'd2', 'd1']);
  return { doc: b.doc(), dip: dip.id };
}

/** 点阵正着放：行引脚在上沿（接 8 路输出）、列引脚在下沿（接 P0） */
function matrixBoard(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  const { taps } = muxiLedChain(b, u, { dipOn: false });
  const m = b.add('matrix8x8', 512, 640, undefined, 'LED1');
  muxiTapsToTop(b, taps, m, ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']);
  muxiP0ToBottom(b, u, m, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  return b.doc();
}

/** 走线体检四条：每根线点得到、不穿别的元件、异网不共线重叠、每个元件点得中 */
function health(doc: CircuitDoc, name: string): ReturnType<typeof analyzeCircuit> {
  const r = analyzeCircuit(doc);
  const nameOf = (id: string): string => {
    const p = doc.parts.find((x) => x.id === id);
    return p ? p.label ?? p.type : id;
  };
  // 报错时带上这根线是从哪到哪，不然只有一堆编号
  const describeWire = (id: string): string => {
    const w = doc.wires.find((x) => x.id === id);
    return w ? `${id} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : id;
  };
  const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([id, v]) => `${describeWire(id)} 点中率 ${v.toFixed(2)}`);
  const through = r.through.map((t) => `${describeWire(t.wire)} 穿过 ${t.part}(${t.type})`);
  const overlap = r.overlapDiff.map((o) => `${describeWire(o.a)} 和 ${describeWire(o.b)} 共线重叠 ${o.len}px`);
  if (low.length || through.length || overlap.length || r.unclickable.length) {
    console.info(`[muxi-board] ${name} 体检没过：\n  ${[...low, ...through, ...overlap, ...r.unclickable.map((id) => `点不中 ${nameOf(id)}`)].join('\n  ')}`);
  }
  if (r.crossPairs.length) {
    console.info(`[muxi-board] ${name} 异网交叉 ${r.crossPairs.length} 处：\n  ${r.crossPairs.map((p) => `${describeWire(p.a)} × ${describeWire(p.b)}`).join('\n  ')}`);
  }
  expect(low, `${name}：点中率不足 60% 的导线`).toEqual([]);
  expect(through, `${name}：穿过别的元件`).toEqual([]);
  expect(
    overlap,
    `${name}：不同网络的导线共线重叠`,
  ).toEqual([]);
  expect(r.unclickable, `${name}：点不中的元件`).toEqual([]);
  return r;
}

function netOf(doc: CircuitDoc): (label: string, pin: string) => number | undefined {
  const nets = computeNets(doc);
  const id = (label: string): string => {
    const hit = doc.parts.find((p) => p.label === label);
    if (!hit) throw new Error(`电路里没有 ${label}`);
    return hit.id;
  };
  return (label, pin) => nets.netOf.get(pinKey({ part: id(label), pin }));
}

describe('教材板公共模块：接线', () => {
  it('每一路：P1.x — 三极管基极；发射极 — 电阻 — 节点 — 灯的正极', () => {
    const net = netOf(ledBoard().doc);
    for (let bit = 0; bit < 8; bit++) {
      const n = String(201 + bit);
      expect(net('U1', `P1${bit}`), `P1.${bit} → Q${n} 基极`).toBe(net(`Q${n}`, 'b'));
      expect(net(`Q${n}`, 'e'), `Q${n} 发射极 → R${n}`).toBe(net(`R${n}`, 'b'));
      expect(net(`R${n}`, 'a'), `R${n} → D${n} 正极`).toBe(net(`D${n}`, 'a'));
      expect(net(`Q${n}`, 'c'), `Q${n} 集电极是电源`).not.toBe(net(`Q${n}`, 'e'));
    }
  });

  it('8 个灯的负极汇成一条线，经 SW1 第 1 位接地', () => {
    const { doc, dip } = ledBoard();
    const net = netOf(doc);
    const k = net('D201', 'k');
    expect(k).toBeDefined();
    for (let bit = 1; bit < 8; bit++) expect(net(`D${201 + bit}`, 'k')).toBe(k);
    const dipNet = computeNets(doc).netOf.get(pinKey({ part: dip, pin: '1' }));
    expect(dipNet, 'SW1 引脚 1 接在灯的负极那条线上').toBe(k);
  });

  it('数码管：段接对应的节点、位接 P0.3~P0.0', () => {
    const net = netOf(segBoard().doc);
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].forEach((seg, bit) => {
      expect(net('DS1', seg), `段 ${seg}`).toBe(net(`D${201 + bit}`, 'a'));
    });
    ['d1', 'd2', 'd3', 'd4'].forEach((d, i) => {
      expect(net('DS1', d), d).toBe(net('U1', `P0${3 - i}`));
    });
  });

  it('点阵：行接对应的节点、列接 P0.0~P0.7', () => {
    const net = netOf(matrixBoard());
    for (let i = 0; i < 8; i++) {
      expect(net('LED1', `r${i + 1}`), `r${i + 1}`).toBe(net(`D${201 + i}`, 'a'));
      expect(net('LED1', `c${i + 1}`), `c${i + 1}`).toBe(net('U1', `P0${i}`));
    }
  });
});

describe('教材板公共模块：走线体检', () => {
  it('只带灯：每根线点得到、不穿件、不重叠，没有交叉', () => {
    const { doc } = ledBoard();
    const r = health(doc, '灯');
    console.info(`[muxi-board] 灯：${doc.parts.length} 个元件、${doc.wires.length} 根导线、异网交叉 ${r.crossDiff} 处`);
    expect(r.crossDiff, '异网交叉').toBe(0);
  });

  it('带数码管：每根线点得到、不穿件、不重叠', () => {
    const { doc } = segBoard();
    const r = health(doc, '数码管');
    console.info(`[muxi-board] 数码管：${doc.parts.length} 个元件、${doc.wires.length} 根导线、异网交叉 ${r.crossDiff} 处`);
  });

  it('带点阵：每根线点得到、不穿件、不重叠', () => {
    const doc = matrixBoard();
    const r = health(doc, '点阵');
    console.info(`[muxi-board] 点阵：${doc.parts.length} 个元件、${doc.wires.length} 根导线、异网交叉 ${r.crossDiff} 处`);
  });
});

describe.skipIf(!hasSdcc())('教材板公共模块：真程序跑一遍', () => {
  const src = (p1: number, p0?: number): string =>
    `#include <reg52.h>\nvoid main(void) {\n  P1 = 0x${p1.toString(16).padStart(2, '0')};\n${p0 === undefined ? '' : `  P0 = 0x${p0.toString(16).padStart(2, '0')};\n`}  while (1) {}\n}\n`;
  interface LedView {
    on: boolean;
    current: number;
  }
  type Run = Awaited<ReturnType<typeof runExample>>;
  const last = (r: Run) => r.frames[r.frames.length - 1];
  const ledsAt = (r: Run, f: number): LedView[] =>
    [0, 1, 2, 3, 4, 5, 6, 7].map((bit) => r.frames[f].parts[r.partsByLabel[`D${201 + bit}`]].view as LedView);
  const project = (doc: CircuitDoc, source: string) => ({ source, circuit: doc, clockHz: CLOCK, model: 'small' as const });

  it('P1 = 0xFF：8 个灯全亮，每路 0.1~0.4mA（给 1 亮）', async () => {
    const { doc } = ledBoard();
    const r = await runExample(project(doc, src(0xff)), { ms: 300 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    const leds = ledsAt(r, r.frames.length - 1);
    for (let bit = 0; bit < 8; bit++) {
      expect(leds[bit].on, `D${201 + bit}`).toBe(true);
      expect(leds[bit].current, `D${201 + bit} 电流`).toBeGreaterThan(0.1);
      expect(leds[bit].current, `D${201 + bit} 电流`).toBeLessThan(0.4);
    }
  });

  it('P1 = 0：8 个灯全灭；P1 = 0xFE 只有第 1 路灭；P1 = 0x7F 只有第 8 路灭', async () => {
    const { doc } = ledBoard();
    const z = await runExample(project(doc, src(0x00)), { ms: 300 });
    expect(ledsAt(z, z.frames.length - 1).map((l) => l.on)).not.toContain(true);
    const a = await runExample(project(doc, src(0xfe)), { ms: 300 });
    expect(ledsAt(a, a.frames.length - 1).map((l) => l.on)).toEqual([false, true, true, true, true, true, true, true]);
    const b = await runExample(project(doc, src(0x7f)), { ms: 300 });
    expect(ledsAt(b, b.frames.length - 1).map((l) => l.on)).toEqual([true, true, true, true, true, true, true, false]);
  });

  it('拨码开关是灯回路的总开关：上电断开就全灭，学生点一下第 1 位才亮，再点一下又灭', async () => {
    const { doc } = ledBoard(false);
    const r = await runExample(project(doc, src(0xff)), {
      ms: 700,
      sampleMs: 50,
      steps: [
        { atMs: 250, partLabel: 'SW1', control: 'bit:0', value: true },
        { atMs: 450, partLabel: 'SW1', control: 'bit:0', value: true },
      ],
    });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    const onAt = (ms: number): boolean[] => {
      const f = r.frames.find((x) => cyclesToMs(x.snapshot.cycles, CLOCK) >= ms);
      if (!f) throw new Error(`没有 ${ms}ms 的帧`);
      return [0, 1, 2, 3, 4, 5, 6, 7].map((bit) => (f.parts[r.partsByLabel[`D${201 + bit}`]].view as LedView).on);
    };
    expect(onAt(200), '开关断着：全灭').not.toContain(true);
    expect(onAt(400), '第 1 位合上：全亮').not.toContain(false);
    expect(onAt(650), '再点一下：全灭').not.toContain(true);
  });

  it('数码管（拨码开关 OFF）：P1 = 0x06（b、c 段）、P0 = 0xF7（选第 1 位）→ 第 1 位显示「1」，别的不该亮', async () => {
    const { doc } = segBoard();
    const r = await runExample(project(doc, src(0x06, 0xf7)), { ms: 400 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    const v = last(r).parts[r.partsByLabel.DS1].view as { digits: boolean[]; digitSegments: boolean[][] };
    expect(v.digits[0], '第 1 位选通').toBe(true);
    expect(v.digits.slice(1).some(Boolean), '别的位没选通').toBe(false);
    expect(v.digitSegments[0].slice(0, 3), 'a、b、c').toEqual([false, true, true]);
    expect(v.digitSegments[0].slice(3).some(Boolean), 'd~dp').toBe(false);
    // 拨码开关 OFF：灯的回路断开，8 个灯都不亮（每一路的电流全给了段）
    for (let bit = 0; bit < 8; bit++) expect(last(r).parts[r.partsByLabel[`D${201 + bit}`]].view as LedView, `D${201 + bit}`).toMatchObject({ on: false });
  });

  it('数码管（拨码开关 ON）：灯和段分同一份电流，段判成不亮——板上用显示器件时要把灯的回路拨 OFF', async () => {
    const b = new CircuitBuilder();
    const u = muxiMcu(b);
    const { taps } = muxiLedChain(b, u); // 拨码开关合着
    const ds = b.add('sevenseg4', 512, 620, undefined, 'DS1');
    muxiTapsToTop(b, taps, ds, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']);
    muxiP0ToBottom(b, u, ds, ['d4', 'd3', 'd2', 'd1']);
    const r = await runExample(project(b.doc(), src(0x06, 0xf7)), { ms: 400 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(last(r).parts[r.partsByLabel.D202].view as LedView, 'b 段那一路的灯还在亮').toMatchObject({ on: true });
    expect(last(r).parts[r.partsByLabel.DS1].view as { digits: boolean[] }).toMatchObject({ digits: [false, false, false, false] });
  });

  it('点阵：P1 = 0x01、P0 = 0xFE → 只有第 1 行第 1 列亮', async () => {
    const doc = matrixBoard();
    const r = await runExample(project(doc, src(0x01, 0xfe)), { ms: 400 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    const v = last(r).parts[r.partsByLabel.LED1].view as { rows: number[] };
    expect(v.rows[0]).toBe(0x80); // bit7 = 第 1 列
    expect(v.rows.slice(1).every((x) => x === 0)).toBe(true);
  });
});
