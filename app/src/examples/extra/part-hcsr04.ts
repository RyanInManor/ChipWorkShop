/**
 * 例程：超声波测距（1602 显示距离）。HC-SR04 本身不在木西板上，要自己外接：
 * Trig=P2.6、Echo=P2.7（板上这两根是矩阵键盘的行线 R3/R4，测距时别按键盘）、VCC 接 5V、GND 接地。
 * LCD1602 是应用板上现成的（U801）：D0~D7=P1、RS=P2.0、RW=P2.1、E=P2.2——接线照 chip-ds18b20.ts
 * 的同一条应用板规格（work/BOARD/B2/muxi-app-spec.md 第一节，主会话已对课件电路图核对）。
 *
 * 代码是课本 / 常见教程的写法：Trig 给 20µs 左右高脉冲 → 等 Echo 升高 → 定时器 T0（方式 1）开表 →
 * Echo 落下停表 → 数出的机器周期换算成距离。换算系数按 11.0592MHz 精确推出（一个机器周期
 * = 12/11059200 秒 ≈ 1.085µs；每 0.01 厘米 = 0.5345 个机器周期 → 周期数 × 15625 ÷ 8352），
 * 不照抄 12MHz 教程里的 ÷58（那是 1 周期 = 1µs 的口径）。
 *
 * 布线照 chip-ds18b20.ts 的成熟模式：单片机 (700,120)，LCD1602 在左下（脚在底边），
 * 数据线贴着单片机左缘排车道下去（外套着内，车道之间有交叉，是数据束的固定代价），
 * 控制线从右侧远处下去、底下横穿回来进脚；HC-SR04 在右下，Trig/Echo 走右侧 x=1100/1120
 * 两条竖道下去（和 LCD 控制线的 1060/1072/1084 三条车道至少隔 16px，走线体检过）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, mcu } from '../shared';

function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 700, 120); // P1/P3 在左缘，P0/P2 在右缘（y 140~300 / 300~460）
  const lcd = b.add('lcd1602', 240, 240, undefined, 'LCD1'); // 16 个脚在底边 y=320

  // 数据线 D0~D7 = P1.0~P1.7：先横出、贴着单片机左边排车道下去（外套着内）、底下往左回、从脚底下进脚。
  // 车道之间有交叉（数据束的固定代价，交叉不相连），与 chip-ds18b20.ts 同款。
  for (let i = 0; i < 8; i++) {
    b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
      [676 - 12 * i, 140 + 20 * i],
      [676 - 12 * i, 484 - 12 * i],
      [322 + 12 * i, 484 - 12 * i],
    ]);
  }

  // 控制线 RS/RW/E = P2.0/P2.1/P2.2：从右侧竖道下去，底下 y 500/512/524 三条横道往左横穿，从脚底下升进脚
  b.wireVia(u, 'P20', lcd, 'rs', [
    [1060, 300],
    [1060, 500],
    [286, 500],
  ]);
  b.wireVia(u, 'P21', lcd, 'rw', [
    [1072, 320],
    [1072, 512],
    [298, 512],
  ]);
  b.wireVia(u, 'P22', lcd, 'e', [
    [1084, 340],
    [1084, 524],
    [310, 524],
  ]);

  // LCD 电源：VSS 接地、VDD 接 5V；V0（对比度）悬空即可。竖线走在数据车道左边（x<322）不相交
  const g1 = b.gndAt(180, 440);
  b.wireVia(lcd, 'vss', g1, 'gnd', [
    [250, 326],
    [180, 326],
    [180, 440],
  ]);
  const v1 = b.vccAt(230, 364);
  b.wireVia(lcd, 'vdd', v1, 'vcc', [
    [262, 364],
    [230, 364],
  ]);

  // 背光：A 经 100Ω 限流电阻接 5V、K 接地（照 chip-ds18b20.ts 的摆法）
  const bl = b.place('resistor', 'a', 470, 348, { resistance: 100 });
  b.wireVia(lcd, 'a', bl, 'a', [
    [418, 348],
    [470, 348],
  ]);
  const v2 = b.vccAt(560, 290);
  b.wireVia(bl, 'b', v2, 'vcc', [[560, 348]]);
  const g2 = b.gndAt(455, 560);
  b.wireVia(lcd, 'k', g2, 'gnd', [
    [430, 560],
    [455, 560],
  ]);

  // HC-SR04（SR1）：在右下，脚在底边 y=672：vcc(1160) trig(1180) echo(1200) gnd(1220)。
  // Trig=P2.6：从 (840,420) 横出到 x=1100 竖道下去（和 E 的 1084 车道隔 16px）、底下 y=700 横到
  // trig 脚底下升进去；Echo=P2.7：从 echo 脚下来到 y=712、左拐走 x=1120 竖道上去、y=440 横回 P2.7。
  const sr = b.add('hcsr04', 1130, 560, { distance: 10 }, 'SR1');
  b.wireVia(u, 'P26', sr, 'trig', [
    [1100, 420],
    [1100, 700],
    [1180, 700],
  ]);
  b.wireVia(sr, 'echo', u, 'P27', [
    [1200, 712],
    [1120, 712],
    [1120, 440],
  ]);
  // 供电：VCC 从脚下来到 y=684 横到右边的 5V 符号；GND 从脚下来直接接地符号
  const v3 = b.vccAt(1270, 730);
  b.wireVia(sr, 'vcc', v3, 'vcc', [
    [1160, 684],
    [1270, 684],
  ]);
  const g3 = b.gndAt(1220, 748);
  b.wire(sr, 'gnd', g3, 'gnd');

  return b.doc();
}

/** 例程源码。LCD1602 一段照应用板课程库的写法（和 chip-ds18b20.ts 同款）；测距一段是课本 / 常见教程的写法 */
const SOURCE = `#include <reg52.h>

/* ── 超声波测距是怎么“量”出来的？────────────────────
   Trig 给一个 10µs 以上的高电平，模块发一串超声波再等回波；
   Echo 脚跟着输出一段高电平，宽度 = 声波往返的时间。
   声速约 344 米/秒，往返 1 厘米约 58µs，所以
     距离(厘米) = Echo 高电平宽度(µs) ÷ 58
   量宽度的办法：Echo 升高时打开定时器 T0，落下时停表。
   T0 方式 1 数的是机器周期。11.0592MHz 一个机器周期
   = 12/11059200 秒 ≈ 1.085µs，不能照抄 12MHz 教程里的 ÷58
   （那是 1 周期 = 1µs 的口径）。每 0.01 厘米对应 0.5345 个
   机器周期，所以 0.01 厘米数 = 周期数 × 15625 ÷ 8352，
   整数算，不用浮点。 ──*/

sbit TRIG = P2^6;      /* HC-SR04 的 Trig（触发）：10µs 以上高电平开始测距 */
sbit ECHO = P2^7;      /* HC-SR04 的 Echo（回波）：高电平宽度 = 距离 × 58µs */

sbit LCD_RS = P2^0;    /* LCD1602（应用板）：0=命令 1=数据 */
sbit LCD_RW = P2^1;    /* 0=写 1=读 */
sbit LCD_EN = P2^2;    /* 使能，下降沿锁存 */
#define LCD_BUS P1     /* 数据口 D0~D7 */

/* 空循环延时：实测一圈 2 个机器周期、进出函数约 9 个
   （dly(5)≈19 个机器周期 ≈ 20.6µs；dly(250)≈509 个 ≈ 552µs） */
void dly(unsigned char n)
{
    do { ; } while (--n != 0);
}

/* 延时 t 毫秒（内圈圈数按仿真器实测校准，照课本 delay 写法） */
void delay_ms(unsigned int t)
{
    unsigned int i, j;
    for (i = 0; i < t; i++)
        for (j = 0; j < 130; j++);
}

/* ── LCD1602（应用板课程库的接法）── */
void lcd_cmd(unsigned char c)
{
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_BUS = c;
    LCD_EN = 1;
    delay_ms(1);
    LCD_EN = 0;             /* 下降沿，LCD 收走这条命令 */
    delay_ms(1);
}

void lcd_dat(unsigned char d)
{
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_BUS = d;
    LCD_EN = 1;
    delay_ms(1);
    LCD_EN = 0;
    delay_ms(1);
}

void lcd_init(void)
{
    delay_ms(40);           /* 上电先等它自己复位（HD44780 手册要 >40ms） */
    lcd_cmd(0x38);          /* 8 位两行：按手册连发三条，第一条最容易被吞 */
    delay_ms(5);            /* 手册：第二条 0x38 前等 >4.1ms */
    lcd_cmd(0x38);
    lcd_cmd(0x38);
    lcd_cmd(0x0C);          /* 开显示 */
    lcd_cmd(0x06);          /* 写一个字符地址自动 +1 */
    lcd_cmd(0x01);          /* 清屏 */
    delay_ms(2);
}

/* 写一串字（ASCII）。要盖掉整行时，字面量末尾补空格凑满 16 个 */
void lcd_str(char *s)
{
    while (*s != 0) lcd_dat(*s++);
}

/* ── 超声波测距：返回距离的 0.01 厘米数 ──
   触发 → 等 Echo 升高开表 → 落下停表 → 周期数换算成 0.01 厘米。
   没接好模块时程序会停在“等回波”那一步，液晶不再刷新——先查接线。 ──*/
unsigned long sr04_distance(void)
{
    unsigned long t;
    TRIG = 1;
    dly(5);                 /* 高电平约 20µs（手册要 10µs 以上） */
    TRIG = 0;               /* 下降沿：模块开始一次测距 */
    TH0 = 0;
    TL0 = 0;
    while (!ECHO) ;         /* 等回波升高（触发后约 0.7ms） */
    TR0 = 1;                /* Echo 高了开表 */
    while (ECHO) ;          /* 等回波落下 */
    TR0 = 0;                /* 停表 */
    t = ((unsigned long)TH0 << 8) | TL0;    /* 数到的机器周期数 */
    /* 0.01 厘米数 = 周期数 × 15625 ÷ 8352（11.0592MHz 的精确换算，见文件头） */
    return t * 15625UL / 8352UL;
}

/* 第二行显示 D = xxx.x cm（固定 16 格，盖掉上一回的数字） */
void show_distance(unsigned long d10)
{
    unsigned long r = d10 + 5;              /* 四舍五入到 0.1 厘米 */
    unsigned long ip = r / 100;             /* 整数厘米 */
    unsigned char dec = (unsigned char)((r / 10) % 10);
    lcd_cmd(0xC0);          /* 第二行行首 */
    lcd_dat('D');
    lcd_dat(' ');
    lcd_dat('=');
    lcd_dat(' ');
    if (ip >= 100) lcd_dat('0' + (unsigned char)(ip / 100)); else lcd_dat(' ');
    if (ip >= 10) lcd_dat('0' + (unsigned char)(ip / 10 % 10)); else lcd_dat(' ');
    lcd_dat('0' + (unsigned char)(ip % 10));
    lcd_dat('.');
    lcd_dat('0' + dec);
    lcd_dat(' ');
    lcd_dat('c');
    lcd_dat('m');
    lcd_dat(' ');
    lcd_dat(' ');
}

void main(void)
{
    unsigned long d10;
    TRIG = 0;               /* 触发脚先压到低：上电口线是高的，直接给脉冲没有上升沿 */
    TMOD = 0x01;            /* 定时器 T0 方式 1（16 位）：数 Echo 高电平期间的机器周期 */
    lcd_init();
    lcd_cmd(0x80);
    lcd_str("HC-SR04 Ranging ");
    while (1)
    {
        d10 = sr04_distance();
        show_distance(d10);
        delay_ms(200);      /* 手册建议两次测量隔 60ms 以上，一圈循环远超 */
    }
}
`;

export const HCSR04_LCD_EXAMPLE: Example = {
  id: 'hcsr04-lcd',
  name: '超声波测距（1602 显示距离）',
  appBoard: true,
  desc: 'Trig 给一个高脉冲，Echo 就输出宽度等于“声波往返时间”的高电平，定时器 T0 数出宽度、换算成厘米显示在 LCD1602 上。改元件的距离参数（2~450 厘米），读数跟着变。',
  boardPrep:
    '要用应用板，叠在基础板上。LCD1602 是板上现成的。HC-SR04 要自己外接：Trig 接 P2.6、Echo 接 P2.7、VCC 接 5V、GND 接地。P2.6/P2.7 和矩阵键盘的行线共用，测距时别按键盘。',
  project: {
    name: '超声波测距（1602 显示距离）',
    clockHz: CLOCK,
    model: 'small',
    circuit: buildCircuit(),
    source: SOURCE,
  },
};

export const HCSR04_EXAMPLES: Example[] = [HCSR04_LCD_EXAMPLE];
