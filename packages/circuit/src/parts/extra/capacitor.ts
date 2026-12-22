/**
 * 瓷片电容（ccap）+ 电解电容（ecap）：两脚无源元件，走元件插座（本目录 types.ts）。
 *
 * 建模口径（2026-12-20 Q55）：**只画不算**——直流稳态下电容就是开路，
 * 不模拟充放电（上电瞬间、RC 延时、滤波效果都不建）。打票只有一条 1e-9 S（1GΩ）的漏电导：
 * - 和求解器里关断二极管的漏电同一个数量级（internal/solver.ts 的关断支路）；
 * - 小于浮空判定阈值 CONDUCT_MIN = 1e-8（internal/solver.ts），所以「只连电容的网络」
 *   仍按引擎的浮空岛处理（对外电压 NaN / 逻辑 'Z'，不会把求解器带出 NaN）。
 * 学生问充放电：仿真里不模拟，电容照真电路画上就行（帮助页同款说法）。
 *
 * 容量是属性（select，常用值都列了），存的是皮法（pF）；显示文字 fmtCap 换算 pF/nF/µF，
 * 104 = 100nF 这种课本叫法写在选项 label 里。电解电容有极性：a = 正极（图上画 + 号），
 * k = 负极；瓷片无极性（a / b 随便接）。两种各是一个 type，自动编号都用 C（课本习惯；
 * 自动编号按类型各计数，同画布上瓷片和电解可能各有一个 C1，和课本标注一致）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { LABEL, line, mono, pathEl, pins, stub, text } from '../svg';

// ───────────────────────── 容量（存 pF，显示换算） ─────────────────────────

/** 直流漏电导（S）。1GΩ：和求解器关断二极管的漏电同数量级，不参与浮空判定 */
export const CAP_LEAK_S = 1e-9;

