/**
 * 输入/声动/逻辑/通信元件：矩阵键盘、两种蜂鸣器、直流电机、舵机、步进电机、74HC595、串口。
 */
import { describe, expect, it } from 'vitest';
import { simOf, part, wire, writePort, msToCycles, usToCycles, CLK } from './helpers';

describe('4×4 矩阵键盘', () => {
  function build() {
    const parts = [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('keypad4x4', 'kb1')];
    const wires: ReturnType<typeof wire>[] = [];
    for (let i = 0; i < 4; i++) {
      wires.push(wire(`kb1.r${i + 1}`, `u1.P1${i}`)); // 行线：逐行扫低
      wires.push(wire(`kb1.c${i + 1}`, `u1.P2${i}`)); // 列线：上拉读入
    }
    return simOf(parts, wires);
  }

  it('没按键：行扫哪列都是 1', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xfe, 100); // r1 低
    expect(sim.readMcuPort('u1', 2, 110)).toBe(0xff);
  });

  it('按 "5"（r2,c2）：扫 r2 时 c2 读到 0 → 键值 5', () => {
    const sim = build();
    sim.setControl('kb1', 'key:5', true);
    // 扫 r1：没有键
    writePort(sim, 'u1', 1, 0xfe, 100);
    expect(sim.readMcuPort('u1', 2, 110)).toBe(0xff);
    // 扫 r2（P1.1 低）：c2 = P2.1 被拉低 → 字节 0xFD
    writePort(sim, 'u1', 1, 0xfd, 200);
    expect(sim.readMcuPort('u1', 2, 210)).toBe(0xfd);
    // 松开
    sim.setControl('kb1', 'key:5', false);
    writePort(sim, 'u1', 1, 0xfd, 300);
    expect(sim.readMcuPort('u1', 2, 310)).toBe(0xff);
    const view = sim.getStates()['kb1'].view as { pressed: string[] };
    expect(view.pressed).toEqual([]);
  });
});

describe('有源蜂鸣器', () => {
  it('P1.0 上拉到 5V 时响（≥3V），写 0 停', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('buzzer_active', 'bz1', { frequency: 2700, minVoltage: 3 })],
      [wire('bz1.+', 'u1.P10'), wire('bz1.-', 'g1.gnd')],
    );
    // 复位默认 P1 全 1：上拉 5V（100k 负载分压后 ≈4.55V）≥ 3V → 响
    let view = sim.getStates()['bz1'].view as { on: boolean; frequency: number };
    expect(view.on).toBe(true);
    expect(view.frequency).toBe(2700);
    writePort(sim, 'u1', 1, 0xfe, 100);
    view = sim.getStates()['bz1'].view as { on: boolean; frequency: number };
    expect(view.on).toBe(false);
    expect(view.frequency).toBe(0);
  });
});

describe('无源蜂鸣器', () => {
  it('P1.0 输出方波 → 按方波频率响；停了就不响', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('buzzer_passive', 'bz1')],
      [wire('bz1.+', 'u1.P10'), wire('bz1.-', 'g1.gnd')],
    );
    // 方波：每 100 个机器周期翻转一次 → 周期 200 周期 ≈ 216µs ≈ 4.6kHz
    let t = 100;
    let level = 0xfe;
    for (let i = 0; i < 30; i++) {
      writePort(sim, 'u1', 1, level, t);
      level = level === 0xfe ? 0xff : 0xfe;
      t += 100;
    }
    let view = sim.getStates()['bz1'].view as { on: boolean; frequency: number };
    expect(view.on).toBe(true);
    const expectFreq = 1 / ((200 * 12) / CLK);
    expect(view.frequency).toBeGreaterThan(expectFreq * 0.9);
    expect(view.frequency).toBeLessThan(expectFreq * 1.1);
    // 停止翻转 50ms 后判定不响
    writePort(sim, 'u1', 1, level, t + msToCycles(60));
    view = sim.getStates()['bz1'].view as { on: boolean; frequency: number };
    expect(view.on).toBe(false);
  });
});

