/**
 * ADC0832：8 位逐次逼近模数转换芯片，双通道，串行读结果（MICROWIRE 三线 + 片选）。
 *
 * 手册出处（2026-12-20 查证，写给后来照抄的人）：
 * - TI《ADC0831-N/ADC0832-N/ADC0834-N/ADC0838-N 8-Bit Serial I/O A/D Converters with
 *   Multiplexer Options》SNAS531B（1999-08 / REV 2013-03，ti.com/lit/ds/symlink/adc0831-n.pdf）；
 *   原始 NSC 版 DS005583（2002-07）同样文字。引用都按 SNAS531B 的节名。
 * - 引脚（Connection Diagrams，ADC0832-N PDIP「Top View」，DIP-8）：1 CS̅、2 CH0、3 CH1、
 *   4 GND、5 DI、6 DO、7 CLK、8 VCC。VREF 片内连死到 VCC（同页「COM internally connected to
 *   GND. VREF internally connected to VCC」）→ 满量程 = VCC，1 LSB = VCC/256（Reference
 *   Considerations：「1 LSB equals VREF/256」）。
 * - 转换式（Zero Error / Full-Scale 节）：00→01 的转换点在理想 ½ LSB（9.8mV @5V）、FE→FF 在
 *   满量程下 1.5 LSB → 码 = round_half_up((V+ − V−) × 256 / VREF)，夹 0~255；
 *   「For VIN(−) ≥ VIN(+) the digital output code will be 0000 0000」→ 负差一律 0。
 *   单端模式 V− = COM = 片内地（Table 6）；差分模式 V± 按 ODD/SIGN 定向（Table 7：
 *   SGL/DIF=0、ODD/SIGN=0 → CH0+/CH1−；ODD/SIGN=1 → CH1+/CH0−）。
 * - 时序（Functional Description「THE DIGITAL INTERFACE」第 1~9 条 + Figure 19「ADC0832
 *   Timing」）：
 *   ① CS̅ 拉低开始，整个转换期间保持低；CS̅ 高时「All internal registers are cleared」。
 *   ② CLK 每个上升沿把 DI 上的电平收进地址移位寄存器；起始位 = DI 上的第一个 1（前面的 0
 *      一律不理），后面跟 2 位通道字：SGL/DIF、ODD/SIGN（Table 6/7 的列序）。
 *   ③ 通道字收完后 DI 被禁用（时序图 DI 行：DON'T CARE (DI DISABLED UNTIL NEXT CONVERSION
 *      CYCLE)），手册第 4 条「the DI line is disabled (it no longer accepts data)」。
 *   ④ DO 脱离高阻，先送一位虚位 0（第 5 条「provides a leading zero」）；Figure 19 里虚位占
 *      时钟 3、MSB FIRST DATA 占时钟 4~11（位 7..0）、LSB FIRST DATA 占时钟 12~18（位
 *      1..7(MSB)）——LSB 流和 MSB 流共用 D0 这一位（第 8 条：LSB 先的数据自动跟在 MSB 先的
 *      数据流后面），所以 MSB 8 位之后还有 7 位。
 *   ⑤ 数据位都在 CLK 的下降沿更新（第 6 条「appears at the DO line on each falling edge」）。
 *   ⑥ 7 位 LSB 流送完后「The DO line then goes low and stays low until CS is returned high」。
 *   ⑦ 再要转换：CS̅ 必须先拉高再拉低（第 9 条）。
 * - 电气（Digital and DC Characteristics）：VIN(1) ≥ 2.0V、VIN(0) ≤ 0.8V（引擎 logic() 的
 *   阈值就是这对）；DO 推挽输出（VOUT(1) ≥ 2.4V @ −360µA、VOUT(0) ≤ 0.4V @ 1.6mA），
 *   CS̅ 高时 DO 高阻（t1H/t0H）；DI/CLK/CS 是输入（±1µA 漏电流）。DI 本身是输入脚，芯片从不
 *   驱动它；「DI 高阻」在仿真里体现在：DI 上的电平只在地址段被理睬，之后的状态机不再读它。
 *
 * 仿真里的简化（都写进了帮助文案）：
 * - 转换结果在虚位那拍按当时的引脚电压一次算好（真芯片是逐次逼近，8 个时钟各比一次；
 *   仿真里模拟输入不动，结果一样）；转换中改电位器，下次转换才生效。
 * - 不建模 250kHz 的时钟上限、转换 32µs 的耗时（拍数到了就出数），也不建模模拟输入上的
 *   采样尖峰电流。
 * - 时钟暂停在低电平是可以的（手册 Note 10 允许），仿真里天生如此。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, EdgeTracker, type StampSink } from '../../internal/device';
import { SILK, mono, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── 转换换算（导出给测试和帮助页复用） ─────────────────────────

/** DO 输出内阻（Ω），和引擎里其它「推挽 ≈50Ω」的元件一致（DS1302 的 I/O、PCF8591 的 SDA） */
export const ADC0832_ROUT = 50;

