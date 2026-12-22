/**
 * Q22「贴近现实」开关的单元测试（2026-12-18）。
 *
 * 四项开关各有「关 = 老行为 / 开 = 贴近真板」两面的测试；另有一节是直流电机
 * 惯性模型改成真实时间常数后的平稳性测试（主会话 12-18 加的任务，不受开关控制）。
 * 开关撤掉（实现被拿掉）时，所有「开」一面的测试都会报错——那次运行的输出在
 * work/Q/q22-realism/summary.md 里留档。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setRealism } from '../src/index';
import { simOf, part, wire, writePort, msToCycles } from './helpers';

/** 读单片机口（顺便把到点的定时事件推掉） */
function readPort(sim: ReturnType<typeof simOf>, mcuId: string, port: number, cycle: number): number {
  return sim.readMcuPort(mcuId, port, cycle);
}

afterEach(() => {
  // 每条测试后回到默认（= 2026-12-18 以前的理想行为），免得串到别的测试
  setRealism({ keyBounce: false, latchHoldMs: 120, motorLoad: false, lcdPowerUpWait: false });
});

// ───────────────────────── 按键抖动 ─────────────────────────

/** 按键测试台：SW1 的 3 脚接 P3.2、2 脚接地（和教学板同款接法） */
function buttonBed() {
  return simOf([part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('button', 'sw1')], [
    wire('sw1.3', 'u1.P32'),
    wire('sw1.2', 'g1.gnd'),
  ]);
}

describe('Q22 按键触点抖动（realism.keyBounce）', () => {
  it('关（默认）：按下立刻导通、松开立刻断开，一次到位（老行为）', () => {
    const sim = buttonBed();
    const t0 = msToCycles(10);
    sim.setControl('sw1', 'press', true);
    expect(readPort(sim, 'u1', 3, t0 + 5)).toBe(0xfb); // P3.2 立刻被拉低
    const v1 = sim.getStates()['sw1'].view as { closed: boolean; contact: boolean; bouncing: boolean };
    expect(v1.closed).toBe(true);
    expect(v1.contact).toBe(true);
    expect(v1.bouncing).toBe(false);
    sim.setControl('sw1', 'press', false);
    expect(readPort(sim, 'u1', 3, t0 + msToCycles(5))).toBe(0xff); // 松开立刻断开
  });

  it('开：按下第一下立刻导通，之后触点在 1~10ms 内来回通断 2~4 次，最后稳定导通', () => {
    setRealism({ keyBounce: true });
    const sim = buttonBed();
    const t0 = msToCycles(10);
    sim.advance(t0); // 先把时间推到按下时刻：抖动窗是相对按下那一下的 1~10ms
    sim.setControl('sw1', 'press', true);
    // 按 0.1ms 一站采样触点和引脚电平，共 15ms
    const contacts: boolean[] = [];
    const levels: (0 | 1 | 'Z')[] = [];
    for (let i = 1; i <= 150; i++) {
      sim.advance(t0 + msToCycles(i * 0.1));
      const v = sim.getStates()['sw1'].view as { closed: boolean; contact: boolean; bouncing: boolean };
      contacts.push(v.contact);
      levels.push(sim.probeAll()['u1:P32'].logic);
    }
    // 抖动期间逻辑状态稳定：界面看到的「按下」一直是按下
    for (let i = 0; i < 150; i++) {
      const v = sim.getStates()['sw1'].view as { closed: boolean };
      expect(v.closed, `采样 ${i}：抖动期间 closed 应保持 true`).toBe(true);
    }
    // 触点来回通断：翻转次数 2~5（2~4 次抖动 + 奇数次时的收尾）
    let flips = 0;
    for (let i = 1; i < contacts.length; i++) if (contacts[i] !== contacts[i - 1]) flips++;
    expect(flips, `触点翻转次数（实测 ${flips}）`).toBeGreaterThanOrEqual(2);
    expect(flips).toBeLessThanOrEqual(6);
    // 引脚电平真跟着抖：出现过「1」（触点断开、上拉拉高），最后稳定回「0」
    expect(levels.some((l) => l === 1)).toBe(true);
    expect(levels[levels.length - 1]).toBe(0);
    // 抖动结束：bouncing = false
    const vend = sim.getStates()['sw1'].view as { bouncing: boolean };
    expect(vend.bouncing).toBe(false);
  });

  it('开：松开也抖——先断开，期间短暂再通，最后稳定断开', () => {
    setRealism({ keyBounce: true });
    const sim = buttonBed();
    const t0 = msToCycles(10);
    sim.setControl('sw1', 'press', true);
    sim.advance(t0 + msToCycles(30)); // 抖动早过了，稳定导通
    sim.setControl('sw1', 'press', false); // 松开：第一下立刻断开
    const contacts: boolean[] = [];
    for (let i = 1; i <= 150; i++) {
      sim.advance(t0 + msToCycles(30) + msToCycles(i * 0.1));
      contacts.push((sim.getStates()['sw1'].view as { contact: boolean }).contact);
    }
    // 第一站就是断开
    expect(contacts[0]).toBe(false);
    // 期间短暂再通（真松手时触点会弹回去几下）
    expect(contacts.some((c) => c === true), '松开抖动期间应出现过短暂导通').toBe(true);
    // 最后稳定断开
    expect(contacts[contacts.length - 1]).toBe(false);
  });

  it('可复现：同一个电路同样的操作，两次运行的触点时间线逐字节一样', () => {
    setRealism({ keyBounce: true });
    const trace = (): number[] => {
      const sim = buttonBed();
      const t0 = msToCycles(10);
      sim.setControl('sw1', 'press', true);
      const out: number[] = [];
      for (let i = 1; i <= 60; i++) {
        out.push(readPort(sim, 'u1', 3, t0 + msToCycles(i * 0.25)));
      }
      sim.setControl('sw1', 'press', false);
      for (let i = 1; i <= 60; i++) {
        out.push(readPort(sim, 'u1', 3, t0 + msToCycles(30) + msToCycles(i * 0.25)));
      }
      return out;
    };
    const a = trace();
    const b = trace();
    expect(a).toEqual(b);
    // 而且这条时间线里真的有抖动（不是全 0 或全 1）
    expect(new Set(a).size).toBeGreaterThan(1);
  });
});

