/**
 * 74HC138 3 线-8 线译码器（DIP-16，纯组合逻辑）。
 *
 * 引脚和真值表按 Philips/NXP「74HC138; 3-to-8 line decoder」数据手册：
 *   - DIP-16 脚序：1=A0 2=A1 3=A2 4=/E1(G2A) 5=/E2(G2B) 6=E3(G1) 7=/Y7 8=GND
 *     9=/Y6 10=/Y5 11=/Y4 12=/Y3 13=/Y2 14=/Y1 15=/Y0 16=VCC。画法按真实脚序排：
 *     左列 1~8 从上到下，右列 16~9 从上到下。
 *   - 使能：G1 高有效、G2A/G2B 低有效（课本画法带反相圈）；G1=1 且 G2A=0 且 G2B=0 才工作。
 *   - 选中的那一路 Y 输出低电平，其余 7 路输出高电平；不使能时 8 路全高。
 *
 * 电气模型（照内置 74HC595 的数字输出写法，logic-comm-dev.ts 的 Hc595Device）：
 *   - 输出推挽：50Ω 内阻的戴维南支路（选中 = 只下拉到地，非选中 = 上拉到 VCC）；
 *     真芯片的灌/拉能力约 ±4mA（4.5V 档），这里按 hc595 的口径不做输出限流，见报告「仿真里的简化」。
 *   - 输入高阻：每个输入脚带一只 10MΩ 下偏电阻（hc595 的输入脚同款），没接的输入读作低电平。
 *     使能脚悬空的后果：G2A/G2B 悬空 = 有效，G1 悬空 = 无效；三个使能全悬空时芯片不使能（8 路全高）。
 *   - 输入翻转门槛按 CMOS 的典型值 VCC/2（手册保证窗 VIL≤0.2VCC、VIH≥0.7VCC，典型翻转点在中间），
 *     用 host.v() 自己判，不走引擎 classify() 的固定 2.0/0.8V；回滞没建模。
 *   - VCC/GND 是真电源脚：不往矩阵打票（anchored() 才判得准），VCC 或 GND 没接 = 没供电，
 *     8 路输出全高阻（跟 ir.ts / ds18b20.ts 的供电判断一个口径）。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { SILK, glow, mono, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── 引脚坐标 / 电气常数（导出给测试 / 例程复用） ─────────────────────────

/** 左右两列引脚的 y（pitch 14，8 个脚一列） */
export const HC138_PIN_Y = [10, 24, 38, 52, 66, 80, 94, 108];
/** 输入翻转门槛 = VCC × 这个比例（CMOS 典型：VCC 的一半） */
export const HC138_VTH_RATIO = 0.5;
/** 推挽输出内阻（Ω），跟 74HC595 的输出同款 */
export const HC138_ROUT = 50;
/** 输入脚的下偏电阻（Ω）：没接的输入读作低电平（跟 hc595 的输入脚同款） */
export const HC138_RIN = 10_000_000;

/**
 * 纯组合逻辑真值表（查手册 Table 2）：使能有效（G1=1、G2A=0、G2B=0）时返回被选中的那一路 0~7，
 * 否则返回 8 = 不使能（8 路全高）。a 是三位二进制 A2A1A0 拼的 0~7。
 */
export function hc138Select(a: number, g1: number, g2a: number, g2b: number): number {
  if (g1 !== 1 || g2a !== 0 || g2b !== 0) return 8;
  return a & 7;
}

// ───────────────────────── 运行模型 ─────────────────────────

export class Hc138Device extends BaseDevice {
  private powered = false;
  /** 0~7 = 选中的那路输出（输出低），8 = 没选中（不使能 / 没供电） */
  private sel = 8;
  /** 6 个输入的最后一次读数（a0|a1<<1|a2<<2|g1<<3|g2a<<4|g2b<<5），进 settle 签名 */
  private inBits = 0;

  override reset(): void {
    this.powered = false;
    this.sel = 8;
    this.inBits = 0;
  }

  /** 读一个输入脚：按 CMOS 门槛 VCC/2 翻转。没接的脚被自己的 10MΩ 下偏拉到 ≈0V，读作 0 */
  private level(pin: string): 0 | 1 {
    return this.host.v(pin) >= this.host.vcc * HC138_VTH_RATIO ? 1 : 0;
  }

  override sync(): boolean {
    const wasPowered = this.powered;
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    const a0 = this.level('a0');
    const a1 = this.level('a1');
    const a2 = this.level('a2');
    const g1 = this.level('g1');
    const g2a = this.level('g2a');
    const g2b = this.level('g2b');
    this.inBits = a0 | (a1 << 1) | (a2 << 2) | (g1 << 3) | (g2a << 4) | (g2b << 5);
    // 没供电：8 路全高阻（sel 记成 8，输出不打票）
    const want = this.powered ? hc138Select(a0 | (a1 << 1) | (a2 << 2), g1, g2a, g2b) : 8;
    let changed = false;
    if (want !== this.sel) {
      this.sel = want;
      changed = true;
    }
    if (wasPowered !== this.powered) changed = true; // 供电状态变了，输出要从高阻换成推挽（或反过来）
    return changed;
  }

