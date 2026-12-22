/**
 * 基础板综合例程 · 按键与蜂鸣器类（Q34，对照课程 10 / 15 / 19 / 20 章）。
 * 接线全部照 work\BOARD\muxi-spec.md 的木西 MX-MCS51-JCB V1.0 教学板
 * （公共搭板见 muxi.ts / muxi-io.ts / seg4.ts；q29-examples.test.ts 守卫导线横平竖直）。
 *  - key-state-toggle  按键单击改变状态（两盏灯各自翻转）——「按键消抖」的进阶（10 章 10.01）
 *  - key-two-flow      双按键控制流水灯（S17 启停、S18 换快中慢档）（10 章 10.03）
 *  - keypad-calc       简易计算器（4×4 矩阵键盘 + 板载四位数码管）（15 章）
 *  - buzzer-song       蜂鸣器播放音乐（小星星第一句，音名表 + T0 变频）（19 章 19.03）
 *  - synth-piano       简易电子琴（S17~S20 各一个音，按着响松开停）（20 章）
 *
 * 电子琴的摆位注记：木西板上 P3.5 同时是蜂鸣器的脚（经跳线帽 J2）和 S20 的脚之一
 * （跳线帽 J1 可选 P3.5 或 P0.5）。要蜂鸣器和四个键同画一张电路，键就不能再挤在
 * 板上默认的键位区（x 460~660 和 R401/Q401 重叠）——所以电子琴把蜂鸣器那一串
 * （R401 → Q401 → BZ401）原样平移到左上角的空地（muxiLedChain 不在这个例程里，
 * 那片是空的），四颗键用回 muxi-io.ts 的默认摆位；S20 的信号从 P3.5 改走 P0.5
 * （电路里 S20—P0.5 那根线 = 板上的 J1，插到 P0.5 一侧），P3.5—R401 那根长线 = J2。
 * 平移是刚体的：元件间相对位置、连线几何和 muxi-io.ts 里验证过的完全一致。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, withDelay } from '../shared';
import { muxiLedChain, muxiMcu } from '../muxi';
import { muxiBuzzer, muxiKey } from '../muxi-io';
import { muxiSeg4 } from '../seg4';

// ───────────────────────── 电路 ─────────────────────────

/** 例程 1 / 2 共用：木西公共搭板（8 路驱动 + 8 灯 + SW1）+ 独立按键 S17、S18 */
function twoKeysCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiLedChain(b, u);
  muxiKey(b, u, 17);
  muxiKey(b, u, 18);
  return b.doc();
}

/** 例程 3 计算器：板载数码管块（P0 的竖道/横道挪开让给 P2 的 8 根键盘线）+ 键盘 KP1。
 *  键盘接线照 keypad.ts 验证过的同一套走法：列 c1~c4 ← P2.7~P2.4（程序逐根拉低）、
 *  行 r1~r4 ← P2.0~P2.3（程序读入）。 */
function calcCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiSeg4(b, u, { laneX0: 1328, laneY0: 902 });
  const kp = b.add('keypad4x4', 760, 630, undefined, 'KP1');

  // 列线（程序逐根拉低）：c1 ← P2.7 … c4 ← P2.4。竖道越靠左的接越靠上的列脚，
  // 在键盘右边拐上去进脚：最上面的列离键盘最远
  for (let i = 0; i < 4; i++) {
    const bit = 7 - i;
    const laneX = 1232 + 12 * i;
    const laneY = 806 + 12 * i;
    const turnX = 968 - 14 * i;
    const pin = `c${i + 1}`;
    const py = b.pin(u, `P2${bit}`).y;
    const ty = b.pin(kp, pin).y;
    b.wireVia(u, `P2${bit}`, kp, pin, [
      [laneX, py],
      [laneX, laneY],
      [turnX, laneY],
      [turnX, ty],
    ]);
  }

  // 行线（程序读入）：r1 ← P2.0 … r4 ← P2.3。横道在列线下面四条，从键盘底下
  // 穿过去、在键盘左边拐上去进脚：最左的拐点给 r1（它的竖道最长）
  for (let i = 0; i < 4; i++) {
    const bit = i;
    const laneX = 1316 - 12 * i;
    const laneY = 890 - 12 * i;
    const turnX = 710 + 14 * i;
    const pin = `r${i + 1}`;
    const py = b.pin(u, `P2${bit}`).y;
    const ty = b.pin(kp, pin).y;
    b.wireVia(u, `P2${bit}`, kp, pin, [
      [laneX, py],
      [laneX, laneY],
      [turnX, laneY],
      [turnX, ty],
    ]);
  }

  return b.doc();
}