describe('直流电机', () => {
  function build() {
    return simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('dcmotor', 'm1', { ratedVoltage: 5 })],
      [wire('m1.+', 'u1.P10'), wire('m1.-', 'u1.P20')],
    );
  }

  it('正转：速度趋近 1，角度累加；反接 → 反转', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xff, 100); // P1.0 = 1（5V）
    writePort(sim, 'u1', 2, 0xfe, 110); // P2.0 = 0
    sim.advance(msToCycles(30)); // 转 30ms
    let view = sim.getStates()['m1'].view as { speed: number; angle: number };
    expect(view.speed).toBeGreaterThan(0.8);
    expect(view.angle).toBeGreaterThan(100);

    // 反接：P1.0 = 0，P2.0 = 1
    writePort(sim, 'u1', 1, 0xfe, msToCycles(40));
    writePort(sim, 'u1', 2, 0xff, msToCycles(40) + 10);
    sim.advance(msToCycles(40) + msToCycles(30));
    view = sim.getStates()['m1'].view as { speed: number; angle: number };
    expect(view.speed).toBeLessThan(-0.5);
  });

  it('两端同电平 → 停', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xff, 100);
    writePort(sim, 'u1', 2, 0xff, 110);
    sim.advance(msToCycles(30));
    const view = sim.getStates()['m1'].view as { speed: number };
    expect(Math.abs(view.speed)).toBeLessThan(0.05);
  });
});

describe('舵机 SG90', () => {
  function build() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('servo', 'sg1')],
      [wire('sg1.signal', 'u1.P10'), wire('sg1.vcc', 'v1.vcc'), wire('sg1.gnd', 'g1.gnd')],
    );
  }

  /** 发一个 50Hz 周期：先拉高 us 微秒，再拉低补满 20ms，返回结束时的周期 */
  function pulse(sim: ReturnType<typeof build>, us: number, t: number): number {
    const high = usToCycles(us);
    const low = msToCycles(20) - high;
    writePort(sim, 'u1', 1, 0xff, t); // P1.0 高
    writePort(sim, 'u1', 1, 0xfe, t + high); // 拉低，高电平持续了 us
    return t + high + low;
  }

  it('1.5ms 脉宽 → 目标 90°，到位过程平滑', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xfe, 100); // 先到低电平，第一个上升沿才有起点
    let t = 110;
    for (let i = 0; i < 10; i++) t = pulse(sim, 1500, t); // 连续 10 个周期（200ms）
    const view = sim.getStates()['sg1'].view as { angle: number; targetAngle: number };
    expect(view.targetAngle).toBe(90);
    expect(view.angle).toBeGreaterThan(85); // 600°/s，200ms 足够到位
    // 再等 300ms → 稳定在 90
    sim.advance(t + msToCycles(300));
    expect((sim.getStates()['sg1'].view as { angle: number }).angle).toBeCloseTo(90, 0);
  });

  it('0.5ms → 0°，2.5ms → 180°', () => {
    const sim = build();
    writePort(sim, 'u1', 1, 0xfe, 100);
    let t = 110;
    for (let i = 0; i < 5; i++) t = pulse(sim, 500, t);
    expect((sim.getStates()['sg1'].view as { targetAngle: number }).targetAngle).toBe(0);
    for (let i = 0; i < 5; i++) t = pulse(sim, 2500, t);
    expect((sim.getStates()['sg1'].view as { targetAngle: number }).targetAngle).toBe(180);
  });
});

describe('步进电机 28BYJ-48', () => {
  function build() {
    return simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('stepper28byj48', 'st1')],
      [
        wire('st1.in1', 'u1.P10'),
        wire('st1.in2', 'u1.P11'),
        wire('st1.in3', 'u1.P12'),
        wire('st1.in4', 'u1.P13'),
      ],
    );
  }

  /** 八拍时序对应的 P1 低四位字节 */
  const SEQ = [0xf1, 0xf3, 0xf2, 0xf6, 0xf4, 0xfc, 0xf8, 0xf9];

  it('正走 8 拍 → 半步角 8×360/4096；反走回去 → 角度回 0', () => {
    const sim = build();
    let t = 100;
    writePort(sim, 'u1', 1, SEQ[0], t); // 第一拍：对齐（不算步）
    t += 50;
    for (let i = 1; i < SEQ.length; i++) {
      writePort(sim, 'u1', 1, SEQ[i], t);
      t += 50;
    }
    writePort(sim, 'u1', 1, SEQ[0], t); // 绕回起点 = 第 8 步
    t += 50;
    let view = sim.getStates()['st1'].view as { angle: number };
    const step = 360 / 4096;
    expect(view.angle).toBeCloseTo(8 * step, 2); // view 四舍五入到 2 位小数
    // 反走 8 拍
    for (let i = SEQ.length - 1; i >= 0; i--) {
      writePort(sim, 'u1', 1, SEQ[i], t);
      t += 50;
    }
    view = sim.getStates()['st1'].view as { angle: number };
    expect(view.angle).toBeCloseTo(0, 3);
  });

  it('四拍时序也能走（每次跨两半步）', () => {
    const sim = build();
    const wave = [0xf1, 0xf2, 0xf4, 0xf8];
    let t = 100;
    writePort(sim, 'u1', 1, wave[0], t); // 对齐
    t += 50;
    for (let round = 0; round < 2; round++) {
      for (const b of wave) {
        writePort(sim, 'u1', 1, b, t);
        t += 50;
      }
    }
    writePort(sim, 'u1', 1, wave[0], t); // 绕回起点 = 第 16 半步
    t += 50;
    const view = sim.getStates()['st1'].view as { angle: number };
    // 8 个四拍步 = 16 半步
    expect(view.angle).toBeCloseTo(16 * (360 / 4096), 2);
  });
});

