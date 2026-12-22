/**
 * 例程：红外遥控解码（木西应用板第 48 章：B 站 BV1otzYBSEBu P89「红外遥控接收与键码显示」）。
 * 遥控器（RC1）点按键 → 应用板上的接收头 HS0038（HS1，OUT=P3.2，R701 10kΩ 上拉）→
 * 外中断 0 + 定时器 T1 测下降沿间隔解码 → LCD1602 显示 Address / Command（十六进制，
 * 和课件演示帧一样的两行：Address:00 / Command:45）。
 *
 * 电路接线照应用板（work/BOARD/B2/muxi-app-spec.md）：LCD1602 数据口 D0~D7=P1，
 * RS=P2.0、RW=P2.1、E=P2.2；HS0038 的 VCC/GND 供电、OUT 接 P3.2 并带 10kΩ 上拉。
 * 代码思路照课件 ir.c（帧 dl/89/key/k113、k129、k133，work/BOARD/B2/code/ir.c）：
 * 三个窗口 12442 / 2074 / 1032 ±256 就是课件 PPT 那张 TH1/TL1 换算表。
 */
import type { Example } from '../types';
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, N, P, mcu, withDelay } from '../shared';

/** 搭电路：单片机居中，LCD1602 在右下（应用板的接法：数据=P1、控制=P2.0~2.2），
 *  HS0038 + R701 上拉在右下角，遥控器摆在接收头旁边（它不接线）。 */
function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 120); // P1 在左（y 140~280）、P3 在左下（y 320~460）、P0/P2 在右

  const lcd = b.add('lcd1602', 780, 320, undefined, 'LCD1'); // 16 个脚在底边 y=400

  // 数据线 D0~D7 = P1.0~P1.7（应用板整字节接法）。P1 在单片机左边：各自向左引到
  // 268-8i 处拐下，落到 540+12i 的数据电平带（单片机外框底边在 y=520，电平带要整个
  // 在它底下；也压在 LCD 的 vcc/gnd 符号上方留出的空档里），向右平走到自己 d 脚的
  // 正下方，再竖直上进脚。越靠上的线拐得越靠左、落得越靠高，互相不交叉。
  for (let i = 0; i < 8; i++) {
    const turnX = 268 - 8 * i;
    const laneY = 540 + 12 * i;
    b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
      [turnX, P(u, 1, i).y],
      [turnX, laneY],
      [862 + 12 * i, laneY],
    ]);
  }

  // 控制线 3 根：RS=P2.0、RW=P2.1、E=P2.2（应用板接法，课件库 LCD1602.c 的脚位）。
  // 从右边 506/518/530 三条竖线下来（都在数据束左侧），横走到脚的正下方落进去。
  b.wireVia(u, 'P20', lcd, 'rs', [
    [506, N(u, 2, 0).y],
    [506, 406],
    [826, 406],
  ]);
  b.wireVia(u, 'P21', lcd, 'rw', [
    [518, N(u, 2, 1).y],
    [518, 418],
    [838, 418],
  ]);
  b.wireVia(u, 'P22', lcd, 'e', [
    [530, N(u, 2, 2).y],
    [530, 430],
    [850, 430],
  ]);

  // HS0038：OUT=P3.2（外中断 0），R701 10kΩ 上拉到 VCC（应用板上现成的两样）。
  const hs = b.place('hs0038', 'out', 1180, 560, undefined, 'HS1'); // out(1180,560) gnd(1210,560) vcc(1240,560)
  const r701 = b.place('resistor', 'a', 1180, 440, { resistance: 10000 }, 'R701'); // a(1180,440) b(1260,440)

  // P3.2 在单片机左下：向左挪半步（避开单片机外框），向下引到 y=655（穿过数据束和
  // LCD 的供电线，这是数据束的固定代价；655 在数据束底下、LCD 的 vcc 符号和遥控器
  // 外框上沿之间的空档里），向右平走到接收头正下方，竖直上进 OUT 脚。
  b.wireVia(u, 'P32', hs, 'out', [
    [288, P(u, 3, 2).y],
    [288, 655],
    [1180, 655],
  ]);
  // R701 上拉：a 端从电阻左下方绕到接收头底下，从下往上进 OUT（不穿接收头外框），
  // b 端接 5V（和 HS0038 的 VCC 同一条网，5V 由右下角那只 vcc 符号给）
  b.wireVia(r701, 'a', hs, 'out', [
    [1140, 440],              // 先横着挪开再往下：和 R701.a 同一条水平线，不然第一段是斜的
    [1140, 600],
    [1180, 600],
  ]);
  const vccR = b.vccAt(1290, 620);
  // R701.b：从 5V 符号竖直上去，到 R701.b 那条水平线再横着进脚（贴着接收头外框外面走：
  // 拐到 (1260,600) 再竖直的话线贴着外框，点中率只有 29%）
  b.wireVia(vccR, 'vcc', r701, 'b', [
    [1290, 440],
  ]);
  // HS0038 供电：VCC 脚向下绕到 y=640（在 vcc 符号外框底下过），再折进同一条 5V 网；GND 脚向下接地
  b.wireVia(hs, 'vcc', vccR, 'vcc', [
    [1240, 640],
    [1290, 640],
  ]);
  const gndH = b.gndAt(1210, 660);
  b.wire(hs, 'gnd', gndH, 'gnd');

  // 遥控器：不接导线，摆在接收头旁边（点它的按键就行）
  b.add('ir_remote', 1080, 700, undefined, 'RC1');

  // LCD 供电与背光（v0 悬空 = 正常对比度；vcc 符号摆在数据束底下 y=700 的空档里，
  // 和 LCD1602 例程同一个思路）
  const v1 = b.vccAt(866, 700);
  b.wireVia(lcd, 'vdd', v1, 'vcc', [
    [802, 800],
    [866, 800],
  ]);
  const g1 = b.gndAt(600, 850);
  b.wireVia(lcd, 'vss', g1, 'gnd', [
    [790, 795],
    [600, 795],
  ]);
  const bl = b.place('resistor', 'a', 910, 850, { resistance: 100 });
  b.wireVia(lcd, 'a', bl, 'b', [
    [958, 844],
    [1030, 844],
    [1030, 850],
  ]);
  const v2 = b.vccAt(830, 920);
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

