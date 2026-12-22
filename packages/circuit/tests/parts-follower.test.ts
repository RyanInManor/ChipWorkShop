/**
 * 射极跟随器（基极直挂单片机弱上拉，不加基极电阻）的收敛与精度。
 *
 * 真实教学板的接法：NPN 集电极接 VCC，发射极 → 10kΩ → LED（或数码管段）正极，
 * 基极经 10kΩ 上拉到 VCC（口线给 1 时的弱上拉等效）。基极电流只有几微安，
 * 靠 beta 放大带动 10kΩ + LED 的 ~0.23mA 负载。
 *
 * 改进：放大态的集电极电流改成压控电流源（ic = gm·(vbe) - gm·0.7，gm = beta/25），
 * 发射极的负反馈在一次线性解里就收住；配套 solver 支持受控源票（非对称高斯消去）。
 */
import { describe, expect, it } from 'vitest';
import { solveLinear, type GStamp, type IStamp, type CStamp } from '../src/internal/solver';
import { simOf, part, wire, vOf } from './helpers';
import { CircuitSim } from '../src/index';
import type { CircuitDoc, PartInst, Wire } from '../src/index';

/** 一路射极跟随器：基极经 rbHigh 接 hi（'v1.vcc' 或 'g1.gnd'），发射极带 reLoad + 负载 */
function followerParts(idx: number, hi: string): { parts: PartInst[]; wires: Wire[] } {
  const parts: PartInst[] = [
    part('resistor', `rb${idx}`, { resistance: 10000 }),
    part('npn', `q${idx}`, { beta: 100 }),
    part('resistor', `re${idx}`, { resistance: 10000 }),
    part('led', `d${idx}`, { color: 'red' }),
  ];
  const wires: Wire[] = [
    wire(hi, `rb${idx}.a`),
    wire(`rb${idx}.b`, `q${idx}.b`),
    wire('v1.vcc', `q${idx}.c`),
    wire(`q${idx}.e`, `re${idx}.a`),
    wire(`re${idx}.b`, `d${idx}.a`),
    wire(`d${idx}.k`, 'g1.gnd'),
  ];
  return { parts, wires };
}

interface LedView {
  on: boolean;
  current: number;
  burnt: boolean;
}
interface QView {
  mode: string;
  beta: number;
  baseMa: number;
}

function ledOf(sim: CircuitSim, idx: number): LedView {
  return sim.getStates()[`d${idx}`].view as LedView;
}
function qOf(sim: CircuitSim, idx: number): QView {
  return sim.getStates()[`q${idx}`].view as QView;
}
/** 基极引脚电流的绝对值（mA） */
function baseMaOf(sim: CircuitSim, idx: number): number {
  return Math.abs(sim.probeAll()[`q${idx}:b`].current);
}

describe('solver：受控源票（VCCS）', () => {
  it('5V 节点压控抽流：i = gm·v1，10kΩ 下拉节点解出 -50V', () => {
    // 节点 1 = 5V（诺顿源）；节点 2 经 10kΩ 到地；VCCS 从 2 抽 gm·(v1-0) 注入地，gm=1mS
    const gs: GStamp[] = [
      { a: 1, b: 0, g: 10 },
      { a: 2, b: 0, g: 1 / 10000 },
    ];
    const is: IStamp[] = [{ a: 0, b: 1, i: 50 }];
    const cs: CStamp[] = [{ out: 2, inn: 0, cp: 1, cm: 0, gm: 1e-3 }];
    const v = solveLinear(3, gs, is, cs)!;
    expect(v[1]).toBeCloseTo(5, 6);
    expect(v[2]).toBeCloseTo(-50, 6); // -5mA × 10kΩ
  });

  it('双向控制：VCCS 往节点注入、从受控节点抽流，KCL 逐点核对', () => {
    // 节点 1: 5V 源；节点 2 经 2kΩ 到地，另有一只 VCCS 从 2 抽、往 3 注（控制取 v1-v2）
    // 节点 3 经 4kΩ 到地。手工解：
    //   i(gm=2mS) = 2m·(5 - v2)；节点2: (5-v2)/10k?…直接联立核对 KCL
    const gs: GStamp[] = [
      { a: 1, b: 0, g: 10 },
      { a: 2, b: 0, g: 1 / 2000 },
      { a: 3, b: 0, g: 1 / 4000 },
    ];
    const is: IStamp[] = [{ a: 0, b: 1, i: 50 }];
    const cs: CStamp[] = [{ out: 2, inn: 3, cp: 1, cm: 2, gm: 2e-3 }];
    const v = solveLinear(4, gs, is, cs)!;
    expect(v[1]).toBeCloseTo(5, 6);
    // KCL 核对节点 2：流出电流 = 电导支路 + 受控源抽出
    const i2 = v[2] / 2000 + 2e-3 * (v[1] - v[2]);
    expect(i2).toBeCloseTo(0, 9);
    // KCL 核对节点 3：电导支路流出 = 受控源注入
    const i3 = v[3] / 4000 - 2e-3 * (v[1] - v[2]);
    expect(i3).toBeCloseTo(0, 9);
  });

  it('随机网络（含受控源）逐节点 KCL 对照', () => {
    let seed = 20261217;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let trial = 0; trial < 5; trial++) {
      const n = 4 + Math.floor(rnd() * 20);
      const total = n + 1;
      const gs: GStamp[] = [];
      for (let i = 1; i < total; i++) {
        const j = Math.floor(rnd() * i);
        const r = 100 + rnd() * 100000;
        gs.push({ a: i, b: j, g: 1 / r });
      }
      const srcNode = 1 + Math.floor(rnd() * n);
      gs.push({ a: srcNode, b: 0, g: 10 });
      const is: IStamp[] = [{ a: 0, b: srcNode, i: 50 }];
      // 3 只随机受控源：out/inn/cp/cm 全随机（相等时由求解器忽略）
      const cs: CStamp[] = [];
      for (let k = 0; k < 3; k++) {
        const nd = (): number => Math.floor(rnd() * (n + 1)); // 0 = 地也参与
        cs.push({ out: nd(), inn: nd(), cp: nd(), cm: nd(), gm: 0.1 + rnd() * 2 });
      }
      const v = solveLinear(total, gs, is, cs);
      expect(v, `trial ${trial} n=${n}`).not.toBeNull();
      const vv = v!;
      for (let i = 1; i < total; i++) {
        let sum = 0;
        for (const s of gs) {
          if (s.a === i) sum += (vv[i] - vv[s.b]) * s.g;
          if (s.b === i) sum += (vv[i] - vv[s.a]) * s.g;
        }
        let inj = 0;
        for (const s of is) {
          if (s.b === i) inj += s.i;
          if (s.a === i) inj -= s.i;
        }
        for (const s of cs) {
          const cur = s.gm * (vv[s.cp] - vv[s.cm]);
          if (s.out === i) inj -= cur;
          if (s.inn === i) inj += cur;
        }
        expect(Math.abs(sum - inj), `node ${i} of trial ${trial}`).toBeLessThan(1e-6 * Math.max(1, Math.abs(inj), 10));
      }
    }
  });
});

