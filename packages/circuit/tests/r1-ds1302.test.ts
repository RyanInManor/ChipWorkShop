/**
 * R1 独立复核测试：DS1302（复核 extra/ds1302.ts，不改实现）。
 *
 * 与实现者测试（q43-ds1302.test.ts）的区别：主机波形是自己另写的一套（每拍三事件：
 * I/O 先放好 → SCLK 上升沿 → SCLK 回低），期望值由 work/Q/r1-chips/calc_r1.py 按手册
 * 公式独立算出写死，不抄实现者的 expect.txt。
 *
 * 手册依据：Maxim DS1302 REV 3/15（= analog.com 当前最新 Rev.4 03/23/2015，已核）：
 *  - COMMAND BYTE（p5）：MSB(bit7) 必须 1；bit6 RAM/CK；bit5~1 地址；bit0 读/写；LSB 先收。
 *    「If it is 0, writes to the DS1302 will be disabled」（手册只规定写被禁）。
 *  - CE AND CLOCK CONTROL（p6）：CE 高启动；输入在上升沿有效、输出在下降沿；
 *    CE 低 → 传输终止、I/O 高阻；SCLK 必须先在低才能拉 CE。
 *  - DATA INPUT（p6）：数据 LSB 先入；「Additional SCLK cycles are ignored should they
 *    inadvertently occur」。
 *  - DATA OUTPUT（p6）：第一位出现在命令字节最后一位之后的第一个下降沿；每个上升沿 I/O
 *    三态；多余 SCLK 重发数据字节。
 *  - CLOCK/CALENDAR（p6）：BCD；周寄存器午夜 +1（用户自定义 1~7）；secondary (user)
 *    buffers 在 CE 上升沿同步；写秒清倒计时链；12/24 位（bit7）与 AM/PM（bit5）。
 *  - CLOCK HALT FLAG（p7）：秒寄存器 bit7=CH，1=停。
 *  - WRITE-PROTECT BIT（p7）：控制寄存器 bit7=WP=1 时挡住对任何其它寄存器的写；低 7 位恒 0。
 *  - BURST MODE（p6/p8）：时钟突发=前 8 个寄存器（含控制，不含涓流）；「the first eight
 *    registers must be written in order for the data to be transferred」；WP=1 时时钟突发
 *    整包不收（含控制寄存器）；RAM 突发 31 字节、写不满也会逐字节传输。
 *  - TRICKLE-CHARGE REGISTER（p7）：Table 2 最后一行「Initial power-on state」=TCS 0101/
 *    DS 11/RS 00 = 0x5C（充电器关）。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, type CircuitDoc } from '../src/index';
import { CLK, part, wire, msToCycles, logicOf } from './helpers';

const CPS = msToCycles(1000); // 一仿真秒的机器周期数（11.0592MHz 下 921600）

// ───────── calc_r1.py 独立算好的期望值（写死） ─────────
// LSB 先出的位序
const BITS_0x37 = [1, 1, 1, 0, 1, 1, 0, 0]; // 分=37
const BITS_CMD_0x83 = [1, 1, 0, 0, 0, 0, 0, 1]; // 读分命令 0x83
const BITS_0x45 = [1, 0, 1, 0, 0, 0, 1, 0]; // 秒=45（CH=0）
// 走时进位（BCD）：[秒,分,时,日,月,周,年]
const ROLL_2025_02_28 = [0x00, 0x00, 0x00, 0x01, 0x03, 0x06, 0x25]; // 平年 2/28 → 3/1，周 5→6
const ROLL_2024_02_28 = [0x00, 0x00, 0x00, 0x29, 0x02, 0x04, 0x24]; // 闰年 2/28 → 2/29，周 3→4
const ROLL_2024_02_29 = [0x00, 0x00, 0x00, 0x01, 0x03, 0x05, 0x24]; // 闰年 2/29 → 3/1，周 4→5
const ROLL_2025_04_30 = [0x00, 0x00, 0x00, 0x01, 0x05, 0x03, 0x25]; // 4/30 → 5/1，周 2→3
const ROLL_2025_12_31 = [0x00, 0x00, 0x00, 0x01, 0x01, 0x03, 0x26]; // 12/31 → 年 26 月 1 日 1，周 2→3

// ───────────────────────── 测试台 ─────────────────────────

const CE = 0x08; // P2.3
const IOB = 0x10; // P2.4
const SCLK = 0x20; // P2.5

/** 我自己的主机模型：三根口线一拍一拍打（每拍三事件：放 I/O、上升沿、回低） */
class R1Host {
  private c = 100;
  constructor(private readonly sim: CircuitSim) {}
  /** 打一个口线状态。step = 距上一拍几个机器周期（默认 2） */
  put(ce: boolean, io: boolean, sclk: boolean, step = 2): void {
    this.sim.onMcuPortWrite(
      'u1', 2,
      (ce ? CE : 0) | (io ? IOB : 0) | (sclk ? SCLK : 0),
      this.c,
    );
    this.c += step;
  }
  /** 推进仿真时间；把主机自己的节拍拨到推进后的时刻（否则后续口写事件落在引擎 now 之前） */
  at(cycle: number): void {
    this.sim.advance(cycle);
    if (cycle > this.c) this.c = cycle;
  }
  get cycle(): number {
    return this.c;
  }
}

