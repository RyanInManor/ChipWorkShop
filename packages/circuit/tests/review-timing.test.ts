/**
 * C2 独立复核：定时契约、串口（自动波特率/接管/采样）、74HC595 时序、LCD1602 时序、
 * 数码管/点阵余辉。含三个已修 bug 的回归测试（/OE 高阻、LCD 0x14 族命令、自动波特率锁死）。
 */
import { describe, expect, it } from 'vitest';
import { part, simOf, wire, writePort, msToCycles, usToCycles, vOf, CLK } from './helpers';

const CYC = (ms: number): number => msToCycles(ms);

// ───────────────────────── 复核 3：advance / nextEventCycle 契约、串口 ─────────────────────────

describe('复核：定时契约与串口', () => {
  /** mcu + 串口模块，P3.1(TXD)→rxd */
  function uartSim(props?: Record<string, string | number | boolean>) {
    return simOf(
      [part('stc89c52rc', 'u1'), part('gnd', 'g1'), part('uart', 'com1', props)],
      [wire('u1.P31', 'com1.rxd'), wire('g1.gnd', 'com1.gnd')],
    );
  }

  /** 内核侧逐位发一个字节（LSB 先，起始位+8 数据+停止位），用 setMcuPinDrive 接管 P3.1 */
  function mcuSendByte(sim: ReturnType<typeof uartSim>, byte: number, baud: number, t: number): number {
    const bit = Math.round(CLK / 12 / baud);
    let cycle = t;
    const set = (lv: 0 | 1): void => {
      sim.setMcuPinDrive('u1', 'P31', lv, cycle);
      sim.advance(cycle);
      cycle += bit;
      sim.advance(cycle);
    };
    set(0); // 起始位
    for (let i = 0; i < 8; i++) set(((byte >> i) & 1) as 0 | 1);
    set(1); // 停止位
    sim.setMcuPinDrive('u1', 'P31', null, cycle); // 交还口线锁存器
    sim.advance(cycle + bit);
    return cycle + bit;
  }

  it('advance/nextEventCycle 契约：LCD 忙事件按时到点，advance 到点即解', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('lcd1602', 'lcd1')],
      [
        wire('lcd1.vdd', 'v1.vcc'),
        wire('lcd1.vss', 'g1.gnd'),
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => wire(`lcd1.d${i}`, `u1.P2${i}`)),
        wire('lcd1.rs', 'u1.P10'),
        wire('lcd1.rw', 'u1.P11'),
        wire('lcd1.e', 'u1.P12'),
      ],
    );
    // 课本次序发清屏命令：RS/RW=0 → 数据 → E 脉冲（P1 分配：P1.0=RS P1.1=RW P1.2=E，
    // 所以 E=1 是 0x04、全低是 0x00、RW=1+E=1 是 0x06）。注意 RW 和 E 不要在同一次
    // 写口里同时拉低（那样 LCD 还没来得及释放读总线，读到的是旧值——已知简化，见报告）
    let t = 100;
    writePort(sim, 'u1', 1, 0x00, t); // RS=0 RW=0 E=0
    writePort(sim, 'u1', 2, 0x01, t + 10); // 数据 0x01 = 清屏
    writePort(sim, 'u1', 1, 0x04, t + 20); // E=1
    writePort(sim, 'u1', 1, 0x00, t + 30); // E=0 → 锁存，启动 1.52ms 忙
    writePort(sim, 'u1', 1, 0x06, t + 40); // RW=1 E=1（读忙标志）
    const busyUntil = sim.nextEventCycle();
    expect(busyUntil).toBeLessThan(Number.POSITIVE_INFINITY);
    // 契约：advance 到 min(nextEventCycle, 目标) 前事件不该提前发生
    sim.advance(busyUntil - 1);
    let byte = sim.readMcuPort('u1', 2, busyUntil - 1);
    expect(byte & 0x80).not.toBe(0); // 还忙
    sim.advance(busyUntil + 1);
    byte = sim.readMcuPort('u1', 2, busyUntil + 1);
    expect(byte & 0x80).toBe(0); // 忙结束
    expect(byte & 0x7f).toBe(0); // 清屏后地址 = 0
    writePort(sim, 'u1', 1, 0x00, busyUntil + 10); // E 拉低收尾
  });

  it('TXD 接管（setMcuPinDrive）逐位发 0x55 @9600：模块收到 "U" 并测出 9600；释放后引脚回锁存器', () => {
    const sim = uartSim();
    const events: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') events.push(ev.text);
    });
    let t = mcuSendByte(sim, 0x55, 9600, 1000);
    expect(events).toEqual(['U']);
    expect(sim.serialView('com1').baud).toBe(9600);
    // 释放：P3.1 回到锁存器（锁存 1 = 10k 上拉，悬空脚读到 1）
    expect(vOf(sim, 'u1.P31')).toBeGreaterThan(4.9);
    // 再发一个 0x41 → 收到 "A"
    t = mcuSendByte(sim, 0x41, 9600, t + CYC(2));
    expect(events).toEqual(['U', 'A']);
  });

  it('多位采样：0x00（全 0 帧）和 0xFF（全 1 帧）都能正确收到', () => {
    const sim = uartSim();
    const events: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') events.push(ev.text);
    });
    let t = 1000;
    t = mcuSendByte(sim, 0x00, 9600, t);
    t = mcuSendByte(sim, 0xff, 9600, t + CYC(2));
    expect(events).toEqual(['\x00', '\xff']);
  });

  it('【回归】自动波特率不被错得远的 defaultBaud 锁死：9600 默认、实际 19200，两三帧后锁上', () => {
    // 旧行为：低脉冲宽度只接受 0.6~1.7 × 当前值，实际波特率差 2 倍时永远测不准 → 一个字节都收不到
    const sim = uartSim({ defaultBaud: 9600 });
    const events: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') events.push(ev.text);
    });
    let t = 1000;
    // 0x55（起始位后紧跟 1，低脉冲正好 1 位宽）连发两帧：第一帧丢，第二帧起按测到的 19200 收
    for (let i = 0; i < 2; i++) t = mcuSendByte(sim, 0x55, 19200, t + CYC(2));
    expect(sim.serialView('com1').baud).toBe(19200);
    // 锁上后正常收字节
    t = mcuSendByte(sim, 0x41, 19200, t + CYC(2));
    expect(events[events.length - 1]).toBe('A');
    void t;
  });

  it('【回归】0xFF 开头的字节流（起始位紧跟 1）在 defaultBaud 错时也能当帧测出波特率', () => {
    const sim = uartSim({ defaultBaud: 9600 });
    const events: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'serial-tx') events.push(ev.text);
    });
    let t = 1000;
    t = mcuSendByte(sim, 0xff, 19200, t); // 起始位后 8 个 1：低脉冲 1 位宽 → 立刻测出 19200
    t = mcuSendByte(sim, 0xff, 19200, t + CYC(2)); // 第二帧按正确波特率收到
    expect(sim.serialView('com1').baud).toBe(19200);
    expect(events[events.length - 1]).toBe('\xff');
  });
});

