/**
 * 看门狗例程（Q23）：STC89C52RC 的片内看门狗。寄存器 WDT_CONTR 在 E1h
 * （《STC89C51RC系列单片机指南》§2.2.4；0xC1 是 STC15 系列的地址）。
 * 电路 = 木西公共搭板（8 路驱动 + 8 灯 + SW1）+ 独立按键 S17，和 key-led 同一套验证过的组合。
 * 现象：开机先不喂狗 → 约 2.3 秒后看门狗溢出、单片机自己复位（8 个灯全亮一下 = 「从头跑了」的记号，
 * 仿真里还会弹一条提示）；按一下 S17 切换自动喂狗：喂着 → D201 常亮、心跳灯 D202 半秒一闪、程序一直跑。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, withDelay } from '../shared';
import { muxiLedChain, muxiMcu } from '../muxi';
import { muxiKey } from '../muxi-io';

function wdtCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiLedChain(b, u);
  muxiKey(b, u, 17);
  return b.doc();
}

export const WDT_EXAMPLES: Example[] = [
  {
    id: 'watchdog',
    name: '看门狗',
    desc: 'STC89C52RC 片内看门狗。开机先不喂，约 2.3 秒后溢出，自己复位。按一下 S17 开自动喂狗，D201 常亮，D202 半秒一闪。再按一下关掉，过 2.3 秒又复位。真板忘了喂，板子每隔几秒自己重启。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '看门狗',
      clockHz: CLOCK,
      model: 'small',
      circuit: wdtCircuit(),
      source: withDelay(`#include <reg52.h>

sfr WDT_CONTR = 0xe1;    /* STC89C52RC 的看门狗控制寄存器在 E1h（STC15 系列才在 C1h） */
sbit KEY      = P3^2;    /* 板上的独立按键 S17：另一头接地，按下是 0 */
sbit FEED_LED = P1^0;    /* D201：喂狗指示，亮 = 正在自动喂狗 */
sbit HEART    = P1^1;    /* D202：心跳灯，程序活着就半秒一闪 */

#define WD_START 0x25    /* 0010 0101：开看门狗，预分频 64 → 11.0592MHz 约每 2.3 秒溢出 */
#define WD_FEED  0x35    /* 0011 0101：喂狗 = 把计数清零（预分频不变），要写整个字节 */

${DELAY}

void main(void)
{
    bit feeding = 0;         /* 开机先不喂，让看门狗咬一口给你看；想让它安静就按一下 S17 */
    unsigned int n = 0;

    WDT_CONTR = WD_START;    /* 上电就开看门狗。开了就关不掉（真板也只能断电才关得掉），只能一直喂 */
    P1 = 0xff;               /* 复位的记号：8 个灯全亮一下——它反复出现 = 程序在反复重启 */
    delay_ms(150);
    P1 = 0;

    while (1)
    {
        if (KEY == 0)            /* 按一下 S17：切换自动喂狗的开 / 关 */
        {
            delay_ms(10);        /* 消抖 */
            if (KEY == 0)
            {
                feeding = !feeding;
                FEED_LED = feeding;
                while (KEY == 0) WDT_CONTR = WD_FEED;  /* 按住的那会儿也要喂 */
                delay_ms(10);
            }
        }
        if (feeding) WDT_CONTR = WD_FEED;   /* 喂狗要顿顿都有：放在主循环里，每 5 毫秒喂一口 */

        delay_ms(5);
        n++;
        if (n >= 100) { n = 0; HEART = !HEART; }   /* 100 圈 × 5 毫秒 = 心跳灯半秒一闪 */
    }
}
`),
    },
  },
];
