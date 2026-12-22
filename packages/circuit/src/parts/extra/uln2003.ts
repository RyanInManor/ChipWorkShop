/**
 * ULN2003 七路达林顿驱动阵列（DIP-16）。
 *
 * 电气模型按 onsemi ULN2003A/D 数据手册做（Publication Order Number ULN2003A/D，2025-06 Rev 1，
 * PDF 存 work/Q/q58-uln2003/datasheet/uln2003a-onsemi.pdf）。期望值全部用独立脚本算过
 * （work/Q/q58-uln2003/calc_model.py），不心算。
 *
 * 每一路（手册 Figure 1 Representative Schematic：输入串 2.7kΩ、第一颗管子基极对地 5.0kΩ、
 * 级间 3.0kΩ、两级 be 结）：
 * - 输入级是负载：OFF 段输入电阻 7700Ω（2.7k 串 5.0k）；输入过门槛后导通，导通段动态电阻
 *   RON_IN（由内部网络导通段斜率反推，calc_model.py 里现算 ≈11.4kΩ）。
 *   门槛 VF_IN = 2×0.65V(be 结) + 2700Ω×(1.3V/5000Ω) ≈ 2.0V，取 2.0V。
 *   手册对照：VI(on) max 2.4V（VCE=2.0V、IC=200mA）；II(on) typ 0.93mA @ VI=3.85V；
 *   Figure 6 典型曲线 @5V ≈1.1mA。模型 @5V 硬驱动 ≈0.91mA（"约 1 毫安"）。
 *   3.85V 点模型 0.66mA，比手册 typ 低：真曲线低电流段是弯的，两段直线优先保门槛和 5V 点（简化，见 summary）。
 * - 输出集电极开路：ON 态 V_out = VF_OUT + I×RON_OUT，由手册 VCE(sat) 三个 typ 点
 *   （100mA→0.85V、200mA→0.95V、350mA→1.1V）直线拟合；OFF 态只剩漏电导（手册 ICEX
 *   max 100µA @ 50V/+85°C，常温更小，按近似开路）。只能灌入（拉低），不能输出高。
 * - COM（9 脚）是 7 颗续流二极管的公共阴极（手册 Figure 1）：钳位 vf=1.5V、ron=1.43Ω
 *   （手册 VF typ 1.5V / max 2.0V @ IF=350mA）。仿真里没有电感，正常接法（COM 接负载电源
 *   正极）时钳位不导通；COM 接地会把输出钳到 1.5V——这是测试钉住的考点。
 * - GND（8 脚）不接：整片不工作（内部全浮空），诊断里提醒。
 * - 不建模：驱动不足时的灌电流上限（真芯片受基极电流限制，弱驱动灌不到 500mA）、达林顿的
 *   0.25µs 开关延时、输入 15pF 电容。输出电流超过 500mA（手册 IC 连续上限）会出诊断。
 *
 * 51 直驱的实测（教学重点，单元测试钉住）：准双向口锁存 1 是 10kΩ 上拉，带 ULN2003 输入
 * 负载时引脚电压掉到 ≈2.13V、输入电流 ≈0.29mA——够 2V 门槛，通道照常导通（灯、电机这类
 * 几十毫安以内的负载带得动）；P0 开漏直驱不行（漏电流 µA 级，通道不通），要加上拉。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { glow, mono, pins, rectFill, SILK, stub, text } from '../svg';

// ───────────────────────── 模型常数（导出给测试 / 帮助页复用，出处见文件头） ─────────────────────────

/** 输入 OFF 段等效电阻（Ω）：手册 Figure 1 的 2.7kΩ 串联 + 5.0kΩ 分流 */
export const IN_R_OFF = 7700;
/** 输入导通门槛（V）：两颗 be 结（2×0.65V）+ 2.7kΩ 上分掉的 1.3V/5000Ω×2700Ω ≈ 2.0V。手册 VI(on) max 2.4V */
export const IN_VF = 2.0;
/** 输入导通段动态电阻（Ω）：内部网络导通段斜率的等效值，calc_model.py 算出 */
export const IN_RON = 11391;
/** 输入二极管电流达到这个值（mA，=1µA）判通道导通。手册 Figure 4：输入电流约 100µA 起输出开始爬 */
export const I_ON_MA = 0.001;
/** 输出 ON 态饱和特性的分段线性：V_out = OUT_VF + I×OUT_RON（手册 VCE(sat) typ 三点拟合） */
export const OUT_VF = 0.75;
export const OUT_RON = 1.0;
/** COM 续流二极管钳位（手册 VF typ 1.5V / max 2.0V @ IF=350mA → ron=(2.0−1.5)/0.35） */
export const CLAMP_VF = 1.5;
export const CLAMP_RON = 1.43;
/** 通道数 */
export const CH_COUNT = 7;
/** 单路连续电流上限（mA，手册 Maximum Ratings：Collector Current - Continuous 500mA），超出报诊断 */
export const SINK_LIMIT_MA = 500;
/** OFF 输出漏电导（S）。手册 ICEX max 100µA @ 50V/+85°C，常温小几个量级，按近似开路 */
export const OUT_LEAK_S = 1e-9;