// ───────────────────────── 数码管余辉 + 亮度 ─────────────────────────

/** 四位数码管测试台：位选 P3.0~3、段线经 2kΩ 接 P1.0~7（共阴） */
function seg4Bed() {
  const parts = [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('sevenseg4', 'ds1')];
  const wires = [
    wire('ds1.d1', 'u1.P30'),
    wire('ds1.d2', 'u1.P31'),
    wire('ds1.d3', 'u1.P32'),
    wire('ds1.d4', 'u1.P33'),
  ];
  const segPins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
  segPins.forEach((seg, i) => {
    parts.push(part('resistor', `r${seg}`, { resistance: 2000 }));
    wires.push(wire(`ds1.${seg}`, `r${seg}.a`), wire(`r${seg}.b`, `u1.P1${i}`));
  });
  return simOf(parts, wires);
}

type SegView = { digitSegments?: boolean[][]; segments: boolean[]; brightness?: number[] };

describe('Q22 数码管余辉（realism.latchHoldMs）与亮度', () => {
  it('关（默认 120ms）：切走后 110ms 还亮着，130ms 后熄灭（老行为）', () => {
    const sim = seg4Bed();
    writePort(sim, 'u1', 3, 0xfe, 100); // 选 d1
    writePort(sim, 'u1', 1, 0xff, 110); // 全段亮
    writePort(sim, 'u1', 3, 0xfd, 200); // 切到 d2
    sim.advance(200 + msToCycles(110));
    let v = sim.getStates()['ds1'].view as SegView;
    expect(v.digitSegments![0].some(Boolean)).toBe(true); // 110ms < 120ms：还亮
    sim.advance(200 + msToCycles(130));
    v = sim.getStates()['ds1'].view as SegView;
    expect(v.digitSegments![0].some(Boolean)).toBe(false); // 130ms > 120ms：熄了
  });

  it('开（50ms）：40ms 还亮着，60ms 就熄了——扫描慢的电路在仿真里也看得见闪', () => {
    setRealism({ latchHoldMs: 50 });
    const sim = seg4Bed();
    writePort(sim, 'u1', 3, 0xfe, 100);
    writePort(sim, 'u1', 1, 0xff, 110);
    writePort(sim, 'u1', 3, 0xfd, 200);
    sim.advance(200 + msToCycles(40));
    let v = sim.getStates()['ds1'].view as SegView;
    expect(v.digitSegments![0].some(Boolean)).toBe(true); // 40ms < 50ms：还亮
    sim.advance(200 + msToCycles(60));
    v = sim.getStates()['ds1'].view as SegView;
    expect(v.digitSegments![0].some(Boolean)).toBe(false); // 60ms > 50ms：熄了
  });

  it('亮度字段：一轮 4608 周期里 d1 亮 2304、d2/d3 各亮 768（d4 不亮），亮度 ≈0.50 / 0.17 / 0.17 / 0（新字段，0~1）', () => {
    const sim = seg4Bed();
    // 扫描一轮 = 4608 机器周期 = 恰好 5ms，20ms 统计窗正好装 4 整轮：
    // d1 亮 2304 周期（2.5ms）→ 亮度 0.5；d2、d3 各亮 768（0.833ms）→ 1/6；
    // d4 整段段线全灭 → 0。跑 16 轮（80ms）把窗口填满。
    const PHASE = [2304, 768, 768, 768];
    const SELECT = [0xfe, 0xfd, 0xfb, 0xf7];
    let t = 100;
    for (let round = 0; round < 16; round++) {
      for (let d = 0; d < 4; d++) {
        writePort(sim, 'u1', 3, SELECT[d], t);
        writePort(sim, 'u1', 1, d < 3 ? 0xff : 0x00, t + 5); // d4 不给段电流
        t += PHASE[d];
      }
    }
    const v = sim.getStates()['ds1'].view as SegView;
    expect(v.brightness, 'view 里应新增 brightness 字段（4 位各一个 0~1）').toHaveLength(4);
    expect(v.brightness![0]).toBeGreaterThan(0.45);
    expect(v.brightness![0]).toBeLessThan(0.55);
    expect(v.brightness![1]).toBeGreaterThan(0.13);
    expect(v.brightness![1]).toBeLessThan(0.2);
    expect(v.brightness![2]).toBeGreaterThan(0.13);
    expect(v.brightness![2]).toBeLessThan(0.2);
    expect(v.brightness![3]).toBeLessThan(0.05);
    // 原有字段含义不变：d1 的余辉段码还在
    expect(v.digitSegments![0].every(Boolean)).toBe(true);
  });
});

