/**
 * RGB LED（rgbled）：一个灯里三颗管芯（红 / 绿 / 蓝），四脚：R / G / B + COM 公共端。
 * 「公共端」属性两档（2026-12-20 第二版，主会话返工：默认共阳——51 引脚灌电流强、拉电流弱，
 * 低电平点亮才是真板上点得亮的接法；共阴直驱引脚只有 0.2~0.3mA，真板基本不亮）：
 * - 共阳（默认）：COM 是三个阳极的公共端，接 5V；R/G/B 各经限流电阻接单片机口，给 0 亮。
 *   图上 COM 旁标「+」。I = (5 − vf)/(限流电阻 + 引脚下拉 30Ω + 内阻 25Ω)，330Ω 时 5.2~7.8mA。
 * - 共阴：COM 是三个阴极的公共端，接 GND；给 1 亮，图上 COM 旁标「−」。
 *   直接接引脚靠 10kΩ 弱上拉，只有 0.2~0.3mA（画布上是最暗一档）；真要点亮共阴管要用三极管驱动。
 * 属性改了 = 整份电路重载、设备重建（和现有元件一个口径），不用写「响应属性变化」的代码。
 *
 * 电气模型 = 三只二极管，方向跟公共端属性走；门槛、内阻、压降、烧毁电流全部和内置 LED
 * 同一套常量（../basic-dev.ts 的 LED_VF / LED_RON / LED_ON_MA / LED_BURN_MA）：
 * 每路各自按流过的电流判亮不亮（≥0.05mA）、多亮（亮度比例 = min(1, max(0.3, I/10))，和 LED
 * 的运行态画法同款）、超 30mA 烧毁（烧了那一路这次仿真里不再亮）。
 * 颜色叠加：亮着的几路按加色法混（R+G=黄、G+B=青、R+B=紫、三路全亮=白），
 * 画布上灯罩显示混出来的颜色——看画布就知道当前是什么颜色（运行态还有 colorName 文字）。
 * 简化：混色只看「哪几路亮」，亮度差别用整体透明度表达（红很暗 + 绿很亮画布上不偏绿）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { LED_BURN_MA, LED_ON_MA, LED_RON, LED_VF } from '../basic-dev';
import { LABEL, S, glow, line, mono, pathEl, pins, rectFill, stub, text } from '../svg';

/** 公共端极性：anode = 共阳（COM 接 5V，给 0 亮，默认）；cathode = 共阴（COM 接 GND，给 1 亮） */
export type RgbPolarity = 'anode' | 'cathode';

/** 读公共端属性（select 落盘可能是字符串；默认共阳） */
function polarityOf(part: PartInst): RgbPolarity {
  return part.props?.['polarity'] === 'cathode' ? 'cathode' : 'anode';
}
import type { CircuitIssue } from '../../types';

// ───────────────────────── 三路的颜色（加色法混色） ─────────────────────────

/** 三路各自的加色分量（显示用；电气压降用 basic-dev 的 LED_VF：红 2.0 / 绿 2.2 / 蓝 3.0） */
export const RGB_BASE: Record<'r' | 'g' | 'b', [number, number, number]> = {
  r: [255, 66, 52],
  g: [110, 235, 66],
  b: [80, 122, 255],
};

const CH_NAMES = ['r', 'g', 'b'] as const;
export type ChKey = (typeof CH_NAMES)[number];

/** 三路各自的正向压降（V）：取 basic-dev LED_VF 里对应颜色的值（红 2.0 / 绿 2.2 / 蓝 3.0）。
 *  ★LED_VF 的键是颜色名（red/green/blue），不是通道字母——按 r/g/b 取会拿到 undefined，
 *  二极管永远开不了（2026-12-20 单元测试抓过）。 */
export const CH_VF: Record<ChKey, number> = { r: LED_VF.red, g: LED_VF.green, b: LED_VF.blue };

/** 哪几路亮 → 混出的颜色（加色法，分量相加后封顶 255）。R+G=黄、G+B=青、R+B=紫、三路=白 */
export function rgbMix(on: Record<ChKey, boolean>): string {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const k of CH_NAMES) {
    if (!on[k]) continue;
    r += RGB_BASE[k][0];
    g += RGB_BASE[k][1];
    b += RGB_BASE[k][2];
  }
  const c = (v: number): number => Math.min(255, Math.round(v));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

