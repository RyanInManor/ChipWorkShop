/**
 * 木西教材板显示例程（X2）：seg4-count 四位数码管 + keypad 4×4 矩阵键盘。
 * 接线核对（computeNets）+ 走线体检（analyzeCircuit 四条判据）+ 真编译跑一遍看现象。
 * 板子接线照 work\BOARD\muxi-spec.md：数码管共阴、段接 P1（和灯共用驱动）、位选 P0.3~P0.0 给 0 选通；
 * 键盘列 c1~c4 = P2.7~P2.4（程序逐根拉低）、行 r1~r4 = P2.0~P2.3（程序读入）。
 */
import { describe, expect, it } from 'vitest';
import type { CircuitDoc } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import { CLOCK } from '../src/examples/shared';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { cyclesToMs, hasSdcc, runExample } from './harness';

const SEG4 = EXAMPLES.find((e) => e.id === 'seg4-count')!;
const KEYPAD = EXAMPLES.find((e) => e.id === 'keypad')!;

function netOf(doc: CircuitDoc): (label: string, pin: string) => number | undefined {
  const nets = computeNets(doc);
  const id = (label: string): string => {
    const hit = doc.parts.find((p) => p.label === label);
    if (!hit) throw new Error(`电路里没有 ${label}`);
    return hit.id;
  };
  return (label, pin) => nets.netOf.get(pinKey({ part: id(label), pin }));
}

