/**
 * Q45：AT24C02（I2C E2PROM）+ PCF8591（I2C AD/DA）——走元件插座（parts/extra/）。
 * 测试台：电路里放一颗单片机当“假主机”，用 sim.onMcuPortWrite 直接位拍 P0.2(SCL)/P0.3(SDA)，
 * 和真软件 I2C 一位不差（起始/停止条件、高位在前、第 9 拍收应答）。
 * 期望值全部用脚本算过（work/Q/q45-i2c/calc.py），不心算：
 *   分压 2.5V→128、1.25V→64、3.75V→191；NTC 25°C→128 / 0°C→58 / 100°C→238；
 *   光敏 亮度50→175、亮度10→116；电位器 0.1→26；tWR=5ms=4608 个机器周期。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc, type PartInst, type Wire } from '../src/index';
import { CLK, part, vOf, wire } from './helpers';
import { at24c02Forget } from '../src/parts/extra/at24c02';

/** I2C 位拍主机：把 SCL/SDA 的每一次电平变化按顺序写进单片机的 P0 锁存器 */
class I2cMaster {
  cyc = 0;
  constructor(
    private readonly sim: CircuitSim,
    private readonly mcuId = 'u1',
  ) {}

  private write(scl: boolean, sda: boolean): void {
    this.cyc += 4;
    const latch = 0xf3 | (scl ? 0x04 : 0) | (sda ? 0x08 : 0);
    this.sim.onMcuPortWrite(this.mcuId, 0, latch, this.cyc);
  }

  /** 读 SDA（P0.3）现在的电平 */
  readSda(): number {
    return (this.sim.readMcuPort(this.mcuId, 0, this.cyc + 2) >> 3) & 1;
  }

  start(): void {
    this.write(true, true);
    this.write(true, false); // SCL 高时 SDA 下降 = START
    this.write(false, false);
  }

  stop(): void {
    this.write(false, false);
    this.write(true, false);
    this.write(true, true); // SCL 高时 SDA 上升 = STOP
  }

  /** 发 8 位 + 第 9 拍收应答。返回 true = 从机拉低了 SDA（应答） */
  sendByte(b: number): boolean {
    for (let i = 7; i >= 0; i--) {
      const hi = ((b >> i) & 1) === 1;
      this.write(false, hi);
      this.write(true, hi);
    }
    this.write(false, true); // 第 8 拍下降沿：从机在这里给出应答
    this.write(true, true); // 第 9 拍上升沿：读
    const ack = this.readSda() === 0;
    this.write(false, true); // 第 9 拍下降沿：从机松手
    return ack;
  }

  /** 收 8 位 + 给应答位（masterAck=true 还要接着读） */
  recvByte(masterAck: boolean): number {
    let dat = 0;
    for (let i = 0; i < 8; i++) {
      this.write(false, true); // 下降沿：从机把下一位放上来
      this.write(true, true); // 上升沿：读
      dat = (dat << 1) | this.readSda();
    }
    const lv = !masterAck; // 拉低 = 应答
    this.write(false, lv);
    this.write(true, lv);
    this.write(false, true);
    return dat & 0xff;
  }
}

/** AT24C02 写方向首字节：1010 A2A1A0 0 */
const e2pW = (a2a1a0: number): number => 0xa0 | (a2a1a0 << 1);
/** AT24C02 读方向首字节 */
const e2pR = (a2a1a0: number): number => e2pW(a2a1a0) | 1;

