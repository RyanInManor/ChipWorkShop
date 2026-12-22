/**
 * DS1302 实时时钟例程（照木西课程应用板的电路和代码思路）。
 *
 * 电路和课件一致（出处见 work/BOARD/B2/muxi-app-spec.md）：
 *  - DS1302：CE=P2.3、I/O=P2.4（双向）、SCLK=P2.5；X1/X2 接 32.768kHz 晶振（应用板上现成的，
 *    元件库里还没有晶振元件，仿真里不接也走时，真板上不用管）；VCC1/VCC2 都接 5V（板上没电池）。
 *  - LCD1602：数据 D0~D7=P1 整口，RS=P2.0、RW=P2.1、E=P2.2（P1 是准双向口，不用外接上拉）。
 *  - 可调电子钟加两颗基础板独立按键：S19=P3.4 选位、S20=P3.5 加一（按下是 0）。
 *
 * 课件 PPT 的时间数组顺序写的是 {秒,分,时,日,月,年,周}，课程代码按 0x80+2*i 用的是
 * {秒,分,时,日,月,周,年}——两处说法不一致。这里的代码以数据手册的寄存器地址为准
 * （周 0x8A/0x8B、年 0x8C/0x8D），一个寄存器一个寄存器明写，不靠数组顺序取巧。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, mcu, withDelay } from '../shared';

/** 搭电路：单片机右上，LCD1602 在左（脚在底边 y=480），DS1302 在右下，可调钟再加两颗按键。
 *  走线原则：数据线贴着单片机左缘排「外套着内」的两层车道下去（互不交叉），
 *  控制线和 DS1302 三线从右侧远处下去，从底下横穿回来进脚。 */