// ───────────────────────── 复核 4：74HC595 时序 ─────────────────────────

describe('复核：74HC595 时序', () => {
  /** 单片机 + 两片级联 595；u2.q7s 接 P2.0 读回，/OE 接地常开，/MR 接 VCC 常闭 */
  function build() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2'), part('hc595', 'u3')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'),
        wire('u2.mr', 'v1.vcc'),
        wire('u3.ds', 'u2.q7s'),
        wire('u3.shcp', 'u1.P11'),
        wire('u3.stcp', 'u1.P12'),
        wire('u3.oe', 'g1.gnd'),
        wire('u3.mr', 'v1.vcc'),
        wire('u2.q7s', 'u1.P20'),
      ],
    );
  }

  function sendBit(sim: ReturnType<typeof build>, bit: number, cycle: number): number {
    let p1 = bit ? 0x01 : 0x00;
    writePort(sim, 'u1', 1, p1, cycle);
    writePort(sim, 'u1', 1, p1 | 0x02, cycle + 10);
    writePort(sim, 'u1', 1, p1, cycle + 20);
    return cycle + 30;
  }

  it('Q7S 在第 8 个移位后才变：前 7 个沿都是 0，第 8 个沿出去的是第 1 位移进来的位', () => {
    const sim = build();
    let t = 100;
    // 先清空：移 8 个 0
    for (let i = 0; i < 8; i++) t = sendBit(sim, 0, t);
    // 移 1：第 1 个 1 要在第 8 次移位后才出现在 Q7S
    const q7s = (): number => sim.readMcuPort('u1', 2, t) & 1;
    for (let n = 1; n <= 7; n++) {
      t = sendBit(sim, 1, t);
      expect(q7s()).toBe(0); // 还没到第 8 个
    }
    t = sendBit(sim, 1, t);
    expect(q7s()).toBe(1); // 第 8 个 1 移入 → 第 1 个 1 到达 Q7S
  });

  it('/MR 低电平清移位寄存器和 Q7S，锁存器保持（输出不变）', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'),
        wire('u2.mr', 'u1.P13'),
        wire('u2.q0', 'u1.P20'),
      ],
    );
    // /MR 在 P1.3：移位时保持高（p1 里带上 0x08）
    const send = (bit: number, cycle: number): number => {
      const p1 = (bit ? 0x01 : 0x00) | 0x08;
      writePort(sim, 'u1', 1, p1, cycle);
      writePort(sim, 'u1', 1, p1 | 0x02, cycle + 10);
      writePort(sim, 'u1', 1, p1, cycle + 20);
      return cycle + 30;
    };
    let t = 100;
    writePort(sim, 'u1', 1, 0x08, t); // /MR=1（P1.3 高）
    t += 10;
    // 移入 0x01 并锁存 → q0 = 1
    for (let i = 0; i < 7; i++) t = send(0, t);
    t = send(1, t);
    writePort(sim, 'u1', 1, 0x0c, t); // STCP 上升沿锁存（/MR 保持高）
    writePort(sim, 'u1', 1, 0x08, t + 10);
    const outputs = (): boolean[] => (sim.getStates()['u2'].view as { outputs: boolean[] }).outputs;
    expect(outputs()[0]).toBe(true);
    // /MR 拉低（P1.3=0）：移位寄存器和 Q7S 清零，但锁存保持 → 输出不变
    writePort(sim, 'u1', 1, 0x00, t + 20);
    writePort(sim, 'u1', 1, 0x08, t + 30); // /MR 回高
    expect(outputs()[0]).toBe(true);
    expect(vOf(sim, 'u2.q7s')).toBeLessThan(0.5); // Q7S 已清
  });

  it('SHCP 和 STCP 在同一次写口里同时上升：先移位、用新移位值锁存（记录此顺序）', () => {
    const sim = simOf(
      [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('hc595', 'u2')],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'g1.gnd'),
        wire('u2.mr', 'u1.P13'),
      ],
    );
    let t = 100;
    // /MR(P1.3) 保持高；ds=1、shcp=0、stcp=0
    writePort(sim, 'u1', 1, 0x09, t);
    // 一次写里 ds=1、shcp 和 stcp 同时上升：引擎按「先移位（ds=1 进 shift），再锁存新 shift」处理
    writePort(sim, 'u1', 1, 0x0f, t + 10);
    writePort(sim, 'u1', 1, 0x09, t + 20);
    const outputs = (sim.getStates()['u2'].view as { outputs: boolean[] }).outputs;
    expect(outputs[0]).toBe(true); // 新移位值（bit0=1）被锁存
  });

  it('【回归】/OE 高时输出真高阻：上拉接法的 LED 不亮、引脚电平 Z（原来是 50Ω 下拉会假亮）', () => {
    // VCC—470Ω—LED(a→k)—q0。锁存 q0=1 后把 /OE 拉高：高阻 → LED 灭；旧 bug：50Ω 下拉 → LED 假亮
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('hc595', 'u2'),
        part('resistor', 'rq', { resistance: 470 }),
        part('led', 'dq'),
      ],
      [
        wire('u2.ds', 'u1.P10'),
        wire('u2.shcp', 'u1.P11'),
        wire('u2.stcp', 'u1.P12'),
        wire('u2.oe', 'u1.P13'),
        wire('u2.mr', 'u1.P14'),
        wire('u2.q0', 'rq.a'),
        wire('rq.b', 'dq.a'),
        wire('dq.k', 'g1.gnd'),
      ],
    );
    // /MR(P1.4)=1、/OE(P1.3)=1（输出禁用）；移位期间两位都要保持
    const send = (bit: number, cycle: number): number => {
      const p1 = 0x18 | (bit ? 0x01 : 0x00);
      writePort(sim, 'u1', 1, p1, cycle);
      writePort(sim, 'u1', 1, p1 | 0x02, cycle + 10);
      writePort(sim, 'u1', 1, p1, cycle + 20);
      return cycle + 30;
    };
    let t = 100;
    writePort(sim, 'u1', 1, 0x18, t);
    t += 10;
    // 移入 0x01 并锁存（q0 输出锁存为 1，但 /OE 高不驱动）
    for (let i = 0; i < 7; i++) t = send(0, t);
    t = send(1, t);
    writePort(sim, 'u1', 1, 0x1c, t); // STCP 锁存（/OE 仍高）
    writePort(sim, 'u1', 1, 0x18, t + 10);
    const dv = sim.getStates()['dq'].view as { on: boolean; current: number };
    expect(dv.on).toBe(false); // 高阻 → LED 灭
    expect(dv.current).toBeLessThan(0.01); // 一点电流都没有（旧 bug 是 ~6mA 假亮）
    // /OE 拉低 → q0 = 1 → LED 亮
    writePort(sim, 'u1', 1, 0x10, t + 20);
    const dv2 = sim.getStates()['dq'].view as { on: boolean };
    expect(dv2.on).toBe(true);
  });
});

