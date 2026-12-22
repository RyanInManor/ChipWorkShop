/**
 * 木西 MX-MCS51-JCB V1.0 教学板的两个公共电路模块：独立按键 + 无源蜂鸣器。
 * 接线照 work\BOARD\muxi-spec.md 第一节（主会话已对原图核对）：
 *  - 独立按键：S17=P3.2、S18=P3.3、S19=P3.4、S20=P3.5；一头接单片机脚，另一头接 GND，按下是 0。
 *    button 元件 1、2 脚在左（内部相通）、3、4 脚在右（内部相通）：右边一个脚接单片机、左边一个脚接地。
 *  - 无源蜂鸣器：P3.5 → 1kΩ（R401）→ PNP（Q401，发射极接 VCC，beta 用默认 100）→ 蜂鸣器（BZ401）→ GND。
 *    P3.5 给低 → PNP 导通；要响得让程序在 P3.5 上输出方波（约 2~4kHz）。
 *
 * 板上有两样东西这里画不了，落地方式（写例程的人请注意）：
 *  - 跳线帽 J2：元件库里没有跳线帽，不画成元件——P3.5 到 R401 之间那根导线就代表 J2，
 *    **真板上 J2 跳线帽要插着蜂鸣器才有声**。CircuitDoc 里虽有 notes 文字标注，但 CircuitBuilder
 *    不支持加 notes、本函数也不负责建 doc，所以最终例程请在自己的电路文档里补一条
 *    Note（放在这根线旁边）：「J2 跳线帽要插着」。
 *  - 续流二极管：元件库里没有单独的二极管元件（led 不能拿来凑），不画；仿真里蜂鸣器模型
 *    本身不含电感，关断时没有反电动势，不影响仿真现象。真板上这只二极管是保护 PNP 的。
 *
 * 摆法约定（2026-12-17 晚按 muxi.ts 定稿的单片机 (1080,400) 复核，别人要依赖）：P3.2~P3.5 在它
 * 左边缘 y=620/640/660/680（口线的高度只跟单片机的 y 有关，跟 x 无关）；这两样放单片机左下
 * x 390~1000、y 580~770 的区域（几个例程分着用这片地方；避开教材板的拨码开关 SW1：x ≤ 214 的地方
 * 不放元件）。出口线各自留在自己的高度上、横着进单片机左边缘——单片机挪到 1080 以后 S18/S19 的
 * 信号线有 560px 长，是量过走线体检的（四键电路最低点中率 65%、蜂鸣器电路 71%，都在及格线上）；
 * 不往下绕进 y 800 以后的通道。导线都从元件外框外面走（过 app/tests 里走线体检的四条判据）。
 */
import type { PartInst } from '@sncc/circuit';
import { CircuitBuilder } from './build';

// ───────────────────────── 独立按键 S17~S20 ─────────────────────────

/**
 * 每个键的落位：按钮左上角、接单片机的右脚（3 或 4）、接地的左脚（1 或 2）和地符号位置。
 * 地线的走法有讲究：gnd 符号的身体（40×36）从脚向下伸，线要是横着平进引脚，
 * 整段会贴着符号外框的上沿走，「点得到」检查里全被挡（2026-12-17 实测 w5 只有点中 35%）。
 * 所以统一走「先在出口脚的高度横出去 → 再竖直往下落进地符号的脚」，竖直段在符号身体上方，
 * 只有端点碰框。
 */
const KEY_LAYOUT: Record<
  17 | 18 | 19 | 20,
  { btn: [number, number]; sig: '3' | '4'; gndFrom: '1' | '2'; gndAt: [number, number]; gndVia: Array<[number, number]>; pin: string }
> = {
  // S17：按钮右上（pin4 在 y=620 正对 P3.2）；地符号在左下方 668，竖直下落段跨过 S18/S19 两根出口线（垂直相交不相连）
  17: { btn: [600, 590], sig: '4', gndFrom: '1', gndAt: [556, 668], gndVia: [[556, 600], [556, 668]], pin: 'P32' },
  // S18：按钮在左列，正对本键高度的脚是 pin4；地符号在按钮左下 680
  18: { btn: [460, 610], sig: '4', gndFrom: '2', gndAt: [440, 680], gndVia: [[440, 640], [440, 680]], pin: 'P33' },
  // S19：S18 正下方，pin3 正对 P3.4；地符号再往左下一格（400,700），从 pin1 出来走 y=660（和出口线同排）
  19: { btn: [460, 650], sig: '3', gndFrom: '1', gndAt: [400, 700], gndVia: [[400, 660], [400, 700]], pin: 'P34' },
  // S20：右列下面那颗（三个键把右列的高度让给出口线），pin3 正对 P3.5
  20: { btn: [600, 670], sig: '3', gndFrom: '2', gndAt: [580, 724], gndVia: [[580, 700], [580, 724]], pin: 'P35' },
};