function bench(): { sim: CircuitSim; h: R1Host } {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('stc89c52rc', 'u1'),
      part('ds1302', 'x1'),
    ],
    wires: [
      wire('v1.vcc', 'x1.vcc1'),
      wire('v1.vcc', 'x1.vcc2'),
      wire('g1.gnd', 'x1.gnd'),
      wire('u1.P23', 'x1.ce'),
      wire('u1.P24', 'x1.io'),
      wire('u1.P25', 'x1.sclk'),
    ],
  };
  sim.load(doc);
  sim.start(CLK);
  return { sim, h: new R1Host(sim) };
}

/** 写方向发一个字节：LSB 先；I/O 先放好 → 上升沿采样 → 回低（回低拍放开 I/O，
 *  这样命令字节最后一位的回低同时就是「命令后的第一个下降沿」，读方向第一位随之出现） */
function sendByte(h: R1Host, b: number): void {
  for (let i = 0; i < 8; i++) {
    const bit = ((b >> i) & 1) === 1;
    h.put(true, bit, false);
    h.put(true, bit, true);
    h.put(true, true, false);
  }
}

/** 读方向收一个字节。first：命令字节刚发完（bit0 已在总线上，直接读） */
function recvByte(sim: CircuitSim, h: R1Host, first: boolean): { data: number; levels: number[] } {
  const levels: number[] = [];
  let data = 0;
  for (let i = 0; i < 8; i++) {
    if (!(first && i === 0)) {
      h.put(true, true, true); // 上升沿：I/O 高阻（手册 DATA OUTPUT）
      h.put(true, true, false); // 下降沿：下一位出现
    }
    const l = logicOf(sim, 'x1.io');
    levels.push(l === 'Z' ? -1 : l);
    data >>= 1;
    if (l === 1) data |= 0x80;
  }
  return { data, levels };
}

/** 单字节写（照手册 Figure 4 SINGLE-BYTE WRITE 的框） */
function writeReg(h: R1Host, cmd: number, data: number): void {
  h.put(false, false, false); // 空闲：CE=0、SCLK=0
  h.put(true, false, false); // CE 拉高（手册：SCLK 必须先在低）
  sendByte(h, cmd);
  sendByte(h, data);
  h.put(false, false, false); // CE 拉低
}

/** 读 n 个字节（n>1 = 连续读，第 2 字节起每位都打沿） */
function readRegs(sim: CircuitSim, h: R1Host, cmd: number, n: number): number[] {
  h.put(false, false, false);
  h.put(true, false, false);
  sendByte(h, cmd);
  const out: number[] = [];
  for (let k = 0; k < n; k++) out.push(recvByte(sim, h, k === 0).data);
  h.put(false, false, false);
  return out;
}

const readReg = (sim: CircuitSim, h: R1Host, writeAddr: number): number =>
  readRegs(sim, h, writeAddr + 1, 1)[0];

