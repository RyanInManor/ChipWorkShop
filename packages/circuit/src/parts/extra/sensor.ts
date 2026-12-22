/**
 * 光敏电阻（ldr）+ 热敏电阻（ntc）：两脚无源元件，阻值跟着环境参数走。
 * 走元件插座（本目录 types.ts）：元件定义 + 运行模型都写在这一个文件里，registry.ts 自动并进元件库。
 *
 * 阻值公式和出处（2026-12-18 查证，写给后来照抄的人）：
 * - 光敏电阻按 GL5528 一档（GL55 系列 CdS，5mm）：亮阻 10~20kΩ@10lux、暗阻 ≥1MΩ（多份产品页引用
 *   同一份 GL55 系列数据手册：pedalpcb.com/product/gl5528、ifuturetech.org、marutsu.co.jp 的 GL5528.pdf）。
 *   取亮阻中点 12kΩ 当基准，照度—阻值用手册的 γ 模型：R(lux) = R10·(10/lux)^γ，γ=0.6（GL55 系列典型值）；
 *   照度低于基准两个数量级后按暗阻 1MΩ 封底（公式外推到全黑会发散，实物是有限值）。
 *   仿真参数「亮度」0~100 直接当 lux 用：0=全黑（1MΩ）、10=手册基准（12kΩ）、100=很亮（约 3.0kΩ）。
 * - 热敏电阻按 MF52 / MF58 这档常见 NTC：R25 = 10kΩ、B25/50 = 3950，−40~+125°C 工作档。
 *   B 值公式：R(T) = R25·exp(B·(1/T − 1/T25))，T 用开尔文（各 NTC 手册通用写法，如
 *   focusensing.com 的 NTC 选型指南、syzcntc.com 的 FAQ）。25°C 正好 10kΩ，−40°C 约 401.9kΩ，125°C 约 358.8Ω。
 *
 * 运行模型和电阻完全一样打票（电导 = 1/电阻）；参数是属性不是拖杆，属性面板一改，
 * 界面把整份电路重新发给引擎（applyCircuit → setCircuit → engine.load），设备带着新参数重建，立刻生效。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { fmtOhm } from '../defs-basic';
import { LABEL, mono, pathEl, rectFill, stub, text, arrowHead, line, pins } from '../svg';

// ───────────────────────── 阻值公式（导出给测试 / 帮助页复用） ─────────────────────────

/** GL5528 一档：10lux（=亮度 10）时的亮阻，取手册 10~20kΩ 的中点（Ω） */
export const LDR_R10 = 12000;
/** GL55 系列的 γ（照度每翻 10 倍，阻值缩 10^γ 倍） */
export const LDR_GAMMA = 0.6;
/** 全黑暗阻，手册值 ≥1MΩ，按 1MΩ 封底（Ω） */
export const LDR_DARK_R = 1_000_000;

/** 亮度（0~100，当 lux 用）→ 阻值。全黑 1MΩ，亮度 10 = 12kΩ，亮度 100 ≈ 3.01kΩ */
export function ldrResistance(brightness: number): number {
  const b = Number.isFinite(brightness) ? Math.min(100, Math.max(0, brightness)) : 50;
  if (b <= 0) return LDR_DARK_R;
  return Math.min(LDR_DARK_R, LDR_R10 * Math.pow(10 / b, LDR_GAMMA));
}

/** NTC 常见档：25°C 的标称阻值（Ω） */
export const NTC_R25 = 10_000;
/** NTC 的 B 值（25/50°C 档，K） */
export const NTC_B = 3950;
/** NTC 参数范围（MF52 这档的工作温度档） */
export const NTC_MIN_C = -40;
export const NTC_MAX_C = 125;

