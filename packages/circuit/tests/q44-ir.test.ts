/**
 * Q44：红外遥控器 + 红外接收头 HS0038（走元件插座 parts/extra/ir.ts）。
 * 期望值全部用脚本算好写死（work/Q/q44-ir/calc_timing.py → timing_table.txt），不心算：
 * 发射分段：9ms→8294、4.5ms→4148（引导码合计 12442，同课件 dl/89/timing_values.png）、
 * 560µs→516、逻辑 0 = 1032、逻辑 1 = 2074（同课件）、重复码周期 101376（110ms）。
 * 接收头照手册做严（TSOP1738：每段载波 ≥10 个载波周期才认）：每 263.2µs→243 周期一个门限，
 * OUT 的每个沿都晚 243 个周期——下降沿到下降沿的间隔不变（课程解码法量的就是它）。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc } from '../src/index';
import { CLK, part, wire, vOf, logicOf } from './helpers';
import { REMOTE_KEYS, HS0038_CENTER_HZ, HS0038_BAND_HZ } from '../src/parts/extra/ir';
import type { Hs0038View, RemoteView } from '../src/parts/extra/ir';

// ───────────────────────── 期望值（calc_timing.py 算的，写死当基准） ─────────────────────────

/** 接收头门限（10 个 38kHz 载波周期 ≈ 263.2µs）折成的机器周期 */
const GATE = 243;
/** 哪个周期按的键（工作台先空跑这么久，把上个用例留下的幽灵登记扫干净：扫地每 12ms 一轮，
 *  登记 20ms 没动就算幽灵——空跑 42ms 里扫了 3 轮多，够扫干净） */
const PRESS = 42000;

/** 键 CH−（键码 0x45、地址 0x00）按下后，OUT 每个沿后 10 周期的电平（带门限：沿都晚 243 周期） */
const OUT_SAMPLES: Array<[number, 0 | 1]> = [
  [253, 0], [8547, 1], [12695, 0], [13211, 1], [13727, 0], [14243, 1], [14759, 0], [15275, 1],
  [15791, 0], [16307, 1], [16823, 0], [17339, 1], [17855, 0], [18371, 1], [18887, 0], [19403, 1],
  [19919, 0], [20435, 1], [20951, 0], [21467, 1], [23025, 0], [23541, 1], [25099, 0], [25615, 1],
  [27173, 0], [27689, 1], [29247, 0], [29763, 1], [31321, 0], [31837, 1], [33395, 0], [33911, 1],
  [35469, 0], [35985, 1], [37543, 0], [38059, 1], [39617, 0], [40133, 1], [40649, 0], [41165, 1],
  [42723, 0], [43239, 1], [43755, 0], [44271, 1], [44787, 0], [45303, 1], [45819, 0], [46335, 1],
  [47893, 0], [48409, 1], [48925, 0], [49441, 1], [49957, 0], [50473, 1], [52031, 0], [52547, 1],
  [53063, 0], [53579, 1], [55137, 0], [55653, 1], [57211, 0], [57727, 1], [59285, 0], [59801, 1],
  [60317, 0], [60833, 1], [62391, 0], [62907, 1],
];

/** 载波段起点之间的间隔（下降沿-下降沿，接收头门限对它没影响）：引导码 12442，然后 32 位 */
const EDGE_GAPS = [
  12442,
  1032, 1032, 1032, 1032, 1032, 1032, 1032, 1032,
  2074, 2074, 2074, 2074, 2074, 2074, 2074, 2074,
  2074, 1032, 2074, 1032, 1032, 1032, 2074, 1032,
  1032, 2074, 1032, 2074, 2074, 2074, 1032, 2074,
];

/** 重复码里 OUT 的沿（相对帧头，带门限）：9ms 载波 + 2.25ms 空档 + 560µs 载波 */
const REPEAT = {
  FALL1: 101376 + GATE,
  RISE1: 101376 + 8294 + GATE,
  FALL2: 101376 + 10368 + GATE,
  RISE2: 101376 + 10884 + GATE,
};

// ───────────────────────── 测试台 ─────────────────────────

/**
 * 接收头 + 10kΩ 上拉 + 遥控器（遥控器不接线）。可关掉上拉/不接 VCC、可给遥控器带属性。
 * 建好先空跑 PRESS 个周期：上个用例丢下的幽灵登记（引擎没了、遥控器还挂在空气里）会被接收头扫地扫掉。
 */
