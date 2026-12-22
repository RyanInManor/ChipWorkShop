/**
 * PCF8591 8 位 AD/DA 转换器（I2C 从机，4 路模拟输入 + 1 路模拟输出）。
 *
 * 手册出处（2026-12-18 查证，写给后来照抄的人）：
 * - NXP PCF8591 数据手册（9397 750 01122，mouser.com/datasheet/2/302/PCF8591-3139290.pdf）：
 *   器件地址字节 = 1001 A2 A1 A0 R/W；控制字节：bit6 = 模拟输出允许（DA 用）、bit5-4 = 输入编程
 *   方式（00 = 四路单端）、bit2 = 自动增量、bit1-0 = 通道选择；
 *   **读到的字节是上一次转换的结果**，新的转换在应答时钟的下降沿开始（“dummy read” 的由来：
 *   开机第一次读要扔掉）；自动增量在转换开始时把通道号 +1；
 *   写方向第一个字节是控制字节，之后的字节逐个进 DAC（输出允许时 AOUT 立刻跟着变）；
 *   换算：AD = (Vain − AGND) / (VREF − AGND) × 255，AOUT = DA / 255 × (VREF − AGND) + AGND。
 * - 应用板接法（work/BOARD/B2/muxi-app-spec.md）：A2=VCC、A1=VSS、A0=VCC → 写 0x9A、读 0x9B；
 *   AIN0←电位器、AIN1←热敏分压、AIN2←光敏分压；AOUT→10kΩ→LED→地（DA“呼吸灯”）；
 *   EXT 接地用片内时钟、VREF 接 VCC、AGND 接地。
 * - 仿真里 LED 只有亮 / 灯灭两档（电流过了门限就亮），所以“呼吸灯”看到的是亮灭的节奏：
 *   DA 值过半（≥128）LED 亮，低于一半灭。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { I2cSlave, type I2cSlaveHooks } from './i2c-slave';
import { SILK, mono, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── 运行模型 ─────────────────────────

/** AOUT 的推挽输出内阻（Ω），和引擎里其它“推挽 ≈50Ω”的元件一致 */
const AOUT_ROUT = 50;

export class Pcf8591Device extends BaseDevice {
  override readonly isSequential = true; // I2C 状态机按沿走：不走签名去重
  /** 控制寄存器（上电复位 = 0x00：输出关、通道 0、不自动增量） */
  private ctrl = 0x00;
  /** DAC 数据寄存器 */
  private da = 0;
  /** 上一次转换的结果（读出来的是它，手册） */
  private lastResult = 0;
  private gotCtrl = false;
  private powered = true;
  private readonly bus: I2cSlave;

  constructor(part: PartInst) {
    super(part);
    this.bus = new I2cSlave(this.makeHooks(), (pin) => this.host.logic(pin));
  }

  private makeHooks(): I2cSlaveHooks {
    return {
      addrMatch: (addr7) => {
        if (!this.powered) return false;
        return addr7 === ((0b1001 << 3) | this.addrPins());
      },
      onWriteByte: (b) => {
        if (!this.gotCtrl) {
          // 写方向的第一个字节：控制寄存器
          this.ctrl = b & 0xff;
          this.gotCtrl = true;
          return true;
        }
        // 之后的字节逐个进 DAC；输出允许时 AOUT 立刻跟着变（打票读 this.da，重解就生效）
        this.da = b;
        return true;
      },
      onReadByte: () => {
        const out = this.lastResult; // 读到的是上一次转换的结果（手册）
        this.lastResult = this.convert(this.ch()); // 新的转换：应答时钟的下降沿开始（手册）
        if (this.autoInc()) this.ctrl = (this.ctrl & ~0x03) | ((this.ch() + 1) & 0x03);
        return out;
      },
      onMasterAck: () => {},
      onStart: () => {
        this.gotCtrl = false;
      },
      onStop: () => {
        this.gotCtrl = false;
      },
    };
  }

  /** 三个地址脚现在的电平（悬空按 0 算） */
  private addrPins(): number {
    const bit = (p: string): number => (this.host.logic(p) === 1 ? 1 : 0);
    return (bit('a2') << 2) | (bit('a1') << 1) | bit('a0');
  }

  /** 当前接法下的 7 位器件地址（1001 A2 A1 A0） */
  addr7(): number {
    return (0b1001 << 3) | this.addrPins();
  }

  private ch(): number {
    return this.ctrl & 0x03;
  }
  private autoInc(): boolean {
    return (this.ctrl & 0x04) !== 0;
  }
  private outEnabled(): boolean {
    return (this.ctrl & 0x40) !== 0;
  }

