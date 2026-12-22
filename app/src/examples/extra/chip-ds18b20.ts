/**
 * 例程：DS18B20 温度传感器（课程 47 章：温度采集 / 声光报警）。
 * 接线照木西应用板规格（work/BOARD/B2/muxi-app-spec.md 第一节，主会话已对课件电路图核对）：
 *  - DS18B20（U201）：GND=VSS、DQ=P0.1、VDD=VCC；R201 10kΩ 上拉 VCC↔DQ（P0 是开漏口，写 1 = 松手靠上拉）。
 *  - LCD1602（U801）：D0~D7 = P1.0~P1.7、RS=P2.0、RW=P2.1、E=P2.2（应用板课程里显示全走 LCD1602）。
 *  - 声光报警那一路：LED D101 在 P0.0（低电平亮，阳极经 R101 3.9k 接 VCC）；蜂鸣器在基础板 P3.5
 *    （J2 跳线帽 + R401 1k + PNP Q401，要方波才响，照 muxi-io.ts 的接法）。
 * 叠板共线（spec 第二节）：P0.0/P0.1 与基础板数码管位选 DIG.4/DIG.3 共线。spec 原话：互不干扰的
 * 前提是不同时用——本组例程显示走 LCD1602、不用数码管，所以不冲突；蜂鸣器要 J2 插上才有声（boardPrep 里写了）。
 *
 * 布线照 chip-ds1302.ts 的成熟模式：单片机 (700,120)，LCD1602 在左下（脚在底边），
 * 数据线贴着单片机左缘排车道下去（「外套着内」，车道之间有交叉，是数据束的固定代价，交叉不相连），
 * 控制线从右侧远处下去、底下横穿回来进脚；DS18B20 和上拉在右上（DQ 从右边一条竖道下去）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, mcu } from '../shared';

/** 基础电路：单片机 + LCD1602（课程接法）+ DS18B20（P0.1 + 10kΩ 上拉）。报警例程在这上面加 LED 和蜂鸣器 */
function buildCircuit(withAlarm: boolean): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 700, 120); // P1/P3 在左缘（y 140~300 / 300~460），P0/P2 在右缘（y 140~300 / 300~460）
  const lcd = b.add('lcd1602', 240, 240, undefined, 'LCD1'); // 16 个脚在底边 y=320：vss(250) vdd(262) v0(274) rs(286) rw(298) e(310) d0~d7(322~406) a(418) k(430)

  // 数据线 D0~D7 = P1.0~P1.7：先横出、贴着单片机左边排车道下去（外套着内）、底下往左回、从脚底下进脚。
  // 车道之间有交叉（数据束的固定代价，交叉不相连），与 chip-ds1302.ts 同款。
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

  // 背光：A 经 100Ω 限流电阻接 5V、K 接地。K 的地符号摆在走廊下方（数据总线 y 420~504、
  // 控制线 y 500~524 的横道都从它上面过，交叉不相连），k 竖线最后连。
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

  // DS18B20（U201）：DQ=P0.1 + 10kΩ 上拉（R201），VDD 接 5V、GND 接地。
  // 摆在右上（避开 P2 控制线从右侧下去的走廊）。DQ 从 P0.1 横着出去到 x=1180 竖道升上去，
  // 经过接线点（上拉也挂在这）进 DQ；上拉、VDD、GND 都从各自引脚先横出一段再竖走（不贴元件外框的边）。
  const ds = b.add('ds18b20', 1140, 20, { temp: 25 }, 'IC1'); // 脚在底边 y=84：gnd(1160) dq(1180) vdd(1200)
  const j1 = b.junction(1180, 130); // DQ 节点：P0.1、上拉电阻、DS18B20 三方在这里碰头
  b.wireVia(u, 'P01', j1, 'pin', [
    [1180, 160],
    [1180, 130],
  ]);
  b.wire(j1, 'pin', ds, 'dq');
  const r201 = b.add('resistor', 1250, 100, { resistance: 10000 }, 'R201'); // a(1250,120) b(1330,120)
  const v3 = b.vccAt(1240, 80);
  b.wireVia(r201, 'a', v3, 'vcc', [
    [1240, 120],
    [1240, 80],
  ]);
  b.wireVia(r201, 'b', j1, 'pin', [
    [1350, 120],
    [1350, 155],
    [1195, 155],
    [1195, 130],
  ]);
  const v4 = b.vccAt(1260, 210);
  b.wireVia(ds, 'vdd', v4, 'vcc', [
    [1200, 220],
    [1260, 220],
  ]);
  const g3 = b.gndAt(1120, 170);
  b.wireVia(ds, 'gnd', g3, 'gnd', [
    [1160, 180],
    [1120, 180],
  ]);

  if (withAlarm) {
    // 应用板 LED D101：P0.0 → LED 阴极，阳极 → R101 3.9k → VCC（低电平亮，照应用板规格）
    const led = b.add('led', 860, 80, { color: 'red' }, 'D101');
    led.rot = 1; // 横放：负极 (860,100)、正极 (924,100)
    b.wireVia(u, 'P00', led, 'k', [
      [852, 140],
      [852, 100],
      [860, 100],
    ]);
    const r101 = b.add('resistor', 984, 80, { resistance: 3900 }, 'R101'); // a(984,100) b(1064,100)
    b.wire(led, 'a', r101, 'a');
    const v5 = b.vccAt(1064, 50);
    b.wireVia(r101, 'b', v5, 'vcc', [[1064, 100]]);

    // 蜂鸣器链（基础板）：P3.5 →（J2 跳线帽，画成导线）→ R401 1kΩ → Q401 PNP → BZ401 → GND，照 muxi-io.ts。
    // 摆在数据车道左下方（x≤560，车道在 592~676），J2 那根线从 P3.5 先横出去再沿 x=688 的空档下去。
    const r401 = b.add('resistor', 480, 600, { resistance: 1000 }, 'R401'); // a(480,620) b(560,620)
    b.wireVia(u, 'P35', r401, 'b', [
      [688, 400],
      [688, 620],
      [560, 620],
    ]);
    const q401 = b.add('pnp', 360, 588, undefined, 'Q401');
    q401.flip = { h: true, v: true }; // b(420,620) c(370,642) e(370,598)
    b.wire(r401, 'a', q401, 'b');
    const v6 = b.vccAt(330, 572);
    b.wireVia(q401, 'e', v6, 'vcc', [
      [370, 584],
      [330, 584],
    ]);
    const bz401 = b.add('buzzer_passive', 290, 648, undefined, 'BZ401');
    bz401.flip = { h: true }; // +(335,712) -(305,712)
    b.wireVia(q401, 'c', bz401, '+', [
      [370, 732],
      [335, 732],
    ]);
    const g4 = b.gndAt(305, 766);
    b.wireVia(bz401, '-', g4, 'gnd', [[305, 712]]);
  }

  return b.doc();
}

