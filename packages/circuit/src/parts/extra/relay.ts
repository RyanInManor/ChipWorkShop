/**
 * 继电器（relay）：线圈 + 一组转换触点（COM / NO / NC）。走元件插座（本目录 types.ts），
 * 一个文件里放元件定义 + 运行模型，registry.ts 自动并进元件库。
 *
 * 参数出处（2026-12-20 查证，写给后来照抄的人）：
 * - 造型按宁波松浩（Songle）SRD 系列的常见档：SRD-05VDC-SL-C 线圈 70Ω±10%、额定电流约 71.4mA、
 *   吸合电压 ≤75% 额定（5V 档即 3.75V）、触点接触电阻 ≤100mΩ、吸合时间 ≤10ms、释放时间 ≤5ms；
 *   SRD-12VDC-SL-C 线圈 320Ω±10%（约 37.5mA）。出处：SRD 系列数据手册
 *   （mouser.com/datasheet/2/272/SRD_05VDC_SL_C-2489437.pdf；radiolocman.com/datasheet/data.html?di=480951）。
 * - 吸合值取手册「必须吸合」的上限 75% 额定：线圈电压 ≥0.75×额定 就当吸合；
 * - 释放值任务定的「额定 30% 左右」：线圈电压 ≤0.30×额定 就释放，中间保持原状（回差）。
 *   手册的释放指标是「≥10% 额定就保证释放」（5V 档 0.5V），实物比这更灵敏；取 30% 是为了
 *   让「吸着—中间—放开」的回差在仿真里看得见（教学口径，和实物的差别写在帮助页的「简化」里）。
 * - 吸合/释放延时取手册的上限值（10ms / 5ms）：线圈电压过阈后，触点过这么久才切换，确定性可复现。
 *
 * 电气模型（贴近现实的简化口径）：
 * - 线圈按纯电阻打票（电导 = 1/线圈电阻），不建电感——没有反电动势、不需要续流二极管
 *   （真板线圈两端要并 1N4007 这类续流二极管，保护三极管，帮助页里写清）；
 * - 触点：吸合后 COM–NO 通（0.1Ω）、COM–NC 断；释放时反过来。不建触点弹跳、不建寿命；
 * - 引脚直接带不动是真实建模的副产品：51 准双向口锁存 1 只有 10kΩ 上拉，70Ω 线圈一挂，
 *   引脚电压塌到 0.03V 左右、线圈只有约 0.5mA——离 3.75V 的吸合值远得很（测试钉住）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { fmtOhm } from '../defs-basic';
import { LABEL, S, glow, line, mono, pins, rectFill, stub, text } from '../svg';

// ───────────────────────── 阈值/常数（导出给测试 / 帮助页复用） ─────────────────────────

/** 吸合电压 = 额定 × 0.75（SRD 手册「必须吸合 ≤75% 额定」） */
export const RELAY_PICKUP_RATIO = 0.75;
/** 释放电压 = 额定 × 0.30（教学口径：手册保证释放值是 ≥10% 额定，取 30% 让回差看得见） */
export const RELAY_DROPOUT_RATIO = 0.3;
/** 触点闭合电阻（Ω），SRD 手册 ≤100mΩ */
export const RELAY_CONTACT_R = 0.1;
/** 吸合时间（ms），SRD 手册 ≤10ms */
export const RELAY_OPERATE_MS = 10;
/** 释放时间（ms），SRD 手册 ≤5ms */
export const RELAY_RELEASE_MS = 5;
/** 额定电压档位（属性面板的选项） */
export const RELAY_RATED_OPTIONS = [5, 12];
/** 各档的线圈电阻（Ω）：SRD-05VDC-SL-C 70Ω、SRD-12VDC-SL-C 320Ω（手册标称值） */
export const RELAY_COIL_R: Record<number, number> = { 5: 70, 12: 320 };

export function relayPickup(rated: number): number {
  return rated * RELAY_PICKUP_RATIO;
}
export function relayDropout(rated: number): number {
  return rated * RELAY_DROPOUT_RATIO;
}