  /** 一路模拟输入 → 0~255。参照地 = AGND 脚（没接按 0V），满量程 = VREF 脚（没接按电源电压） */
  private convert(chNo: number): number {
    const agnd = this.host.v('agnd');
    const lo = Number.isFinite(agnd) ? agnd : 0;
    let ref = this.host.v('vref');
    if (!Number.isFinite(ref)) ref = this.host.vcc;
    ref -= lo;
    if (!(ref > 0.01)) return 0;
    const v = this.host.v(`ain${chNo}`);
    if (!Number.isFinite(v)) return 0;
    const code = Math.round(((v - lo) / ref) * 255);
    return Math.min(255, Math.max(0, code));
  }

  /** AOUT 现在该输出多少伏 */
  aoutVoltage(): number {
    const agnd = this.host.v('agnd');
    const lo = Number.isFinite(agnd) ? agnd : 0;
    let ref = this.host.v('vref');
    if (!Number.isFinite(ref)) ref = this.host.vcc;
    return lo + (this.da / 255) * (ref - lo);
  }

  override reset(): void {
    this.ctrl = 0x00;
    this.da = 0;
    this.lastResult = 0;
    this.gotCtrl = false;
    this.bus.reset();
  }

  override sync(): boolean {
    this.powered = this.host.anchored('vdd') && this.host.anchored('vss');
    return this.bus.sync();
  }

  override stamp(s: StampSink): void {
    const sda = this.host.node('sda');
    if (this.bus.drivingLow) {
      s.g(sda, 0, 1 / 50); // 应答 / 送 0 位：推低
    } else {
      s.g(sda, 0, 1e-9); // 不说话时高阻，电平交给电路里的 10kΩ 上拉
    }
    for (const p of ['scl', 'a0', 'a1', 'a2', 'osc', 'ext', 'agnd', 'vref']) {
      s.g(this.host.node(p), 0, 1e-7); // 高阻输入
    }
    // AOUT：输出允许时按 50Ω 推挽撑到目标电压；不允许时高阻
    const aout = this.host.node('aout');
    if (this.outEnabled() && this.powered) {
      s.g(aout, 0, 1 / AOUT_ROUT);
      s.i(0, aout, this.aoutVoltage() / AOUT_ROUT);
    } else {
      s.g(aout, 0, 1e-7);
    }
    // AIN 是高阻输入，不打票（引擎自然按“浮空输入不占地方”处理）
  }

  override pinCurrent(pin: string): number {
    const v = this.host.v(pin);
    if (!Number.isFinite(v)) return 0;
    if (pin === 'sda' && this.bus.drivingLow) return -v * 0.02 * 1000; // mA，拉低 = 电流流入
    if (pin === 'aout' && this.outEnabled()) {
      return ((this.aoutVoltage() - v) / AOUT_ROUT) * 1000; // mA，流出为正
    }
    return 0;
  }

  override view(): unknown {
    return {
      addrHex: `0x${(this.addr7() << 1).toString(16).toUpperCase().padStart(2, '0')}`,
      ctrl: this.ctrl,
      ch: this.ch(),
      autoInc: this.autoInc(),
      da: this.da,
      aoutOn: this.outEnabled(),
      aoutV: Math.round(this.aoutVoltage() * 100) / 100,
      last: this.lastResult,
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    this.powered = this.host.anchored('vdd') && this.host.anchored('vss');
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `PCF8591（${this.part.label ?? this.part.id}）没接电源：VDD 接 5V、VSS/AGND 接地，不然它不应答`,
      });
    }
  }
}

// ───────────────────────── 元件定义（DIP-16 画法） ─────────────────────────

/** 左列 y：脚 1~8（AIN0~3、A0~2、VSS）；右列 y：脚 16~9（VDD AOUT VREF AGND EXT OSC SCL SDA） */
const Y16 = [10, 30, 50, 70, 90, 110, 130, 150];

