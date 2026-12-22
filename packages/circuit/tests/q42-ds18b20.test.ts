/**
 * Q42：DS18B20 温度传感器（单总线从机，走元件插座 parts/extra/ds18b20.ts）。
 *
 * 测法：电路引擎 + 一个「位反弹的总线主机」——直接用引擎的 onMcuPortWrite / readMcuPort
 * 操作单片机 P0.1（开漏口，照木西应用板的接法：DQ 上拉 10kΩ 到 5V）。
 * 时序按数据手册的书本值走（期望值先算好写死，不现算：work/Q/q42-ds18b20/calc.mjs）。
 * 撤掉实现（DS18B20_PARTS 换回空数组）时本文件每个用例都会报——先写检查、后装实现（修 bug 三步）。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, type CircuitDoc } from '../src/index';
import { CLK, msToCycles, part, usToCycles, wire } from './helpers';
import { crc8, decodeTemp12, DS18B20_FAMILY, encodeTemp12, romCodeFor } from '../src/parts/extra/ds18b20';

// 期望值（calc.mjs 算的，写死在这里当基准）
const SP_POR = [0x50, 0x05, 0x50, 0x32, 0x7f, 0xff, 0xff, 0xff, 0xa9]; // 上电：+85°C（手册 Table 2 注）
const SP_25 = [0x90, 0x01, 0x50, 0x32, 0x7f, 0xff, 0xff, 0xff, 0x86]; // +25°C = 0x0190
const SP_M10 = [0x5f, 0xff, 0x50, 0x32, 0x7f, 0xff, 0xff, 0xff, 0x9c]; // −10.0625°C = 0xFF5F
const SP_M55 = [0x90, 0xfc, 0x50, 0x32, 0x7f, 0xff, 0xff, 0xff, 0xfa]; // −55°C = 0xFC90
const ROM_IC1 = [0x28, 0xbc, 0xb0, 0xeb, 0x13, 0xf4, 0xdb, 0x8d]; // romCodeFor('ic1')

/** 搭一个最小单总线电路：单片机 P0.1 = DQ（开漏）+ 10kΩ 上拉 + DS18B20（temp 属性可设） */
function busOf(temp: number): CircuitSim {
  const sim = new CircuitSim();
  const doc: CircuitDoc = {
    version: 1,
    parts: [
      part('stc89c52rc', 'u1'),
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('resistor', 'r1', { resistance: 10000 }),
      part('ds18b20', 'ic1', { temp }),
    ],
    wires: [
      wire('v1.vcc', 'r1.a'),
      wire('v1.vcc', 'ic1.vdd'),
      wire('r1.b', 'ic1.dq'),
      wire('ic1.dq', 'u1.P01'),
      wire('ic1.gnd', 'g1.gnd'),
    ],
  };
  sim.load(doc);
  sim.start(CLK);
  return sim;
}

/**
 * 位反弹的 1-Wire 主机：P0.1 开漏（写 0 = 拉低，写 1 = 放开靠上拉），时序照手册 AC 表（p25）：
 * 复位 ≥480µs 低（实测 500µs）→ 等 70µs 采存在脉冲（手册：脉冲 tPDHIGH 15~60µs 才来、至少停 60µs，
 * 只有放开后 60~75µs 这一段采样才保证读得到；元件模型取窗内靠后的 45µs 应答，不迁就早采样）；
 * 写 0 拉低 65µs（tLOW0）、写 1 拉低 2µs 后放开（tLOW1 ≤15µs）、槽长 65µs（tSLOT ≥60µs）；
 * 读槽拉低 2µs 放开、下降沿后 ~10µs 采样（手册 tRDV = 15µs 内有效；课程风格驱动用 NOP 也落在 ~7µs）。
 */