/** 例程 4 音乐：木西公共搭板上的无源蜂鸣器（P3.5 → R401 → Q401 → BZ401 → GND） */
function songCircuit(): CircuitDoc {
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

/**
 * 例程 5 电子琴的蜂鸣器串：照 muxi-io.ts 的 muxiBuzzer 原样平移（dy −540），
 * 从键位区挪到左上角的空地（那片在带灯的例程里是驱动 + 灯的地盘，本例程没有灯）。
 * J2 那根线改为从 R401.b 出发沿 y 140 往右、再沿单片机左缘外 x 1060 下去进 P3.5——
 * 这一路不穿任何元件、不与别的线交叉（蜂鸣器串上方整片是空的）。
 */
function pianoBuzzer(b: CircuitBuilder, u: PartInst): void {
  const resistor = b.add('resistor', 560, 120, { resistance: 10000 }, 'R401');
  // P3.5 → R401.b 这根线就是板上的跳线帽 J2（要插着蜂鸣器才有声）
  b.wireVia(u, 'P35', resistor, 'b', [
    [b.pin(u, 'P35').x - 20, b.pin(u, 'P35').y],
    [b.pin(u, 'P35').x - 20, 140],
  ]);
  // Q401：PNP，beta 默认 100；左右 + 上下都镜像。镜像后的引脚位置（照 muxi-io.ts
  // 那份平移 dy −540）：b→(520,140)、c→(470,162)、e→(470,118)。
  // b.pin() 不含 flip，翻转过的引脚坐标直接写平移后的数（和 muxi-io.ts 同一套写法）
  const transistor = b.add('pnp', 460, 108, undefined, 'Q401');
  transistor.flip = { h: true, v: true };
  b.wire(resistor, 'a', transistor, 'b'); // (560,140)→(520,140) 同一高度直连
  // 发射极向上挂 VCC
  const vcc = b.vccAt(455, 82);
  b.wireVia(transistor, 'e', vcc, 'vcc', [
    [470, 96],
    [455, 96],
  ]);
  // 集电极从下面绕过去进蜂鸣器 +
  const buzzer = b.add('buzzer_passive', 390, 86, undefined, 'BZ401');
  buzzer.flip = { h: true }; // 镜像后：+→(435,150)、−→(405,150)
  b.wireVia(transistor, 'c', buzzer, '+', [
    [470, 200],
    [435, 200],
  ]);
  // − 直接落进正下方的地符号
  const gnd = b.gndAt(405, 184);
  b.wire(buzzer, '-', gnd, 'gnd');
}

/** 例程 5 电子琴：单片机 + 平移到左上角的蜂鸣器串 + 四颗独立键（muxi-io.ts 默认摆位）。
 *  S17=P3.2、S18=P3.3、S19=P3.4、S20=P0.5（板上 J1 插到 P0.5 一侧）。 */
function pianoCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  pianoBuzzer(b, u);
  muxiKey(b, u, 17);
  muxiKey(b, u, 18);
  muxiKey(b, u, 19);
  // S20：摆位、接地和 muxi-io.ts 的 KEY_LAYOUT[20] 一致（600,670，pin2 接地），
  // 信号不走 P3.5（那是蜂鸣器的脚）改走 P0.5：pin3 (660,680) 出来往下绕到
  // 单片机底下 y 816 的横道、从单片机右缘外 24px 上去进 P0.5——一路不穿元件、无交叉
  const s20 = b.add('button', 600, 670, undefined, 'S20');
  const p05 = b.pin(u, 'P05');
  b.wireVia(s20, '3', u, 'P05', [
    [b.pin(s20, '3').x, 816],
    [p05.x + 24, 816],
    [p05.x + 24, p05.y],
  ]);
  const g20 = b.gndAt(b.pin(s20, '2').x - 20, b.pin(s20, '2').y + 24);
  b.wireVia(s20, '2', g20, 'gnd', [
    [b.pin(s20, '2').x - 20, b.pin(s20, '2').y],
    [b.pin(s20, '2').x - 20, b.pin(g20, 'gnd').y],
  ]);
  // P0 是开漏的（写 1 不带拉）：读 P0.5 的按键要靠板上的 P0 上拉排阻——
  // 画出接 P0.5 的那一路（10kΩ 到 VCC）。不画的话松开键时 P0.5 悬空，读回来一直是 0
  const pullup = b.add('resistor', 1300, 440, { resistance: 10000 }, 'RP1');
  b.wireVia(u, 'P05', pullup, 'a', [
    [b.pin(u, 'P05').x + 30, b.pin(u, 'P05').y],
    [b.pin(u, 'P05').x + 30, b.pin(pullup, 'a').y],
  ]);
  const pv = b.vccAt(b.pin(pullup, 'b').x, b.pin(pullup, 'b').y - 34);
  b.wire(pullup, 'b', pv, 'vcc');
  const doc = b.doc();
  doc.notes = [
    {
      id: 'note-j2',
      x: 720,
      y: 96,
      text: 'P3.5—R401 这根线 = 板上的跳线帽 J2，要插着蜂鸣器才响',
    },
    {
      id: 'note-j1',
      x: 640,
      y: 824,
      text: 'S20—P0.5 这根线 = 板上的跳线帽 J1：插到 P0.5 一侧，S20 才不和蜂鸣器抢脚',
    },
    {
      id: 'note-rp',
      x: 1180,
      y: 366,
      text: 'P0.5 的上拉 10kΩ（板上 P0 上拉排阻里接 P0.5 的那一路）：读按键靠它',
    },
  ];
  return doc;
}

