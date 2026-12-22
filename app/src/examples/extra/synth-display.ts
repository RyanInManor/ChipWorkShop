/**
 * 基础板综合例程 · 显示类（对应课程 06 / 11.02 / 13 / 16 / 17 / 18.02 章，木西 MX-MCS51-JCB 教学板）。
 * 接线全部照 work\BOARD\muxi-spec.md：灯和数码管的段 / 点阵的行共用 P1 上的 8 路驱动（给 1 亮），
 * 数码管位选、点阵列接 P0；独立按键 S17=P3.2、S18=P3.3（按下是 0）。
 *
 * 六个例程：
 *  1. synth-delay-blink  延时函数闪烁（06 章）——不用定时器，讲延时怎么估、为什么不准
 *  2. synth-pulse-count  外中断脉冲计数（11.02）——S17 当脉冲源，8 个灯看二进制
 *  3. synth-timer2-flow  定时器方式 2（自动重装）流水灯（16 章）——对比方式 1 不用重装初值
 *  4. synth-stopwatch    秒表（13 章）——数码管显示「秒.百分秒」，S17 启停、S18 清零
 *  5. synth-clock        电子时钟（17 章）——数码管显示「时.分」，中间的点每秒闪一下
 *  6. synth-dot-scroll   点阵滚动（18.02）——箭头从右往左滚
 *
 * 电路复用公共搭板（muxi.ts / muxi-io.ts / seg4.ts 的 muxiSeg4），本文件不重复造。
 * 秒表的两颗按键摆位是本文件私有的（muxiTwoKeys）：muxi-io.ts 的默认键位在 x 460~660，
 * 会和四位数码管 DS1（512~672 × 620~720）搭在一起，所以把键挪到 DS1 左边、
 * 信号线从 DS1 底下两条横道（y 752 / 768）绕过去——全部直角（app\tests\q29-examples.test.ts 的斜段守卫）。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, withDelay } from '../shared';
import { muxiLedChain, muxiMcu, muxiP0ToBottom, muxiTapsToTop } from '../muxi';
import { muxiKey } from '../muxi-io';
import { muxiSeg4 } from '../seg4';

// ───────────────────────── 电路 ─────────────────────────

/** 只有 8 个灯的电路（延时闪烁 / 脉冲计数 / 方式 2 流水灯共用这个搭法） */
function ledsCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiLedChain(b, u);
  return b.doc();
}

/** 8 个灯 + 按键 S17（脉冲计数：S17 当脉冲源接 INT0） */
function pulseCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiLedChain(b, u);
  muxiKey(b, u, 17);
  return b.doc();
}

/** 板载四位数码管（电子时钟：只要数码管，不要按键） */
function segCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiSeg4(b, u);
  return b.doc();
}

/**
 * 秒表的两颗按键：S17（启停，P3.2）、S18（清零，P3.3），共用一颗地符号（板上四颗键本来就同一块地）。
 * 摆位（避开 DS1，512~672 × 620~720）：两颗键在 x 300 一列（S17 上、S18 下），
 * 信号从右缘 pin3 出来各拐进自己的竖道（x 376 / 392），往下走 DS1 底下的两条横道
 * （y 752 / 768，相隔 16px；P0 的横道从 y 812 起，互不挤），再各自从 x 1028 / 1064 上去
 * 平进单片机左边缘的 P3.2 / P3.3。地线从左缘 pin2 汇到 (240, 724) 的地符号。
 */
function muxiTwoKeys(b: CircuitBuilder, u: PartInst): { s17: PartInst; s18: PartInst } {
  const s17 = b.add('button', 300, 580, undefined, 'S17');
  const s18 = b.add('button', 300, 650, undefined, 'S18');
  b.wireVia(s17, '3', u, 'P32', [[376, 590], [376, 752], [1028, 752], [1028, 620]]);
  b.wireVia(s18, '3', u, 'P33', [[392, 660], [392, 768], [1064, 768], [1064, 640]]);
  const g = b.gndAt(240, 724);
  b.wireVia(s17, '2', g, 'gnd', [[240, 610]]);
  b.wireVia(s18, '2', g, 'gnd', [[240, 680]]);
  return { s17, s18 };
}

/** 数码管 + 两颗按键（秒表） */
function stopwatchCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiSeg4(b, u);
  muxiTwoKeys(b, u);
  return b.doc();
}