  override stamp(s: StampSink): void {
    const g = 1 / HC138_ROUT;
    for (let i = 0; i < 8; i++) {
      const n = this.host.node(`y${i}`);
      if (!this.powered) {
        s.g(n, 0, 1e-9); // 没供电：高阻（真芯片没电不出力）
        continue;
      }
      s.g(n, 0, g);
      if (this.sel !== i) s.i(0, n, this.host.vcc * g); // 非选中 = 输出高；选中的那路只下拉
    }
    // 输入脚高阻（自带 10MΩ 下偏）；VCC/GND 是电源脚，不往矩阵打票（anchored() 判断用）
    for (const p of ['a0', 'a1', 'a2', 'g1', 'g2a', 'g2b']) {
      s.g(this.host.node(p), 0, 1 / HC138_RIN);
    }
  }

  override pinCurrent(pin: string): number {
    if (!pin.startsWith('y') || !this.powered) return 0;
    const i = Number(pin.slice(1));
    if (!(i >= 0 && i <= 7)) return 0;
    const v = this.host.v(pin);
    if (!Number.isFinite(v)) return 0;
    // 选中（输出低）：电流往里灌（负）；非选中（输出高）：电流往外流（正）
    return (this.sel === i ? -v : this.host.vcc - v) * (1 / HC138_ROUT) * 1000;
  }

  /** 影响打票的内部状态全进签名（组合逻辑元件，引擎签名去重用） */
  override sigState(): string {
    return `hc138p${this.powered ? 1 : 0}i${this.inBits}s${this.sel}`;
  }

  override view(): unknown {
    return {
      selected: this.powered && this.sel < 8 ? this.sel : -1,
      enabled: this.powered && this.sel < 8,
      powered: this.powered,
      inputs: {
        a0: this.inBits & 1,
        a1: (this.inBits >> 1) & 1,
        a2: (this.inBits >> 2) & 1,
        g1: (this.inBits >> 3) & 1,
        g2a: (this.inBits >> 4) & 1,
        g2b: (this.inBits >> 5) & 1,
      },
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `74HC138（${this.part.label ?? this.part.id}）没接电源：VCC（脚 16）接 5V、GND（脚 8）接地，不然 8 路输出都是悬空的`,
      });
    }
  }
}

// ───────────────────────── 画法（DIP-16：左列 1~8，右列 16~9） ─────────────────────────

/** 左列：脚 1~8。低有效的带反相圈（G2A/G2B/Y7） */
const HC138_LEFT: Array<{ name: string; label: string; bubble: boolean; num: number }> = [
  { name: 'a0', label: 'A0', bubble: false, num: 1 },
  { name: 'a1', label: 'A1', bubble: false, num: 2 },
  { name: 'a2', label: 'A2', bubble: false, num: 3 },
  { name: 'g2a', label: 'G2A', bubble: true, num: 4 },
  { name: 'g2b', label: 'G2B', bubble: true, num: 5 },
  { name: 'g1', label: 'G1', bubble: false, num: 6 },
  { name: 'y7', label: 'Y7', bubble: true, num: 7 },
  { name: 'gnd', label: 'GND', bubble: false, num: 8 },
];
/** 右列：脚 16~9。Y0~Y6 低有效带圈，VCC 不带 */
const HC138_RIGHT: Array<{ name: string; label: string; bubble: boolean; num: number }> = [
  { name: 'vcc', label: 'VCC', bubble: false, num: 16 },
  { name: 'y0', label: 'Y0', bubble: true, num: 15 },
  { name: 'y1', label: 'Y1', bubble: true, num: 14 },
  { name: 'y2', label: 'Y2', bubble: true, num: 13 },
  { name: 'y3', label: 'Y3', bubble: true, num: 12 },
  { name: 'y4', label: 'Y4', bubble: true, num: 11 },
  { name: 'y5', label: 'Y5', bubble: true, num: 10 },
  { name: 'y6', label: 'Y6', bubble: true, num: 9 },
];