function irBench(opts: { pullUp?: boolean; wireVcc?: boolean; remote?: Record<string, number> } = {}): CircuitSim {
  const { pullUp = true, wireVcc = true, remote = {} } = opts;
  const parts = [part('vcc', 'v1'), part('gnd', 'g1'), part('hs0038', 'hs1'), part('ir_remote', 'rc1', remote)];
  const wires = [wire('g1.gnd', 'hs1.gnd')];
  if (wireVcc) wires.push(wire('v1.vcc', 'hs1.vcc'));
  if (pullUp) {
    parts.push(part('resistor', 'r1', { resistance: 10000 }));
    wires.push(wire('v1.vcc', 'r1.a'), wire('r1.b', 'hs1.out'));
  }
  const sim = new CircuitSim();
  const doc: CircuitDoc = { version: 1, parts, wires };
  sim.load(doc);
  sim.start(CLK);
  sim.advance(PRESS);
  return sim;
}

function hsView(sim: CircuitSim): Hs0038View {
  return sim.getStates()['hs1']?.view as Hs0038View;
}

function rcView(sim: CircuitSim): RemoteView {
  return sim.getStates()['rc1']?.view as RemoteView;
}

/** 按住一个键（记下按下前的电平），按 2 周期一步走到 until，记下 OUT 的全部翻转时刻。
 *  基线要读在按下之前：首沿（按下那一刻的载波）也要算进去。 */
function pressAndWalk(sim: CircuitSim, key: string, until: number): Array<{ at: number; fell: boolean }> {
  const edges: Array<{ at: number; fell: boolean }> = [];
  let prev = logicOf(sim, 'hs1.out');
  sim.setControl('rc1', key, true);
  for (let t = PRESS + 2; t <= PRESS + until; t += 2) {
    sim.advance(t);
    const cur = logicOf(sim, 'hs1.out');
    if (cur !== prev) {
      edges.push({ at: t - PRESS, fell: prev === 1 && cur === 0 });
      prev = cur;
    }
  }
  return edges;
}

// ───────────────────────── 元件库 ─────────────────────────

describe('元件库里的红外遥控器 / HS0038（Q44，走插座）', () => {
  it('类型 id 是 hs0038 / ir_remote，都归在「传感·时钟·存储」', () => {
    const hs = PART_DEFS['hs0038'];
    const rc = PART_DEFS['ir_remote'];
    expect(hs, '元件库里没有红外接收头（插座还是空的？）').toBeDefined();
    expect(rc, '元件库里没有红外遥控器').toBeDefined();
    expect(hs.name).toBe('红外接收头 HS0038');
    expect(rc.name).toBe('红外遥控器');
    expect(hs.category).toBe('sense');
    expect(rc.category).toBe('sense');
    expect(listParts().map((d) => d.type)).toContain('hs0038');
    expect(listParts().map((d) => d.type)).toContain('ir_remote');
    // 接收头三脚和真件一致（脚序照真件：OUT/GND/VCC）；遥控器只有一个不接线的电池簧片落点
    expect(hs.pins.map((p) => p.name)).toEqual(['out', 'gnd', 'vcc']);
    expect(rc.pins.map((p) => p.name)).toEqual(['bat']);
    // 编号前缀全库独占
    expect(hs.refPrefix).toBe('HS');
    expect(rc.refPrefix).toBe('RC');
  });

  it('遥控器 21 键，键值表和课件演示帧对上（地址 00；CH+ = 0x47、CH = 0x46）', () => {
    expect(REMOTE_KEYS.length).toBe(21);
    const byId = (id: string): number => REMOTE_KEYS.find((k) => k.id === id)!.cmd;
    expect(byId('ch-up')).toBe(0x47); // 课件 P89 演示帧 k131：Command:47
    expect(byId('ch')).toBe(0x46); // k132：Command:46
    expect(byId('ch-down')).toBe(0x45);
    // 每个键都有按住热区，control 名 = key:<id>
    const rc = PART_DEFS['ir_remote'];
    const areas = rc.hitAreas!({ id: 't1', type: 'ir_remote', x: 0, y: 0, props: {} } as never, {});
    expect(areas.length).toBe(21);
    expect(areas.every((a) => a.action === 'press')).toBe(true);
    expect(areas.map((a) => a.control)).toContain('key:k5');
  });

  it('画法：接收头标着 HS0038，遥控器有按键；运行态叠层能画', () => {
    const hsSvg = PART_DEFS['hs0038'].svg({ id: 't1', type: 'hs0038', x: 0, y: 0, props: {} } as never);
    expect(hsSvg).toContain('HS0038');
    const rcSvg = PART_DEFS['ir_remote'].svg({ id: 't1', type: 'ir_remote', x: 0, y: 0, props: { address: 0, carrier: 38000 } } as never);
    expect(rcSvg).toContain('CH+');
    expect(rcSvg).toContain('电池');
    // 运行态叠层：接收头亮 OUT=0；遥控器画出 4 个字节
    const hsState = PART_DEFS['hs0038'].svgState!({ id: 't1', type: 'hs0038', x: 0, y: 0, props: {} } as never, { outLow: true, powered: true });
    expect(hsState).toContain('OUT=0');
    const rcState = PART_DEFS['ir_remote'].svgState!({ id: 't1', type: 'ir_remote', x: 0, y: 0, props: {} } as never, {
      lastKey: 'ch-down', lastLabel: 'CH−', bytes: [0, 255, 69, 186], holding: true, carrier: true,
    });
    expect(rcState).toContain('00 FF 45 BA');
  });

  it('常数：中心 38kHz、通带 ±4kHz（TSOP17 一档的半带宽）', () => {
    expect(HS0038_CENTER_HZ).toBe(38000);
    expect(HS0038_BAND_HZ).toBe(4000);
  });
});

