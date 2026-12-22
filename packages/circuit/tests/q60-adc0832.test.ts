/**
 * Q60：ADC0832（走元件插座 parts/extra/）。
 * 测试台：电路里放一颗单片机当「假主机」，用 sim.onMcuPortWrite 直接位拍 P3.2(CS)/P3.3(CLK)/
 * P3.4(DI)/P3.5(DO)，和课本位拍代码一个节奏。期望值全部用独立脚本算过
 * （work/Q/q60-adc0832/calc.py → expected.json，公式照 TI SNAS531B 手册），不心算：
 *   分压 10k/10k = 2.5V → 128；30k/10k = 1.25V → 64；10k/30k = 3.75V → 192；
 *   4.9V → 251；0.1V → 5；满量程 → 255；差分 3−1=2V → 102、−2V → 0。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts, type CircuitDoc, type PartInst, type Wire } from '../src/index';
import { CLK as CLK_HZ, part, vOf, wire } from './helpers';
import { adc0832Code, adc0832Stream } from '../src/parts/extra/adc0832';

// ── 期望值（calc.py 算的，见 expected.json）────────────────────────
const CODE_CH0_2V5 = 128;
const CODE_CH1_1V25 = 64;
const CODE_CH0_3V75 = 192;
const CODE_CH0_4V9 = 251;
const CODE_CH0_0V1 = 5;
const CODE_CH0_FULL = 255;
const CODE_DIFF_2V = 102;
const STREAM_ZERO = '0000000000000000';
/** 每个码的完整 DO 输出流（16 位）：虚位 0 + MSB 先 8 位 + LSB 先 7 位（calc.py 的 full_stream） */
const STREAM: Record<number, string> = {
  128: '0100000000000001',
  64: '0010000000000010',
  192: '0110000000000011',
  251: '0111110111011111',
  5: '0000001010100000',
  255: '0111111111111111',
  102: '0011001101100110',
};

/** P3 位分配：P3.2=CS(0x04，低有效) P3.3=CLK(0x08) P3.4=DI(0x10) P3.5=DO(0x20)。
 *  DO 那一位的锁存器要保持 1（准双向口：锁存 1 = 松手靠内部 10kΩ 上拉，才读得到 ADC 送来的电平；
 *  锁存 0 = 30Ω 强拉低，会把 DO 按在地上）——课本代码里那句 ADC_DO = 1 干的就是这件事 */
const CS = 0x04;
const CLK = 0x08;
const DI = 0x10;
const DO_RELEASE = 0x20;

/** ADC0832 位拍主机：把 P3 锁存器的每一次变化按顺序写进单片机 */
class AdcMaster {
  cyc = 0;
  constructor(private readonly sim: CircuitSim) {}

  /** 直接写一次 P3 锁存器（公开给个别测试手工排拍用） */
  write(latch: number): void {
    this.cyc += 4;
    this.sim.onMcuPortWrite('u1', 3, latch, this.cyc);
  }

  /** 读 DO（P3.5）现在的电平：写完一拍再过 2 拍读，和真程序「时钟落下就读」一致 */
  readDo(): number {
    return (this.sim.readMcuPort('u1', 3, this.cyc + 2) >> 5) & 1;
  }

  /** 空闲态：CLK 低、DI 高、CS 高 */
  idle(): void {
    this.write(DI | CS | DO_RELEASE);
  }

  /** 片选拉低（CLK 保持低，手册时序图的样子） */
  csLow(): void {
    this.write(DI | DO_RELEASE);
  }

  /** 一个完整时钟脉冲，DI 给指定位 */
  pulse(di: boolean): void {
    this.write(CLK | (di ? DI : 0) | DO_RELEASE);
    this.write((di ? DI : 0) | DO_RELEASE);
  }

  /** 时钟一拍并读 DO（下降沿后读，课本读法） */
  clockBit(): number {
    this.write(CLK | DI | DO_RELEASE);
    this.write(DI | DO_RELEASE);
    return this.readDo();
  }