/** 课程 47 章风格的 DS18B20 驱动（温度采集部分，两个例程共用）：
 *  时序数都是 SDCC 在本仿真器里逐周期实测的（11.0592MHz，一个机器周期 1.085µs）；
 *  读时隙的采样等待用 _nop_()（intrins.h 里就有，Keil / SDCC 都认，拷进真 Keil 也编得过）——原因见 rd_bit。 */
const DRIVER = `#include <reg52.h>
#include <intrins.h>        /* _nop_() 在这里（Keil / SDCC 都认） */

/* ── DS18B20 单总线（47 章）：一根 DQ 线上“说好了时间”就算数据 ──
   DQ 接 P0.1（P0 是开漏口：写 0 = 自己拉低，写 1 = 松手靠 10kΩ 上拉变高）。
   时间都用空循环耗出来，晶振 11.0592MHz；只有读时隙的采样等待用 NOP（原因见 rd_bit）。 ──*/

sbit DS18B20DQ = P0^1;      // DQ 数据线

sbit LCD_RS = P2^0;         // LCD1602：0=命令 1=数据
sbit LCD_RW = P2^1;         // 0=写 1=读
sbit LCD_EN = P2^2;         // 使能，下降沿锁存
#define LCD_BUS P1          // 数据口 D0~D7

/* 空循环延时：实测一圈 2 个机器周期、进出函数约 9 个
   （dly(250)=509 周期≈552µs，dly(30)=71 周期≈77µs；一圈 = 宽度减去进出，单位是机器周期不是圈） */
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

/* 复位 + 存在检测：拉低 480µs 以上再放开，等够 60µs 再采样。返回 1 = 有器件应答 */
bit ds_reset(void)
{
    bit ack;
    DS18B20DQ = 0;
    dly(250);               /* 实测 509 机器周期 ≈552µs（手册要 480µs 以上） */
    DS18B20DQ = 1;          /* 放开总线 */
    dly(26);                /* 手册：存在脉冲在放开后 15~60µs 才来、至少停 60µs，
                               60~75µs 这一段采样才保证读得到。实测采样落在放开后 ≈66µs */
    ack = (DS18B20DQ == 0) ? 1 : 0;
    dly(120);               /* 等存在脉冲走完（最迟 60µs 来 + 240µs = 放开后 300µs） */
    return ack;
}

/* 写一位：拉低发起；写 1 马上松手（手册 tLOW1：15µs 内），写 0 拉住 60µs 以上（tLOW0） */
void wr_bit(bit b)
{
    DS18B20DQ = 0;
    if (b) DS18B20DQ = 1;
    dly(30);                /* 槽长实测 71 周期 ≈77µs（手册 tSLOT：60µs 以上） */
    DS18B20DQ = 1;
    dly(2);
}

void wr_byte(unsigned char b)
{
    unsigned char k;
    for (k = 0; k < 8; k++)
    {
        wr_bit(b & 1);      /* 低位先发 */
        b >>= 1;
    }
}

/* 读一位：拉低 1µs 以上就松手，然后在 15µs 内采样（手册 tRDV=15µs：超窗读 0 会变 1）。
   采样前的等待用 4 个 _nop_()（intrins.h，Keil / SDCC 都认）。空循环最快一圈也要
   11 个机器周期 ≈12µs，贴着窗边，换个编译器就出窗；4 个 NOP 实测落在下降沿后 6.5µs，
   在窗中间，稳。 */
bit rd_bit(void)
{
    bit b;
    DS18B20DQ = 0;          /* 写口本身就要 2~4 个机器周期 ≈ 2~4µs，够 ≥1µs 的拉低 */
    DS18B20DQ = 1;          /* 放开总线 */
    _nop_(); _nop_(); _nop_(); _nop_();     /* 等 4 个机器周期 ≈4.3µs */
    b = (DS18B20DQ == 1) ? 1 : 0;   /* 实测 6.5µs 采样（手册 tRDV=15µs 内） */
    dly(30);                /* 把时隙凑够 60µs（实测 ≈77µs） */
    return b;
}

unsigned char rd_byte(void)
{
    unsigned char k, v = 0;
    for (k = 0; k < 8; k++)
    {
        if (rd_bit()) v |= (1 << k);
    }
    return v;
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
    lcd_cmd(0x38);          /* 第三条前等 >100µs（lcd_cmd 里已有 2ms，够） */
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

/* 读温度：启动转换 → 等 750ms → 读暂存器前两字节，返回 16 位补码的温度码（LSB=0.0625°C）。
   返回 0xFFFF = 总线上没有 DS18B20 应答（没器件时读回来全是 1，正好是这个数），主程序照实说 */
unsigned int ds_read_temp(void)
{
    unsigned char lsb, msb;
    if (ds_reset() == 0) return 0xFFFF;     /* 没有应答：不发命令，直接把实话报回去 */
    wr_byte(0xCC);          /* 跳过 ROM：总线上就它一个 */
    wr_byte(0x44);          /* 启动温度转换 */
    delay_ms(760);          /* 12 位最长 750ms，多等一点 */
    if (ds_reset() == 0) return 0xFFFF;     /* 读之前再确认一次，中途掉了也说实话 */
    wr_byte(0xCC);
    wr_byte(0xBE);          /* 读暂存器 */
    lsb = rd_byte();        /* 温度低 8 位 */
    msb = rd_byte();        /* 温度高 8 位 */
    return ((unsigned int)msb << 8) | lsb;
}

/* 没器件时液晶说这两句（整行 16 个字符，把上一回的字盖掉） */
void show_no_sensor(void)
{
    lcd_cmd(0x80);          /* 第一行行首 */
    lcd_str("No DS18B20      ");
    lcd_cmd(0xC0);          /* 第二行行首 */
    lcd_str("Check P0.1 +5V  ");
}

/* 温度码显示成 T= ±xx.xxxx C（负温先取补码变正数再拆位） */
void show_temp(unsigned int raw)
{
    bit neg;
    unsigned int ip, frac;
    neg = (raw & 0x8000) ? 1 : 0;
    if (neg) raw = (unsigned int)(~raw + 1);
    ip = raw >> 4;                          /* 整数部分 */
    frac = (raw & 0x0F) * 625;              /* 小数部分 ×10000（0.0625 步进） */
    lcd_cmd(0x80);          /* 回第一行行首 */
    lcd_dat('T');
    lcd_dat('=');
    if (neg) lcd_dat('-'); else lcd_dat(' ');
    if (ip >= 100) lcd_dat('0' + ip / 100);
    if (ip >= 10) lcd_dat('0' + ip / 10 % 10);
    lcd_dat('0' + ip % 10);
    lcd_dat('.');
    lcd_dat('0' + frac / 1000);
    lcd_dat('0' + frac / 100 % 10);
    lcd_dat('0' + frac / 10 % 10);
    lcd_dat('0' + frac % 10);
    lcd_dat('C');
}
`;

