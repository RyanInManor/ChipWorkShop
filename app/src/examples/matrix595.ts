/**
 * 例程：8×8 点阵（两片 74HC595 级联驱动）。
 *
 * 电路（开发板常见做法；2026-12-18 点阵改上下接口后重摆成「夹心」：两片 595 也转过 90°，
 * Q 输出排成横排，正好和点阵上 / 下沿的引脚一一对齐，8+8 根全是笔直的短线，一处交叉都没有）：
 *   U1 单片机 ── P3.4 → U2.DS（串行数据）
 *              ── P3.6 → 两片 SHCP（移位时钟，并联）
 *              ── P3.5 → 两片 STCP（锁存时钟，并联）
 *   U2（上，管行，翻转 + 转 90°）：Q0~Q7 排在下沿 → 点阵上沿 r1~r8（竖线直连）；Q7S → U3.DS（级联）
 *   U3（下，管列，翻转 + 转 90°）：Q0~Q7 排在上沿 → 点阵下沿 c8~c1（反着接，让列数据 bit7 = 最左列 c1）
 *   两片 /OE 接地（输出常开）、/MR 接 VCC（不复位）。
 *
 * 位序（send_595 的 16 位 = 高 8 位是列、低 8 位是行，高位先发）：
 *   引擎里 595 每个移位上升沿做 shift=(shift<<1)|ds，第一片先把先发的位一路推到 bit7、
 *   从 Q7S 吐给第二片——所以先发的 8 位最终落在后级 U3（列），后发的 8 位留在 U2（行）；
 *   每个字节里先发的位（最高位）落在接收寄存器的 bit7。配合“Q7→列 c1、Q0→行 r1”的接法，
 *   列字节 bit7 = 最左列、行字节 bit0 = 第 1 行，和图案数组、点阵 view（bit7 = c1）正好一致。
 */
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, mcu, withDelay } from './shared';