/** 温度（°C）→ 阻值，B 值公式。温度越高电阻越小：25°C = 10kΩ，0°C ≈ 33.6kΩ，100°C ≈ 697.5Ω */
export function ntcResistance(tempC: number): number {
  const t = Number.isFinite(tempC) ? Math.min(NTC_MAX_C, Math.max(NTC_MIN_C, tempC)) : 25;
  return NTC_R25 * Math.exp(NTC_B * (1 / (t + 273.15) - 1 / 298.15));
}

// ───────────────────────── 画法（两脚横放，照电阻的样子加标识） ─────────────────────────

/** 两脚传感器公共的底子：左右引线 + 参数小字（阻值文字、本体由调用者接着画）。
 *  尺寸 80×48，引脚在 (0,24) 和 (80,24)，本体 x 18~62、y 14~34（和电阻一个风格，比电阻高一点放得下两行字）。 */
function sensorBase(paramLabel: string): string {
  return (
    stub(0, 24, 18, 24) +
    stub(62, 24, 80, 24) +
    text(40, 42, paramLabel, 7, LABEL)
  );
}

/** 光敏电阻：本体里画一条 CdS 光导层的折线，顶部两道向下的箭头表示「光照进来」（课本画法） */
function ldrSvg(part: PartInst): string {
  const b = part.props?.['brightness'];
  const brightness = typeof b === 'number' ? b : typeof b === 'string' ? Number(b) : 50;
  const r = ldrResistance(brightness);
  const arrow = (x: number): string =>
    line(x, 3.5, x, 10.5, 'stroke-width="1.2"') + arrowHead(x, 12.3, 90, 3.4);
  return (
    sensorBase(`亮度 ${Number.isFinite(brightness) ? Math.round(brightness) : 50}`) +
    rectFill(18, 14, 44, 20, '#eedfae', 'rx="1.5"') +
    pathEl('M22 19 L28 29 L34 19 L40 29 L46 19 L52 29 L58 19') +
    arrow(33) +
    arrow(47) +
    text(40, 46.5, fmtOhm(r), 8, LABEL) +
    mono(9, 22.2, 'a', 7, LABEL) +
    mono(71, 22.2, 'b', 7, LABEL) +
    pins([
      { x: 0, y: 24 },
      { x: 80, y: 24 },
    ])
  );
}

/** 热敏电阻：本体干净（热敏电阻没有色环），斜穿的温度线 + t°（国标画法） */
function ntcSvg(part: PartInst): string {
  const t = part.props?.['temp'];
  const temp = typeof t === 'number' ? t : typeof t === 'string' ? Number(t) : 25;
  const r = ntcResistance(temp);
  return (
    sensorBase(`温度 ${Number.isFinite(temp) ? Math.round(temp) : 25}°C`) +
    rectFill(18, 14, 44, 20, '#eedfae', 'rx="1.5"') +
    line(14, 36, 62, 12) +
    text(64, 10.5, 't°', 7, LABEL, 'start') +
    text(40, 46.5, fmtOhm(r), 8, LABEL) +
    mono(9, 22.2, 'a', 7, LABEL) +
    mono(71, 22.2, 'b', 7, LABEL) +
    pins([
      { x: 0, y: 24 },
      { x: 80, y: 24 },
    ])
  );
}

// ───────────────────────── 运行模型（和电阻一样打票） ─────────────────────────

/** 光敏电阻：电导 = 1/阻值，阻值由「亮度」参数决定 */
export class LdrDevice extends BaseDevice {
  private a = 0;
  private b = 0;
  private r = LDR_R10;
  private lux = 50;

  override stamp(s: StampSink): void {
    this.a = this.host.node('a');
    this.b = this.host.node('b');
    this.lux = this.host.num('brightness', 50, 0, 100);
    this.r = ldrResistance(this.lux);
    s.g(this.a, this.b, 1 / this.r);
  }

  override pinCurrent(pin: string): number {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    if (Number.isNaN(va) || Number.isNaN(vb)) return 0;
    const i = ((va - vb) / this.r) * 1000; // mA，a→b 方向
    return pin === 'a' ? -i : i;
  }

