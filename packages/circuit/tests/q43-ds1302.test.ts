/**
 * Q43：DS1302 实时时钟（三线串行，走元件插座 parts/extra/ds1302.ts）。
 *
 * 行为依据 DS1302 官方数据手册（Maxim REV 3/15，analog.com，本地存档 work/Q/q43-ds1302/datasheet/ds1302.pdf）：
 *  - 寄存器地址表（Table 3，p9）：秒 80h/81h、分 82h/83h、时 84h/85h、日 86h/87h、月 88h/89h、
 *    周 8Ah/8Bh、年 8Ch/8Dh、写保护 8Eh/8Fh、涓流 90h/91h、时钟突发 BEh/BFh、RAM C0h~FDh、RAM 突发 FEh/FFh。
 *  - LSB 先传（COMMAND BYTE / DATA INPUT / DATA OUTPUT 节，p5~6）；写数据上升沿采样、
 *    读数据下降沿输出，第一位出现在命令字节最后一位之后的第一个下降沿（DATA OUTPUT 节）。
 *  - CH（秒寄存器 bit7）=1 停走（CLOCK HALT FLAG 节，p7）；WP（控制寄存器 bit7）=1 写不进（WRITE-PROTECT 节）；
 *    12/24 小时制与时寄存器 bit7/bit5（CLOCK/CALENDAR 节，p6）；BCD 存储；大小月 + 闰年自动进位（p2/p6）。
 *
 * 期望值全部由 work/Q/q43-ds1302/calc.py 算好写死（expect.txt），测试里不现算。
 * 测试台：单片机 u1 的 P2.3/P2.4/P2.5 接 DS1302 的 CE/I/O/SCLK（和木西应用板同一接法），
 * 用 onMcuPortWrite 一拍一拍打出口线电平，从 x1.io 上读电平。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, type CircuitDoc } from '../src/index';
import { CLK, part, wire, msToCycles, logicOf } from './helpers';

/** 一秒 = clockHz/12 个机器周期（11.0592MHz 下 921600） */
const CPS = msToCycles(1000);

// calc.py 算好的期望位序（LSB 先）
const BITS_WRITE_SEC = [0, 0, 0, 0, 0, 0, 0, 1]; // 命令 0x80：写秒
const BITS_READ_SEC = [1, 0, 0, 0, 0, 0, 0, 1]; // 命令 0x81：读秒
const BITS_DATA_0x50 = [0, 0, 0, 0, 1, 0, 1, 0]; // 数据 0x50（50 秒 BCD）
const BITS_DATA_0x30 = [0, 0, 0, 0, 1, 1, 0, 0]; // 数据 0x30（30 分 BCD）
const BITS_DATA_0xAA = [0, 1, 0, 1, 0, 1, 0, 1]; // 数据 0xAA

// 例程 1 的起始时间（2024-12-18 周3 10:30:50，写保护 0x80）
const EX1_INIT = [0x50, 0x30, 0x10, 0x18, 0x12, 0x03, 0x24, 0x80];
// 各进位场景的寄存器写入值与期望值（calc.py 的 A~F 行）
const A_SET = { sec: 0x58, min: 0x59, hr: 0x23, date: 0x01, mon: 0x01, day: 0x01, yr: 0x00 };
const A_AFTER2 = [0x00, 0x00, 0x00, 0x02, 0x01, 0x02, 0x00]; // 00:00:00，日+1 周+1
const B_SET = { sec: 0x59, min: 0x59, hr: 0x23, date: 0x30, mon: 0x04, day: 0x01, yr: 0x01 };
const B_AFTER1 = [0x00, 0x00, 0x00, 0x01, 0x05, 0x02, 0x01]; // 4/30 → 5/1
const C_SET = { sec: 0x59, min: 0x59, hr: 0x23, date: 0x28, mon: 0x02, day: 0x03, yr: 0x01 };
const C_AFTER1 = [0x00, 0x00, 0x00, 0x01, 0x03, 0x04, 0x01]; // 平年 2/28 → 3/1
const D_SET = { sec: 0x59, min: 0x59, hr: 0x23, date: 0x28, mon: 0x02, day: 0x06, yr: 0x04 };
const D_AFTER1 = [0x00, 0x00, 0x00, 0x29, 0x02, 0x07, 0x04]; // 闰年 2/28 → 2/29
const D29_SET = { sec: 0x59, min: 0x59, hr: 0x23, date: 0x29, mon: 0x02, day: 0x06, yr: 0x04 };
const D29_AFTER1 = [0x00, 0x00, 0x00, 0x01, 0x03, 0x07, 0x04]; // 闰年 2/29 → 3/1
const E_SET = { sec: 0x59, min: 0x59, hr: 0x23, date: 0x31, mon: 0x12, day: 0x05, yr: 0x99 };
const E_AFTER1 = [0x00, 0x00, 0x00, 0x01, 0x01, 0x06, 0x00]; // 2099 → 2100（年 00）