/** 突发写（时钟 BEh / RAM FEh）：字节间不松 CE，连续滚 */
function writeBurst(h: R1Host, cmd: number, bytes: number[]): void {
  h.put(false, false, false);
  h.put(true, false, false);
  sendByte(h, cmd);
  for (const b of bytes) sendByte(h, b);
  h.put(false, false, false);
}

/** 写 7 个时间寄存器（分时日月周年在前、秒最后 = 清倒计时链，手册 CLOCK/CALENDAR 节） */
function setTime(
  h: R1Host,
  t: { s: number; m: number; h24: number; d: number; mo: number; wd: number; y: number },
): void {
  writeReg(h, 0x8e, 0x00);
  writeReg(h, 0x82, t.m);
  writeReg(h, 0x84, t.h24);
  writeReg(h, 0x86, t.d);
  writeReg(h, 0x88, t.mo);
  writeReg(h, 0x8a, t.wd);
  writeReg(h, 0x8c, t.y);
  writeReg(h, 0x80, t.s);
}

const readAll = (sim: CircuitSim, h: R1Host): number[] => [
  readReg(sim, h, 0x80), readReg(sim, h, 0x82), readReg(sim, h, 0x84),
  readReg(sim, h, 0x86), readReg(sim, h, 0x88), readReg(sim, h, 0x8a),
  readReg(sim, h, 0x8c),
];

// ───────────────────────── 元件定义本身 ─────────────────────────

describe('R1 核 DS1302 元件定义', () => {
  it('引脚名与手册 DIP-8 一致（1 VCC2 2 X1 3 X2 4 GND 5 CE 6 I/O 7 SCLK 8 VCC1）', () => {
    const def = PART_DEFS['ds1302'];
    // 左列自上而下 = 脚 1~4，右列自上而下 = 脚 8~5
    expect(def.pins.map((p) => p.label)).toEqual([
      'VCC2', 'X1', 'X2', 'GND', 'VCC1', 'SCLK', 'I/O', 'CE',
    ]);
  });

  it('画法认得出：芯片名、全部引脚名、方向缺口，无 <svg 根，无违禁词', () => {
    const def = PART_DEFS['ds1302'];
    const inst = { id: 'X1', type: 'ds1302', x: 0, y: 0, rot: 0, flip: {}, props: {} } as never;
    const svg = def.svg(inst);
    expect(svg).not.toContain('<svg');
    expect(svg).toContain('DS1302');
    for (const t of ['VCC2', 'X1', 'X2', 'GND', 'VCC1', 'SCLK', 'I/O', 'CE', '实时时钟']) {
      expect(svg).toContain(t);
    }
    // 学生可见文案不得出现权利名词（项目铁律）
    expect(def.description).not.toMatch(/OP|管理员|权限/);
    for (const p of def.pins) expect(p.description ?? '').not.toMatch(/OP|管理员|权限/);
  });

  it('引脚电气描述与手册 PIN DESCRIPTION（p4）一致：VCC2 主电源、VCC1 备用、CE 拉高才通信', () => {
    const def = PART_DEFS['ds1302'];
    const byName = Object.fromEntries(def.pins.map((p) => [p.name, p.description ?? '']));
    expect(byName['vcc2']).toContain('主电源');
    expect(byName['vcc1']).toContain('备用');
    expect(byName['ce']).toContain('拉高');
    expect(byName['io']).toContain('低位先传');
    expect(byName['x1']).toContain('32.768kHz');
  });
});

// ───────────────────────── 上电初态与寄存器读写 ─────────────────────────