/** 24C02 测试台：单片机 + 10k 上拉×2 + 24C02（地址脚按 opts 接），板载接法 a2=VCC、a1/a0/wp=VSS */
function e2pBench(
  id: string,
  opts?: { a2?: boolean; a1?: boolean; a0?: boolean; wp?: boolean },
): { sim: CircuitSim; doc: CircuitDoc; m: I2cMaster } {
  const a2 = opts?.a2 !== false;
  const a1 = opts?.a1 === true;
  const a0 = opts?.a0 === true;
  const wp = opts?.wp === true;
  const parts: PartInst[] = [
    part('stc89c52rc', 'u1'),
    part('vcc', 'v1'),
    part('gnd', 'g1'),
    part('resistor', 'rp1', { resistance: 10000 }),
    part('resistor', 'rp2', { resistance: 10000 }),
    part('at24c02', id),
  ];
  const wires: Wire[] = [
    wire('u1.P02', 'rp1.a'),
    wire('v1.vcc', 'rp1.b'),
    wire('u1.P03', 'rp2.a'),
    wire('v1.vcc', 'rp2.b'),
    wire('u1.P02', `${id}.scl`),
    wire('u1.P03', `${id}.sda`),
    wire('v1.vcc', `${id}.vcc`),
    wire('g1.gnd', `${id}.gnd`),
    wire(a2 ? 'v1.vcc' : 'g1.gnd', `${id}.a2`),
    wire(a1 ? 'v1.vcc' : 'g1.gnd', `${id}.a1`),
    wire(a0 ? 'v1.vcc' : 'g1.gnd', `${id}.a0`),
    wire(wp ? 'v1.vcc' : 'g1.gnd', `${id}.wp`),
  ];
  const doc: CircuitDoc = { version: 1, parts, wires };
  const sim = new CircuitSim();
  sim.load(doc);
  sim.start(CLK);
  return { sim, doc, m: new I2cMaster(sim) };
}

/** 写周期等完：推进到器件自己的下一个定时事件（tWR 结束那一刻）再过一点 */
function waitTwr(sim: CircuitSim): void {
  const t = sim.nextEventCycle();
  if (t !== Number.POSITIVE_INFINITY) sim.advance(t + 10);
}

/** 24C02 随机读：写单元地址 → 重复起始转读 → 收 n 个（最后一个主机不应答） */
function e2pRead(m: I2cMaster, addrByte: number, addr: number, n: number): number[] {
  m.start();
  expect(m.sendByte(addrByte), '器件地址（写）应答').toBe(true);
  expect(m.sendByte(addr), '单元地址应答').toBe(true);
  m.start();
  expect(m.sendByte(addrByte | 1), '器件地址（读）应答').toBe(true);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(m.recvByte(i < n - 1));
  m.stop();
  return out;
}

/** 24C02 写：器件地址 → 单元地址 → 数据… → 停止（返回写完那一刻的周期） */
function e2pWrite(m: I2cMaster, addrByte: number, addr: number, data: number[]): void {
  m.start();
  expect(m.sendByte(addrByte), '器件地址（写）应答').toBe(true);
  expect(m.sendByte(addr), '单元地址应答').toBe(true);
  for (const d of data) expect(m.sendByte(d), '数据字节应答').toBe(true);
  m.stop();
}

