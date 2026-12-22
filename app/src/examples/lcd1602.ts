/**
 * 例程：LCD1602 字符液晶。
 * 第一行显示 Hello SNCC!，第二行显示 Count: N（N 每秒加 1）。
 * 电路要点：P0 是开漏口（输出 1 时自己带不动负载），所以 8 根数据线各挂一只 10kΩ 上拉；
 * V0（对比度脚）悬空即可，引擎按“悬空或低电平 = 对比度正常”处理。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, N, mcu, withDelay } from './shared';

/** 搭电路：单片机居中偏左，LCD 在右侧（16 个脚在它底边 y=400），上拉电阻一列排在
 * 数据电平带的左下方，整张电路约 300~1100 × 100~820。 */
function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 120); // 单片机：P0 在右上方（y 140~280），P2 在右下方（y 300~440）

  const lcd = b.add('lcd1602', 780, 320, undefined, 'LCD1'); // 16 个脚在底边 y=400，从左到右 vss…k

  // 数据线 D0~D7：P0.0~P0.7。走法：各自横着出去 → 在 776/764/…/692 处拐下
  // （越靠上的线拐得越靠右，后面的线横着走时不会撞上前面的竖线，8 根互不交叉）→
  // 到 444/456/…/528 的电平带（排到 LCD 底边之下足够远，给控制线和电源线留出走线层）→
  // 横着走到 d 脚正下方 → 从底下竖直进脚（这一段竖线在数据带右侧 x≥862，谁也不碰）。
  for (let i = 0; i < 8; i++) {
    const turnX = 776 - 12 * i; // P0.0 拐在 776（最右），P0.7 拐在 692（最左）；都在 LCD 外壳左侧
    const busY = 444 + 12 * i; // 数据电平带：8 根排成 12px 间距的平行线
    b.wireVia(u, `P0${i}`, lcd, `d${i}`, [
      [turnX, N(u, 0, i).y],
      [turnX, busY],
      [862 + 12 * i, busY],
    ]);
  }

  // 控制线 3 根：RW=P2.5、RS=P2.6、E=P2.7。目标脚从左到右是 rs(826)/rw(838)/e(850)，
  // 电平带也按这个次序排（越靠左的脚走越高的层：356/368/430——嗯，中间留了一层给
  // 数据带的拐头），从 506/518/530 三条竖线升上来（都在上拉电阻列的左边，
  // 不会穿过任何元件），横着走到自己脚的正下方落进去。
  // 这三根横线会横穿一次数据线的“竖线墙”（8×3=24 处交叉）：控制脚在数据脚左边、
  // 又都从 LCD 底边进，中间隔着整束数据线，怎么走都要穿一次，这是数据束的固定代价。
  b.wireVia(u, 'P26', lcd, 'rs', [
    [506, N(u, 2, 6).y],
    [506, 406],
    [826, 406],
  ]);
  b.wireVia(u, 'P25', lcd, 'rw', [
    [518, N(u, 2, 5).y],
    [518, 418],
    [838, 418],
  ]);
  b.wireVia(u, 'P27', lcd, 'e', [
    [530, N(u, 2, 7).y],
    [530, 430],
    [850, 430],
  ]);

  // 上拉电阻（10kΩ）×8：P0 开漏，锁存 1 时引脚悬空，LCD 会把悬空读成 0，命令就错了。
  // 8 个排成一列（x 580..660，间距 44px，外框互不重叠），摆在数据电平带的左下方。
  // 每个 P0.i 从自己的行横着出去一小段（跟数据线并排，同一个网络），在 502-8i
  // 这条竖线上下去接电阻的 a 端（越靠下的网络走越靠左的竖线，互相不交叉；
  // 竖线会穿过下方几根数据线的行——数据线束的固定代价，交叉点只有几像素宽）。
  const pu: PartInst[] = [];
  for (let i = 0; i < 8; i++) {
    pu.push(b.add('resistor', 580, 434 + 44 * i, { resistance: 10000 }));
  }
  for (let i = 0; i < 8; i++) {
    const lane = 502 - 8 * i;
    b.wireVia(u, `P0${i}`, pu[i], 'a', [
      [lane, N(u, 0, i).y],
      [lane, 454 + 44 * i],
    ]);
  }
  // b 端在右边串成一列（同一个网络）。每根链：从 b 脚向右引出（列 672+8k，相邻竖线间距 8px，
  // 大于命中描边的半宽 5/scale≈6.7，互不遮挡）→ 落到「目标脚行上方 9px」→ 向左平回到框缘 →
  // 沿框缘下 9px 进脚。到达行抬高 9px 是为了避开下一根链从同一个脚出发的横线（同一行会互相压住）。
  for (let i = 0; i < 7; i++) {
    b.wireVia(pu[i], 'b', pu[i + 1], 'b', [
      [672 + 8 * i, 454 + 44 * i],
      [672 + 8 * i, 489 + 44 * i],
      [660, 489 + 44 * i],
    ]);
  }
  // VCC 符号挂在列尾右下方，从 b 列的竖线下来进脚（脚在外框底边，从下面上来进）。
  const rail = b.vccAt(1030, 890);
  b.wireVia(pu[7], 'b', rail, 'vcc', [
    [1090, 762],
    [1090, 894],
    [1030, 894],
  ]);

  // LCD 供电：VSS 接地、VDD 接 5V。V0（对比度）不接——悬空或低电平都是正常对比度。
  // 两根线都先竖着下到数据带下方（竖线穿过数据横线，这是数据束的固定代价），
  // 再各自横到符号：地在左下、电源在正下偏右。
  const g1 = b.gndAt(600, 850);
  b.wireVia(lcd, 'vss', g1, 'gnd', [
    [790, 795],
    [600, 795],
  ]);
  const v1 = b.vccAt(840, 600);
  b.wireVia(lcd, 'vdd', v1, 'vcc', [
    [802, 800],
    [866, 800],
    [866, 630],
    [840, 630],
  ]);

  // 背光：A 经 100Ω 限流电阻接 5V（背光自己用一个 VCC 符号，和基线元件数一致），K 接地。
  const bl = b.place('resistor', 'a', 910, 850, { resistance: 100 });
  b.wireVia(lcd, 'a', bl, 'b', [
    [958, 844],
    [1030, 844],
    [1030, 850],
  ]);
  const v2 = b.vccAt(830, 920); // 脚在 (830,920)：电阻 a 端从左边平着引出（y=850）再落进符号
  b.wireVia(bl, 'a', v2, 'vcc', [
    [830, 850],
    [830, 920],
  ]);
  const g2 = b.gndAt(1030, 800);
  b.wireVia(lcd, 'k', g2, 'gnd', [
    [970, 786],
    [1030, 786],
  ]);

  return b.doc();
}