// ───────────────────────── 测试台：口线敲三线时序 ─────────────────────────

const CE = 0x08; // P2.3
const IOB = 0x10; // P2.4
const SCLK = 0x20; // P2.5

function bench(): {
  sim: CircuitSim;
  wr: (latch: number) => void;
  cyc: () => number;
  adv: (target: number) => void;
} {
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
  let c = 100;
  const wr = (latch: number): void => {
    sim.onMcuPortWrite('u1', 2, latch, c);
    c += 2; // 每拍隔 2 个机器周期，让引擎把两次电平都解到
  };
  // 推进仿真时间，并把测试台自己的周期计数一起拨到推进后的时刻：
  // 不拨的话，后面 wr 发的口线电平周期会落在引擎 now 之前，定时事件就再也 pump 不到
  const adv = (target: number): void => {
    sim.advance(target);
    if (target > c) c = target;
  };
  return { sim, wr, cyc: () => c, adv };
}

const lv = (ce: boolean, io: boolean, sclk: boolean): number =>
  (ce ? CE : 0) | (io ? IOB : 0) | (sclk ? SCLK : 0);

/** 发一个字节（低位先；上升沿采样） */
function sendByte(wr: (l: number) => void, b: number): void {
  for (let i = 0; i < 8; i++) {
    const bit = (b >> i) & 1;
    wr(lv(true, bit === 1, false));
    wr(lv(true, bit === 1, true));
  }
  wr(lv(true, false, false)); // SCLK 回低（读的时候这一下让芯片放出第一位）
}

/** 写一个寄存器：照课程 DS1302WrReg 的思路（CE 拉高 → 地址 → 数据 → CE 拉低） */
function writeReg(sim: CircuitSim, wr: (l: number) => void, addr: number, data: number): void {
  wr(lv(false, false, false)); // SCLK=0、CE=0：接口复位
  wr(lv(true, false, false)); // CE 拉高开始（手册：SCLK 必须先在低）
  sendByte(wr, addr);
  sendByte(wr, data);
  wr(lv(false, false, false)); // CE 拉低，传输结束
  void sim;
}

/** 读数据阶段的 8 位。first = 这是传输里的第一个字节：它的第 0 位已经在总线上
 *  （命令字节最后一下下降沿放的），不用再打沿；后面的每个字节（连续读）位 0 要先打
 *  「上升+下降」一下才出来（手册：位在下降沿输出）。返回 { data, levels }：levels 是逐位抓到的电平。 */
function readBits(sim: CircuitSim, wr: (l: number) => void, first: boolean): { data: number; levels: number[] } {
  const levels: number[] = [];
  let data = 0;
  for (let i = 0; i < 8; i++) {
    if (first && i === 0) {
      // 第一位已经在总线上（命令字节最后一下下降沿放的）：先把单片机的 I/O 松开
      // （写 1 = 只留内部上拉），不打沿，再读——不然读到的是单片机自己驱动的残影
      wr(lv(true, true, false));
    } else {
      wr(lv(true, true, true)); // 上升沿：芯片松手（高阻）
      wr(lv(true, true, false)); // 下降沿：下一位放到 I/O 上
    }
    const l = logicOf(sim, 'x1.io');
    levels.push(l === 'Z' ? -1 : l);
    data >>= 1;
    if (l === 1) data |= 0x80;
  }
  return { data, levels };
}

