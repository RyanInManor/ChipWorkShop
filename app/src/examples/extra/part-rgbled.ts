/**
 * 例程：RGB LED 七彩循环（Q55 第二版，offboard——RGB LED 不在木西教学板上，烧进真板要自己外接）。
 * 电路改成共阳（2026-12-20 主会话返工）：COM 接 5V，R / G / B 各串 330Ω 接 P1.0 / P1.1 / P1.2，
 * 引脚给 0 那一路亮。为什么：51 引脚灌电流强（给 0 = 30Ω 下拉，一拉到底）、拉电流弱（给 1 只有
 * 10kΩ 弱上拉）——老版共阴直驱每路只有 0.29 / 0.27 / 0.19mA，真板基本不亮；共阳灌电流回路
 * I = (5 − vf)/(330 + 30 + 25) = 7.79 / 7.27 / 5.19mA，真板点得亮。
 * 限流电阻没用任务口头上的 470Ω：470Ω 时蓝路 (5−3)/525 = 3.81mA，压降最大的蓝管点不亮（≥4mA
 * 验收线过不了）；330Ω 是常用值，三路都在 5mA 以上，合计 20.3mA 在 51 单口 20mA / 总 55mA 预算内。
 * 程序照课本写法查表循环 8 种口线组合：红 → 绿 → 蓝 → 黄 → 青 → 紫 → 白 → 灭，每色停半秒（给 0 亮）。
 */
import type { Example } from '../types';
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, P, mcu, withDelay } from '../shared';

function rgbCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 420, 140); // P1.0~P1.2 在左侧 y 160 / 180 / 200

  // 三个限流电阻（330Ω，蓝管压降大、470Ω 点不亮），横放一列，b 脚朝右接单片机，a 脚朝左接 RGB LED
  const rR = b.add('resistor', 240, 140, { resistance: 330 }, 'R1'); // a(240,160) b(320,160)
  const rG = b.add('resistor', 240, 220, { resistance: 330 }, 'R2'); // a(240,240) b(320,240)
  const rB = b.add('resistor', 240, 300, { resistance: 330 }, 'R3'); // a(240,320) b(320,320)

  // RGB LED（默认共阳）：引脚都朝下，摆在左下角。COM 接 5V——电源符号的脚在它外框的底边，
  // 从上面直接下来会贴着外框走（点不到），所以线绕到最底下再从下面进脚（照 chip-ir 里 R701 的躲法）。
  // V1 摆在最左下角（x 26~66）：例程里最靠下的元件不能落在画布底部正中，那里是固定的缩放条，
  // 载入适配视图后会把符号下半截挡住（第三版，2026-12-20 主会话核出）
  const rgb = b.add('rgbled', 60, 380, undefined, 'RGB1'); // r(70,452) g(98,452) com(126,452) b(154,452)
  const v = b.vccAt(46, 600); // pin(46,600)，外框 26~66 × 564~600
  b.wireVia(rgb, 'com', v, 'vcc', [
    [126, 630],
    [46, 630],
  ]);

  // 单片机 → 电阻 b 脚：P1.0 直着过去；P1.1 / P1.2 各走一条竖车道（382 / 394，隔 12）
  b.wire(u, 'P10', rR, 'b');
  b.wireVia(u, 'P11', rG, 'b', [
    [382, P(u, 1, 1).y],
    [382, 240],
  ]);
  b.wireVia(u, 'P12', rB, 'b', [
    [394, P(u, 1, 2).y],
    [394, 320],
  ]);

  // 电阻 a 脚 → RGB LED 三个通道：都从下面进脚（元件脚朝下）。三条竖车道 206 / 218 / 232，
  // 底下三条横通道 520 / 536 / 470，互相错开不重叠（有几处躲不开的交叉，线都够长、点得到）
  b.wireVia(rR, 'a', rgb, 'r', [
    [206, 160],
    [206, 520],
    [70, 520],
  ]);
  b.wireVia(rG, 'a', rgb, 'g', [
    [218, 240],
    [218, 536],
    [98, 536],
  ]);
  b.wireVia(rB, 'a', rgb, 'b', [
    [232, 320],
    [232, 470],
    [154, 470],
  ]);

  return b.doc();
}

export const RGBLED_EXAMPLES: Example[] = [
  {
    id: 'rgb-led-cycle',
    name: 'RGB LED 七彩循环',
    offboard: true,
    desc: 'RGB LED 轮流变颜色（共阳，低电平点亮）。COM 接 5V，P1.0/1/2 各串 330Ω 接红绿蓝三路，口线给 0 那一路亮——51 引脚灌电流强，这样接真板才亮得起（共阴直驱只有 0.2mA）。程序查表循环红绿蓝黄青紫白灭八种组合，每种半秒。',
    project: {
      name: 'RGB LED 七彩循环',
      clockHz: CLOCK,
      model: 'small',
      circuit: rgbCircuit(),
      source: withDelay(`#include <reg52.h>

/* 三个通道：共阳 RGB LED，COM 已经接 5V，口线给 0 这一路就亮。
   为什么用共阳：51 引脚灌电流强（给 0 内部是 30Ω 到地，一拉到底）、拉电流弱（给 1 只有
   10kΩ 的弱上拉）——共阴直驱每路只有 0.2~0.3mA，真板基本看不见；共阳低电平点亮，
   每路 5~8mA，真板亮得起。这也是木西板上所有灯「低电平亮」的同一个道理。 */
sbit RGB_R = P1^0;    /* 红通道（经 330Ω） */
sbit RGB_G = P1^1;    /* 绿通道（经 330Ω） */
sbit RGB_B = P1^2;    /* 蓝通道（经 330Ω） */

${DELAY}

/* 八种组合的口线表：bit0=红 bit1=绿 bit2=蓝，0 = 亮（共阳，低电平点亮）。
   红+绿=黄，绿+蓝=青，红+蓝=紫，三路全亮=白。 */
unsigned char code colors[8] = {
    0xFE, 0xFD, 0xFB,   /* 红、绿、蓝 */
    0xFC, 0xF9, 0xFA,   /* 黄、青、紫 */
    0xF8, 0xFF          /* 白、灭 */
};

void main(void)
{
    unsigned char i;
    while (1)
    {
        for (i = 0; i < 8; i++)
        {
            P1 = colors[i];   /* 三路一起换，混出下一种颜色 */
            delay_ms(500);
        }
    }
}
`),
    },
  },
];