/** PCF8591 测试台：单片机 + 上拉×2 + PCF8591（A2=VCC,A1=VSS,A0=VCC → 0x9A/0x9B）+ 三路分压 */
function pcfBench(id: string, withAin3 = false): { sim: CircuitSim; m: I2cMaster } {
  const parts: PartInst[] = [
    part('stc89c52rc', 'u1'),
    part('vcc', 'v1'),
    part('gnd', 'g1'),
    part('resistor', 'rp1', { resistance: 10000 }),
    part('resistor', 'rp2', { resistance: 10000 }),
    part('pcf8591', id),
    // AIN0：7.5k/10k 分压 = 2.857V → 146（特意避开 10k/10k 的 2.5V→127.5 半格刀口）
    part('resistor', 'da0a', { resistance: 7500 }),
    part('resistor', 'da0b', { resistance: 10000 }),
    // AIN1：30k/10k = 1.25V → 64
    part('resistor', 'da1a', { resistance: 30000 }),
    part('resistor', 'da1b', { resistance: 10000 }),
    // AIN2：10k/30k = 3.75V → 191
    part('resistor', 'da2a', { resistance: 10000 }),
    part('resistor', 'da2b', { resistance: 30000 }),
  ];
  const wires: Wire[] = [
    wire('u1.P02', 'rp1.a'),
    wire('v1.vcc', 'rp1.b'),
    wire('u1.P03', 'rp2.a'),
    wire('v1.vcc', 'rp2.b'),
    wire('u1.P02', `${id}.scl`),
    wire('u1.P03', `${id}.sda`),
    wire('v1.vcc', `${id}.vdd`),
    wire('g1.gnd', `${id}.vss`),
    wire('v1.vcc', `${id}.a2`),
    wire('g1.gnd', `${id}.a1`),
    wire('v1.vcc', `${id}.a0`),
    wire('v1.vcc', `${id}.vref`),
    wire('g1.gnd', `${id}.agnd`),
    wire('g1.gnd', `${id}.ext`),
    wire('v1.vcc', 'da0a.a'),
    wire('da0a.b', `${id}.ain0`),
    wire(`${id}.ain0`, 'da0b.a'),
    wire('da0b.b', 'g1.gnd'),
    wire('v1.vcc', 'da1a.a'),
    wire('da1a.b', `${id}.ain1`),
    wire(`${id}.ain1`, 'da1b.a'),
    wire('da1b.b', 'g1.gnd'),
    wire('v1.vcc', 'da2a.a'),
    wire('da2a.b', `${id}.ain2`),
    wire(`${id}.ain2`, 'da2b.a'),
    wire('da2b.b', 'g1.gnd'),
  ];
  if (withAin3) {
    parts.push(part('resistor', 'da3a', { resistance: 10000 }), part('resistor', 'da3b', { resistance: 10000 }));
    wires.push(wire('v1.vcc', 'da3a.a'), wire('da3a.b', `${id}.ain3`), wire(`${id}.ain3`, 'da3b.a'), wire('da3b.b', 'g1.gnd'));
  }
  const sim = new CircuitSim();
  sim.load({ version: 1, parts, wires });
  sim.start(CLK);
  return { sim, m: new I2cMaster(sim) };
}

/** PCF8591 写控制字节 */
function pcfCtrl(m: I2cMaster, ctrl: number): void {
  m.start();
  expect(m.sendByte(0x9a), 'PCF8591 器件地址（写）应答').toBe(true);
  expect(m.sendByte(ctrl), '控制字节应答').toBe(true);
  m.stop();
}

/** PCF8591 读 n 个字节（连读，最后一个主机不应答） */
function pcfRead(m: I2cMaster, n: number): number[] {
  m.start();
  expect(m.sendByte(0x9b), 'PCF8591 器件地址（读）应答').toBe(true);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(m.recvByte(i < n - 1));
  m.stop();
  return out;
}

describe('元件库里的 AT24C02 / PCF8591（Q45，走插座）', () => {
  it('类型 id、中文名、引脚名和 DIP 排布', () => {
    const e2p = PART_DEFS['at24c02'];
    const pcf = PART_DEFS['pcf8591'];
    expect(e2p, '插座里没有 AT24C02').toBeDefined();
    expect(pcf, '插座里没有 PCF8591').toBeDefined();
    expect(e2p.name).toBe('AT24C02 存储器（I2C）');
    expect(pcf.name).toBe('PCF8591 AD/DA 转换器');
    expect(e2p.category).toBe('sense');
    expect(pcf.category).toBe('sense');
    expect(listParts().map((d) => d.type)).toContain('at24c02');
    expect(listParts().map((d) => d.type)).toContain('pcf8591');
    expect(e2p.pins.map((p) => p.name)).toEqual(['a0', 'a1', 'a2', 'gnd', 'vcc', 'wp', 'scl', 'sda']);
    expect(pcf.pins.map((p) => p.name)).toEqual([
      'ain0', 'ain1', 'ain2', 'ain3', 'a0', 'a1', 'a2', 'vss',
      'vdd', 'aout', 'vref', 'agnd', 'ext', 'osc', 'scl', 'sda',
    ]);
  });
});