/**
 * 放一颗独立按键并接好线（S17~S20 分别接 P3.2~P3.5，另一头接地，按下读 0）。
 * 返回按键元件（label = S17 / S18 / S19 / S20，测试和例程按它定位）。
 * 四颗按键不要叠着放两颗以上在同一列：按钮高 40，而单片机脚间距只有 20，
 * 落位表里已经把四颗错开成两列（右列 x 600~660 两颗、左列 x 460~520 两颗）。
 */
export function muxiKey(b: CircuitBuilder, u: PartInst, n: 17 | 18 | 19 | 20): PartInst {
  const lay = KEY_LAYOUT[n];
  const btn = b.add('button', lay.btn[0], lay.btn[1], undefined, `S${n}`);
  b.wire(btn, lay.sig, u, lay.pin);
  const g = b.gndAt(lay.gndAt[0], lay.gndAt[1]);
  b.wireVia(btn, lay.gndFrom, g, 'gnd', lay.gndVia);
  return btn;
}

// ───────────────────────── 无源蜂鸣器（J2 + R401 + Q401 + BZ401） ─────────────────────────

/**
 * 搭蜂鸣器那一串：P3.5 →（J2 跳线帽，画成导线）→ R401（1kΩ）→ Q401（PNP，发射极接 VCC）
 * → BZ401（无源蜂鸣器）→ GND，从右往左排在 y≈680 这一行：
 *  - R401 在 x 580~660（b 脚朝单片机，P3.5 → b 的那根 80px 导线就是 J2）；
 *  - Q401 在 x 460~520，左右 + 上下都镜像：基极转到右缘正对 R401.a（同一高度直连），
 *    发射极转到左上（向上挂 VCC 符号），集电极转到左下（绕下面去蜂鸣器 +）；
 *  - BZ401 在 x 390~450，左右镜像让 + 脚朝右对着集电极，− 脚在左下直接落地符号。
 * 全部元件在 x 380~700、y 580~760 里；R401.b → P3.5 那根 440px 的横线就是 J2，
 * 从元件区一直横到单片机左边缘（元件库里没有跳线帽，例程会在它旁边放一条画布文字注明）。
 */
export function muxiBuzzer(b: CircuitBuilder, u: PartInst): { buzzer: PartInst; resistor: PartInst; transistor: PartInst } {
  // R401：1kΩ（默认是 470，要改 1000）。P3.5 → R401.b 这根线代表板上的 J2 跳线帽（不插就没声）
  const resistor = b.add('resistor', 560, 660, { resistance: 1000 }, 'R401');
  b.wire(u, 'P35', resistor, 'b');
  // Q401：PNP，beta 用默认 100。flip 后引脚位置：b→(520,680)、c→(470,702)、e→(470,658)
  const transistor = b.add('pnp', 460, 648, undefined, 'Q401');
  transistor.flip = { h: true, v: true };
  b.wire(resistor, 'a', transistor, 'b');
  // 发射极挂 VCC：符号在发射极上方（脚朝下），线从 e 出来向上再向左进符号的脚
  const vcc = b.vccAt(455, 622);
  b.wireVia(transistor, 'e', vcc, 'vcc', [[470, 636], [455, 636]]);
  // BZ401：flip 后 + 在 (435,690)（右缘）、− 在 (405,690)（左缘）。集电极从下面绕过去进 +（脚在底边，从下面进才点得到）
  const buzzer = b.add('buzzer_passive', 390, 626, undefined, 'BZ401');
  buzzer.flip = { h: true };
  b.wireVia(transistor, 'c', buzzer, '+', [[470, 740], [435, 740]]);
  // − 直接落进正下方的地符号
  const gnd = b.gndAt(405, 724);
  b.wire(buzzer, '-', gnd, 'gnd');
  return { buzzer, resistor, transistor };
}
