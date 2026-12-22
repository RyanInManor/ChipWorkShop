/**
 * 例程：ADC0832 读电位器（1602 显示）。
 *
 * ADC0832 不在木西教学板上（标 offboard：烧进真板要自己外接）；LCD1602 用的是应用板上现成的座
 * （D0~D7=P1、RS/RW/E=P2.0~2.2，走线和 chip-pcf8591.ts / chip-ds18b20.ts 同一款），所以电路里
 * 单片机 + 1602 是应用板接法，ADC0832 和电位器是「自己外接」的部分。
 * 引脚分配：CS=P3.2、CLK=P3.3、DI=P3.4、DO=P3.5。P3.5 在基础板上还接着蜂鸣器（J2 跳线），
 * 真板做这个实验要把 J2 拔掉，不然 DO 的数据位会让蜂鸣器跟着响（写进了 boardPrep）。
 *
 * 时序照 ADC0832 手册（TI SNAS531B）：CS 拉低 → 三个 CLK 上升沿依次送 起始位 1、SGL/DIF=1
 * （单端）、ODD/SIGN=通道号 → 之后每个下降沿 DO 出一位：先一位虚位 0，再 8 位结果（高位在前）
 * → 片选拉高收尾。代码就是课本位拍写法，期望值在 work/Q/q60-adc0832/calc.py 里照手册算过。
 *
 * 摆法与走线（2026-12-21 量着摆的，别凭感觉挪）：
 *  - LCD1602 一段照抄 chip-pcf8591.ts（只把扇出拐点从 x490-12i 挪到 x470-12i，给单片机左缘
 *    让出 480~522 的竖道给 ADC 的四根控制线）。
 *  - ADC0832 在右上（900,200）；CS 从 P3.2 出来走 x480 竖道直接升到芯片左沿（横穿 P1 扇出五根
 *    横线，交叉是允许的）；CLK/DI/DO 各自的车道 498/510/522 下到底部横道（656/632/644），
 *    从右边 x1080/1040/1060 升上来进右列三个脚（三根互不交叉）。
 *  - 电位器在底部中间：a→VCC、b→GND、滑动端 w 沿 x850 竖道升进 CH0；CH1 接地（和 ADC 的
 *    GND 同一个符号）；ADC 的 VCC、GND 各自就近接符号。
 *  - 走线体检口径见 app/tests/wire-health.ts（60% 点得到、不穿非两端元件、异网不共线重叠）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, mcu, withDelay } from '../shared';

function adcPotCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 530, 140);
  // P1 在左缘 y160~300，P3 在左缘 y320~460（P3.2=(530,360) P3.3=380 P3.4=400 P3.5=420）；
  // P0 在右缘 y160~300，P2 在右缘 y320~460（P2.0=(670,320) P2.1=340 P2.2=360）

  // ── LCD1602（应用板 1602 座：D0~D7=P1、RS/RW/E=P2.0/1/2），摆法和接线照 chip-pcf8591.ts
  const lcd = b.add('lcd1602', 60, 260, undefined, 'LCD1'); // 16 个脚在底边 y=340
  for (let i = 0; i < 8; i++) {
    const turnX = 470 - 12 * i;
    const busY = 460 + 12 * i;
    b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
      [turnX, 160 + 20 * i],
      [turnX, busY],
      [142 + 12 * i, busY],
    ]);
  }
  b.wireVia(u, 'P20', lcd, 'rs', [
    [684, 320],
    [684, 570],
    [106, 570],
  ]);
  b.wireVia(u, 'P21', lcd, 'rw', [
    [698, 340],
    [698, 582],
    [118, 582],
  ]);
  b.wireVia(u, 'P22', lcd, 'e', [
    [712, 360],
    [712, 594],
    [130, 594],
  ]);
  const gLcd = b.gndAt(70, 410);
  b.wire(lcd, 'vss', gLcd, 'gnd');
  const vLcd = b.vccAt(40, 300);
  b.wireVia(lcd, 'vdd', vLcd, 'vcc', [
    [82, 356],
    [40, 356],
  ]);

  // ── ADC0832（右上）：左列 CS(900,212) CH0(900,231) CH1(900,250) GND(900,269)，
  //    右列 VCC(1000,212) CLK(1000,231) DO(1000,250) DI(1000,269)
  const ad = b.add('adc0832', 900, 200, undefined, 'AD1');

  // 四根控制线：CS 走 x480 竖道升上去（横穿 P1 扇出的五根横线，允许）；CLK/DI/DO 车道
  // 498/510/522 下到底部横道 656/632/644，再从右边 1080/1040/1060 升上来进右列三个脚
  b.wireVia(u, 'P32', ad, 'cs', [
    [480, 360],
    [480, 212],
  ]);
  b.wireVia(u, 'P33', ad, 'clk', [
    [498, 380],
    [498, 656],
    [1080, 656],
    [1080, 231],
  ]);
  b.wireVia(u, 'P34', ad, 'di', [
    [510, 400],
    [510, 632],
    [1040, 632],
    [1040, 269],
  ]);
  b.wireVia(u, 'P35', ad, 'do', [
    [522, 420],
    [522, 644],
    [1060, 644],
    [1060, 250],
  ]);

  // ADC 电源与地、CH1 接地（单端用不到 CH1，接地和真板习惯一致）
  const vAd = b.vccAt(1050, 212);
  b.wire(ad, 'vcc', vAd, 'vcc');
  const gAd = b.gndAt(872, 336);
  b.wireVia(ad, 'gnd', gAd, 'gnd', [
    [872, 269],
    [872, 336],
  ]);
  b.wireVia(ad, 'ch1', gAd, 'gnd', [
    [886, 250],
    [886, 336],
  ]);

  // ── 电位器（底部中间）：a→VCC、b→GND、滑动端 w 沿 x850 竖道升进 CH0。
  //    电源 / 地符号摆远一点（x400 / x830）：贴着电位器摆的话那根线只有几十像素，
  //    两头的元件外框一挡点中率就掉到 60% 以下（w30=58% 抓过一次）
  const pot = b.add('pot', 620, 680, { resistance: 10000 }, 'RP1'); // a(620,712) w(660,744) b(700,712)
  const vPot = b.vccAt(400, 712);
  b.wire(pot, 'a', vPot, 'vcc');
  const gPot = b.gndAt(830, 712);
  b.wire(pot, 'b', gPot, 'gnd');
  b.wireVia(pot, 'w', ad, 'ch0', [
    [660, 768],
    [850, 768],
    [850, 231],
  ]);

  return b.doc();
}

const ADC_DRIVER = `#include <reg52.h>

sbit ADC_CS  = P3^2;   /* 片选：拉低开始转换，拉高结束 */
sbit ADC_CLK = P3^3;   /* 时钟：上升沿进通道字，下降沿出结果 */
sbit ADC_DI  = P3^4;   /* 控制字：起始位 + SGL/DIF + ODD/SIGN */
sbit ADC_DO  = P3^5;   /* 结果输出（接单片机读） */

