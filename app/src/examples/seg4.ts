/**
 * 例程：四位数码管动态扫描显示（木西 MX-MCS51-JCB 教材板的板载数码管）。
 * 接线照 work\BOARD\muxi-spec.md（主会话对过课件原图）：
 *  - 四位数码管是**共阴**管：段 a b c d e f g dp 的正极接节点 D0~D7（8 路驱动的输出，
 *    P1.0=a … P1.7=dp，和 8 个灯共用同一套驱动），段给 1 亮；段码用共阴表
 *    0x3F,0x06,0x5B,0x4F,0x66,0x6D,0x7D,0x07,0x7F,0x6F。
 *  - 位 1~4 的公共端 DIG.1~DIG.4 接 P0.3~P0.0，给 0 选通那一位（P0=0xF7/0xFB/0xFD/0xFE）。
 *    显示位 1 在最左、位 4 在最右；元件下沿引脚从左到右是 D4~D1（位 1 的脚排在最右）。
 *  - 板上用数码管时要把管灯的拨码开关 SW1 全拨 OFF：灯的回路断开，每一路的电流全给段，
 *    不然灯和段分电流，两边都变暗（仿真里段会直接判成不亮）。
 *
 * 电路 = muxi.ts 的公共搭板（单片机 + 8 路驱动 + 8 灯 + SW1）+ 板载数码管块。
 * 数码管块封装成 muxiSeg4 导出，keypad 例程直接引用，不复制一份。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, withDelay } from './shared';
import { muxiLedChain, muxiMcu, muxiP0ToBottom, muxiTapsToTop, type MuxiTap } from './muxi';

/** 数码管块（DS1 + 8 路驱动的接线点 + 拨码开关），keypad 例程共用 */
export interface MuxiSeg4 {
  /** 四位数码管 DS1 */
  ds: PartInst;
  /** 8 路驱动输出（节点 Dx）的接线点，下标 = P1 位号 */
  taps: MuxiTap[];
  /** 灯回路的拨码开关 SW1（上电断开） */
  dip: PartInst;
}

/**
 * 板载四位数码管块：DS1 正着放 (512, 620)（2026-12-18 起元件就是上下接口：
 * 段引脚 a~dp 在上沿接 8 路输出，位选引脚在下沿接 P0，下沿从左到右 d4~d1 顺接 P0.0~P0.3）。
 * opts.laneX0 / laneY0 透传给 muxiP0ToBottom：例程还要从单片机右边引别的线
 * （比如 keypad 的 P2 接键盘）时把 P0 的竖道 / 横道挪开，不传 = 默认位置。
 */
export function muxiSeg4(b: CircuitBuilder, u: PartInst, opts?: { laneX0?: number; laneY0?: number }): MuxiSeg4 {
  // 用显示器件时拨码开关拨 OFF（板上的用法）：灯的回路断开，每一路的电流全给段
  const { taps, dip } = muxiLedChain(b, u, { dipOn: false });
  const ds = b.add('sevenseg4', 512, 620, undefined, 'DS1');
  muxiTapsToTop(b, taps, ds, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']);
  muxiP0ToBottom(b, u, ds, ['d4', 'd3', 'd2', 'd1'], opts);
  return { ds, taps, dip };
}

function seg4Circuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiSeg4(b, u);
  return b.doc();
}

export const SEG4_EXAMPLE: Example = {
  id: 'seg4-count',
  name: '四位数码管（动态扫描）',
  desc: '板载四位共阴数码管。段线接 P1。位 1~4 的公共端接 P0.3~P0.0，给 0 选通。位 1 在最左、位 4 在最右，下沿从左到右是 D4~D1。程序动态扫描，从 0 起每 0.4 秒加一。上真板前把 SW1 全拨 OFF。',
  boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
  project: {
    name: '四位数码管',
    clockHz: CLOCK,
    model: 'small',
    circuit: seg4Circuit(),
    source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

// 共阴段码表：段线 a b c d e f g dp 依次接 P1.0~P1.7（和 8 个灯共用同一套驱动）。
// 共阴管的公共端接位选线，段脚给 1（高电平）才亮，所以段码里哪位是 1 哪段亮
unsigned char code SEG[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66,
                              0x6D, 0x7D, 0x07, 0x7F, 0x6F};
// 位选码：位 1~4 的公共端接 P0.3~P0.0，共阴管是「给 0 选通」——
// 哪一位的公共端变成 0，哪一位才亮。所以从位 1 到位 4 依次送
// 0xF7、0xFB、0xFD、0xFE（四个数里只有对应那一位是 0）。
// 位 1 显示在最左边（元件下沿引脚从左到右是 D4~D1，位 1 的脚排在最右）。
unsigned char code WEI[4] = {0xF7, 0xFB, 0xFD, 0xFE};

unsigned int  num = 0;     // 要显示的数：0 起每 0.4 秒加一
unsigned char t = 0;       // 数扫描圈数：一圈 = 四位各亮 2ms，约 8ms

${DELAY}
void main(void)
{
    unsigned char i;         // 当前扫到第几位：0 是位 1（最左），3 是位 4（最右）
    unsigned char buf[4];    // 四位上各要显示的数字

    P1 = 0x00;               // 开机先把段全关（段和灯共用 P1 这套驱动）
    P0 = 0xFF;               // 四位都不选通
    buf[0] = 0;              // 开机先把 0000 拆好，
    buf[1] = 0;              // 免得第一圈扫到的是没赋过值的数组
    buf[2] = 0;
    buf[3] = 0;

    while (1)
    {
        // 动态扫描：四位轮流点亮，每位只亮 2ms。
        // 为什么不同时全亮？四个位共用这 8 根段线，同时点亮的话，
        // 送出去的段码只能让四位显示同一个数字；所以一位一位轮流来，
        // 轮完一圈才 8ms，比眼睛的反应快得多，看上去就像四位一直在同时亮。
        for (i = 0; i < 4; i++)
        {
            P0 = 0xFF;         // 换位前先全部熄灭：防止上一位的数字在下一位留下淡淡的影子
            P1 = SEG[buf[i]];  // 把这一位的段码送上段线（给 1 的那段亮）
            P0 = WEI[i];       // 打开这一位：P0 对应脚给 0 → 这一位的公共端接通 → 点亮
            delay_ms(2);       // 让这一位亮 2ms，再去点下一位
        }

        t++;               // 扫完一圈（约 8ms）
        if (t >= 50)       // 50 圈 ≈ 0.4 秒，数字加一
        {
            t = 0;
            num++;             // 换下一个数
            if (num > 9999)    // 数到 9999 以后
                num = 0;       // 回到 0 重新数
            // 数字变了才重新拆位。51 单片机做除法要花好几百个周期，
            // 数字没变就不用每 8ms 都算一遍
            buf[0] = num / 1000;       // 千位（显示在位 1）
            buf[1] = num / 100 % 10;   // 百位
            buf[2] = num / 10 % 10;    // 十位
            buf[3] = num % 10;         // 个位（显示在位 4）
        }
    }
}
`),
  },
};