export const CHIP_IR_EXAMPLES: Example[] = [
  {
    id: 'ir-decode',
    name: '红外遥控解码',
    appBoard: true,
    boardPrep: '要用应用板，叠在基础板上。接收头是应用板上现成的。用遥控器对着板上接收头按。',
    desc: '点遥控器按键，LCD1602 显示十六进制地址和键码。NEC 解码用外中断 0 抓下降沿，定时器 T1 量间隔。查课件 12442/2074/1032 那张表拼出 32 位。P3.2 和基础板按键 S17 是同一个脚。做红外时别按 S17。',
    project: {
      name: '红外遥控解码',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(),
      source: withDelay(`#include <reg52.h>      // 寄存器名字（P1、P2、P3、TH1 这些）都在这里

/* ── 红外遥控是怎么“说话”的？────────────────────────
   遥控器每按一下，发一帧（NEC 码）：
     9ms 载波 + 4.5ms 空档（引导码）
     32 位数据：8 位地址 + 8 位地址反码 + 8 位键码 + 8 位键码反码
     最后再来一段 560us 载波（停止码）。每一位都是 560us 载波开头。
   接收头 HS0038 收到载波就把 OUT 拉低、没收到就放开，
   所以单片机在 OUT（P3.2）上看到的是一串方波。
   解码的诀窍：外中断 0 抓每一个下降沿，定时器 T1 量
   “这个下降沿距上一个下降沿”多久——量出来只可能是三种：
     引导码 13.5ms、逻辑 1 = 2.25ms、逻辑 0 = 1.12ms。
   三个数换算成机器周期（时长us * 11.0592 / 12）就是课件那张表：
     12442 / 2074 / 1032。落在哪个窗口，就是哪种码。
   32 位收完等一段安静（T1 溢出 23.7ms 还没有新沿 = 帧结束），
   校验“数据 == 反码取反”都对上，键码才算数。 ──*/

/* 应用板 LCD1602 的脚位（课件库 LCD1602.c 同款） */
#define LCD_DATA P1       // 数据口 D0~D7 = P1 整字节
sbit LCD_RS = P2^0;       // RS=P2.0：0=命令 1=数据
sbit LCD_RW = P2^1;       // RW=P2.1：0=写 1=读
sbit LCD_E  = P2^2;       // E =P2.2：下降沿锁存

unsigned char HS0038Address = 0;   // 收到的遥控器地址（课件变量名）
unsigned char HS0038Command = 0;   // 收到的键码（显示在 LCD 第二行）

/* 解码过程的工作变量。课件把它们定义成中断函数里的 static（帧 k122），
   这里放在文件头，意思一样：掉一次电就归零，平时各中断共用 */
unsigned char irN = 0x55;    // 状态：0x55=等引导码第一个沿，0xAA=等第二个沿，0~31=正在收位
unsigned char irBuff = 0;    // 移位缓冲（课件的 RevBuff）：每收一位右移，位写进最高位
unsigned char irAddr = 0;    // 第 0 字节：地址
unsigned char irAddrI = 0;   // 第 1 字节：地址反码
unsigned char irCmd = 0;     // 第 2 字节：键码
unsigned char irCmdI = 0;    // 第 3 字节：键码反码

${DELAY}

/* ── LCD1602 的四步写法（忙等待照课程库的思路）────────────*/

void LCD1602WaitReady(void)
{
    unsigned char status;
    LCD_DATA = 0xFF;         // 松开数据线（P1 写 1 = 交出总线让 LCD 说话）
    LCD_RS = 0;              // 读忙标志
    LCD_RW = 1;
    do
    {
        LCD_E = 1;
        delay_ms(1);
        status = LCD_DATA;   // 最高位是忙标志
        LCD_E = 0;
    } while (status & 0x80);
}

void LCD1602WriteCmd(unsigned char cmd)
{
    LCD1602WaitReady();
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_DATA = cmd;
    LCD_E = 1;
    delay_ms(1);
    LCD_E = 0;
}

void LCD1602WriteDat(unsigned char dat)
{
    LCD1602WaitReady();
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_DATA = dat;
    LCD_E = 1;
    delay_ms(1);
    LCD_E = 0;
}

void LCD1602Init(void)
{
    delay_ms(20);
    LCD1602WriteCmd(0x38);   // 8 位数据、两行、5x7 字模
    LCD1602WriteCmd(0x0C);   // 开显示、不显示光标
    LCD1602WriteCmd(0x06);   // 每写一个字符地址自动 +1
    LCD1602WriteCmd(0x01);   // 清屏
    delay_ms(2);
}

/* 课件里是 LCD1602Disp(行, 列, 字符串)，行从 0 数起 */
void LCD1602Disp(unsigned char row, unsigned char col, unsigned char *s)
{
    unsigned char i;
    LCD1602WriteCmd(0x80 + row * 0x40 + col);   // 第一行行首 0x80，第二行行首 0xC0
    for (i = 0; s[i] != 0; i++)
        LCD1602WriteDat(s[i]);
}

/* 课件用 sprintf(LCDBuff, "%02x", 值) 把字节变成两个十六进制字符；
   这里手写两行等价的，省掉整个 printf 库 */
unsigned char LCDBuff[3];
void ByteToHex2(unsigned char v)
{
    unsigned char hi = v >> 4;
    unsigned char lo = v & 0x0F;
    LCDBuff[0] = (hi < 10) ? ('0' + hi) : ('A' + hi - 10);
    LCDBuff[1] = (lo < 10) ? ('0' + lo) : ('A' + lo - 10);
    LCDBuff[2] = 0;
}

/* ── 解码中断：每一个下降沿进来一次 ─────────────────────
   课件原帧（k133）这里很清楚：引导码窗口 12442+-256 里把 n 清 0（“接收到了引导码，
   准备接收数据位”）；数据位的两个分支各判 2074/1032 的窗口。
   帧 k111 里数据位分支行尾像是也有 n=0，跟 n++ 对不上（那样 8 位永远凑不齐），
   本例程按 k133 的写法：n=0 只在引导码分支。
   课件原句是边跑边读 T1（T1Value = (TH1 << 8) + TL1）。先读高字节、隔几个机器周期
   再读低字节，中间低字节正好进位，读出来就少 256。真板上也会撞，这里读之前先停表。 ──*/
void Int0_Routine(void) interrupt 0
{
    unsigned int T1Value;
    TR1 = 0;                      // 先停表。边跑边读，高低字节中间正好进位，数会差 256
    T1Value = (TH1 << 8) + TL1;   // 距上一个下降沿过了多少个机器周期（课件原句）
    TL1 = 0;                      // 清零，重新计时
    TH1 = 0;
    TR1 = 1;                      // 再走
    if (irN == 0x55)
    {
        irN = 0xAA;               // 引导码的第一个沿（9ms 载波开头）到了，等第二个沿
    }
    else if (irN == 0xAA)
    {
        if (T1Value > (12442 - 256) && T1Value < (12442 + 256))
            irN = 0;              // 13.5ms，引导码对上了（课件：准备接收数据位）
        else
            irN = 0x55;           // 不是引导码，重新检测引导码
    }
    else if (irN < 32)
    {
        if (T1Value > (2074 - 256) && T1Value < (2074 + 256))
        {
            irBuff = irBuff >> 1;      // 逻辑 1：右移后把 1 写进最高位
            irBuff = irBuff | 0x80;
            irN++;
        }
        else if (T1Value > (1032 - 256) && T1Value < (1032 + 256))
        {
            irBuff = irBuff >> 1;      // 逻辑 0：右移后最高位补 0
            irBuff = irBuff & 0x7F;
            irN++;
        }
        else
        {
            irN = 0x55;           // 两个窗口都不沾边：这帧废了，重新等引导码
        }
        if (irN == 8)  irAddr  = irBuff;   // 凑够 8 位就是 1 个字节（课件：n=8,16,24,32）
        if (irN == 16) irAddrI = irBuff;
        if (irN == 24) irCmd   = irBuff;
        if (irN == 32) irCmdI  = irBuff;
        if (irN == 32)
        {
            /* 32 位收齐（停止码的沿也用掉了）。把 T1 拨到 0xAAAA：23.7ms 内没有
               新下降沿它就溢出——这就是“一帧结束”的信号（课件帧 k129 里
               TH1=0xAA/TL1=0xAA 那两行的用法） */
            TL1 = 0xAA;
            TH1 = 0xAA;
        }
    }
    else
    {
        irN = 0x55;               // 已经收满 32 位还来沿：上一帧没收利索，重来
    }
}

/* T1 溢出：停止码之后安静了 23.7ms，一帧结束。两个反码都对上，键码才算数 */
void T1_Routine(void) interrupt 3
{
    if (irN == 32 && irAddr == (~irAddrI & 0xFF) && irCmd == (~irCmdI & 0xFF))
    {
        HS0038Address = irAddr;
        HS0038Command = irCmd;
    }
    irN = 0x55;                   // 回到待命，等下一帧
    TH1 = 0;
    TL1 = 0;
}

void main(void)
{
    /* 先把红外这边配好、中断先开，再去点液晶：LCD 上电要等它忙完（仿真里这段有几十毫秒），
       中断开晚了，遥控器头几帧的下降沿就丢在门外了（真板上先开中断也更稳）。
       外中断 0：下降沿触发（IT0=1）；定时器 T1 方式 1 一直跑着计时 */
    TMOD = 0x10;
    TH1 = 0;
    TL1 = 0;
    TR1 = 1;
    IT0 = 1;
    EX0 = 1;
    ET1 = 1;
    EA = 1;

    LCD1602Init();
    LCD1602Disp(0, 0, "Address:");    // 课件演示帧的两行：第 9 格起显示十六进制值
    LCD1602Disp(1, 0, "Command:");

    while (1)
    {
        ByteToHex2(HS0038Address);
        LCD1602Disp(0, 8, LCDBuff);   // (0,8)：第一行第 9 格，正好在冒号后面
        ByteToHex2(HS0038Command);
        LCD1602Disp(1, 8, LCDBuff);
    }
}
`),
    },
  },
];