function buildCircuit(withKeys: boolean): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 700, 120); // P1/P3 在左缘（y 140~280 / 300~440），P0/P2 在右缘（y 140~280 / 300~440）
  const lcd = b.add('lcd1602', 240, 400, undefined, 'LCD1'); // 16 个脚在底边 y=480：vss(250) vdd(262) v0(274) rs(286) rw(298) e(310) d0~d7(322~406) a(418) k(430)
  const rtc = b.add('ds1302', 860, 560, undefined, 'RTC1'); // 左缘 vcc2/x1/x2/gnd（572/591/610/629），右缘 vcc1/sclk/io/ce

  // 数据线 D0~D7 = P1.0~P1.7：先横出、贴着单片机左边排两列车道下去、底下往左回、从脚底下进脚。
  // 车道次序「外套着内」（P1.0 的竖道最靠右、横道最靠下），8 根互不交叉。
  for (let i = 0; i < 8; i++) {
    b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
      [676 - 12 * i, 140 + 20 * i],
      [676 - 12 * i, 644 - 12 * i],
      [322 + 12 * i, 644 - 12 * i],
    ]);
  }

  // 控制线 RS/RW/E = P2.0/P2.1/P2.2：从右侧竖道下去（竖道在 DS1302 走线的更右边），
  // 底下 y 660/672/684 三条横道往左横穿（从数据车道底下过，不相交），再从脚底下升进脚
  b.wireVia(u, 'P20', lcd, 'rs', [
    [1060, 300],
    [1060, 660],
    [286, 660],
  ]);
  b.wireVia(u, 'P21', lcd, 'rw', [
    [1072, 320],
    [1072, 672],
    [298, 672],
  ]);
  b.wireVia(u, 'P22', lcd, 'e', [
    [1084, 340],
    [1084, 684],
    [310, 684],
  ]);

  // DS1302 三线：CE=P2.3、I/O=P2.4、SCLK=P2.5（和课件电路图一致）。右缘脚从右边平着进
  b.wireVia(u, 'P23', rtc, 'ce', [
    [1048, 360],
    [1048, 629],
  ]);
  b.wireVia(u, 'P24', rtc, 'io', [
    [1036, 380],
    [1036, 610],
  ]);
  b.wireVia(u, 'P25', rtc, 'sclk', [
    [1024, 400],
    [1024, 591],
  ]);

  // DS1302 电源：VCC1/VCC2 都接 5V（课程板没备用电池），GND 接地。X1/X2 不接（见文件头）。
  // VCC 符号脚朝下、身体朝上：线要从符号底下绕上来进脚，不能直接平进（会扎进符号身体，点不到）；
  // 地符号的竖道走在 x=845（和 VCC2 的 x=800 竖道分开 45px，两根电源线不相碰）
  const v1 = b.vccAt(770, 620);
  b.wireVia(rtc, 'vcc2', v1, 'vcc', [
    [800, 572],
    [800, 655],
    [770, 655],
  ]);
  const v2 = b.vccAt(990, 505);
  b.wireVia(rtc, 'vcc1', v2, 'vcc', [
    [990, 572],
    [990, 530],
  ]);
  const g1 = b.gndAt(845, 700);
  b.wireVia(rtc, 'gnd', g1, 'gnd', [
    [845, 629],
    [845, 700],
  ]);

  // LCD 电源：VSS 接地、VDD 接 5V；V0（对比度）悬空即可。竖线都走在数据车道左边（x<322）不相交
  const g2 = b.gndAt(180, 600);
  b.wireVia(lcd, 'vss', g2, 'gnd', [
    [250, 486],
    [180, 486],
    [180, 600],
  ]);
  const v3 = b.vccAt(230, 610);
  b.wireVia(lcd, 'vdd', v3, 'vcc', [
    [262, 610],
    [230, 610],
  ]);

  // 背光：A 经 100Ω 限流电阻接 5V、K 接地。走在数据车道上方那条窄带里（y 470~510，车道从 560 才开始）；
  // 电源符号要放在最靠左那根数据竖道（x=592）的左边，别让竖道穿过符号身体
  const bl = b.place('resistor', 'a', 470, 488, { resistance: 100 });
  b.wireVia(lcd, 'a', bl, 'a', [[418, 488]]);
  const v4 = b.vccAt(560, 450);
  b.wireVia(bl, 'b', v4, 'vcc', [[560, 488]]);
  const g3 = b.gndAt(470, 510);
  b.wireVia(lcd, 'k', g3, 'gnd', [
    [430, 500],
    [470, 500],
  ]);

  if (withKeys) {
    // 独立按键：S19=P3.4 选位、S20=P3.5 加一（按下是 0）。按键在数据车道上方那块空地，
    // 信号线在 y 380/400 横穿数据竖道（竖道在这里有 8 根，各交叉一次，共 16 处——数据束的固定代价）
    const s20 = b.add('button', 440, 170, undefined, 'S20');
    b.wireVia(s20, '3', u, 'P35', [[500, 400]]);
    const g4 = b.gndAt(400, 260);
    b.wireVia(s20, '2', g4, 'gnd', [
      [400, 200],
      [400, 260],
    ]);
    const s19 = b.add('button', 505, 225, undefined, 'S19');
    b.wireVia(s19, '3', u, 'P34', [[565, 380]]);
    const g5 = b.gndAt(535, 330);
    b.wireVia(s19, '2', g5, 'gnd', [
      [505, 290],
      [535, 290],
    ]);
  }

  return b.doc();
}