/**
 * 手册转换式：码 = round_half_up(Vdiff × 256 / VREF)，夹 0~255；Vdiff ≤ 0 → 0。
 * round_half_up：半 LSB 压线算进高码（手册 Zero Error 节：00→01 转换点 = 理想 ½ LSB）。
 */
export function adc0832Code(vdiff: number, vref: number): number {
  if (!(vdiff > 0)) return 0;
  const n = Math.floor((vdiff * 256) / vref + 0.5);
  return Math.min(255, Math.max(0, n));
}

/** 虚位之后的完整输出流：MSB 先 8 位 + LSB 先 7 位（Figure 19 的时钟 4~18） */
export function adc0832Stream(code: number): number[] {
  const out: number[] = [];
  for (let i = 7; i >= 0; i--) out.push((code >> i) & 1); // D7..D0
  for (let i = 1; i <= 7; i++) out.push((code >> i) & 1); // D1..D7（D0 共用）
  return out;
}

// ───────────────────────── 运行模型 ─────────────────────────

type Phase = 'idle' | 'addr' | 'conv';

export class Adc0832Device extends BaseDevice {
  override readonly isSequential = true; // 串行时序按沿走：不走签名去重

  private phase: Phase = 'idle';
  /** 地址段：起始位收到没有、SGL/DIF、ODD/SIGN 已经收了几个 */
  private gotStart = false;
  private addrCnt = 0;
  private sgl = 1;
  private odd = 0;
  /** DO 已经送了几个位：-1 = 还在高阻；0 = 虚位；1~8 = MSB 先的 D7..D0；9~15 = LSB 先的 D1..D7；≥16 = 保持低 */
  private outIdx = -1;
  /** 虚位那拍锁存的转换结果 */
  private result = 0;
  /** DO 现在驱动的电平；null = 高阻 */
  private doOut: 0 | 1 | null = null;
  private powered = false;
  private readonly et = new EdgeTracker(this, ['cs', 'clk', 'di']);

  constructor(part: PartInst) {
    super(part);
  }

  /** CS̅ 高：内部寄存器全部清零（手册第 9 条），DO 回高阻 */
  private toIdle(): void {
    this.phase = 'idle';
    this.gotStart = false;
    this.addrCnt = 0;
    this.sgl = 1;
    this.odd = 0;
    this.outIdx = -1;
    this.result = 0;
    this.doOut = null;
  }

  /** CS̅ 拉低：开始等起始位 */
  private beginConv(): void {
    this.phase = 'addr';
    this.gotStart = false;
    this.addrCnt = 0;
    this.sgl = 1;
    this.odd = 0;
    this.outIdx = -1;
    this.doOut = null;
  }

  /** 当前通道字下的差分输入电压（V）。单端：V− = 片内 COM = 地（Table 6）；差分按 Table 7 定向 */
  private vinDiff(): number {
    const ch0 = this.host.v('ch0');
    const ch1 = this.host.v('ch1');
    const ch = (v: number): number => (Number.isFinite(v) ? v : 0); // 悬空的模拟输入按 0V（照 PCF8591 的口径）
    if (this.sgl === 1) {
      // 单端：ODD/SIGN 选通道，另一头是片内 COM（地）
      return this.odd === 1 ? ch(ch1) : ch(ch0);
    }
    // 差分：ODD/SIGN 定极性（手册 Table 7）
    return this.odd === 1 ? ch(ch1) - ch(ch0) : ch(ch0) - ch(ch1);
  }

  private checkPower(): void {
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
  }