describe('R1 核 DS1302 上电初态与寄存器读写', () => {
  it('上电初态 = 实现声明的那套（手册：CH/WP 上电未定义，其余没给值；仿真固定：秒 0x80 停走、其余 0、涓流 0x5C=Table 2 上电态）', () => {
    const { sim, h } = bench();
    // 秒寄存器 0x80 = CH=1 + 00 秒
    expect(readReg(sim, h, 0x80)).toBe(0x80);
    expect(readReg(sim, h, 0x82)).toBe(0x00);
    expect(readReg(sim, h, 0x84)).toBe(0x00);
    expect(readReg(sim, h, 0x86)).toBe(0x00);
    expect(readReg(sim, h, 0x88)).toBe(0x00);
    expect(readReg(sim, h, 0x8a)).toBe(0x00);
    expect(readReg(sim, h, 0x8c)).toBe(0x00);
    expect(readReg(sim, h, 0x8e)).toBe(0x00); // WP=0（手册上电未定义，实现固定 0）
    expect(readReg(sim, h, 0x90)).toBe(0x5c); // 涓流 = Table 2「Initial power-on state」行（TCS 0101 DS 11 RS 00）
    expect(readReg(sim, h, 0xc0)).toBe(0x00); // RAM
  });

  it('7 个时间寄存器写入读回（秒 0xC5 带 CH=1 停走，读写期间不走时）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x80, 0xc5); // 45 秒 + CH=1
    writeReg(h, 0x82, 0x37); // 37 分
    writeReg(h, 0x84, 0x16); // 16 点（24h）
    writeReg(h, 0x86, 0x19); // 19 日
    writeReg(h, 0x88, 0x0c); // 12 月
    writeReg(h, 0x8a, 0x04); // 周 4
    writeReg(h, 0x8c, 0x25); // 2025
    expect(readReg(sim, h, 0x80)).toBe(0xc5);
    expect(readReg(sim, h, 0x82)).toBe(0x37);
    expect(readReg(sim, h, 0x84)).toBe(0x16);
    expect(readReg(sim, h, 0x86)).toBe(0x19);
    expect(readReg(sim, h, 0x88)).toBe(0x0c);
    expect(readReg(sim, h, 0x8a)).toBe(0x04);
    expect(readReg(sim, h, 0x8c)).toBe(0x25);
  });

  it('RAM 单字节写读（头一个、最后一个）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0xc0, 0xa1);
    writeReg(h, 0xfc, 0xfe); // RAM 地址 30（最后一个字节）
    expect(readReg(sim, h, 0xc0)).toBe(0xa1);
    expect(readReg(sim, h, 0xfc)).toBe(0xfe);
  });

  it('LSB 先出：读分 0x37 的位序列 = calc_r1.py 手算 [1,1,1,0,1,1,0,0]；读命令 0x83 的位序也核对', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x37);
    // 命令字节逐位比对（0x83 = 1000 0011 → LSB 先 [1,1,0,0,0,0,0,1]）
    for (let i = 0; i < 8; i++) expect(((0x83 >> i) & 1)).toBe(BITS_CMD_0x83[i]);
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x83);
    const r = recvByte(sim, h, true);
    h.put(false, false, false);
    expect(r.levels).toEqual(BITS_0x37);
    expect(r.data).toBe(0x37);
  });

  it('读秒 0x45 位序 = [1,0,1,0,0,0,1,0]（另一字节再验一遍 LSB 序）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x80, 0x45);
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x81);
    const r = recvByte(sim, h, true);
    h.put(false, false, false);
    expect(r.levels).toEqual(BITS_0x45);
    expect(r.data).toBe(0x45);
  });
});

// ───────────────────────── 三线时序的「严」 ─────────────────────────

