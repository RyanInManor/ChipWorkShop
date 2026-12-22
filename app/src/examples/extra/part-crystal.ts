/**
 * 例程：晶振最小系统 + 流水灯。
 * 单片机 + 晶振（接 XTAL1、XTAL2）+ 电源就是最小系统的样子。晶振只画不算：
 * 仿真的时钟在顶栏选（默认 11.0592 MHz），接不接、频率填多少都不改变仿真。
 * 程序是课本写法的流水灯：8 个灯（低电平亮）轮流亮，一个亮半秒。
 *
 * 单片机开了 showPower（电源脚可见）：VCC、GND 接了符号，XTAL1、XTAL2 才有脚可接晶振。
 * 晶振不在木西教学板上，标 offboard。走线规矩照 dipflow 的 ledRow（8 盏灯一列、每盏自己的竖线进单片机）。
 */
import type { Example } from '../types';
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, P, withDelay } from '../shared';

/** 一盏"低电平点亮"的灯：VCC → 470Ω → LED → (kx, ky)，摆法照 dipflow 的 ledRow（电阻比 ledToVcc 靠左 20，
 * 电阻 → 灯的连线有 50px 实线，逐点都点得到） */
function ledRow(b: CircuitBuilder, kx: number, ky: number, color: string): PartInst {
  const led = b.place('led', 'k', kx, ky, { color });
  const a = b.pin(led, 'a');
  const r = b.place('resistor', 'b', kx - 50, a.y - 10, { resistance: 470 });
  const ra = b.pin(r, 'a');
  b.wireVia(b.vccAt(ra.x - 30, ra.y - 30), 'vcc', r, 'a', [[ra.x - 30, ra.y]]);
  b.wireVia(r, 'b', led, 'a', [[kx, a.y - 10]]);
  return led;
}

function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = b.add('stc89c52rc', 400, 120, { clockHz: CLOCK, showPower: true }, 'U1');
  // 左边 P1 在 y 140~280；RST (400,460)、XTAL1 (400,480)、XTAL2 (400,500)；右边 VCC (540,480)、GND (540,500)

  // 8 盏灯（低电平亮）接 P1，摆法和走线照 dipflow（灯在单片机左边一列，每盏走自己的竖线，
  // 竖线间距 10px，体检的命中半径按这个画布的缩放算约 6.5px，互不挡）
  for (let i = 0; i < 8; i++) {
    const led = ledRow(b, 200, 180 + 76 * i, ['red', 'yellow', 'green', 'blue'][i % 4]);
    led.label = `D${i + 1}`;
    const k = b.pin(led, 'k');
    const p = P(u, 1, i);
    b.wireVia(led, 'k', u, `P1${i}`, [[260 + 10 * i, k.y], [260 + 10 * i, p.y]]);
  }

  // 晶振：左下角。a 脚先沿 x=65（在供电符号 x≤60 右边一点）上来，横线走在整列灯的下面
  // （y=730，最低一盏灯的外框底在 712，这条线从它底下过，一根竖线 x=340 上去接 XTAL1；
  // b 脚沿 x=360 的竖线（灯的竖线最右 330、单片机外框 400，都不沾）上去接 XTAL2
  const xtal = b.place('crystal', 'a', 65, 804, undefined, 'X1');
  b.wireVia(xtal, 'a', u, 'XTAL1', [
    [65, 730],
    [340, 730],
    [340, 480],
  ]);
  b.wireVia(xtal, 'b', u, 'XTAL2', [
    [360, 804],
    [360, 500],
  ]);

  // 电源脚（showPower 打开后才看得见）：VCC、GND 各接一个符号（引擎按已供电仿真，这里是照真电路画）
  const v = b.vccAt(620, 480);
  b.wire(u, 'VCC', v, 'vcc');
  const g = b.gndAt(620, 500);
  b.wire(u, 'GND', g, 'gnd');

  return b.doc();
}

export const CRYSTAL_EXAMPLES: Example[] = [
  {
    id: 'crystal-minsys',
    name: '晶振最小系统和流水灯',
    offboard: true,
    desc: '单片机加晶振就是最小系统的样子。晶振接 XTAL1 和 XTAL2。仿真里不接晶振也照常跑，时钟频率在顶栏选，接上是为了照真电路画。程序让 8 个灯轮流亮，一个亮半秒。',
    project: {
      name: '晶振最小系统和流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(),
      source: withDelay(`#include <reg52.h>

/* 最小系统：单片机 + 电源 + 晶振。
   晶振接 XTAL1（19 脚）和 XTAL2（18 脚），真电路里晶振旁边还有两只 30pF 小电容。
   仿真里时钟在顶栏选（默认 11.0592 MHz），晶振接不接、上面标的频率是多少，
   都不改变仿真。接上晶振是照真电路画，练的是最小系统长什么样。 */

${DELAY}

/* 流水灯：把 0 依次挪一位。灯是低电平亮（VCC → 电阻 → 灯 → 口线） */
unsigned char code TAB[8] = {0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F};

void main(void)
{
    unsigned char i;
    while (1)
    {
        for (i = 0; i < 8; i++)
        {
            P1 = TAB[i];   // 第 i 位是 0，对应的灯亮，其余灭
            delay_ms(500); // 一个灯亮半秒
        }
    }
}
`),
    },
  },
];