  /** 送 3 位地址（起始位 1 + SGL/DIF + ODD/SIGN），停在虚位已出的那拍 */
  startConversion(sgl: 0 | 1, odd: 0 | 1): void {
    this.idle();
    this.csLow();
    this.pulse(true); // 起始位 1
    this.pulse(sgl === 1); // SGL/DIF
    this.pulse(odd === 1); // ODD/SIGN
  }

  /** 一次完整转换，返回 DO 上收到的 16 位流（虚位 + MSB 先 8 位 + LSB 先 7 位） */
  convert(sgl: 0 | 1, odd: 0 | 1): string {
    this.startConversion(sgl, odd);
    const bits: number[] = [this.readDo()]; // 虚位
    for (let i = 0; i < 15; i++) bits.push(this.clockBit());
    this.idle(); // CS 拉高：结束
    return bits.map((b) => `${b}`).join('');
  }
}

/** 测试台：单片机 + ADC0832 + ch0/ch1 各一路分压 + DO 上拉（量高阻用） */
function adcBench(
  id: string,
  ch0Top = 10000,
  ch0Bot = 10000,
  ch1Top = 30000,
  ch1Bot = 10000,
): { sim: CircuitSim; doc: CircuitDoc; m: AdcMaster } {
  const parts: PartInst[] = [
    part('stc89c52rc', 'u1'),
    part('vcc', 'v1'),
    part('gnd', 'g1'),
    part('adc0832', id),
    part('resistor', 'da0a', { resistance: ch0Top }),
    part('resistor', 'da0b', { resistance: ch0Bot }),
    part('resistor', 'da1a', { resistance: ch1Top }),
    part('resistor', 'da1b', { resistance: ch1Bot }),
    part('resistor', 'rpu', { resistance: 10000 }),
  ];
  const wires: Wire[] = [
    wire('u1.P32', `${id}.cs`),
    wire('u1.P33', `${id}.clk`),
    wire('u1.P34', `${id}.di`),
    wire('u1.P35', `${id}.do`),
    wire('v1.vcc', `${id}.vcc`),
    wire('g1.gnd', `${id}.gnd`),
    wire('v1.vcc', 'da0a.a'),
    wire('da0a.b', `${id}.ch0`),
    wire(`${id}.ch0`, 'da0b.a'),
    wire('da0b.b', 'g1.gnd'),
    wire('v1.vcc', 'da1a.a'),
    wire('da1a.b', `${id}.ch1`),
    wire(`${id}.ch1`, 'da1b.a'),
    wire('da1b.b', 'g1.gnd'),
    wire('v1.vcc', 'rpu.a'),
    wire('rpu.b', `${id}.do`),
  ];
  const doc: CircuitDoc = { version: 1, parts, wires };
  const sim = new CircuitSim();
  sim.load(doc);
  sim.start(CLK_HZ);
  return { sim, doc, m: new AdcMaster(sim) };
}

