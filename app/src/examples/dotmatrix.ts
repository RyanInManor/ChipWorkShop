/**
 * 例程：8×8 点阵（板载直驱）。
 *
 * 电路照木西 MX-MCS51-JCB V1.0 教材板（接线见 work\BOARD\muxi-spec.md 第一节）：
 *   - 点阵是板载的。行 R1~R8 的正极接 8 路驱动的输出节点（P1.0 = R1 … P1.7 = R8，
 *     和板上的灯、四位数码管的段共用同一套驱动：P1.x → 跟随器 → 10kΩ → 节点 Dx）。
 *   - 列 C1~C8 的负极直接接 P0.0~P0.7。
 *   - 行给 1、列给 0 的那个点点亮。
 *   - 每一路串着 10kΩ，只能给出约 0.2mA；一列里的 8 个点各用各的那一路，电流不摊手，
 *     所以按列扫描（一次只放开一列）。用数码管 / 点阵时，板上管灯的拨码开关 SW1 要拨 OFF，
 *     不然电流被灯分走，两边都变暗——电路里 SW1 上电就是断开的（dipOn: false）。
 *
 * 画面方向（2026-12-18 起）：点阵元件正着放（行脚 R1~R8 在上沿、列脚 C1~C8 在下沿），
 * 程序的 IMG 表和画面行列一致：IMG[p][c] 管画面上第 c+1 列，bit r = 那一列里第 r+1 行那个点
 * （bit0 是画面最上行）。表里的字节是照这个映射算的（work\AUDIT-display\img_transpose.py），
 * 画面上的爱心 / 笑脸和改版前一模一样。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, withDelay } from './shared';
import { muxiLedChain, muxiMcu, muxiP0ToBottom, muxiTapsToTop } from './muxi';

function dotmatrixCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  // 用显示器件时拨码开关拨 OFF（板上的用法）：灯的回路断开，每一路的电流全给行线
  const { taps } = muxiLedChain(b, u, { dipOn: false });
  // 点阵正着放：行脚在上沿接 8 路输出，列脚在下沿接 P0
  const m = b.add('matrix8x8', 512, 640, undefined, 'LED1');
  // 行接 8 路驱动的输出（r1~r8 = P1.0~P1.7），列直连 P0.0~P0.7
  muxiTapsToTop(b, taps, m, ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']);
  muxiP0ToBottom(b, u, m, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  return b.doc();
}

export const DOTMATRIX_EXAMPLE: Example = {
  id: 'dotmatrix',
  name: '8×8 点阵（板载直驱）',
  desc: '板上的 8×8 点阵，行线接 P1，列线接 P0。行给 1、列给 0，那个点点亮。每路驱动只有约 0.2mA，按列扫描。一次亮一列，每列 1 毫秒，一圈 8 毫秒。爱心和笑脸每半秒换着显示。上真板前把管灯的拨码开关全拨 OFF。不然电流被灯分走，点阵和灯都变暗。',
  boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和点阵分电流，两边都变暗。',
  project: {
    name: '板载点阵显示',
    clockHz: CLOCK,
    model: 'small',
    circuit: dotmatrixCircuit(),
    source: withDelay(`#include <reg52.h>      // 寄存器的名字（P0、P1 这些）都在这里

// 两个图案，各 8 个字节。IMG[p][c] 管画面上第 c 列：程序放开第 c 列时，
// 把这个字节送到 P1——哪一位是 1，那一列里对应的行就亮（bit0 是画面最上行 … bit7 是最下行）。
// 点阵在画面上正着放，表的一列就是画面的一列；点阵表和画面逐位一致。
unsigned char code IMG[2][8] = {
    {0x0E, 0x1F, 0x3F, 0x7E, 0x7E, 0x3F, 0x1F, 0x0E},   // 爱心
    {0x3C, 0x42, 0xA9, 0xA1, 0xA1, 0xA9, 0x42, 0x3C},   // 笑脸
};
// 列选码：P0 的 8 根列线，给 0 的那根导通（列是点阵的负极，给 0 才亮）。
// WEI[0] = 0xFE 只放开第 1 列 …… WEI[7] = 0x7F 只放开第 8 列
unsigned char code WEI[8] = {0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F};

${DELAY}
void main(void)
{
    unsigned char p = 0;    // 当前显示第几个图案（0 = 爱心，1 = 笑脸）
    unsigned char f;        // 帧计数：数够一轮就换图案
    unsigned char c;        // 列号 0~7

    P1 = 0x00;              // 开机先把行全给 0：一个点都不亮
    P0 = 0xFF;              // 列全给 1：8 列都关着

    while (1)
    {
        // 按列扫描：一次只放开一列，每列亮 1ms。
        // 为什么不整屏一起亮？每一路驱动串着 10kΩ，只能给出约 0.2mA，
        // 一整行的 8 个点共用同一路驱动，电流一分摊每个点就暗得看不清了；
        // 按列扫描时每个点独占一路，轮完一圈才 8ms，比眼睛的反应快得多，
        // 看上去就像整幅图案一直亮着。
        for (f = 0; f < 60; f++)            // 一圈 = 8 列各亮约 1ms ≈ 8ms，扫 60 圈 ≈ 0.5 秒
        {
            for (c = 0; c < 8; c++)
            {
                P1 = 0x00;          // 换列前先把行全关掉：防止上一列的点在下一列留下淡淡的影子
                P0 = WEI[c];        // 只放开第 c 列（这一根给 0，其余 7 根给 1）
                P1 = IMG[p][c];     // 这一列里要亮的行给 1
                delay_ms(1);        // 这一列亮 1ms，再去点下一列
            }
        }
        p = 1 - p;                  // 扫够约 0.5 秒，爱心和笑脸换着来
    }
}
`),
  },
};