/** 哪几路亮 → 颜色的中文名（画布提示 / 测试用） */
const COLOR_NAMES: Record<string, string> = { '': '灭', r: '红', g: '绿', b: '蓝', rg: '黄', gb: '青', rb: '紫', rgb: '白' };
export function rgbColorName(on: Record<ChKey, boolean>): string {
  const k = (on.r ? 'r' : '') + (on.g ? 'g' : '') + (on.b ? 'b' : '');
  return COLOR_NAMES[k] ?? '灭';
}

/** 一路的亮度比例：和内置 LED 的运行态画法同一个式子（亮 = 电流 ≥ LED_ON_MA） */
export function rgbBright(ma: number): number {
  return Math.min(1, Math.max(0.3, ma / 10));
}

// ───────────────────────── 画法（灯座 + 半圆灯罩 + 四条腿，腿上标 R G COM B） ─────────────────────────

const DOME = { cx: 52, cy: 32, r: 16 }; // 灯罩（半圆顶在 y=16，底边 y=32）
const BASE_Y = 32; // 灯座顶
const LEG_TOP = 42; // 灯座底（腿从这里往下到引脚 y=72）

/** 灯罩里三颗管芯的小圆点（灭着的时候也看得出这是 RGB） */
function chDots(): string {
  const cols = { r: '#e5484d', g: '#30a46c', b: '#0090ff' };
  return (
    `<circle cx="${DOME.cx - 8}" cy="${DOME.cy + 4}" r="3" fill="${cols.r}" opacity="0.5" stroke="none"/>` +
    `<circle cx="${DOME.cx}" cy="${DOME.cy + 2}" r="3" fill="${cols.g}" opacity="0.5" stroke="none"/>` +
    `<circle cx="${DOME.cx + 8}" cy="${DOME.cy + 4}" r="3" fill="${cols.b}" opacity="0.5" stroke="none"/>`
  );
}

function rgbledSvg(part: PartInst): string {
  const polarity = polarityOf(part);
  const xs: Array<[number, string]> = [
    [10, 'R'],
    [38, 'G'],
    [66, 'COM'],
    [94, 'B'],
  ];
  let s = rectFill(6, BASE_Y, 92, LEG_TOP - BASE_Y, '#d8dde3', 'rx="2"');
  // 半圆灯罩：圆顶 + 平底（和灯座衔接）
  s += pathEl(`M${DOME.cx - DOME.r} ${DOME.cy} A${DOME.r} ${DOME.r} 0 0 1 ${DOME.cx + DOME.r} ${DOME.cy}`, 'fill="#eef1f4"');
  s += `<line x1="${DOME.cx - DOME.r}" y1="${DOME.cy}" x2="${DOME.cx + DOME.r}" y2="${DOME.cy}" stroke="${S}" stroke-width="1.4"/>`;
  s += chDots();
  for (const [x, label] of xs) {
    s += stub(x, LEG_TOP, x, 72);
    s += text(x, 56, label, 7, LABEL, 'middle');
    // 公共端的极性标在 COM 字样旁边（共阳 + 接 5V / 共阴 − 接地），别的腿不标
    if (label === 'COM') {
      s += polarity === 'anode' ? text(x + 15, 56, '+', 10, '#c0392b') : text(x + 15, 56, '-', 10, LABEL);
    }
  }
  s += mono(6, 14, 'RGB', 7, LABEL, 'start');
  s += pins([
    { x: 10, y: 72 },
    { x: 38, y: 72 },
    { x: 66, y: 72 },
    { x: 94, y: 72 },
  ]);
  return s;
}