function hc138Svg(_part: PartInst): string {
  let s = rectFill(14, 2, 102, 114, '#23252a', 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M60 2 A5 5 0 0 0 70 2 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="7" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(65, 52, '74HC138', 11, '#d6dae0');
  s += text(65, 65, '3线—8线译码器', 7, '#8a8f96');
  for (let i = 0; i < 8; i++) {
    const y = HC138_PIN_Y[i];
    const l = HC138_LEFT[i];
    // 引线：带圈的只画到圈边（x=12），圈贴在本体边上（课本画法）
    s += stub(0, y, l.bubble ? 12 : 14, y);
    if (l.bubble) s += `<circle cx="14.2" cy="${y}" r="2.2" fill="#23252a" stroke="#c9ccd2" stroke-width="1"/>`;
    s += mono(21, y + 2, String(l.num), 5, SILK, 'start');
    s += mono(31, y + 2.8, l.label, 7, '#c9ccd2', 'start');
    const r = HC138_RIGHT[i];
    s += stub(r.bubble ? 118 : 116, y, 130, y);
    if (r.bubble) s += `<circle cx="115.8" cy="${y}" r="2.2" fill="#23252a" stroke="#c9ccd2" stroke-width="1"/>`;
    s += mono(109, y + 2, String(r.num), 5, SILK, 'end');
    s += mono(99, y + 2.8, r.label, 7, '#c9ccd2', 'end');
  }
  s += pins([
    ...HC138_PIN_Y.map((y) => ({ x: 0, y })),
    ...HC138_PIN_Y.map((y) => ({ x: 130, y })),
  ]);
  return s;
}

// ───────────────────────── 元件定义 ─────────────────────────

const hc138Def: PartDef = {
  type: 'hc138',
  name: '74HC138 译码器',
  category: 'logic',
  description: '3 线转 8 线译码器：A0~A2 三位二进制译出 8 路，选中的那路输出低电平、其余输出高。数码管位选扩展、流水灯常用',
  // HC 前缀全库没占用（已占清单见 work\Q\v045\BRIEF.md），自动编号会出 HC1、HC2
  refPrefix: 'HC',
  size: { w: 130, h: 118 },
  pins: [
    { name: 'a0', x: 0, y: 10, kind: 'input', label: 'A0', description: '选择输入 A0（脚 1）：三位二进制的低位' },
    { name: 'a1', x: 0, y: 24, kind: 'input', label: 'A1', description: '选择输入 A1（脚 2）' },
    { name: 'a2', x: 0, y: 38, kind: 'input', label: 'A2', description: '选择输入 A2（脚 3）：三位二进制的高位' },
    { name: 'g2a', x: 0, y: 52, kind: 'input', label: 'G2A', description: '使能 G2A（脚 4，低有效，带圈）：接地才工作' },
    { name: 'g2b', x: 0, y: 66, kind: 'input', label: 'G2B', description: '使能 G2B（脚 5，低有效，带圈）：接地才工作' },
    { name: 'g1', x: 0, y: 80, kind: 'input', label: 'G1', description: '使能 G1（脚 6，高有效）：接高电平才工作，可以当总开关' },
    { name: 'y7', x: 0, y: 94, kind: 'output', label: 'Y7', description: '输出 Y7（脚 7，低有效）：选中时输出低电平' },
    { name: 'gnd', x: 0, y: 108, kind: 'power', label: 'GND', description: '地（脚 8）' },
    { name: 'vcc', x: 130, y: 10, kind: 'power', label: 'VCC', description: '电源 5V（脚 16）' },
    { name: 'y0', x: 130, y: 24, kind: 'output', label: 'Y0', description: '输出 Y0（脚 15，低有效）：选中时输出低电平' },
    { name: 'y1', x: 130, y: 38, kind: 'output', label: 'Y1', description: '输出 Y1（脚 14，低有效）' },
    { name: 'y2', x: 130, y: 52, kind: 'output', label: 'Y2', description: '输出 Y2（脚 13，低有效）' },
    { name: 'y3', x: 130, y: 66, kind: 'output', label: 'Y3', description: '输出 Y3（脚 12，低有效）' },
    { name: 'y4', x: 130, y: 80, kind: 'output', label: 'Y4', description: '输出 Y4（脚 11，低有效）' },
    { name: 'y5', x: 130, y: 94, kind: 'output', label: 'Y5', description: '输出 Y5（脚 10，低有效）' },
    { name: 'y6', x: 130, y: 108, kind: 'output', label: 'Y6', description: '输出 Y6（脚 9，低有效）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: hc138Svg,
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as { selected?: number; powered?: boolean };
    let out = '';
    if (st.powered === false) {
      out += text(65, 90, '未供电', 8, '#6f757e');
      return out;
    }
    // 8 路输出各一个状态点：选中的（输出低）亮红，其余灰
    for (let i = 0; i < 8; i++) {
      const cx = i === 7 ? 9 : 121; // Y7 在左列，其余在右列
      const cy = i === 7 ? HC138_PIN_Y[6] : HC138_PIN_Y[i + 1];
      if (st.selected === i) {
        out += glow(cx, cy, 2.8, '#ff6b5e') + `<circle cx="${cx}" cy="${cy}" r="2.8" fill="#ff5240" stroke="none"/>`;
      } else {
        out += `<circle cx="${cx}" cy="${cy}" r="2.4" fill="#6f757e" stroke="none"/>`;
      }
    }
    return out;
  },
};

export const HC138_PARTS: ExtraPart[] = [{ def: hc138Def, create: (part) => new Hc138Device(part) }];
