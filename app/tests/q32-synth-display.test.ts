/**
 * Q32（基础板综合例程 · 显示类）的测试：
 *  1. 接线核对（computeNets）：灯走 8 路驱动（给 1 亮）、数码管段/位选、点阵行/列、按键 S17/S18；
 *  2. 走线体检四条判据 + 异网交叉数（公共模块自带 28 对是已知的，秒表多两颗键、几根线，照实测记）；
 *  3. 真编译（SDCC）+ 真仿真，断言每个例程看得见的现象：
 *     - synth-delay-blink：D201 亮 0.5 秒 / 灭 0.5 秒（延时函数）；
 *     - synth-pulse-count：S17 按三下 = 3 = 00000011，D201、D202 亮，其余灭；
 *     - synth-timer2-flow：一次只有一盏灯亮，按 0→1→…→7 每 ≈500ms 挪一位（方式 2 自动重装）；
 *     - synth-stopwatch：S17 启停（走过 ≈1 秒停住读数），S18 清零归 0，再走 ≈0.55 秒读数对得上；
 *     - synth-clock：显示 10.30，中间的小数点一秒闪一次；
 *     - synth-dot-scroll：箭头图案的位置随时间往左移（offset 逐格加一）。
 */
import { describe, expect, it, test } from 'vitest';
import type { CircuitDoc } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import type { Example } from '../src/examples';
import { CLOCK } from '../src/examples/shared';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { cyclesToMs, hasSdcc, runExample } from './harness';

const IDS = ['synth-delay-blink', 'synth-pulse-count', 'synth-timer2-flow', 'synth-stopwatch', 'synth-clock', 'synth-dot-scroll'] as const;

const byId = (id: string): Example => {
  const hit = EXAMPLES.find((e) => e.id === id);
  if (!hit) throw new Error(`清单里没有 ${id}`);
  return hit;
};

function netOf(doc: CircuitDoc): (label: string, pin: string) => number | undefined {
  const nets = computeNets(doc);
  const id = (label: string): string => {
    const hit = doc.parts.find((p) => p.label === label);
    if (!hit) throw new Error(`电路里没有 ${label}`);
    return hit.id;
  };
  return (label, pin) => nets.netOf.get(pinKey({ part: id(label), pin }));
}

/** 电路里 y 最靠下的那颗地符号的网号（地符号没有 label，按「最靠下」挑：按键的地都画在按键下方） */
function lowestGndNet(doc: CircuitDoc): number | undefined {
  const nets = computeNets(doc);
  const gnds = doc.parts.filter((p) => p.type === 'gnd').sort((a, b) => b.y - a.y);
  if (!gnds.length) return undefined;
  return nets.netOf.get(pinKey({ part: gnds[0].id, pin: 'gnd' }));
}