  override reset(): void {
    this.toIdle(); // 重新开始仿真 = 断电重上电：状态清零
  }

  override sync(): boolean {
    this.checkPower();
    if (!this.powered) {
      if (this.doOut !== null) {
        this.doOut = null;
        return true;
      }
      return false;
    }
    this.et.begin();
    const oldOut = this.doOut;
    const cs = this.et.level01('cs', 1); // CS 悬空按没选中（真电路有上拉/单片机驱动）
    if (cs === 1) {
      if (this.phase !== 'idle') this.toIdle(); // 拉高片选：寄存器清零、DO 高阻（手册第 9 条）
    } else {
      if (this.phase === 'idle') this.beginConv();
      const sRose = this.et.rose('clk');
      const sFell = this.et.fell('clk');
      if (this.phase === 'addr' && sRose) {
        // 上升沿收 DI。起始位 = 第一个 1，前面的 0 一律不理（手册第 3 条）
        const b = this.et.level01('di', 0) === 1 ? 1 : 0;
        if (!this.gotStart) {
          if (b === 1) this.gotStart = true;
        } else {
          this.addrCnt++;
          if (this.addrCnt === 1) this.sgl = b;
          else if (this.addrCnt === 2) {
            this.odd = b;
            this.phase = 'conv'; // 通道字收完：DI 禁用（时序图 DON'T CARE），开始等虚位
            this.outIdx = -1;
          }
        }
      } else if (this.phase === 'conv' && sFell) {
        // 下降沿出位（手册第 6 条）。虚位那拍按当时的电压算好整个结果（手册第 4~6 条：
        // 通道字收完 → 半个时钟建立 → 虚位 → 8 个下降沿出 MSB 先的结果）
        this.outIdx++;
        if (this.outIdx === 0) {
          this.result = adc0832Code(this.vinDiff(), this.host.vcc);
          this.doOut = 0; // 虚位 0
        } else if (this.outIdx <= 8) {
          this.doOut = ((this.result >> (8 - this.outIdx)) & 1) as 0 | 1; // MSB 先：D7..D0
        } else if (this.outIdx <= 15) {
          this.doOut = ((this.result >> (this.outIdx - 8)) & 1) as 0 | 1; // LSB 先：D1..D7（D0 共用）
        } else {
          this.doOut = 0; // 送完保持低，直到 CS 拉高（手册第 8 条）
        }
      }
    }
    this.et.end();
    return this.doOut !== oldOut; // 只有 DO 的驱动电平真变了才要重解
  }

  override stamp(s: StampSink): void {
    if (!this.powered) {
      // 没电：所有脚高阻漏电
      for (const p of ['vcc', 'gnd', 'cs', 'ch0', 'ch1', 'di', 'do', 'clk']) s.g(this.host.node(p), 0, 1e-9);
      return;
    }
    const doNode = this.host.node('do');
    if (this.doOut === 1) {
      s.g(doNode, 0, 1 / ADC0832_ROUT); // 推挽输出高
      s.i(0, doNode, this.host.vcc / ADC0832_ROUT);
    } else if (this.doOut === 0) {
      s.g(doNode, 0, 1 / ADC0832_ROUT); // 推挽输出低（虚位、送 0 位、送完保持低）
    } else {
      s.g(doNode, 0, 1e-9); // 高阻（CS̅ 高；漏电流 ±3µA 以下，忽略）
    }
    // CS̅/CLK/DI 是输入脚，±1µA 级漏电；CH0/CH1 是高阻模拟输入，不打票（照 PCF8591 的 AIN）
    s.g(this.host.node('cs'), 0, 1e-7);
    s.g(this.host.node('clk'), 0, 1e-7);
    s.g(this.host.node('di'), 0, 1e-7);
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'do' || this.doOut === null) return 0;
    const v = this.host.v('do');
    if (!Number.isFinite(v)) return 0;
    return (this.doOut === 1 ? this.host.vcc - v : -v) / ADC0832_ROUT * 1000; // mA，流出为正
  }

  override view(): unknown {
    return {
      cs: this.phase !== 'idle',
      single: this.sgl === 1,
      ch: this.odd,
      code: this.result,
      bits: this.outIdx,
      doHiZ: this.doOut === null,
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    this.checkPower();
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `ADC0832（${this.part.label ?? this.part.id}）没接电源：VCC 接 5V、GND 接地，不然它不出数`,
      });
    }
  }
}

