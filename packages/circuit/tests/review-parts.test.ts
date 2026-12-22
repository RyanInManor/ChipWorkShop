/**
 * C2 独立复核：矩阵键盘鬼键（真实物理）、setControl 边界、settle 签名去重的语义、
 * stateVersion 读口缓存版本号。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim } from '../src/index';
import { CLK, part, simOf, wire, writePort, vOf, msToCycles } from './helpers';

// ───────────────────────── 复核 7：矩阵键盘鬼键 ─────────────────────────

describe('复核：矩阵键盘鬼键（三键按下读出没按的键）', () => {
  /** 行 P2.0~3（扫描口），列 P1.0~3（读口，锁存 1 = 10k 上拉） */
  function build() {
    return simOf(
      [part('stc89c52rc', 'u1'), part('keypad4x4', 'kb1')],
      [
        wire('u1.P20', 'kb1.r1'),
        wire('u1.P21', 'kb1.r2'),
        wire('u1.P22', 'kb1.r3'),
        wire('u1.P23', 'kb1.r4'),
        wire('u1.P10', 'kb1.c1'),
        wire('u1.P11', 'kb1.c2'),
        wire('u1.P12', 'kb1.c3'),
        wire('u1.P13', 'kb1.c4'),
      ],
    );
  }
  /** 扫描一行：该行写 0，其余行写 1；返回各列是否读 0（c1~c4 = bit0~3） */
  function scanRow(sim: ReturnType<typeof build>, row: number, cycle: number): boolean[] {
    writePort(sim, 'u1', 2, ~(1 << row) & 0xff, cycle);
    const b = sim.readMcuPort('u1', 1, cycle) & 0x0f;
    return [0, 1, 2, 3].map((i) => (b & (1 << i)) === 0);
  }

  it('单键按 "5"（r2,c2）：只有扫 r2 时 c2 = 0，其余全 1', () => {
    const sim = build();
    sim.setControl('kb1', 'key:5', true);
    for (let row = 0; row < 4; row++) {
      const cols = scanRow(sim, row, 100 + row * 10);
      if (row === 1) expect(cols).toEqual([false, true, false, false]); // 只有 c2 = 0（低）
      else expect(cols).toEqual([false, false, false, false]); // 没键的行：所有列都是高
    }
  });

  it('三键同按 (r1,c1)(r2,c2)(r1,c2)：扫 r1 读出两个真键；扫 r2 时 c1 读出鬼键 0（真实矩阵键盘的物理）', () => {
    const sim = build();
    sim.setControl('kb1', 'key:1', true); // r1,c1
    sim.setControl('kb1', 'key:2', true); // r1,c2
    sim.setControl('kb1', 'key:5', true); // r2,c2
    // 扫 r1：c1 经 (r1,c1) 到低电平行、c2 经 (r1,c2) → 都 0 → 读出两个"真"键
    const row1 = scanRow(sim, 0, 100);
    expect(row1).toEqual([true, true, false, false]); // c1、c2 都 0
    // 扫 r2：c2 真 0；(r2,c1) 没按，但 c1 经 (r1,c1)→r1→(r1,c2)→c2→(r2,c2)→r2 的导电通路被拖低
    // → c1 也读 0 → 学生程序会认为 (r2,c1)="4" 被按下（鬼键，真实硬件同样如此，除非串二极管）
    const row2 = scanRow(sim, 1, 200);
    expect(row2[1]).toBe(true); // c2 = 0（真键）
    expect(row2[0]).toBe(true); // c1 = 0（鬼键！）
    // 扫没有键的行 r3：r1/r2 都写 1（10k 上拉），通路无源 → c1、c2 恢复 1
    const row3 = scanRow(sim, 2, 300);
    expect(row3).toEqual([false, false, false, false]); // 无键行：全高
  });
});

// ───────────────────────── 复核 8：setControl 边界 ─────────────────────────