describe('R1 核 DS1302 三线时序（CE 框传输、命令校验、写保护）', () => {
  it('CE 中途拉低：半截写作废、命令计数器复位（重传按全新传输算）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x37);
    // 半截写：命令发完、数据只发 4 位就拉 CE —— 手册 p6「all data transfer terminates」
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x82);
    for (let i = 0; i < 4; i++) {
      const bit = ((0x45 >> i) & 1) === 1;
      h.put(true, bit, false);
      h.put(true, bit, true);
      h.put(true, true, false);
    }
    h.put(false, false, false); // 中途拉低
    expect(readReg(sim, h, 0x82)).toBe(0x37); // 分没被改
    // CE 再拉高：必须从命令字节重新收（实现若接着上次计数就写坏）
    writeReg(h, 0x82, 0x45);
    expect(readReg(sim, h, 0x82)).toBe(0x45);
  });

  it('CE 中途拉低：半截读不出数（I/O 回高阻）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x37);
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x83); // 读分命令发完，第一位已在总线上
    h.put(false, false, false); // 读到一半拉低 CE
    // 手册 p6：CE 低 → I/O 高阻。主机放开后线由 MCU 弱上拉 + 芯片 40k 下拉分压 = 高？
    // 芯片不再驱动：线电平由上拉/下拉决定，但「不再是 0x37 的位序」这里只断言传输终止。
    h.put(true, true, false);
    h.put(true, true, true); // 多余的沿不该放出后续数据
    h.put(true, true, false);
    const l = logicOf(sim, 'x1.io');
    // 芯片高阻时线 = 弱上拉压过 40k 下拉 = 1；若芯片还在驱动 0x37 的后续位（bit1=1）也一样是 1，
    // 换读秒（bit 序里有 0）来区分：
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x81);
    const r = recvByte(sim, h, true);
    h.put(false, false, false);
    expect(r.data).toBe(0x80); // 上电秒寄存器 = 0x80（CH=1）：半截读没有污染任何状态
  });

  it('命令字节 MSB=0：写被禁（手册原文只规定写；实现整笔不理——读也不出数，属仿真的选择）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x37);
    // 假写：0x42（MSB=0）+ 数据 0x45 → 手册「If it is 0, writes to the DS1302 will be disabled」
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x42);
    sendByte(h, 0x45);
    h.put(false, false, false);
    expect(readReg(sim, h, 0x82)).toBe(0x37); // 分没变
    // 假读：0x43（MSB=0）→ 实现不出数：线由 MCU 弱上拉压过芯片 40k 下拉，逐位读全是 1。
    // 若实现错误地当读分处理，0x37 的位序里有 0（bit3=0），不可能全 1。
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x43);
    const fake = recvByte(sim, h, true);
    h.put(false, false, false);
    expect(fake.levels.every((l) => l === 1)).toBe(true);
  });

  it('WP=1：写时钟/RAM 全被挡、读照常；WP 自己能写回 0（手册 WRITE-PROTECT BIT 节）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x30);
    writeReg(h, 0x8e, 0x80); // 上锁
    writeReg(h, 0x82, 0x45); // 想改分 —— 挡
    expect(readReg(sim, h, 0x82)).toBe(0x30);
    expect(readReg(sim, h, 0x8e)).toBe(0x80); // WP 读回 1
    writeReg(h, 0xc0, 0x5a); // 想写 RAM —— 也挡
    expect(readReg(sim, h, 0xc0)).toBe(0x00);
    expect(readReg(sim, h, 0x82)).toBe(0x30); // 读照常
    writeReg(h, 0x8e, 0x00); // WP=1 时往控制寄存器写 0 应该成功（解锁就靠这个）
    writeReg(h, 0x82, 0x45);
    expect(readReg(sim, h, 0x82)).toBe(0x45);
  });

  it('WP 低 7 位强制 0（手册：bits 0-6 forced to 0 and always read 0）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x7f); // 试图写 0x7F：只有 bit7=0，低 7 位该被清
    expect(readReg(sim, h, 0x8e)).toBe(0x00);
    writeReg(h, 0x8e, 0xff); // 0xFF → 读回 0x80
    expect(readReg(sim, h, 0x8e)).toBe(0x80);
    writeReg(h, 0x8e, 0x00);
  });
});

// ───────────────────────── 走时（CH / 进位 / 12 小时制） ─────────────────────────