class Master {
  private c = 0;
  constructor(private readonly sim: CircuitSim) {}
  private us(us: number): number {
    return usToCycles(us);
  }
  private low(): void {
    this.sim.onMcuPortWrite('u1', 0, 0xfd, this.c); // P0.1=0，其余保持 1
  }
  private high(): void {
    this.sim.onMcuPortWrite('u1', 0, 0xff, this.c); // P0.1=1：开漏放开，靠 10kΩ 上拉
  }
  private sample(): 0 | 1 {
    return ((this.sim.readMcuPort('u1', 0, this.c) >> 1) & 1) as 0 | 1;
  }
  /** 复位 + 应答检测。返回存在脉冲有没有等到 */
  reset(): boolean {
    this.low();
    this.c += this.us(500); // 手册 AC 表：tRSTL min 480µs（480~960µs）
    this.high();
    this.c += this.us(70); // 手册：存在脉冲 15~60µs 才来、至少停 60µs，60~75µs 采样才保证读得到（模型 45µs 应答）
    const present = this.sample() === 0;
    this.c += this.us(200); // 存在脉冲（tPDLOW 60~240µs）走完再继续
    return present;
  }
  writeBit(b: 0 | 1): void {
    // 槽长一律 65µs（手册：tSLOT ≥60µs、tREC ≥1µs；写 1 在 tLOW1 ≤15µs 内放开）
    this.low();
    if (b === 1) {
      this.c += this.us(2);
      this.high();
      this.c += this.us(63);
    } else {
      this.c += this.us(63);
      this.high();
      this.c += this.us(2);
    }
  }
  writeByte(b: number): void {
    for (let i = 0; i < 8; i++) this.writeBit(((b >> i) & 1) as 0 | 1); // LSB 先发
  }
  readSlot(): 0 | 1 {
    this.low();
    this.c += this.us(2);
    this.high();
    this.c += this.us(8); // 下降沿后 ~10µs 采样（手册 tRDV = 15µs 内有效）
    const b = this.sample();
    this.c += this.us(50); // 槽长 ≥60µs
    return b;
  }
  /** 拖到 ~30µs 才采样的读槽（超出手册 tRDV=15µs 窗）：和真件一样，读 0 也会读到 1 */
  lateReadSlot(): 0 | 1 {
    this.low();
    this.c += this.us(2);
    this.high();
    this.c += this.us(28); // 下降沿后 ~30µs 才采样
    const b = this.sample();
    this.c += this.us(50);
    return b;
  }
  readByte(): number {
    let v = 0;
    for (let i = 0; i < 8; i++) v |= this.readSlot() << i; // LSB 先收
    return v;
  }
  readBytes(n: number): number[] {
    return Array.from({ length: n }, () => this.readByte());
  }
  /** 空闲时读总线（应被 10kΩ 上拉拉成 1） */
  idleLevel(): 0 | 1 {
    return this.sample();
  }
  /** 把时间直接推进到指定毫秒（等转换） */
  waitMs(ms: number): void {
    this.c += msToCycles(ms);
  }
}

describe('DS18B20 元件定义（Q42，元件插座）', () => {
  it('类型 id、中文名、分类、三脚、TO-92 画法', () => {
    const def = PART_DEFS['ds18b20'];
    expect(def, '元件库里没有 DS18B20（插座还是空的？）').toBeDefined();
    expect(def.name).toBe('DS18B20 温度传感器');
    expect(def.category).toBe('sense');
    expect(def.refPrefix).toBe('IC');
    expect(def.pins.map((p) => p.name)).toEqual(['gnd', 'dq', 'vdd']); // 脚序照手册：1=GND 2=DQ 3=VDD
    expect(def.pins.map((p) => p.kind)).toEqual(['power', 'io', 'power']);
    // 画法：标着当前温度，有 DS18B20 字样和三个引脚名
    const svg = def.svg({ id: 'ic1', type: 'ds18b20', x: 0, y: 0, props: { temp: 25 } } as never);
    expect(svg).toContain('DS18B20');
    expect(svg).toContain('25°C');
    expect(svg).toContain('DQ');
    expect(svg).toContain('GND');
    expect(svg).toContain('VDD');
    // 温度跟参数变
    const hot = def.svg({ id: 'ic1', type: 'ds18b20', x: 0, y: 0, props: { temp: 85 } } as never);
    expect(hot).toContain('85°C');
    const cold = def.svg({ id: 'ic1', type: 'ds18b20', x: 0, y: 0, props: { temp: -10.0625 } } as never);
    expect(cold).toContain('-10.0625°C');
  });

  it('参数：默认 25.0，步进 0.0625，范围 −55~125', () => {
    expect(PART_DEFS['ds18b20'].defaultProps).toMatchObject({ temp: 25 });
    expect(PART_DEFS['ds18b20'].propDefs[0]).toMatchObject({ key: 'temp', min: -55, max: 125, step: 0.0625 });
  });

  it('温度编码和手册 Table 2 一致：+85=0x0550、−10.125=0xFF5E、−55=0xFC90', () => {
    expect(encodeTemp12(85)).toBe(0x0550);
    expect(encodeTemp12(25)).toBe(0x0190);
    expect(encodeTemp12(-10.125)).toBe(0xff5e);
    expect(encodeTemp12(-55)).toBe(0xfc90);
    expect(decodeTemp12(0x0190)).toBeCloseTo(25, 10);
    expect(decodeTemp12(0xff5e)).toBeCloseTo(-10.125, 10);
  });

  it('CRC8：校验性质（数据+CRC 再算回 0）、多项式和手册一致', () => {
    const data = [0x90, 0x01, 0x50, 0x32, 0x7f, 0xff, 0xff, 0xff];
    const c = crc8(data);
    expect(crc8([...data, c]), '把 CRC 再移一遍，寄存器回 0（手册 §CRC GENERATION）').toBe(0);
    expect(crc8([0x00]), '全 0 输入 CRC 为 0（初值 0）').toBe(0);
  });

  it('64 位 ROM：家族码 28h 开头、CRC 收尾且自洽', () => {
    const rom = romCodeFor('ic1');
    expect(rom).toHaveLength(8);
    expect(rom[0]).toBe(DS18B20_FAMILY);
    expect(crc8(rom.slice(0, 7))).toBe(rom[7]);
    expect(romCodeFor('ic1')).toEqual(ROM_IC1); // 同 id 可复现（calc.mjs 先算过）
    expect(romCodeFor('ic2')).not.toEqual(rom); // 不同 id 序列号不同
  });
});