  override view(): unknown {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    const ma = Math.abs(this.pinCurrent('a'));
    return {
      resistance: this.r,
      brightness: this.lux,
      currentMa: ma,
      volts: Number.isNaN(va) || Number.isNaN(vb) ? NaN : va - vb,
    };
  }
}

/** 热敏电阻（NTC）：电导 = 1/阻值，阻值由「温度」参数决定 */
export class NtcDevice extends BaseDevice {
  private a = 0;
  private b = 0;
  private r = NTC_R25;
  private temp = 25;

  override stamp(s: StampSink): void {
    this.a = this.host.node('a');
    this.b = this.host.node('b');
    this.temp = this.host.num('temp', 25, NTC_MIN_C, NTC_MAX_C);
    this.r = ntcResistance(this.temp);
    s.g(this.a, this.b, 1 / this.r);
  }

  override pinCurrent(pin: string): number {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    if (Number.isNaN(va) || Number.isNaN(vb)) return 0;
    const i = ((va - vb) / this.r) * 1000; // mA，a→b 方向
    return pin === 'a' ? -i : i;
  }

  override view(): unknown {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    const ma = Math.abs(this.pinCurrent('a'));
    return {
      resistance: this.r,
      temp: this.temp,
      currentMa: ma,
      volts: Number.isNaN(va) || Number.isNaN(vb) ? NaN : va - vb,
    };
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const ldrDef: PartDef = {
  type: 'ldr',
  name: '光敏电阻',
  category: 'sense',
  description: '光照越强电阻越小（GL5528 一档：全黑 1MΩ，很亮约 3kΩ）。串个 10kΩ 电阻分压，中点电压喂给 PCF8591 测光',
  // 自动编号用 RG（课本里光敏电阻的标法）。不能用 R：自动编号按元件类型各自计数（circuitUtil.labelFor），
  // 和电阻同一个前缀的话，画布上电阻和光敏电阻会都叫 R1
  refPrefix: 'RG',
  size: { w: 80, h: 48 },
  pins: [
    { name: 'a', x: 0, y: 24, kind: 'passive', label: 'a' },
    { name: 'b', x: 80, y: 24, kind: 'passive', label: 'b' },
  ],
  propDefs: [
    {
      key: 'brightness',
      label: '亮度',
      type: 'number',
      min: 0,
      max: 100,
      step: 1,
      help: '亮度刻度 0~100，数字当照度（lux）看：0 全黑（1MΩ），10 偏暗（12kΩ），100 很亮（约 3kΩ）',
    },
  ],
  defaultProps: { brightness: 50 },
  svg: ldrSvg,
};

const ntcDef: PartDef = {
  type: 'ntc',
  name: '热敏电阻',
  category: 'sense',
  description: '温度越高电阻越小（NTC：25°C 时 10kΩ，B=3950）。串个 10kΩ 电阻分压，中点电压喂给 PCF8591 测温',
  // 自动编号用 RT（课本里热敏电阻的标法），道理同上：别和电阻共用 R
  refPrefix: 'RT',
  size: { w: 80, h: 48 },
  pins: [
    { name: 'a', x: 0, y: 24, kind: 'passive', label: 'a' },
    { name: 'b', x: 80, y: 24, kind: 'passive', label: 'b' },
  ],
  propDefs: [
    {
      key: 'temp',
      label: '温度',
      type: 'number',
      min: -40,
      max: 125,
      step: 1,
      unit: '°C',
      help: '温度越高电阻越小（NTC）；25°C 时正好 10kΩ',
    },
  ],
  defaultProps: { temp: 25 },
  svg: ntcSvg,
};

export const SENSOR_PARTS: ExtraPart[] = [
  { def: ldrDef, create: (part) => new LdrDevice(part) },
  { def: ntcDef, create: (part) => new NtcDevice(part) },
];