/** 运行态：混色光晕画在灯罩里；烧掉的通道在它的腿上画灰叉 */
function rgbledSvgState(_part: PartInst, state: unknown): string {
  const st = (state ?? {}) as {
    r?: { on?: boolean; current?: number; burnt?: boolean };
    g?: { on?: boolean; current?: number; burnt?: boolean };
    b?: { on?: boolean; current?: number; burnt?: boolean };
    colorHex?: string;
  };
  const ch = (k: 'r' | 'g' | 'b'): { on: boolean; burnt: boolean; ma: number } => ({
    on: st[k]?.on === true,
    burnt: st[k]?.burnt === true,
    ma: st[k]?.current ?? 0,
  });
  let s = '';
  // 烧毁通道：腿上灰叉
  const legs: Array<[number, 'r' | 'g' | 'b']> = [
    [10, 'r'],
    [38, 'g'],
    [94, 'b'],
  ];
  for (const [x, k] of legs) {
    if (!ch(k).burnt) continue;
    s += line(x - 5, 48, x + 5, 68, 'stroke="#6b6e73" stroke-width="2"') + line(x + 5, 48, x - 5, 68, 'stroke="#6b6e73" stroke-width="2"');
  }
  const onSet = { r: ch('r').on, g: ch('g').on, b: ch('b').on };
  if (!onSet.r && !onSet.g && !onSet.b) return s;
  // 整体亮度 = 亮着的几路里最亮的那路（和 LED 一个观感：电流越大光越实）
  let bright = 0.3;
  for (const k of CH_NAMES) if (onSet[k]) bright = Math.max(bright, rgbBright(ch(k).ma));
  const hex = st.colorHex ?? rgbMix(onSet);
  s += glow(DOME.cx, DOME.cy, DOME.r, hex);
  s += `<circle cx="${DOME.cx}" cy="${DOME.cy}" r="${DOME.r - 2.5}" fill="${hex}" opacity="${0.45 + bright * 0.4}" stroke="none"/>`;
  s += `<circle cx="${DOME.cx - 5}" cy="${DOME.cy - 6}" r="4" fill="#ffffff" opacity="${0.25 + bright * 0.3}" stroke="none"/>`;
  return s;
}

// ───────────────────────── 运行模型（三只二极管，共阴） ─────────────────────────

export class RgbLedDevice extends BaseDevice {
  private burnt: Record<ChKey, boolean> = { r: false, g: false, b: false };
  private comAnode = true;

  override reset(): void {
    this.burnt = { r: false, g: false, b: false };
  }

  /** 烧毁与否影响打票（那路回路断开）：进签名（极性不用进：改属性 = 整份电路重载，设备重建） */
  override sigState(): string {
    return `rgb:${this.burnt.r ? 1 : 0}${this.burnt.g ? 1 : 0}${this.burnt.b ? 1 : 0}`;
  }

  private key(k: ChKey): string {
    return `${this.part.id}#${k}`;
  }

  override stamp(s: StampSink): void {
    this.comAnode = polarityOf(this.part) === 'anode';
    const com = this.host.node('com');
    for (const k of CH_NAMES) {
      if (this.burnt[k]) continue;
      // 共阳：COM 是阳极（电流 COM → 通道脚）；共阴：COM 是阴极（电流 通道脚 → COM）
      const a = this.comAnode ? com : this.host.node(k);
      const kNode = this.comAnode ? this.host.node(k) : com;
      s.diode(this.key(k), a, kNode, CH_VF[k], LED_RON);
    }
  }

  /** 通道电流 mA（阳极→阴极方向，大小与极性无关；照内置 LED 按需读引擎缓存的解） */
  private chMa(k: ChKey): number {
    return this.burnt[k] ? 0 : this.host.diodeI(this.key(k));
  }

  override sync(): boolean {
    // 烧毁判定放“解收敛之后”（照内置 LED：免得迭代里的瞬态大电流误烧）
    let changed = false;
    for (const k of CH_NAMES) {
      if (!this.burnt[k] && this.chMa(k) > LED_BURN_MA) {
        this.burnt[k] = true;
        changed = true;
      }
    }
    return changed;
  }

  override pinCurrent(pin: string): number {
    // 引擎约定：正 = 从引脚流出元件。共阴：电流从通道脚流入、COM 流出；共阳正好反过来
    if (pin === 'com') {
      const sum = this.chMa('r') + this.chMa('g') + this.chMa('b');
      return this.comAnode ? -sum : sum;
    }
    const k = pin as ChKey;
    if (!CH_NAMES.includes(k)) return 0;
    return this.comAnode ? this.chMa(k) : -this.chMa(k);
  }

