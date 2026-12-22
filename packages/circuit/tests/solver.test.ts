/**
 * 求解器测试：分压、串并联、电桥、随机电阻网络 KCL 对照、浮空检测、二极管迭代收敛。
 */
import { describe, expect, it } from 'vitest';
import { solveLinear, analyzeFloating, type GStamp, type IStamp } from '../src/internal/solver';
import { divider, part, simOf, vOf, wire, logicOf } from './helpers';

describe('MNA 线性求解器', () => {
  it('分压：10k/10k 中点 2.5V', () => {
    // 节点 1 = VCC 5V（用诺顿源建模），节点 2 = 中点
    const n = 3;
    const gs: GStamp[] = [
      { a: 1, b: 0, g: 10 }, // vcc 源内阻 0.1Ω
      { a: 1, b: 2, g: 1 / 10000 },
      { a: 2, b: 0, g: 1 / 10000 },
    ];
    const is: IStamp[] = [{ a: 0, b: 1, i: 50 }];
    const v = solveLinear(n, gs, is)!;
    // 容差按“0.1Ω 源内阻带 10k 负载压降 ≈ 25µV”放宽到 1e-3
    expect(v[1]).toBeCloseTo(5, 3);
    expect(v[2]).toBeCloseTo(2.5, 3);
  });

  it('串联分压 1k/3k：中点 3.75V', () => {
    const v = solveLinear(
      3,
      [
        { a: 1, b: 0, g: 10 },
        { a: 1, b: 2, g: 1 / 1000 },
        { a: 2, b: 0, g: 1 / 3000 },
      ],
      [{ a: 0, b: 1, i: 50 }],
    )!;
    expect(v[2]).toBeCloseTo(5 * (3000 / 4000), 3);
  });

  it('矩阵退化（全孤立）返回 null 或全 0，不抛异常', () => {
    const v = solveLinear(3, [], []);
    expect(v === null || (v[1] === 0 && v[2] === 0)).toBe(true);
  });
});

describe('引擎级电路', () => {
  it('分压：VCC→10k→10k→GND 中点 2.5V', () => {
    const sim = divider(10000, 10000);
    expect(vOf(sim, 'r1.b')).toBeCloseTo(2.5, 3);
    expect(vOf(sim, 'r1.a')).toBeCloseTo(5, 3);
  });

  it('串联等效：2.2k + 3.3k 分压', () => {
    const sim = divider(2200, 3300);
    expect(vOf(sim, 'r1.b')).toBeCloseTo(5 * (3300 / 5500), 3);
  });

  it('并联等效：两条支路的节点电流守恒', () => {
    // r1 = 1k（上），下端并联 r2 = 1k、r3 = 3.3k
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'r1', { resistance: 1000 }),
        part('resistor', 'r2', { resistance: 1000 }),
        part('resistor', 'r3', { resistance: 3300 }),
      ],
      [
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'r2.a'),
        wire('r1.b', 'r3.a'),
        wire('r2.b', 'g1.gnd'),
        wire('r3.b', 'g1.gnd'),
      ],
    );
    const mid = vOf(sim, 'r1.b');
    const rp = 1 / (1 / 1000 + 1 / 3300);
    expect(mid).toBeCloseTo((5 * rp) / (1000 + rp), 3);
    // 节点电流守恒：r1 的电流 = r2 + r3
    const i1 = (5 - mid) / 1000;
    const i2 = mid / 1000;
    const i3 = mid / 3300;
    expect(i1).toBeCloseTo(i2 + i3, 6);
  });

  it('电桥：平衡时中间等电位；失衡且接桥线时按戴维南等效给值', () => {
    // 经典惠斯通电桥：r1/r2 = r3/r4 时桥中点无电流
    const build = (r4: number, bridge: boolean) =>
      simOf(
        [
          part('vcc', 'v1'),
          part('gnd', 'g1'),
          part('resistor', 'r1', { resistance: 1000 }),
          part('resistor', 'r2', { resistance: 2000 }),
          part('resistor', 'r3', { resistance: 1000 }),
          part('resistor', 'r4', { resistance: r4 }),
        ],
        [
          wire('v1.vcc', 'r1.a'),
          wire('v1.vcc', 'r3.a'),
          wire('r1.b', 'r2.a'),
          wire('r3.b', 'r4.a'),
          ...(bridge ? [wire('r1.b', 'r3.b')] : []),
          wire('r2.b', 'g1.gnd'),
          wire('r4.b', 'g1.gnd'),
        ],
      );
    const balanced = build(2000, true);
    expect(vOf(balanced, 'r1.b')).toBeCloseTo(vOf(balanced, 'r3.b'), 6);
    // 失衡但不接桥线：两边各是独立分压
    const open = build(4000, false);
    expect(vOf(open, 'r1.b')).toBeCloseTo(5 * (2000 / 3000), 3);
    expect(vOf(open, 'r3.b')).toBeCloseTo(5 * (4000 / 5000), 3);
    // 失衡且接桥线：中点等电位，对照戴维南手工解
    const bridged = build(4000, true);
    const va = 5 * (2000 / 3000);
    const vb = 5 * (4000 / 5000);
    const rthL = 1 / (1 / 1000 + 1 / 2000);
    const rthR = 1 / (1 / 1000 + 1 / 4000);
    const vm = (va / rthL + vb / rthR) / (1 / rthL + 1 / rthR);
    expect(vOf(bridged, 'r1.b')).toBeCloseTo(vm, 3);
    expect(vOf(bridged, 'r3.b')).toBeCloseTo(vm, 3);
  });
});