describe('射极跟随器带 LED（教学板 8 路驱动的一路）', () => {
  function build(baseHi: boolean): CircuitSim {
    const { parts, wires } = followerParts(1, baseHi ? 'v1.vcc' : 'g1.gnd');
    return simOf([part('vcc', 'v1'), part('gnd', 'g1'), ...parts], wires);
  }

  it('基极经 10kΩ 接 5V：active，发射极 ≈4.3V，LED ~0.23mA 亮，基极电流 µA 级', () => {
    const sim = build(true);
    expect(qOf(sim, 1).mode, '三极管工作模式').toBe('active');
    const ve = vOf(sim, 'q1.e');
    expect(ve, `发射极电压 ${ve}`).toBeGreaterThan(4.0);
    expect(ve, `发射极电压 ${ve}`).toBeLessThan(4.4);
    const led = ledOf(sim, 1);
    expect(led.on, `LED on（电流 ${led.current}mA）`).toBe(true);
    expect(led.current, `LED 电流 ${led.current}mA`).toBeGreaterThanOrEqual(0.2);
    expect(led.current, `LED 电流 ${led.current}mA`).toBeLessThanOrEqual(0.26);
    const ibMa = baseMaOf(sim, 1);
    expect(ibMa, `基极电流 ${ibMa}mA`).toBeLessThanOrEqual(0.005); // ≤5µA
    expect(sim.getIssues().some((i) => i.message.includes('来回跳')), '不应报振荡').toBe(false);
  });

  it('基极经 10kΩ 接 0V：off，LED 灭', () => {
    const sim = build(false);
    expect(qOf(sim, 1).mode).toBe('off');
    expect(ledOf(sim, 1).on).toBe(false);
  });
});

describe('射极跟随器驱动共阴数码管一段', () => {
  it('发射极 → 10kΩ → 段 a（com 接地）：只有 a 段亮', () => {
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'rb1', { resistance: 10000 }),
        part('npn', 'q1', { beta: 100 }),
        part('resistor', 're1', { resistance: 10000 }),
        part('sevenseg1', 'ds1'),
      ],
      [
        wire('v1.vcc', 'rb1.a'),
        wire('rb1.b', 'q1.b'),
        wire('v1.vcc', 'q1.c'),
        wire('q1.e', 're1.a'),
        wire('re1.b', 'ds1.a'),
        wire('ds1.com', 'g1.gnd'),
      ],
    );
    expect(qOf(sim, 1).mode, '三极管工作模式').toBe('active');
    const view = sim.getStates()['ds1'].view as { segments: boolean[] };
    expect(view.segments[0], '段 a 应亮').toBe(true);
    expect(view.segments.slice(1).some(Boolean), '其余段不应亮').toBe(false);
    const ma = Math.abs(sim.probeAll()['ds1:a'].current);
    expect(ma, `段电流 ${ma}mA`).toBeGreaterThanOrEqual(0.1);
  });
});

describe('8 路跟随器同时工作', () => {
  it('8 个 LED 全亮、8 只三极管全 active，一次 settle 规模/耗时记录', () => {
    let parts: PartInst[] = [part('vcc', 'v1'), part('gnd', 'g1')];
    let wires: Wire[] = [];
    for (let i = 1; i <= 8; i++) {
      const f = followerParts(i, 'v1.vcc');
      parts = parts.concat(f.parts);
      wires = wires.concat(f.wires);
    }
    const sim = new CircuitSim();
    const doc: CircuitDoc = { version: 1, parts, wires };
    const t0 = performance.now();
    sim.load(doc); // 含建网表 + 一次完整 settle
    const ms = performance.now() - t0;
    for (let i = 1; i <= 8; i++) {
      expect(ledOf(sim, i).on, `d${i} 应亮`).toBe(true);
      expect(qOf(sim, i).mode, `q${i} 应 active`).toBe('active');
    }
    console.log(
      `[follower] 8 路：一次 load（1 次 settle）${ms.toFixed(2)}ms，矩阵规模 n=${sim.stats.matrixN}，非线性迭代 ${sim.stats.iters} 次，settle=${sim.stats.settles}`,
    );
  });
});