describe('74HC595', () => {
  function build() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'), // 常开
        wire('u2.mr', 'v1.vcc'), // 不复位
      ],
    );
  }

  function sendByte(sim: ReturnType<typeof build>, byte: number, t: number): number {
    let cycle = t;
    let p1 = 0x00; // ds、shcp、stcp 都低
    for (let i = 7; i >= 0; i--) {
      const bit = (byte >> i) & 1;
      p1 = bit ? 0x01 : 0x00; // ds=P1.0，shcp 保持低
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1 | 0x02, cycle); // shcp 上升沿（P1.1）
      cycle += 10;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
    }
    writePort(sim, 'u1', 1, p1 | 0x04, cycle); // stcp 上升沿（P1.2）锁存
    cycle += 10;
    writePort(sim, 'u1', 1, p1, cycle);
    return cycle;
  }

  it('移入 0xA5 → q0/q2/q5/q7 为 1，锁存前输出不变', () => {
    const sim = build();
    const outputs = () => (sim.getStates()['u2'].view as { outputs: boolean[] }).outputs;

    // 锁存 0x00：全灭
    expect(outputs().every((x) => !x)).toBe(true);

    // 移位过程中（还没锁存）输出保持全灭
    let cycle = 100;
    let p1 = 0x00; // ds、shcp、stcp 都低
    for (let i = 7; i >= 0; i--) {
      const bit = (0xa5 >> i) & 1;
      p1 = bit ? 0x01 : 0x00;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1 | 0x02, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
    }
    expect(outputs().every((x) => !x)).toBe(true);
    writePort(sim, 'u1', 1, p1 | 0x04, cycle);
    cycle += 10;
    writePort(sim, 'u1', 1, p1, cycle);

    const out = outputs();
    expect(out[0]).toBe(true); // 0xA5 = 10100101
    expect(out[1]).toBe(false);
    expect(out[2]).toBe(true);
    expect(out[3]).toBe(false);
    expect(out[4]).toBe(false);
    expect(out[5]).toBe(true);
    expect(out[6]).toBe(false);
    expect(out[7]).toBe(true);
  });

  it('/OE 高时输出高阻（LED 灭），拉低后 q0 = 1 点亮 LED', () => {
    const sim = build();
    sim.load({
      version: 1,
      parts: [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('hc595', 'u2'),
        part('resistor', 'rq', { resistance: 470 }),
        part('led', 'dq'),
      ],
      wires: [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'u1.P13'),
        wire('u2.mr', 'v1.vcc'),
        wire('u2.q0', 'rq.a'),
        wire('rq.b', 'dq.a'),
        wire('dq.k', 'g1.gnd'),
      ],
    });
    sim.start(CLK);
    // 移入 0x01（q0 = 1），整个期间 bit3（/OE）保持高 = 输出高阻
    let cycle = 100;
    let p1 = 0x08; // bit3 = 1（/OE 无效），ds/shcp/stcp 低
    for (let i = 7; i >= 0; i--) {
      const bit = (0x01 >> i) & 1;
      p1 = 0x08 | (bit ? 0x01 : 0x00);
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1 | 0x02, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
    }
    writePort(sim, 'u1', 1, p1 | 0x04, cycle); // 锁存（/OE 仍高）
    cycle += 10;
    writePort(sim, 'u1', 1, p1, cycle);
    expect((sim.getStates()['dq'].view as { on: boolean }).on).toBe(false); // 高阻 → LED 灭
    expect((sim.getStates()['u2'].view as { outputs: boolean[] }).outputs.every((x) => !x)).toBe(true);

    // /OE 拉低（保持 ds/shcp/stcp 不动）→ q0 = 1 → LED 亮
    writePort(sim, 'u1', 1, 0x01, cycle + 100);
    expect((sim.getStates()['dq'].view as { on: boolean }).on).toBe(true);
  });

  it('级联：q7s 输出的是移到末端的位', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'),
        wire('u2.mr', 'v1.vcc'),
        wire('u2.q7s', 'u1.P20'), // 串行输出接到 P2.0 读回
      ],
    );
    // 先移入 8 个 0，再移入一个 1 → 1 出现在 Q7S
    let t = 100;
    let cycle = t;
    let p1 = 0x00; // ds、shcp、stcp 都低
    const send = (bit: number) => {
      p1 = bit ? 0x01 : 0x00;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1 | 0x02, cycle);
      cycle += 10;
      writePort(sim, 'u1', 1, p1, cycle);
      cycle += 10;
    };
    for (let i = 0; i < 8; i++) send(0);
    for (let i = 0; i < 8; i++) send(1);
    // 最后一位 1 在移位后即出现在 Q7S（P2.0 读回 1）
    expect(sim.readMcuPort('u1', 2, cycle) & 1).toBe(1);
  });
});