describe('随机电阻网络：和“逐支路电流求和=0”的独立算法对照', () => {
  it('1~50 个节点的随机网络满足 KCL', () => {
    let seed = 20261216;
    const rnd = () => {
      // 线性同余，测试可复现
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let trial = 0; trial < 8; trial++) {
      const n = 1 + Math.floor(rnd() * 50); // 节点数（不含地）
      const total = n + 1;
      const gs: GStamp[] = [];
      // 保证连通：每个节点连到前面随机一个节点
      for (let i = 1; i < total; i++) {
        const j = Math.floor(rnd() * i);
        const r = 100 + rnd() * 100000;
        gs.push({ a: i, b: j, g: 1 / r });
      }
      // 再随机加一些支路
      const extra = Math.floor(rnd() * n);
      for (let k = 0; k < extra; k++) {
        const a = 1 + Math.floor(rnd() * n);
        const b = 1 + Math.floor(rnd() * n);
        if (a === b) continue;
        const r = 100 + rnd() * 100000;
        gs.push({ a, b, g: 1 / r });
      }
      // 一个 5V 源挂在随机节点上（0.1Ω 内阻）
      const srcNode = 1 + Math.floor(rnd() * n);
      gs.push({ a: srcNode, b: 0, g: 10 });
      const is: IStamp[] = [{ a: 0, b: srcNode, i: 50 }];

      const v = solveLinear(total, gs, is);
      expect(v, `trial ${trial} n=${n}`).not.toBeNull();
      const vv = v!;
      // 独立核对：每个节点的支路电流之和 = 外部注入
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
        // 数值误差按规模放宽
        expect(Math.abs(sum - inj), `node ${i} of trial ${trial}`).toBeLessThan(1e-6 * Math.max(1, inj));
      }
    }
  });
});

describe('浮空检测', () => {
  it('两个电阻悬空没接地：整岛浮空，电压 NaN、电平 Z', () => {
    const sim = simOf(
      [part('resistor', 'r1'), part('resistor', 'r2')],
      [wire('r1.b', 'r2.a')],
    );
    expect(Number.isNaN(vOf(sim, 'r1.a'))).toBe(true);
    expect(logicOf(sim, 'r2.b')).toBe('Z');
  });

  it('接地后就不是浮空', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('resistor', 'r1'), part('resistor', 'r2')],
      [wire('r1.b', 'r2.a'), wire('r2.b', 'g1.gnd')],
    );
    expect(vOf(sim, 'r1.a')).toBeCloseTo(0, 9);
    expect(logicOf(sim, 'r1.a')).toBe(0);
  });

  it('analyzeFloating：漏电支路（1e-9）不把岛连到地', () => {
    // 节点 1 只有一条 1e-9 S 的“漏电”到地 → 仍是浮空
    const floating = analyzeFloating(2, [{ a: 1, b: 0, g: 1e-9 }]);
    expect(floating[1]).toBe(true);
    // 换成 10k 上拉（1e-4 S）就连上了
    const grounded = analyzeFloating(2, [{ a: 1, b: 0, g: 1e-4 }]);
    expect(grounded[1]).toBe(false);
  });
});

describe('二极管迭代收敛', () => {
  it('LED + 470Ω + 5V：电流等于解析解，解两次结果一致', () => {
    const build = () =>
      simOf(
        [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part('led', 'd1')],
        [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'g1.gnd')],
      );
    const sim = build();
    const states1 = sim.getStates();
    const led1 = states1['d1'].view as { on: boolean; current: number };
    // 解析解：(5-2)/(470+8) ≈ 6.28mA
    expect(led1.current).toBeGreaterThan(5.5);
    expect(led1.current).toBeLessThan(7);
    expect(led1.on).toBe(true);
    // 再取一次（内部已收敛），结果稳定
    const led2 = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(led2.current).toBeCloseTo(led1.current, 6);
  });
});
