/**
 * 晶振：两只脚之间是开路。单片机的时钟在引擎里自带（start(clockHz) 给的，频率在顶栏选），
 * 所以晶振「只画不算」——接不接、频率填多少都不改变仿真。引脚照真电路画：
 * XTAL1、XTAL2 各接一只脚（例程里接给你看，最小系统的样子）。
 *
 * 走元件插座（本目录 types.ts）。频率是属性（select，常见值 6 / 11.0592 / 12 / 24 MHz），
 * 只标在图上和调试面板里，不进任何计算。期望值（开路两点电压）用脚本算过（work/Q/q54-respack/calc.mjs）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice } from '../../internal/device';
import { LABEL, mono, pins, rectFill, stub, text, line } from '../svg';

/** 默认频率（Hz）：11.0592 MHz，51 开发板最常见 */
export const CRYSTAL_HZ = 11_059_200;
/** 频率备选（Hz）：课本 / 常用开发板的常见值 */
export const CRYSTAL_OPTIONS = [6_000_000, 11_059_200, 12_000_000, 24_000_000];

/** 频率 → 图上的小字（MHz）。11059200 → '11.0592MHz' */
export function fmtMHz(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '?MHz';
  return `${Math.round((hz / 1e6) * 10000) / 10000}MHz`;
}

// ───────────────────────── 画法（课本符号：两块极板夹晶片） ─────────────────────────
// 尺寸 80×48：引脚 a (0,24)、b (80,24)。极板两条竖线（x=28 / 52，y 8~40），中间晶片矩形。
function crystalSvg(part: PartInst): string {
  const raw = part.props?.['frequency'];
  const hz = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : CRYSTAL_HZ;
  return (
    stub(0, 24, 28, 24) +
    line(28, 8, 28, 40) +
    rectFill(33, 12, 14, 24, '#d7e4f2', 'rx="1"') +
    line(52, 8, 52, 40) +
    stub(52, 24, 80, 24) +
    text(40, 45.5, fmtMHz(Number.isFinite(hz) && hz > 0 ? hz : CRYSTAL_HZ), 8, LABEL) +
    mono(9, 22.2, 'a', 7, LABEL) +
    mono(71, 22.2, 'b', 7, LABEL) +
    pins([
      { x: 0, y: 24 },
      { x: 80, y: 24 },
    ])
  );
}

// ───────────────────────── 运行模型（开路：不打票，两脚之间不通） ─────────────────────────

export class CrystalDevice extends BaseDevice {
  override view(): unknown {
    return { frequency: this.host.num('frequency', CRYSTAL_HZ, 1, 1e9) };
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const crystalDef: PartDef = {
  type: 'crystal',
  name: '晶振',
  category: 'basic',
  description: '给单片机提供时钟。仿真里不用接（单片机自己会跑），接上是照真电路画',
  // 自动编号用 X（课本里晶振的标法），全库没人占
  refPrefix: 'X',
  size: { w: 80, h: 48 },
  pins: [
    { name: 'a', x: 0, y: 24, kind: 'passive', label: 'a', description: '接 XTAL1 或 XTAL2（仿真里不接线也没关系）' },
    { name: 'b', x: 80, y: 24, kind: 'passive', label: 'b', description: '接另一只脚（仿真里不接线也没关系）' },
  ],
  propDefs: [
    {
      key: 'frequency',
      label: '频率',
      type: 'select',
      options: CRYSTAL_OPTIONS.map((hz) => ({ value: hz, label: `${hz / 1e6} MHz` })),
      help: '只是标在图上。仿真的时钟频率在顶栏选',
    },
  ],
  defaultProps: { frequency: CRYSTAL_HZ },
  svg: crystalSvg,
};

export const CRYSTAL_PARTS: ExtraPart[] = [{ def: crystalDef, create: (part) => new CrystalDevice(part) }];