/** 读额定电压属性（属性面板是下拉框，但存盘可能是旧值/乱值，自己夹到 5/12 两档） */
function ratedOf(part: PartInst): number {
  const raw = part.props?.['ratedVoltage'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return RELAY_RATED_OPTIONS.includes(n) ? n : 5;
}

/** 读线圈电阻属性（夹在 5~5000Ω；属性面板有 min/max，但画法是纯函数别信外面） */
function coilR(part: PartInst): number {
  const raw = part.props?.['coilResistance'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return RELAY_COIL_R[ratedOf(part)] ?? 70;
  return Math.min(5000, Math.max(5, n));
}

// ───────────────────────── 画法（线圈长方形 + 转换触点，课本画法） ─────────────────────────
//
// 尺寸 120×88。线圈在左：A/B 两个脚从长方形上下引出（和 LED 一个风格，线上下走）；
// 触点在右：COM(120,16)、NO(120,40)、NC(120,64)。摇臂从 COM 的轴 (86,16) 落下，
// 释放时搭在 NC (88,64) 上；吸合时（运行态叠加层）翻到 NO (92,40) 上，并出「吸合」标记。

const RLY_ARM_REST = { x1: 86, y1: 16, x2: 88, y2: 64 }; // 释放：摇臂搭在 NC 上
const RLY_ARM_ON = { x1: 86, y1: 16, x2: 92, y2: 40 }; // 吸合：摇臂翻到 NO 上

function relaySvg(part: PartInst): string {
  const rated = ratedOf(part);
  const r = coilR(part);
  return (
    // 线圈：A/B 从长方形上下引出
    stub(30, 0, 30, 12) +
    rectFill(16, 12, 28, 64, '#e7dcc0', 'rx="1.5"') +
    stub(30, 76, 30, 88) +
    text(30, 40, `${rated}V`, 8, LABEL) +
    text(30, 54, fmtOhm(r), 7, LABEL) +
    // 触点：COM 引出线 + 轴点；NO / NC 引出线 + 触点小圆
    stub(120, 16, 86, 16) +
    `<circle cx="86" cy="16" r="2.4" fill="${S}" stroke="none"/>` +
    stub(120, 40, 92, 40) +
    `<circle cx="92" cy="40" r="2" fill="none" stroke="${S}" stroke-width="1.2"/>` +
    stub(120, 64, 88, 64) +
    `<circle cx="88" cy="64" r="2" fill="none" stroke="${S}" stroke-width="1.2"/>` +
    // 摇臂（默认释放：搭在 NC 上）
    line(RLY_ARM_REST.x1, RLY_ARM_REST.y1, RLY_ARM_REST.x2, RLY_ARM_REST.y2) +
    // 引脚名
    mono(37, 9, 'A', 7, LABEL, 'start') +
    mono(37, 86, 'B', 7, LABEL, 'start') +
    mono(112, 13.5, 'COM', 7, LABEL, 'end') +
    mono(112, 37.5, 'NO', 7, LABEL, 'end') +
    mono(112, 61.5, 'NC', 7, LABEL, 'end') +
    mono(64, 24, '线圈', 7, LABEL) +
    pins([
      { x: 30, y: 0 },
      { x: 30, y: 88 },
      { x: 120, y: 16 },
      { x: 120, y: 40 },
      { x: 120, y: 64 },
    ])
  );
}

function relayState(_part: PartInst, state: unknown): string {
  const on = (state as { energized?: boolean })?.energized === true;
  if (!on) return '';
  // 线圈套红晕 + 「吸合」小字；摇臂翻到 NO：先把释放位的摇臂用纸色盖掉再画新的（画布纸色 #f6f5ef）
  return (
    glow(30, 44, 12, '#d94f43') +
    line(RLY_ARM_REST.x1, RLY_ARM_REST.y1, RLY_ARM_REST.x2, RLY_ARM_REST.y2, 'stroke="#f6f5ef" stroke-width="3.2"') +
    line(RLY_ARM_ON.x1, RLY_ARM_ON.y1, RLY_ARM_ON.x2, RLY_ARM_ON.y2) +
    `<circle cx="92" cy="40" r="2" fill="none" stroke="${S}" stroke-width="1.2"/>` +
    text(64, 52, '吸合', 8, '#d94f43')
  );
}

// ───────────────────────── 运行模型 ─────────────────────────

/** 挂起的切换：at 时刻（机器周期）触点变成 target。线圈电压过阈后延迟切换，切换前保持原状 */
interface RlyPending {
  target: boolean;
  at: number;
}

export class RelayDevice extends BaseDevice {
  /** 吸合与否（触点打票跟它走） */
  private energized = false;
  private pending: RlyPending | null = null;
  private nodes = { a: 0, b: 0, com: 0, no: 0, nc: 0 };
  private rated = 5;
  private r = 70;

  override reset(): void {
    this.energized = false;
    this.pending = null;
  }

  /** 吸合与否决定触点打票：进 settle 签名 */
  override sigState(): string {
    return this.energized ? 'rly:1' : '';
  }

  /** 振荡收尾用：回到释放态（触点全断一侧，线圈是纯电阻，打票必然线性有界） */
  override oscSafeState(): void {
    this.energized = false;
    this.pending = null;
  }

  /** 签名去重跳过解方程时，挂起的切换时刻要按快照恢复 */
  override captureOps(): unknown {
    return { energized: this.energized, pending: this.pending };
  }
  override restoreOps(s: unknown): void {
    const o = s as { energized: boolean; pending: RlyPending | null };
    this.energized = o.energized;
    this.pending = o.pending;
  }

  override stamp(s: StampSink): void {
    this.r = coilR(this.part);
    this.nodes.a = this.host.node('a');
    this.nodes.b = this.host.node('b');
    this.nodes.com = this.host.node('com');
    this.nodes.no = this.host.node('no');
    this.nodes.nc = this.host.node('nc');
    // 线圈：纯电阻（不建电感/反电动势，见文件头）
    s.g(this.nodes.a, this.nodes.b, 1 / this.r);
    // 触点：吸合 COM–NO 通，释放 COM–NC 通（0.1Ω）
    if (this.energized) s.g(this.nodes.com, this.nodes.no, 1 / RELAY_CONTACT_R);
    else s.g(this.nodes.com, this.nodes.nc, 1 / RELAY_CONTACT_R);
  }

  /**
   * 看线圈电压定下一步：≥吸合值要吸、≤释放值要放、中间保持原状。
   * 切换是延时的（手册上限 10ms/5ms），只在 tick 里真正翻状态——所以这里永远返回 false，
   * 电气不变；到点由 nextEvent/tick 接手（引擎先 this.now 推到 at，再叫 tick）。
   * 电压过阈后又变回去（比如线圈电压中途掉下来）：挂起的计划跟着改成「不切」或换成另一个方向。
   */
  override sync(): boolean {
    this.rated = ratedOf(this.part);
    const v = this.coilMag();
    let desired = this.energized;
    if (Number.isFinite(v)) {
      if (v >= relayPickup(this.rated)) desired = true;
      else if (v <= relayDropout(this.rated)) desired = false;
    } else {
      desired = false; // 线圈浮空（没接或另一头悬空）＝断电，释放
    }
    if (desired !== this.energized) {
      const delayMs = desired ? RELAY_OPERATE_MS : RELAY_RELEASE_MS;
      const at = this.host.now + Math.max(1, Math.round((delayMs * this.host.clockHz) / 12000));
      if (!this.pending || this.pending.target !== desired || this.pending.at > at) {
        this.pending = { target: desired, at };
      }
    } else {
      this.pending = null;
    }
    return false;
  }

  override nextEvent(): number {
    return this.pending ? this.pending.at : Number.POSITIVE_INFINITY;
  }

  override tick(): boolean {
    if (!this.pending || this.host.now < this.pending.at) return false;
    this.energized = this.pending.target;
    this.pending = null;
    return true; // 触点换边了：重解
  }

  /** 线圈两端电压的大小。线圈不分正负（引脚说明里写了），两头接反了一样算通电——所以判断吸合一律看这个 */
  private coilMag(): number {
    return Math.abs(this.host.vRef('a', 'b'));
  }

  /** 带符号的线圈电压（A − B），只用来定电流方向 */
  private coilSigned(): number {
    return this.host.vRef('a', 'b');
  }

  override pinCurrent(pin: string): number {
    if (pin === 'a' || pin === 'b') {
      const v = this.coilSigned();
      if (!Number.isFinite(v)) return 0;
      const i = (v / this.r) * 1000; // mA，a→b 方向
      return pin === 'a' ? -i : i;
    }
    // 触点：只在闭合的那一侧有电流（i 从 com 流向 no/nc）
    const vcom = this.host.v('com');
    if (!Number.isFinite(vcom)) return 0;
    let iComNo = 0;
    let iComNc = 0;
    if (this.energized && Number.isFinite(this.host.v('no'))) iComNo = (vcom - this.host.v('no')) / RELAY_CONTACT_R * 1000;
    if (!this.energized && Number.isFinite(this.host.v('nc'))) iComNc = (vcom - this.host.v('nc')) / RELAY_CONTACT_R * 1000;
    if (pin === 'com') return -(iComNo + iComNc);
    if (pin === 'no') return iComNo;
    return iComNc;
  }

  override view(): unknown {
    const v = this.coilMag();
    const ma = Number.isFinite(v) ? (v / this.r) * 1000 : 0;
    return {
      energized: this.energized,
      coilVolts: Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null,
      coilMa: Math.round(ma * 100) / 100,
      comNo: this.energized,
      comNc: !this.energized,
    };
  }

  override collectIssues(out: import('../../types').CircuitIssue[]): void {
    if (this.energized) return;
    if (!this.host.wired('a') || !this.host.wired('b')) return;
    const v = this.coilMag();
    if (!Number.isFinite(v) || v < 0.01) return;
    const ma = (v / this.r) * 1000;
    if (ma > 5) return; // 电流够大还不吸合 = 阈值没到（12V 线圈接 5V 这类），不再多说
    out.push({
      partId: this.part.id,
      pin: 'a',
      severity: 'warning',
      message: `继电器（${this.part.label ?? this.part.id}）没吸合。线圈电压只有约 ${v.toFixed(2)}V，电流 ${ma.toFixed(2)}mA，要到 ${relayPickup(this.rated)}V 才吸合。51 的引脚带不动继电器线圈。要用三极管驱动，照「按键控制继电器」例程的接法`,
    });
  }
}

// ───────────────────────── 元件定义 ─────────────────────────

const relayDef: PartDef = {
  type: 'relay',
  name: '继电器',
  category: 'output',
  description:
    '用小电流控制大电流的开关。线圈通电就吸合，COM 和 NO 接通、和 NC 断开。51 的引脚带不动线圈，要经三极管驱动（SRD-05VDC 一档：线圈 70Ω，吸合 3.75V）',
  // 自动编号用 RLY（任务提示定的；已占用的前缀表里没有它，独占不重号）
  refPrefix: 'RLY',
  size: { w: 120, h: 88 },
  pins: [
    { name: 'a', x: 30, y: 0, kind: 'passive', label: 'A', description: '线圈一端（仿真里线圈不分正负）' },
    { name: 'b', x: 30, y: 88, kind: 'passive', label: 'B', description: '线圈另一端（接三极管集电极）' },
    { name: 'com', x: 120, y: 16, kind: 'passive', label: 'COM', description: '公共端（接被控电源）' },
    { name: 'no', x: 120, y: 40, kind: 'passive', label: 'NO', description: '常开触点：吸合才通' },
    { name: 'nc', x: 120, y: 64, kind: 'passive', label: 'NC', description: '常闭触点：吸合就断' },
  ],
  propDefs: [
    {
      key: 'ratedVoltage',
      label: '额定线圈电压',
      type: 'select',
      options: RELAY_RATED_OPTIONS.map((v) => ({ value: v, label: `${v}V` })),
      help: '5V 档线圈 70Ω，吸合电压 3.75V。12V 档线圈 320Ω，吸合电压 9V。换档以后，线圈电阻也要自己改成对应的值',
    },
    {
      key: 'coilResistance',
      label: '线圈电阻',
      type: 'number',
      min: 5,
      max: 5000,
      step: 5,
      unit: 'Ω',
      help: '5V 的小继电器（SRD-05VDC）是 70Ω，线圈电流约 71mA。12V 的改成 320Ω',
    },
  ],
  defaultProps: { ratedVoltage: 5, coilResistance: 70 },
  svg: relaySvg,
  svgState: relayState,
};

export const RELAY_PARTS: ExtraPart[] = [{ def: relayDef, create: (part) => new RelayDevice(part) }];