// ───────────────────────── 元件定义（DIP-8 画法，和 AT24C02 / DS1302 一个风格） ─────────────────────────

/** 左列 y（脚 1~4：CS CH0 CH1 GND）、右列 y（脚 8~5：VCC CLK DO DI） */
const Y8 = [12, 31, 50, 69];

const adc0832Svg = (): string => {
  let s = rectFill(14, 4, 72, 74, '#23252a', 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M45 4 A5 5 0 0 0 55 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(50, 24, 'ADC0832', 10, '#d6dae0');
  s += text(50, 35, '8 位 AD 转换', 7, '#8a8f96');
  const left = [
    { y: Y8[0], t: 'CS' },
    { y: Y8[1], t: 'CH0' },
    { y: Y8[2], t: 'CH1' },
    { y: Y8[3], t: 'GND' },
  ];
  const right = [
    { y: Y8[0], t: 'VCC' },
    { y: Y8[1], t: 'CLK' },
    { y: Y8[2], t: 'DO' },
    { y: Y8[3], t: 'DI' },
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

/** 运行读数：通道、模式、最近一次转换结果画在芯片本体下半截（真芯片没这功能，这是把内部状态画出来） */
const adc0832State = (_part: PartInst, state: unknown): string => {
  const st = (state ?? {}) as { cs?: boolean; single?: boolean; ch?: number; code?: number };
  if (!st || typeof st.code !== 'number') return '';
  let out = '';
  if (!st.cs) out += mono(50, 52, '待机（CS 高）', 6.5, SILK);
  else {
    const mode = st.single ? '单端' : '差分';
    out += mono(50, 52, `通道 ${st.ch ?? 0}（${mode}）`, 7, '#d6dae0');
    out += mono(50, 64, `读数 ${String(st.code).padStart(3, '0')}`, 7.5, '#9fe6b8');
    const mv = Math.round(((st.code * 5) / 256) * 100) / 100; // U = 码 × LSB = 码 × VCC/256（手册）
    out += mono(50, 74, `${mv.toFixed(2)}V`, 7, SILK);
  }
  return out;
};

const adc0832Def: PartDef = {
  type: 'adc0832',
  name: 'ADC0832 模数转换器',
  category: 'sense',
  description:
    '8 位串行 AD 转换芯片，两个模拟输入通道。CS、CLK、DI、DO 四根线接单片机口线，CLK 上升沿送通道、下降沿出结果（高位在前）。量到的电压按 满量程=VCC 换成 0~255 的数',
  refPrefix: 'AD',
  size: { w: 100, h: 84 },
  pins: [
    { name: 'cs', x: 0, y: Y8[0], kind: 'input', label: 'CS', description: '片选：拉低才开始转换，拉高结束并清零' },
    { name: 'ch0', x: 0, y: Y8[1], kind: 'input', label: 'CH0', description: '模拟输入 0（接电位器 / 传感器分压点）' },
    { name: 'ch1', x: 0, y: Y8[2], kind: 'input', label: 'CH1', description: '模拟输入 1（单端用时接地，和 CH0 配对可做差分）' },
    { name: 'gnd', x: 0, y: Y8[3], kind: 'power', label: 'GND', description: '地' },
    { name: 'vcc', x: 100, y: Y8[0], kind: 'power', label: 'VCC', description: '5V 电源（兼做基准：满量程 = VCC）' },
    { name: 'clk', x: 100, y: Y8[1], kind: 'input', label: 'CLK', description: '串行时钟：上升沿进通道字，下降沿出结果' },
    { name: 'do', x: 100, y: Y8[2], kind: 'output', label: 'DO', description: '转换结果输出（接单片机 IO 读；片选高时高阻）' },
    { name: 'di', x: 100, y: Y8[3], kind: 'input', label: 'DI', description: '控制字进：起始位 1 + SGL/DIF + ODD/SIGN，收完就不再理它' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: adc0832Svg,
  svgState: adc0832State,
};

export const ADC0832_PARTS: ExtraPart[] = [{ def: adc0832Def, create: (part) => new Adc0832Device(part) }];