/** 例程 1：温度采集（47.02）——读温度显示在 LCD1602 上；没接传感器就在液晶上说实话 */
const SOURCE_TEMP = `${DRIVER}
void main(void)
{
    unsigned int raw;
    lcd_init();
    while (1)
    {
        raw = ds_read_temp();
        if (raw == 0xFFFF)
        {
            show_no_sensor();   /* 没有应答：液晶说实话，不往下读 */
        }
        else
        {
            lcd_cmd(0x01);      /* 清屏，盖掉上一回的「没找到」 */
            show_temp(raw);
        }
        delay_ms(200);
    }
}
`;

/** 例程 2：声光报警（47.03）——超过 30°C 蜂鸣器响、LED 亮；LED 在 P0.0（低电平亮），蜂鸣器在 P3.5（要方波） */
const SOURCE_ALARM = `${DRIVER}
sbit ALARM_LED = P0^0;      /* 应用板 LED D101：低电平亮 */
sbit BEEP = P3^5;           /* 蜂鸣器（基础板，J2 跳线帽插上才有声）：要方波才响 */

/* 响一段：~2.4kHz 方波（半周期 ≈210µs），实测每轮响 424ms */
void beep(void)
{
    unsigned int k;
    for (k = 0; k < 1000; k++)
    {
        BEEP = 0;
        dly(80);
        BEEP = 1;
        dly(80);
    }
}

void main(void)
{
    unsigned int raw;
    lcd_init();
    while (1)
    {
        raw = ds_read_temp();
        if (raw == 0xFFFF)
        {
            ALARM_LED = 1;      /* 没有器件：灯灭、不响，液晶说实话 */
            show_no_sensor();
        }
        else
        {
            lcd_cmd(0x01);      /* 清屏，盖掉上一回的「没找到」 */
            show_temp(raw);
            if ((raw & 0x8000) == 0 && raw > 480)   /* 正温且超过 30°C（480 = 30×16） */
            {
                ALARM_LED = 0;      /* 低电平亮 */
                beep();             /* 响约 0.42 秒（实测每轮 424ms） */
            }
            else
            {
                ALARM_LED = 1;      /* 灯灭 */
            }
        }
        delay_ms(200);
    }
}
`;