describe('DS18B20 单总线从机（Q42）', () => {
  it('复位 → 存在脉冲；空闲时总线是高（开漏高阻 + 上拉）', () => {
    const m = new Master(busOf(25));
    expect(m.idleLevel(), '空闲：10kΩ 上拉把 DQ 拉成 1').toBe(1);
    expect(m.reset(), '存在脉冲：从机在 15~60µs 内把总线拉低').toBe(true);
    expect(m.idleLevel(), '存在脉冲结束后总线回高').toBe(1);
  });

  it('存在脉冲的应答时刻：放开后 45µs 才拉低（手册 AC 表 tPDHIGH 15~60µs 窗内靠后，不抢答），低电平至少 60µs', () => {
    // 2026-12-19 q53 修：原来固定取下限 15µs（实测 15.19µs）应答——太早了，会掩盖「放开后十几 µs
    // 就采样」这类在真板上要扑空的毛病（应答晚的真片子上脉冲还没来）。改成窗内靠后的 45µs：
    // 只有照手册等到 60µs 以后、75µs 以前采样的程序才保证读得到（数据手册 AC 表 p25，本地
    // work/Q/q42-ds18b20/ds18b20-datasheet.pdf；撤掉这个改动 = PRESENCE_DELAY_US 退回 15，本条就红）。
    const sim = busOf(25);
    const usPerCycle = (12 / CLK) * 1e6;
    const t0 = 1000;
    sim.onMcuPortWrite('u1', 0, 0xfd, t0); // P0.1=0：复位低脉冲
    const rel = t0 + usToCycles(500); // 500µs 后放开（手册 tRSTL 480~960µs）
    sim.onMcuPortWrite('u1', 0, 0xff, rel);
    let start = -1;
    let end = -1;
    for (let c = rel + 1; c <= rel + usToCycles(300); c++) {
      const b = ((sim.readMcuPort('u1', 0, c) >> 1) & 1) as 0 | 1; // 逐周期看 DQ
      if (b === 0 && start < 0) start = c;
      if (b === 1 && start > 0) {
        end = c;
        break;
      }
    }
    const startUs = (start - rel) * usPerCycle;
    const holdUs = (end - start) * usPerCycle;
    expect(startUs, '应答时刻要在手册窗内（tPDHIGH 15~60µs）').toBeGreaterThanOrEqual(15);
    expect(startUs).toBeLessThanOrEqual(60);
    expect(startUs, '取窗内靠后的 45µs（usCyc 取整后 ≥43µs）：早于它采样读不到应答，不迁就早采样的代码').toBeGreaterThanOrEqual(43);
    expect(startUs).toBeLessThanOrEqual(48);
    expect(holdUs, '存在脉冲至少停 60µs（手册 tPDLOW 60~240µs）').toBeGreaterThanOrEqual(60);
  });

  it('上电暂存器 = +85°C（手册 POR 值）：跳过 ROM + 读暂存器，9 字节全对含 CRC', () => {
    const m = new Master(busOf(25));
    expect(m.reset()).toBe(true);
    m.writeByte(0xcc); // Skip ROM
    m.writeByte(0xbe); // Read Scratchpad
    expect(m.readBytes(9)).toEqual(SP_POR);
  });

  it('读完 9 字节再读回 1（0xFF；手册 Figure 10：MASTER Rx "1"s）', () => {
    const m = new Master(busOf(25));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    m.readBytes(9);
    expect(m.readByte()).toBe(0xff);
    expect(m.readByte()).toBe(0xff);
  });

  it('读槽拖到 ~30µs 才采样：读到 1（真件行为——tRDV 只有 15µs，超窗读 0 也变 1）', () => {
    const m = new Master(busOf(25));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    // 上电暂存器 0x50（01010000）：低 4 位是 0，晚采样时从机早已放开，0 位也读到 1
    const byte0 = (() => {
      let v = 0;
      for (let i = 0; i < 8; i++) v |= m.lateReadSlot() << i;
      return v;
    })();
    expect(byte0, '0 位在 30µs 时早已被从机放开，读回 1（和真件一样）').toBe(0xff);
  });

  it('启动转换 → 750ms 后暂存器更新为 25°C；转换期间忙轮询回 0、完成后回 1', () => {
    const m = new Master(busOf(25));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x44); // Convert T
    // 忙轮询（手册：转换期间读槽回 0，完成后回 1）
    expect(m.readByte(), '转换刚开始：忙，回 0').toBe(0x00);
    m.waitMs(760); // 12 位最长 750ms
    expect(m.readByte(), '转换完成：回 1').toBe(0xff);
    // 读回来
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    expect(m.readBytes(9)).toEqual(SP_25);
  });

  it('负温度：−10.0625°C 读回来是 0xFF5F（16 位补码，手册 Table 2）', () => {
    const m = new Master(busOf(-10.0625));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x44);
    m.waitMs(760);
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    expect(m.readBytes(9)).toEqual(SP_M10);
  });

  it('量程下限：−55°C 读回来是 0xFC90', () => {
    const m = new Master(busOf(-55));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x44);
    m.waitMs(760);
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    expect(m.readBytes(9)).toEqual(SP_M55);
  });

  it('85°C（真板上电 POR 也是这个数）：0x0550', () => {
    const m = new Master(busOf(85));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x44);
    m.waitMs(760);
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    const sp = m.readBytes(9);
    expect(sp.slice(0, 2)).toEqual([0x50, 0x05]);
    expect(sp[8]).toBe(0xa9);
  });

  it('写暂存器（4Eh）：TH/TL/配置写进去，配置位按手册掩码（bit7=0、低 5 位=1）；9 位档转换只要 93.75ms', () => {
    const m = new Master(busOf(40));
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x4e); // Write Scratchpad
    m.writeByte(0x3c); // TH = +60°C
    m.writeByte(0x14); // TL = +20°C
    m.writeByte(0x00); // 配置：写 00 → 读回 0x1F（9 位档）
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    const sp = m.readBytes(9);
    expect(sp[2]).toBe(0x3c);
    expect(sp[3]).toBe(0x14);
    expect(sp[4], '配置寄存器：bit7 恒 0、bit4~0 恒 1（手册 Figure 7）').toBe(0x1f);
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0x44); // 9 位档转换
    m.waitMs(100); // 93.75ms 就该完成
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    const done = m.readBytes(2);
    expect(done).toEqual([encodeTemp12(40) & 0xff, (encodeTemp12(40) >> 8) & 0xff]);
  });

  it('读 ROM（33h）：家族码 28h 开头、CRC 收尾（手册 Figure 4）', () => {
    const m = new Master(busOf(25));
    m.reset();
    m.writeByte(0x33); // Read ROM
    expect(m.readBytes(8)).toEqual(ROM_IC1);
  });

  it('ROM 搜索（F0h）：64 位三步走完，读回的 ROM 码和读 ROM 一致，走完能直接跟功能命令', () => {
    const m = new Master(busOf(25));
    m.reset();
    m.writeByte(0xf0); // Search ROM
    const bits: number[] = [];
    for (let pos = 0; pos < 64; pos++) {
      // 三步例行（手册 §Example of a ROM Search）：读本位 → 读反码 → 写选择位；单从机时照它报的选
      const b1 = m.readSlot();
      const b2 = m.readSlot();
      expect(b2, `第 ${pos} 位：反码`).toBe(b1 ^ 1);
      m.writeBit(b1);
      bits.push(b1);
    }
    for (let i = 0; i < 64; i++) expect(bits[i], `ROM 第 ${i} 位`).toBe((ROM_IC1[i >> 3] >> (i & 7)) & 1);
    // 搜索走完可以直接跟功能命令（手册 Figure 5 的汇聚点）
    m.writeByte(0xbe); // 读暂存器
    expect(m.readBytes(9)).toEqual(SP_POR);
  });

  it('匹配 ROM（55h）：发对 ROM 之后的命令有效，发错 ROM 就不应答（读到全 1）', () => {
    // 对的：匹配后正常读暂存器
    const m1 = new Master(busOf(25));
    m1.reset();
    m1.writeByte(0x55);
    for (const b of ROM_IC1) m1.writeByte(b);
    m1.writeByte(0xbe);
    expect(m1.readBytes(2)).toEqual(SP_POR.slice(0, 2));
    // 错的：匹配不上，后面的读槽没有数据（总线被上拉拉高）
    const m2 = new Master(busOf(25));
    m2.reset();
    m2.writeByte(0x55);
    for (const b of ROM_IC1) m2.writeByte(b === 0x28 ? 0x29 : b); // 家族码错一位
    m2.writeByte(0xbe);
    expect(m2.readByte(), '没被选中：读不到数据，总线是高').toBe(0xff);
  });

  it('没发 ROM 命令就发功能命令：被忽略（真芯片行为），诊断里提醒一次', () => {
    const sim = busOf(25);
    const m = new Master(sim);
    m.reset();
    m.writeByte(0x44); // 直接发 Convert T：没有 ROM 命令，不理
    // 诊断在下次复位前读（从机的「只提醒一次」在每次复位后清）
    const msgs = sim.getIssues().map((i) => i.message).join('；');
    expect(msgs, '诊断：提醒先发 ROM 命令').toContain('0xCC');
    m.reset();
    m.writeByte(0xcc);
    m.writeByte(0xbe);
    const sp1 = m.readBytes(9);
    expect(sp1, '功能命令没生效：暂存器还是上电的 +85').toEqual(SP_POR);
  });

  it('只读 2 字节就发起下一次复位：复位照样被识别（学生程序的真实节奏），下一轮命令正常收', () => {
    // 复现过的一个真 bug：读暂存器只读 2 字节（暂存器还有 56 位没被读走），下一次复位的低脉冲
    // 会把从机的「读 0 拉低」压在下面——从机自己 40µs 的释放抬不起线，宽度量错导致复位丢失，
    // 状态永远清不掉，后面每轮都读不到新温度。修复后：复位照样识别。
    const m = new Master(busOf(25));
    for (let round = 0; round < 3; round++) {
      expect(m.reset(), `第 ${round + 1} 轮复位应有存在脉冲`).toBe(true);
      m.writeByte(0xcc);
      m.writeByte(0x44);
      m.waitMs(760);
      m.reset(); // 复位落在「还有 56 位没读」的状态里：修复前这一下会被漏识别
      m.writeByte(0xcc);
      m.writeByte(0xbe);
      const sp = m.readBytes(2);
      expect(sp, `第 ${round + 1} 轮读回的温度码应是 25°C（0x0190）`).toEqual([0x90, 0x01]);
    }
  });

  it('不接电源：报错误诊断，总线没有应答', () => {
    const sim = new CircuitSim();
    const doc: CircuitDoc = {
      version: 1,
      parts: [
        part('stc89c52rc', 'u1'),
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'r1', { resistance: 10000 }),
        part('ds18b20', 'ic1', { temp: 25 }),
      ],
      wires: [
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'ic1.dq'), // VDD 和 GND 都没接
        wire('ic1.dq', 'u1.P01'),
      ],
    };
    sim.load(doc);
    sim.start(CLK);
    const m = new Master(sim);
    expect(m.reset(), '没电的 DS18B20 不应答').toBe(false);
    const errs = sim.getIssues().filter((i) => i.severity === 'error');
    expect(errs.length, '报「没接电源」').toBeGreaterThan(0);
    expect(errs.map((i) => i.message).join('；')).toContain('VDD');
  });
});