describe('AT24C02 的 I2C 从机行为（Q45）', () => {
  it('地址跟着 A0~A2 的接法走：板上接法（A2=VCC）认 0xA8/0xA9，不认课件全接地时的 0xA0', () => {
    at24c02Forget('e2p-addr');
    const { m } = e2pBench('e2p-addr'); // 板上接法：A2=VCC → 地址字节 1010 100 R/W
    m.start();
    expect(m.sendByte(e2pW(0b100)), 'A2A1A0=100 的写地址应答').toBe(true);
    m.stop();
    m.start();
    expect(m.sendByte(e2pW(0b000)), 'A2A1A0=000（课件 0xA0）不应答').toBe(false);
    m.stop();
    m.start();
    expect(m.sendByte(0xa9), '读地址 0xA9 应答').toBe(true);
    m.stop();
  });

  it('三个地址脚全接地的芯片认 0xA0（课件写法的来历），不认 0xA8', () => {
    at24c02Forget('e2p-gnd');
    const { m } = e2pBench('e2p-gnd', { a2: false, a1: false, a0: false });
    m.start();
    expect(m.sendByte(e2pW(0b000)), '全接地 → 写地址 0xA0 应答').toBe(true);
    m.stop();
    m.start();
    expect(m.sendByte(e2pW(0b100)), '0xA8 不应答').toBe(false);
    m.stop();
  });

  it('写 3 个字节再随机读回来（0x10→0x12）', () => {
    at24c02Forget('e2p-rw');
    const { sim, m } = e2pBench('e2p-rw');
    e2pWrite(m, e2pW(0b100), 0x10, [0x5a, 0xa7, 0x00]);
    waitTwr(sim);
    expect(e2pRead(m, e2pW(0b100), 0x10, 3)).toEqual([0x5a, 0xa7, 0x00]);
  });

  it('页写回绕：从 0x05 连写 4 个，第 4 个绕回本页开头 0x00，不越过页边界', () => {
    at24c02Forget('e2p-page');
    const { sim, m } = e2pBench('e2p-page');
    e2pWrite(m, e2pW(0b100), 0x05, [0x11, 0x22, 0x33, 0x44]);
    waitTwr(sim);
    expect(e2pRead(m, e2pW(0b100), 0x00, 1), '绕回 0x00 的是第 4 个字节').toEqual([0x44]);
    expect(e2pRead(m, e2pW(0b100), 0x05, 3)).toEqual([0x11, 0x22, 0x33]);
    expect(e2pRead(m, e2pW(0b100), 0x08, 1), '页边界外（0x08）没被碰到，还是出厂 FF').toEqual([0xff]);
  });

  it('连续读：从 0x20 连读 3 个地址自动加一；读指针翻页（0xFF 读完回 0x00）', () => {
    at24c02Forget('e2p-seq');
    const { sim, m } = e2pBench('e2p-seq');
    e2pWrite(m, e2pW(0b100), 0x20, [0x11, 0x22, 0x33]);
    waitTwr(sim);
    e2pWrite(m, e2pW(0b100), 0xff, [0x77]);
    waitTwr(sim);
    // 连续读 3 个
    m.start();
    expect(m.sendByte(e2pW(0b100))).toBe(true);
    expect(m.sendByte(0x20)).toBe(true);
    m.start();
    expect(m.sendByte(e2pW(0b100) | 1)).toBe(true);
    expect(m.recvByte(true)).toBe(0x11);
    expect(m.recvByte(true)).toBe(0x22);
    expect(m.recvByte(false)).toBe(0x33);
    m.stop();
    // 从 0xFF 连读 2 个：第二个从 0x00 绕回来（0x00 上是页写测试留下的？不，这是新芯片：FF）
    m.start();
    expect(m.sendByte(e2pW(0b100))).toBe(true);
    expect(m.sendByte(0xff)).toBe(true);
    m.start();
    expect(m.sendByte(e2pW(0b100) | 1)).toBe(true);
    expect(m.recvByte(true), '0xFF 上的 0x77').toBe(0x77);
    expect(m.recvByte(false), '绕回 0x00：出厂 FF').toBe(0xff);
    m.stop();
  });

  it('当前地址读：不写单元地址直接读，拿到的是上次访问位置的下一个', () => {
    at24c02Forget('e2p-cur');
    const { sim, m } = e2pBench('e2p-cur');
    e2pWrite(m, e2pW(0b100), 0x40, [0xae]);
    waitTwr(sim);
    expect(e2pRead(m, e2pW(0b100), 0x40, 1), '随机读 0x40 → 0xAE').toEqual([0xae]);
    // 读完后指针在 0x41；当前地址读直接拿 0x41（出厂 FF）
    m.start();
    expect(m.sendByte(e2pW(0b100) | 1)).toBe(true);
    expect(m.recvByte(false)).toBe(0xff);
    m.stop();
  });

  it('写周期约 5ms：写完立刻访问不应答（应答轮询探测的就是这个），等 5ms 后恢复', () => {
    at24c02Forget('e2p-twr');
    const { sim, m } = e2pBench('e2p-twr');
    e2pWrite(m, e2pW(0b100), 0x30, [0x99]);
    // STOP 之后立刻轮询：写盘中，不应答
    m.start();
    expect(m.sendByte(e2pW(0b100)), '写周期内不应答').toBe(false);
    m.stop();
    // 等过 tWR（4608 个机器周期）再轮询：应答了
    waitTwr(sim);
    m.start();
    expect(m.sendByte(e2pW(0b100)), '5ms 后应答恢复').toBe(true);
    m.stop();
    expect(e2pRead(m, e2pW(0b100), 0x30, 1)).toEqual([0x99]);
  });

  it('WP 接 VCC = 写保护：器件地址和单元地址照常应答，数据字节不应答、内容不变', () => {
    at24c02Forget('e2p-wp');
    const { sim, m } = e2pBench('e2p-wp', { wp: true });
    m.start();
    expect(m.sendByte(e2pW(0b100)), '写保护下器件地址仍应答').toBe(true);
    expect(m.sendByte(0x50), '单元地址仍应答').toBe(true);
    expect(m.sendByte(0x66), '数据字节不应答（手册原文）').toBe(false);
    m.stop();
    // 写周期没启动：立刻就能读
    expect(e2pRead(m, e2pW(0b100), 0x50, 1), '内容还是出厂 FF').toEqual([0xff]);
  });

  it('电路重载、重新开始仿真，内容都还在（仿真里的“断电不丢”）；清空按钮恢复出厂 FF', () => {
    at24c02Forget('e2p-load');
    const { sim, doc, m } = e2pBench('e2p-load');
    e2pWrite(m, e2pW(0b100), 0x33, [0x5a]);
    waitTwr(sim);
    // 整份电路重载（界面改参数就是这条路）：设备重建，内容从缓存恢复
    sim.load(doc);
    sim.start(CLK);
    expect(e2pRead(m, e2pW(0b100), 0x33, 1), '重载后还在').toEqual([0x5a]);
    // 重新开始仿真（reset）：内容不动
    sim.start(CLK);
    expect(e2pRead(m, e2pW(0b100), 0x33, 1), '重新开始仿真后还在').toEqual([0x5a]);
    // 清空（元件上的「清空」按钮）
    sim.setControl('e2p-load', 'clear', true);
    expect(e2pRead(m, e2pW(0b100), 0x33, 1), '清空后恢复出厂 FF').toEqual([0xff]);
  });
});

