/**
 * 例程：ULN2003 驱动灯和电机。
 *
 * 课本上的标准接法：P1.0、P1.1 接 ULN2003 的 IN1、IN2；OUT1 接直流电机的负极（正极接 5V），
 * OUT2 接灯的负极（正极经 470Ω 电阻接 5V）——写 1 的那一路，ULN2003 输出拉低，负载开；
 * 写 0 输出悬空，负载关。程序让电机和灯轮流开（各 0.3 秒），按住 KEY1 输入全拉低、全停。
 * 51 的口线带不动电机（高电平只有零点几 mA），ULN2003 当电流放大器用：输入只吃 0.3mA。
 * 这里接的是小电机（绕组 100Ω，开着「真实负载」时约吃 40mA）。真芯片输入 0.3mA 时只带得动几十毫安；
 * 大电机要吃几百毫安，输入得给到 1mA 左右，51 的口线直接给不够。
 * COM（9 脚）接负载电源正极（续流二极管的公共端），仿真里没有电感，不接也不影响。
 * （2026-12-21 主会话改：原来电机用默认的 10Ω 绕组、要吃约 390mA，真板上口线直驱带不动。）
 *
 * 电路摆位（照 wire-health 量着摆的，别凭感觉挪）：
 *  - ULN2003 在左（DIP-16 真实脚序），单片机在右上；P1.0/P1.1 从单片机左沿横着出来（y=80/100，
 *    在芯片外框上方），到 x=110/122 两条竖车道落下去，从左边横着进脚——照 74HC138 例程的摆法。
 *  - 电机在右下（out1 → 电机负极），它的负极线从电机底下（y=520）往右再沿 x=830 上去回到
 *    out1，避开电机自己的外框；正极线从底下绕到 x=620 接 5V。
 *  - 灯（out2 → LED 负极）用 ledToVcc 标准摆法，负极线从 x=390 落下去（避开灯自己的供电外框）。
 *  - COM 接电机的 5V（同一条电源网，从 x=330 车道下去再横过去）；GND（脚 8）接芯片左下的地。
 *  - 按键 KEY1 用教学板的接法：3 脚接 P3.2，2 脚对角接地（1、2 内部相通，3、4 内部相通）。
 */
import type { Example } from '../types';
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, P, mcu, withDelay } from '../shared';

function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const uln = b.add('uln2003', 180, 160, undefined, 'ULN1');
  // 左列脚 (180, 170~274)：in1~in7、gnd；右列脚 (310, 170~274)：out1~out7、com
  const u = mcu(b, 760, 60); // P1.0/P1.1 在左沿 (760, 80/100)，P3.2 在左下 (760, 280)

  // ── P1.0 → IN1（电机）、P1.1 → IN2（灯）：横着出来，两条竖车道落下去，从左进脚 ──
  b.wireVia(u, 'P10', uln, 'in1', [
    [110, P(u, 1, 0).y],
    [110, 170],
  ]);
  b.wireVia(u, 'P11', uln, 'in2', [
    [122, P(u, 1, 1).y],
    [122, 185],
  ]);

  // ── OUT1 → 电机负极（正极接 5V）。负极线从电机底下往左（y=520，在单片机外框底下过），
  //    再沿 x=345 车道上去（避开灯的供电外框 400~440、COM 车道 330），从右进 out1 ──
  const motor = b.add('dcmotor', 700, 420, { resistance: 100 }, 'M1'); // 小电机（绕组 100Ω）：+(715,484) −(765,484)
  b.wireVia(motor, '-', uln, 'out1', [
    [765, 520],
    [345, 520],
    [345, 170],
  ]);
  const mv = b.vccAt(620, 560);
  b.wireVia(motor, '+', mv, 'vcc', [
    [715, 580],
    [620, 580],
  ]);

  // ── OUT2 → 灯（低电平亮）。负极线从 x=390 落下去，避开灯自己的供电外框（x 400~440）──
  const led = b.ledToVcc(560, 300, 'red', 470);
  led.label = 'LED1';
  b.wireVia(uln, 'out2', led, 'k', [
    [390, 185],
    [390, 300],
  ]);

  // ── COM（9 脚）接负载电源正极（和电机 5V 同一条网）；GND（8 脚）接地 ──
  b.wireVia(uln, 'com', mv, 'vcc', [
    [330, 274],
    [330, 560],
  ]);
  b.wireVia(uln, 'gnd', b.gndAt(110, 330), 'gnd', [
    [110, 274],
  ]);

  // ── 按键 KEY1 接 P3.2（教学板接法：3 脚信号、2 脚对角接地），按住 = 输入全拉低全停 ──
  const btn = b.place('button', '3', 680, 280, undefined, 'KEY1'); // 1(620,280) 2(620,300) 3(680,280) 4(680,300)
  b.wire(btn, '3', u, 'P32');
  const gKey = b.gndAt(600, 330);
  b.wireVia(btn, '2', gKey, 'gnd', [
    [600, 300],
  ]);

  return b.doc();
}

export const ULN2003_EXAMPLES: Example[] = [
  {
    id: 'uln2003-driver',
    name: 'ULN2003 驱动灯和电机',
    offboard: true,
    desc: 'P1.0、P1.1 接 ULN2003 的 IN1、IN2，OUT1 接小电机、OUT2 接灯：写 1 的那路输出拉低，负载开，电机和灯轮流开各 0.3 秒。按住 KEY1 全停。口线带不动电机，ULN2003 当电流放大器用。ULN2003 不在教学板上，烧进真板要自己外接',
    project: {
      name: 'ULN2003 驱动灯和电机',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(),
      source: withDelay(`#include <reg52.h>

sbit KEY1 = P3^2;    /* 按键：按住 = 全停（P1 全 0，两路输出都断开） */

${DELAY}

/* ULN2003 的用法：输入高（≥2V）→ 输出拉低 → 接在电源和输出之间的负载通电。
   输出是集电极开路的，只能拉低、不能送高，所以负载一律「正极接电源、负极接输出」。
   P1.0 → IN1 → OUT1 接电机（正极接 5V），P1.1 → IN2 → OUT2 接灯（正极经 470Ω 接 5V）。
   51 口线的高电平带不动电机，ULN2003 输入只吃 0.3mA。这里接的是小电机（绕组 100Ω，约吃 40mA），
   真芯片输入 0.3mA 时带得动；要带几百毫安的大电机，输入得给到 1mA 左右。 */
void main(void)
{
    while (1)
    {
        if (KEY1 == 0)
        {
            P1 = 0x00;    /* 按住：输入全低，输出全断开，灯灭电机停 */
        }
        else
        {
            P1 = 0x01;    /* IN1 高 → OUT1 拉低 → 电机转 */
            delay_ms(300);
            P1 = 0x02;    /* IN2 高 → OUT2 拉低 → 灯亮（低电平亮） */
            delay_ms(300);
        }
    }
}
`),
    },
  },
];