describe('USB 转串口', () => {
  function build() {
    return simOf(
      [part('stc89c52rc', 'u1'), part('uart', 'com1', { defaultBaud: 9600, autoBaud: true })],
      [wire('com1.txd', 'u1.P30'), wire('com1.rxd', 'u1.P31')],
    );
  }

  it('单片机 P3.1 位flush 9600 发 0x55 → 模块收到 "U"，测出 9600', () => {
    const sim = build();
    const received: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') received.push(ev.text);
    });
    // 位宽 96 周期（9600 波特 @ 11.0592MHz）。P3.1 = bit1。P30 锁存保持 1。
    const bit = usToCycles(1_000_000 / 9600);
    let t = 100;
    const frame = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1]; // 起始 + 0x55 低位先（b6=1,b7=0）+ 停止
    for (const lvl of frame) {
      writePort(sim, 'u1', 3, lvl ? 0x03 : 0x01, t);
      t += bit;
    }
    sim.advance(t + bit);
    expect(received).toEqual(['U']);
    expect(sim.serialView('com1').baud).toBe(9600);
  });

  it('模块 serialSend "A" → 按位驱动 txd，单片机从 P3.0 解出 0x41', () => {
    const sim = build();
    sim.advance(msToCycles(1)); // 推进到一个整数起点
    const t0 = sim.now;
    sim.serialSend('com1', 'A');
    expect(sim.nextEventCycle()).toBeLessThan(Number.POSITIVE_INFINITY); // 位边界登记成定时事件
    // 起始位在 t0 立刻拉低
    expect(sim.readMcuPort('u1', 3, t0 + 5) & 1).toBe(0);
    // 每位中点采样：起始 + 8 数据（0x41 低位先 = 1,0,0,0,0,0,1,0）+ 停止
    const bit = usToCycles(1_000_000 / 9600);
    const samples: number[] = [];
    for (let i = 0; i < 10; i++) {
      const at = t0 + Math.round(bit * (1.5 + i));
      samples.push(sim.readMcuPort('u1', 3, at) & 1);
    }
    // samples[0] = 起始位采样（应为 0）……这里直接验证数据位
    const data = samples.slice(0, 8); // 1.5B 采到的是 b0（起始位窗口在 0~1B）
    let byte = 0;
    data.forEach((b, i) => {
      if (b) byte |= 1 << i;
    });
    expect(byte).toBe(0x41);
    expect(samples[8]).toBe(1); // 停止位
    expect(samples[9]).toBe(1); // 空闲
  });

  it('串口多字节：收 "Hi" 两个事件', () => {
    const sim = build();
    const received: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') received.push(ev.text);
    });
    const bit = usToCycles(1_000_000 / 9600);
    let t = 100;
    for (const ch of 'Hi') {
      const byte = ch.charCodeAt(0);
      const frame = [0];
      for (let i = 0; i < 8; i++) frame.push((byte >> i) & 1);
      frame.push(1);
      for (const lvl of frame) {
        writePort(sim, 'u1', 3, lvl ? 0x03 : 0x01, t);
        t += bit;
      }
    }
    sim.advance(t + bit);
    expect(received).toEqual(['H', 'i']);
  });
});
