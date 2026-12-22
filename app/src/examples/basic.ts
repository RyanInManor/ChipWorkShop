/**
 * 基础例程 11 个：灯、按键、一位数码管（静态）、定时器查询、定时器中断、外部中断、按键消抖、
 * 串口、蜂鸣器、舵机、步进电机。其它例程各自一个文件，统一在 index.ts 登记。
 *
 * 2026-12-17：前 5 个（流水灯 / 按键 / 定时器 / 外部中断 / 蜂鸣器）改照木西 MX-MCS51-JCB V1.0 教学板
 * 的接线写（公共模块见 muxi.ts / muxi-io.ts，接线表见 work\BOARD\muxi-spec.md）：
 * 板上的 8 个灯 D201~D208 经三极管 Q201~Q208 驱动接 P1，给 1 亮；灯的回路串着拨码开关 SW1，要拨 ON；
 * 独立按键 S17 接 P3.2（按下是 0）；无源蜂鸣器由 P3.5 经 R401、Q401 驱动（P3.5 到 R401 之间是跳线帽 J2）。
 * 串口 / 舵机 / 步进电机板上没有对应部件，照旧外接（舵机、步进）或不改（串口板载 CH340，电路一致）。
 * 2026-12-18：加了 3 个台阶例程（一位数码管静态、定时器查询、按键消抖），垫平「流水灯 → 定时器中断」
 * 之间最陡的两跳（Q06 审计「难度曲线」一节的建议）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, N, P, mcu, withDelay } from './shared';
import { muxiLedChain, muxiMcu } from './muxi';
import { muxiBuzzer, muxiKey } from './muxi-io';
import { muxiSeg4 } from './seg4';

/**
 * 蜂鸣器例程的电路：单片机 + 无源蜂鸣器（muxi-io.ts 的 muxiBuzzer：P3.5 → R401 → Q401 → BZ401 → GND）。
 * 板上 P3.5 到 R401 之间有个跳线帽 J2，元件库里没有跳线帽——P3.5 → R401 那根导线就代表它，
 * 在它旁边放一条画布文字注明「要插着」（muxi-io.ts 的头注释里交代过这件事）。
 */
function buzzerCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiBuzzer(b, u);
  const doc = b.doc();
  doc.notes = [
    {
      id: 'note-j2',
      x: 760,
      y: 636,
      text: 'P3.5—R401 这根线 = 板上的跳线帽 J2，要插着蜂鸣器才响',
    },
  ];
  return doc;
}