function readReg(sim: CircuitSim, wr: (l: number) => void, addr: number): number {
  wr(lv(false, false, false));
  wr(lv(true, false, false));
  sendByte(wr, addr);
  const { data } = readBits(sim, wr, true);
  wr(lv(false, false, false));
  return data;
}

/** 突发读 n 个字节（时钟突发 BFh / RAM 突发 FFh）：字节之间连续滚，第 2 个字节起每位都打沿 */
function readBurst(sim: CircuitSim, wr: (l: number) => void, cmd: number, n: number): number[] {
  wr(lv(false, false, false));
  wr(lv(true, false, false));
  sendByte(wr, cmd);
  const out: number[] = [];
  for (let k = 0; k < n; k++) out.push(readBits(sim, wr, k === 0).data);
  wr(lv(false, false, false));
  return out;
}

/** 照例程 1 写入初始时间（先解锁 WP，再写 7 个寄存器，秒最后写，再上锁） */
function writeEx1(sim: CircuitSim, wr: (l: number) => void): void {
  writeReg(sim, wr, 0x8e, 0x00);
  writeReg(sim, wr, 0x82, EX1_INIT[1]);
  writeReg(sim, wr, 0x84, EX1_INIT[2]);
  writeReg(sim, wr, 0x86, EX1_INIT[3]);
  writeReg(sim, wr, 0x88, EX1_INIT[4]);
  writeReg(sim, wr, 0x8a, EX1_INIT[5]);
  writeReg(sim, wr, 0x8c, EX1_INIT[6]);
  writeReg(sim, wr, 0x80, EX1_INIT[0]);
  writeReg(sim, wr, 0x8e, 0x80);
}

/** 写一组进位场景的时间（分时日月周年在前、秒最后写 = 清倒计时链），返回写完后的时刻 */
function writeScenario(
  sim: CircuitSim,
  wr: (l: number) => void,
  s: { sec: number; min: number; hr: number; date: number; mon: number; day: number; yr: number },
): void {
  writeReg(sim, wr, 0x8e, 0x00);
  writeReg(sim, wr, 0x82, s.min);
  writeReg(sim, wr, 0x84, s.hr);
  writeReg(sim, wr, 0x86, s.date);
  writeReg(sim, wr, 0x88, s.mon);
  writeReg(sim, wr, 0x8a, s.day);
  writeReg(sim, wr, 0x8c, s.yr);
  writeReg(sim, wr, 0x80, s.sec);
}

// ───────────────────────── 测试 ─────────────────────────

describe('DS1302 元件定义（Q43，走插座）', () => {
  it('类型 id 是 ds1302，中文名，归在「传感·时钟·存储」，前缀 RTC 不和别人重', () => {
    const def = PART_DEFS['ds1302'];
    expect(def, '元件库里没有 DS1302（插座还是空的？）').toBeDefined();
    expect(def.name).toBe('DS1302 实时时钟');
    expect(def.category).toBe('sense');
    expect(def.refPrefix).toBe('RTC');
    expect(def.refPrefix === 'U' || def.refPrefix === 'DS', '不能和单片机/数码管重号').toBe(false);
  });

  it('8 个引脚，名字和真芯片一致，I/O 是双向脚', () => {
    const def = PART_DEFS['ds1302'];
    expect(def.pins.map((p) => p.name)).toEqual([
      'vcc2', 'x1', 'x2', 'gnd', 'vcc1', 'sclk', 'io', 'ce',
    ]);
    const io = def.pins.find((p) => p.name === 'io');
    expect(io?.kind).toBe('io');
    expect(def.pins.find((p) => p.name === 'ce')?.kind).toBe('input');
  });

  it('画法认得出是 DS1302：有芯片名和引脚名，没有 <svg 根', () => {
    const def = PART_DEFS['ds1302'];
    const inst = { id: 'X1', type: 'ds1302', x: 0, y: 0, rot: 0, flip: {}, props: {} } as never;
    const svg = def.svg(inst);
    expect(svg).not.toContain('<svg');
    expect(svg).toContain('DS1302');
    for (const name of ['X1', 'X2', 'VCC1', 'VCC2', 'SCLK', 'I/O', 'CE', 'GND']) {
      expect(svg).toContain(name);
    }
    expect(typeof def.svgState).toBe('function');
  });
});