// ───────────────────────── 波形：逐段对课件 ─────────────────────────

describe('HS0038 的 OUT 波形（按 CH−，键码 0x45，和手算逐段一致）', () => {
  it('每个边界的电平和脚本算的一致：9ms 低 → 4.5ms 高 → 32 位 → 停止码 → 回高（每个沿晚门限 243 周期）', () => {
    const sim = irBench();
    sim.setControl('rc1', 'key:ch-down', true);
    for (const [t, level] of OUT_SAMPLES) {
      sim.advance(PRESS + t);
      expect(logicOf(sim, 'hs1.out'), `t=按下+${t}`).toBe(level);
    }
    // 电平值也 sanity 一下：拉低 ≈ 0.025V（50Ω 对 10kΩ 上拉分压），放开 ≈ 5V
    const sim2 = irBench();
    sim2.setControl('rc1', 'key:ch-down', true);
    sim2.advance(PRESS + 253);
    expect(vOf(sim2, 'hs1.out')).toBeLessThan(0.3);
    sim2.advance(PRESS + 8547);
    expect(vOf(sim2, 'hs1.out')).toBeGreaterThan(4.9);
  });

  it('沿间隔和课件的计数量级一致：引导码 12442，逻辑 0 = 1032、逻辑 1 = 2074（±6 周期）', () => {
    const sim = irBench();
    const edges = pressAndWalk(sim, 'key:ch-down', 63000);
    const falls = edges.filter((e) => e.fell).map((e) => e.at);
    expect(falls.length).toBe(34); // 引导码 + 32 位 + 停止码，各自一个载波段起点
    const gaps = falls.slice(1).map((t, i) => t - falls[i]);
    expect(gaps.length).toBe(EDGE_GAPS.length);
    for (let i = 0; i < gaps.length; i++) {
      expect(Math.abs(gaps[i] - EDGE_GAPS[i]), `第 ${i} 个沿间隔：量到 ${gaps[i]}，期望 ${EDGE_GAPS[i]}`).toBeLessThanOrEqual(6);
    }
    // 接收头门限：每个沿整体晚 243 周期（首沿 = 按下 + 243）
    expect(Math.abs(edges[0].at - GATE)).toBeLessThanOrEqual(6);
  });

  it('按住不放：每 110ms 来一帧重复码（9ms + 2.25ms + 560µs），松开就停', () => {
    const sim = irBench();
    sim.setControl('rc1', 'key:ch-down', true);
    sim.advance(PRESS + 62917); // 第一帧发完（含门限）
    expect(logicOf(sim, 'hs1.out')).toBe(1);
    sim.advance(PRESS + REPEAT.FALL1 + 10); // 110ms：重复码头（9ms 载波）
    expect(logicOf(sim, 'hs1.out'), '重复码 9ms 载波应该拉低').toBe(0);
    sim.advance(PRESS + REPEAT.RISE1 + 10); // 9ms 过去，2.25ms 空档
    expect(logicOf(sim, 'hs1.out')).toBe(1);
    sim.advance(PRESS + REPEAT.FALL2 + 10); // 560µs 停止载波
    expect(logicOf(sim, 'hs1.out')).toBe(0);
    sim.advance(PRESS + REPEAT.RISE2 + 10);
    expect(logicOf(sim, 'hs1.out')).toBe(1);
    sim.advance(PRESS + 202752 + REPEAT.FALL1 - 101376 + 10); // 第二帧重复码
    expect(logicOf(sim, 'hs1.out')).toBe(0);
    // 松开：下一帧重复码不再来
    sim.setControl('rc1', 'key:ch-down', false);
    sim.advance(PRESS + 304128 + REPEAT.FALL1 - 101376 + 10);
    expect(logicOf(sim, 'hs1.out'), '松开以后不该再有载波').toBe(1);
  });

  it('遥控器的运行态：最后按键 + 发出的 4 个字节（地址、地址反码、键码、键码反码）', () => {
    const sim = irBench();
    sim.setControl('rc1', 'key:ch-down', true);
    sim.advance(PRESS + 10);
    const v = rcView(sim);
    expect(v.lastKey).toBe('ch-down');
    expect(v.lastLabel).toBe('CH−');
    expect(v.bytes).toEqual([0, 255, 0x45, 0xba]);
    expect(v.carrier).toBe(true);
    // 接收头要过了门限才亮（真件就是这么慢）
    expect(hsView(sim)).toEqual({ outLow: false, powered: true });
    sim.advance(PRESS + 253 + 10);
    expect(hsView(sim)).toEqual({ outLow: true, powered: true });
  });

  it('地址码不同：4 字节内容跟着变，且「地址反码」正确（0x1A → 反码 0xE5）', () => {
    const sim = irBench({ remote: { address: 0x1a } });
    sim.setControl('rc1', 'key:k5', true); // 5 键 = 0x1C
    sim.advance(PRESS + 10);
    expect(rcView(sim).bytes).toEqual([0x1a, 0xe5, 0x1c, 0xe3]);
    // 波形也变：地址字节 0x1A = 0001 1010 → LSB 先发，头两位是 0、1（0x00 的话头一位间隔一样，第二位不同）
    const sim2 = irBench({ remote: { address: 0x1a } });
    const edges = pressAndWalk(sim2, 'key:k5', 30000);
    const falls = edges.filter((e) => e.fell).map((e) => e.at);
    const gaps = falls.slice(1).map((t, i) => t - falls[i]);
    expect(Math.abs(gaps[0] - 12442)).toBeLessThanOrEqual(6);
    expect(Math.abs(gaps[1] - 1032)).toBeLessThanOrEqual(6); // 0x1A bit0 = 0
    expect(Math.abs(gaps[2] - 2074)).toBeLessThanOrEqual(6); // bit1 = 1（地址 0x00 这里是 1032）
  });
});

