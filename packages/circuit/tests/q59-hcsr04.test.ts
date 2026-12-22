/**
 * Q59：HC-SR04 超声波测距模块（走元件插座 parts/extra/hcsr04.ts）。
 *
 * 测法：电路引擎 + 一个「口线反弹的测距主机」——用引擎的 onMcuPortWrite 操作 P2.6 当 Trig，
 * P2.7 读 Echo（口线锁存器的 bit7 全程保持 1，不给回波脚加额外的下拉）。
 * 期望值先算好写死（work/Q/q59-hcsr04/calc.mjs：宽度取整到机器周期，1 周期 = 12/11059200 秒）。
 * 撤掉实现（HCSR04_PARTS 换回空数组）时本文件每个用例都会报——先写检查、后装实现（修 bug 三步）。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, type CircuitDoc } from '../src/index';
import { CLK, part, vOf, wire } from './helpers';
import { Hcsr04Device } from '../src/parts/extra/hcsr04';

// 期望值（calc.mjs 算的，写死在这里当基准）：Echo 宽度（机器周期）= round(距离×58µs × CLK/12e6)
const WIDTH_CYC: Record<number, number> = { 2: 107, 5: 267, 10: 535, 40: 2138, 50: 2673, 200: 10691, 450: 24054 };
/** Echo 拉高前的延迟：700µs = 645 个机器周期（0.4.5 派活单口径 0.5~0.8ms，取 700） */
const ECHO_DELAY_CYC = 645;
/** 测量间隔：60ms = 55296 个机器周期 */
const BLOCK_CYC = 55296;
/** 触发门限：≥10µs = ≥10 个机器周期（ceil(9.216)），9 周期 = 9.77µs 不算 */
const TRIG_MIN_CYC = 10;

/** 搭一个最小测距电路：P2.6 = Trig、P2.7 = Echo（SR04 的 vcc/gnd 都接好） */
function rigOf(distance: number, extra?: { parts: ReturnType<typeof part>[]; wires: ReturnType<typeof wire>[] }): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('stc89c52rc', 'u1'),
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('hcsr04', 'sr1', { distance }),
      ...(extra?.parts ?? []),
    ],
    wires: [
      wire('v1.vcc', 'sr1.vcc'),
      wire('g1.gnd', 'sr1.gnd'),
      wire('u1.P26', 'sr1.trig'),
      wire('sr1.echo', 'u1.P27'),
      ...(extra?.wires ?? []),
    ],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

/** 测距主机：P2.6 发触发脉冲（锁存器 bit7 保持 1），P2.7 读 Echo */
class Driver {
  private c = 200;
  constructor(private readonly sim: CircuitSim) {}
  /** 发一个 cycles 个机器周期宽的 Trig 高脉冲（时间轴推进到脉冲结束）。
   *  先把 P2.6 压到低：上电时口线锁存器是 0xFF，口线本来就高，直接写 1 不会有上升沿 */
  trig(cycles: number): void {
    this.sim.onMcuPortWrite('u1', 2, 0x80, this.c); // P2.6=0，P2.7 保持 1
    this.c += 2;
    this.sim.onMcuPortWrite('u1', 2, 0xc0, this.c); // P2.6=1：上升沿
    this.c += cycles;
    this.sim.onMcuPortWrite('u1', 2, 0x80, this.c); // P2.6=0：下降沿
  }
  /** 只把时间推进 n 个机器周期 */
  wait(cycles: number): void {
    this.c += cycles;
    this.sim.readMcuPort('u1', 2, this.c);
  }
  now(): number {
    return this.c;
  }
  echo(c: number = this.c): 0 | 1 {
    return ((this.sim.readMcuPort('u1', 2, c) >> 7) & 1) as 0 | 1;
  }
  /** 从 from 到 to 逐周期扫回波的上升沿（机器周期；没等到返回 null） */
  scanRise(from: number, to: number): number | null {
    for (let c = from; c <= to; c++) {
      if (this.echo(c) === 1) return c;
    }
    return null;
  }
  /** 从 from 到 to 逐周期扫回波：返回上升沿 / 下降沿的机器周期（没扫到返回 null） */
  scan(from: number, to: number): { rise: number; fall: number } | null {
    const rise = this.scanRise(from, to);
    if (rise === null) return null;
    for (let c = rise + 1; c <= to; c++) {
      if (this.echo(c) === 0) return { rise, fall: c };
    }
    return null;
  }
}