const CH_Y = [10, 25, 40, 55, 70, 85, 100]; // 7 路引脚的 y（左右两列同高）

// ───────────────────────── 运行模型 ─────────────────────────

export class Uln2003Device extends BaseDevice {
  /** 每路导通与否。由 postSolve 按输入二极管电流更新（组合逻辑：输入电压 → 输出导通） */
  private modes: boolean[] = new Array(CH_COUNT).fill(false);

  override reset(): void {
    this.modes = new Array(CH_COUNT).fill(false);
  }

  /** 振荡收尾用：全关，打票线性有界 */
  override oscSafeState(): void {
    this.modes = new Array(CH_COUNT).fill(false);
  }

  /** 工作点是解出来的派生状态：签名去重跳过解方程时要按快照恢复 */
  override captureOps(): unknown {
    return this.modes.map((m) => (m ? 1 : 0)).join('');
  }
  override restoreOps(s: unknown): void {
    const str = typeof s === 'string' ? s : '';
    this.modes = Array.from({ length: CH_COUNT }, (_, i) => str[i] === '1');
  }

  override postSolveSignature(): string {
    return this.modes.map((m) => (m ? 1 : 0)).join('');
  }

  private inKey(i: number): string {
    return `${this.part.id}#in${i + 1}`;
  }
  private outKey(i: number): string {
    return `${this.part.id}#out${i + 1}`;
  }
  private clampKey(i: number): string {
    return `${this.part.id}#clamp${i + 1}`;
  }

  override stamp(s: StampSink): void {
    const gnd = this.host.node('gnd');
    // GND 脚没接线时给个 10MΩ 的对地弱锚（矩阵不奇异，芯片实际上不工作，诊断会提醒）
    s.g(gnd, 0, 1e-7);
    for (let i = 0; i < CH_COUNT; i++) {
      const nin = this.host.node(`in${i + 1}`);
      // 输入级负载：OFF 段 7.7kΩ 恒在；过门槛后输入二极管导通（电流 = (V−2V)/11.4kΩ）
      s.g(nin, gnd, 1 / IN_R_OFF);
      s.diode(this.inKey(i), nin, gnd, IN_VF, IN_RON, this.modes[i]);
      const nout = this.host.node(`out${i + 1}`);
      if (this.modes[i]) {
        // 导通：集电极开路拉低，V_out = 0.75V + I×1Ω（手册 VCE(sat) typ 拟合线）
        s.diode(this.outKey(i), nout, gnd, OUT_VF, OUT_RON);
      } else {
        // 截止：输出悬空（只剩漏电导），上拉电阻说了算
        s.g(nout, gnd, OUT_LEAK_S);
      }
      // 续流二极管：输出 → COM（手册 Figure 1），正常接法下不导通
      s.diode(this.clampKey(i), nout, this.host.node('com'), CLAMP_VF, CLAMP_RON);
    }
  }

  /** 组合逻辑：读输入二极管电流，定每路导通与否。变了要重解 */
  override postSolve(): boolean {
    let changed = false;
    for (let i = 0; i < CH_COUNT; i++) {
      const on = this.host.diodeI(this.inKey(i)) >= I_ON_MA;
      if (on !== this.modes[i]) {
        this.modes[i] = on;
        changed = true;
      }
    }
    return changed;
  }

