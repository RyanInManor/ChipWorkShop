/**
 * 例程：74HC138 流水灯（译码器扩展）。
 *
 * 课本上的标准接法：P1.0~P1.2 接 74HC138 的 A0~A2（三位二进制选择），P1.3 接 G1（高有效使能，
 * 程序里保持 1），G2A/G2B 接地（低有效，接地 = 允许工作）；Y0~Y7 各带一路 5V→470Ω→LED，
 * LED 负极接 Y 脚——选中那路输出低电平，灯亮；其余 7 路输出高，灯灭。程序让三位二进制
 * 0~7 循环计数，8 盏灯依次点亮。按键 KEY1 接在 G1 和地之间：按下把 G1 拉到地，译码器
 * 不使能，8 路全部输出高，灯全灭——G1 在这里当总开关（松开弹回，接着流水）。
 *
 * 3 根口线控 8 盏灯，这就是译码器的用处：口线不够时，用几根地址线换来更多的输出路数。
 *
 * 电路摆位（照 app/tests/wire-health.ts 逐根量出来的，别凭感觉挪，2026-12-20；12-21 主会话返工：
 * 缩放条悬在适配视图底部正中、盖住内容底边下方那一块——所有线不许钻到元件包围盒底下，
 * 按键和它的地挪到左下角把「最底下」挪离缩放条正中，见下）：
 *  - 74HC138 按 DIP-16 真实脚序画：左列 1~8（A0~A2、G2A、G2B、G1、Y7、GND），右列 16~9
 *    （VCC、Y0~Y6）。Y7 在左列是真实脚序，它的灯（D7）在灯列最底下；Y7 的线沿 x=130
 *    （缩放条覆盖范围的左边之外）下到灯列底行 y=988 再横着进脚，全程不出元件包围盒。
 *  - A0~A2、G1 从单片机左沿横着出来（y=80~140），到 x=110/122/134/146 四条竖车道落下去，
 *    从左边横着进脚。车道从左到右按脚位从上到下排。
 *  - 灯一盏一个「单元」：LED 在 x=540 一列（负极朝左下的标准竖灯），电阻和电源符号放在
 *    灯的右边（5V→电阻→LED，电流从右往左流进负极）——Y 线从左边横着进负极，
 *    负极那一行除灯自己外什么都没有，每根线都点得到。行距 84。
 *  - Y0~Y6 从右列横着出来，走 x=450~330 七条竖车道（离芯片越远的脚车道越靠右）落到
 *    各自负极的高度再横着进脚。
 *  - 按键 KEY1 和它的地符号摆在左下角（x<130，也在缩放条覆盖范围之外），把整张图的
 *    「最底下」挪到左边，灯列那行就离缩放条更远。1 脚接 G1 车道上的接线点，4 脚对角接地，
 *    G1 的上拉靠 P1.3 锁存 1 时的内部 10kΩ，不用外接电阻——和教学板按键（S17）一个接法。
 */
import type { Example } from '../types';
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, P, mcu, withDelay } from '../shared';


/** 8 盏灯负极的纵坐标（行距 84） */
const LED_KY = [400, 484, 568, 652, 736, 820, 904, 988];
/** Y0~Y6 的竖车道 x（Y0 离芯片最远）：车道次序和目标次序一致，车道之间互不交叉 */
const Y_LANE = [450, 430, 410, 390, 370, 350, 330];
/** 灯列的 x（LED 负极所在竖线） */
const LED_KX = 540;

/**
 * 一盏「低电平点亮」的灯，电阻和电源符号放在灯的右侧（ledToVcc 是放左边，这里镜像过来：
 * Y 线要从左边进负极，负极那一行必须让空）。5V 符号(脚朝下) → 竖直下来 → 横着向左进电阻
 * b 端 → 电阻 a 端 → 横着向左 → LED 正极 → 负极 (kx, ky)。摆位尺寸：LED 外框
 * [kx−20,kx+20]、电阻 [kx+60,kx+140]（y ky−94~ky−54）、5V 符号 [kx+150,kx+190]
 * （y ky−130~ky−94）——三块上下都不和相邻单元打架（行距 84）。
 */
function ledUnit(b: CircuitBuilder, kx: number, ky: number, label: string): PartInst {
  const led = b.place('led', 'k', kx, ky);
  led.label = label;
  const a = b.pin(led, 'a'); // (kx, ky−64)
  const r = b.place('resistor', 'a', kx + 60, a.y - 10, { resistance: 470 }); // r.a (kx+60, ky−74)，r.b (kx+140, ky−74)
  const rb = b.pin(r, 'b');
  const v = b.vccAt(kx + 170, rb.y - 20); // 脚落在 (kx+170, ky−94)
  b.wireVia(v, 'vcc', r, 'b', [[kx + 170, rb.y]]); // 5V 符号竖直下来，从右边横着进电阻 b 端
  b.wireVia(r, 'a', led, 'a', [[kx, rb.y]]); // 电阻 a 端横着向左进 LED 正极
  return led;
}