/** 板载 8×8 点阵（点阵滚动；和 dotmatrix 例程同一张电路） */
function dotCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  // 用显示器件时拨码开关拨 OFF（板上的用法）：灯的回路断开，每一路的电流全给行线
  const { taps } = muxiLedChain(b, u, { dipOn: false });
  // 点阵正着放：行脚在上沿接 8 路输出，列脚在下沿接 P0（不许 flip / rot，见 display-upright 守卫）
  const m = b.add('matrix8x8', 512, 640, undefined, 'LED1');
  muxiTapsToTop(b, taps, m, ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8']);
  muxiP0ToBottom(b, u, m, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  return b.doc();
}

// ───────────────────────── 例程 ─────────────────────────

export const SYNTH_DISPLAY_EXAMPLES: Example[] = [
  {
    id: 'synth-delay-blink',
    name: '延时函数闪烁（不用定时器）',
    desc: '灯 D201 亮 0.5 秒、灭 0.5 秒。延时是软件空循环数次数凑的，只能算大约，细节看代码注释。和「定时器中断闪灯」对照着看。上真板前把 SW1 拨 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '延时函数闪烁',
      clockHz: CLOCK,
      model: 'small',
      circuit: ledsCircuit(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

sbit LED = P1^0;    // 灯 D201 接 P1.0（经三极管 Q201 驱动）：给 1 亮

// ─────────── 延时是怎么「估」出来的 ───────────
//   晶振 11.0592MHz，1 个机器周期 = 12 个时钟 ≈ 1.085 微秒，1ms ≈ 921.6 个机器周期。
//   delay_ms 是内外两层空循环：SDCC 把内圈编成一圈约 7 个周期、外圈一圈约 13 个周期，
//   内圈次数取 (921.6 − 13) ÷ 7 ≈ 130，一圈 130 次就凑出约 1ms。
// ─────────── 为什么只能叫「大约」 ───────────
//   1. 圈数是照编译器编出来的指令数算的：换个编译器、甚至把循环变量 j 换个类型，圈数就变；
//   2. 它只是数次数，不是真的钟：中间来一次中断（比如串口收了个字节），这一轮就悄悄变长；
//   3. 晶振本身有误差，延时越长攒得越多。
//   所以要准的定时用定时器中断（见「定时器中断闪灯」），延时函数只适合不在乎误差的场合。
${DELAY}
void main(void)
{
    P1 = 0x00;          // 8 个灯全关（这个程序只动 D201）
    while (1)
    {
        LED = 1;            // 亮
        delay_ms(500);      // 这半秒 CPU 就在空循环里干等，别的事一件也做不了
        LED = 0;            // 灭
        delay_ms(500);
    }
}
`),
    },
  },
  {
    id: 'synth-pulse-count',
    name: '外中断脉冲计数（8 个灯看二进制）',
    desc: 'S17 接 INT0（P3.2）当脉冲源，每按一次算一个。个数用 8 个灯按二进制显示。D201 是 1，D202 是 2，D203 是 4。中断里做了消抖，一下只数一个。真板换成信号源，能数别的脉冲。上真板前把 SW1 拨 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '外中断脉冲计数',
      clockHz: CLOCK,
      model: 'small',
      circuit: pulseCircuit(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

sbit KEY = P3^2;    // S17 接 INT0（P3.2），另一头接地：按下 P3.2 变 0，松开回到 1。
                    // 一次「按下 → 松开」，P3.2 上就是一个「先降后升」的脉冲

unsigned char count = 0;    // 数到的脉冲个数（0~255）：8 个灯正好显示这一个字节

${DELAY}
void int0_isr(void) interrupt 0    // 外部中断 0：P3.2 上每个下降沿进来一次
{
    EX0 = 0;          // 先关掉自己：按键触点会抖，一次按下会冒出好几个下降沿
    delay_ms(10);     // 等抖动过去
    count++;          // 认下这一个脉冲
    P1 = count;       // 个数直接送 P1：哪一位是 1 哪个灯亮——
                      // count = 3 = 00000011 时 D201、D202 亮，这就是二进制
    while (KEY == 0); // 等松手（按住不放只数一个）
    delay_ms(10);     // 松手那一下也会抖，再等一下
    IE0 = 0;          // 关着的这段时间攒下的中断标记清掉，不然一开中断马上又进来
    EX0 = 1;          // 重新允许外部中断
}

void main(void)
{
    P1 = 0x00;   // 上电 0 个：8 个灯全灭
    IT0 = 1;     // 下降沿触发：脉冲「降」下来的那一下算数
    EX0 = 1;     // 允许外部中断 0
    EA = 1;      // 打开中断总开关
    while (1);   // 数数的事全交给中断，主程序什么都不用做
}
`),
    },
  },
  {
    id: 'synth-timer2-flow',
    name: '定时器方式 2（自动重装）流水灯',
    desc: '还是 0.5 秒挪一位的流水灯。T0 换成方式 2，8 位自动重装。溢出一瞬间硬件自己把 TH0 装回 TL0。方式 2 最多 256 个机器周期，约 0.278ms 就溢出一次。长延时靠软件数次数，数 1800 次凑 0.5 秒。上真板前把 SW1 拨 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '方式2流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: ledsCircuit(),
      source: `#include <reg52.h>      // 单片机寄存器的名字（P0、P1 这些）都在这里
#include <intrins.h>    // _crol_（循环左移）在这里

unsigned int tick = 0;      // 数中断次数：方式 2 一次溢出只有 0.278ms，长延时靠它凑。
                            // 注意要用 int：1800 早就超过 unsigned char 的 255 了
unsigned char led = 0x01;   // 亮着的那一位：0000 0001 = D201（板上的灯给 1 亮）

// T0 方式 2 和方式 1 的区别：
//   方式 1 是 16 位定时器，溢出后 TL0/TH0 从 0 重新数，初值丢掉了——
//   所以中断里要自己把初值装回去（见「定时器中断闪灯」那两条 TH0= / TL0=）。
//   方式 2 是 8 位定时器，溢出的一瞬间硬件自动把 TH0 的值装回 TL0，
//   中断里不用再赋初值，节拍一分不差；代价是最多只能数 256 个机器周期。
// 初值都给 0：每 256 个机器周期溢出一次 ≈ 0.2778ms，
// 数满 1800 次 ≈ 0.5 秒，挪下一位——「短节拍 + 软件计数」是方式 2 的典型用法。
void timer0_isr(void) interrupt 1
{
    tick++;                 // 这里不用写 TH0 = / TL0 = 了：硬件已经自动重装
    if (tick >= 1800)       // 1800 × 0.2778ms ≈ 0.5 秒
    {
        tick = 0;
        led = _crol_(led, 1);   // 亮的位置往左挪一位：D201 → … → D208 → 回到 D201
        P1 = led;
    }
}

void main(void)
{
    P1 = 0x01;      // D201 先亮
    TMOD = 0x02;    // T0 用方式 2：8 位自动重装（低 4 位写 2；高 4 位是 T1 的，先不动）
    TH0 = 0x00;     // 重装值：溢出后硬件把它装回 TL0
    TL0 = 0x00;     // 当前计数值，也从 0 开始数
    ET0 = 1;        // 允许 T0 中断
    EA = 1;         // 打开中断总开关
    TR0 = 1;        // 启动定时器
    while (1);      // 流水的事全交给中断
}
`,
    },
  },
  {
    id: 'synth-stopwatch',
    name: '秒表（数码管 + 定时器）',
    desc: '四位数码管显示「秒.百分秒」，位 2 带小数点。最左一位是秒的十位，最右是百分秒的个位。数到 99.99 回 0。S17 开始 / 暂停，S18 清零。计时在 T0 中断里，10ms 一个百分秒。上真板前把 SW1 全拨 OFF。',
    boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
    project: {
      name: '秒表',
      clockHz: CLOCK,
      model: 'small',
      circuit: stopwatchCircuit(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

// 共阴段码表：段 a b c d e f g dp 依次接 P1.0~P1.7（和 8 个灯共用同一套驱动），段给 1 亮
unsigned char code SEG[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66,
                              0x6D, 0x7D, 0x07, 0x7F, 0x6F};
// 位选码：位 1~4 的公共端接 P0.3~P0.0，共阴管「给 0 选通」，位 1 在最左
unsigned char code WEI[4] = {0xF7, 0xFB, 0xFD, 0xFE};

sbit KEY_RUN = P3^2;    // S17：启停（按下是 0）
sbit KEY_CLR = P3^3;    // S18：清零（按下是 0）

unsigned char sec = 0;      // 秒（0~99）
unsigned char csec = 0;     // 百分秒（0~99）：1 个百分秒 = 10ms
unsigned char running = 0;  // 0 = 停着，1 = 在走

// T0 中断：每 10ms（正好 1 个百分秒）进来一次，只管计时
void timer0_isr(void) interrupt 1
{
    TH0 = 0xDC;     // 重装初值：10ms @ 11.0592MHz → 65536 − 9216 = 56320 = 0xDC00
    TL0 = 0x00;     //（方式 1 要在中断里重装初值，见「定时器中断闪灯」）
    if (running)    // 停着的时候中断照常进来，只是不数——再按启动从停下的地方接着走
    {
        csec++;                 // 又过了 1 个百分秒
        if (csec >= 100)        // 数满 100 个百分秒 = 1 秒
        {
            csec = 0;
            sec++;
            if (sec >= 100)     // 只数到 99.99 秒，再回到 0
                sec = 0;
        }
    }
}

${DELAY}
void main(void)
{
    unsigned char i;
    unsigned char buf[4];   // 四位上各要显示的数字

    TMOD = 0x01;    // T0 方式 1：16 位定时器
    TH0 = 0xDC;     // 初值：10ms
    TL0 = 0x00;
    ET0 = 1;        // 允许 T0 中断
    EA = 1;         // 打开中断总开关
    TR0 = 1;        // 启动定时器（running = 0，先不计）

    while (1)
    {
        if (KEY_RUN == 0)           // S17 按下：走 ↔ 停
        {
            delay_ms(10);           // 等触点抖动过去（见「按键消抖（按一下翻转）」）
            if (KEY_RUN == 0)
            {
                running = !running; // 在走的变停，停着的变走
                while (KEY_RUN == 0);   // 手没松开就在这儿等，免得一直翻转
            }
        }
        if (KEY_CLR == 0)           // S18 按下：清零（走不走都可以清）
        {
            delay_ms(10);
            if (KEY_CLR == 0)
            {
                sec = 0;
                csec = 0;
                while (KEY_CLR == 0);
            }
        }

        // 把「秒.百分秒」拆成四个数字：位 1 是秒的十位，位 2 是秒的个位（小数点在它右下角），位 4 是百分秒的个位
        buf[0] = sec / 10;
        buf[1] = sec % 10;
        buf[2] = csec / 10;
        buf[3] = csec % 10;

        // 动态扫描：四位轮流亮，每位 2ms（为什么要轮流扫，见「四位数码管（动态扫描）」）
        for (i = 0; i < 4; i++)
        {
            P0 = 0xFF;              // 换位前先全部熄灭：防止上一位的数字留下残影
            P1 = SEG[buf[i]];
            if (i == 1)
                P1 |= 0x80;         // 位 2 的小数点点亮：「秒.百分秒」中间那个点
            P0 = WEI[i];            // 打开这一位（对应脚给 0）
            delay_ms(2);
        }
    }
}
`),
    },
  },
  {
    id: 'synth-clock',
    name: '电子时钟（数码管 + 定时器）',
    desc: '数码管显示「时.分」，小数点每秒闪一下。计时在 T0 中断里，50ms 一次，数满 20 次进 1 秒。满 60 进分、进时，24 小时回 0。开机的时间改代码最上面的 hour / minute / second。上真板前把 SW1 全拨 OFF。',
    boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
    project: {
      name: '电子时钟',
      clockHz: CLOCK,
      model: 'small',
      circuit: segCircuit(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

// ┌───────────────────────────────┐
// │ 开机时间在这里改：下面三个数 │
// └───────────────────────────────┘
unsigned char hour   = 10;    // 时（0~23）：想几点开机就填几
unsigned char minute = 30;    // 分（0~59）
unsigned char second = 0;     // 秒（0~59）

// 共阴段码表：段 a b c d e f g dp 依次接 P1.0~P1.7（和 8 个灯共用同一套驱动），段给 1 亮
unsigned char code SEG[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66,
                              0x6D, 0x7D, 0x07, 0x7F, 0x6F};
// 位选码：位 1~4 的公共端接 P0.3~P0.0，共阴管「给 0 选通」，位 1 在最左
unsigned char code WEI[4] = {0xF7, 0xFB, 0xFD, 0xFE};

unsigned char tick = 0;    // 数进了几次中断（1 次 = 50ms）
unsigned char dot = 1;     // 中间的小数点：1 亮 0 灭，一秒闪一下

// T0 中断：每 50ms 进来一次，时钟的计时全在这里
void timer0_isr(void) interrupt 1
{
    TH0 = 0x4C;     // 重装初值：50ms @ 11.0592MHz → 65536 − 46080（和「定时器中断闪灯」一样）
    TL0 = 0x00;
    tick++;
    if (tick >= 20)           // 数满 20 个 50ms = 1 秒
    {
        tick = 0;
        second++;
        if (second >= 60)     // 满 60 秒进 1 分
        {
            second = 0;
            minute++;
            if (minute >= 60) // 满 60 分进 1 时
            {
                minute = 0;
                hour++;
                if (hour >= 24)      // 走过半夜 24 点回到 0
                    hour = 0;
            }
        }
    }
    dot = (tick < 10);        // 每秒的前半秒点亮、后半秒熄灭：正好一秒闪一下
}

${DELAY}
void main(void)
{
    unsigned char i;
    unsigned char buf[4];     // 四位上各要显示的数字

    TMOD = 0x01;    // T0 方式 1：16 位定时器
    TH0 = 0x4C;     // 初值：50ms
    TL0 = 0x00;
    ET0 = 1;        // 允许 T0 中断
    EA = 1;         // 打开中断总开关
    TR0 = 1;        // 启动定时器，时钟从这一刻开始走

    while (1)
    {
        // 拆位：位 1 是时的十位、位 2 时的个位（小数点在它右下角）、位 3 分的十位、位 4 分的个位
        buf[0] = hour / 10;
        buf[1] = hour % 10;
        buf[2] = minute / 10;
        buf[3] = minute % 10;

        // 动态扫描：四位轮流亮，每位 2ms（为什么要轮流扫，见「四位数码管（动态扫描）」）
        for (i = 0; i < 4; i++)
        {
            P0 = 0xFF;            // 换位前先全部熄灭：防止残影
            P1 = SEG[buf[i]];
            if (i == 1 && dot)
                P1 |= 0x80;       // 时和分中间的小数点（位 2 的右下角）：它闪一下就是「过了 1 秒」
            P0 = WEI[i];          // 打开这一位（对应脚给 0）
            delay_ms(2);
        }
    }
}
`),
    },
  },
  {
    id: 'synth-dot-scroll',
    name: '点阵滚动（从右往左）',
    desc: '板载 8×8 点阵显示箭头「←」。每 0.37 秒往左一格，滚出左边从右边回来。滚动就一行代码，第 c 列显示 IMG[(c+offset) % 8]。offset 加一，图案往左挪一列。上真板前把 SW1 全拨 OFF。',
    boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和点阵分电流，两边都变暗。',
    project: {
      name: '点阵滚动',
      clockHz: CLOCK,
      model: 'small',
      circuit: dotCircuit(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

// 箭头「←」，5 列宽、后面补 3 列空（0x00）。每个字节管一列：
// bit0 是那一列最上面的点 … bit4 是第五行（箭头只占上面 5 行，bit0 = 1 那行有点）。
// 第 0 列是箭头尖（只在第 3 行），第 1 列上下两个倒钩，第 2 列一整竖，第 3、4 列是箭杆。
unsigned char code IMG[8] = {0x04, 0x0A, 0x1F, 0x04, 0x04, 0x00, 0x00, 0x00};
// 列选码：列是点阵的负极，给 0 才亮。WEI[0] = 0xFE 只放开第 1 列 … WEI[7] = 0x7F 第 8 列
unsigned char code WEI[8] = {0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F};

unsigned char offset = 0;    // 图案往左滚了几格（0~7，滚满一圈从头再来）

${DELAY}
void main(void)
{
    unsigned char f, c;

    P1 = 0x00;    // 开机先把行全关：一个点都不亮
    P0 = 0xFF;    // 列全给 1：8 列都关着

    while (1)
    {
        // 扫 40 圈（一圈 = 8 列，每列 1ms 延时加取模、换列的开销 ≈ 9ms）≈ 0.37 秒，图案挪一格
        for (f = 0; f < 40; f++)
        {
            for (c = 0; c < 8; c++)
            {
                P1 = 0x00;          // 换列前先把行全关掉：防止上一列的点留下残影
                P0 = WEI[c];        // 只放开第 c 列（这一根给 0，其余 7 根给 1）
                P1 = IMG[(c + offset) % 8];   // 画面第 c 列显示图案里第 c+offset 个字节：
                                                // offset 加一，同一个图案字节就在画面上往左挪一列
                                                //（比如 offset=1 时画面第 0 列显示的是原来的第 1 列）。
                                                // (c+offset) 超过 7 就绕回来取模，滚出左边、从右边进来
                delay_ms(1);        // 这一列亮 1ms，再去点下一列
            }
        }
        offset = (offset + 1) % 8;  // 扫够 0.32 秒，往左挪一格；8 格滚完回到开头
    }
}
`),
    },
  },
];