describe('DS1302 三线时序（Q43）', () => {
  it('命令字节逐位写入（上升沿采样）：写秒 0x50 后读回 0x50', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00); // 解锁
    writeReg(sim, wr, 0x80, 0x50); // 秒 = 50（BCD），CH=0 走时
    expect(readReg(sim, wr, 0x81)).toBe(0x50);
  });

  it('读出的位序列和手算一致（LSB 先，0x50 → [0,0,0,0,1,0,1,0]）', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x80, 0x50);
    writeReg(sim, wr, 0x82, 0x30); // 分 = 30
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0x81);
    const sec = readBits(sim, wr, true);
    expect(sec.levels).toEqual(BITS_DATA_0x50);
    expect(sec.data).toBe(0x50);
    // 换一个寄存器再验一遍（读分）
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0x83);
    const min = readBits(sim, wr, true);
    expect(min.levels).toEqual(BITS_DATA_0x30);
    wr(lv(false, false, false));
  });

  it('读命令的地址逐位核（0x81 = [1,0,0,0,0,0,0,1]）：读回的正是秒寄存器', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x80, 0x50);
    // 用逐位发命令的方式读秒（和 sendByte 等价，这里把期望命令位序落在字面上）
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    BITS_READ_SEC.forEach((bit, i) => {
      expect(((0x81 >> i) & 1), 'calc.py 的命令位序和 0x81 对不上').toBe(bit);
    });
    sendByte(wr, 0x81);
    expect(readBits(sim, wr, true).data).toBe(0x50);
    wr(lv(false, false, false));
  });

  it('上电初始态确定可测：秒 0x80（CH=1 停走）、其余寄存器 0、WP=0、涓流 0x5C（手册上电态）', () => {
    const { sim, wr, adv } = bench();
    expect(readReg(sim, wr, 0x81)).toBe(0x80); // 秒：CH=1，00 秒
    expect(readReg(sim, wr, 0x83)).toBe(0x00); // 分
    expect(readReg(sim, wr, 0x85)).toBe(0x00); // 时（24 小时制）
    expect(readReg(sim, wr, 0x87)).toBe(0x00); // 日
    expect(readReg(sim, wr, 0x89)).toBe(0x00); // 月
    expect(readReg(sim, wr, 0x8b)).toBe(0x00); // 周
    expect(readReg(sim, wr, 0x8d)).toBe(0x00); // 年
    expect(readReg(sim, wr, 0x8f)).toBe(0x00); // WP=0
    expect(readReg(sim, wr, 0x91)).toBe(0x5c); // 涓流：手册 Table 2 的上电态（不充电）
    expect(readReg(sim, wr, 0xc1)).toBe(0x00); // RAM 第 0 字节
  });

  it('CH=1 不走时；CH=0 每仿真秒进一（半秒不进、整秒进）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x80, 0x80); // CH=1：停走
    adv(cyc() + 3 * CPS);
    expect(readReg(sim, wr, 0x81)).toBe(0x80);
    writeReg(sim, wr, 0x80, 0x05); // CH=0：从 05 秒走起
    adv(cyc() + CPS / 2); // 半秒：不进
    expect(readReg(sim, wr, 0x81)).toBe(0x05);
    adv(cyc() + CPS + 5); // 整秒：进到 06
    expect(readReg(sim, wr, 0x81)).toBe(0x06);
    adv(cyc() + CPS);
    expect(readReg(sim, wr, 0x81)).toBe(0x07);
  });

  it('WP=1 时写时钟和 RAM 都不进去，读照常；WP 本身还能改回 0', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x80); // 上锁
    writeReg(sim, wr, 0x82, 0x30); // 想写分 30 —— 被挡
    expect(readReg(sim, wr, 0x83)).toBe(0x00);
    expect(readReg(sim, wr, 0x8f)).toBe(0x80); // WP 读回 1
    writeReg(sim, wr, 0xc0, 0xaa); // 想写 RAM —— 也被挡
    expect(readReg(sim, wr, 0xc1)).toBe(0x00);
    writeReg(sim, wr, 0x8e, 0x00); // 解锁（WP=1 时锁本身可写）
    writeReg(sim, wr, 0x82, 0x30);
    expect(readReg(sim, wr, 0x83)).toBe(0x30);
    writeReg(sim, wr, 0xc0, 0xaa);
    expect(readReg(sim, wr, 0xc1)).toBe(0xaa);
  });

  it('CE 中途拉低丢位：半截传输作废，之后完整的传输照常', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x82, 0x00); // 分 = 0
    // 半截写：命令发完、数据只发了 3 位就拉低 CE —— 应当作废
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0x82);
    for (let i = 0; i < 3; i++) {
      const bit = (0x30 >> i) & 1;
      wr(lv(true, bit === 1, false));
      wr(lv(true, bit === 1, true));
    }
    wr(lv(false, false, false)); // 中途拉低
    expect(readReg(sim, wr, 0x83)).toBe(0x00); // 没写进去
    // CE 再拉高，芯片不该接着上半截数：完整的传输照常工作
    writeReg(sim, wr, 0x82, 0x30);
    expect(readReg(sim, wr, 0x83)).toBe(0x30);
  });

  it('命令字节最高位是 0 就不理：写不进去，读也不出数', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x80, 0x50); // 秒 = 0x50，留给「假读」试
    // 假写：0x02（MSB=0）+ 数据 —— 不该写进任何寄存器
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0x02);
    sendByte(wr, 0x30);
    wr(lv(false, false, false));
    expect(readReg(sim, wr, 0x83)).toBe(0x00); // 分没变
    expect(readReg(sim, wr, 0x81)).toBe(0x50); // 秒也没变
    // 假读：0x03（MSB=0）—— 芯片不驱动 I/O。总线悬着的时候，单片机口线的内部 10k 上拉
    // 压过芯片的 40k 下拉，线读出来是高：抓到的位全该是 1。要是芯片错把 0x03 当读秒，
    // 0x50 的位序里有 0（[0,0,0,0,1,0,1,0]），抓到的电平就不可能全是 1。
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0x03);
    const fake = readBits(sim, wr, true);
    wr(lv(false, false, false));
    expect(fake.levels.every((l) => l === 1)).toBe(true);
  });

  it('时钟突发读（0xBF）连出 8 个寄存器：秒 分 时 日 月 周 年 WP', () => {
    const { sim, wr, adv } = bench();
    writeEx1(sim, wr);
    expect(readBurst(sim, wr, 0xbf, 8)).toEqual(EX1_INIT);
  });

  it('RAM 单字节读写（0xC0 写 / 0xC1 读）', () => {
    const { sim, wr, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0xc0, 0xaa);
    wr(lv(false, false, false));
    wr(lv(true, false, false));
    sendByte(wr, 0xc1);
    const r = readBits(sim, wr, true);
    expect(r.levels).toEqual(BITS_DATA_0xAA);
    expect(r.data).toBe(0xaa);
    wr(lv(false, false, false));
  });
});