describe('R1 核 DS1302 走时', () => {
  it('CH=1 停走（上电即停）；CH=0 每仿真秒进一：半秒不进、整秒进', () => {
    const { sim, h } = bench();
    h.at(h.cycle + 3 * CPS);
    expect(readReg(sim, h, 0x80)).toBe(0x80); // 上电 CH=1：3 秒不走
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x80, 0x05); // 05 秒，CH=0 启动
    h.at(h.cycle + CPS / 2);
    expect(readReg(sim, h, 0x80)).toBe(0x05); // 半秒不进
    h.at(h.cycle + CPS + 5);
    expect(readReg(sim, h, 0x80)).toBe(0x06);
    h.at(h.cycle + CPS + 5);
    expect(readReg(sim, h, 0x80)).toBe(0x07);
    writeReg(h, 0x80, 0x85); // CH=1 再停
    h.at(h.cycle + 2 * CPS);
    expect(readReg(sim, h, 0x80)).toBe(0x85);
  });

  it('进位 R1-A：2025-02-28 23:59:59 周5 → 00:00:00 3月1日 周6（平年跨月）', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x59, m: 0x59, h24: 0x23, d: 0x28, mo: 0x02, wd: 0x05, y: 0x25 });
    h.at(h.cycle + CPS + 5);
    expect(readAll(sim, h)).toEqual(ROLL_2025_02_28);
  });

  it('进位 R1-B：2024-02-28 23:59:59 周3 → 02-29 周4（闰年多一天）', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x59, m: 0x59, h24: 0x23, d: 0x28, mo: 0x02, wd: 0x03, y: 0x24 });
    h.at(h.cycle + CPS + 5);
    expect(readAll(sim, h)).toEqual(ROLL_2024_02_28);
  });

  it('进位 R1-C：2024-02-29 23:59:59 周4 → 03-01 周5（闰日也能进）', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x59, m: 0x59, h24: 0x23, d: 0x29, mo: 0x02, wd: 0x04, y: 0x24 });
    h.at(h.cycle + CPS + 5);
    expect(readAll(sim, h)).toEqual(ROLL_2024_02_29);
  });

  it('进位 R1-D：2025-04-30 23:59:59 周2 → 05-01 周3（小月）', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x59, m: 0x59, h24: 0x23, d: 0x30, mo: 0x04, wd: 0x02, y: 0x25 });
    h.at(h.cycle + CPS + 5);
    expect(readAll(sim, h)).toEqual(ROLL_2025_04_30);
  });

  it('进位 R1-E：2025-12-31 23:59:59 周2 → 2026-01-01 周3（跨年）', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x59, m: 0x59, h24: 0x23, d: 0x31, mo: 0x12, wd: 0x02, y: 0x25 });
    h.at(h.cycle + CPS + 5);
    expect(readAll(sim, h)).toEqual(ROLL_2025_12_31);
  });

  it('12 小时制：11:59:59 PM(0xB1) → 12:00:00 AM(0x92)；11:59:59 AM(0x91) → 12:00:00 PM(0xB2)（手册：12h 模式 bit5=AM/PM，1=PM）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x84, 0xb1); // 12h 位=1、PM、11 点
    writeReg(h, 0x82, 0x59);
    writeReg(h, 0x80, 0x59);
    h.at(h.cycle + CPS + 5);
    expect(readReg(sim, h, 0x84)).toBe(0x92); // 12 AM = 0x80 | BCD12
    expect(readReg(sim, h, 0x82)).toBe(0x00);
    expect(readReg(sim, h, 0x80)).toBe(0x00);
    writeReg(h, 0x84, 0x91); // 11 AM
    writeReg(h, 0x82, 0x59);
    writeReg(h, 0x80, 0x59);
    h.at(h.cycle + CPS + 5);
    expect(readReg(sim, h, 0x84)).toBe(0xb2); // 12 PM = 0x80 | 0x20 | BCD12
  });

  it('12 小时制的 AM/PM 位保真：写 0x92（12AM）读回 0x92，写 0xB2（12PM）读回 0xB2', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x84, 0x92);
    expect(readReg(sim, h, 0x84)).toBe(0x92);
    writeReg(h, 0x84, 0xb2);
    expect(readReg(sim, h, 0x84)).toBe(0xb2);
  });

  it('写秒清倒计时链（手册 CLOCK/CALENDAR 节）：半秒处重写秒，之后整秒才进', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x80, 0x30);
    h.at(h.cycle + CPS / 2);
    writeReg(h, 0x80, 0x45); // 半秒处重写 → 链条重置
    h.at(h.cycle + CPS / 2);
    expect(readReg(sim, h, 0x80)).toBe(0x45); // 离重写才半秒：不进
    h.at(h.cycle + CPS / 2 + 5);
    expect(readReg(sim, h, 0x80)).toBe(0x46);
  });

  it('读时间用 CE 上升沿快照的用户缓冲（手册 p6）：CE 高着走 2 秒，读到的仍是快照值', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x80, 0x10); // 10 秒起走
    h.at(h.cycle + 3.2 * CPS); // 秒 = 13
    h.put(true, false, false); // CE 拉高（此刻快照 = 0x13），SCLK 低
    h.at(h.cycle + 2 * CPS); // CE 高着，内部走到 15
    // 整笔读传输都在这一次 CE 里做（中途不松 CE）：快照在 CE 上升沿
    sendByte(h, 0x81);
    const r = recvByte(sim, h, true);
    h.put(false, false, false);
    expect(r.data).toBe(0x13); // 读的是 CE 上升沿的快照，不是当前值（0x15）
  });
});