/* 读一路 AD（单端）。ch=0 读 CH0，ch=1 读 CH1。
   时序照手册：片选拉低，CLK 上升沿依次送 起始位 1、SGL/DIF=1、ODD/SIGN=ch；
   之后每个下降沿 DO 上出一位：先一位 0（虚位），再 8 位结果，高位在前；
   读完片选拉高，芯片内部清零，等下一次 */
unsigned char Adc0832Read(bit ch)
{
    unsigned char i, dat;

    ADC_DO = 1;                  /* 准双向口要先写 1 才读得到引脚上的电平 */
    ADC_CLK = 0;
    ADC_DI = 1;                  /* 起始位固定是 1 */
    ADC_CS = 0;                  /* 片选拉低：转换开始 */

    ADC_CLK = 1; ADC_CLK = 0;    /* 第 1 个上升沿：起始位进 */
    ADC_CLK = 1; ADC_CLK = 0;    /* 第 2 个上升沿：SGL/DIF = 1（单端），DI 还是 1 */
    if (ch) ADC_DI = 1;
    else    ADC_DI = 0;
    ADC_CLK = 1; ADC_CLK = 0;    /* 第 3 个上升沿：ODD/SIGN，通道选好 */
    ADC_DI = 1;                  /* 控制字送完，DI 放开（芯片不再理它） */

    dat = 0;
    for (i = 0; i < 8; i++)
    {
        ADC_CLK = 1;
        ADC_CLK = 0;             /* 下降沿之后 DO 上是新的一位 */
        dat <<= 1;
        if (ADC_DO) dat |= 0x01;
    }
    ADC_CS = 1;                  /* 片选拉高：本次结束 */
    return dat;
}

