/**
 * 内置例程端到端测试（E1）：每个例程一条测试，断言“看得见的现象”。
 *
 * 2026-12-17：基础 5 个例程（流水灯 / 按键 / 定时器 / 外部中断 / 蜂鸣器）改照木西 MX-MCS51-JCB V1.0
 * 教学板接线（公共模块 muxi.ts / muxi-io.ts，接线表 work/BOARD/muxi-spec.md）：
 * 板上的灯 D201~D208 经三极管驱动接 P1，给 1 亮；按键 S17=P3.2（按下 0）；无源蜂鸣器在 P3.5（要方波）。
 * 这 5 条的断言按改板当天实测重写（出处见各条注释和 work/BOARD/X1/summary.md）；
 * 串口 / 舵机 / 步进没改板，断言沿旧实测（2026-12-16，记录在 ../../work/e1/observations.json）。
 * 容差都是实测值 ±15% 左右——内核或电路以后改动让现象超出容差时，
 * 先去复跑探针确认是新问题还是本来就该改期望，再动这里的数字。
 */
import { describe, expect, test } from 'vitest';
import { runExample, cyclesToMs, hasSdcc, type RunResult } from './harness';
import { EXAMPLES } from '../src/examples';
import { analyzeCircuit, MIN_RATIO } from './wire-health';
import type { CircuitDoc, PartStateMap } from '@sncc/circuit';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

/** 帧的真实时刻（毫秒）。不限速跑，墙钟不可信，用内核周期数换算 */
function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

/** 教学板上的灯按 label 找：D201~D208，编号尾数 = P1 位号 + 1 */
function lampId(r: RunResult, bit: number): string {
  const id = r.partsByLabel[`D${201 + bit}`];
  if (!id) throw new Error(`电路里找不到灯 D${201 + bit}（现有的 label：${Object.keys(r.partsByLabel).join('、')}）`);
  return id;
}

/** 某一帧里某盏灯亮不亮 */
function lampOn(r: RunResult, f: SimFrame, bit: number): boolean {
  return ((f.parts[lampId(r, bit)]?.view ?? {}) as { on?: boolean }).on === true;
}

/** 元件运行态里的 view（LED 的 {on}、蜂鸣器的 {on} 这类） */
function view(parts: PartStateMap, partId: string): Record<string, unknown> {
  return (parts[partId]?.view ?? {}) as Record<string, unknown>;
}