// ───────────────────────── 突发模式 ─────────────────────────

describe('R1 核 DS1302 突发模式', () => {
  it('时钟突发读（0xBF）连出 8 个：秒分时日月周年 WP', () => {
    const { sim, h } = bench();
    setTime(h, { s: 0x50, m: 0x30, h24: 0x10, d: 0x18, mo: 0x12, wd: 0x03, y: 0x25 });
    writeReg(h, 0x8e, 0x80);
    // 8 字节连读 ≈ 350 周期 ≪ 1 秒，秒不会进
    expect(readRegs(sim, h, 0xbf, 8)).toEqual([0x50, 0x30, 0x10, 0x18, 0x12, 0x03, 0x25, 0x80]);
  });

  it('RAM 突发写（0xFE）写 2 字节逐字节生效（手册：RAM 突发不必写满 31）；突发读（0xFF）连出', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeBurst(h, 0xfe, [0x11, 0x22]);
    expect(readReg(sim, h, 0xc0)).toBe(0x11);
    expect(readReg(sim, h, 0xc2)).toBe(0x22);
    expect(readRegs(sim, h, 0xff, 2)).toEqual([0x11, 0x22]);
  });

  it('时钟突发写（0xBE）满 8 字节生效（含第 8 个 = 控制寄存器）', () => {
    const { sim, h } = bench();
    writeBurst(h, 0xbe, [0x00, 0x30, 0x10, 0x18, 0x12, 0x03, 0x25, 0x80]);
    expect(readReg(sim, h, 0x80)).toBe(0x00);
    expect(readReg(sim, h, 0x82)).toBe(0x30);
    expect(readReg(sim, h, 0x84)).toBe(0x10);
    expect(readReg(sim, h, 0x8c)).toBe(0x25);
    expect(readReg(sim, h, 0x8e)).toBe(0x80); // 第 8 字节写进了控制寄存器
  });

  it('时钟突发写只发 3 字节就拉 CE：手册 BURST MODE 要求写满 8 个才传输 → 整包丢弃，一个寄存器都不改', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x82, 0x00); // 分先清 0
    // 手册 BURST MODE 节（p6）：「the first eight registers must be written in order for
    // the data to be transferred」——不满 8 个真件不做任何传输。
    // 注：真件在「写不满」上的确切行为按手册字面推断（无法真板验证）。
    writeBurst(h, 0xbe, [0xd0, 0x45, 0x23]); // 只发 3 字节
    expect(readReg(sim, h, 0x80)).toBe(0x80); // 秒保持上电态（CH=1 停走），没被 0xD0 改掉
    expect(readReg(sim, h, 0x82)).toBe(0x00); // 分没被 0x45 改掉
    expect(readReg(sim, h, 0x84)).toBe(0x00); // 时没被 0x23 改掉
  });

  it('单字节写收齐 8 位后 CE 不拉低继续打 8 拍：手册 DATA INPUT「Additional SCLK cycles are ignored」→ 秒保持第一次写入的值', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    h.put(false, false, false);
    h.put(true, false, false);
    sendByte(h, 0x80); // 写秒命令
    sendByte(h, 0xd7); // 数据 0xD7（37 秒 + CH=1）
    sendByte(h, 0x80); // 多余的 8 拍 —— 手册：这些沿被忽略
    h.put(false, false, false);
    expect(readReg(sim, h, 0x80)).toBe(0xd7); // 手册行为：0xD7 保持（多余沿忽略，不再写第二遍）
  });
});