describe('元件库里的 ADC0832（Q60，走插座）', () => {
  it('类型 id、中文名、引脚名按 DIP-8 手册脚序（1 CS、2 CH0、3 CH1、4 GND、5 DI、6 DO、7 CLK、8 VCC）', () => {
    const def = PART_DEFS['adc0832'];
    expect(def, '插座里没有 ADC0832').toBeDefined();
    expect(def.name).toBe('ADC0832 模数转换器');
    expect(def.category).toBe('sense');
    expect(def.refPrefix).toBe('AD');
    expect(listParts().map((d) => d.type)).toContain('adc0832');
    // 左列脚 1~4、右列脚 8~5（PDIP Top View 的排布）
    expect(def.pins.map((p) => p.name)).toEqual(['cs', 'ch0', 'ch1', 'gnd', 'vcc', 'clk', 'do', 'di']);
    expect(def.pins.map((p) => p.label)).toEqual(['CS', 'CH0', 'CH1', 'GND', 'VCC', 'CLK', 'DO', 'DI']);
  });

  it('画法：DIP-8 深色本体 + 8 个引脚落点 + 型号字样；运行态标通道和读数', () => {
    const def = PART_DEFS['adc0832'];
    const inst = { id: 'x1', type: 'adc0832', x: 0, y: 0, props: {} } as never;
    const svg = def.svg(inst);
    expect(svg).toContain('ADC0832');
    expect(svg).toContain('8 位 AD 转换');
    for (const p of def.pins) {
      expect(svg).toContain(`cx="${p.x}"`);
      expect(svg).toContain(`cy="${p.y}"`);
    }
    expect(svg).toContain('>CS<');
    expect(svg).toContain('>CH0<');
    expect(svg).toContain('>DO<');
    // 运行态：通道 + 读数 + 换算电压（128 × 5V / 256 = 2.50V）
    const state = def.svgState?.(inst, { cs: true, single: true, ch: 0, code: 128 }) ?? '';
    expect(state).toContain('通道 0');
    expect(state).toContain('读数 128');
    expect(state).toContain('2.50V');
  });

  it('转换换算（导出的 adc0832Code，calc.py 同式）：半 LSB 压线进高码、满量程夹 255、负差一律 0', () => {
    // calc.py 里的两条手册检查：0.5 LSB（9.8mV）处 00→01；VREF−1.5LSB（4.9707V）处 FE→FF
    expect(adc0832Code(0.5 * 5 / 256, 5)).toBe(1);
    expect(adc0832Code(5 - 1.5 * 5 / 256, 5)).toBe(255);
    expect(adc0832Code(5, 5)).toBe(255);
    expect(adc0832Code(-2, 5)).toBe(0);
    expect(adc0832Code(0, 5)).toBe(0);
    expect(adc0832Code(2.5, 5)).toBe(128);
  });

  it('导出的 adc0832Stream 和 calc.py 的位流一致（MSB 先 8 位 + LSB 先 7 位）', () => {
    expect(adc0832Stream(128).map((b) => `${b}`).join('')).toBe('100000000000001');
    expect(adc0832Stream(255).map((b) => `${b}`).join('')).toBe('111111111111111');
    expect(adc0832Stream(102).map((b) => `${b}`).join('')).toBe('011001101100110');
  });
});