// ───────────────────────── 例程 ─────────────────────────

export const SYNTH_KEY_EXAMPLES: Example[] = [
  {
    id: 'key-state-toggle',
    name: '按键单击改变状态（两盏灯各自翻转）',
    desc: 'S17 按一下，D201 翻一下，再按翻回来。S18 同样管 D202。两盏灯各自记住状态。消抖同「按键消抖」，等 10ms 再读一次确认，等松手。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '按键单击改变状态',
      clockHz: CLOCK,
      model: 'small',
      circuit: twoKeysCircuit(),
      source: withDelay(`#include <reg52.h>

sbit KEY1 = P3^2;    // 按键 S17，另一头接地：按下是 0
sbit KEY2 = P3^3;    // 按键 S18
sbit LED1 = P1^0;    // 灯 D201（经三极管驱动）：给 1 亮
sbit LED2 = P1^1;    // 灯 D202

${DELAY}
/* ── 和「按键消抖（按一下翻转）」的区别 ──────────
   那边一个键翻一盏灯；这里两个键各管各的灯：
   S17 只翻 D201，S18 只翻 D202，各自记住自己的状态。
   两个键的查法一模一样：查到按下先等 10ms 再读一次
   确认（消抖），等松手以后再回头查下一个。 ──────*/
void main(void)
{
    P1 = 0x00;              // 上电两盏灯都灭（给 1 亮）
    while (1)
    {
        if (KEY1 == 0)              // S17：查到按下
        {
            delay_ms(10);           // 等 10ms，躲过触点刚闭合时抖动的那阵子
            if (KEY1 == 0)          // 抖动过去再读一次：还是 0 才算真的按下
            {
                LED1 = ~LED1;       // 只翻自己的灯：亮变灭、灭变亮
                while (KEY1 == 0)   // 等松手：不然按住的那段时间会被反复当成新按键
                    ;
                delay_ms(10);       // 松手那一下也会抖，等它过去
            }
        }
        if (KEY2 == 0)              // S18：同样的一套，管 D202
        {
            delay_ms(10);
            if (KEY2 == 0)
            {
                LED2 = ~LED2;
                while (KEY2 == 0)
                    ;
                delay_ms(10);
            }
        }
    }
}
`),
    },
  },
  {
    id: 'key-two-flow',
    name: '双按键控制流水灯（启停 + 快中慢）',
    desc: 'S17 按一下流水开始，再按一下停。S18 按一下换档位。快 0.15 秒、中 0.3 秒、慢 0.6 秒，轮流来。换的档下一步就生效。速度由档位表 SPEED 定。消抖等 15ms 再读一次确认，等松手。上真板前把 SW1 拨到 ON。',
    boardPrep: '板上拨码开关 SW1 全部拨到 ON',
    project: {
      name: '双按键流水灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: twoKeysCircuit(),
      source: withDelay(`#include <reg52.h>
#include <intrins.h>    // _crol_（循环左移）在这里

sbit KEY_RUN = P3^2;     // S17：启停
sbit KEY_SPD = P3^3;     // S18：换档

// 档位表：每档流水一步停多少毫秒。想改快慢改这张表就行
// （要用 unsigned int：300、600 装不进 unsigned char，装了会回绕成 44、88），
// delay_ms 也会照 unsigned int 收
unsigned int code SPEED[3] = {150, 300, 600};

${DELAY}
void main(void)
{
    unsigned char run = 1;      // 1 = 在流水，0 = 停
    unsigned char gear = 0;     // 0=快 1=中 2=慢，按一下 S18 往下换
    unsigned char k = 0x01;     // 亮的位置（0000 0001 = D201，板上的灯给 1 亮）

    P1 = k;
    while (1)
    {
        if (KEY_RUN == 0)               // S17 按一下：流水 <-> 停
        {
            delay_ms(15);               // 消抖：等触点稳下来再确认
            if (KEY_RUN == 0)
            {
                run = !run;
                while (KEY_RUN == 0)    // 等松手
                    ;
                delay_ms(15);           // 松手那一下也会抖
            }
        }
        if (KEY_SPD == 0)               // S18 按一下：快 -> 中 -> 慢 -> 快
        {
            delay_ms(15);
            if (KEY_SPD == 0)
            {
                gear++;
                if (gear > 2)
                    gear = 0;
                while (KEY_SPD == 0)
                    ;
                delay_ms(15);
            }
        }
        if (run)
        {
            P1 = k;                 // 点亮当前位置
            k = _crol_(k, 1);       // 下一步挪一位：D201 -> D202 -> ... -> D208 -> D201
            delay_ms(SPEED[gear]);  // 停多久由档位定：这就是「换档变速」
        }
        else
        {
            P1 = 0x00;              // 停着：8 个灯全灭
            delay_ms(10);           // 别睡死：快点回头查按键
        }
    }
}
`),
    },
  },
  {
    id: 'keypad-calc',
    name: '简易计算器（矩阵键盘 + 数码管）',
    desc: '4×4 矩阵键盘当计算器按键。1 2 3 A 加，4 5 6 B 减，7 8 9 C 乘，* 清零，# 等号，D 除。数字从右输起，最多四位。按运算符记前一个数，按 # 出结果，整数运算。减出负数，最左位点小数点当负号。除 0 显示「----」。超四位只看末四位。上真板前把 SW1 全拨 OFF。',
    boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
    project: {
      name: '简易计算器',
      clockHz: CLOCK,
      model: 'small',
      circuit: calcCircuit(),
      source: withDelay(`#include <reg52.h>

/* ── 键位表：板上键帽没印字，键值本来就是程序定的 ──
   键盘 4 行 4 列：列线 c1~c4 接 P2.7~P2.4（程序逐根拉低），
   行线 r1~r4 接 P2.0~P2.3（程序读入）。本例把 16 个键当计算器用：
       1  2  3  A        A = 加
       4  5  6  B        B = 减
       7  8  9  C        C = 乘
       *  0  #  D        * = 清零   # = 等号   D = 除
   ──────────────────────────────────────────── */
unsigned char code KEY_MAP[16] = {
    '1', '2', '3', 'A',
    '4', '5', '6', 'B',
    '7', '8', '9', 'C',
    '*', '0', '#', 'D'
};

// 逐根拉低列线的编码：0x7F = 只有 P2.7 是 0（列 c1），0xBF = c2，0xDF = c3，0xEF = c4
unsigned char code COL_LOW[4] = {0x7F, 0xBF, 0xDF, 0xEF};

// 共阴段码：0~9；第 10 个是「-」（0x40），第 11 个是全灭（0x00）
unsigned char code SEG[12] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F,
    0x40, 0x00
};

// 位选码：位 1~4 的公共端接 P0.3~P0.0，共阴管给 0 选通（位 1 最左、位 4 最右）
unsigned char code WEI[4] = {0xF7, 0xFB, 0xFD, 0xFE};

unsigned char DISP[4];       // 四位各要点的段码（扫描程序从这取）

unsigned long acc = 0;       // 记下的前一个数
unsigned int  cur = 0;       // 正在输入的数
unsigned char op = 0;        // 运算符（A~D 的键名）；0 = 还没按过
unsigned char fresh = 1;     // 刚按过运算符/等号/清零：再按数字要从头输

${DELAY}

// 把 v 送到四位数码管：右边对齐，高位的 0 不点；neg = 1 时最左一位点上
// 小数点当负号（减出负数用）
void show(unsigned long v, unsigned char neg)
{
    unsigned char buf[4];
    unsigned char i;
    buf[0] = v / 1000;
    buf[1] = v / 100 % 10;
    buf[2] = v / 10 % 10;
    buf[3] = v % 10;
    i = 0;
    while (i < 3 && buf[i] == 0)    // 高位的 0 熄灭（个位的 0 要留着）
    {
        buf[i] = 11;                // 11 = 全灭那格段码
        i++;
    }
    for (i = 0; i < 4; i++)
        DISP[i] = SEG[buf[i]];
    if (neg)
        DISP[0] |= 0x80;            // 小数点段（dp）当负号
}

// 动态扫描一圈：四位轮流亮 2ms（一圈约 8ms）。段 P1 给 1 亮，位 P0 给 0 选通
void scan_once(void)
{
    unsigned char i;
    for (i = 0; i < 4; i++)
    {
        P0 = 0xFF;          // 换位前先全灭，防止上一位的数字留下影子
        P1 = DISP[i];
        P0 = WEI[i];
        delay_ms(2);
    }
    P0 = 0xFF;
}

// 扫一遍键盘，回键名在 KEY_MAP 里的位置；没按到回 0xFF
unsigned char read_key(void)
{
    unsigned char col, row;
    for (col = 0; col < 4; col++)
    {
        P2 = COL_LOW[col];              // 轮到这一列：拉低；行线保持 1 准备读
        if ((P2 & 0x0F) != 0x0F)        // 行线里有 0：这一列上有键按着
        {
            delay_ms(12);               // 消抖：等触点稳下来
            P2 = COL_LOW[col];          // 重新拉低这一列，再读一次确认
            if ((P2 & 0x0F) != 0x0F)
            {
                for (row = 0; row < 4; row++)
                    if ((P2 & (1 << row)) == 0)   // 0x01=r1 0x02=r2 0x04=r3 0x08=r4
                        return row * 4 + col;
            }
        }
    }
    return 0xFF;
}

// 还有没有键按着（四列挨个拉低看一遍）：等松手的时候用
unsigned char any_key(void)
{
    unsigned char col;
    for (col = 0; col < 4; col++)
    {
        P2 = COL_LOW[col];
        if ((P2 & 0x0F) != 0x0F)
            return 1;
    }
    return 0;
}

long calc(void)      // 算 acc (op) cur。op 里存的是键名（A/B/C/D），除 0 在调用前挡掉了
{
    long r = 0;
    if (op == 'A') r = (long)acc + (long)cur;       // A = 加
    if (op == 'B') r = (long)acc - (long)cur;       // B = 减
    if (op == 'C') r = (long)acc * (long)cur;       // C = 乘
    if (op == 'D')
    {
        if (cur == 0) r = 0;
        else          r = (long)acc / (long)cur;   // D = 除
    }
    return r;
}

// 处理一个键（k = KEY_MAP 里的字符）
void on_key(unsigned char k)
{
    long r;         // 要用 long：减出负数时靠它认出「r < 0」（换成 unsigned long 负数会变成大正数）
    if (k >= '0' && k <= '9')       // 数字：接在正在输的数后面
    {
        if (fresh)
        {
            cur = 0;                // 刚按过运算符/等号：从头输一个新数
            fresh = 0;
        }
        if (cur <= 999)             // 超过四位就不接了（最多 9999）
            cur = cur * 10 + (k - '0');
        show(cur, 0);
        return;
    }
    if (k == '*')                   // 清零
    {
        acc = 0;
        cur = 0;
        op = 0;
        fresh = 1;
        show(0, 0);
        return;
    }
    if (k == '#')                   // 等号：算出来显示
    {
        if (op == 0)
            return;
        if (op == 'D' && cur == 0)
        {
            DISP[0] = 0x40;         // 除 0：四位都显示「-」
            DISP[1] = 0x40;
            DISP[2] = 0x40;
            DISP[3] = 0x40;
        }
        else
        {
            r = calc();
            if (r < 0)                     // 减出负数：显示绝对值，最左一位点负号
                show((unsigned long)(-r), 1);
            else
                show(r % 10000, 0);        // 结果超过四位只看末四位
        }
        acc = 0;
        cur = 0;
        op = 0;
        fresh = 1;
        return;
    }
    // 剩下 A B C D：运算符
    if (op != 0 && fresh == 0)      // 连着按运算符：先把上一步算掉（3 A 4 B 就是先算 3+4）
        acc = calc();
    else
        acc = cur;
    op = k;
    fresh = 1;
    show(acc % 10000, 0);           // 显示已经输入的数
}

void main(void)
{
    unsigned char k;
    P1 = 0x00;          // 段全关（段和灯共用 P1 这套驱动）
    P0 = 0xFF;          // 四位都不选通
    show(0, 0);         // 开机显示 0
    while (1)
    {
        k = read_key();
        if (k != 0xFF)
        {
            on_key(KEY_MAP[k]);
            while (any_key())       // 等松手；等着的时候接着扫显示，别把数码管晾灭
                scan_once();
            delay_ms(10);           // 松手那一下也会抖，等它过去
        }
        else
        {
            scan_once();            // 没键也一直扫，数码管才能一直亮着
        }
    }
}
`),
    },
  },
  {
    id: 'buzzer-song',
    name: '蜂鸣器播放音乐（小星星）',
    desc: 'T0 中断在 P3.5 上翻方波。重装值定音高，C5~B5 约 523~988Hz。NOTE 唱哪个音，1~7 = do~si，0 = 休止。BEAT 每个音几拍，一拍 400ms。想换歌就改这两张表。蜂鸣器 2~4kHz 左右最响。P3.5 到 R401 之间是跳线帽 J2，要插着。',
    boardPrep: '跳线帽 J2 要插着',
    project: {
      name: '蜂鸣器播放音乐',
      clockHz: CLOCK,
      model: 'small',
      circuit: songCircuit(),
      source: withDelay(`#include <reg52.h>

sbit BEEP = P3^5;    // 无源蜂鸣器经 R401（1kΩ）、Q401（PNP）接在 P3.5
                     // P3.5—R401 之间是跳线帽 J2，要插着蜂鸣器才响

/* ── 曲谱表：1~7 = do re mi fa sol la si（C 调，从 C5 唱起），0 = 休止 ──
   想换一首歌：改 NOTE（唱哪些音）和 BEAT（每个音几拍，一拍 = 400ms），
   程序一个字不用动。下面是小星星的第一句：
   do do sol sol la la sol— fa fa mi mi re re do—                  */
unsigned char code NOTE[14] = {1, 1, 5, 5, 6, 6, 5, 4, 4, 3, 3, 2, 2, 1};
unsigned char code BEAT[14] = {1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 2};

/* ── T0 重装值表（高、低字节）：半周期 = 11059200/24/频率 个机器周期，
   补 10 个进中断的开销。do 523 / re 587 / mi 659 / fa 698 / sol 784 /
   la 880 / si 988 Hz；第 0 组 0 0 = 不发声（定时器放慢，休止用）。
   想整体升八度：表里每个数减半（最短的 si 半周期 233 个机器周期，装得下）。 ──*/
unsigned char code HI[8] = {0x00, 0xFC, 0xFC, 0xFD, 0xFD, 0xFD, 0xFD, 0xFE};
unsigned char code LO[8] = {0x00, 0x99, 0xF9, 0x4F, 0x76, 0xBE, 0xFE, 0x37};

unsigned char toneH = 0;     // 现在这个音的重装值（0 0 = 休止）
unsigned char toneL = 0;

// T0 中断：装好重装值再翻转一次 P3.5，翻两次正好一个方波周期；
// 休止时把 P3.5 摁在 1（PNP 截止，不响）
void timer0_isr(void) interrupt 1
{
    TH0 = toneH;
    TL0 = toneL;
    if (toneH == 0 && toneL == 0)
        BEEP = 1;
    else
        BEEP = ~BEEP;
}

#define BEAT_MS 400      // 一拍 400ms（每分钟 150 拍）

${DELAY}
void main(void)
{
    unsigned char i;
    TMOD = 0x01;        // T0 方式 1：16 位定时器
    ET0 = 1;            // 允许 T0 中断
    EA = 1;             // 中断总开关
    TR0 = 1;            // 启动定时器
    while (1)
    {
        for (i = 0; i < 14; i++)
        {
            toneH = HI[NOTE[i]];         // 把这个音的重装值装进全局，
            toneL = LO[NOTE[i]];         // 中断里照它在 P3.5 上翻方波
            delay_ms(BEAT_MS * BEAT[i]); // 这个音唱几拍：响的频率由中断管，
                                         // 主循环只管拍子，两件事互不打架
        }
        toneH = 0;          // 唱完歇一秒再从头来
        toneL = 0;
        delay_ms(1000);
    }
}
`),
    },
  },
  {
    id: 'synth-piano',
    name: '简易电子琴（四个键四个音）',
    desc: 'S17 = do、S18 = re、S19 = mi、S20 = fa。按着哪个键就响哪个音，松开就停。查到按下先消抖，12ms 后再读一次确认。跳线帽 J2 要插着才有声。S20 默认接 P3.5，和蜂鸣器抢脚。J1 要插到 P0.5 一侧，就是 S20 到 P0.5 那根线。',
    boardPrep: '跳线帽 J2 要插着。跳线帽 J1 插到 P0.5 一侧，S20 走 P0.5，不和蜂鸣器抢 P3.5。',
    project: {
      name: '简易电子琴',
      clockHz: CLOCK,
      model: 'small',
      circuit: pianoCircuit(),
      source: withDelay(`#include <reg52.h>

sbit BEEP   = P3^5;    // 蜂鸣器（跳线帽 J2 要插着）
sbit KEY_DO = P3^2;    // S17 = do
sbit KEY_RE = P3^3;    // S18 = re
sbit KEY_MI = P3^4;    // S19 = mi
sbit KEY_FA = P0^5;    // S20 = fa。板上 S20 默认接 P3.5（蜂鸣器的脚），
                       // 要把跳线帽 J1 插到 P0.5 这一侧；电路里 S20—P0.5
                       // 这根线就是 J1。P0 想当输入用要先写 1

// 四个音的 T0 重装值（半周期机器周期数，补 10 个进中断的开销）：
// do 523 / re 587 / mi 659 / fa 698 Hz。按着哪个键就装哪一组
unsigned char code HI[4] = {0xFC, 0xFC, 0xFD, 0xFD};
unsigned char code LO[4] = {0x99, 0xF9, 0x4F, 0x76};

unsigned char toneH = 0;     // 0 0 = 没有键按着：不发声
unsigned char toneL = 0;

void timer0_isr(void) interrupt 1
{
    TH0 = toneH;
    TL0 = toneL;
    if (toneH == 0 && toneL == 0)
        BEEP = 1;            // 没键按着：把脚摁在高电平（蜂鸣器不响）
    else
        BEEP = ~BEEP;        // 按着：照这个音的频率翻方波
}

// 读四个键：回键号 0~3；都没按回 4
unsigned char read_key(void)
{
    if (KEY_DO == 0) return 0;
    if (KEY_RE == 0) return 1;
    if (KEY_MI == 0) return 2;
    if (KEY_FA == 0) return 3;
    return 4;
}

${DELAY}
void main(void)
{
    unsigned char k;
    P0 = 0xFF;      // P0 当输入用之前先写 1（读 P0.5 靠这个）
    TMOD = 0x01;    // T0 方式 1：16 位定时器
    ET0 = 1;
    EA = 1;
    TR0 = 1;
    while (1)
    {
        k = read_key();
        if (k != 4)
        {
            delay_ms(12);           // 消抖：等触点稳下来
            if (read_key() == k)    // 还是同一个键：真的按下了
            {
                toneH = HI[k];      // 装上这个音：按多久响多久
                toneL = LO[k];
                while (read_key() == k)     // 松手（或换成别的键）才停
                    ;
                toneH = 0;
                toneL = 0;
                delay_ms(12);       // 松手那一下也会抖，等它过去
            }
        }
    }
}
`),
    },
  },
];