// ───────────────────────── 直流电机负载 ─────────────────────────

/** 电机直连测试台：+ 接 P1.0、− 接 P2.0（口线直接驱动——真板带不动的接法） */
function motorDirectBed() {
  return simOf(
    [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('dcmotor', 'm1', { ratedVoltage: 5 })],
    [wire('m1.+', 'u1.P10'), wire('m1.-', 'u1.P20')],
  );
}

/** 经三极管的正常接法：VCC → 电机 → NPN 集电极，发射极接地，P1.0 经 1kΩ 接基极 */
function motorTransistorBed() {
  return simOf(
    [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('stc89c52rc', 'u1'),
      part('dcmotor', 'm1', { ratedVoltage: 5 }),
      part('npn', 'q1'),
      part('resistor', 'rb', { resistance: 1000 }),
    ],
    [wire('m1.+', 'v1.vcc'), wire('m1.-', 'q1.c'), wire('q1.e', 'g1.gnd'), wire('u1.P10', 'rb.a'), wire('rb.b', 'q1.b')],
  );
}

describe('Q22 直流电机真实负载（realism.motorLoad）', () => {
  it('关（默认）：直接接口线上也照转（老的高阻行为）', () => {
    const sim = motorDirectBed();
    writePort(sim, 'u1', 1, 0xff, 100);
    writePort(sim, 'u1', 2, 0xfe, 110);
    sim.advance(msToCycles(200));
    const v = sim.getStates()['m1'].view as { speed: number };
    expect(v.speed).toBeGreaterThan(0.85);
    expect(sim.getIssues().some((i) => i.message.includes('带不动'))).toBe(false);
  });

  it('开：直接接口线推不动——口线只剩几毫伏，转速近 0，并报「带不动」诊断', () => {
    setRealism({ motorLoad: true });
    const sim = motorDirectBed();
    writePort(sim, 'u1', 1, 0xff, 100);
    writePort(sim, 'u1', 2, 0xfe, 110);
    sim.advance(msToCycles(200));
    const v = sim.getStates()['m1'].view as { speed: number };
    expect(v.speed, '口线推不动，转速应近 0').toBeLessThan(0.02);
    const msgs = sim.getIssues().map((i) => i.message);
    expect(msgs.some((m) => m.includes('带不动') && m.includes('三极管')), '应报「口线带不动电机」的警告').toBe(true);
  });

  it('开：电机接 VCC、口线拉低——口线过流（>±30mA）诊断要报出来', () => {
    setRealism({ motorLoad: true });
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('dcmotor', 'm1', { ratedVoltage: 5 })],
      [wire('m1.+', 'v1.vcc'), wire('m1.-', 'u1.P10')],
    );
    writePort(sim, 'u1', 1, 0xfe, 100); // P1.0 锁存 0：30Ω 下拉，电机 10Ω 直接灌电流
    sim.advance(msToCycles(50));
    const msgs = sim.getIssues().map((i) => i.message);
    expect(msgs.some((m) => m.includes('P10') && m.includes('30mA')), '应报 P10 口线过流').toBe(true);
    // 电机两端 1.25V、电流 125mA：不是「带不动」那一族，不报带不动
    expect(msgs.some((m) => m.includes('带不动'))).toBe(false);
  });

  it('开：经三极管驱动的正常接法不受「带不动」诊断影响（电流是真的，但那不是口线出的）', () => {
    setRealism({ motorLoad: true });
    const sim = motorTransistorBed();
    writePort(sim, 'u1', 1, 0xff, 100);
    sim.advance(msToCycles(200));
    const msgs = sim.getIssues().map((i) => i.message);
    expect(msgs.some((m) => m.includes('带不动'))).toBe(false);
    expect(msgs.some((m) => m.includes('30mA'))).toBe(false);
    // 基极只有零点几 mA、β 有限：电机拿不到额定电流，转不快——这正是真板的现象
    const v = sim.getStates()['m1'].view as { speed: number };
    expect(v.speed).toBeGreaterThan(0.01);
    expect(v.speed).toBeLessThan(0.3);
  });
});