/** 采样轨迹压成“电平段”：[[开始ms, 结束ms], …]（只对 true 的段） */
function onSegments(frames: SimFrame[], isOn: (f: SimFrame) => boolean): Array<[number, number]> {
  const segs: Array<[number, number]> = [];
  let start: number | null = null;
  for (const f of frames) {
    const t = tMs(f);
    if (isOn(f)) {
      if (start === null) start = t;
    } else if (start !== null) {
      segs.push([start, t]);
      start = null;
    }
  }
  if (start !== null) segs.push([start, tMs(frames[frames.length - 1])]);
  return segs;
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** 编译不过的电路/代码在 SDCC 缺席时整组跳过 */
const skipNoSdcc = !hasSdcc();

describe.skipIf(skipNoSdcc)('内置例程端到端', () => {
  test('flow-led 流水灯：D201~D208（给 1 亮）按 P1.0→P1.7 轮流亮，约 500ms 挪一位（实测 501ms）', async () => {
    const r = await runExample('flow-led', { ms: 3000, sampleMs: 50 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    const circuit = EXAMPLES.find((e) => e.id === 'flow-led')!.project.circuit;
    expect(circuit.parts.filter((p) => p.type === 'led'), '电路里应有 8 盏灯 D201~D208').toHaveLength(8);

    // 亮的是哪一位（0 = P1.0/D201 … 7 = P1.7/D208）
    const lit: Array<{ t: number; bit: number }> = [];
    for (const f of r.frames) {
      const t = tMs(f);
      if (t < 25) continue; // 第 0 帧是刚装载：P1 锁存器复位值全 1，8 个灯都亮，等程序写入
      const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => lampOn(r, f, bit));
      expect(on, `t=${t.toFixed(0)}ms 应该恰好一盏灯亮（实测到 ${JSON.stringify(on)}）`).toHaveLength(1);
      lit.push({ t, bit: on[0] });
    }
    expect(lit.length).toBeGreaterThan(50);

    // 顺序 0→1→…→7→0：只在“换位”时比。一步一位，不跳不倒退（3 秒里走到 P1.5 为止）
    const changes: number[] = [lit[0].bit];
    for (let i = 1; i < lit.length; i++) {
      if (lit[i].bit !== lit[i - 1].bit) changes.push(lit[i].bit);
    }
    expect(changes[0], '第一个亮的应是 D201（P1.0）').toBe(0);
    for (let k = 1; k < changes.length; k++) {
      const want = (changes[k - 1] + 1) % 8;
      expect(changes[k], `第 ${k} 次换位后亮的应是 P1.${want}`).toBe(want);
    }
    // 每位停留时间 ≈500ms（实测相邻位置点亮间隔 500.8~501ms；DELAY_K 按内核实测校准过）
    const firstLit: Array<number | null> = new Array(8).fill(null);
    for (const { t, bit } of lit) if (firstLit[bit] === null) firstLit[bit] = t;
    const litGaps: number[] = [];
    for (let b = 1; b < 8; b++) {
      const prev = firstLit[b - 1];
      const cur = firstLit[b];
      if (cur !== null && prev !== null) litGaps.push(cur - prev);
    }
    expect(litGaps.length, '3 秒里至少要点亮 5 个位置').toBeGreaterThanOrEqual(5);
    for (const d of litGaps) {
      expect(d, '相邻两位点亮应隔 ≈500ms').toBeGreaterThan(425);
      expect(d).toBeLessThan(575);
    }
  }, 120000);

  test('key-led 按键控制 LED：按住 S17 灯 D201 亮、松开灯灭（实测亮段 [310, 610]），其余 7 个灯全程不亮', async () => {
    const r = await runExample('key-led', {
      ms: 1200,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 600, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    // 前 25ms 的帧不要：复位残态 P1 全 1，8 个灯都亮，等程序的 P1 = 0 跑到
    const segs = onSegments(r.frames.filter((f) => tMs(f) >= 25), (f) => lampOn(r, f, 0));
    // 实测亮段 [310, 610]：按下即亮、松开即灭
    expect(segs, '应恰好一段：按下到松开').toHaveLength(1);
    const [on, off] = segs[0];
    expect(on).toBeGreaterThanOrEqual(280);
    expect(on).toBeLessThanOrEqual(330);
    expect(off).toBeGreaterThanOrEqual(590);
    expect(off).toBeLessThanOrEqual(640);
    // 灯亮期间必须全程按着（把“松开还亮”这类漏网挡住）
    for (const f of r.frames) {
      const t = tMs(f);
      if (t > 350 && t < 550) expect(lampOn(r, f, 0), `t=${t}ms 按住期间灯应一直亮`).toBe(true);
    }
    // 程序只动 P1.0：其余 7 个灯全程不亮
    for (let bit = 1; bit < 8; bit++) {
      for (const f of r.frames) {
        if (tMs(f) <= 25) continue;
        expect(lampOn(r, f, bit), `t=${tMs(f).toFixed(0)}ms D${201 + bit} 不该亮`).toBe(false);
      }
    }
  }, 120000);

  test('timer-blink 定时器闪灯：D201（给 1 亮，上电先亮）每 50ms 翻转一次（实测翻转间隔 50.0ms）', async () => {
    const r = await runExample('timer-blink', { ms: 1200, sampleMs: 5 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const changes = r.frames
      .map((f) => ({ t: tMs(f), on: lampOn(r, f, 0) }))
      .filter((p, i, arr) => i > 0 && p.on !== arr[i - 1].on);
    expect(changes.length, '1.2 秒里翻转次数（每 50ms 一次）').toBeGreaterThanOrEqual(20);
    // 翻转间隔的中位数 ≈50ms（±15%）
    const gaps = changes.slice(1).map((p, i) => p.t - changes[i].t);
    gaps.sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    expect(median).toBeGreaterThan(42.5);
    expect(median).toBeLessThan(57.5);
  }, 120000);

  test('timer-poll 定时器查询闪灯：不开中断，主循环查 TF0，D201 每 50ms 翻转一次（实测间隔同中断版 50.0ms）', async () => {
    const r = await runExample('timer-poll', { ms: 1200, sampleMs: 5 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const changes = r.frames
      .map((f) => ({ t: tMs(f), on: lampOn(r, f, 0) }))
      .filter((p, i, arr) => i > 0 && p.on !== arr[i - 1].on);
    expect(changes.length, '1.2 秒里翻转次数（每 50ms 一次）').toBeGreaterThanOrEqual(20);
    // 翻转间隔的中位数 ≈50ms（±15%，口径同 timer-blink 那条）
    const gaps = changes.slice(1).map((p, i) => p.t - changes[i].t);
    gaps.sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)];
    expect(median).toBeGreaterThan(42.5);
    expect(median).toBeLessThan(57.5);
  }, 120000);

  test('ext-int 外部中断：D201 上电先亮（P1.0 初值 1），每按一次 S17 翻转一次，按住不放只翻一次（下降沿触发）；按下 / 松手时触点抖动也只算一次', async () => {
    // 12-17：中断里加了消抖。真板上的轻触按键按下去、弹起来触点都会抖几毫秒（一下按下 = 好几个下降沿），
    // 以前中断里直接翻转，真板上按一次灯翻几次、最后是亮是灭看运气。这里的按键操作照抖动的样子给：
    // 300ms 按下 → 303ms 弹开 → 306ms 又按下（按住）；700ms 松手 → 702ms 又碰上 → 705ms 松开
    const r = await runExample('ext-int', {
      ms: 1500,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 303, partLabel: 'S17', control: 'press', value: false },
        { atMs: 306, partLabel: 'S17', control: 'press', value: true },
        { atMs: 700, partLabel: 'S17', control: 'press', value: false },
        { atMs: 702, partLabel: 'S17', control: 'press', value: true },
        { atMs: 705, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1000, partLabel: 'S17', control: 'press', value: true },
      ],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const at = (t: number) => r.frames.find((f) => tMs(f) >= t)!;
    // 起点：程序把 P1.0 置 1（板上的灯给 1 亮）
    expect(lampOn(r, at(200), 0), '按下前灯应亮（上电 P1.0 = 1）').toBe(true);
    // 第一次按下（下降沿）→ 翻转成灭
    expect(lampOn(r, at(330), 0), '按下后灯应灭').toBe(false);
    // 按住 400ms：下降沿只有一次，不能再翻
    expect(lampOn(r, at(690), 0), '按住期间灯应保持灭（只翻一次）').toBe(false);
    // 松开（上升沿）不触发
    expect(lampOn(r, at(990), 0), '松开后灯应保持灭').toBe(false);
    // 第二次按下 → 再翻成亮
    expect(lampOn(r, at(1300), 0), '第二次按下后灯应亮').toBe(true);
  }, 120000);

  test('key-debounce 按键消抖：带抖动的一次按下只翻转一次（灭→亮），松手抖动不算第二次，再按一次翻转回灭', async () => {
    // 按键操作照真板触点抖动的样子给（同 ext-int 的做法）：
    // 300ms 按下 → 303ms 弹开 → 306ms 又按下（按住）；700ms 松手 → 702ms 又碰上 → 705ms 松开
    const r = await runExample('key-debounce', {
      ms: 1500,
      sampleMs: 10,
      steps: [
        { atMs: 300, partLabel: 'S17', control: 'press', value: true },
        { atMs: 303, partLabel: 'S17', control: 'press', value: false },
        { atMs: 306, partLabel: 'S17', control: 'press', value: true },
        { atMs: 700, partLabel: 'S17', control: 'press', value: false },
        { atMs: 702, partLabel: 'S17', control: 'press', value: true },
        { atMs: 705, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1000, partLabel: 'S17', control: 'press', value: true },
      ],
    });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const at = (t: number) => r.frames.find((f) => tMs(f) >= t)!;
    expect(lampOn(r, at(200), 0), '上电灯应全灭（P1 = 0，给 1 亮）').toBe(false);
    expect(lampOn(r, at(400), 0), '第一次按下（带抖动）后灯应亮：一次按下只翻转一次').toBe(true);
    expect(lampOn(r, at(690), 0), '按住期间灯应保持亮（消抖 + 等松手，不反复翻）').toBe(true);
    expect(lampOn(r, at(990), 0), '松手（带抖动）后灯应保持亮').toBe(true);
    expect(lampOn(r, at(1300), 0), '第二次按下后灯应灭（再按一下再翻一次）').toBe(false);
  }, 120000);

  test('uart 串口：上电发 Hello；打完一行按回车，它把整行回出来（攒一整行再回话，实测逐字节一致）', async () => {
    // 只发一个字、不按回车：还在攒，不该回话
    const a = await runExample('uart', {
      ms: 1500,
      serial: [{ atMs: 800, partLabel: 'USB1', text: 'h' }],
    });
    expectCompileOk(a);
    expect(a.stops).toEqual([]);
    expect(a.serial).toBe('Hello from STC89C52!\r\n');

    // 打 hi 回车：回的是整行「You typed: hi」。
    // （12-20 改：以前收到一个字节就回一长串，回话期间再来的 i 被接收寄存器丢掉——真机上也这样，学生打 hi 只回得出 h）
    const b = await runExample('uart', {
      ms: 2200,
      serial: [
        { atMs: 800, partLabel: 'USB1', text: 'hi\r\n' },
        { atMs: 1500, partLabel: 'USB1', text: 'abc\n' },
      ],
    });
    expectCompileOk(b);
    expect(b.stops).toEqual([]);
    expect(b.serial).toBe('Hello from STC89C52!\r\nYou typed: hi\r\nYou typed: abc\r\n');
  }, 120000);

  test('buzzer 蜂鸣器（无源，P3.5 方波驱动）：响约 0.2 秒 / 停 0.6 秒（实测响段 [80,320]、周期 840ms、段长 240ms），响段频率约 2.7kHz', async () => {
    const r = await runExample('buzzer', { ms: 1800, sampleMs: 20 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const bzId = EXAMPLES.find((e) => e.id === 'buzzer')!.project.circuit.parts.find((p) => p.type === 'buzzer_passive')!.id;
    const segs = onSegments(r.frames, (f) => view(f.parts, bzId).on === true);
    // 实测响段 [80, 320] [920, 1160] [1760, 2000]（sampleMs=20 同样是这三个数）：
    // 程序侧节奏由 left 计数保证（1078 个半周期 ≈ 0.2s 响 + delay_ms(600) ≈ 0.6s 停 = 800ms 周期），
    // 但蜂鸣器元件「在响」的判定要攒最近 40ms 的电平沿、且电路侧时钟比 CPU 慢一点——
    // 所以看起来的响段比程序晚约 80ms 起报、每段长约 240ms、相邻段起点差约 840ms（800 + 40 判定窗）
    expect(segs.length).toBeGreaterThanOrEqual(3);
    expect(segs[0][0], '上电后很快开始响（实测 80ms；元件判定窗 + 电路滞后）').toBeLessThanOrEqual(100);
    for (let i = 0; i < 2; i++) {
      const dur = segs[i + 1][0] - segs[i][0];
      expect(dur, `第 ${i + 1} 个周期：响+停 ≈840ms（程序侧 800ms，见上注释）`).toBeGreaterThan(780);
      expect(dur).toBeLessThan(900);
      const onLen = segs[i][1] - segs[i][0];
      expect(onLen, `第 ${i + 1} 段响的时长（实测 240ms = 0.2s 响 + 40ms 判定窗）`).toBeGreaterThan(200);
      expect(onLen).toBeLessThan(280);
    }
    // 响段里元件自报的频率在 2~4kHz（无源蜂鸣器要方波才响；重装值 0xFF5F，实测 2663~2664Hz）
    const freqs = r.frames
      .filter((f) => {
        const t = tMs(f);
        return t >= 120 && t <= 300;
      })
      .map((f) => (typeof view(f.parts, bzId).frequency === 'number' ? (view(f.parts, bzId).frequency as number) : 0))
      .filter((f) => f > 0);
    expect(freqs.length, '响段里应有报频率的采样帧').toBeGreaterThan(3);
    for (const f of freqs) {
      expect(f, '响段频率应在 2~4kHz').toBeGreaterThanOrEqual(2000);
      expect(f).toBeLessThanOrEqual(4000);
    }
  }, 120000);

  test('servo 舵机：PWM 高电平 0.5~2.5ms 且逐秒加宽，周期约 20ms（实测周期 20.53ms）', async () => {
    // 粗看：角度目标值一路加宽、舵机转到头
    const r1 = await runExample('servo', { ms: 2500, sampleMs: 100 });
    expectCompileOk(r1);
    expect(r1.stops).toEqual([]);
    const svId = EXAMPLES.find((e) => e.id === 'servo')!.project.circuit.parts.find((p) => p.type === 'servo')!.id;
    const targets = r1.frames
      .map((f) => (view(f.parts, svId).targetAngle as number) ?? null)
      .filter((v): v is number => v !== null);
    expect(targets.length).toBeGreaterThan(10);
    // 舵机角度目标在 0~180 内，且一路扫到 180°（0.5ms~2.5ms 对应 0°~180°）
    for (const v of targets) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(180);
    }
    expect(targets[targets.length - 1], '扫到结束应到 180°').toBe(180);
    expect(Math.max(...targets.slice(0, 8)), '前 0.8 秒应在中间附近（1.5ms 档）').toBeGreaterThan(80);
    const distinctTargets = [...new Set(targets)];
    expect(distinctTargets.length, '脉宽应逐秒变化，不止一档').toBeGreaterThanOrEqual(3);

    // 细看：用单片机 P1.0 锁存器重建 PWM 波形（0.2ms 一采样，取开头 120ms）
    const r2 = await runExample('servo', { ms: 120, sampleMs: 0.2 });
    expectCompileOk(r2);
    const levels = r2.frames.map((f) => ({ t: tMs(f), hi: (f.snapshot?.ports[1].latch ?? 0) & 1 }));
    const rises: number[] = [];
    const highs: Array<[number, number]> = [];
    for (let i = 1; i < levels.length; i++) {
      if (levels[i].hi === 1 && levels[i - 1].hi === 0) rises.push(levels[i].t);
      if (levels[i].hi === 0 && levels[i - 1].hi === 1) highs.push([rises[rises.length - 1], levels[i].t]);
    }
    // 第一个高电平是复位残态（装载时 P1 全 1），从第二个完整周期开始算
    expect(highs.length, '120ms 里应有 5 个以上完整脉冲').toBeGreaterThanOrEqual(5);
    const widths = highs.slice(1).map(([a, b]) => b - a);
    for (const w of widths) {
      expect(w, `高电平宽度 ${w.toFixed(2)}ms 应在 0.5~2.5ms 内`).toBeGreaterThan(0.5);
      expect(w).toBeLessThan(2.5);
      expect(w, `宽档 3×0.5ms 实测 ${w.toFixed(2)}ms（ISR 重装延迟会比 1.5ms 略长）`).toBeGreaterThan(1.2);
      expect(w).toBeLessThan(2.1);
    }
    const periods: number[] = [];
    for (let i = 1; i + 1 < rises.length; i++) periods.push(rises[i + 1] - rises[i]);
    for (const p of periods) {
      // 12-17 实测 20.51~20.61ms（每格 461 个机器周期 + 进中断的十来个周期 ≈ 0.513ms × 40）。
      // 以前实测 21.8~22.0ms：例程里定时初值写成了 0xFE13（注释算的是 0xFE33），真板上舵机脉宽跟着偏大、会顶到头。
      // 断言按 20ms ±5% 给；再超出这个范围先去看例程里的初值，别急着改这里。
      expect(p, `PWM 周期 ${p.toFixed(2)}ms 应在 20ms±5% 内`).toBeGreaterThan(19);
      expect(p).toBeLessThan(21.5);
    }
  }, 120000);

  test('stepper 步进电机：P2 低 4 位按八拍 01 03 02 06 04 0C 08 09 循环，每拍约 3ms', async () => {
    const r = await runExample('stepper', { ms: 200, sampleMs: 0.3 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const EXPECTED = [0x01, 0x03, 0x02, 0x06, 0x04, 0x0c, 0x08, 0x09];
    // 从 P2 锁存器低 4 位取时序（高 4 位例程不动，保持 F）
    const seq: Array<{ t: number; v: number }> = [];
    for (const f of r.frames) {
      const v = (f.snapshot?.ports[2].latch ?? 0xff) & 0x0f;
      const t = tMs(f);
      if (seq.length === 0 || seq[seq.length - 1].v !== v) seq.push({ t, v });
    }
    // 开头是复位残态 0xF（低 4 位也是 F），第一拍之后应严格按八拍循环
    expect(seq[0].v, '复位残态').toBe(0x0f);
    const beats = seq.slice(1);
    expect(beats.length, '200ms 里应有 60 拍以上').toBeGreaterThan(60);
    for (let i = 0; i < beats.length; i++) {
      expect(beats[i].v, `第 ${i} 拍（t=${beats[i].t.toFixed(1)}ms）应为 ${EXPECTED[i % 8].toString(16)}`).toBe(
        EXPECTED[i % 8],
      );
    }
    // 每拍 ≈3ms（实测 3.0~3.3ms；delay_ms(3) + 循环开销）
    const durs = beats.slice(1).map((b, i) => b.t - beats[i].t);
    const mean = durs.reduce((a, b) => a + b, 0) / durs.length;
    expect(mean, `平均每拍 ${mean.toFixed(2)}ms`).toBeGreaterThan(2.55);
    expect(mean).toBeLessThan(3.45);
    // 电机模型：时序对得上就会转
    const stId = EXAMPLES.find((e) => e.id === 'stepper')!.project.circuit.parts.find((p) => p.type === 'stepper28byj48')!.id;
    const lastAngle = (r.frames[r.frames.length - 1].parts[stId]?.view as { angle?: number }).angle ?? 0;
    expect(lastAngle, '电机应转过一定角度').toBeGreaterThan(0);
  }, 120000);
});

// ───────────── 改板例程的走线体检（静态，不需要 SDCC；算法同 muxi-board.test.ts 的 health） ─────────────

describe('改板例程的电路走线体检（静态）', () => {
  const circuitOf = (id: string): CircuitDoc => EXAMPLES.find((e) => e.id === id)!.project.circuit;
  const cases: Array<[string, CircuitDoc]> = [
    ['flow-led', circuitOf('flow-led')],
    ['key-led', circuitOf('key-led')],
    ['seg1-static', circuitOf('seg1-static')],
    ['timer-poll', circuitOf('timer-poll')],
    ['timer-blink', circuitOf('timer-blink')],
    ['ext-int', circuitOf('ext-int')],
    ['key-debounce', circuitOf('key-debounce')],
    ['buzzer', circuitOf('buzzer')],
  ];

  for (const [name, doc] of cases) {
    test(`${name}：每根线点得到、不穿件、异网不共线重叠、元件中心点得中`, () => {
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
      const through = r.through.map((t) => `${describeWire(t.wire)} 穿过 ${nameOf(t.part)}(${t.type})`);
      const overlap = r.overlapDiff.map((o) => `${describeWire(o.a)} 和 ${describeWire(o.b)} 共线重叠 ${o.len}px`);
      if (low.length || through.length || overlap.length || r.unclickable.length) {
        console.info(
          `[examples 体检] ${name} 体检没过：\n  ${[...low, ...through, ...overlap, ...r.unclickable.map((id) => `点不中 ${nameOf(id)}`)].join('\n  ')}`,
        );
      }
      expect(low, `${name}：点中率不足 60% 的导线`).toEqual([]);
      expect(through, `${name}：穿过别的元件`).toEqual([]);
      expect(overlap, `${name}：不同网络的导线共线重叠`).toEqual([]);
      expect(r.unclickable, `${name}：点不中的元件`).toEqual([]);
      const min = Math.round(Math.min(...[...r.ratios.values()]) * 100);
      console.info(`[examples 体检] ${name}：${doc.parts.length} 个元件、${doc.wires.length} 根导线，最低点中率 ${min}%，异网交叉 ${r.crossDiff} 处`);
    });
  }
});
