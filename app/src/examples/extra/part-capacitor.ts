/**
 * 例程：去耦电容 + 流水灯（Q55，offboard——电容不在木西教学板上，照真电路画上看画法）。
 * 电路：单片机 P1.0~P1.3 接四路灯（低电平点亮，VCC→470Ω→LED→口线，和教学板一个画法）；
 * 电源进线旁边挂两只去耦电容——电解 10µF（C1，+ 接电源）和瓷片 104（C2，100nF），
 * 各从 5V 到地。电容在仿真里不起作用（直流下当开路），这个例程是看电容的画法和极性标记，
 * 顺便跑一个流水灯证明电路照常工作。
 */
import type { Example } from '../types';
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, mcu, withDelay } from '../shared';

function capCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140); // P1.0~P1.3 在左侧 y 160~220

  // 四路灯（低电平点亮）：照 ledToVcc 的验证过摆法，行距 84。
  // 灯 → 单片机走显式车道（自动走线会从下一盏灯的外框里穿过去，点中率只有四成多）：
  // 每盏灯的 k 脚先向下钻进行间隙（210 / 294 / 378 / 462），横到自己的竖车道
  // （240 / 252 / 264 / 276，隔 12），再上去平着进 P1.x——四根线互不交叉。
  const kys = [200, 284, 368, 452];
  const lanes = [240, 252, 264, 276];
  const gaps = [210, 294, 378, 462];
  kys.forEach((ky, i) => {
    const led = b.ledToVcc(170, ky);
    led.label = `D${i + 1}`;
    b.wireVia(led, 'k', u, `P1${i}`, [
      [170, gaps[i]],
      [lanes[i], gaps[i]],
      [lanes[i], 160 + 20 * i],
    ]);
  });

  // 去耦电容：电解 10µF（+ 接 5V）和瓷片 104（100nF），各挂一对 5V / 地符号（都通同一条电源网）。
  // 电容的脚在它外框左右两条边的正中间，线直上直下会贴着外框边走（采样点落进框里，点中率只有五成），
  // 所以四根线都从外侧绕：a 脚从左边平着进，k / b 脚从右边平着出（照 chip-ir 里 R701 的躲法）
  const v1 = b.vccAt(560, 240);
  const ecap = b.place('ecap', 'a', 560, 300, undefined, 'C1'); // a(560,300) k(640,300)
  b.wireVia(v1, 'vcc', ecap, 'a', [
    [560, 252],
    [534, 252],
    [534, 300],
  ]);
  const g1 = b.gndAt(640, 360);
  b.wireVia(ecap, 'k', g1, 'gnd', [
    [668, 300],
    [668, 360],
  ]);

  const v2 = b.vccAt(760, 240);
  const ccap = b.place('ccap', 'a', 760, 300, undefined, 'C2'); // a(760,300) b(840,300)
  b.wireVia(v2, 'vcc', ccap, 'a', [
    [760, 252],
    [734, 252],
    [734, 300],
  ]);
  const g2 = b.gndAt(840, 360);
  b.wireVia(ccap, 'b', g2, 'gnd', [
    [868, 300],
    [868, 360],
  ]);

  return b.doc();
}

export const CAPACITOR_EXAMPLES: Example[] = [
  {
    id: 'cap-decouple-leds',
    name: '去耦电容和流水灯',
    offboard: true,
    desc: '照真电路画两只去耦电容：电源进线旁电解 10µF（C1，+ 接 5V）和瓷片 104（C2），都从 5V 到地。电容在仿真里不起作用，这个例程看画法和极性标记，顺带跑流水灯：P1.0~P1.3 的四盏灯轮流亮，一个接一个。',
    project: {
      name: '去耦电容和流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: capCircuit(),
      source: withDelay(`#include <reg52.h>

/* 四盏灯接 P1.0~P1.3（低电平点亮）。电容 C1 / C2 挂在电源上，程序里用不到它们 */
${DELAY}

/* 依次点亮的口线：1111 1110 → 只有 P1.0 的灯亮，再依次挪到 P1.1、P1.2、P1.3 */
unsigned char code tab[4] = {0xfe, 0xfd, 0xfb, 0xf7};

void main(void)
{
    unsigned char i;
    while (1)
    {
        for (i = 0; i < 4; i++)
        {
            P1 = tab[i];       /* 第 i 盏灯亮，其余灭 */
            delay_ms(300);
        }
    }
}
`),
    },
  },
];