describe('DS1302 走时进位（Q43，calc.py 的 A~F）', () => {
  it('A：23:59:58 走两秒 → 00:00:00，日 +1、周 +1（周 1→2）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeScenario(sim, wr, A_SET);
    adv(cyc() + 2 * CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(A_AFTER2);
  });

  it('B：4 月 30 日 → 5 月 1 日（小月自动进位），周 1→2', () => {
    const { sim, wr, cyc, adv } = bench();
    writeScenario(sim, wr, B_SET);
    adv(cyc() + CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(B_AFTER1);
  });

  it('C：平年 2 月 28 日 → 3 月 1 日（2001 年不闰）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeScenario(sim, wr, C_SET);
    adv(cyc() + CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(C_AFTER1);
  });

  it('D：闰年 2 月 28 日 → 2 月 29 日；2 月 29 日 → 3 月 1 日（2004 年闰）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeScenario(sim, wr, D_SET);
    adv(cyc() + CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(D_AFTER1);
    writeScenario(sim, wr, D29_SET);
    adv(cyc() + CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(D29_AFTER1);
  });

  it('E：2099-12-31 → 年翻成 00、月 1、日 1（手册：补偿有效到 2100）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeScenario(sim, wr, E_SET);
    adv(cyc() + CPS + 5);
    expect([
      readReg(sim, wr, 0x81), readReg(sim, wr, 0x83), readReg(sim, wr, 0x85),
      readReg(sim, wr, 0x87), readReg(sim, wr, 0x89), readReg(sim, wr, 0x8b), readReg(sim, wr, 0x8d),
    ]).toEqual(E_AFTER1);
  });

  it('F：12 小时制——11:59:58 PM 走两秒 → 12:00:00 AM（0xB1→0x92）；正午 11:59:59 AM → 12 PM（0x91→0xB2）', () => {
    const { sim, wr, cyc, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x84, 0xb1); // 12h 位=1、PM 位=1、11 点
    writeReg(sim, wr, 0x82, 0x59);
    writeReg(sim, wr, 0x80, 0x58);
    expect(readReg(sim, wr, 0x85)).toBe(0xb1); // 还没走：读回原样
    adv(cyc() + 2 * CPS + 5);
    expect(readReg(sim, wr, 0x85)).toBe(0x92); // 12 AM = 0x80|BCD12（0x12）
    expect(readReg(sim, wr, 0x83)).toBe(0x00);
    expect(readReg(sim, wr, 0x81)).toBe(0x00);
    // 正午：11:59:59 AM → 12:00:00 PM
    writeReg(sim, wr, 0x84, 0x91); // 12h 位=1、AM、11 点
    writeReg(sim, wr, 0x82, 0x59);
    writeReg(sim, wr, 0x80, 0x59);
    adv(cyc() + CPS + 5);
    expect(readReg(sim, wr, 0x85)).toBe(0xb2); // 12 PM = 0x80|0x20|BCD12
  });

  it('写秒寄存器会清倒计时链（手册 CLOCK/CALENDAR 节）：写完再过整一秒才进一', () => {
    const { sim, wr, cyc, adv } = bench();
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x80, 0x30);
    adv(cyc() + CPS / 2); // 半秒前
    writeReg(sim, wr, 0x80, 0x45); // 半秒处重写秒：链条重置，从这一刻再数一整秒
    adv(cyc() + CPS / 2); // 又过了半秒（离重写才半秒）
    expect(readReg(sim, wr, 0x81)).toBe(0x45); // 还不进
    adv(cyc() + CPS / 2 + 5);
    expect(readReg(sim, wr, 0x81)).toBe(0x46);
  });
});

