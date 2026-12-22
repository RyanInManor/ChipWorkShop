/**
 * Q43（DS1302 两个例程）的测试：
 *  1. 接线核对（computeNets）：照木西课程应用板——LCD1602 数据=P1 整口、RS/RW/E=P2.0~2、
 *     DS1302 CE/I/O/SCLK=P2.3~5、VCC1/VCC2 都接 5V、两颗按键 S19=P3.4 / S20=P3.5 接地；
 *  2. 走线体检四条判据（点得到、不穿件、无异网重叠）；
 *  3. 真编译（SDCC）+ 真仿真：
 *     - ds1302-clock-read：LCD 第一行显示日期、第二行显示 10:30:50 起的时间且每秒走；
 *       走过一分钟后分钟位进到 31（10:31:5x）；芯片运行态（view）与屏幕一致；
 *     - ds1302-clock-adjust：S19 选位（时→分），S20 加一：时 10→11、分 30→32；
 *       被选中的两位拿秒的奇偶闪烁（"11" 和 "  " 两种都出现）。
 *
 * LCD 每秒整行重写一次（约 16ms），采样可能落在重写中途——断言只认「整行拼写合法」的帧。
 */
import { describe, expect, it, test } from 'vitest';
import type { CircuitDoc } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import type { Example } from '../src/examples';
import { CLOCK } from '../src/examples/shared';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { cyclesToMs, hasSdcc, runExample } from './harness';

const IDS = ['ds1302-clock-read', 'ds1302-clock-adjust'] as const;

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

describe('Q43 DS1302 例程：接线（照课程应用板）', () => {
  it('两个例程都标「要应用板」，板子准备写的是应用板那句话', () => {
    for (const id of IDS) {
      const e = byId(id);
      expect(e.appBoard, `${id} 应标 appBoard`).toBe(true);
      expect(e.offboard, `${id} 不该标 offboard（元件在应用板上，不用自己外接）`).toBeUndefined();
      expect(e.boardPrep, `${id} 的烧录准备`).toContain('应用板');
    }
  });

  it('LCD1602：数据 D0~D7 = P1.0~P1.7 整口，RS=P2.0、RW=P2.1、E=P2.2', () => {
    for (const id of IDS) {
      const net = netOf(byId(id).project.circuit);
      for (let i = 0; i < 8; i++) {
        expect(net('LCD1', `d${i}`), `${id}：D${i} 应接 P1.${i}`).toBe(net('U1', `P1${i}`));
      }
      expect(net('LCD1', 'rs'), `${id}：RS`).toBe(net('U1', 'P20'));
      expect(net('LCD1', 'rw'), `${id}：RW`).toBe(net('U1', 'P21'));
      expect(net('LCD1', 'e'), `${id}：E`).toBe(net('U1', 'P22'));
    }
  });

  it('DS1302：CE=P2.3、I/O=P2.4、SCLK=P2.5，VCC1/VCC2 都接 5V，GND 接地', () => {
    for (const id of IDS) {
      const doc = byId(id).project.circuit;
      const net = netOf(doc);
      expect(net('RTC1', 'ce'), `${id}：CE`).toBe(net('U1', 'P23'));
      expect(net('RTC1', 'io'), `${id}：I/O`).toBe(net('U1', 'P24'));
      expect(net('RTC1', 'sclk'), `${id}：SCLK`).toBe(net('U1', 'P25'));
      // VCC1 和 VCC2 接在同一个电源网上（课程板没备用电池，两脚都接 5V）
      expect(net('RTC1', 'vcc1'), `${id}：VCC1`).toBe(net('RTC1', 'vcc2'));
      const nets = computeNets(doc);
      const vccNets = doc.parts.filter((p) => p.type === 'vcc').map((p) => nets.netOf.get(pinKey({ part: p.id, pin: 'vcc' })));
      expect(vccNets, `${id}：DS1302 的电源脚应接到某个 VCC 符号`).toContain(net('RTC1', 'vcc1'));
      const gndNets = doc.parts.filter((p) => p.type === 'gnd').map((p) => nets.netOf.get(pinKey({ part: p.id, pin: 'gnd' })));
      expect(gndNets, `${id}：DS1302 的 GND 应接到某个地符号`).toContain(net('RTC1', 'gnd'));
    }
  });

  it('可调钟的两颗按键：S19=P3.4、S20=P3.5，另一头接地', () => {
    const doc = byId('ds1302-clock-adjust').project.circuit;
    const net = netOf(doc);
    expect(net('S19', '3'), 'S19 一边接 P3.4').toBe(net('U1', 'P34'));
    expect(net('S20', '3'), 'S20 一边接 P3.5').toBe(net('U1', 'P35'));
    const nets = computeNets(doc);
    const gndNets = new Set(doc.parts.filter((p) => p.type === 'gnd').map((g) => nets.netOf.get(pinKey({ part: g.id, pin: 'gnd' }))));
    expect(gndNets.has(net('S19', '2')), 'S19 另一头接地').toBe(true);
    expect(gndNets.has(net('S20', '2')), 'S20 另一头接地').toBe(true);
  });
});