/** 皮法 → 学生看得懂的文字：22 → 22pF、100000 → 100nF、10000000 → 10µF（calc.py 算的对照表在 tests） */
export function fmtCap(pf: number): string {
  if (!Number.isFinite(pf) || pf <= 0) return '?';
  if (pf < 1000) return `${trim(pf)}pF`;
  if (pf < 1e6) return `${trim(pf / 1000)}nF`;
  return `${trim(pf / 1e6)}µF`;
}
function trim(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

/** 读容量属性（select 落盘可能是字符串；照 sensor.ts 的路子容错，夹到常用范围内） */
function capOf(part: PartInst, fallback: number): number {
  const raw = part.props?.['cap'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(1e9, Math.max(1, n));
}

// ───────────────────────── 画法（课本符号：两块平行板；电解负极板是弧形） ─────────────────────────

/** 瓷片电容：两条横引线 + 两块等长平行板（课本画法），板下标容量。80×48，引脚 (0,24)/(80,24) */
function ccapSvg(part: PartInst): string {
  const cap = capOf(part, 100000);
  return (
    stub(0, 24, 34, 24) +
    line(34, 12, 34, 36, 'stroke-width="2.6"') +
    line(44, 12, 44, 36, 'stroke-width="2.6"') +
    stub(44, 24, 80, 24) +
    text(40, 44, fmtCap(cap), 8, LABEL) +
    mono(9, 22.2, 'a', 7, LABEL) +
    mono(71, 22.2, 'b', 7, LABEL) +
    pins([
      { x: 0, y: 24 },
      { x: 80, y: 24 },
    ])
  );
}

/** 电解电容：正极板直（上面标 +）、负极板弧（凹面朝正极板），课本极性画法。同尺寸 */
function ecapSvg(part: PartInst): string {
  const cap = capOf(part, 10000000);
  return (
    stub(0, 24, 34, 24) +
    line(34, 12, 34, 36, 'stroke-width="2.6"') +
    pathEl('M44 12 Q52 24 44 36', 'stroke-width="2.6"') +
    stub(48, 24, 80, 24) +
    text(34, 9, '+', 11, '#c0392b') +
    text(40, 44, fmtCap(cap), 8, LABEL) +
    mono(9, 22.2, '+', 7, LABEL) +
    mono(71, 22.2, '-', 7, LABEL) +
    pins([
      { x: 0, y: 24 },
      { x: 80, y: 24 },
    ])
  );
}

// ───────────────────────── 运行模型（开路 + 漏电导，两种共用） ─────────────────────────

export class CapDevice extends BaseDevice {
  private readonly pinB: string;
  private a = 0;
  private b = 0;
  private pf = 0;

  constructor(part: PartInst, pinB: string) {
    super(part);
    this.pinB = pinB;
  }

  override stamp(s: StampSink): void {
    this.a = this.host.node('a');
    this.b = this.host.node(this.pinB);
    this.pf = capOf(this.part, this.part.type === 'ecap' ? 10000000 : 100000);
    // 直流下电容 = 开路，只留 1GΩ 漏电（不参与浮空判定，见文件头）
    s.g(this.a, this.b, CAP_LEAK_S);
  }

  override pinCurrent(pin: string): number {
    const va = this.host.v('a');
    const vb = this.host.v(this.pinB);
    if (Number.isNaN(va) || Number.isNaN(vb)) return 0;
    const i = (va - vb) * CAP_LEAK_S * 1000; // mA，a→b 方向（漏电电流，纳安级）
    return pin === 'a' ? -i : i;
  }

  override view(): unknown {
    const va = this.host.v('a');
    const vb = this.host.v(this.pinB);
    return {
      capacityPf: this.pf,
      capacityText: fmtCap(this.pf),
      currentMa: Math.abs(this.pinCurrent('a')),
      volts: Number.isNaN(va) || Number.isNaN(vb) ? NaN : va - vb,
    };
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const CAP_SELECT_HELP = '常用值在下面选。课本写的「104」就是 100nF';

const ccapDef: PartDef = {
  type: 'ccap',
  name: '瓷片电容',
  category: 'basic',
  description: '两块平行板，隔直通交。常做去耦、滤波（104 = 100nF 最常用）。仿真里直流下当开路，照真电路画上就行',
  // 课本里电容都标 C。自动编号按类型各计数（circuitUtil.labelFor），瓷片和电解可能各有一个 C1
  refPrefix: 'C',
  size: { w: 80, h: 48 },
  pins: [
    { name: 'a', x: 0, y: 24, kind: 'passive', label: 'a', description: '一端（无极性，随便接）' },
    { name: 'b', x: 80, y: 24, kind: 'passive', label: 'b', description: '另一端' },
  ],
  propDefs: [
    {
      key: 'cap',
      label: '容量',
      type: 'select',
      options: [
        { value: 22, label: '22pF' },
        { value: 30, label: '30pF' },
        { value: 33, label: '33pF' },
        { value: 47, label: '47pF' },
        { value: 100, label: '100pF' },
        { value: 1000, label: '1nF' },
        { value: 10000, label: '10nF（103）' },
        { value: 100000, label: '100nF（104）' },
      ],
      help: CAP_SELECT_HELP,
    },
  ],
  defaultProps: { cap: 100000 },
  svg: ccapSvg,
};

const ecapDef: PartDef = {
  type: 'ecap',
  name: '电解电容',
  category: 'basic',
  description: '有极性。正极接高电位，接反了真件会鼓包。容量大，常做电源滤波。仿真里不查正负，直流下当开路',
  refPrefix: 'C',
  size: { w: 80, h: 48 },
  pins: [
    { name: 'a', x: 0, y: 24, kind: 'passive', label: '+', description: '正极（接高电位）' },
    { name: 'k', x: 80, y: 24, kind: 'passive', label: '-', description: '负极（接低电位 / 地）' },
  ],
  propDefs: [
    {
      key: 'cap',
      label: '容量',
      type: 'select',
      options: [
        { value: 1e6, label: '1µF' },
        { value: 4.7e6, label: '4.7µF' },
        { value: 1e7, label: '10µF' },
        { value: 2.2e7, label: '22µF' },
        { value: 4.7e7, label: '47µF' },
        { value: 1e8, label: '100µF' },
        { value: 2.2e8, label: '220µF' },
        { value: 4.7e8, label: '470µF' },
      ],
      help: CAP_SELECT_HELP,
    },
  ],
  defaultProps: { cap: 1e7 },
  svg: ecapSvg,
};

export const CAPACITOR_PARTS: ExtraPart[] = [
  { def: ccapDef, create: (part) => new CapDevice(part, 'b') },
  { def: ecapDef, create: (part) => new CapDevice(part, 'k') },
];