/** 走线体检四条：每根线点得到、不穿别的元件、异网不共线重叠、每个元件点得中。返回最低点中率和交叉数 */
function health(doc: CircuitDoc, name: string): { minRatio: number; crossDiff: number; crossPairs: number } {
  const r = analyzeCircuit(doc);
  const nameOf = (id: string): string => {
    const p = doc.parts.find((x) => x.id === id);
    return p ? (p.label ?? p.type) : id;
  };
  const describeWire = (id: string): string => {
    const w = doc.wires.find((x) => x.id === id);
    return w ? `${id} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : id;
  };
  const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([id, v]) => `${describeWire(id)} 点中率 ${v.toFixed(2)}`);
  const through = r.through.map((t) => `${describeWire(t.wire)} 穿过 ${t.part}(${t.type})`);
  const overlap = r.overlapDiff.map((o) => `${describeWire(o.a)} 和 ${describeWire(o.b)} 共线重叠 ${o.len}px`);
  if (low.length || through.length || overlap.length || r.unclickable.length) {
    console.info(`[examples-display] ${name} 体检没过：\n  ${[...low, ...through, ...overlap, ...r.unclickable.map((id) => `点不中 ${nameOf(id)}`)].join('\n  ')}`);
  }
  if (r.crossPairs.length) {
    console.info(`[examples-display] ${name} 异网交叉 ${r.crossPairs.length} 处：\n  ${r.crossPairs.map((p) => `${describeWire(p.a)} × ${describeWire(p.b)}`).join('\n  ')}`);
  }
  expect(low, `${name}：点中率不足 60% 的导线`).toEqual([]);
  expect(through, `${name}：穿过别的元件`).toEqual([]);
  expect(overlap, `${name}：不同网络的导线共线重叠`).toEqual([]);
  expect(r.unclickable, `${name}：点不中的元件`).toEqual([]);
  const ratios = [...r.ratios.values()];
  return {
    minRatio: ratios.length ? Math.min(...ratios) : 1,
    crossDiff: r.crossDiff,
    crossPairs: r.crossPairs.length,
  };
}

/** 共阴段码（bit0=a … bit7=dp），用来把数码管 view 里的段图案认成字符 */
const SEG_SHAPES: Array<[string, number]> = [
  ['0', 0x3f], ['1', 0x06], ['2', 0x5b], ['3', 0x4f], ['4', 0x66],
  ['5', 0x6d], ['6', 0x7d], ['7', 0x07], ['8', 0x7f], ['9', 0x6f],
  ['A', 0x77], ['B', 0x7c], ['C', 0x39], ['D', 0x5e], ['-', 0x40],
];
function charOf(segs: boolean[]): string {
  const code = segs.reduce((acc, on, i) => acc + (on ? 1 << i : 0), 0);
  const hit = SEG_SHAPES.find(([, v]) => v === code);
  return hit ? hit[0] : `?(${code.toString(16)})`;
}
const shapeOf = (ch: string): boolean[] => {
  const hit = SEG_SHAPES.find(([c]) => c === ch);
  if (!hit) throw new Error(`段码表里没有 ${ch}`);
  return Array.from({ length: 8 }, (_, i) => ((hit[1] >> i) & 1) === 1);
};

/** 取仿真时刻 ≈ ms 的那一帧（runExample 不限速跑，帧的真实时刻看 cycles） */
function frameAt(frames: Array<Awaited<ReturnType<typeof runExample>>['frames'][number]>, ms: number, clockHz = CLOCK) {
  const f = frames.find((x) => cyclesToMs(x.snapshot?.cycles ?? 0, clockHz) >= ms);
  if (!f) throw new Error(`没有 ${ms}ms 的帧（最后 ${cyclesToMs(frames[frames.length - 1].snapshot?.cycles ?? 0, clockHz).toFixed(0)}ms）`);
  return f;
}

interface Seg4View {
  digits: boolean[];
  digitSegments: boolean[][];
}
type Run = Awaited<ReturnType<typeof runExample>>;
const segView = (r: Run): Seg4View => r.frames[r.frames.length - 1].parts[r.partsByLabel.DS1].view as Seg4View;

describe('教材板显示例程：接线', () => {
  it('seg4-count：数码管每段接对应的驱动输出节点，位 1~4 接 P0.3~P0.0', () => {
    const net = netOf(SEG4.project.circuit);
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].forEach((seg, bit) => {
      expect(net('DS1', seg), `段 ${seg}`).toBe(net(`D${201 + bit}`, 'a'));
    });
    ['d1', 'd2', 'd3', 'd4'].forEach((d, i) => {
      expect(net('DS1', d), `${d} ↔ P0.${3 - i}`).toBe(net('U1', `P0${3 - i}`));
    });
  });

  it('keypad：列 c1~c4 接 P2.7~P2.4（程序逐根拉低）、行 r1~r4 接 P2.0~P2.3（程序读入）；数码管块接线同 seg4', () => {
    const net = netOf(KEYPAD.project.circuit);
    ['r1', 'r2', 'r3', 'r4'].forEach((row, i) => {
      expect(net('KP1', row), `${row} ↔ P2.${i}`).toBe(net('U1', `P2${i}`));
    });
    ['c1', 'c2', 'c3', 'c4'].forEach((col, i) => {
      expect(net('KP1', col), `${col} ↔ P2.${7 - i}`).toBe(net('U1', `P2${7 - i}`));
    });
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].forEach((seg, bit) => {
      expect(net('DS1', seg), `段 ${seg}`).toBe(net(`D${201 + bit}`, 'a'));
    });
    ['d1', 'd2', 'd3', 'd4'].forEach((d, i) => {
      expect(net('DS1', d), `${d} ↔ P0.${3 - i}`).toBe(net('U1', `P0${3 - i}`));
    });
  });
});

describe('教材板显示例程：走线体检', () => {
  it('seg4-count：四条判据全过；异网交叉只有公共块自带的 28 对（2026-12-18 位选线 d4~d1 改成顺接 P0 后，原来位选彼此的 6 对没有了）', () => {
    const r = health(SEG4.project.circuit, 'seg4-count');
    console.info(`[examples-display] seg4-count：最低点中率 ${(r.minRatio * 100).toFixed(0)}%、异网交叉 ${r.crossDiff} 对`);
    expect(r.crossDiff, '异网交叉对数（公共模块自带 28 对是已知的）').toBe(28);
  });

  it('keypad：四条判据全过；异网交叉只有公共块自带的 28 对，P2 的 8 根线没有添新的', () => {
    const r = health(KEYPAD.project.circuit, 'keypad');
    console.info(`[examples-display] keypad：最低点中率 ${(r.minRatio * 100).toFixed(0)}%、异网交叉 ${r.crossDiff} 对`);
    expect(r.crossDiff, '异网交叉对数（公共模块自带 28 对是已知的）').toBe(28);
  });
});

describe.skipIf(!hasSdcc())('教材板显示例程：真程序跑一遍', () => {
  it('seg1-static：静态显示只选通位 4（P0 全程 0xFE），最右一位 0 起每秒加一：500/1500/2500/3400ms 是 0/1/2/3；其余三位和 8 个灯全程不亮', async () => {
    const r = await runExample('seg1-static', { ms: 3500, sampleMs: 5 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);

    // P0 全程钉在 0xFE：静态显示，不像 seg4-count 那样四位轮流选通。
    // 前 25ms 的帧不要：复位残态 P0 = 0xFF，等程序的 P0 = 0xFE 跑到（同 flow-led 那条的口径）
    for (let i = 0; i < r.frames.length; i++) {
      const p0 = r.frames[i].snapshot?.ports[0].latch;
      const t = cyclesToMs(r.frames[i].snapshot?.cycles ?? 0, CLOCK);
      if (p0 !== undefined && t >= 25) expect(p0, `t=${t.toFixed(0)}ms P0 应一直选通位 4`).toBe(0xfe);
    }

    // 最右一位（位 4 = digitSegments[3]）显示 0 → 1 → 2 → 3，每秒换一个
    // （delay_ms(1000) 实测约 1001.6ms，取样点都离换字的边界远）
    const digitAt = (ms: number): string => {
      const f = frameAt(r.frames, ms);
      const v = f.parts[r.partsByLabel.DS1].view as Seg4View;
      return charOf(v.digitSegments[3]);
    };
    expect(digitAt(500), '500ms 显示').toBe('0');
    expect(digitAt(1500), '1500ms 显示').toBe('1');
    expect(digitAt(2500), '2500ms 显示').toBe('2');
    expect(digitAt(3400), '3400ms 显示').toBe('3');

    // 其余三位（位 1~3）全程不亮：只有位 4 被选通
    expect(segView(r).digits, '只有位 4 亮').toEqual([false, false, false, true]);

    // 拨码开关 OFF：8 个灯的回路断开，一个都不亮（电流全给段）
    const lastFrame = r.frames[r.frames.length - 1];
    for (let bit = 0; bit < 8; bit++) {
      const d = r.partsByLabel[`D${201 + bit}`];
      expect((lastFrame.parts[d]?.view as { on?: boolean })?.on, `D${201 + bit}`).toBe(false);
    }
  });

  it('seg4-count：四位轮流选通（每帧至多一位在亮），显示 0 起每 0.4 秒加一：200/600/1000/1400ms 是 0/1/2/3', async () => {
    const r = await runExample('seg4-count', { ms: 1500, sampleMs: 2 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);

    // 任何一帧：P0 要么 0xFF（换位消影），要么恰有一位是 0（只有一位被选通＝只有一位在亮）
    const times = r.frames.map((f) => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK));
    for (let i = 0; i < r.frames.length; i++) {
      const p0 = r.frames[i].snapshot?.ports[0].latch ?? 0xff;
      const sel = [0, 1, 2, 3].filter((bit) => ((p0 >> bit) & 1) === 0);
      expect(sel.length, `t=${times[i].toFixed(1)}ms P0=0x${p0.toString(16)}：被选通的位`).toBeLessThanOrEqual(1);
    }

    // 显示的是 0000 → 0001 → 0002 → 0003：千~十位一直是 0，最右一位（位 4）0→1→2→3
    const shownAt = (ms: number): string[] => {
      const f = frameAt(r.frames, ms);
      const v = f.parts[r.partsByLabel.DS1].view as Seg4View;
      return v.digitSegments.filter((segs) => segs.some(Boolean)).map(charOf);
    };
    expect(charOf(segView(r).digitSegments[3]), '跑完最右一位停在').toBe('3');
    expect(new Set(shownAt(200)), '200ms 显示').toEqual(new Set(['0']));
    expect(new Set(shownAt(600)), '600ms 显示').toEqual(new Set(['0', '1']));
    expect(new Set(shownAt(1000)), '1000ms 显示').toEqual(new Set(['0', '2']));
    expect(new Set(shownAt(1400)), '1400ms 显示').toEqual(new Set(['0', '3']));

    // 四个位都被轮流选通过（动态扫描，余辉里四位都点亮过）
    const digits = segView(r).digits;
    expect(digits, '四个位都选通过').toEqual([true, true, true, true]);
  });

  it('keypad：按「5」→ 最右一位显示 5，别的位不亮；松手后保持', async () => {
    const r = await runExample('keypad', {
      ms: 1100,
      sampleMs: 20,
      steps: [
        { atMs: 300, partLabel: 'KP1', control: 'key:5', value: true },
        { atMs: 800, partLabel: 'KP1', control: 'key:5', value: false },
      ],
    });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);

    const viewAt = (ms: number): Seg4View => frameAt(r.frames, ms).parts[r.partsByLabel.DS1].view as Seg4View;
    const v = viewAt(600);
    expect(v.digits, '只有最右一位（位 4）亮').toEqual([false, false, false, true]);
    expect(v.digitSegments[3], '最右一位显示 5').toEqual(shapeOf('5'));
    // 松手后保持显示最后一个键
    expect(viewAt(1050).digitSegments[3], '松手后保持').toEqual(shapeOf('5'));
    // 程序把位选钉在 P0=0xFE
    const lastP0 = r.frames[r.frames.length - 1].snapshot?.ports[0].latch;
    expect(lastP0, 'P0 选通位 4').toBe(0xfe);
  });

  it('keypad：按「*」→ 最右一位显示 -；按「D」→ 显示 D', async () => {
    const star = await runExample('keypad', {
      ms: 600,
      steps: [{ atMs: 200, partLabel: 'KP1', control: 'key:*', value: true }],
    });
    expect(star.compile.ok, JSON.stringify(star.compile)).toBe(true);
    expect(segView(star).digitSegments[3], '* 显示 -').toEqual(shapeOf('-'));

    const d = await runExample('keypad', {
      ms: 600,
      steps: [{ atMs: 200, partLabel: 'KP1', control: 'key:D', value: true }],
    });
    expect(d.compile.ok, JSON.stringify(d.compile)).toBe(true);
    expect(segView(d).digitSegments[3], 'D 显示 D').toEqual(shapeOf('D'));
  });
});