  /** 流进芯片的电流（mA，>0） */
  private inputMa(i: number): number {
    const v = this.host.v(`in${i + 1}`);
    if (!Number.isFinite(v)) return 0;
    return (v / IN_R_OFF) * 1000 + this.host.diodeI(this.inKey(i));
  }
  /** 灌进输出脚的电流（mA，>0）：输出二极管 + 续流二极管 */
  private sinkMa(i: number): number {
    return this.host.diodeI(this.outKey(i)) + this.host.diodeI(this.clampKey(i));
  }

  override pinCurrent(pin: string): number {
    // 约定：正 = 从引脚流出元件。输入/输出电流都是流进芯片 → 取负
    const m = /^in(\d)$/.exec(pin);
    if (m) return -this.inputMa(Number(m[1]) - 1);
    const mo = /^out(\d)$/.exec(pin);
    if (mo) return -this.sinkMa(Number(mo[1]) - 1);
    if (pin === 'com') {
      let sum = 0;
      for (let i = 0; i < CH_COUNT; i++) sum += this.host.diodeI(this.clampKey(i));
      return sum; // 续流电流从 COM 脚流出
    }
    if (pin === 'gnd') {
      let sum = 0;
      for (let i = 0; i < CH_COUNT; i++) sum += this.inputMa(i) + this.host.diodeI(this.outKey(i));
      return sum; // 输入回路和灌电流都从 GND 脚流出
    }
    return 0;
  }