describe('DS1302 的运行态读数（view / svgState）', () => {
  it('view() 给出时分秒、日期周几、停走和写保护标志', () => {
    const { sim, wr, adv } = bench();
    const v0 = sim.getStates()['x1']?.view as { time?: string; date?: string; halted?: boolean } | undefined;
    expect(v0?.time).toBe('00:00:00');
    expect(v0?.halted).toBe(true); // CH=1 初始停走
    writeReg(sim, wr, 0x8e, 0x00);
    writeReg(sim, wr, 0x84, 0x10);
    writeReg(sim, wr, 0x82, 0x30);
    writeReg(sim, wr, 0x80, 0x05);
    const v1 = sim.getStates()['x1']?.view as { time?: string; date?: string; halted?: boolean };
    expect(v1.time).toBe('10:30:05');
    expect(v1.halted).toBe(false);
    writeReg(sim, wr, 0x8e, 0x80);
    expect((sim.getStates()['x1']?.view as { wp?: boolean }).wp).toBe(true);
  });

  it('svgState 把读数画到芯片上：走时有时:分:秒，停走有「停走」字样', () => {
    const def = PART_DEFS['ds1302'];
    const inst = { id: 'X1', type: 'ds1302', x: 0, y: 0, rot: 0, flip: {}, props: {} } as never;
    const running = def.svgState?.(inst, { time: '10:30:05', date: '24-12-18 周3', halted: false, wp: false }) ?? '';
    expect(running).toContain('10:30:05');
    expect(running).toContain('24-12-18');
    expect(running).toContain('周3');
    const halted = def.svgState?.(inst, { time: '00:00:00', date: '00-00-00 周0', halted: true, wp: false }) ?? '';
    expect(halted).toContain('停走');
  });
});