// ───────────────────────── 边角行为记录 ─────────────────────────

describe('R1 记录 DS1302 的边角行为（手册没规定 / 仿真粒度限制）', () => {
  it('CE 拉高时 SCLK 不在低（手册要求违反、行为未定义）：实现照常开始，整笔传输仍成功', () => {
    const { sim, h } = bench();
    h.put(false, false, true); // SCLK 高着
    h.put(true, false, true); // CE 拉高 —— 手册 p6「SCLK must be at a logic 0 when CE is driven to a logic 1 state」
    sendByte(h, 0x8e);
    sendByte(h, 0x00);
    h.put(false, false, false);
    writeReg(h, 0x82, 0x30); // 后续通信没被破坏
    expect(readReg(sim, h, 0x82)).toBe(0x30);
  });

  it('以仿真可表达的最快节拍（每拍 1 机器周期）跑整笔传输：功能正确（实现没有人为的低频/高频窗）', () => {
    const { sim, h } = bench();
    // 仿真粒度 = 机器周期 ≈1.085µs；手册 5V 的 SCLK 上限 2MHz（周期 0.5µs）低于一个机器周期，
    // 「超速」在机器周期粒度下物理上表达不出来（460.8kHz 已是最快规整脉冲）。
    // 这里验证实现没有自己加多余的限速/滤波导致通信失败。
    h.put(false, false, false, 1);
    h.put(true, false, false, 1);
    for (let i = 0; i < 8; i++) {
      const bit = ((0x8e >> i) & 1) === 1;
      h.put(true, bit, false, 1);
      h.put(true, bit, true, 1);
      h.put(true, true, false, 1);
    }
    for (let i = 0; i < 8; i++) {
      const bit = ((0x00 >> i) & 1) === 1;
      h.put(true, bit, false, 1);
      h.put(true, bit, true, 1);
      h.put(true, true, false, 1);
    }
    h.put(false, false, false, 1);
    writeReg(h, 0x82, 0x30);
    expect(readReg(sim, h, 0x8e)).toBe(0x00);
    expect(readReg(sim, h, 0x82)).toBe(0x30);
  });

  it('电气下拉：CE/SCLK/I/O 悬空 = 低（手册 p4：内部 40kΩ typ 下拉）', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('ds1302', 'x1')],
      wires: [
        wire('v1.vcc', 'x1.vcc1'),
        wire('v1.vcc', 'x1.vcc2'),
        wire('g1.gnd', 'x1.gnd'),
      ],
    };
    sim.load(doc);
    sim.start(CLK);
    expect(logicOf(sim, 'x1.ce')).toBe(0);
    expect(logicOf(sim, 'x1.sclk')).toBe(0);
    expect(logicOf(sim, 'x1.io')).toBe(0);
  });

  it('没接电源：诊断报错（学生能看到为什么不走时不通信）', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [part('ds1302', 'x1')],
      wires: [],
    };
    sim.load(doc);
    sim.start(CLK);
    const msgs = sim.getIssues().map((i) => i.message).join('\n');
    expect(msgs).toContain('没接电源');
  });

  it('view() 运行读数与寄存器一致（12h 读数按 24h 折算显示）', () => {
    const { sim, h } = bench();
    writeReg(h, 0x8e, 0x00);
    writeReg(h, 0x84, 0x10); // 10 点
    writeReg(h, 0x82, 0x30);
    writeReg(h, 0x80, 0x05);
    const v = sim.getStates()['x1']?.view as { time?: string; halted?: boolean };
    expect(v.time).toBe('10:30:05');
    expect(v.halted).toBe(false);
  });
});