// ───────────────────────── LCD1602 上电等待 ─────────────────────────

/** LCD 测试台：数据线接 P2.0~7、RS/RW/E 接 P1.0/1/2，VDD/VSS 接好，V0 悬空 */
function lcdBed() {
  const parts = [part('gnd', 'g1'), part('vcc', 'v1'), part('stc89c52rc', 'u1'), part('lcd1602', 'lcd1')];
  const wires = [wire('lcd1.vdd', 'v1.vcc'), wire('lcd1.vss', 'g1.gnd')];
  for (let i = 0; i < 8; i++) wires.push(wire(`lcd1.d${i}`, `u1.P2${i}`));
  wires.push(wire('lcd1.rs', 'u1.P10'), wire('lcd1.rw', 'u1.P11'), wire('lcd1.e', 'u1.P12'));
  return simOf(parts, wires);
}

/** 一次 E 脉冲写（E 下降沿锁存），返回结束时的周期 */
function pulseWrite(sim: ReturnType<typeof lcdBed>, rs: 0 | 1, byte: number, cycle: number): number {
  writePort(sim, 'u1', 2, byte, cycle);
  writePort(sim, 'u1', 1, (rs ? 0x01 : 0) | 0x04, cycle + 10); // E=1
  writePort(sim, 'u1', 1, rs ? 0x01 : 0x00, cycle + 20); // E=0 锁存
  return cycle + 30;
}