describe('PCF8591 的 I2C 从机行为（Q45）', () => {
  it('地址：A2A1A0=101 → 认 0x9A/0x9B，不认 0x90', () => {
    const { m } = pcfBench('pcf-addr');
    m.start();
    expect(m.sendByte(0x9a), '0x9A 应答').toBe(true);
    m.stop();
    m.start();
    expect(m.sendByte(0x90), '0x90 不应答').toBe(false);
    m.stop();
    m.start();
    expect(m.sendByte(0x9b), '0x9B（读）应答').toBe(true);
    m.stop();
  });

  it('AIN0 = 2.857V → 读数 146；读到的是“上一次转换的结果”（第一个字节扔掉）', () => {
    const { m } = pcfBench('pcf-ad0');
    pcfCtrl(m, 0x00); // 选通道 0
    const bytes = pcfRead(m, 2);
    expect(bytes[0], '开机第一次读是“上一次的结果”（复位值 0）').toBe(0);
    expect(bytes[1], '2.857V / 5V × 255 = 145.7 → 146（calc.py 算的）').toBe(146);
    // 再读一轮：第一个字节就是上一轮采的 128
    expect(pcfRead(m, 1)[0]).toBe(146);
  });

  it('通道切换：ch0=2.857V→146，ch1=1.25V→64', () => {
    const { m } = pcfBench('pcf-ad1');
    pcfCtrl(m, 0x00);
    expect(pcfRead(m, 2)[1]).toBe(146);
    pcfCtrl(m, 0x01); // 切到通道 1
    expect(pcfRead(m, 2)[1], '1.25V / 5V × 255 = 63.75 → 64').toBe(64);
    pcfCtrl(m, 0x00); // 切回来
    expect(pcfRead(m, 2)[1]).toBe(146);
  });

  it('自动增量：控制字节 bit2=1，连读 4 个字节把四路都采一遍', () => {
    const { m } = pcfBench('pcf-auto', true);
    pcfCtrl(m, 0x04); // bit2=自动增量，从通道 0 开始
    const bytes = pcfRead(m, 4);
    expect(bytes, '0（复位残值）→146（ch0）→64（ch1）→191（ch2）').toEqual([0, 146, 64, 191]);
  });

  it('DA：控制字节 bit6=1 后写的数据字节上 AOUT，DA=200 → 3.9216V（脚本算的 200/255×5）', () => {
    const { sim, m } = pcfBench('pcf-da');
    m.start();
    expect(m.sendByte(0x9a)).toBe(true);
    expect(m.sendByte(0x40)).toBe(true); // 允许模拟输出
    expect(m.sendByte(200)).toBe(true);
    m.stop();
    expect(vOf(sim, 'pcf-da.aout')).toBeCloseTo(3.9216, 3);
    // DA=0 → 0V
    m.start();
    expect(m.sendByte(0x9a)).toBe(true);
    expect(m.sendByte(0x40)).toBe(true);
    expect(m.sendByte(0)).toBe(true);
    m.stop();
    expect(vOf(sim, 'pcf-da.aout')).toBeCloseTo(0, 2);
  });

  it('AOUT 带 LED 负载（10kΩ + LED 到地）：DA=255 灯亮（0.298mA > 门限 0.05mA）、DA=127 灯灭', () => {
    const sim = new CircuitSim();
    const parts: PartInst[] = [
      part('stc89c52rc', 'u1'),
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'rp1', { resistance: 10000 }),
      part('resistor', 'rp2', { resistance: 10000 }),
      part('pcf8591', 'p1'),
      part('resistor', 'r1', { resistance: 10000 }),
      part('led', 'led1', { color: 'red' }),
    ];
    sim.load({
      version: 1,
      parts,
      wires: [
        wire('u1.P02', 'rp1.a'),
        wire('v1.vcc', 'rp1.b'),
        wire('u1.P03', 'rp2.a'),
        wire('v1.vcc', 'rp2.b'),
        wire('u1.P02', 'p1.scl'),
        wire('u1.P03', 'p1.sda'),
        wire('v1.vcc', 'p1.vdd'),
        wire('g1.gnd', 'p1.vss'),
        wire('v1.vcc', 'p1.vref'),
        wire('g1.gnd', 'p1.agnd'),
        wire('g1.gnd', 'p1.ext'),
        wire('v1.vcc', 'p1.a2'),
        wire('g1.gnd', 'p1.a1'),
        wire('v1.vcc', 'p1.a0'),
        wire('p1.aout', 'r1.a'),
        wire('r1.b', 'led1.a'),
        wire('led1.k', 'g1.gnd'),
      ],
    });
    sim.start(CLK);
    const m = new I2cMaster(sim);
    const da = (v: number): void => {
      m.start();
      expect(m.sendByte(0x9a)).toBe(true);
      expect(m.sendByte(0x40)).toBe(true);
      expect(m.sendByte(v)).toBe(true);
      m.stop();
    };
    da(255);
    const on = sim.getStates()['led1'].view as { on: boolean };
    expect(on.on, 'DA=255（5V）→ 灯亮').toBe(true);
    da(127);
    const off = sim.getStates()['led1'].view as { on: boolean };
    expect(off.on, 'DA=127（2.49V，负载电流 0.049mA < 门限）→ 灯灭').toBe(false);
    da(128);
    const on2 = sim.getStates()['led1'].view as { on: boolean };
    expect(on2.on, 'DA=128（2.51V）→ 灯亮：呼吸灯的亮灭分界').toBe(true);
  });
});