// ───────────────────────── 接不接得像真的 ─────────────────────────

describe('HS0038 的接法（贴着真件的行为）', () => {
  it('没有上拉电阻：OUT 平时悬空（读 Z、电压 NaN），载波段被自己拉到 0，空档和帧停了又悬空', () => {
    const sim = irBench({ pullUp: false });
    expect(logicOf(sim, 'hs1.out')).toBe('Z');
    expect(Number.isNaN(vOf(sim, 'hs1.out'))).toBe(true);
    sim.setControl('rc1', 'key:ch-down', true);
    sim.advance(PRESS + 253); // 引导码 9ms 载波里（过了门限）
    expect(logicOf(sim, 'hs1.out')).toBe(0);
    sim.advance(PRESS + 8547); // 4.5ms 空档里：接收头松手，没人上拉 → 悬空
    expect(logicOf(sim, 'hs1.out')).toBe('Z');
    sim.advance(PRESS + 62917); // 帧发完 → 悬空
    expect(logicOf(sim, 'hs1.out')).toBe('Z');
  });

  it('接收头没上电（VCC 没接）：不管遥控器怎么按，OUT 都不动', () => {
    const sim = irBench({ wireVcc: false }); // 只接了 GND 和上拉，VCC 悬空
    expect(hsView(sim).powered).toBe(false);
    sim.setControl('rc1', 'key:ch-down', true);
    sim.advance(PRESS + 253);
    expect(logicOf(sim, 'hs1.out'), '没上电的接收头不拉低').toBe(1);
    sim.advance(PRESS + 20000);
    expect(logicOf(sim, 'hs1.out')).toBe(1);
    expect(hsView(sim).outLow).toBe(false);
  });

  it('载波偏出通带（±4kHz）就不响应：44kHz 收不到，38.5kHz 收得到', () => {
    const far = irBench({ remote: { carrier: 44000 } });
    far.setControl('rc1', 'key:ch-down', true);
    far.advance(PRESS + 1000);
    expect(logicOf(far, 'hs1.out'), '44kHz 偏出 ±4kHz 通带，不该响应').toBe(1);
    far.advance(PRESS + 63000);
    expect(logicOf(far, 'hs1.out')).toBe(1);

    const near = irBench({ remote: { carrier: 38500 } });
    near.setControl('rc1', 'key:ch-down', true);
    near.advance(PRESS + 253 + 10);
    expect(logicOf(near, 'hs1.out'), '38.5kHz 在通带里，应该响应').toBe(0);
  });
});