export const BASIC_EXAMPLES: Example[] = [
  {
    id: 'flow-led',
    name: '流水灯',
    desc: '8 个灯轮流亮，一个亮半秒，从 D201 走到 D208。灯接 P1，经三极管驱动，写 1 就亮。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>      // 单片机寄存器的名字（P0、P1、TMOD 这些）都在这里
#include <intrins.h>    // _crol_（循环左移）在这里

${DELAY}
void main(void)
{
    unsigned char k = 0x01;    // 0000 0001：最低位是 1 → D201 亮（板上的灯经三极管驱动，给 1 亮）
    while (1)
    {
        P1 = k;               // 把 8 个灯的亮灭一起送到 P1 口
        delay_ms(500);        // 停半秒
        k = _crol_(k, 1);     // 亮的位置往左挪一位：D201 → D202 → … → D208 → 再回到 D201
    }
}
`),
    },
  },
  {
    id: 'key-led',
    name: '按键控制 LED',
    desc: '按住 S17，灯 D201 亮，松开就灭。S17 接 P3.2，按下是 0。灯经三极管驱动，给 1 亮。sbit 的用法。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '按键控制LED',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        muxiKey(b, u, 17);
        return b.doc();
      })(),
      source: `#include <reg52.h>

sbit KEY = P3^2;    // 按键 S17 接 P3.2，另一头接地：按下是 0，松开是 1
sbit LED = P1^0;    // 灯 D201 接 P1.0（经三极管 Q201 驱动）：给 1 点亮，给 0 熄灭

void main(void)
{
    P1 = 0;           // 先把 8 个灯全关掉，这个程序只动 D201
    while (1)
    {
        if (KEY == 0)     // 按键按下（S17 另一头接地，按下读 0）
            LED = 1;      // 点亮：板上的灯经三极管驱动，给 1 亮
        else
            LED = 0;      // 熄灭
    }
}
`,
    },
  },
  {
    id: 'seg1-static',
    name: '一位数码管（静态显示）',
    desc: '板载四位数码管的最右一位显示 0~9，每秒加一。P0 = 0xFE 只选通位 4，给 0 选通。段码从 P1 送。段脚给 1 亮、公共端给 0 才通，这就是「共阴」管。下一课学四位轮流扫描。上真板前把 SW1 全拨 OFF。',
    boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
    project: {
      name: '一位数码管',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiSeg4(b, u);
        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>    // 单片机寄存器的名字（P0、P1 这些）都在这里

// 共阴段码表：段 a b c d e f g dp 依次接 P1.0~P1.7（和 8 个灯共用同一套驱动）。
// 「共阴」管的段脚要给 1（高电平）那段才亮，所以段码里哪位是 1 哪段亮：
// 比如显示「0」要点亮 a~f 六段、熄灭 g 和 dp，就是 0b0011 1111 = 0x3F
unsigned char code SEG[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66,
                              0x6D, 0x7D, 0x07, 0x7F, 0x6F};

${DELAY}
void main(void)
{
    unsigned char n = 0;    // 当前显示的数字

    P1 = 0x00;    // 开机先把段全关（段和灯共用 P1 这套驱动）
    P0 = 0xFE;    // 只选通最右一位：位 4 的公共端接 P0.0，「给 0 选通」，
                  // 所以 8 位里只有 P0.0 是 0（0xFE = 1111 1110），其余三位给 1 不亮。
                  // 静态显示：这一位从头到尾一直开着，不用像动态扫描那样四位轮流来
    while (1)
    {
        P1 = SEG[n];       // 段码送上段线，这一位马上显示出数字 n
        delay_ms(1000);    // 停一秒
        n++;               // 换下一个数字
        if (n > 9)
            n = 0;         // 显示到 9 回到 0
    }
}
`),
    },
  },
  {
    id: 'timer-poll',
    name: '定时器查询闪灯',
    desc: '不用延时函数也不用中断。主循环盯着溢出标志 TF0。数满 50ms 翻转一次 D201，给 1 亮。TMOD 和初值跟下一课「定时器中断闪灯」一样。这里自己查标志、自己清零。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '定时器查询闪灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        return b.doc();
      })(),
      source: `#include <reg52.h>

sbit LED = P1^0;    // 灯 D201 接 P1.0（经三极管驱动）：给 1 亮

/* ── 查询方式和中断方式（下一课）差在哪 ─────────────
   定时器数满 65536 个机器周期就「溢出」，硬件把溢出标志 TF0 置 1。
   查询方式（本例）：不开中断，主循环自己一遍一遍看 TF0，看到 1 就亲手
   清零、重装初值——写法好懂，但等的那 50ms 里 CPU 什么事都干不了。
   中断方式（下一课）：TF0 置 1 的同时硬件自动跳去执行中断服务程序，
   主程序腾出手来还能干别的。 ──────────────────────────*/
void main(void)
{
    TMOD = 0x01;    // T0 方式 1：16 位定时器（和中断版一模一样）
    TH0 = 0x4C;     // 初值：50ms @ 11.0592MHz → 65536 - 46080
    TL0 = 0x00;
    TR0 = 1;        // 启动定时器
                    // 注意没有 ET0、EA：不开中断，TF0 置 1 也不会跳进中断
    while (1)
    {
        if (TF0)          // 溢出了吗？（数满 50ms，硬件把它置 1）
        {
            TF0 = 0;      // 要自己清零：查询方式硬件不清，忘了这行就只闪一次
            TH0 = 0x4C;   // 重装初值，开始下一轮 50ms
            TL0 = 0x00;
            LED = ~LED;   // 翻转一次：亮变灭、灭变亮
        }
    }
}
`,
    },
  },
  {
    id: 'timer-blink',
    name: '定时器中断闪灯',
    desc: '不用延时函数。T0 每 50ms 进一次中断，翻转一次 D201。给 1 亮，上电先亮。初值进中断前装一次，中断里再装一次。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '定时器闪灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        return b.doc();
      })(),
      source: `#include <reg52.h>

sbit LED = P1^0;    // 灯 D201 接 P1.0（经三极管驱动）：给 1 亮

// T0 中断服务程序：每次溢出（到了 50ms）就会自动跳进来
void timer0_isr(void) interrupt 1
{
    TH0 = 0x4C;     // 重新装初值：50ms @ 11.0592MHz → 65536 - 46080
    TL0 = 0x00;
    LED = ~LED;     // 翻转一次：亮变灭、灭变亮
}

void main(void)
{
    P1 = 0x01;      // D201 先亮（给 1 亮），其余 7 个灯关掉
    TMOD = 0x01;    // T0 用方式 1：16 位定时器
    TH0 = 0x4C;
    TL0 = 0x00;
    ET0 = 1;        // 允许 T0 中断
    EA = 1;         // 打开中断总开关
    TR0 = 1;        // 启动定时器
    while (1);      // 剩下的事都交给中断
}
`,
    },
  },
  {
    id: 'ext-int',
    name: '外部中断（按一下翻转）',
    desc: '按一下 S17，D201 翻转一次。给 1 亮，上电先亮。S17 接 INT0，就是 P3.2。不用一直查询。中断里做了消抖，真板按键会抖几下。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '外部中断',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        muxiKey(b, u, 17);
        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>

sbit LED = P1^0;     // 灯 D201 接 P1.0（经三极管驱动）：给 1 亮
sbit KEY = P3^2;     // 按键 S17 接 INT0（P3.2），按下是 0

${DELAY}
void int0_isr(void) interrupt 0    // 外部中断 0 的服务程序
{
    EX0 = 0;          // 先关掉自己：真板上的按键按下去触点会抖动几毫秒，不关的话一次按下会进来好几次
    delay_ms(10);     // 等抖动过去
    LED = ~LED;       // 每按一次，灯翻转一次
    while (KEY == 0); // 等松手
    delay_ms(10);     // 松手的那一下也会抖，再等一下
    IE0 = 0;          // 关着的这段时间里抖动攒下的中断标记要清掉，不然一开中断马上又进来一次
    EX0 = 1;          // 重新允许外部中断
}

void main(void)
{
    P1 = 0x01;   // D201 先亮（给 1 亮），其余 7 个灯关掉
    IT0 = 1;     // INT0 用下降沿触发：按下那一下算一次
    EX0 = 1;     // 允许外部中断 0
    EA = 1;      // 打开中断总开关
    while (1);   // 主程序什么都不用做
}
`),
    },
  },
  {
    id: 'key-debounce',
    name: '按键消抖（按一下翻转）',
    desc: '按一下 S17，D201 翻转一次。主循环里查按键。按下后等 10ms 再读一次确认，再等松手。真板按键触点会抖 5~10 毫秒。不消抖，一次按下会被当成好几次。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '按键消抖',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = muxiMcu(b);
        muxiLedChain(b, u);
        muxiKey(b, u, 17);
        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>

sbit KEY = P3^2;    // 按键 S17 接 P3.2，另一头接地：按下是 0，松开是 1
sbit LED = P1^0;    // 灯 D201 接 P1.0（经三极管驱动）：给 1 亮

${DELAY}
/* ── 为什么要消抖 ────────────────────────────
   按键里的金属触点闭合、断开的一瞬间会「哆嗦」5~10 毫秒：
   一会通、一会断。不处理的话，一次按下会被读成好几次，灯就乱翻。
   办法：查到按下以后先等 10ms（躲过抖动最厉害的那阵子），再读一次——
   还是 0 才算真的按下；松手的那一下也会抖，等它过去再回去查。 ──*/
void main(void)
{
    P1 = 0x00;              // 上电 8 个灯全灭（给 1 亮）
    while (1)
    {
        if (KEY == 0)              // 查到按下（可能是真按下，也可能正在抖）
        {
            delay_ms(10);          // 等 10ms，躲过触点刚闭合时抖动的那阵子
            if (KEY == 0)          // 抖动过去再读一次：还是 0 才算真的按下
            {
                LED = ~LED;        // 按一下翻转一次：亮变灭、灭变亮
                while (KEY == 0)   // 等松手：不然按住的那段时间会被反复当成新按键
                    ;
                delay_ms(10);      // 松手那一下也会抖，等它过去再回头查
            }
        }
    }
}
`),
    },
  },
  {
    id: 'uart',
    name: '串口通信（和电脑对话）',
    desc: '单片机往电脑发「Hello」，波特率 9600。运行以后画布上没有动静。字在窗口底部的「串口终端」页签里。在下面打一行字，按回车，它把你打的整行回给你。',
    project: {
      name: '串口通信',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = mcu(b, 320, 80);
        const p30 = P(u, 3, 0);
        const usb = b.place('uart', 'txd', p30.x - 140, p30.y, undefined, 'USB1');
        // 模块的脚都在它外框的左边缘上，自动走线会向右横穿整个模块的身体。
        // TXD 从上方绕（竖线走在 156，横线走在模块上沿之上 228），RXD 从下方绕
        // （竖线 164、横线走在模块下沿之下 324），两根线都在模块与单片机之间
        // 300..320 的空档里落进各自的脚。
        b.wireVia(usb, 'txd', u, 'P30', [[156, b.pin(usb, 'txd').y], [156, 228], [308, 228], [308, b.pin(u, 'P30').y]]);
        b.wireVia(usb, 'rxd', u, 'P31', [[164, b.pin(usb, 'rxd').y], [164, 324], [308, 324], [308, b.pin(u, 'P31').y]]);
        const gp = b.pin(usb, 'gnd');
        const g = b.gndAt(gp.x - 40, gp.y + 36);
        // 最后一个拐点要对齐地符号的引脚（引脚在外框左上角右边 20px），写 g.x（外框角）尾段就是斜的
        b.wireVia(usb, 'gnd', g, 'gnd', [[172, gp.y], [172, 330], [b.pin(g, 'gnd').x, 330]]);
        return b.doc();
      })(),
      source: `#include <reg52.h>

#define LINE_MAX 32            // 一行最多存 31 个字，最后一个留给字符串结尾的 0

unsigned char line[LINE_MAX];  // 收到的字先攒在这里
unsigned char n = 0;           // 已经攒了几个

void uart_init(void)          // 波特率 9600（晶振必须是 11.0592MHz）
{
    TMOD = 0x20;             // T1 用方式 2：8 位自动重装（专门给串口产生波特率）
    TH1 = 0xFD;              // 9600 波特率的重装值
    TL1 = 0xFD;
    TR1 = 1;                 // 启动 T1
    SCON = 0x50;             // 0101 0000：方式 1（8 位 UART），允许接收
}

void send_byte(unsigned char c)
{
    SBUF = c;                // 把一个字节放进发送缓冲，硬件会一位一位发出去
    while (!TI);             // 等它发完（发完硬件会把 TI 置 1）
    TI = 0;                  // TI 不会自动清零，要软件清
}

void send_string(unsigned char *s)
{
    while (*s)
        send_byte(*s++);
}

void reply(void)              // 把攒好的一行回给电脑，然后清空
{
    line[n] = 0;              // 字符串要以 0 结尾
    send_string("You typed: ");
    send_string(line);
    send_string("\\r\\n");
    n = 0;
}

void main(void)
{
    unsigned char c;
    uart_init();
    send_string("Hello from STC89C52!\\r\\n");
    while (1)
    {
        if (RI)             // 收到一个字节（硬件把 RI 置 1）
        {
            RI = 0;         // RI 也要软件清零
            c = SBUF;       // 取出收到的字节
            if (c == '\\r' || c == '\\n')   // 回车或换行：一行打完了
            {
                if (n > 0)  // 这一行有字才回
                    reply();
                // 回车换行是两个字节（\\r 后面跟一个 \\n）。第二个来的时候这一行已经回过了，不用再回
            }
            else
            {
                line[n] = c;            // 先攒着，不急着回
                n++;
                if (n >= LINE_MAX - 1)  // 攒满了也当一行
                    reply();
            }
        }
    }
}
`,
    },
  },
  {
    id: 'buzzer',
    name: '蜂鸣器（滴 — 滴 —）',
    desc: '板上的无源蜂鸣器接 P3.5。经 R401（1kΩ）和 Q401 驱动。无源蜂鸣器要方波才响，2~4kHz 都行。程序用 T0 中断发约 2.7kHz 的方波。响 0.2 秒，停 0.6 秒。P3.5 到 R401 之间是跳线帽 J2，真板上要插着才有声。',
    boardPrep: '跳线帽 J2 要插着',
    project: {
      name: '蜂鸣器',
      clockHz: CLOCK,
      model: 'small',
      circuit: buzzerCircuit(),
      source: withDelay(`#include <reg52.h>

sbit BEEP = P3^5;    // 无源蜂鸣器经 R401（1kΩ）、Q401（PNP）接在 P3.5：给 0 导通、给 1 截止
                     // 注意：P3.5 到 R401 之间板上有跳线帽 J2（电路里那根线），不插就没声

unsigned char toneH = 0;   // 现在的半周期重装值（高、低字节）；0 0 = 定时器放慢，不发声
unsigned char toneL = 0;
unsigned int left = 0;     // 还剩几个半周期要响；0 = 休止

// T0 中断：装好重装值再翻转一次 P3.5，翻两次正好一个方波周期；休止时把 P3.5 摁在 1（PNP 截止）
void timer0_isr(void) interrupt 1
{
    TH0 = toneH;
    TL0 = toneL;
    if (left == 0)
        BEEP = 1;
    else
    {
        BEEP = ~BEEP;     // 翻一次 = 半个周期
        left--;           // 数着半周期，数完这声就唱完了
    }
}

${DELAY}
void main(void)
{
    TMOD = 0x01;      // T0 方式 1：16 位定时器
    ET0 = 1;          // 允许 T0 中断
    EA = 1;           // 中断总开关
    TR0 = 1;          // 启动定时器
    while (1)
    {
        toneH = 0xFF;         // 半周期 ≈ 171 个机器周期（11059200/24/2700）→ 约 2.7kHz
        toneL = 0x5F;         // 重装值 = 65536 - 171 + 10（补进中断的开销）= 65375 = 0xFF5F
        left = 1078;          // 要响的半周期个数：1078 × 0.186ms ≈ 0.2 秒
        while (left);         // 等中断把半周期数完（数的时候 P3.5 一直在翻，就是方波）
        toneH = 0;            // 休止：定时器放慢（65536 个周期才进一次中断），不再打搅延时
        toneL = 0;
        delay_ms(600);        // 停 0.6 秒，接着再响
    }
}
`),
    },
  },
  {
    id: 'servo',
    name: '舵机来回扫',
    offboard: true,
    desc: '定时器产生 PWM。舵机在 0°~180° 之间一格格转。选中舵机，右上角「运行情况」里有它的角度。舵机不在教学板上，烧进真板要自己外接。',
    project: {
      name: '舵机',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = mcu(b, 360, 120);
        const p10 = P(u, 1, 0);
        const sv = b.place('servo', 'signal', p10.x - 140, p10.y);
        // 信号线从舵机上方绕过去（舵机的三个脚都在它外框左边缘，自动走线会
        // 向右横穿舵机的身体）；竖线走在 204，横线走在舵机上沿之上 116，
        // 在舵机与单片机之间 330..360 的空档里落进 P1.0
        b.wireVia(sv, 'signal', u, 'P10', [[204, b.pin(sv, 'signal').y], [204, 116], [340, 116], [340, b.pin(u, 'P10').y]]);
        const vp = b.pin(sv, 'vcc');
        const gp = b.pin(sv, 'gnd');
        // 电源符号挪到舵机左上（引脚 (170,119)），正极线从左边平着进；
        // 地符号挪到舵机左下（引脚 (170,221)），负极线出来先左后向下
        const v = b.vccAt(170, 119);
        b.wireVia(v, 'vcc', sv, 'vcc', [[170, vp.y]]);
        const g = b.gndAt(170, 221);
        // 拐点先经过地符号引脚的高度（g.y）、再抬到舵机引脚的高度（gp.y）：顺序写反两头都是斜段
        b.wireVia(g, 'gnd', sv, 'gnd', [[196, g.y], [196, gp.y]]);
        return b.doc();
      })(),
      source: `#include <reg52.h>

sbit PWM = P1^0;          // 舵机的信号线

unsigned char tick = 0;   // 0~39：每格 0.5ms，40 格 = 20ms 一个周期
unsigned char width = 3;  // 高电平占几格：1=0.5ms(0°) 3=1.5ms(90°) 5=2.5ms(180°)
unsigned char step = 0;
unsigned int  count = 0;

void timer0_isr(void) interrupt 1     // 每 0.5ms 进来一次
{
    TH0 = 0xFE;      // 0.5ms @ 11.0592MHz → 65536 - 461 = 65075 = 0xFE33：高 8 位放 TH0
    TL0 = 0x33;      // 低 8 位放 TL0（进中断有几微秒延迟，实测每格约 0.51ms、周期约 20.5ms）
    tick++;
    if (tick >= 40)
    {
        tick = 0;
        count++;
        if (count >= 50)              // 每 50 个周期（1 秒）换一个角度
        {
            count = 0;
            if (step == 0) { width++; if (width >= 5) step = 1; }
            else        { width--; if (width <= 1) step = 0; }
        }
    }
    PWM = (tick < width);             // 前 width 格给高电平，其余给低电平
}

void main(void)
{
    TMOD = 0x01;
    TH0 = 0xFE;
    TL0 = 0x33;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
    while (1);
}
`,
    },
  },
  {
    id: 'stepper',
    name: '步进电机转动',
    offboard: true,
    desc: '28BYJ-48 四相八拍时序，P2.0~P2.3 控制四根线。步进电机不在教学板上，烧进真板要自己外接。',
    project: {
      name: '步进电机',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = mcu(b, 220, 100);
        const p20 = N(u, 2, 0);
        const st = b.place('stepper28byj48', 'in1', p20.x + 120, p20.y);
        for (let i = 0; i < 4; i++) b.wire(st, `in${i + 1}`, u, `P2${i}`);
        const vp = b.pin(st, 'vcc');
        const gp = b.pin(st, 'gnd');
        const v = b.vccAt(vp.x + 80, vp.y);
        const g = b.gndAt(gp.x + 80, gp.y);
        b.wire(v, 'vcc', st, 'vcc');
        b.wire(g, 'gnd', st, 'gnd');
        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>

// 四相八拍时序表：每一位对应一根控制线（P2.0~P2.3）
unsigned char code SEQ[8] = {0x01, 0x03, 0x02, 0x06, 0x04, 0x0C, 0x08, 0x09};

${DELAY}
void main(void)
{
    unsigned char i = 0;
    while (1)
    {
        P2 = (P2 & 0xF0) | SEQ[i];   // 只改低 4 位，别的高位不动
        i = (i + 1) & 0x07;          // 0→1→…→7→0 循环
        delay_ms(3);                 // 每拍停 3ms
    }
}
`),
    },
  },
];