describe('两颗芯片挂同一条总线（Q45，应用板的实际接法）', () => {
  it('24C02 写盘不影响 PCF8591 通信，两颗各自应答各自的地址', () => {
    at24c02Forget('e2p-bus');
    const sim = new CircuitSim();
    const parts: PartInst[] = [
      part('stc89c52rc', 'u1'),
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'rp1', { resistance: 10000 }),
      part('resistor', 'rp2', { resistance: 10000 }),
      part('at24c02', 'e2p'),
      part('pcf8591', 'pcf'),
      part('resistor', 'da0a', { resistance: 7500 }),
      part('resistor', 'da0b', { resistance: 10000 }),
    ];
    const wires: Wire[] = [
      wire('u1.P02', 'rp1.a'),
      wire('v1.vcc', 'rp1.b'),
      wire('u1.P03', 'rp2.a'),
      wire('v1.vcc', 'rp2.b'),
      wire('u1.P02', 'e2p.scl'),
      wire('u1.P03', 'e2p.sda'),
      wire('u1.P02', 'pcf.scl'),
      wire('u1.P03', 'pcf.sda'),
      wire('v1.vcc', 'e2p.vcc'),
      wire('g1.gnd', 'e2p.gnd'),
      wire('v1.vcc', 'e2p.a2'),
      wire('g1.gnd', 'e2p.a1'),
      wire('g1.gnd', 'e2p.a0'),
      wire('g1.gnd', 'e2p.wp'),
      wire('v1.vcc', 'pcf.vdd'),
      wire('g1.gnd', 'pcf.vss'),
      wire('v1.vcc', 'pcf.a2'),
      wire('g1.gnd', 'pcf.a1'),
      wire('v1.vcc', 'pcf.a0'),
      wire('v1.vcc', 'pcf.vref'),
      wire('g1.gnd', 'pcf.agnd'),
      wire('g1.gnd', 'pcf.ext'),
      wire('v1.vcc', 'da0a.a'),
      wire('da0a.b', 'pcf.ain0'),
      wire('pcf.ain0', 'da0b.a'),
      wire('da0b.b', 'g1.gnd'),
    ];
    sim.load({ version: 1, parts, wires });
    sim.start(CLK);
    const m = new I2cMaster(sim);
    // 24C02（0xA8）写一个字节 → 写盘中
    m.start();
    expect(m.sendByte(0xa8), '24C02 地址应答').toBe(true);
    expect(m.sendByte(0x07)).toBe(true);
    expect(m.sendByte(0x66)).toBe(true);
    m.stop();
    m.start();
    expect(m.sendByte(0xa8), '写盘中不应答').toBe(false);
    m.stop();
    // 写盘期间 PCF8591（0x9A）照常工作
    m.start();
    expect(m.sendByte(0x9a), 'PCF8591 不受 24C02 写盘影响').toBe(true);
    expect(m.sendByte(0x00)).toBe(true);
    m.stop();
    expect(pcfRead(m, 2)[1]).toBe(146);
    // 写盘结束，读回 24C02
    waitTwr(sim);
    m.start();
    expect(m.sendByte(0xa8)).toBe(true);
    expect(m.sendByte(0x07)).toBe(true);
    m.start();
    expect(m.sendByte(0xa9)).toBe(true);
    expect(m.recvByte(false)).toBe(0x66);
    m.stop();
  });
});