describe('HC-SR04 元件定义（Q59，元件插座）', () => {
  it('类型 id、中文名、分类、SR 前缀、4 脚顺序（VCC/Trig/Echo/GND）', () => {
    const def = PART_DEFS['hcsr04'];
    expect(def, '元件库里没有 HC-SR04（插座还是空的？）').toBeDefined();
    expect(def.name).toBe('HC-SR04 超声波测距');
    expect(def.category).toBe('sense');
    expect(def.refPrefix).toBe('SR');
    expect(def.pins.map((p) => p.name)).toEqual(['vcc', 'trig', 'echo', 'gnd']);
    expect(def.pins.map((p) => p.kind)).toEqual(['power', 'input', 'output', 'power']);
  });

  it('画法：模块上有 HC-SR04 字样、T/R 两只探头、当前距离和四个引脚名', () => {
    const def = PART_DEFS['hcsr04'];
    const svg = def.svg({ id: 'sr1', type: 'hcsr04', x: 0, y: 0, props: { distance: 10 } } as never);
    expect(svg).toContain('HC-SR04');
    expect(svg).toContain('10cm');
    expect(svg).toContain('T');
    expect(svg).toContain('R');
    for (const n of ['VCC', 'Trig', 'Echo', 'GND']) expect(svg).toContain(n);
    // 距离跟参数变
    const far = def.svg({ id: 'sr1', type: 'hcsr04', x: 0, y: 0, props: { distance: 200 } } as never);
    expect(far).toContain('200cm');
    // 超范围夹取（画法是纯函数，不信外面的值）
    const over = def.svg({ id: 'sr1', type: 'hcsr04', x: 0, y: 0, props: { distance: 9999 } } as never);
    expect(over).toContain('450cm');
  });

  it('参数：默认 10cm，范围 2~450，步进 1', () => {
    expect(PART_DEFS['hcsr04'].defaultProps).toMatchObject({ distance: 10 });
    expect(PART_DEFS['hcsr04'].propDefs[0]).toMatchObject({ key: 'distance', min: 2, max: 450, step: 1, unit: 'cm' });
  });

  it('运行模型能造出来（插座工厂）', () => {
    const dev = new Hcsr04Device({ id: 'sr1', type: 'hcsr04', x: 0, y: 0, props: {} });
    expect(typeof dev.stamp).toBe('function');
    expect(dev.isSequential).toBe(true); // 触发脉冲反复出现是新的测量，不走签名去重
  });
});