describe('Q22 LCD1602 上电等待（realism.lcdPowerUpWait）', () => {
  it('关（默认）：上电立刻就能收命令（老行为）', () => {
    const sim = lcdBed();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t); // 功能设置（第一次 E 低只「武装」，这条本来就不执行）
    t = pulseWrite(sim, 0, 0x0c, t + msToCycles(2)); // 开显示
    t = pulseWrite(sim, 1, 0x48, t + msToCycles(2)); // 'H'
    const v = sim.getStates()['lcd1'].view as { lines: string[]; blank: boolean };
    expect(v.lines[0][0]).toBe('H');
    expect(v.blank).toBe(false);
  });

  it('开：15ms 等待窗内的写入被忽略（屏幕不亮）、忙标志读 1；等过窗再写就有效', () => {
    setRealism({ lcdPowerUpWait: true });
    const sim = lcdBed();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t); // 第一次 E 低：武装（任何模式下都不执行）
    t = pulseWrite(sim, 0, 0x0c, t); // 开显示——在 15ms 窗内，真芯片不理它
    let v = sim.getStates()['lcd1'].view as { lines: string[]; blank: boolean };
    expect(v.blank, '开显示命令被上电等待吞掉：屏幕还该是空的').toBe(true);
    // 等待窗里忙标志读 1（真芯片内部复位期间就报忙）
    writePort(sim, 'u1', 2, 0xff, t + 1);
    writePort(sim, 'u1', 1, 0x06, t + 2); // RW=1, E=1
    const byte = sim.readMcuPort('u1', 2, t + 3);
    expect(byte & 0x80, '上电等待窗里 BF 应读 1').not.toBe(0);
    writePort(sim, 'u1', 1, 0x02, t + 4); // E 拉低收尾
    // 诊断：吞过写入要报出来
    expect(sim.getIssues().map((i) => i.message).some((m) => m.includes('15ms')), '应报「上电 15ms 内的写入被忽略」').toBe(true);
    // 等过窗再初始化 → 有效
    t = msToCycles(20);
    t = pulseWrite(sim, 0, 0x38, t);
    t = pulseWrite(sim, 0, 0x0c, t + msToCycles(2));
    t = pulseWrite(sim, 1, 0x48, t + msToCycles(2));
    v = sim.getStates()['lcd1'].view as { lines: string[]; blank: boolean };
    expect(v.lines[0][0]).toBe('H');
    expect(v.blank).toBe(false);
  });

  it('开：等满 15ms 后第一次写入就有效（不用再等第二回）', () => {
    setRealism({ lcdPowerUpWait: true });
    const sim = lcdBed();
    let t = msToCycles(16); // 直接等过窗再动手
    t = pulseWrite(sim, 0, 0x38, t); // 武装
    t = pulseWrite(sim, 0, 0x0c, t);
    const v = sim.getStates()['lcd1'].view as { blank: boolean };
    expect(v.blank).toBe(false);
  });
});

// ───────────────────────── 直流电机惯性（主会话加的任务，不受开关控制） ─────────────────────────