describe('复核：setControl 边界', () => {
  it('电位器拖动：超范围夹到 0~1；非法值（含 null）忽略不崩', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('pot', 'p1')],
      [wire('v1.vcc', 'p1.a'), wire('p1.b', 'g1.gnd')],
    );
    const ratio = (): number => (sim.getStates()['p1'].view as { ratio: number }).ratio;
    sim.setControl('p1', 'drag', 5);
    expect(ratio()).toBe(1); // 夹上限
    sim.setControl('p1', 'drag', -3);
    expect(ratio()).toBe(0); // 夹下限
    sim.setControl('p1', 'drag', 0.5);
    expect(ratio()).toBe(0.5);
    sim.setControl('p1', 'drag', 'abc');
    expect(ratio()).toBe(0.5); // 非法字符串：NaN → 忽略
    sim.setControl('p1', 'drag', null);
    expect(ratio()).toBe(0.5); // null/undefined 明确忽略（Number(null) 是 0，不能当 0 用）
    // 未知元件 id：安静返回
    expect(() => sim.setControl('nonexistent', 'drag', 1)).not.toThrow();
  });

  it('其他元件的控制边界：非法键名/越界位/错误 control 名都被拒绝', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('keypad4x4', 'kb1'), part('dip4', 'sw1'), part('sw3', 'sw2'), part('hc595', 'u2')],
      [],
    );
    // 键盘：不存在的键名
    sim.setControl('kb1', 'key:Z', true);
    expect((sim.getStates()['kb1'].view as { pressed: string[] }).pressed).toEqual([]);
    // 拨码：越界位
    sim.setControl('sw1', 'bit:9', true);
    expect((sim.getStates()['sw1'].view as { positions: boolean[] }).positions).toEqual([false, false, false, false]);
    // 拨动开关：错误 control 名（它只认 toggle）
    sim.setControl('sw2', 'press', true);
    expect((sim.getStates()['sw2'].view as { pos: number }).pos).toBe(0);
    sim.setControl('sw2', 'toggle', undefined);
    expect((sim.getStates()['sw2'].view as { pos: number }).pos).toBe(1); // toggle 忽略值
    // 74HC595 没有可点区域：任何 control 都不动
    sim.setControl('u2', 'press', true);
    expect((sim.getStates()['u2'].view as { outputs: boolean[] }).outputs.every((x) => !x)).toBe(true);
  });

  it('按键 press：true/1 按下，其余值视为松开', () => {
    const sim = simOf([part('button', 'b1')], []);
    sim.setControl('b1', 'press', true);
    expect((sim.getStates()['b1'].view as { closed: boolean }).closed).toBe(true);
    sim.setControl('b1', 'press', 1);
    expect((sim.getStates()['b1'].view as { closed: boolean }).closed).toBe(true);
    sim.setControl('b1', 'press', 'yes'); // 字符串不是有效值 → 松开
    expect((sim.getStates()['b1'].view as { closed: boolean }).closed).toBe(false);
  });
});

// ───────────────────────── 签名去重语义 + stateVersion ─────────────────────────

