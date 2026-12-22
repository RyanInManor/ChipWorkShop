/**
 * 排阻（8 位）：8 个等值电阻，一端全接公共端（com）。照真实 SIP 排阻（A 型，1 脚是公共端）建模：
 * 每一路对公共端都是一个阻值 = 属性 resistance 的电阻，纯电导打票（照 ResistorDevice 的写法）。
 * 课本用法：P0 口是开漏的，接排阻（10kΩ）做上拉才能输出高电平。
 *
 * 走元件插座（本目录 types.ts）：属性面板改阻值 = 界面把整份电路重新发给引擎（applyCircuit →
 * setCircuit → engine.load），设备带着新参数重建，立刻生效——和电阻一个口径，不用写额外代码。
 * 期望值全部用脚本算过（work/Q/q54-respack/calc.mjs），不心算。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { fmtOhm } from '../defs-basic';
import { LABEL, mono, pins, rectFill, stub, text, line } from '../svg';

/** 每一路的默认阻值（Ω）。P0 上拉的课本常用值 */
export const RESPACK_R = 10_000;
/** 通道数 */
export const RESPACK_CH = 8;

// ───────────────────────── 画法（公共端在左，8 路在右） ─────────────────────────
// 尺寸 100×196：引脚 com 在 (0,90)，1~8 在 (100, 20~160)。本体 16~84 × 8~172，
// 内部一条公共总线（x=26 竖线）+ 8 个小电阻方块。公共端画实心方块焊盘（真实排阻标 1 脚的画法）。
function respackSvg(part: PartInst): string {
  const raw = part.props?.['resistance'];
  const r = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : RESPACK_R;
  let s = stub(0, 90, 26, 90); // 公共端引线（进本体接总线）
  s += rectFill(16, 8, 68, 164, '#eedfae', 'rx="1.5"');
  s += line(26, 20, 26, 160); // 公共总线
  s += '<rect x="0" y="83" width="10" height="14" fill="#333" stroke="none"/>'; // 公共端方块焊盘
  s += mono(8, 78, 'COM', 7, LABEL, 'start');
  for (let i = 1; i <= RESPACK_CH; i++) {
    const y = 20 * i;
    s += line(26, y, 34, y);
    s += rectFill(34, y - 4, 32, 8, '#f7f2df', 'rx="1"');
    s += stub(66, y, 100, y);
    s += mono(95, y - 2.2, String(i), 7, LABEL);
  }
  s += text(50, 186, `${fmtOhm(Number.isFinite(r) ? Math.min(1e7, Math.max(1, r)) : RESPACK_R)}×8`, 8, LABEL);
  const pinList: Array<{ x: number; y: number }> = [{ x: 0, y: 90 }];
  for (let i = 1; i <= RESPACK_CH; i++) pinList.push({ x: 100, y: 20 * i });
  return s + pins(pinList);
}

// ───────────────────────── 运行模型（8 个电阻共用 com，照 ResistorDevice 打票） ─────────────────────────

export class RespackDevice extends BaseDevice {
  private com = 0;
  private r = RESPACK_R;

  override stamp(s: StampSink): void {
    this.com = this.host.node('com');
    this.r = this.host.num('resistance', RESPACK_R, 0.1, 1e7);
    for (let i = 1; i <= RESPACK_CH; i++) {
      s.g(this.com, this.host.node(String(i)), 1 / this.r);
    }
  }

  /** 正 = 从引脚流出元件（和电阻同一约定） */
  override pinCurrent(pin: string): number {
    const vc = this.host.v('com');
    if (Number.isNaN(vc)) return 0;
    if (pin === 'com') {
      let sum = 0;
      for (let i = 1; i <= RESPACK_CH; i++) {
        const v = this.host.v(String(i));
        if (!Number.isNaN(v)) sum += (v - vc) / this.r;
      }
      return sum * 1000;
    }
    const v = this.host.v(pin);
    if (Number.isNaN(v)) return 0;
    return ((vc - v) / this.r) * 1000;
  }

  override view(): unknown {
    const ch: number[] = [];
    for (let i = 1; i <= RESPACK_CH; i++) ch.push(Math.abs(this.pinCurrent(String(i))));
    return { resistance: this.r, comCurrentMa: Math.abs(this.pinCurrent('com')), channelMa: ch };
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const respackDef: PartDef = {
  type: 'respack',
  name: '排阻（8 位）',
  category: 'basic',
  description: '8 个电阻共用一端。P0 口接排阻做上拉，写 1 才有高电平',
  // 自动编号用 RN（课本里排阻的标法）。R 已被电阻占了，同前缀会重号（circuitUtil.labelFor 按类型各计数）
  refPrefix: 'RN',
  size: { w: 100, h: 196 },
  pins: [
    { name: 'com', x: 0, y: 90, kind: 'passive', label: 'COM', description: '公共端（8 个电阻共用的一端）' },
    { name: '1', x: 100, y: 20, kind: 'passive', label: '1', description: '电阻 1（另一端）' },
    { name: '2', x: 100, y: 40, kind: 'passive', label: '2', description: '电阻 2（另一端）' },
    { name: '3', x: 100, y: 60, kind: 'passive', label: '3', description: '电阻 3（另一端）' },
    { name: '4', x: 100, y: 80, kind: 'passive', label: '4', description: '电阻 4（另一端）' },
    { name: '5', x: 100, y: 100, kind: 'passive', label: '5', description: '电阻 5（另一端）' },
    { name: '6', x: 100, y: 120, kind: 'passive', label: '6', description: '电阻 6（另一端）' },
    { name: '7', x: 100, y: 140, kind: 'passive', label: '7', description: '电阻 7（另一端）' },
    { name: '8', x: 100, y: 160, kind: 'passive', label: '8', description: '电阻 8（另一端）' },
  ],
  propDefs: [
    {
      key: 'resistance',
      label: '阻值',
      type: 'number',
      min: 1,
      max: 1e7,
      step: 100,
      unit: 'Ω',
      help: '每个电阻的阻值。P0 上拉常用 10kΩ',
    },
  ],
  defaultProps: { resistance: RESPACK_R },
  svg: respackSvg,
};

export const RESPACK_PARTS: ExtraPart[] = [{ def: respackDef, create: (part) => new RespackDevice(part) }];