describe('ADC0832 的串行时序（Q60）', () => {
  it('单端 CH0 = 2.5V → 读数 128：虚位 0，MSB 先 8 位一个不错，LSB 后 7 位和 MSB 流共位', () => {
    const { m } = adcBench('ad-proto');
    const got = m.convert(1, 0);
    expect(got, 'calc.py 的完整流（虚位 + MSB8 + LSB7）').toBe(STREAM[CODE_CH0_2V5]);
    expect(got[0]).toBe('0'); // 虚位
    expect(got.slice(1, 9)).toBe('10000000'); // 128 高位在前
    expect(got.slice(9)).toBe('0000001'); // 低位在前的后 7 位（D1..D7）
  });

  it('通道选择：ODD/SIGN=0 读 CH0（2.5V→128）、=1 读 CH1（1.25V→64），来回换都对', () => {
    const { m } = adcBench('ad-chsel');
    expect(m.convert(1, 0)).toBe(STREAM[CODE_CH0_2V5]);
    expect(m.convert(1, 1)).toBe(STREAM[CODE_CH1_1V25]);
    expect(m.convert(1, 0)).toBe(STREAM[CODE_CH0_2V5]);
  });

  it('几个电压按位钉（calc.py 的期望流）：3.75V→192、4.9V→251、0.1V→5、满量程→255', () => {
    const { m: m1 } = adcBench('ad-v375', 10000, 30000); // ch0 = 5×30k/40k = 3.75V
    expect(m1.convert(1, 0)).toBe(STREAM[CODE_CH0_3V75]);
    const { m: m2 } = adcBench('ad-v49', 100, 4900); // ch0 = 5×4.9k/5k = 4.9V
    expect(m2.convert(1, 0)).toBe(STREAM[CODE_CH0_4V9]);
    const { m: m3 } = adcBench('ad-v01', 4900, 100); // ch0 = 5×0.1k/5k = 0.1V
    expect(m3.convert(1, 0)).toBe(STREAM[CODE_CH0_0V1]);
    const { m: m4 } = adcBench('ad-vfull', 10, 1000000); // ch0 ≈ 4.99995V → 255
    expect(m4.convert(1, 0)).toBe(STREAM[CODE_CH0_FULL]);
  });

  it('起始位前的 0 全被忽略（第一个 1 才是起始位，手册第 3 条）', () => {
    const { m } = adcBench('ad-lead0');
    m.idle();
    m.csLow();
    m.pulse(false); // 上升沿 1：DI=0 → 不是起始位
    m.pulse(false); // 上升沿 2：还是 0 → 不理
    m.pulse(true); // 上升沿 3：DI=1 → 这才是起始位
    m.pulse(true); // 上升沿 4：SGL/DIF=1（单端）
    m.pulse(false); // 上升沿 5：ODD/SIGN=0 → CH0
    const bits: number[] = [m.readDo()]; // 虚位
    for (let i = 0; i < 15; i++) bits.push(m.clockBit());
    m.idle();
    expect(bits.map((b) => `${b}`).join('')).toBe(STREAM[CODE_CH0_2V5]);
  });

  it('没被片选（CS 高）时 DO 高阻：被 10k 上拉拉到 5V；输出 0 位那一拍接近 0V', () => {
    const { sim, m } = adcBench('ad-hiz');
    m.idle();
    expect(vOf(sim, 'ad-hiz.do'), 'CS 高：DO 高阻，上拉到电源').toBeGreaterThan(4.9);
    expect(m.convert(1, 0)).toBe(STREAM[CODE_CH0_2V5]);
    // 转换完 CS 已拉高 → DO 回高阻
    expect(vOf(sim, 'ad-hiz.do')).toBeGreaterThan(4.9);
    // 128 = 1000 0000：第 2 位 D6=0 挂在 DO 上那一拍，推到 0.4V 以下
    m.startConversion(1, 0);
    expect(m.clockBit()).toBe(1); // D7
    m.clockBit(); // D6 = 0：这一拍 DO 推低
    expect(vOf(sim, 'ad-hiz.do'), 'DO 推低（50Ω 推挽）').toBeLessThan(0.4);
    m.idle();
    expect(vOf(sim, 'ad-hiz.do')).toBeGreaterThan(4.9);
  });

  it('差分模式（手册 Table 7）：SGL=0、ODD=0 → CH0−CH1；ODD=1 → CH1−CH0；负差一律 0', () => {
    const { m } = adcBench('ad-diff', 10000, 10000, 30000, 10000); // ch0=2.5V、ch1=1.25V
    expect(m.convert(0, 0), '差分 2.5−1.25 = 1.25V → 64').toBe(STREAM[CODE_CH1_1V25]);
    expect(m.convert(0, 1), '差分 1.25−2.5 = 负 → 全 0').toBe(STREAM_ZERO);
    const { m: m2 } = adcBench('ad-diff2', 20000, 30000, 40000, 10000); // ch0=3V、ch1=1V
    expect(m2.convert(0, 0), '差分 3−1 = 2V → 102').toBe(STREAM[CODE_DIFF_2V]);
    expect(m2.convert(0, 1), '差分 1−3 = 负 → 全 0').toBe(STREAM_ZERO);
  });

  it('地址收完 DI 就被禁用（时序图 DONTCARE）：转换中拨 DI 不影响结果', () => {
    const { m } = adcBench('ad-didone');
    m.idle();
    m.csLow();
    m.pulse(true); // 起始位
    m.pulse(true); // SGL/DIF=1
    m.pulse(false); // ODD/SIGN=0 → CH0
    const bits: number[] = [m.readDo()]; // 虚位
    for (let i = 0; i < 15; i++) {
      // DI 随拍翻转，结果不该变
      m.write(CLK | (i % 2 === 0 ? DI : 0) | DO_RELEASE);
      m.write((i % 2 === 0 ? 0 : DI) | DO_RELEASE);
      bits.push(m.readDo());
    }
    m.idle();
    expect(bits.map((b) => `${b}`).join('')).toBe(STREAM[CODE_CH0_2V5]);
  });

  it('CS 高后再拉低，不给起始位（DI 全 0）就不出数：DO 一直高阻', () => {
    const { m } = adcBench('ad-nostart');
    m.idle();
    m.csLow();
    for (let i = 0; i < 4; i++) m.pulse(false); // 四个沿全是 0：还在等起始位
    expect(m.readDo(), '没给起始位：DO 还在高阻（上拉读 1）').toBe(1);
    m.pulse(true); // 现在给了起始位
    m.pulse(true); // SGL/DIF=1
    m.pulse(false); // ODD/SIGN=0
    const bits: number[] = [m.readDo()];
    for (let i = 0; i < 15; i++) bits.push(m.clockBit());
    m.idle();
    expect(bits.map((b) => `${b}`).join('')).toBe(STREAM[CODE_CH0_2V5]);
  });

  it('16 位送完后 DO 保持低，直到 CS 拉高（手册第 8 条）；转换中 CS 拉高立刻回高阻', () => {
    const { sim, m } = adcBench('ad-keeplow');
    m.startConversion(1, 0);
    m.readDo(); // 虚位那拍
    for (let i = 0; i < 15; i++) m.clockBit(); // 15 位全送完
    for (let i = 0; i < 4; i++) expect(m.clockBit(), `送完后第 ${i + 1} 拍 DO 还是低`).toBe(0);
    expect(vOf(sim, 'ad-keeplow.do')).toBeLessThan(0.4);
    m.idle();
    expect(vOf(sim, 'ad-keeplow.do'), 'CS 拉高后回高阻').toBeGreaterThan(4.9);
    // 转换中拉高片选：DO 立刻高阻
    m.startConversion(1, 0);
    m.write(CLK | DI); // 一个上升沿
    m.idle(); // CS 高
    expect(vOf(sim, 'ad-keeplow.do'), '转换中 CS 拉高：立刻高阻').toBeGreaterThan(4.9);
  });

  it('没接电源：报「没接电源」的诊断，DO 不出数（上拉读 1）', () => {
    const sim = new CircuitSim();
    sim.load({
      version: 1,
      parts: [
        part('stc89c52rc', 'u1'),
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('adc0832', 'ad1'),
        part('resistor', 'rpu', { resistance: 10000 }),
      ],
      wires: [
        wire('u1.P32', 'ad1.cs'),
        wire('u1.P33', 'ad1.clk'),
        wire('u1.P34', 'ad1.di'),
        wire('u1.P35', 'ad1.do'),
        wire('g1.gnd', 'ad1.gnd'), // 只接地，VCC 悬空
        wire('v1.vcc', 'rpu.a'),
        wire('rpu.b', 'ad1.do'),
      ],
    });
    sim.start(CLK_HZ);
    const m = new AdcMaster(sim);
    m.csLow();
    m.pulse(true);
    m.pulse(true);
    m.pulse(false);
    const bits: number[] = [m.readDo()];
    for (let i = 0; i < 8; i++) bits.push(m.clockBit());
    expect(bits.map((b) => `${b}`).join(''), '没电：DO 高阻，上拉读 1').toBe('111111111');
    const issues = sim.getIssues().map((i) => i.message).join('；');
    expect(issues).toContain('没接电源');
  });
});