function projectOf(withAlarm: boolean, temp: number, name: string) {
  return {
    name,
    clockHz: CLOCK,
    model: 'small' as const,
    circuit: buildCircuit(withAlarm),
    source: withAlarm ? SOURCE_ALARM : SOURCE_TEMP,
  };
}

/** 例程 1：温度采集。DS18B20 是应用板上现成的器件（U201），显示走应用板的 LCD1602 */
export const DS18B20_TEMP_EXAMPLE: Example = {
  id: 'ds18b20-temp',
  name: 'DS18B20 温度采集',
  appBoard: true,
  desc: '单片机只用一根 DQ 线读 DS18B20 的温度，DQ 接 P0.1。温度显示在 LCD1602 上。改元件的温度参数，读数会跟着变。没插传感器时，液晶上写 No DS18B20。',
  boardPrep:
    '要用应用板，叠在基础板上。DS18B20 和 LCD1602 都是板上现成的，不用自己接线。P0.1 和基础板数码管的 DIG.3 位选共线，两边别同时用；本例程不用数码管，不冲突。',
  project: projectOf(false, 25, 'DS18B20 温度采集'),
};

/** 例程 2：声光报警。超过 30°C 蜂鸣器响、LED 亮（D101 低电平亮） */
export const DS18B20_ALARM_EXAMPLE: Example = {
  id: 'ds18b20-alarm',
  name: 'DS18B20 声光报警',
  appBoard: true,
  desc: '温度超过 30°C，蜂鸣器响，LED 亮。LCD1602 同时显示温度。把元件的温度参数改到 30 以上，就能看到报警。',
  boardPrep:
    '要用应用板，叠在基础板上。DS18B20、LCD1602、LED 都是板上现成的。蜂鸣器在基础板上，J2 跳线帽要插着才有声。P0.0/P0.1 和基础板数码管的 DIG.4/DIG.3 位选共线，两边别同时用。报警亮灯时 P0.0 是低电平，基础板第 4 位数码管会亮出乱笔画，这是共线的缘故，不是坏了。',
  project: projectOf(true, 25, 'DS18B20 声光报警'),
};

export const CHIP_DS18B20_EXAMPLES: Example[] = [DS18B20_TEMP_EXAMPLE, DS18B20_ALARM_EXAMPLE];