describe('复核：settle 签名去重 + stateVersion', () => {
  /** seg4 一样的扫描电路（组合逻辑：数码管 + 电阻 + PNP），可以签名去重 */
  function seg4Sim() {
    // 和真实例程一致的接法：共阳 + S8550(PNP) 位选（公共端必须强驱动，
    // 直接用口线 10k 上拉只能给段 0.125mA，低于 0.2mA 点亮门限）
    const parts = [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('vcc', 'v1'), part('sevenseg4', 'ds1', { common: 'anode' })];
    const wires: ReturnType<typeof wire>[] = [];
    const SEGS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
    for (let i = 0; i < 8; i++) {
      parts.push(part('resistor', `r${i}`, { resistance: 470 }));
      wires.push(wire(`u1.P0${i}`, `r${i}.a`));
      wires.push(wire(`r${i}.b`, `ds1.${SEGS[i]}`));
    }
    for (let d = 1; d <= 4; d++) {
      parts.push(part('pnp', `q${d}`));
      parts.push(part('resistor', `rb${d}`, { resistance: 1000 }));
      wires.push(wire(`v1.vcc`, `q${d}.e`));
      wires.push(wire(`q${d}.c`, `ds1.d${d}`));
      wires.push(wire(`u1.P2${d - 1}`, `rb${d}.a`));
      wires.push(wire(`rb${d}.b`, `q${d}.b`));
    }
    return simOf(parts, wires);
  }

  it('签名去重：同样的写口序列重复出现时跳过求解，但引脚值和全量解一致', () => {
    const sim = seg4Sim();
    const write = (cycle: number): void => {
      writePort(sim, 'u1', 2, 0xff, cycle); // 消隐（位选全 1 = PNP 全断）
      writePort(sim, 'u1', 0, 0xc7, cycle + 1); // 段码（共阳：0 的位亮 → d/e/f）
      writePort(sim, 'u1', 2, 0xfe, cycle + 2); // 位 1（P2.0=0 → S8550 导通，该位接高）
    };
    write(100);
    sim.advance(100 + msToCycles(2));
    const skipsAfterRound1 = sim.stats.settleSkips;
    write(100 + msToCycles(2));
    sim.advance(100 + msToCycles(4));
    expect(sim.stats.settleSkips).toBeGreaterThan(skipsAfterRound1); // 第二圈重复 → 跳过
    // 引脚值和第一次完全一样（快照恢复）。注意 ds1:a 这一刻没点亮、整段浮空（NaN 是对的），
    // 断言用亮着的段（0xc7 = d、e、f 亮）
    const st = sim.probeAll();
    expect(st['ds1:e'].voltage).toBeGreaterThan(0.0001); // 亮段有电流
    const view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    expect(view.digitSegments[0].some(Boolean)).toBe(true);
  });

  it('时序逻辑电路（74HC595）不走签名去重：重复的移位脉冲每次都解', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'),
        wire('u2.mr', 'v1.vcc'),
      ],
    );
    const send1 = (cycle: number): number => {
      writePort(sim, 'u1', 1, 0x01, cycle);
      writePort(sim, 'u1', 1, 0x03, cycle + 10);
      writePort(sim, 'u1', 1, 0x01, cycle + 20);
      return cycle + 30;
    };
    let t = 100;
    for (let i = 0; i < 5; i++) t = send1(t); // 同样的脉冲重复 5 次
    expect(sim.stats.settleSkips).toBe(0); // 时序电路：每次都全量解
    const outs = (sim.getStates()['u2'].view as { outputs: boolean[] }).outputs;
    expect(outs.filter(Boolean).length).toBe(0); // 5 个 1 移入但没锁存 → 输出还是 0
    // 移满 8 位后 q7s 应为 1
    for (let i = 0; i < 3; i++) t = send1(t);
    expect(vOf(sim, 'u2.q7s')).toBeGreaterThan(4.5); // 8 个 1 移入 → q7s = 1
  });

  it('stateVersion：settle（改锁存器）和 advance（推时间）都让版本变；同值写口和原地读不变', () => {
    const sim = seg4Sim();
    writePort(sim, 'u1', 1, 0xff, 100);
    sim.advance(100);
    const v0 = sim.stateVersion;
    // 同值写且不推时间：不 settle → 版本不变
    writePort(sim, 'u1', 1, 0xff, 100);
    expect(sim.stateVersion).toBe(v0);
    writePort(sim, 'u1', 1, 0xfd, 200); // 改值 → settle
    expect(sim.stateVersion).toBeGreaterThan(v0);
    const v2 = sim.stateVersion;
    sim.advance(200 + 1000); // 推时间
    expect(sim.stateVersion).toBeGreaterThan(v2);
    const v3 = sim.stateVersion;
    // 原地读（cycle ≤ now）：不变
    sim.readMcuPort('u1', 1, 200 + 1000);
    expect(sim.stateVersion).toBe(v3);
  });

  it('stateVersion 与电平联动：按下按键（setControl）版本也变（按键/INT0 场景）', () => {
    const sim = simOf(
      [part('stc89c52rc', 'u1'), part('button', 'b1'), part('gnd', 'g1')],
      [wire('u1.P32', 'b1.1'), wire('b1.3', 'g1.gnd')], // 1-3 跨按压触点（1-2/3-4 内部直通）
    );
    sim.advance(1000);
    // 松开：P3.2 只有 10k 上拉 → 读 1
    expect(sim.readMcuPort('u1', 3, 1000) & 0x04).not.toBe(0);
    const v1 = sim.stateVersion;
    sim.setControl('b1', 'press', true);
    expect(sim.stateVersion).toBeGreaterThan(v1);
    // INT0（P3.2）读回 0（按键接地）
    expect(sim.readMcuPort('u1', 3, 1000) & 0x04).toBe(0);
  });
});