  /** 每路：亮（≥门槛）/ 电流 mA / 烧毁；外加混色结果 */
  override view(): unknown {
    const onSet = { r: false, g: false, b: false } as Record<ChKey, boolean>;
    const chs: Record<string, unknown> = {};
    for (const k of CH_NAMES) {
      const ma = this.chMa(k);
      onSet[k] = !this.burnt[k] && ma >= LED_ON_MA;
      chs[k] = { on: onSet[k], current: Math.round(ma * 100) / 100, burnt: this.burnt[k] };
    }
    return {
      r: chs.r,
      g: chs.g,
      b: chs.b,
      polarity: polarityOf(this.part),
      on: onSet.r || onSet.g || onSet.b,
      colorHex: rgbMix(onSet),
      colorName: rgbColorName(onSet),
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    for (const k of CH_NAMES) {
      const label = this.part.label ?? this.part.id;
      if (this.burnt[k]) {
        out.push({
          partId: this.part.id,
          pin: k,
          severity: 'error',
          message: `RGB LED（${label}）的 ${k.toUpperCase()} 通道电流超过 30mA 烧了，这次仿真里这路不会再亮。每路串个 330Ω 电阻`,
        });
        continue;
      }
      const ma = this.chMa(k);
      if (ma <= 10) continue;
      const anodeV = this.comAnode ? this.host.v('com') : this.host.v(k);
      const cathodeV = this.comAnode ? this.host.v(k) : this.host.v('com');
      if (Number.isFinite(anodeV) && Number.isFinite(cathodeV) && ma > 1) {
        const rext = ((anodeV - cathodeV - CH_VF[k]) / ma) * 1000 - LED_RON;
        if (rext < 100) {
          out.push({
            partId: this.part.id,
            pin: k,
            severity: 'warning',
            message: `RGB LED（${label}）的 ${k.toUpperCase()} 通道电流有 ${Math.round(ma)}mA，没串限流电阻，很快会烧。每路串个 330Ω`,
          });
        }
      }
    }
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const rgbledDef: PartDef = {
  type: 'rgbled',
  name: 'RGB LED',
  category: 'display',
  description: '一个灯里红绿蓝三颗管芯，默认共阳：COM 接 5V，三路各串 330Ω 接单片机口，给 0 亮（51 灌电流强，低电平点亮才真板亮得起）。亮哪几路混出什么颜色，画布上就显示什么颜色',
  // 自动编号用 RGB（独占前缀，不和 LED 撞号）
  refPrefix: 'RGB',
  size: { w: 104, h: 72 },
  pins: [
    { name: 'r', x: 10, y: 72, kind: 'passive', label: 'R', description: '红通道（经限流电阻接单片机口；共阳给 0 亮 / 共阴给 1 亮）' },
    { name: 'g', x: 38, y: 72, kind: 'passive', label: 'G', description: '绿通道（经限流电阻接单片机口；共阳给 0 亮 / 共阴给 1 亮）' },
    { name: 'com', x: 66, y: 72, kind: 'passive', label: 'COM', description: '公共端（共阳接 5V / 共阴接 GND，跟着「公共端」属性走）' },
    { name: 'b', x: 94, y: 72, kind: 'passive', label: 'B', description: '蓝通道（经限流电阻接单片机口；共阳给 0 亮 / 共阴给 1 亮）' },
  ],
  propDefs: [
    {
      key: 'polarity',
      label: '公共端',
      type: 'select',
      options: [
        { value: 'anode', label: '共阳（COM 接 5V，给 0 亮）' },
        { value: 'cathode', label: '共阴（COM 接 GND，给 1 亮）' },
      ],
      help: '51 的引脚灌电流强、拉电流弱：共阳（给 0 亮）才是真板点得亮的接法。共阴直接接引脚只有 0.2mA，要亮得用三极管驱动',
    },
  ],
  defaultProps: { polarity: 'anode' },
  svg: rgbledSvg,
  svgState: rgbledSvgState,
};

export const RGBLED_PARTS: ExtraPart[] = [{ def: rgbledDef, create: (part) => new RgbLedDevice(part) }];