/* 例程 1 的源码：电子钟（读秒）。 */
const SRC_CLOCK = `#include <reg52.h>

/* ── 接线（照木西应用板的电路图）────────────────────
   DS1302：CE=P2.3、I/O=P2.4（双向！）、SCLK=P2.5
   LCD1602：数据 D0~D7 = P1 整口，RS=P2.0、RW=P2.1、E=P2.2 ──*/
sbit DS1302CE   = P2^3;
sbit DS1302IO   = P2^4;
sbit DS1302SCLK = P2^5;

sbit LCD_RS = P2^0;      // 0=命令 1=数据
sbit LCD_RW = P2^1;      // 0=写 1=读
sbit LCD_E  = P2^2;      // 使能：E 从高变低那一下，LCD 收下数据线上的字节
#define LCD_DATA P1      // 数据线整字节走 P1

${DELAY}

/* ── LCD1602（照课程自带库的思路：写之前靠延时等它忙完）──────────────────── */
void lcd_cmd(unsigned char c)
{
    LCD_RS = 0;          // 这次写的是命令
    LCD_RW = 0;          // 写
    LCD_DATA = c;        // 字节放上数据线
    LCD_E = 1;
    delay_ms(2);         // E 保持一小会儿（手册要求 ≥450ns，留足余量）
    LCD_E = 0;           // 下降沿：LCD 锁存
}

void lcd_dat(unsigned char d)
{
    LCD_RS = 1;          // 这次写的是要显示的字符
    LCD_RW = 0;
    LCD_DATA = d;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
}

void lcd_init(void)
{
    delay_ms(20);        // 上电先等 LCD 自己复位完
    lcd_cmd(0x38);       // 8 位数据线、两行显示、5×7 字模
    lcd_cmd(0x0C);       // 开显示、不显示光标
    lcd_cmd(0x06);       // 每写一个字符地址自动 +1
    lcd_cmd(0x01);       // 清屏，光标回左上角
    delay_ms(2);
}

void lcd_pos(unsigned char p)
{
    lcd_cmd(0x80 | p);   // 显示地址：0x00~0x27 是第一行，0x40 起是第二行
}

/* 把一个 BCD 码打成两个字符：高 4 位是十位、低 4 位是个位。
   DS1302 里存的时间本来就是 BCD（比如 0x50 就是"50"），正好一位对一位 */
void lcd_bcd(unsigned char v)
{
    lcd_dat('0' + (v >> 4));
    lcd_dat('0' + (v & 0x0F));
}

/* ── DS1302（三线串行：低位先传，上升沿被芯片收走）────────────────────
   每次传输 = 先写 8 位地址（哪 个寄存器 + 读还是写），再写或读 8 位数据。
   地址字节：最高位必须是 1；最低位 0=写 1=读；读地址 = 写地址 + 1（比如秒写 0x80 读 0x81） */
void ds1302_write(unsigned char addr, unsigned char dat)
{
    unsigned char i;
    DS1302SCLK = 0;
    DS1302CE = 0;
    DS1302CE = 1;            // CE 拉高才开始通信（SCLK 必须先在低）
    for (i = 0; i < 8; i++)  // 地址：低位先发
    {
        DS1302SCLK = 0;
        if (addr & 0x01) DS1302IO = 1;   // 把这一位放上 I/O
        else DS1302IO = 0;
        addr = addr >> 1;
        DS1302SCLK = 1;      // 上升沿：芯片收走这一位
    }
    for (i = 0; i < 8; i++)  // 数据：同样低位先发
    {
        DS1302SCLK = 0;
        if (dat & 0x01) DS1302IO = 1;
        else DS1302IO = 0;
        dat = dat >> 1;
        DS1302SCLK = 1;
    }
    DS1302SCLK = 0;
    DS1302CE = 0;            // CE 拉低，这次传输结束
}

unsigned char ds1302_read(unsigned char addr)
{
    unsigned char i, dat = 0;
    DS1302SCLK = 0;
    DS1302CE = 0;
    DS1302CE = 1;
    for (i = 0; i < 8; i++)  // 地址照旧：低位先发
    {
        DS1302SCLK = 0;
        if (addr & 0x01) DS1302IO = 1;
        else DS1302IO = 0;
        addr = addr >> 1;
        DS1302SCLK = 1;
    }
    DS1302IO = 1;            // 松开 I/O 线让芯片接管（准双向口不松开，读到的是自己写的 1）
    DS1302SCLK = 0;          // 这一下降沿：芯片把第 0 位放上 I/O
    for (i = 0; i < 8; i++)
    {
        dat = dat >> 1;
        if (DS1302IO) dat |= 0x80;  // 先收到的位装进最高位，8 拍下来正好拼出原字节
        DS1302SCLK = 1;             // 上升沿：芯片松手
        DS1302SCLK = 0;             // 下降沿：下一位出来
    }
    DS1302CE = 0;
    return dat;
}

void main(void)
{
    unsigned char last = 0xFF, sec;

    lcd_init();

    /* 开机把起始时间写进 DS1302。步骤照课件：
       1) 0x8E=0x00 解除写保护（WP 位不解除，什么都写不进去）
       2) 写时间。秒寄存器最高位是 CH（停走位）：写 0x50 最高位是 0，时钟才开始走
       3) 0x8E=0x80 重新上锁，防止程序跑飞把时间改了
       课件 PPT 的时间数组顺序写的是 {秒,分,时,日,月,年,周}，课程代码按 0x80+2*i 用的
       是 {秒,分,时,日,月,周,年}——两处不一致。这里按数据手册的寄存器地址为准，
       一个寄存器一个寄存器明写（周 0x8A、年在 0x8C），不靠数组顺序。 */
    ds1302_write(0x8E, 0x00);
    ds1302_write(0x84, 0x10);   // 时 10（24 小时制）
    ds1302_write(0x82, 0x30);   // 分 30
    ds1302_write(0x86, 0x18);   // 18 日
    ds1302_write(0x88, 0x12);   // 12 月
    ds1302_write(0x8A, 0x03);   // 周 3
    ds1302_write(0x8C, 0x24);   // 2024 年
    ds1302_write(0x80, 0x50);   // 秒 50，CH=0：开始走时
    ds1302_write(0x8E, 0x80);

    /* 日期一行只在开机写一次（跨天它不会自己变，想看日期走可以重开仿真）；
       时间一行每秒刷。1602 只有英文字模，星期显示成 W3（W=周几） */
    lcd_pos(0);
    lcd_bcd(0x24); lcd_dat('-'); lcd_bcd(0x12); lcd_dat('-'); lcd_bcd(0x18);
    lcd_dat(' '); lcd_dat('W'); lcd_dat('3');

    while (1)
    {
        sec = ds1302_read(0x81);   // 秒变了才刷屏，LCD 不闪
        if (sec != last)
        {
            last = sec;
            lcd_pos(0x40);                   // 第二行行首
            lcd_bcd(ds1302_read(0x85));      // 时
            lcd_dat(':');
            lcd_bcd(ds1302_read(0x83));      // 分
            lcd_dat(':');
            lcd_bcd(sec);                    // 秒
        }
        delay_ms(50);
    }
}
`;