/** 走线体检四条判据。返回最低点中率和异网交叉数（打出来记进报告） */
function health(doc: CircuitDoc, name: string): { minRatio: number; crossDiff: number } {
  const r = analyzeCircuit(doc);
  const nameOf = (id: string): string => {
    const p = doc.parts.find((x) => x.id === id);
    return p ? p.label ?? p.type : id;
  };
  const describeWire = (id: string): string => {
    const w = doc.wires.find((x) => x.id === id);
    return w ? `${id} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : id;
  };
  const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([id, v]) => `${describeWire(id)} 点中率 ${v.toFixed(2)}`);
  const through = r.through.map((t) => `${describeWire(t.wire)} 穿过 ${t.part}(${t.type})`);
  const overlap = r.overlapDiff.map((o) => `${describeWire(o.a)} 和 ${describeWire(o.b)} 共线重叠 ${o.len}px`);
  if (low.length || through.length || overlap.length || r.unclickable.length) {
    console.info(`[q32] ${name} 体检没过：\n  ${[...low, ...through, ...overlap, ...r.unclickable.map((id) => `点不中 ${nameOf(id)}`)].join('\n  ')}`);
  }
  expect(low, `${name}：点中率不足 60% 的导线`).toEqual([]);
  expect(through, `${name}：穿过别的元件`).toEqual([]);
  expect(overlap, `${name}：不同网络导线共线重叠`).toEqual([]);
  expect(r.unclickable, `${name}：点不中的元件`).toEqual([]);
  const ratios = [...r.ratios.values()];
  return { minRatio: ratios.length ? Math.min(...ratios) : 1, crossDiff: r.crossDiff };
}

describe('Q32 综合例程：接线', () => {
  it('灯类三个（延时闪烁 / 脉冲计数 / 方式2流水）：每个灯正极接对应那一路驱动的输出节点，驱动管基极接 P1；拨码 ON（上电合上）', () => {
    for (const id of ['synth-delay-blink', 'synth-pulse-count', 'synth-timer2-flow'] as const) {
      const net = netOf(byId(id).project.circuit);
      for (let i = 0; i < 8; i++) {
        expect(net(`D${201 + i}`, 'a'), `${id}：D${201 + i} 正极应接节点 Dx（接线点 = 电阻 a 脚）`).toBe(net(`R${201 + i}`, 'a'));
        expect(net(`Q${201 + i}`, 'e'), `${id}：Q${201 + i} 发射极接电阻另一头`).toBe(net(`R${201 + i}`, 'b'));
        expect(net(`Q${201 + i}`, 'b'), `${id}：Q${201 + i} 基极应接 P1.${i}`).toBe(net('U1', `P1${i}`));
      }
      const dip = byId(id).project.circuit.parts.find((p) => p.label === 'SW1');
      expect(dip?.props?.on, `${id}：灯的例程 SW1 上电要合着`).toBe('1');
    }
  });

  it('synth-pulse-count：S17 接 P3.2（INT0），另一头接地', () => {
    const doc = byId('synth-pulse-count').project.circuit;
    const net = netOf(doc);
    expect(net('S17', '4'), 'S17 一边接 P3.2').toBe(net('U1', 'P32'));
    expect(net('S17', '1'), 'S17 另一边接按键下方那颗地符号').toBe(lowestGndNet(doc));
  });

  it('显示类三个（秒表 / 时钟 / 点阵滚动）：数码管段接 8 路输出、位选接 P0.3~P0.0；点阵行接 8 路输出、列接 P0.0~P0.7；拨码 OFF', () => {
    for (const id of ['synth-stopwatch', 'synth-clock'] as const) {
      const net = netOf(byId(id).project.circuit);
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].forEach((seg, bit) => {
        expect(net('DS1', seg), `${id}：段 ${seg}`).toBe(net(`D${201 + bit}`, 'a'));
      });
      ['d1', 'd2', 'd3', 'd4'].forEach((d, i) => {
        expect(net('DS1', d), `${id}：${d} ↔ P0.${3 - i}`).toBe(net('U1', `P0${3 - i}`));
      });
      const dip = byId(id).project.circuit.parts.find((p) => p.label === 'SW1');
      expect(dip?.props?.on, `${id}：用数码管 SW1 要 OFF（上电断开）`).toBeUndefined();
    }
    {
      const net = netOf(byId('synth-dot-scroll').project.circuit);
      for (let i = 0; i < 8; i++) {
        expect(net('LED1', `r${i + 1}`), `r${i + 1} 应接第 ${201 + i} 路输出`).toBe(net(`D${201 + i}`, 'a'));
        expect(net('U1', `P1${i}`), `P1.${i} 应接 Q${201 + i} 基极`).toBe(net(`Q${201 + i}`, 'b'));
        expect(net('LED1', `c${i + 1}`), `c${i + 1} 应直连 P0.${i}`).toBe(net('U1', `P0${i}`));
      }
      const dip = byId('synth-dot-scroll').project.circuit.parts.find((p) => p.label === 'SW1');
      expect(dip?.props?.on, '用点阵 SW1 要 OFF（上电断开）').toBeUndefined();
    }
  });

  it('synth-stopwatch：S17=P3.2（启停）、S18=P3.3（清零），两颗键共用地符号', () => {
    const doc = byId('synth-stopwatch').project.circuit;
    const net = netOf(doc);
    expect(net('S17', '3'), 'S17 接 P3.2').toBe(net('U1', 'P32'));
    expect(net('S17', '2'), 'S17 接地').toBe(lowestGndNet(doc));
    expect(net('S18', '3'), 'S18 接 P3.3').toBe(net('U1', 'P33'));
    expect(net('S18', '2'), 'S18 和 S17 同一块地').toBe(lowestGndNet(doc));
  });
});

describe('Q32 综合例程：走线体检', () => {
  for (const id of IDS) {
    test(`${id}：每根线点得到、不穿件、无异网重叠、元件点得中`, () => {
      const doc = byId(id).project.circuit;
      const r = health(doc, id);
      console.info(
        `[q32] ${id}：${doc.parts.length} 元件 / ${doc.wires.length} 导线 / ${computeNets(doc).nets.length} 网，最低点中率 ${(r.minRatio * 100).toFixed(0)}%，异网交叉 ${r.crossDiff} 对`,
      );
    });
  }
});

// ───────────────────────── 真编译 + 真仿真（要本机有 SDCC） ─────────────────────────

type Run = Awaited<ReturnType<typeof runExample>>;
interface Seg4View {
  digits: boolean[];
  digitSegments: boolean[][];
}
const tOf = (f: Run['frames'][number]): number => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);
const frameAt = (frames: Run['frames'], ms: number): Run['frames'][number] => {
  const f = frames.find((x) => tOf(x) >= ms);
  if (!f) throw new Error(`没有 ${ms}ms 的帧（最后一帧 ${tOf(frames[frames.length - 1]).toFixed(0)}ms）`);
  return f;
};
/** 某一帧里某盏灯亮不亮（D201 = P1.0 … D208 = P1.7） */
function lampOn(r: Run, f: Run['frames'][number], bit: number): boolean {
  const id = r.partsByLabel[`D${201 + bit}`];
  if (!id) throw new Error(`电路里找不到灯 D${201 + bit}`);
  return ((f.parts[id]?.view ?? {}) as { on?: boolean }).on === true;
}
/** 一帧里亮着的灯的位号集合 */
function lampsOn(r: Run, f: Run['frames'][number]): number[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => lampOn(r, f, bit));
}
const SEG10 = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
/** 一位的段图案 → 数字（dp 位忽略；认不出返回 -1） */
const digitNum = (segs: boolean[]): number => SEG10.indexOf(segs.reduce((acc, on, i) => acc + (on ? 1 << i : 0), 0) & 0x7f);
const viewAt = (r: Run, ms: number): Seg4View => frameAt(r.frames, ms).parts[r.partsByLabel.DS1].view as Seg4View;
/** 秒表四位上的数值「秒.百分秒」（某位认不出返回 null） */
function stopwatchValue(v: Seg4View): number | null {
  const nums = v.digitSegments.map(digitNum);
  if (nums.some((n) => n < 0)) return null;
  return nums[0] * 10 + nums[1] + (nums[2] * 10 + nums[3]) / 100;
}

describe.skipIf(!hasSdcc())('Q32 综合例程：真编译 + 真仿真', () => {
  test('synth-delay-blink：D201 亮 ≈0.5 秒 / 灭 ≈0.5 秒（延时函数），其余 7 个灯全程不亮', async () => {
    const r = await runExample('synth-delay-blink', { ms: 2500, sampleMs: 10 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops, '程序不该中途停').toEqual([]);
    // 只动 D201：其余 7 个灯全程不亮（头 25ms 是复位残态：P1 全 1，八盏全亮，等程序写入）
    for (let bit = 1; bit < 8; bit++) {
      for (const f of r.frames) {
        if (tOf(f) <= 25) continue;
        expect(lampOn(r, f, bit), `t=${tOf(f).toFixed(0)}ms D${201 + bit} 不该亮`).toBe(false);
      }
    }
    // D201 的亮段：亮 0.5 秒 → 灭 0.5 秒 → …（DELAY_K=130 实测 delay_ms(500) ≈ 500.8ms）
    const segs: Array<[number, number]> = [];
    let start: number | null = null;
    for (const f of r.frames) {
      const t = tOf(f);
      if (t < 25) continue;
      if (lampOn(r, f, 0)) {
        if (start === null) start = t;
      } else if (start !== null) {
        segs.push([start, t]);
        start = null;
      }
    }
    if (start !== null) segs.push([start, tOf(r.frames[r.frames.length - 1])]);
    expect(segs.length, '2.5 秒里应有 3 段以上亮段（亮 0.5 灭 0.5 的节奏，尾巴掐半段）').toBeGreaterThanOrEqual(3);
    for (let i = 1; i < segs.length; i++) {
      const gap = segs[i][0] - segs[i - 1][0];
      expect(gap, `相邻亮段起点应隔 ≈1000ms（亮 0.5 + 灭 0.5），实测 ${gap.toFixed(0)}ms`).toBeGreaterThan(900);
      expect(gap).toBeLessThan(1100);
    }
    for (const [a, b] of segs) {
      expect(b - a, `亮段 ${a.toFixed(0)}~${b.toFixed(0)}ms 应 ≈500ms`).toBeGreaterThan(425);
      expect(b - a).toBeLessThan(575);
    }
  }, 120000);

  test('synth-pulse-count：S17 按三下，8 个灯按二进制走 00000001 → 00000010 → 00000011（一下只数一个）', async () => {
    const r = await runExample('synth-pulse-count', {
      ms: 1700,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 400, partLabel: 'S17', control: 'press', value: false },
        { atMs: 700, partLabel: 'S17', control: 'press', value: true },
        { atMs: 800, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1100, partLabel: 'S17', control: 'press', value: true },
        { atMs: 1200, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    const onAt = (ms: number): number[] => lampsOn(r, frameAt(r.frames, ms));
    expect(onAt(200), '没按之前 0 个：全灭').toEqual([]);
    expect(onAt(500), '按 1 下 = 1 = 00000001：只有 D201').toEqual([0]);
    expect(onAt(900), '按 2 下 = 2 = 00000010：只有 D202').toEqual([1]);
    expect(onAt(1300), '按 3 下 = 3 = 00000011：D201 + D202').toEqual([0, 1]);
    expect(onAt(1600), '松手后保持 3').toEqual([0, 1]);
    // 位 3~7（数到 8 以上才会亮的灯）全程不该亮
    for (let bit = 3; bit < 8; bit++) {
      for (const f of r.frames) {
        if (tOf(f) <= 25) continue;
        expect(lampOn(r, f, bit), `t=${tOf(f).toFixed(0)}ms D${201 + bit} 不该亮`).toBe(false);
      }
    }
  }, 120000);

  test('synth-timer2-flow（方式 2 自动重装）：一次只亮一盏，按 0→1→… 每 ≈500ms 挪一位', async () => {
    const r = await runExample('synth-timer2-flow', { ms: 3000, sampleMs: 20 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    const lit: Array<{ t: number; bit: number }> = [];
    for (const f of r.frames) {
      const t = tOf(f);
      if (t < 25) continue; // 复位残态 P1 全 1，八盏全亮
      const on = lampsOn(r, f);
      expect(on, `t=${t.toFixed(0)}ms 应恰好一盏灯亮（实测 ${JSON.stringify(on)}）`).toHaveLength(1);
      lit.push({ t, bit: on[0] });
    }
    expect(lit.length).toBeGreaterThan(80);
    const changes: number[] = [lit[0].bit];
    for (let i = 1; i < lit.length; i++) {
      if (lit[i].bit !== lit[i - 1].bit) changes.push(lit[i].bit);
    }
    expect(changes[0], '第一个亮的应是 D201（P1.0）').toBe(0);
    for (let k = 1; k < changes.length; k++) {
      const want = (changes[k - 1] + 1) % 8;
      expect(changes[k], `第 ${k} 次换位后亮的应是 P1.${want}`).toBe(want);
    }
    // 每位 ≈500ms（方式 2 每 256 周期溢出一次，数 1800 次 = 500.0ms 整）
    const firstLit: Array<number | null> = new Array(8).fill(null);
    for (const { t, bit } of lit) if (firstLit[bit] === null) firstLit[bit] = t;
    const gaps: number[] = [];
    for (let b = 1; b < 8; b++) {
      if (firstLit[b] !== null && firstLit[b - 1] !== null) gaps.push(firstLit[b]! - firstLit[b - 1]!);
    }
    expect(gaps.length, '3 秒里至少要点亮 5 个位置').toBeGreaterThanOrEqual(5);
    for (const g of gaps) {
      expect(g, `相邻两位点亮应隔 ≈500ms，实测 ${g.toFixed(0)}ms`).toBeGreaterThan(425);
      expect(g).toBeLessThan(575);
    }
  }, 120000);

  test('synth-stopwatch：S17 启停（走 ≈1 秒停住、读数冻结），S18 清零归 0，再走 ≈0.55 秒读数对得上', async () => {
    const r = await runExample('synth-stopwatch', {
      ms: 3700,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true }, // 启动
        { atMs: 450, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1300, partLabel: 'S17', control: 'press', value: true }, // 停（走过 ≈1 秒）
        { atMs: 1450, partLabel: 'S17', control: 'press', value: false },
        { atMs: 2100, partLabel: 'S18', control: 'press', value: true }, // 清零
        { atMs: 2250, partLabel: 'S18', control: 'press', value: false },
        { atMs: 2700, partLabel: 'S17', control: 'press', value: true }, // 再走
        { atMs: 2850, partLabel: 'S17', control: 'press', value: false },
        { atMs: 3250, partLabel: 'S17', control: 'press', value: true }, // 再停（走过 ≈0.55 秒）
        { atMs: 3400, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    expect(viewAt(r, 200).digits, '四位都在轮流扫').toEqual([true, true, true, true]);
    expect(stopwatchValue(viewAt(r, 200)), '没按之前 00.00').toBe(0);
    const v1 = stopwatchValue(viewAt(r, 1650));
    expect(v1, `走 ≈1 秒停住，读数应 ≈1.00（实测 ${v1}）`).not.toBeNull();
    expect(v1!).toBeGreaterThanOrEqual(0.85);
    expect(v1!).toBeLessThanOrEqual(1.15);
    expect(stopwatchValue(viewAt(r, 1950)), '停住后读数冻结').toBe(v1);
    expect(stopwatchValue(viewAt(r, 2450)), 'S18 清零后归 00.00').toBe(0);
    expect(stopwatchValue(viewAt(r, 2650)), '清零后不走就保持 0').toBe(0);
    const v2 = stopwatchValue(viewAt(r, 3600));
    expect(v2, `再走 ≈0.55 秒停住，读数应 ≈0.55（实测 ${v2}）`).not.toBeNull();
    expect(v2!).toBeGreaterThanOrEqual(0.4);
    expect(v2!).toBeLessThanOrEqual(0.7);
  }, 180000);

  test('synth-clock：显示 10.30（开机时间），中间的小数点一秒闪一次；走满 1 分钟分位进一', async () => {
    const r = await runExample('synth-clock', { ms: 2600, sampleMs: 1 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    // 四位都在轮流扫（P0 依次出现 0xF7/0xFB/0xFD/0xFE）
    const seen = new Set<number>();
    for (const f of r.frames) {
      const p0 = f.snapshot?.ports[0].latch ?? -1;
      if (p0 >= 0) seen.add(p0 & 0xff);
    }
    expect([0xf7, 0xfb, 0xfd, 0xfe].filter((v) => seen.has(v)), '位选码都轮到过').toHaveLength(4);
    // 显示 10.30（dp 位忽略；位 1 = 时的十位 … 位 4 = 分的个位）
    const nums = viewAt(r, 300).digitSegments.map(digitNum);
    expect(nums, '开机 10:30').toEqual([1, 0, 3, 0]);
    // 小数点位在位 2 上（时和分中间；12-19 R2 纠正：以前点在位 1 上，显示成 1.030）：每 0.5 秒翻转一次 = 一秒闪一下
    const dpSeries: Array<{ t: number; on: boolean }> = [];
    for (const f of r.frames) {
      const p0 = f.snapshot?.ports[0].latch ?? -1;
      if ((p0 & 0xff) === 0xfb) {
        dpSeries.push({ t: tOf(f), on: ((f.snapshot?.ports[1].latch ?? 0) & 0x80) !== 0 });
      }
    }
    expect(dpSeries.length, '扫到位 2 的采样帧要够多').toBeGreaterThan(100);
    let flips = 0;
    for (let i = 1; i < dpSeries.length; i++) {
      if (dpSeries[i].on !== dpSeries[i - 1].on) flips += 1;
    }
    expect(flips, `2.6 秒里小数点应翻转 ≥3 次（每 0.5 秒一次），实测 ${flips}`).toBeGreaterThanOrEqual(3);

    // 走满 1 分钟：分位 30 → 31（长仿真，不限速跑，只取结尾）
    const long = await runExample('synth-clock', { ms: 63000 });
    expect(long.compile.ok).toBe(true);
    expect(long.stops).toEqual([]);
    const late = viewAt(long, 60000).digitSegments.map(digitNum);
    expect(late, '60 秒后应显示 10:31').toEqual([1, 0, 3, 1]);
  }, 300000);

  test('synth-dot-scroll：箭头图案随时间往左滚（offset 每 ≈0.37 秒加一），位置逐格对得上', async () => {
    const IMG = [0x04, 0x0a, 0x1f, 0x04, 0x04, 0x00, 0x00, 0x00]; // 例程里的箭头「←」
    // 画面 offset=off 时的样子：第 c 列 = IMG[(c+off) % 8]，view 的行字节 bit(7-c) = 第 c 列
    const rowsAt = (off: number): number[] =>
      Array.from({ length: 8 }, (_, rr) =>
        Array.from({ length: 8 }, (_, c) => (IMG[(c + off) % 8] >> rr) & 1).reduce((acc, b, c) => acc | (b << (7 - c)), 0),
      );
    const r = await runExample('synth-dot-scroll', { ms: 1300, sampleMs: 2 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    const led1 = r.partsByLabel.LED1;
    const rowsOf = (ms: number): number[] =>
      ((frameAt(r.frames, ms).parts[led1]?.view as { rows?: number[] })?.rows ?? []).slice();
    // 图案挪一格实测 ≈0.37 秒（探针实测第一步换格 ≈366ms；点阵 view 有 120ms 余辉，
    // 读数的点都放在纯 offset 窗口正中：换格后 120ms 以后、下次换格以前）
    expect(rowsOf(150), 't=150ms：offset 0（箭头在原位）').toEqual(rowsAt(0));
    expect(rowsOf(600), 't=600ms：offset 1（往左挪了一格）').toEqual(rowsAt(1));
    expect(rowsOf(960), 't=960ms：offset 2').toEqual(rowsAt(2));
    expect(rowsOf(1290), 't=1290ms：offset 3').toEqual(rowsAt(3));
    // 每一格的样子都互不相同（真的在动，不是钉着不动）
    const setOf = (off: number): string => rowsAt(off).join(',');
    expect(new Set([0, 1, 2, 3].map(setOf)).size, '四个 offset 的图案互不相同').toBe(4);
  }, 120000);
});