// ───────────────────────── 复核 5：LCD1602 时序 ─────────────────────────

describe('复核：LCD1602 时序', () => {
  // P2 = D0~D7，P1.0=RS P1.1=RW P1.2=E
  function build() {
    return simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('lcd1602', 'lcd1')],
      [
        wire('lcd1.vdd', 'v1.vcc'),
        wire('lcd1.vss', 'g1.gnd'),
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => wire(`lcd1.d${i}`, `u1.P2${i}`)),
        wire('lcd1.rs', 'u1.P10'),
        wire('lcd1.rw', 'u1.P11'),
        wire('lcd1.e', 'u1.P12'),
      ],
    );
  }
  function pulseWrite(sim: ReturnType<typeof build>, rs: 0 | 1, byte: number, cycle: number): number {
    writePort(sim, 'u1', 2, byte, cycle);
    writePort(sim, 'u1', 1, (rs ? 0x01 : 0) | 0x04, cycle + 10);
    writePort(sim, 'u1', 1, rs ? 0x01 : 0x00, cycle + 20);
    return cycle + 30;
  }

  it('E 下降沿锁存：E 保持高不执行；RS 在 E 高电平期间改变，以下降沿时刻的 RS 为准', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x0c, t); // 开显示
    t += msToCycles(2);
    // E 高、RS 从 0 变 1、再回 0，最后 E 落：应按「命令 RS=0」解释数据 0x0E（开显示+光标）
    writePort(sim, 'u1', 2, 0x0e, t);
    writePort(sim, 'u1', 1, 0x04, t + 10); // E=1, RS=0
    writePort(sim, 'u1', 1, 0x05, t + 20); // RS=1（E 仍高）
    writePort(sim, 'u1', 1, 0x04, t + 30); // RS=0（E 仍高）
    writePort(sim, 'u1', 1, 0x00, t + 40); // E=0 锁存 → 命令 0x0E
    t += msToCycles(2);
    const view = sim.getStates()['lcd1'].view as { cursorVisible: boolean; blank: boolean };
    expect(view.cursorVisible).toBe(true); // 0x0E = 开显示 + 显示光标
    expect(view.blank).toBe(false);
    // E 高时不执行：上面 RS=1 期间没把 0x0E 当字符写进去
    expect((sim.getStates()['lcd1'].view as { lines: string[] }).lines[0].trim()).toBe('');
  });

  it('【回归】0x14（光标右移）不再是死命令：AC+1、启动 37µs 忙', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x01, t); // 清屏，AC=0
    t += msToCycles(2);
    // 发 0x14（光标右移一格）：旧代码 byte&0xfc===0x10 只认 0x10~0x13，0x14 被吞
    t = pulseWrite(sim, 0, 0x14, t);
    // 立刻读忙标志（0x14 应启动 37µs 忙）：BF 应为 1
    writePort(sim, 'u1', 2, 0xff, t + 1);
    writePort(sim, 'u1', 1, 0x06, t + 2); // RW=1 E=1
    const byte = sim.readMcuPort('u1', 2, t + 3);
    expect(byte & 0x80).not.toBe(0); // 忙（旧 bug：0x14 连忙都不忙）
    t += usToCycles(60); // 等过 37µs
    const addr = sim.readMcuPort('u1', 2, t) & 0x7f;
    expect(addr).toBe(1); // 光标右移 → AC = 1
    writePort(sim, 'u1', 1, 0x02, t + 10); // 收尾 E 低
  });

  it('CGRAM 写自定义字符并显示：lines 里出现 \\uE000 占位', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x40, t); // 设 CGRAM 地址 0
    t += msToCycles(2);
    // 写 8 行点阵（每行 5 位）：0x1F = 全亮
    for (let i = 0; i < 8; i++) {
      t = pulseWrite(sim, 1, 0x1f, t);
      t += usToCycles(60);
    }
    t = pulseWrite(sim, 0, 0x80, t); // DDRAM 地址 0
    t += msToCycles(2);
    t = pulseWrite(sim, 1, 0x00, t); // 显示自定义字符 0
    t += usToCycles(60);
    const view = sim.getStates()['lcd1'].view as { lines: string[] };
    expect(view.lines[0][0]).toBe('\ue000');
  });

  it('越界地址：写 DDRAM 0x68 之后 AC 停在 0x67，不崩、不清其他内容', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x80, t); // DDRAM 0
    t += msToCycles(2);
    t = pulseWrite(sim, 1, 0x58, t); // 'X' 写在 (0,0)
    t += usToCycles(60);
    t = pulseWrite(sim, 0, 0x68, t); // 设地址 0x68（> 0x67，不存在）
    t += msToCycles(2);
    t = pulseWrite(sim, 1, 0x41, t); // 'A' 写到越界地址：被丢弃
    t += usToCycles(60);
    const view = sim.getStates()['lcd1'].view as { lines: string[] };
    expect(view.lines[0][0]).toBe('X');
    expect(view.lines[0].trim()).toBe('X'); // 没有别的内容被误写
  });
});