/* ── LCD1602（应用板 1602 座：D0~D7=P1、RS=P2.0、RW=P2.1、E=P2.2）──────────*/

sbit LCD_RS = P2^0;
sbit LCD_RW = P2^1;
sbit LCD_E  = P2^2;
#define LCD_DATA P1

void LcdCmd(unsigned char cmd)
{
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_DATA = cmd;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
    delay_ms(2);
}

void LcdDat(unsigned char dat)
{
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_DATA = dat;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
    delay_ms(2);
}

void LcdInit(void)
{
    delay_ms(20);
    LcdCmd(0x38);
    LcdCmd(0x0C);
    LcdCmd(0x06);
    LcdCmd(0x01);
    delay_ms(2);
}

void LcdNum3(unsigned char n)     /* 三位数一位一位显示（补零） */
{
    LcdDat('0' + n / 100);
    LcdDat('0' + n / 10 % 10);
    LcdDat('0' + n % 10);
}
`;

const MAIN = `
void main(void)
{
    unsigned char v;
    unsigned int u;              /* 电压，0.01V 为单位：u = 码 × 5V ÷ 256 × 100，最大 498 */

    LcdInit();
    while (1)
    {
        v = Adc0832Read(0);              /* 读 CH0（电位器滑动端） */
        u = (unsigned int)v * 125 / 64;  /* × 500 / 256 约分后 = × 125 / 64，仿真里拖 RP1 看它变 */
        LcdCmd(0x80);                    /* 第一行行首 */
        LcdDat('C'); LcdDat('H'); LcdDat('0'); LcdDat(':');
        LcdNum3(v);
        LcdCmd(0xC0);                    /* 第二行行首 */
        LcdDat('U'); LcdDat('=');
        LcdDat('0' + u / 100);           /* 个位：0~4 */
        LcdDat('.');
        LcdDat('0' + u / 10 % 10);
        LcdDat('0' + u % 10);
        LcdDat('V');
        delay_ms(500);
    }
}
`;

export const ADC0832_EXAMPLES: Example[] = [
  {
    id: 'adc0832-pot',
    name: 'ADC0832 读电位器（1602 显示）',
    offboard: true,
    boardPrep: '真板上 ADC0832 和电位器要自己外接（CS/CLK/DI/DO 接 P3.2~P3.5）。基础板的蜂鸣器跳线 J2 也接在 P3.5 上，做这个实验先把 J2 拔掉，不然读数时蜂鸣器会跟着响',
    desc: '电位器滑动端接 ADC0832 的 CH0，单片机用 P3.2~P3.5 四根线读它，1602 第一行显示 0~255 的转换值，第二行显示换算好的电压。拖电位器滑块，两行读数都跟着变。这是串行 AD 转换的例子',
    project: {
      name: 'ADC0832 读电位器',
      clockHz: CLOCK,
      model: 'small',
      circuit: adcPotCircuit(),
      source: withDelay(`// ADC0832 串行 AD：三根控制线加一根数据线，读电位器的电压
${DELAY}
${ADC_DRIVER}
${MAIN}
`),
    },
  },
];