describe('Q43 DS1302 例程：走线体检', () => {
  for (const id of IDS) {
    test(`${id}：每根线点得到、不穿件、无异网重叠、元件点得中`, () => {
      const doc = byId(id).project.circuit;
      const r = analyzeCircuit(doc);
      const nameOf = (pid: string): string => {
        const p = doc.parts.find((x) => x.id === pid);
        return p ? p.label ?? p.type : pid;
      };
      const describeWire = (wid: string): string => {
        const w = doc.wires.find((x) => x.id === wid);
        return w ? `${wid} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : wid;
      };
      const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([wid, v]) => `${describeWire(wid)} 点中率 ${v.toFixed(2)}`);
      expect(low, `${id}：点中率不足 60% 的导线`).toEqual([]);
      expect(r.through, `${id}：穿过别的元件`).toEqual([]);
      expect(r.overlapDiff, `${id}：不同网络导线共线重叠`).toEqual([]);
      expect(r.unclickable, `${id}：点不中的元件`).toEqual([]);
    });
  }
});

// ───────────────────────── 真编译 + 真仿真（要本机有 SDCC） ─────────────────────────

type Run = Awaited<ReturnType<typeof runExample>>;
interface LcdView {
  lines?: string[];
}
const tOf = (f: Run['frames'][number]): number => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);
// LCD 的行是 16 个字符（没写到的格是空格），断言按去掉尾部空格算
const line1Of = (f: Run['frames'][number]): string => ((f.parts[fKey1]?.view as LcdView)?.lines?.[1] ?? '').trimEnd();
const line0Of = (f: Run['frames'][number]): string => ((f.parts[fKey1]?.view as LcdView)?.lines?.[0] ?? '').trimEnd();
let fKey1 = '';
const bindLcd = (r: Run): void => {
  fKey1 = r.partsByLabel.LCD1;
};
/** 整行拼写合法的帧（没落在整行重写的半截里） */
const CLEAN1 = /^(\d\d:\d\d:\d\d|  :\d\d:\d\d|\d\d:  :\d\d)$/;
const isClean1 = (s: string): boolean => CLEAN1.test(s);

describe.skipIf(!hasSdcc())('Q43 DS1302 例程：真编译 + 真仿真', () => {
  test('ds1302-clock-read：开机写 10:30:50，LCD 显示日期+时间且每秒走；走过一分钟分钟进到 31', async () => {
    const r = await runExample('ds1302-clock-read', { ms: 4000, sampleMs: 20 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops, '程序不该中途停').toEqual([]);
    bindLcd(r);

    // DS1302 芯片本身在走时（调试面板的运行态）
    const rtc = r.partsByLabel.RTC1;
    const rtcView = (f: Run['frames'][number]): { time?: string; halted?: boolean } => f.parts[rtc]?.view as never;
    expect(rtcView(r.frames[r.frames.length - 1])?.halted, 'CH=0 应该在走时').toBe(false);

    // 日期行开机写一次就不再动
    expect(line0Of(r.frames[r.frames.length - 1]), 'LCD 第一行（年-月-日 周）').toBe('24-12-18 W3');

    // 时间行：所有拼写完整的帧都该是 10:30/10:31 里走着的秒；
    // 和芯片时间对账：屏幕上的秒和芯片走时最多差一两拍（屏幕每个整秒才刷一次）
    const clean = r.frames.map((f) => ({ t: tOf(f), s: line1Of(f) })).filter((x) => isClean1(x.s));
    expect(clean.length, '拼写完整的时间帧要够多').toBeGreaterThan(120);
    const window = r.frames.filter((f) => tOf(f) > 1000 && tOf(f) < 4000);
    const dirty = window.filter((f) => !isClean1(line1Of(f))).length;
    expect(dirty / window.length, '落在整行重写半截里的帧占比应很小').toBeLessThan(0.1);
    let checked = 0;
    for (const { t, s } of clean) {
      if (t < 800) continue;
      const m = /^(\d\d):(\d\d):(\d\d)$/.exec(s);
      if (!m) continue;
      const shown = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      // 起始 10:30:50 在芯片里从 ~0.4s 开始走：屏幕时刻 t 的期望秒 = 50 + (t − 400)/1000
      const want = 10 * 3600 + 30 * 60 + 50 + Math.max(0, Math.round((t - 400) / 1000));
      expect(Math.abs(shown - want), `t=${t.toFixed(0)}ms 屏幕 ${s} 和芯片走时应差 ≤2s`).toBeLessThanOrEqual(2);
      checked++;
      if (checked > 60) break;
    }
    expect(checked, '对上账的帧要够多').toBeGreaterThan(30);

    // 走满一分钟：分钟位 30 → 31（长仿真，不限速跑）
    const long = await runExample('ds1302-clock-read', { ms: 63500 });
    expect(long.compile.ok).toBe(true);
    expect(long.stops).toEqual([]);
    bindLcd(long);
    const last1 = line1Of(long.frames[long.frames.length - 1]);
    expect(last1, `63 秒后应显示 10:31:5x（实测 ${last1}）`).toMatch(/^10:31:5\d$/);
    const late = long.frames.map((f) => line1Of(f)).filter((s) => /^10:31:/.test(s));
    expect(late.length, '屏幕要真的走到 10:31 这一分钟').toBeGreaterThan(0);
  }, 180000);

  test('ds1302-clock-adjust：S19 选位、S20 加一（时 10→11、分 30→32），选中的两位每秒闪', async () => {
    const r = await runExample('ds1302-clock-adjust', {
      ms: 6200,
      sampleMs: 20,
      steps: [
        { atMs: 300, partLabel: 'S19', control: 'press', value: true }, // 进调时
        { atMs: 430, partLabel: 'S19', control: 'press', value: false },
        { atMs: 700, partLabel: 'S20', control: 'press', value: true }, // 时 10 → 11
        { atMs: 830, partLabel: 'S20', control: 'press', value: false },
        { atMs: 2100, partLabel: 'S19', control: 'press', value: true }, // 换去调分
        { atMs: 2230, partLabel: 'S19', control: 'press', value: false },
        { atMs: 2500, partLabel: 'S20', control: 'press', value: true }, // 分 30 → 31
        { atMs: 2630, partLabel: 'S20', control: 'press', value: false },
        { atMs: 2900, partLabel: 'S20', control: 'press', value: true }, // 分 31 → 32
        { atMs: 3030, partLabel: 'S20', control: 'press', value: false },
      ],
    });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    bindLcd(r);

    const seq = r.frames.map((f) => ({ t: tOf(f), s: line1Of(f) }));
    const clean = seq.filter((x) => isClean1(x.s));
    expect(clean.length, '拼写完整的时间帧要够多').toBeGreaterThan(150);
    const show = (re: RegExp, from: number, to: number): boolean =>
      clean.some(({ t, s }) => t >= from && t <= to && re.test(s));
    // 写进芯片的时间：时 +1 → 11；分 +2 → 32（写分不会清秒，秒接着走）
    expect(show(/^11:30:\d\d$/, 900, 2600), '时加一后应显示 11:30').toBe(true);
    expect(show(/^11:31:\d\d$/, 2700, 3100), '分 +1 后应显示 11:31').toBe(true);
    expect(show(/^11:32:\d\d$/, 3100, 6200), '分再 +1 后应显示 11:32').toBe(true);
    // 调时被选中（300~2100ms）：小时的两位拿秒的奇偶闪——"11" 和 "  " 都该出现
    expect(show(/^11:30:\d\d$/, 900, 2000), '偶数秒小时显示出来').toBe(true);
    expect(show(/^  :30:\d\d$/, 1400, 2000), '奇数秒小时该变空格').toBe(true);
    // 调分被选中（2230ms 之后）：分钟的两位闪
    expect(show(/^11:  :\d\d$/, 2400, 6200), '奇数秒分钟该变空格').toBe(true);
    // 最后写回芯片的值：读例程里的芯片运行态对账
    const rtc = r.partsByLabel.RTC1;
    const v = r.frames[r.frames.length - 1].parts[rtc]?.view as { time?: string } | undefined;
    expect(v?.time, '芯片里的时间应是 11:32 起的').toMatch(/^11:32:/);
  }, 180000);
});