export const MATRIX595_EXAMPLE: Example = {
  id: 'matrix595',
  name: '8×8 点阵（74HC595 驱动）',
  offboard: true,
  desc: '单片机用 3 根口线接一片 595，多出 8 个输出脚。两片级联还是这 3 根线，管得动 8×8 = 64 个点。三个图案轮流显示，每 0.5 秒换一个。74HC595 不在教学板上，烧进真板要自己外接两片。',
  project: {
    name: '点阵显示',
    clockHz: CLOCK,
    model: 'small',
    circuit: (() => {
      const b = new CircuitBuilder();
      const u = mcu(b, 300, 120); // 单片机居中偏左（P3.4=380、P3.5=400、P3.6=420，身体 310~430 × 130~510）
      // 两片 595 转成横放（flip + rot=3 后外框 100×130）：U2 的控制脚翻到上沿、Q0~Q7 排到下沿（q0 在左），
      // U3 的 Q0~Q7 排到上沿（q0 在右，正好对着 c8）、控制脚翻到下沿（ds 在最右）。
      // 和点阵之间各留 60/70px（引线太短的话，两端引脚的命中圆会吃掉太多采样点，点中率体检过不了）。
      const rowChip = b.add('hc595', 730, 130, undefined, 'U2'); // 上片管行：外框 730~830 × 130~260，Q 脚 y=260（x 740~810）
      rowChip.flip = { h: true };
      rowChip.rot = 3;
      const colChip = b.add('hc595', 720, 500, undefined, 'U3'); // 下片管列：外框 720~820 × 500~630，Q 脚 y=500（x 810~740）
      colChip.flip = { v: true };
      colChip.rot = 3;
      // 点阵正着放夹在中间：行脚 r1~r8 在上沿（740~810, 320）、列脚 c1~c8 在下沿（740~810, 430）
      const mx = b.add('matrix8x8', 730, 320, { common: 'row-anode' }, 'M1');

      // 行：U2 的 Q0~Q7 → 点阵 r1~r8。两排引脚 x 一一对齐（都是 740~810、间距 10），8 根全是竖直短线
      for (let i = 0; i < 8; i++) {
        b.wireVia(rowChip, `q${i}`, mx, `r${i + 1}`, [[740 + 10 * i, 290]]);
      }
      // 列：U3 的 Q0~Q7 → 点阵 c8~c1（q0 在右对 c8）。同样一一对齐，竖直短线直连
      for (let i = 0; i < 8; i++) {
        b.wireVia(colChip, `q${i}`, mx, `c${8 - i}`, [[810 - 10 * i, 465]]);
      }

      // 三个控制信号都在单片机左侧（P3 口）：去 U2（ds/shcp/stcp 在它的上沿，y=130）从上方绕，
      // 横线 y=48/24/36（x=294/274/262 的竖道升上去），到目标 x 再落进脚——落点越靠右的横线越低
      // （P34 的落点 740 最靠左，横线反而最高，这样谁的落线都不会穿过别人的横线）；去 U3
      // （stcp/shcp 在它的下沿，y=630）从下方绕，横线 y=738/750 再从脚的正下方升上去。
      // P3.5、P3.6 各接两片，是同一网络的两根线（同网络的共线重叠、交叉都不算冲突）。
      // 竖道挤在 x 250~294 这一小列里，每根都要穿过别的脚在 y=380/400/420 的出口横线，
      // 体检量下来有两对躲不开的交叉：P36→U2.shcp 的竖道 × P35→U3.stcp 的出口横线（y=400）、
      // P35→U3.stcp 的横线（y=738）× P36→U3.shcp 的竖道。
      b.wireVia(u, 'P34', rowChip, 'ds', [[294, 380], [294, 48], [740, 48]]);
      b.wireVia(u, 'P35', rowChip, 'stcp', [[274, 400], [274, 24], [770, 24]]);
      b.wireVia(u, 'P36', rowChip, 'shcp', [[262, 420], [262, 36], [755, 36]]);
      b.wireVia(u, 'P35', colChip, 'stcp', [[250, 400], [250, 738], [780, 738]]);
      b.wireVia(u, 'P36', colChip, 'shcp', [[286, 420], [286, 750], [795, 750]]);

      // 级联：U2 的 Q7S（上沿 815,130）从上面绕到右边 x=850 一路下去，从正下方升进 U3 的 DS（810,630）。
      // 不走两片中间是因为那里已被点阵占满；走右侧和行/列的竖线、下面的控制横线都错得开。
      b.wireVia(rowChip, 'q7s', colChip, 'ds', [[815, 120], [850, 120], [850, 656], [810, 656]]);

      // /OE 接地（低有效 = 输出常开）、/MR 接 VCC（不高电平就复位了）。
      // U2 的 oe/mr 在上沿：符号放右上角，线从脚上方绕进去；U3 的 oe/mr 在下沿：符号放左下，
      // mr 的横线（652）在 oe 的横线（664）上面，两根都是先竖着下来再往左，谁也不碰谁。
      const oeGnd1 = b.gndAt(890, 100);
      b.wireVia(rowChip, 'oe', oeGnd1, 'gnd', [[785, 50], [930, 50], [930, 100]]);
      const mrVcc1 = b.vccAt(890, 90);
      b.wireVia(rowChip, 'mr', mrVcc1, 'vcc', [[800, 96], [890, 96]]);
      const mrVcc2 = b.vccAt(600, 652);
      b.wireVia(colChip, 'mr', mrVcc2, 'vcc', [[750, 652]]);
      const oeGnd2 = b.gndAt(652, 664);
      b.wireVia(colChip, 'oe', oeGnd2, 'gnd', [[765, 664]]);
      return b.doc();
    })(),
    source: withDelay(`#include <reg52.h>      // 寄存器的名字（P3 这些）都在这里

sbit SER   = P3^4;    // 串行数据线 → 第一片 595 的 DS
sbit SRCLK = P3^6;    // 移位时钟 → 两片 595 的 SHCP，上升沿移一位
sbit STCP  = P3^5;    // 锁存时钟 → 两片 595 的 STCP，上升沿才把数据送到输出脚
                      // （课本里常叫 RCLK，但 reg52.h 里 RCLK 已经是定时器 T2 的位，这里照芯片手册叫 STCP）

// 三个图案，每个 8 行。一个字节管一行：bit7 是最左边那个点，1 = 亮
unsigned char code IMG[3][8] = {
    {0x66, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C, 0x18, 0x00},   // 爱心
    {0x3C, 0x42, 0x81, 0xA5, 0x81, 0xBD, 0x42, 0x3C},   // 笑脸
    {0x01, 0x03, 0x07, 0xFF, 0xFF, 0x07, 0x03, 0x01},   // 向右的箭头
};

${DELAY}
// 把 16 位数据送进级联的两片 595：高 8 位是列、低 8 位是行，高位先发。
// 先发的 8 位会被一路“挤”到后级那片（U3，管列），后发的留在前一片（U2，管行）
void send_595(unsigned int dat)
{
    unsigned char i;
    for (i = 0; i < 16; i++)
    {
        SER = (dat & 0x8000) ? 1 : 0;   // 取最高位放到数据线上
        SRCLK = 0;                      // 时钟先拉低
        SRCLK = 1;                      // 拉高出上升沿，两片各移进一位
        dat <<= 1;                      // 整体左移，准备发下一位
    }
    STCP = 0;                           // 锁存时钟拉低
    STCP = 1;                           // 上升沿：两片同时把移位寄存器的内容送到输出脚
}

void main(void)
{
    unsigned char p = 0;    // 当前显示第几个图案（0~2）
    unsigned char f;        // 帧计数：数够一轮就换图案
    unsigned char r;        // 行号 0~7
    unsigned char col;      // 一行的列数据
    while (1)
    {
        for (f = 0; f < 43; f++)             // 一帧约 11.7ms（发送 16 位 ≈ 0.46ms + 每行延时 1ms），扫 43 帧 ≈ 0.5 秒
        {
            for (r = 0; r < 8; r++)          // 一帧 = 从上到下把 8 行各扫一遍
            {
                col = ~IMG[p][r];            // 要亮的点列线给 0（行给 1、列给 0 才亮），取反正好
                send_595(((unsigned int)col << 8) | (1 << r));   // 行选通：bit0 是第 1 行，1<<r 选第 r+1 行
                delay_ms(1);                 // 这一行亮 1ms，再换下一行
            }
        }
        p++;                                 // 扫够 0.5 秒，换下一个图案
        if (p >= 3) p = 0;                   // 三个图案轮流来
    }
}
`),
  },
};