describe('HC-SR04 触发与回波（Q59）', () => {
  it('空闲时 Echo 是低（推挽拉到地，不是悬空）', () => {
    const sim = rigOf(10);
    const d = new Driver(sim);
    expect(d.echo(), '空闲：Echo = 0').toBe(0);
    const v = vOf(sim, 'sr1.echo');
    expect(v, `Echo 空闲电压 ${v.toFixed(3)}V（50Ω 对地，低于逻辑 0 的 0.8V）`).toBeLessThan(0.8);
  });

  it('Trig 太短不理：9 个机器周期（9.77µs）的高脉冲不启动测距', () => {
    const sim = rigOf(10);
    const d = new Driver(sim);
    d.trig(9); // 9.77µs < 10µs：不当回事
    d.wait(2000);
    expect(d.echo(), '短触发之后 Echo 还是低').toBe(0);
    const got = d.scanRise(d.now() - 2000, d.now());
    expect(got, '2ms 内没有回波').toBeNull();
  });

  it('≥10µs 启动：10 个机器周期（10.85µs）就算触发；Echo 在触发结束后 700µs（645 周期）拉高', () => {
    const sim = rigOf(10);
    const d = new Driver(sim);
    d.trig(TRIG_MIN_CYC); // 10.85µs：刚好够
    const tTrigEnd = d.now();
    const rise = d.scanRise(tTrigEnd, tTrigEnd + ECHO_DELAY_CYC + 50);
    expect(rise, '回波要来').not.toBeNull();
    const delay = rise! - tTrigEnd;
    const delayUs = (delay * 12e6) / CLK;
    expect(delay, `Echo 延迟 ${delay} 周期 = ${delayUs.toFixed(1)}µs（700µs ± 1 周期）`).toBeGreaterThanOrEqual(ECHO_DELAY_CYC - 1);
    expect(delay).toBeLessThanOrEqual(ECHO_DELAY_CYC + 1);
    // 高电平期间的电压：推挽输出顶着 MCU 口线的弱上拉，应该贴着 5V
    const vHigh = vOf(sim, 'sr1.echo');
    expect(vHigh, `Echo 高电平电压 ${vHigh.toFixed(3)}V`).toBeGreaterThan(4.8);
  });

  it('Echo 宽度 = 距离 × 58µs：2/5/50/200/450 厘米逐个量，和取整到机器周期的理论值一分不差', () => {
    for (const [distStr, want] of Object.entries(WIDTH_CYC)) {
      const dist = Number(distStr);
      const sim = rigOf(dist);
      const d = new Driver(sim);
      d.trig(20);
      const tTrigEnd = d.now();
      const got = d.scan(tTrigEnd, tTrigEnd + ECHO_DELAY_CYC + want + 200);
      expect(got, `${dist}cm 的回波`).not.toBeNull();
      const w = got!.fall - got!.rise;
      expect(w, `${dist}cm：Echo 宽度 ${w} 周期，理论 ${want}（= ${dist}×58µs 取整）`).toBe(want);
      // 宽度折回距离（1 周期 = 12/CLK µs）：误差必须远小于 1cm
      const cm = (w * 12e6) / CLK / 58;
      expect(Math.abs(cm - dist), `${dist}cm 折回 ${cm.toFixed(4)}cm，误差 ${Math.abs(cm - dist).toFixed(4)}cm`).toBeLessThan(0.02);
    }
  });

  it('改属性宽度跟着变：10cm = 535 周期，40cm = 2138 周期（同一份代码、不同参数）', () => {
    const simA = rigOf(10);
    const a = new Driver(simA);
    a.trig(20);
    let got = a.scan(a.now(), a.now() + ECHO_DELAY_CYC + WIDTH_CYC[10] + 100);
    expect(got!.fall - got!.rise).toBe(WIDTH_CYC[10]);
    const simB = rigOf(40);
    const b = new Driver(simB);
    b.trig(20);
    got = b.scan(b.now(), b.now() + ECHO_DELAY_CYC + WIDTH_CYC[40] + 100);
    expect(got!.fall - got!.rise).toBe(WIDTH_CYC[40]);
  });

  it('属性超范围夹取：1000cm 按 450cm 回波、0.5cm 按 2cm 回波', () => {
    const simOver = rigOf(1000);
    const over = new Driver(simOver);
    over.trig(20);
    let got = over.scan(over.now(), over.now() + ECHO_DELAY_CYC + WIDTH_CYC[450] + 200);
    expect(got!.fall - got!.rise, '1000cm 夹到 450').toBe(WIDTH_CYC[450]);
    const simUnder = rigOf(0.5);
    const under = new Driver(simUnder);
    under.trig(20);
    got = under.scan(under.now(), under.now() + ECHO_DELAY_CYC + WIDTH_CYC[2] + 200);
    expect(got!.fall - got!.rise, '0.5cm 夹到 2').toBe(WIDTH_CYC[2]);
  });

  it('Echo 没低时再触发被忽略；回波落下后马上再触发也照常测（真件测完就能再测），只是诊断里提醒隔得太近；隔够 60ms 提醒消失', () => {
    // 2026-12-21 主会话改：原来 60ms 内的触发一律不理、还不吭声——学生最普通的写法（测完立刻再触发、
    // 中间不延时）在真板子上好用，到这儿却卡在「等 Echo」上不知道为什么。
    const sim = rigOf(10);
    const d = new Driver(sim);
    d.trig(20); // 第 1 次：接受
    const tTrigEnd = d.now();
    const rise = d.scanRise(tTrigEnd, tTrigEnd + ECHO_DELAY_CYC + 50);
    expect(rise, '回波要来').not.toBeNull();
    expect(rise! - tTrigEnd, '延迟 645 周期').toBe(ECHO_DELAY_CYC);
    // Echo 还高着的时候再来一次：忽略，第一次的回波按原时刻落（宽度不被拉长）
    d.trig(20);
    expect(d.echo(), '此刻回波还是高（第一次的没走完）').toBe(1);
    d.wait(rise! + WIDTH_CYC[10] + 50 - d.now());
    expect(d.echo(), '第一次的回波按原时刻落（rise + 535）').toBe(0);
    expect(sim.getIssues().map((i) => i.message).join('；'), 'Echo 高着时被忽略的那次不算「隔得太近」').not.toContain('隔得不够');
    // 回波落下后马上（60ms 间隔没到）再触发：照常回波，不停它
    d.trig(20);
    const tTrigEnd2 = d.now();
    const second = d.scan(tTrigEnd2, tTrigEnd2 + ECHO_DELAY_CYC + WIDTH_CYC[10] + 100);
    expect(second, '回波落下后马上再触发：第二次测距照常（不卡在等 Echo）').not.toBeNull();
    expect(second!.fall - second!.rise, '宽度还是 10cm 的 535 周期').toBe(WIDTH_CYC[10]);
    // 隔得不够 60 毫秒：诊断里提醒一句（手册建议 60ms 以上，真件隔太近读数会不稳），是 warning 不是 error
    const near = sim.getIssues().filter((i) => i.message.includes('隔得不够'));
    expect(near.length, '隔不到 60ms 的提醒').toBe(1);
    expect(near[0].severity).toBe('warning');
    // 隔够 60ms 再测：提醒消失
    d.wait(tTrigEnd2 + BLOCK_CYC + 10 - d.now());
    d.trig(20);
    const tTrigEnd3 = d.now();
    const third = d.scan(tTrigEnd3, tTrigEnd3 + ECHO_DELAY_CYC + WIDTH_CYC[10] + 100);
    expect(third, '隔够 60ms：第三次测距正常').not.toBeNull();
    expect(sim.getIssues().map((i) => i.message).join('；'), '隔够 60ms 以后提醒消失').not.toContain('隔得不够');
  });

  it('Echo 是推挽：高电平时外接 470Ω 下垂负载也撑得住（约 4.5V，逻辑 1）', () => {
    // 推挽 50Ω 对 VCC，负载 470Ω 对地：V = 5 × 470/(470+50) ≈ 4.52V。
    // 开漏 + 上拉的输出撑不住这个——这是「能拉高也能拉低」的证据。
    const sim = rigOf(10, {
      parts: [part('resistor', 'rl', { resistance: 470 }), part('gnd', 'g2')],
      wires: [wire('sr1.echo', 'rl.a'), wire('rl.b', 'g2.gnd')],
    });
    const d = new Driver(sim);
    expect(vOf(sim, 'sr1.echo'), '空闲（低）电压低于 0.8V').toBeLessThan(0.8);
    d.trig(20);
    d.wait(ECHO_DELAY_CYC);
    const v = vOf(sim, 'sr1.echo');
    expect(v, `470Ω 负载下的高电平 ${v.toFixed(3)}V（理论 4.52V）`).toBeGreaterThan(4);
    expect(d.echo(), '470Ω 负载下逻辑还是 1').toBe(1);
    d.wait(WIDTH_CYC[10] + 100);
    expect(vOf(sim, 'sr1.echo'), '回波结束回到低').toBeLessThan(0.8);
  });

  it('没接电源：报错误诊断', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('stc89c52rc', 'u1'), part('hcsr04', 'sr1', { distance: 10 })],
      wires: [wire('u1.P26', 'sr1.trig'), wire('sr1.echo', 'u1.P27')], // VCC/GND 都没接
    };
    sim.load(doc);
    sim.start(CLK);
    const errs = sim.getIssues().filter((i) => i.severity === 'error');
    expect(errs.length, '报「没接电源」').toBeGreaterThan(0);
    expect(errs.map((i) => i.message).join('；')).toContain('VCC');
  });

  it('没接电源：Echo 高阻（不驱动总线），触发也不理', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('stc89c52rc', 'u1'), part('hcsr04', 'sr1', { distance: 10 })],
      wires: [wire('u1.P26', 'sr1.trig'), wire('sr1.echo', 'u1.P27')],
    };
    sim.load(doc);
    sim.start(CLK);
    const d = new Driver(sim);
    d.trig(20);
    d.wait(ECHO_DELAY_CYC + 200);
    // 高阻 + P2.7 弱上拉 → 读回 1，但那不是模块在驱动；关键是后面没有回波脉冲的形状
    expect(d.echo()).toBe(1);
    d.wait(WIDTH_CYC[10] + 500);
    expect(d.echo(), '没有回波脉冲形状（一直是高）').toBe(1);
  });

  it('Trig 没接线：不触发，诊断提醒接线', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('stc89c52rc', 'u1'), part('vcc', 'v1'), part('gnd', 'g1'), part('hcsr04', 'sr1', { distance: 10 })],
      wires: [wire('v1.vcc', 'sr1.vcc'), wire('g1.gnd', 'sr1.gnd'), wire('sr1.echo', 'u1.P27')], // 只有 Trig 没接
    };
    sim.load(doc);
    sim.start(CLK);
    const d = new Driver(sim);
    d.wait(2000);
    expect(d.echo(), '没触发：Echo 保持低').toBe(0);
    const msgs = sim.getIssues().map((i) => i.message).join('；');
    expect(msgs, '诊断提醒 Trig 没接线').toContain('Trig');
  });
});