  override view(): unknown {
    return {
      on: this.modes.slice(),
      sinkMa: Array.from({ length: CH_COUNT }, (_, i) => Math.round(this.sinkMa(i) * 1000) / 1000),
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    const label = this.part.label ?? this.part.id;
    if (!this.host.wired('gnd')) {
      out.push({
        partId: this.part.id,
        pin: 'gnd',
        severity: 'warning',
        message: `ULN2003（${label}）的 GND（8 脚）没接线，整片不会工作。把它接到地上`,
      });
    }
    for (let i = 0; i < CH_COUNT; i++) {
      const ma = this.host.diodeI(this.outKey(i));
      if (ma > SINK_LIMIT_MA) {
        out.push({
          partId: this.part.id,
          pin: `out${i + 1}`,
          severity: 'warning',
          message: `ULN2003（${label}）的 OUT${i + 1} 在灌 ${Math.round(ma)}mA，超过单路 500mA 的连续上限，真芯片会过热。负载太大就换更大的驱动或几路并联`,
        });
      }
    }
  }
}

// ───────────────────────── 画法（DIP-16，按真实脚序：左 1~7、8=GND、9=COM、右 16~10） ─────────────────────────

const BODY = '#23252a';

function ulnSvg(): string {
  let s = rectFill(14, 4, 102, 110, BODY, 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M60 4 A5 5 0 0 0 70 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(65, 46, 'ULN2003', 11, '#d6dae0');
  s += text(65, 58, '7 路达林顿驱动', 7, '#8a8f96');
  s += text(65, 70, '输入高 → 输出拉低', 7, '#8a8f96');
  const left = ['IN1', 'IN2', 'IN3', 'IN4', 'IN5', 'IN6', 'IN7'];
  const right = ['OUT1', 'OUT2', 'OUT3', 'OUT4', 'OUT5', 'OUT6', 'OUT7'];
  for (let i = 0; i < CH_COUNT; i++) {
    const y = CH_Y[i];
    s += stub(0, y, 14, y);
    s += mono(20, y + 2.8, left[i], 7, '#c9ccd2', 'start');
    s += mono(15.5, y + 2.8, String(i + 1), 5.5, SILK, 'start'); // DIP 脚号 1~7
    s += stub(116, y, 130, y);
    s += mono(112, y + 2.8, right[i], 7, '#c9ccd2', 'end');
    s += mono(114.5, y + 2.8, String(16 - i), 5.5, SILK, 'end'); // DIP 脚号 16~10
  }
  // 8=GND（左下）、9=COM（右下）
  s += stub(0, 114, 14, 114);
  s += mono(20, 116.8, 'GND', 7, '#c9ccd2', 'start');
  s += mono(15.5, 110.5, '8', 5.5, SILK, 'start');
  s += stub(116, 114, 130, 114);
  s += mono(112, 116.8, 'COM', 7, '#c9ccd2', 'end');
  s += mono(114.5, 110.5, '9', 5.5, SILK, 'end');
  const pinList: Array<{ x: number; y: number }> = [];
  for (const y of CH_Y) {
    pinList.push({ x: 0, y }, { x: 130, y });
  }
  pinList.push({ x: 0, y: 114 }, { x: 130, y: 114 });
  s += pins(pinList);
  return s;
}

function ulnSvgState(_part: PartInst, state: unknown): string {
  const on = (state as { on?: boolean[] })?.on ?? [];
  let out = '';
  for (let i = 0; i < CH_COUNT; i++) {
    const cy = CH_Y[i];
    if (on[i]) {
      out += glow(123, cy, 2.8, '#3ecf6e') + `<circle cx="123" cy="${cy}" r="2.8" fill="#3ecf6e" stroke="none"/>`;
    } else {
      out += `<circle cx="123" cy="${cy}" r="2.8" fill="#6f757e" stroke="none"/>`;
    }
  }
  return out;
}

const uln2003Def: PartDef = {
  type: 'uln2003',
  name: 'ULN2003 驱动阵列',
  category: 'logic',
  description: '七路达林顿：输入高 → 输出拉低。口线带不动的灯、继电器、电机接它，输出只能灌入不能送高',
  refPrefix: 'UL',
  size: { w: 130, h: 118 },
  pins: [
    { name: 'in1', x: 0, y: 10, kind: 'input', label: 'IN1', description: '1 脚。高电平（≥2V）→ OUT1 拉低' },
    { name: 'in2', x: 0, y: 25, kind: 'input', label: 'IN2', description: '2 脚。高电平 → OUT2 拉低' },
    { name: 'in3', x: 0, y: 40, kind: 'input', label: 'IN3', description: '3 脚。高电平 → OUT3 拉低' },
    { name: 'in4', x: 0, y: 55, kind: 'input', label: 'IN4', description: '4 脚。高电平 → OUT4 拉低' },
    { name: 'in5', x: 0, y: 70, kind: 'input', label: 'IN5', description: '5 脚。高电平 → OUT5 拉低' },
    { name: 'in6', x: 0, y: 85, kind: 'input', label: 'IN6', description: '6 脚。高电平 → OUT6 拉低' },
    { name: 'in7', x: 0, y: 100, kind: 'input', label: 'IN7', description: '7 脚。高电平 → OUT7 拉低' },
    { name: 'gnd', x: 0, y: 114, kind: 'power', label: 'GND', description: '8 脚。地，不接整片不工作' },
    { name: 'com', x: 130, y: 114, kind: 'power', label: 'COM', description: '9 脚。续流二极管公共端，接负载电源正极（驱动继电器/电机时要接，纯电阻可以不接）' },
    { name: 'out1', x: 130, y: 10, kind: 'output', label: 'OUT1', description: '16 脚。集电极开路：导通时拉低（≈0.9V），截止时悬空，只能灌入不能送高' },
    { name: 'out2', x: 130, y: 25, kind: 'output', label: 'OUT2', description: '15 脚。集电极开路输出' },
    { name: 'out3', x: 130, y: 40, kind: 'output', label: 'OUT3', description: '14 脚。集电极开路输出' },
    { name: 'out4', x: 130, y: 55, kind: 'output', label: 'OUT4', description: '13 脚。集电极开路输出' },
    { name: 'out5', x: 130, y: 70, kind: 'output', label: 'OUT5', description: '12 脚。集电极开路输出' },
    { name: 'out6', x: 130, y: 85, kind: 'output', label: 'OUT6', description: '11 脚。集电极开路输出' },
    { name: 'out7', x: 130, y: 100, kind: 'output', label: 'OUT7', description: '10 脚。集电极开路输出' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: ulnSvg,
  svgState: ulnSvgState,
};

export const ULN2003_PARTS: ExtraPart[] = [{ def: uln2003Def, create: (part) => new Uln2003Device(part) }];