export const LCD1602_EXAMPLE: Example = {
  id: 'lcd1602',
  name: 'LCD1602 液晶',
  offboard: true,
  desc: '液晶第一行显示 Hello SNCC!。第二行 Count: 每秒加一。写之前先读忙标志，这叫「忙等待」。液晶模块不在教学板上，烧进真板要自己外接。',
  project: {
    name: 'LCD1602',
    clockHz: CLOCK,
    model: 'small',
    circuit: buildCircuit(),
    source: withDelay(`#include <reg52.h>      // 寄存器名字（P0、P2 这些）都在这里

/* ── LCD1602 怎么“听话”？────────────────────────────
   它有 3 根控制脚，就像三个开关：
     RS：0 = 这次写的是“命令”（给 LCD 的设置），
         1 = 这次写的是“数据”（要显示的字符）。
     RW：0 = 单片机往 LCD 写，1 = 单片机从 LCD 读。
     E ：使能。E 从高变低的那一下（下降沿），LCD 才把
         数据线 D0~D7 上的内容收进去；读的时候 E 要保持高。
   所以“写一个字节”固定是四步：先备好 RS 和 RW →
   把字节放上数据线 → E 拉高再拉低 → 完事。
   LCD 收到命令后要花几十微秒内部消化，期间“忙标志”
   （读回来的字节的最高位）是 1——写下一条之前先等它变 0。 ──*/

#define LCD_DATA P0       // 数据线 D0~D7 接 P0.0~P0.7（P0 是开漏口，电路上要带上拉电阻）
sbit RS = P2^6;       // RS 脚
sbit RW = P2^5;       // RW 脚
sbit E     = P2^7;         // E 脚

unsigned char code LINE1[] = "Hello SNCC!";   // 第一行的欢迎语（11 个字符）

${DELAY}

/* 忙等待：读忙标志，LCD 还在消化上一条命令就一直等。
   读之前先把 P0 全写成 1——P0 是开漏口，写 1 等于“松手”，
   让 LCD 接管数据线，否则读到的是自己上一次输出的残影。 */
void lcd_wait_ready(void)
{
    unsigned char status;
    LCD_DATA = 0xFF;         // 松开数据线（电路上的上拉把各脚拉到高电平待命）
    RS = 0;              // RS=0：读回来的是“忙标志 + 地址”
    RW = 1;              // RW=1：这次是读
    do
    {
        E = 1;           // E 拉高：LCD 把忙标志放上数据线
        delay_ms(1);         // 稍等，让电平稳定
        status = LCD_DATA;   // 读回来；最高位是忙标志（1 = 还在忙）
        E = 0;           // E 拉低，这一次读取结束
    } while (status & 0x80); // 忙就再来一遍
}

// 写命令：rs 要先置 0（这次写的不是字符，是给 LCD 的设置）
void lcd_write_cmd(unsigned char cmd)
{
    lcd_wait_ready();        // 先确认 LCD 空闲
    RS = 0;              // RS=0：命令
    RW = 0;              // RW=0：写
    LCD_DATA = cmd;          // 命令字节放上数据线
    E = 1;               // E 拉高
    delay_ms(1);             // 保持一小会儿（使能脉宽）
    E = 0;               // E 拉低：下降沿，LCD 锁存数据线上的命令
}

// 写数据：rs 置 1（这次写的是要显示的字符），写完 LCD 自动把显示地址往后挪一格
void lcd_write_dat(unsigned char dat)
{
    lcd_wait_ready();
    RS = 1;              // RS=1：数据
    RW = 0;
    LCD_DATA = dat;
    E = 1;
    delay_ms(1);
    E = 0;
}

// 初始化：手册规定的“开机四连”
void lcd_init(void)
{
    delay_ms(20);            // 上电后 LCD 自己要先复位，等它 15ms 以上
    lcd_write_cmd(0x38);     // 功能设置：8 位数据线、两行显示、5×7 字模
    lcd_write_cmd(0x0C);     // 显示控制：开显示、不显示光标
    lcd_write_cmd(0x06);     // 输入方式：每写一个字符地址自动 +1（从左往右排）
    lcd_write_cmd(0x01);     // 清屏，光标回原点
    delay_ms(2);             // 清屏最费时（1.52ms），多等一点稳妥
}

void main(void)
{
    unsigned char i;
    unsigned char n = 0;     // 要显示的计数

    lcd_init();
    for (i = 0; i < 11; i++)
        lcd_write_dat(LINE1[i]);   // 开机时显示地址在第一行行首，逐个写就排成欢迎语

    lcd_write_cmd(0xC0);       // 第二行行首的显示地址是 0x40，0xC0 = 0x80+0x40 把地址指过去
    lcd_write_dat('C');        // 先写好固定的标签
    lcd_write_dat('o');
    lcd_write_dat('u');
    lcd_write_dat('n');
    lcd_write_dat('t');
    lcd_write_dat(':');
    lcd_write_dat(' ');

    while (1)
    {
        lcd_write_dat('0' + n / 100);        // 百位
        lcd_write_dat('0' + n / 10 % 10);    // 十位
        lcd_write_dat('0' + n % 10);         // 个位（写完正好覆盖上一秒的三位数）
        n++;                 // 计数加一（到 255 再回 0，unsigned char 就这样）
        delay_ms(1000);      // 停一秒
        lcd_write_cmd(0xC7); // 0xC7 = 0x80+0x40+7：第二行第 8 格，正好是三位数的位置，
                             // 下一秒接着覆盖这三个数字（别指回行首，会把 Count: 盖掉）
    }
}
`),
  },
};