function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 760, 60); // P1.0~P1.3 在左沿 (760, 80/100/120/140)
  const hc = b.add('hc138', 180, 160, undefined, 'HC1');
  // 左列脚 (180, 170~268)：a0 a1 a2 g2a g2b g1 y7 gnd；右列脚 (310, 170~268)：vcc y0~y6

  // ── 选择线：P1.0~P1.2 → A0/A1/A2。横着出来，三条竖车道落下去，从左进脚 ──
  b.wireVia(u, 'P10', hc, 'a0', [
    [110, P(u, 1, 0).y],
    [110, 170],
  ]);
  b.wireVia(u, 'P11', hc, 'a1', [
    [122, P(u, 1, 1).y],
    [122, 184],
  ]);
  b.wireVia(u, 'P12', hc, 'a2', [
    [134, P(u, 1, 2).y],
    [134, 198],
  ]);

  // ── 使能 G1：P1.3 的车道落到接线点 J1（100,240），J1 右边横着进 G1 脚、
  //    左边沿 x=100 下到左下角的按键（按下 = G1 接地 = 总开关关）──
  const j1 = b.junction(100, 240);
  b.wireVia(u, 'P13', j1, 'pin', [
    [100, P(u, 1, 3).y],
    [100, 240],
  ]);
  b.wire(j1, 'pin', hc, 'g1');
  const key = b.place('button', '1', 46, 950, undefined, 'KEY1'); // 1(46,950) 2(46,970) 3(106,950) 4(106,970)
  b.wireVia(j1, 'pin', key, '1', [
    [100, 930],
    [46, 930],
  ]);
  // 4 脚对角接地（1、2 内部相通，3、4 内部相通：信号和地要分在两组里）
  const gKey = b.gndAt(26, 1004);
  b.wireVia(key, '4', gKey, 'gnd', [
    [106, 990],
    [26, 990],
  ]);

  // ── G2A/G2B 接地（低有效，接地才工作）；地符号的 x 和按键地的对齐（6 / 44 两列）──
  b.wireVia(hc, 'g2a', b.gndAt(64, 236), 'gnd', [[64, 212]]);
  b.wireVia(hc, 'g2b', b.gndAt(26, 280), 'gnd', [[26, 226]]);

  // ── 芯片供电：VCC（脚 16）的线沿 y=170 向右走到 x=600 再上去接 5V 符号
  //    （5V 符号放在 y<74，避开 A0~G1 的四根横线）；GND（脚 8）先向左离开芯片外框再竖直下 ──
  b.wireVia(hc, 'vcc', b.vccAt(600, 70), 'vcc', [[600, 170]]);
  b.wireVia(hc, 'gnd', b.gndAt(170, 330), 'gnd', [[170, 268]]);

  // ── Y0~Y6 → D0~D6：横着出来，竖车道落下去，从左横着进灯的负极 ──
  for (let i = 0; i < 7; i++) {
    const led = ledUnit(b, LED_KX, LED_KY[i], `D${i}`);
    b.wireVia(hc, `y${i}`, led, 'k', [
      [Y_LANE[i], 184 + 14 * i],
      [Y_LANE[i], LED_KY[i]],
    ]);
  }

  // ── Y7（脚 7 在左列！）→ D7：沿 x=130（缩放条覆盖范围的左边之外）一直下到灯列底行
  //    （y=988），再横着向右进脚。全程不出元件包围盒（最底 y=988）——以前绕到 y=1040 的那根
  //    横线正好从适配视图的缩放条底下穿过（缩放条盖住内容底边下方那一块），改贴着底行走。──
  const led7 = ledUnit(b, LED_KX, LED_KY[7], 'D7');
  b.wireVia(hc, 'y7', led7, 'k', [
    [130, 254],
    [130, 988],
  ]);

  return b.doc();
}

export const HC138_EXAMPLES: Example[] = [
  {
    id: 'hc138-chase',
    name: '74HC138 流水灯',
    offboard: true,
    desc: 'P1.0~P1.2 送三位二进制，74HC138 译码后依次选通 Y0~Y7，8 盏灯轮流点亮、循环往复；按下 KEY1 断开使能，灯全灭，松开接着流水。3 根口线控 8 盏灯，这就是译码器的用处。74HC138 不在教学板上，烧进真板要自己外接',
    project: {
      name: '74HC138 流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(),
      source: withDelay(`#include <reg52.h>

sbit HC_G1 = P1^3;   // 74HC138 的 G1 使能脚（高有效）：程序里保持 1
                     // 按键 KEY1 按下时把 G1 拉到地，8 路全灭；松开接着流水

${DELAY}

void main(void)
{
    unsigned char n = 0;    // 送给 A2~A0 的三位二进制，0~7 循环

    HC_G1 = 1;              // 打开译码器（G2A、G2B 已接地，低有效）
    while (1)
    {
        P1 = 0xF8 | n;      // P1.0~P1.2 = n（A0~A2），P1.3 保持 1
        delay_ms(500);      // 每路亮半秒
        n++;
        if (n >= 8) n = 0;
    }
}
`),
    },
  },
];