const pcf8591Svg = (): string => {
  let s = rectFill(14, 4, 72, 152, '#23252a', 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M45 4 A5 5 0 0 0 55 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(50, 76, 'PCF8591', 10, '#d6dae0');
  s += text(50, 88, '4 路 AD + 1 路 DA', 7, '#8a8f96');
  const left: Array<{ y: number; t: string }> = [
    { y: Y16[0], t: 'AIN0' },
    { y: Y16[1], t: 'AIN1' },
    { y: Y16[2], t: 'AIN2' },
    { y: Y16[3], t: 'AIN3' },
    { y: Y16[4], t: 'A0' },
    { y: Y16[5], t: 'A1' },
    { y: Y16[6], t: 'A2' },
    { y: Y16[7], t: 'VSS' },
  ];
  const right: Array<{ y: number; t: string }> = [
    { y: Y16[0], t: 'VDD' },
    { y: Y16[1], t: 'AOUT' },
    { y: Y16[2], t: 'VREF' },
    { y: Y16[3], t: 'AGND' },
    { y: Y16[4], t: 'EXT' },
    { y: Y16[5], t: 'OSC' },
    { y: Y16[6], t: 'SCL' },
    { y: Y16[7], t: 'SDA' },
  ];
  for (const l of left) {
    s += stub(0, l.y, 14, l.y);
    s += mono(19, l.y + 2.8, l.t, 7, '#c9ccd2', 'start');
  }
  for (const l of right) {
    s += stub(86, l.y, 100, l.y);
    s += mono(81, l.y + 2.8, l.t, 7, '#c9ccd2', 'end');
  }
  s += pins([...left.map((l) => ({ x: 0, y: l.y })), ...right.map((l) => ({ x: 100, y: l.y }))]);
  return s;
};

const pcf8591Def: PartDef = {
  type: 'pcf8591',
  name: 'PCF8591 AD/DA 转换器',
  category: 'sense',
  description:
    'I2C 总线上的 8 位 AD/DA：4 路模拟输入、1 路模拟输出。AIN 接分压点量电压，AOUT 经 10kΩ + LED 做 DA 输出。和 AT24C02 挂同一条总线（各自地址不同，互不打架）',
  refPrefix: 'PC',
  size: { w: 100, h: 160 },
  pins: [
    { name: 'ain0', x: 0, y: Y16[0], kind: 'input', label: 'AIN0', description: '模拟输入 0（应用板接电位器）' },
    { name: 'ain1', x: 0, y: Y16[1], kind: 'input', label: 'AIN1', description: '模拟输入 1（应用板接热敏电阻分压）' },
    { name: 'ain2', x: 0, y: Y16[2], kind: 'input', label: 'AIN2', description: '模拟输入 2（应用板接光敏电阻分压）' },
    { name: 'ain3', x: 0, y: Y16[3], kind: 'input', label: 'AIN3', description: '模拟输入 3（应用板空着）' },
    { name: 'a0', x: 0, y: Y16[4], kind: 'input', label: 'A0', description: '地址脚 0（应用板接 VCC = 1）' },
    { name: 'a1', x: 0, y: Y16[5], kind: 'input', label: 'A1', description: '地址脚 1（应用板接地 = 0）' },
    { name: 'a2', x: 0, y: Y16[6], kind: 'input', label: 'A2', description: '地址脚 2（应用板接 VCC = 1）' },
    { name: 'vss', x: 0, y: Y16[7], kind: 'power', label: 'VSS', description: '数字地' },
    { name: 'vdd', x: 100, y: Y16[0], kind: 'power', label: 'VDD', description: '5V 电源' },
    { name: 'aout', x: 100, y: Y16[1], kind: 'output', label: 'AOUT', description: 'DA 模拟输出（应用板经 10kΩ 接 LED）' },
    { name: 'vref', x: 100, y: Y16[2], kind: 'input', label: 'VREF', description: '基准电压（应用板接 VCC）' },
    { name: 'agnd', x: 100, y: Y16[3], kind: 'power', label: 'AGND', description: '模拟地' },
    { name: 'ext', x: 100, y: Y16[4], kind: 'input', label: 'EXT', description: '接地 = 用片内时钟（应用板这么接）' },
    { name: 'osc', x: 100, y: Y16[5], kind: 'output', label: 'OSC', description: '片内时钟输出（可不接）' },
    { name: 'scl', x: 100, y: Y16[6], kind: 'io', label: 'SCL', description: 'I2C 时钟（要 10kΩ 上拉）' },
    { name: 'sda', x: 100, y: Y16[7], kind: 'io', label: 'SDA', description: 'I2C 数据（要 10kΩ 上拉）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: pcf8591Svg,
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as {
      addrHex?: string;
      ch?: number;
      last?: number;
      da?: number;
      aoutOn?: boolean;
      aoutV?: number;
    };
    let out = '';
    if (st.addrHex) out += mono(50, 100, `地址 ${st.addrHex}`, 6.5, SILK);
    if (typeof st.ch === 'number') out += mono(50, 112, `通道 ${st.ch}`, 7, '#d6dae0');
    if (typeof st.last === 'number') out += mono(50, 124, `读数 ${String(st.last).padStart(3, '0')}`, 7, '#9fe6b8');
    if (st.aoutOn) {
      out += text(50, 137, `DA 输出 ${(st.aoutV ?? 0).toFixed(1)}V`, 6.5, '#ffb14e');
    }
    return out;
  },
};

export const PCF8591_PARTS: ExtraPart[] = [{ def: pcf8591Def, create: (part) => new Pcf8591Device(part) }];