// ───────────────────────── 复核 6：数码管 / 点阵余辉 ─────────────────────────

describe('复核：余辉（120ms 保持、慢扫描不闪）', () => {
  /** 共阴四位数码管：段脚经 470Ω 接 P0，位选 d1~d4 经 1kΩ 接 P2.0~3（NPN 8550 简化成直驱） */
  function seg4Sim() {
    // 和真实例程一致的接法：共阳 + S8550(PNP) 位选（公共端必须强驱动，10k 上拉只有
    // 0.125mA/段，低于 0.2mA 点亮门限）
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

  it('5ms/位 慢扫描：任一时刻取样，四位各自稳定显示（余辉够，不闪）', () => {
    const sim = seg4Sim();
    // 段码（共阳：位=0 亮，写口取反）：各位不同图案——d/e/f、a、a~e、g
    const LIT = [0x38, 0x01, 0x1f, 0x40];
    let cycle = 100;
    // 扫两圈，每圈每位 5ms
    for (let round = 0; round < 2; round++) {
      for (let d = 0; d < 4; d++) {
        writePort(sim, 'u1', 2, 0xff, cycle); // 全灭（位选全 1 = PNP 全断）
        writePort(sim, 'u1', 0, ~LIT[d] & 0xff, cycle + 1);
        writePort(sim, 'u1', 2, ~(1 << d) & 0xff, cycle + 2); // 选通第 d 位（该位 = 0 → PNP 导通）
        cycle += CYC(5);
        sim.advance(cycle);
      }
    }
    const view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    // 四位的余辉各自等于自己的图案（虽然物理上同一时刻只有一位亮）
    for (let d = 0; d < 4; d++) {
      const on = view.digitSegments[d].map((b, i) => (b ? 1 << i : 0)).reduce((x, y) => x + y, 0);
      expect(on).toBe(LIT[d]);
    }
  });

  it('停止扫描后：还选通着的那一位一直亮（静态）；撤掉位选，余辉 120ms 后才灭', () => {
    const sim = seg4Sim();
    let cycle = 100;
    writePort(sim, 'u1', 2, 0xfe, cycle); // 只选位 1（P2.0 = 0 → PNP 导通）
    writePort(sim, 'u1', 0, ~0x38 & 0xff, cycle + 1); // 段码 d/e/f 亮
    cycle += CYC(5);
    sim.advance(cycle);
    const hold = Math.round((0.12 * CLK) / 12); // 120ms 的机器周期数
    // 停止扫描，推进到 100ms：还亮
    sim.advance(cycle + hold - CYC(20));
    let view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    expect(view.digitSegments[0].some(Boolean)).toBe(true);
    // 推进过 120ms：位 1 还选通着、段码没变，电流一直通 —— 实物上它就是一直亮的。
    //（12-17 以前这里断言「120ms 后熄灭」：那时画面只靠 sync 记的余辉，静态点亮 120ms 后自己灭，是错的）
    const t2 = cycle + hold + CYC(200);
    sim.advance(t2);
    view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    expect(view.digitSegments[0].some(Boolean)).toBe(true);
    expect(view.digitSegments.slice(1).some((d) => d.some(Boolean))).toBe(false);
    // 撤掉位选（P2 全 1）：电流断了，余辉 120ms 内还亮，过了才灭
    writePort(sim, 'u1', 2, 0xff, t2);
    sim.advance(t2 + CYC(20));
    view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    expect(view.digitSegments[0].some(Boolean), '刚断电，余辉还在').toBe(true);
    sim.advance(t2 + CYC(200));
    view = sim.getStates()['ds1'].view as { digitSegments: boolean[][] };
    expect(view.digitSegments.every((d) => !d.some(Boolean))).toBe(true);
  });
});