/* 例程 2 的源码：可调电子钟（S19 选位、S20 加一、选中的位每秒闪）。 */
const SRC_ADJUST = `#include <reg52.h>

/* ── 接线（照木西应用板 + 基础板独立按键）────────────────────
   DS1302：CE=P2.3、I/O=P2.4（双向！）、SCLK=P2.5
   LCD1602：数据 D0~D7 = P1 整口，RS=P2.0、RW=P2.1、E=P2.2
   按键：S19=P3.4 选位、S20=P3.5 加一（按下是 0） ──*/
sbit DS1302CE   = P2^3;
sbit DS1302IO   = P2^4;
sbit DS1302SCLK = P2^5;

sbit LCD_RS = P2^0;
sbit LCD_RW = P2^1;
sbit LCD_E  = P2^2;
#define LCD_DATA P1

sbit S19 = P3^4;         // 选位
sbit S20 = P3^5;         // 加一

${DELAY}

/* ── LCD1602（同「DS1302 电子钟」例程）──────────────────── */
void lcd_cmd(unsigned char c)
{
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_DATA = c;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
}

void lcd_dat(unsigned char d)
{
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_DATA = d;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
}

void lcd_init(void)
{
    delay_ms(20);
    lcd_cmd(0x38);
    lcd_cmd(0x0C);
    lcd_cmd(0x06);
    lcd_cmd(0x01);
    delay_ms(2);
}

void lcd_pos(unsigned char p)
{
    lcd_cmd(0x80 | p);
}

void lcd_bcd(unsigned char v)
{
    lcd_dat('0' + (v >> 4));
    lcd_dat('0' + (v & 0x0F));
}

/* ── DS1302（同「DS1302 电子钟」例程：低位先传，上升沿收、下降沿出）──────────────────── */
void ds1302_write(unsigned char addr, unsigned char dat)
{
    unsigned char i;
    DS1302SCLK = 0;
    DS1302CE = 0;
    DS1302CE = 1;
    for (i = 0; i < 8; i++)
    {
        DS1302SCLK = 0;
        if (addr & 0x01) DS1302IO = 1;
        else DS1302IO = 0;
        addr = addr >> 1;
        DS1302SCLK = 1;
    }
    for (i = 0; i < 8; i++)
    {
        DS1302SCLK = 0;
        if (dat & 0x01) DS1302IO = 1;
        else DS1302IO = 0;
        dat = dat >> 1;
        DS1302SCLK = 1;
    }
    DS1302SCLK = 0;
    DS1302CE = 0;
}

unsigned char ds1302_read(unsigned char addr)
{
    unsigned char i, dat = 0;
    DS1302SCLK = 0;
    DS1302CE = 0;
    DS1302CE = 1;
    for (i = 0; i < 8; i++)
    {
        DS1302SCLK = 0;
        if (addr & 0x01) DS1302IO = 1;
        else DS1302IO = 0;
        addr = addr >> 1;
        DS1302SCLK = 1;
    }
    DS1302IO = 1;
    DS1302SCLK = 0;
    for (i = 0; i < 8; i++)
    {
        dat = dat >> 1;
        if (DS1302IO) dat |= 0x80;
        DS1302SCLK = 1;
        DS1302SCLK = 0;
    }
    DS1302CE = 0;
    return dat;
}

/* BCD 码加一并回绕：个位从 9 回 0 时要跳过 A~F（BCD 里没有 A~F）；
   超过上限归 0（时最多 0x23、分最多 0x59） */
unsigned char bcd_inc_wrap(unsigned char v, unsigned char max)
{
    v = v + 1;
    if ((v & 0x0F) == 0x0A) v = v + 6;
    if (v > max) v = 0;
    return v;
}

void main(void)
{
    /* idx：现在在调哪一位。0xAA=正常走时，2=调时，1=调分。
       课件的高级电子钟把年月日周时分秒 7 位轮着调（从年起）；这里只做最常用的
       时和分，想多调几位照着加分支就行。寄存器地址以数据手册为准
       （课件 PPT 和课程代码的数组顺序两说，见「电子钟」例程里的注释）。 */
    unsigned char idx = 0xAA;
    unsigned char sec, min, hr, i, dirty;
    unsigned char line[9];
    unsigned char lastLine[9];

    lcd_init();

    /* 写起始时间：先 0x8E=0x00 解锁，写完 0x8E=0x80 上锁（同「电子钟」例程） */
    ds1302_write(0x8E, 0x00);
    ds1302_write(0x84, 0x10);   // 时 10
    ds1302_write(0x82, 0x30);   // 分 30
    ds1302_write(0x86, 0x18);   // 18 日
    ds1302_write(0x88, 0x12);   // 12 月
    ds1302_write(0x8A, 0x03);   // 周 3
    ds1302_write(0x8C, 0x24);   // 2024 年
    ds1302_write(0x80, 0x50);   // 秒 50，开始走时
    ds1302_write(0x8E, 0x80);

    for (i = 0; i < 8; i++) lastLine[i] = 0xFF;   // 先放个不一样的值，逼第一圈就刷屏
    lcd_pos(0);
    lcd_bcd(0x24); lcd_dat('-'); lcd_bcd(0x12); lcd_dat('-'); lcd_bcd(0x18);
    lcd_dat(' '); lcd_dat('W'); lcd_dat('3');     // W3 = 周3（1602 没有中文字模）

    while (1)
    {
        /* 1. 按键。课件用 DectKey() 数循环次数认单击；这里换成「等松手才认」，
              好懂一点，思路一样：单击才动作 */
        if (S19 == 0)
        {
            delay_ms(10);            // 消抖：按下会抖10来毫秒，抖过去还按着才算
            if (S19 == 0)
            {
                while (S19 == 0);    // 等松手
                if (idx == 0xAA)
                {
                    idx = 2;                          // 进调时
                    ds1302_write(0x8E, 0x00);         // 要改时间，先解除写保护
                }
                else if (idx == 2)
                {
                    idx = 1;                          // 换去调分
                }
                else
                {
                    idx = 0xAA;                       // 调完，回正常走时
                    ds1302_write(0x8E, 0x80);         // 重新上锁
                }
            }
        }
        if (S20 == 0 && idx != 0xAA)
        {
            delay_ms(10);
            if (S20 == 0)
            {
                while (S20 == 0);
                if (idx == 2)
                {
                    hr = bcd_inc_wrap(ds1302_read(0x85), 0x23);   // 时加一
                    ds1302_write(0x84, hr);                       // 写回芯片（写时/分不会清秒，时间接着走）
                }
                else
                {
                    min = bcd_inc_wrap(ds1302_read(0x83), 0x59);  // 分加一
                    ds1302_write(0x82, min);
                }
            }
        }

        /* 2. 读时间（读地址 = 写地址 + 1） */
        sec = ds1302_read(0x81);
        min = ds1302_read(0x83);
        hr  = ds1302_read(0x85);

        /* 3. 拼第二行 HH:MM:SS。被选中的两位拿秒的最低位当节拍：
              奇数秒显示空格 → 每秒闪一下（闪烁节拍是芯片给的，不用另配定时器） */
        line[0] = '0' + (hr >> 4);
        line[1] = '0' + (hr & 0x0F);
        line[2] = ':';
        line[3] = '0' + (min >> 4);
        line[4] = '0' + (min & 0x0F);
        line[5] = ':';
        line[6] = '0' + (sec >> 4);
        line[7] = '0' + (sec & 0x0F);
        if (idx == 2 && (sec & 0x01)) { line[0] = ' '; line[1] = ' '; }
        if (idx == 1 && (sec & 0x01)) { line[3] = ' '; line[4] = ' '; }

        /* 变了才刷（8 个字符一起重写，防止刷新到一半被看到） */
        dirty = 0;
        for (i = 0; i < 8; i++) if (line[i] != lastLine[i]) dirty = 1;
        if (dirty)
        {
            lcd_pos(0x40);
            for (i = 0; i < 8; i++) lcd_dat(line[i]);
            for (i = 0; i < 8; i++) lastLine[i] = line[i];
        }
        delay_ms(30);
    }
}
`;

export const CHIP_DS1302_EXAMPLES: Example[] = [
  {
    id: 'ds1302-clock-read',
    name: 'DS1302 电子钟（读秒）',
    desc: '单片机先把起始时间写进 DS1302。之后芯片自己一秒一秒走。程序每隔一秒读一次寄存器，显示到 LCD1602 上。学三线串行和 BCD 码。',
    appBoard: true,
    boardPrep: '要用应用板，叠在基础板上。DS1302 和 LCD1602 都是应用板上现成的，不用接线。下载后看 LCD。',
    project: {
      name: 'DS1302 电子钟',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(false),
      source: withDelay(SRC_CLOCK),
    },
  },
  {
    id: 'ds1302-clock-adjust',
    name: 'DS1302 可调电子钟',
    desc: '在电子钟基础上加两颗按键。S19 选位，时→分→回正常。S20 给选中的位加一，被选中的两位每秒闪一下。改完的时间写回芯片，它接着新时间走。',
    appBoard: true,
    boardPrep: '要用应用板，叠在基础板上。DS1302 和 LCD1602 都是应用板上现成的，不用接线。下载后看 LCD。',
    project: {
      name: 'DS1302 可调电子钟',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(true),
      source: withDelay(SRC_ADJUST),
    },
  },
];