/**
 * PWM 转速台：P1.0 锁存 1/0 交替（1 = 上拉 ≈4.55V → 目标转速 0.909；0 = 停），
 * 周期 1010 机器周期（≈1.095ms，和 dcmotor 例程的节拍同款），高电平占 duty。
 */
function pwmRun(duty: number, ms: number): number[] {
  const sim = motorDirectBed();
  const period = 1010;
  const on = Math.round(period * duty);
  writePort(sim, 'u1', 2, 0xfe, 100); // P2.0 拉低（电机 − 侧接地）
  let t = 200;
  const end = msToCycles(ms);
  while (t < end) {
    writePort(sim, 'u1', 1, 0xff, t);
    writePort(sim, 'u1', 1, 0xfe, t + on);
    t += period;
  }
  // 稳态采样：最后 200ms 里每 10ms 看一次转速读数
  const samples: number[] = [];
  const sampleStart = end - msToCycles(200);
  for (let s = sampleStart; s <= end; s += msToCycles(10)) {
    sim.advance(s);
    samples.push((sim.getStates()['m1'].view as { speed: number }).speed);
  }
  return samples;
}

describe('Q22 直流电机惯性（真实时间常数，一阶）', () => {
  it('稳态读数平稳：占空比 10% / 50% / 90% 各档，最后 200ms 里读数波动 ≤ ±2 个百分点', () => {
    for (const duty of [0.1, 0.5, 0.9]) {
      const samples = pwmRun(duty, 600);
      const min = Math.min(...samples);
      const max = Math.max(...samples);
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      expect(max - min, `占空比 ${duty * 100}%：读数波动（实测 ${(min * 100).toFixed(1)}~${(max * 100).toFixed(1)}%，均值 ${mean.toFixed(3)}）`).toBeLessThanOrEqual(0.02);
      // 稳态均值 = 占空比 × 0.909（口线上拉只有 4.55V）；积分器要准到 ±1 个百分点
      expect(mean, `占空比 ${duty * 100}%：稳态均值`).toBeGreaterThan(duty * 0.909 - 0.01);
      expect(mean).toBeLessThan(duty * 0.909 + 0.01);
    }
  });

  it('加、减速平滑：从停到全速（或反过来）的读数一路单调变化，不乱跳', () => {
    const sim = motorDirectBed();
    writePort(sim, 'u1', 2, 0xfe, 100);
    writePort(sim, 'u1', 1, 0xff, 200); // 全速
    const up: number[] = [];
    for (let i = 1; i <= 12; i++) {
      sim.advance(200 + msToCycles(i * 5));
      up.push((sim.getStates()['m1'].view as { speed: number }).speed);
    }
    for (let i = 1; i < up.length; i++) {
      expect(up[i], `加速第 ${i} 站应比上一站快（${up[i - 1].toFixed(3)} → ${up[i].toFixed(3)}）`).toBeGreaterThan(up[i - 1]);
    }
    writePort(sim, 'u1', 1, 0xfe, 200 + msToCycles(60)); // 停
    const down: number[] = [];
    for (let i = 1; i <= 12; i++) {
      sim.advance(200 + msToCycles(60) + msToCycles(i * 5));
      down.push((sim.getStates()['m1'].view as { speed: number }).speed);
    }
    for (let i = 1; i < down.length; i++) {
      expect(down[i], `减速第 ${i} 站应比上一站慢`).toBeLessThan(down[i - 1]);
    }
    expect(down[down.length - 1]).toBeLessThan(0.02);
  });

  it('30ms 就要接近全速（τ=12ms 的取舍：既有测试「转 30ms 速度 > 0.8」要照常过）', () => {
    const sim = motorDirectBed();
    writePort(sim, 'u1', 1, 0xff, 100);
    writePort(sim, 'u1', 2, 0xfe, 110);
    sim.advance(msToCycles(30));
    const v = sim.getStates()['m1'].view as { speed: number; angle: number };
    expect(v.speed).toBeGreaterThan(0.8);
    expect(v.angle).toBeGreaterThan(100);
  });
});
