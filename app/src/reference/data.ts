/**
 * 资料速查 · 全部内容（纯数据，不依赖 React，vitest 直接测完整性）。
 *
 * 结构：REF_SECTIONS，每节 = id + 标题 + 目录分组 + 一串内容块（RefBlock）。
 * 每节末尾有一行 tone:'src' 的「依据」小字，写清这一节拿什么核对过；
 * 凭记忆写的段落里注明「凭记忆、未在线核对」。改内容时把依据一起核对。
 *
 * 内容红线（docs/HOME.md §8）：引脚 / 寄存器 / 公式必须和本工程一致；
 * 快捷键以 app/src/help/content.ts 为准；断网可用，不引用任何网络资源。
 */
import type { WiringKind } from './wiring';
import { DIP40_ROWS } from './pinout';

export type RefBlock =
  | { type: 'p'; text: string }
  | { type: 'h'; text: string }
  | { type: 'code'; code: string; lang?: 'c' | 'text' }
  | { type: 'steps'; items: string[] }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'note'; tone: 'tip' | 'warn' | 'src'; text: string }
  | { type: 'pinout' }
  | { type: 'wiring'; kind: WiringKind }
  | { type: 'calculator' };

export interface RefSection {
  /** 稳定的英文 id（搜索跳转、网址都靠它） */
  id: string;
  title: string;
  /** 左侧目录树的分组名 */
  group: string;
  /** 全局搜索的额外关键词 */
  keywords: string[];
  blocks: RefBlock[];
}

// ─────────────────────────── ① 引脚图 ───────────────────────────

const PINS_SECTION: RefSection = {
  id: 'pins',
  title: 'STC89C52RC 引脚图',
  group: '芯片',
  keywords: ['引脚', '脚位', 'P0', 'P1', 'P2', 'P3', 'RST', 'EA', 'VCC', 'GND', 'XTAL', 'DIP-40', '晶振', '上拉'],
  blocks: [
    { type: 'p', text: '这颗芯片和元件库里的一样，电源、复位、晶振都已接好，放进画布就能写程序。鼠标停在任意一只脚上，看它的说明。' },
    { type: 'pinout' },
    { type: 'note', tone: 'tip', text: '电源类引脚（RST、XTAL1、XTAL2、EA、VCC、GND）默认藏着。在「元件参数」里勾「显示电源引脚」就能看到，还能从它对外供电。' },
    { type: 'h', text: '四个并行口 P0~P3 逐脚说明' },
    { type: 'p', text: '并行口是 4 组各 8 只引脚：P0、P1、P2、P3。可以整个口读写（P1 = 0xFE;），也可以用 sbit 单独操作一位（sbit LED = P1^0;）。没用到第二功能时，它就是普通引脚。' },
    {
      type: 'table',
      head: ['脚', '第二功能', '说明'],
      rows: [
        ['P0.0~P0.7', 'AD0~AD7', '开漏输出，写 1 时引脚悬空，要外接上拉电阻（常见 10kΩ 到 VCC）。第二功能是片外数据/地址总线，这颗芯片没有片外 RAM，用不上'],
        ['P1.0', 'T2', '8052 的定时器 2 计数输入（STC 手册写 T2/P1.0）'],
        ['P1.1', 'T2EX', '定时器 2 的控制输入（STC 手册写 T2EX/P1.1）'],
        ['P1.2~P1.7', '—', '普通输入输出，复位后全是高电平（写 0 才输出低）'],
        ['P2.0~P2.7', 'A8~A15', '用法和 P1 一样。第二功能是片外地址总线高位（用不上）'],
        ['P3.0', 'RXD', '串口接收：接 USB 转串口的 TXD（交叉接）'],
        ['P3.1', 'TXD', '串口发送：接 USB 转串口的 RXD（交叉接）'],
        ['P3.2', 'INT0', '外部中断 0 的输入，平时当普通口也行'],
        ['P3.3', 'INT1', '外部中断 1 的输入'],
        ['P3.4', 'T0', '定时器 0 的外部计数输入'],
        ['P3.5', 'T1', '定时器 1 的外部计数输入'],
        ['P3.6', 'WR', '片外存储器「写」控制（当普通口用）'],
        ['P3.7', 'RD', '片外存储器「读」控制（当普通口用）'],
      ],
    },
    { type: 'note', tone: 'warn', text: 'P0 内部没有上拉，写 1 时引脚拉不起来，直接接 LED 到地不亮。要么像 P1 那样接（LED + 电阻接 VCC），要么每根线接 10kΩ 到 VCC。P1、P2、P3 没这个问题。' },
    { type: 'h', text: '真机 DIP-40 引脚对照表' },
    { type: 'p', text: '买回来的芯片是 DIP-40 封装，40 只脚两排直插。凹口朝左、圆点在左下，从圆点旁边那一脚开始逆时针数 1~40。看网课、查资料时对的是这张表。' },
    { type: 'note', tone: 'warn', text: 'PSEN（29 脚）、ALE（30 脚）只在真机上有，仿真元件里没有这两只脚。' },
    { type: 'table', head: ['真机脚号', '名字', '干什么用'], rows: DIP40_ROWS },
    { type: 'note', tone: 'src', text: '依据：真机脚号对照过 STC 官方器件手册（STC89C52RC），引脚名照本软件元件库。' },
  ],
};

// ─────────────────────────── ② 常用寄存器 ───────────────────────────

const REGS_SECTION: RefSection = {
  id: 'regs',
  title: '常用寄存器',
  group: '芯片',
  keywords: ['寄存器', 'TMOD', 'TCON', 'SCON', 'PCON', 'IE', 'IP', 'TH0', 'TL0', 'TH1', 'TL1', 'SBUF', 'PSW', '中断', '位定义'],
  blocks: [
    { type: 'p', text: '寄存器（SFR，特殊功能寄存器）是单片机里的功能开关，每一位管一件事，往对应的位写 0 或 1。表里的「位」一列从右往左数（第 7 位在最左、第 0 位在最右），和课本画的位定义表一致。' },
    { type: 'p', text: '能位寻址的寄存器可以单独写一位（TR0 = 1;），不能的只能整字节写（TMOD = 0x01;）。TMOD、PCON 不能位寻址，其余都能。' },

    { type: 'h', text: 'TMOD（0x89）定时器方式' },
    { type: 'p', text: '给定时器 T0 / T1 选工作方式。高 4 位管 T1、低 4 位管 T0，上电全 0（方式 0）。不能位寻址，只能整字节写。' },
    {
      type: 'table',
      head: ['位', '名字（T1 半边）', '含义'],
      rows: [
        ['7', 'GATE', '门控：1 = 还要 INT1 脚是高电平才计数（实验都用 0）'],
        ['6', 'C/T', '1 = 当计数器数 T1 脚的外部脉冲，0 = 当定时器数机器周期'],
        ['5', 'M1', '方式选择高位：00 方式0（13 位）｜01 方式1（16 位）｜10 方式2（8 位自动重装）｜11 方式3（T0 才有）'],
        ['4', 'M0', '方式选择低位（和 M1 合起来看）'],
        ['3~0', '（T0 半边）', 'GATE、C/T、M1、M0 同上，管的是 T0'],
      ],
    },
    { type: 'code', lang: 'c', code: 'TMOD = 0x01;    // 0000 0001：T0 用方式 1（16 位定时器），T1 不动\nTMOD = 0x20;    // 0010 0000：T1 用方式 2（8 位自动重装，给串口当波特率发生器）' },

    { type: 'h', text: 'TCON（0x88）定时器控制' },
    { type: 'p', text: '定时器的启动开关和溢出标志，可以位寻址。TR0 = 1 启动 T0，TF0 变 1 说明 T0 数满了（溢出）。' },
    {
      type: 'table',
      head: ['位', '名字', '含义'],
      rows: [
        ['7', 'TF1', 'T1 溢出标志，数满自动变 1。进中断硬件自动清 0，查询写法要自己清'],
        ['6', 'TR1', 'T1 启动：1 = 跑，0 = 停'],
        ['5', 'TF0', 'T0 溢出标志（同 TF1）'],
        ['4', 'TR0', 'T0 启动'],
        ['3', 'IE1', '外部中断 1 的标志：INT1 脚来了有效信号变 1'],
        ['2', 'IT1', '外部中断 1 触发方式：1 = 下降沿触发（常用），0 = 低电平触发'],
        ['1', 'IE0', '外部中断 0 的标志'],
        ['0', 'IT0', '外部中断 0 触发方式'],
      ],
    },

    { type: 'h', text: 'SCON（0x98）串口控制' },
    { type: 'p', text: '串口的方式、允许接收、收发完成标志都在这里。课本最常用的写法 SCON = 0x50：方式 1（8 位 UART）+ 允许接收。' },
    {
      type: 'table',
      head: ['位', '名字', '含义'],
      rows: [
        ['7', 'SM0', '方式和 SM1 合看：00 方式0（移位寄存器）｜01 方式1（8 位 UART，波特率可变）｜10 方式2（9 位，波特率固定 fosc/64）｜11 方式3（9 位，波特率可变）'],
        ['6', 'SM1', '方式选择低位'],
        ['5', 'SM2', '多机通信使能（实验写 0）'],
        ['4', 'REN', '允许接收：要收数据必须置 1'],
        ['3', 'TB8', '方式 2/3 里要发的第 9 位'],
        ['2', 'RB8', '方式 2/3 里收到的第 9 位'],
        ['1', 'TI', '发送完成标志：发完一帧硬件置 1，不会自己清零，要软件写 TI = 0'],
        ['0', 'RI', '接收完成标志：收完一帧硬件置 1，也要软件清零'],
      ],
    },
    { type: 'note', tone: 'warn', text: 'TI / RI 不会自己变回 0。忘了清，程序永远等在 while (!TI) 里，只收到第一个字符。' },

    { type: 'h', text: 'PCON（0x87）电源控制' },
    { type: 'p', text: '实验里只用到最高位 SMOD（波特率加倍）。其余位是低功耗 / 保留功能，本软件的仿真没有建模。' },
    {
      type: 'table',
      head: ['位', '名字', '含义'],
      rows: [
        ['7', 'SMOD', '波特率加倍：方式 1/3 的波特率公式里 ×2。11.0592MHz 想要 19200 就靠它'],
        ['6~0', '—', '低功耗 / 保留位（仿真未建模，不用管）'],
      ],
    },

    { type: 'h', text: 'IE（0xA8）中断允许' },
    { type: 'p', text: '每个中断源一道开关，EA 是总开关。两道都开，中断才进得来。' },
    {
      type: 'table',
      head: ['位', '名字', '含义'],
      rows: [
        ['7', 'EA', '中断总开关：1 = 允许所有中断（还要对应的分开关也开）'],
        ['6', '—', '保留'],
        ['5', 'ET2', '允许定时器 2 中断（8052 才有 T2）'],
        ['4', 'ES', '允许串口中断'],
        ['3', 'ET1', '允许 T1 中断'],
        ['2', 'EX1', '允许外部中断 1'],
        ['1', 'ET0', '允许 T0 中断'],
        ['0', 'EX0', '允许外部中断 0'],
      ],
    },

    { type: 'h', text: 'IP（0xB8）中断优先级' },
    { type: 'p', text: '对应的位写 1 = 这个中断是高优先级，可以插队。不做嵌套实验就不用写它，上电全 0。' },
    {
      type: 'table',
      head: ['位', '名字', '含义'],
      rows: [
        ['7~6', '—', '保留'],
        ['5', 'PT2', 'T2 高优先级'],
        ['4', 'PS', '串口高优先级'],
        ['3', 'PT1', 'T1 高优先级'],
        ['2', 'PX1', '外部中断 1 高优先级'],
        ['1', 'PT0', 'T0 高优先级'],
        ['0', 'PX0', '外部中断 0 高优先级'],
      ],
    },

    { type: 'h', text: 'TH0 / TL0 / TH1 / TL1（0x8C / 0x8A / 0x8D / 0x8B）定时器初值' },
    { type: 'p', text: '定时器的计数本体，从初值开始每个机器周期加 1，加满再 +1 就溢出（TF0 / TF1 变 1）。TH 是高 8 位、TL 是低 8 位。方式 0 例外，只用 TL 的低 5 位（总共 13 位）。初值用「计算器」那一节算。' },
    {
      type: 'table',
      head: ['寄存器', '地址', '给谁用'],
      rows: [
        ['TH0 / TL0', '0x8C / 0x8A', '定时器 T0 的初值和计数'],
        ['TH1 / TL1', '0x8D / 0x8B', '定时器 T1。串口方式 1/3 时 TL1 当波特率发生器用（TH1 是重装值）'],
      ],
    },
    { type: 'code', lang: 'c', code: 'TMOD = 0x01;    // T0 方式 1\nTH0 = 0x4C;     // 50ms @ 11.0592MHz（本软件帮助中心实测值）\nTL0 = 0x00;\nTR0 = 1;        // 启动' },

    { type: 'h', text: 'SBUF（0x99）串口数据缓冲' },
    { type: 'p', text: '串口的收发窗口。往里写一个字节就开始发送，读它取到的就是刚收到的字节。发送和接收是两个缓冲，共用这个名字。' },
    { type: 'code', lang: 'c', code: 'SBUF = \'A\';      // 把 A 丢进去，硬件自己一位一位发出去\nwhile (!TI);    // 等发完（TI 变 1）\nTI = 0;         // 手动清零，下次才能再发\n// 接收那边：if (RI) { c = SBUF; RI = 0; }' },

    { type: 'h', text: 'P0 / P1 / P2 / P3（0x80 / 0x90 / 0xA0 / 0xB0）并行口' },
    { type: 'p', text: '四个口的锁存器，写它就是往引脚送电平，读它就是读引脚。复位后全是 0xFF。准双向口，当输入用之前先写 1（读按键前 P3 = 0xFF，或直接用复位值）。' },
    {
      type: 'table',
      head: ['口', '地址', '复位值', '特点'],
      rows: [
        ['P0', '0x80', '0xFF', '开漏，输出 1 要外接上拉'],
        ['P1', '0x90', '0xFF', '普通准双向口'],
        ['P2', '0xA0', '0xFF', '普通准双向口'],
        ['P3', '0xB0', '0xFF', '普通准双向口，每位带第二功能（串口 / 中断 / 定时器 / 读写控制）'],
      ],
    },

    { type: 'h', text: '其他常见寄存器（认个脸）' },
    {
      type: 'table',
      head: ['名字', '地址', '干什么用'],
      rows: [
        ['ACC（A）', '0xE0', '累加器，大多数算术都在它里面做'],
        ['B', '0xF0', '配合 A 做乘除法（MUL AB / DIV AB），平时也是普通寄存器'],
        ['SP', '0x81', '栈顶指针，复位后 0x07，一般不用动'],
        ['DPL / DPH', '0x82 / 0x83', 'DPTR 的低 / 高 8 位：访问常数表（MOVC）、16 位地址都用它'],
        ['PSW', '0xD0', '程序状态字：CY 进位、AC 辅助进位、F0 用户标志、RS1/RS0 选工作寄存器组、OV 溢出、P 奇偶（位 7~0）'],
      ],
    },

    { type: 'h', text: '中断编号对照（interrupt 后面的数字）' },
    {
      type: 'table',
      head: ['中断源', '编号', '要打开的开关'],
      rows: [
        ['外部中断 0（P3.2）', '0', 'IT0、EX0、EA'],
        ['定时器 T0', '1', 'ET0、EA，还要 TR0 启动'],
        ['外部中断 1（P3.3）', '2', 'IT1、EX1、EA'],
        ['定时器 T1', '3', 'ET1、EA，还要 TR1 启动'],
        ['串口', '4', 'ES、EA'],
        ['定时器 T2（8052）', '5', 'ET2、EA'],
      ],
    },
    { type: 'note', tone: 'tip', text: '中断函数的固定长相：void 名字(void) interrupt 编号 { … }。编号写错不报编译错，程序跑到那里会乱，对着这张表抄。' },
    { type: 'note', tone: 'src', text: '依据：寄存器地址、位名、复位值、中断编号和示例代码都对过本软件仿真内核。' },
  ],
};

// ─────────────────────────── ③ 典型接线 ───────────────────────────

/** 每种接线的接线表（图在 wiring.ts 里画） */
export const WIRE_TABLES: Record<WiringKind, { head: string[]; rows: string[][] }> = {
  led: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P1.0', 'LED 负极 k（短脚）', '写 0 灯亮'],
      ['LED 正极 a（长脚）', '电阻一头', 'LED 分掉约 2V'],
      ['电阻另一头', 'VCC（+5V）', '电阻分掉约 3V：R = (5−2)V ÷ 10mA ≈ 300Ω，常用 470Ω'],
    ],
  },
  button: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P3.2', '按键一只脚', '1、2 内部相通，3、4 内部相通'],
      ['按键「对角」的脚', 'GND', '对角才是另一路：接 1 就配 3（或 2 配 4）'],
    ],
  },
  buzzer: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P1.5', '1kΩ 电阻 → NPN 基极 B', '写 0 = 导通 = 响'],
      ['NPN 发射极 E', 'GND', ''],
      ['蜂鸣器 +', 'VCC（+5V）', ''],
      ['蜂鸣器 −', 'NPN 集电极 C', '仿真里也可以直接驱动：引脚写 0 响'],
    ],
  },
  seg1: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P1.0~P1.7', '470Ω ×8 → 段脚 a~g、dp', '段选：要亮哪段给 1（共阴）'],
      ['公共端 COM', 'GND（共阴）或 VCC（共阳）', '元件参数里选对「共阴 / 共阳」'],
    ],
  },
  seg4: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P0.0~P0.7', '470Ω ×8 → 段脚 a~dp', '段选，四位共用。P0 记得上拉（接 LED + 电阻到 VCC 的思路一致）'],
      ['单片机 P2.0~P2.3', '1kΩ ×4 → PNP 基极 B', '位选：写 0 选中这一位（共阳）'],
      ['PNP 发射极 E', 'VCC（+5V）', ''],
      ['PNP 集电极 C', '数码管 D1~D4', '一位一根'],
    ],
  },
  lcd: {
    head: ['从', '到', '说明'],
    rows: [
      ['单片机 P0.0~P0.7', 'LCD D0~D7', '每根数据线再接一只 10kΩ 到 VCC（P0 是开漏，读回显状态必须上拉）'],
      ['单片机 P2.6', 'RS', '0 = 写命令，1 = 写字符'],
      ['单片机 P2.5', 'RW', '0 = 写，1 = 读（忙标志）'],
      ['单片机 P2.7', 'E', '下降沿锁存数据'],
      ['VSS', 'GND', ''],
      ['VDD', 'VCC（+5V）', ''],
      ['V0（对比度）', '悬空（仿真）', '真机接电位器分压，仿真里悬空或低电平都正常'],
      ['A / K（背光）', 'A → 100Ω → VCC，K → GND', '背光不用也行'],
    ],
  },
  keypad: {
    head: ['从', '到', '说明'],
    rows: [
      ['行线 R1~R4', '单片机 P3.0~P3.3', '输出，逐行写 0（板上的例程接在 P2 口，四根线接哪个口都行，程序按实际接线写）'],
      ['列线 C1~C4', '单片机 P3.4~P3.7', '输入：读到 0 = 这一列有键按下'],
    ],
  },
  uart: {
    head: ['从', '到', '说明'],
    rows: [
      ['USB 转串口 TXD', '单片机 P3.0（RXD）', '交叉接！同名对同名是不通的'],
      ['USB 转串口 RXD', '单片机 P3.1（TXD）', '交叉接！'],
      ['USB 转串口 GND', 'GND', '必须共地'],
    ],
  },
};

const WIRING_SECTION: RefSection = {
  id: 'wiring',
  title: '典型接线',
  group: '接线',
  keywords: ['接线', '怎么接', 'LED', '灯', '按键', '蜂鸣器', '数码管', 'LCD1602', '液晶', '矩阵键盘', '串口', 'CH340', 'MAX232', '上拉', '限流电阻', '三极管'],
  blocks: [
    { type: 'p', text: '每种外设一张接线图加一张接线表。想直接抄现成的，在顶栏「例程…」里载入同名例程。' },

    { type: 'h', text: 'LED（限流电阻怎么算）' },
    { type: 'p', text: 'LED 长脚 a 是正极、短脚 k 是负极。电阻把电流限在 10mA 左右，不串电阻会烧。下图是常用的低电平点亮接法。' },
    { type: 'wiring', kind: 'led' },
    { type: 'table', head: WIRE_TABLES.led.head, rows: WIRE_TABLES.led.rows },
    { type: 'note', tone: 'tip', text: '课本都用低电平点亮（写 0 亮），51 引脚吸电流能力强。想写 1 亮，把灯和电阻挪到引脚和 GND 之间，正极朝引脚。' },

    { type: 'h', text: '按键（上拉 / 下拉，为什么平时读 1）' },
    { type: 'p', text: '51 引脚内部自带弱上拉，按键另一头接地就好，不用外接上拉、下拉电阻。平时引脚是 1，按下被拉到 0，所以课本代码都写 if (KEY == 0)。' },
    { type: 'wiring', kind: 'button' },
    { type: 'table', head: WIRE_TABLES.button.head, rows: WIRE_TABLES.button.rows },
    { type: 'note', tone: 'tip', text: '按下和松开的瞬间电平会抖十几毫秒，检测到 0 后延时 10ms 再确认一次还是 0，才算真按下（消抖）。想按下读 1 就把另一头接 VCC，但引脚平时读数不定，得先写 1，课本套路还是接地读 0。' },

    { type: 'h', text: '蜂鸣器（有源 / 无源，三极管驱动）' },
    { type: 'p', text: '有源蜂鸣器给电就响，音调固定。无源的要程序不停输出方波，方波频率就是音调，所以能唱歌。' },
    { type: 'wiring', kind: 'buzzer' },
    { type: 'table', head: WIRE_TABLES.buzzer.head, rows: WIRE_TABLES.buzzer.rows },
    { type: 'note', tone: 'warn', text: '真板子上引脚带不动蜂鸣器的电流，要像下图这样经 NPN 三极管放大，仿真里可以直接接。买元件时看清有源还是无源，无源的给固定电平永远不响。' },

    { type: 'h', text: '一位数码管（段选 / 位选）' },
    { type: 'p', text: '数码管是 8 个 LED 排成「8」字，a~g 七段加 dp 小数点，哪段给电平哪段亮。共阴 COM 接地、段脚给 1 亮。共阳 COM 接 VCC、段脚给 0 亮，接反了怎么写都不亮，先在「元件参数」里核对。' },
    { type: 'wiring', kind: 'seg1' },
    { type: 'table', head: WIRE_TABLES.seg1.head, rows: WIRE_TABLES.seg1.rows },

    { type: 'h', text: '四位数码管（动态扫描）' },
    { type: 'p', text: '四位的段线并在一起共用，靠位选脚 D1~D4 决定此刻哪一位通电。程序快速轮流点亮，每位停 1~2 毫秒，看起来就像同时亮，这叫动态扫描。' },
    { type: 'wiring', kind: 'seg4' },
    { type: 'table', head: WIRE_TABLES.seg4.head, rows: WIRE_TABLES.seg4.rows },
    { type: 'note', tone: 'tip', text: '这张表是课本常见的共阳接法。例程「四位数码管（动态扫描）」用的是板载共阴管（段线接 P1、位 1~4 接 P0.3~P0.0），段码和位选电平正好相反。位选电流是四位段电流的总和，共阳接法要经 PNP 三极管推，不能直接从引脚拉。' },

    { type: 'h', text: 'LCD1602（引脚表 + 接法）' },
    { type: 'p', text: 'LCD1602 = 两行、每行 16 个字符的字符液晶。16 只脚从左到右：' },
    {
      type: 'table',
      head: ['脚', '名字', '作用'],
      rows: [
        ['1', 'VSS', '地'],
        ['2', 'VDD', '+5V 电源'],
        ['3', 'V0', '对比度，仿真里悬空或接低都正常，真机用电位器调'],
        ['4', 'RS', '0 = 这次写的是命令，1 = 是字符'],
        ['5', 'RW', '0 = 单片机写，1 = 单片机读（读忙标志）'],
        ['6', 'E', '使能：下降沿把数据线上的内容锁进去'],
        ['7~14', 'D0~D7', '8 位数据线'],
        ['15', 'A', '背光 LED 正极（经 100Ω 接 VCC）'],
        ['16', 'K', '背光负极（接 GND）'],
      ],
    },
    { type: 'wiring', kind: 'lcd' },
    { type: 'table', head: WIRE_TABLES.lcd.head, rows: WIRE_TABLES.lcd.rows },
    { type: 'note', tone: 'tip', text: '写一个字节的固定四步：备好 RS / RW → 字节放上 D0~D7 → E 拉高再拉低 → 等忙标志清零。例程「LCD1602 液晶」里有全套现成函数（lcd_init / lcd_write_cmd / lcd_write_dat）。' },

    { type: 'h', text: '4×4 矩阵键盘' },
    { type: 'p', text: '16 个键排成 4 行 4 列，只占 8 根口线。扫描方法：行线一根根输出 0，同时读列线，哪根列线是 0，交叉点的键就被按下。' },
    { type: 'wiring', kind: 'keypad' },
    { type: 'table', head: WIRE_TABLES.keypad.head, rows: WIRE_TABLES.keypad.rows },

    { type: 'h', text: '串口（CH340 / MAX232，要交叉）' },
    { type: 'p', text: '串口是 3 根线的事：TXD 发、RXD 收、GND 共地。接电脑（USB 转串口模块）必须交叉：模块 TXD 接 P3.0（RXD），模块 RXD 接 P3.1（TXD）。' },
    { type: 'wiring', kind: 'uart' },
    { type: 'table', head: WIRE_TABLES.uart.head, rows: WIRE_TABLES.uart.rows },
    { type: 'note', tone: 'tip', text: 'CH340 是最常见的 USB 转串口芯片，第一次用要装驱动，板载它的板子插 USB 线，三根线就都接好了。MAX232 是老派接法，电脑还有 9 针串口时用它做电平转换，接线同样交叉。波特率 9600 要配 11.0592MHz 晶振才算得准（见「计算器」）。' },
    { type: 'note', tone: 'src', text: '依据：接法照本软件内置例程和元件定义，限流电阻算法是通用电子常识。' },
  ],
};

// ─────────────────────────── ④ 计算器 ───────────────────────────

const CALC_SECTION: RefSection = {
  id: 'calc',
  title: '计算器',
  group: '工具',
  keywords: ['计算', '初值', '定时器初值', '波特率', '误差', '延时', '公式', 'TH1', '机器周期', '11.0592', '12MHz'],
  blocks: [
    { type: 'p', text: '输入参数直接出结果：定时器初值、串口波特率（含误差）、软件延时的循环次数。公式在下面几节。' },
    { type: 'calculator' },

    { type: 'h', text: '定时器初值的公式' },
    { type: 'p', text: '机器周期（单片机走一步的时间）= 12 ÷ 晶振频率，11.0592MHz 时约 1.085 微秒。定时器从初值往上数，数满就溢出：' },
    { type: 'code', lang: 'text', code: '计数个数 X = 想要的时间 ÷ 机器周期 = t（微秒） × fosc ÷ 12\n方式 0（13 位）：初值 = 8192 − X      （TH 放初值的高 8 位，TL 只放低 5 位）\n方式 1（16 位）：初值 = 65536 − X     （TH 放高 8 位，TL 放低 8 位）\n方式 2（8 位自动重装）：初值 = 256 − X（TH、TL 写同一个数）' },
    {
      type: 'table',
      head: ['方式', '最长能数', '11.0592MHz 最长', '12MHz 最长'],
      rows: [
        ['方式 0', '8192 个机器周期', '约 8.89 毫秒', '约 8.19 毫秒'],
        ['方式 1', '65536 个机器周期', '约 71.1 毫秒', '约 65.5 毫秒'],
        ['方式 2', '256 个机器周期', '约 277.8 微秒', '约 256 微秒'],
      ],
    },
    { type: 'note', tone: 'tip', text: '要更长的定时（比如 1 秒）：用方式 1 定时 50ms，在中断里再数次数，20 次就是 1 秒。初值有零头就取最近的整数，误差看上面显示的百分比。' },

    { type: 'h', text: '波特率的公式（含误差）' },
    { type: 'p', text: '串口方式 1 / 3 的波特率由 T1（方式 2，自动重装）供给：' },
    { type: 'code', lang: 'text', code: '波特率 = 2^SMOD × fosc ÷ (384 × (256 − TH1))\n反过来算初值：TH1 = 256 − 2^SMOD × fosc ÷ (384 × 波特率)' },
    { type: 'p', text: '晶振除不尽就有误差，±2~3% 以内一般能正常收发，太大了就乱码。11.0592MHz 给常见波特率全是整数，是串口专用晶振。常用组合：' },
    {
      type: 'table',
      head: ['晶振', '想要', 'SMOD', 'TH1', '实际', '误差'],
      rows: [
        ['11.0592MHz', '9600', '0', '0xFD', '9600', '0%'],
        ['11.0592MHz', '4800', '0', '0xFA', '4800', '0%'],
        ['11.0592MHz', '2400', '0', '0xF4', '2400', '0%'],
        ['11.0592MHz', '1200', '0', '0xE8', '1200', '0%'],
        ['11.0592MHz', '19200', '1', '0xFD', '19200', '0%'],
        ['11.0592MHz', '28800', '1', '0xFE', '28800', '0%'],
        ['12MHz', '1200', '0', '0xE6', '1201.9', '+0.16%'],
        ['12MHz', '2400', '0', '0xF3', '2403.8', '+0.16%'],
        ['12MHz', '4800', '0', '0xF9', '4464.3', '−7.0%（会乱码）'],
        ['12MHz', '9600', '0', '0xFD', '10416.7', '+8.5%（会乱码）'],
        ['12MHz', '19200', '0', '0xFE', '15625', '−18.6%（不行）'],
      ],
    },
    { type: 'note', tone: 'warn', text: '12MHz 想要 9600 得到的却是 10416，两边对不上就乱码。串口实验把顶栏晶振选 11.0592MHz。' },

    { type: 'h', text: '软件延时的公式' },
    { type: 'p', text: '软件延时就是让 CPU 空转耗时间。按本软件例程 delay_ms 的形状（外圈 13 个机器周期 + 内圈每圈 7 个）实测过：' },
    { type: 'code', lang: 'text', code: '1 毫秒的机器周期数 = fosc ÷ 12000\n内圈循环次数 K = (fosc ÷ 12000 − 13) ÷ 7\n11.0592MHz → K = (921.6 − 13) ÷ 7 ≈ 130（例程里就是这么写的）\n12MHz      → K = (1000 − 13) ÷ 7 ≈ 141' },
    { type: 'note', tone: 'warn', text: '软件延时的快慢跟晶振挂钩，顶栏换晶振延时就变。它只能大概准，要精确计时（秒表、PWM、波特率）用定时器中断。' },
    { type: 'note', tone: 'src', text: '依据：公式对本软件仿真内核核过，延时常数由 SDCC 4.4.0 实测。' },
  ],
};

// ─────────────────────────── ⑤ 编译报错 ───────────────────────────

/** SDCC 原文 → 原因 → 怎么改（原文全部用本机 SDCC 4.4.0 实编抄录，见 work/RF/sdcc-errors/） */
const FAQ_COMPILE: Array<{ scene: string; raw: string; why: string }> = [
  {
    scene: '上一行少了分号',
    raw: 'main.c:8: syntax error: token -> \'while\' ; column 9',
    why: '分号丢在上一行末尾，SDCC 常把上一行的错报到下一行。往上一行找分号。',
  },
  {
    scene: '少了右花括号 }',
    raw: "main.c:7: syntax error: token -> '' ; column 0",
    why: '读到文件末尾还差一个配对的 }。从后往前数 { 和 }，数不对的地方就是漏的位置。',
  },
  {
    scene: '中文分号（从课本 / 网页复制来的）',
    raw: "main.c:5: syntax error: token -> '；' ; column 16",
    why: '全角标点编译器不认识。软件编译前会给黄色提醒指到那个字符，换成英文半角就没了，逗号、括号、引号同理。',
  },
  {
    scene: '关键字拼错（unsigned 写成 unsiged）',
    raw: "main.c:5: syntax error: token -> 'int' ; column 15",
    why: 'unsiged 不是关键字，编译器把它当成变量名，后面就接不上了。检查关键字拼写。',
  },
  {
    scene: '用了没定义的名字（P10）',
    raw: "main.c:5: error 20: Undefined identifier 'P10'",
    why: 'reg52.h 里没有 P10。写 sbit LED = P1^0; 之后用 LED，或用 SDCC 原生写法 P1_0。',
  },
  {
    scene: '忘了 #include 头文件',
    raw: "main.c:3: error 20: Undefined identifier 'P1'",
    why: 'P0~P3、TMOD 这些名字都在 reg52.h 里。第一行写上 #include <reg52.h>。',
  },
  {
    scene: 'main 写成了 Main',
    raw: "main.c:7: error 74: function 'main' undefined",
    why: 'C 语言区分大小写，Main 不是 main。改成小写 main。',
  },
  {
    scene: '变量定义了两次',
    raw: "main.c:4: error 0: Duplicate symbol 't', symbol IGNORED\nmain.c:3: error 177: previously defined here",
    why: '同一个名字只能定义一次。第二条报错的行号是第一次定义的位置，删掉其中一处。',
  },
  {
    scene: '课本写法 P1^0 没经过 sbit 直接用',
    raw: "main.c:5: syntax error: token -> '=' ; column 10",
    why: 'P1^0 单独出现时 ^ 是异或运算符，不能给它赋值。先用 sbit 定义：sbit LED = P1^0; 之后写 LED = 1。',
  },
  {
    scene: '中断函数带了参数',
    raw: "main.c:3: error 72: interrupt routine cannot have arguments, arguments ignored\nmain.c:5: error 20: Undefined identifier 'x'",
    why: '中断函数的参数表必须是 (void)。要把数据传给主程序，用全局变量。',
  },
  {
    scene: '中断号写成了变量',
    raw: 'main.c:5: error 2: Initializer element is not a constant expression',
    why: 'interrupt 后面必须是 0~5 的固定数字（T0 是 1、串口是 4），不能是变量。',
  },
  {
    scene: '给常量赋值',
    raw: 'main.c:6: error 33: Attempt to assign value to a constant variable (=)',
    why: 'const 的变量不能再改。要么去掉 const，要么别给它赋值。',
  },
  {
    scene: '字符常量用了双引号',
    raw: "main.c:6: error 47: indirections to different types assignment\n   from type 'const-char [2] code'\n   to type 'unsigned-char fixed'",
    why: '"A" 是字符串（两个字节：A 和结尾 \\0），\'A\' 才是单个字符。存一个字符用单引号。',
  },
  {
    scene: '字符串比数组长',
    raw: "main.c:3: warning 147: excess elements in array of chars initializer after 'msg'",
    why: '"HELLO" 要 6 个字节（5 个字母 + 结尾 \\0），数组只开了 3 个。开大一点，或不写长度让编译器自己数：code unsigned char msg[] = "HELLO";',
  },
  {
    scene: '把 300 存进 unsigned char',
    raw: 'main.c:5: warning 158: overflow in implicit constant conversion',
    why: 'unsigned char 最大 255，300 装不下。换 unsigned int，或者把常数改小。',
  },
  {
    scene: '注释没写完（*/ 丢了）',
    raw: 'main.c:3:1: error: unterminated comment',
    why: '/* 开头的块注释要等到 */ 才结束。把结尾补上，或者整段先用 // 单行注释。',
  },
  {
    scene: '数组没写长度也没给初值',
    raw: "main.c:3: error 66: attempt to allocate variable of unknown size 'tab'",
    why: '编译器不知道要留多大地方。写上长度（tab[10]），或者给初值让它自己数。',
  },
  {
    scene: '函数名拼错（没声明就用）',
    raw: "main.c:10: warning 112: function 'delavms' implicit declaration\nmain.c:10: error 101: too many parameters",
    why: 'delavms 不是你定义过的 delayms，先查拼写。没拼错就把函数写在调用之前，或加一句函数原型。',
  },
  {
    scene: 'break 用在循环外',
    raw: "main.c:6: error 63: 'break/continue' statement out of context",
    why: 'break / continue 只能写在 for / while / switch 里面。想在条件成立就停，用 if 包住或直接 return。',
  },
  {
    scene: '程序超过 8KB',
    raw: '?ASlink-Error-Insufficient ROM/EPROM/FLASH memory.',
    why: 'STC89C52RC 的程序空间就 8192 字节。常数表能用 unsigned char 就别用 int，少用浮点，看「编译输出」顶上的进度条还剩多少。',
  },
];

const FAQ_COMPILE_SECTION: RefSection = {
  id: 'faq-compile',
  title: '编译报错（SDCC 原文对照）',
  group: '排错',
  keywords: ['报错', '编译错误', 'error', 'syntax', 'undefined', '中文标点', '全角', '分号', 'warning', '排查'],
  blocks: [
    { type: 'p', text: '这 20 条报错原文是拿 SDCC 4.4.0 把学生常犯的错误真编了一遍抄下来的。软件里显示的是翻译好的中文，点一条跳到出错的那行。这里放原文，方便你去论坛、问答网站搜原话。' },
    { type: 'note', tone: 'tip', text: '两个规律。SDCC 遇到第一个语法错就停，改一处就重新编译，后面的错常常自己消失。报错的位置常在真正出错那一行附近，从报错行往上一行找。' },
    ...FAQ_COMPILE.flatMap((item): RefBlock[] => [
      { type: 'h', text: item.scene },
      { type: 'code', lang: 'text', code: item.raw },
      { type: 'p', text: item.why },
    ]),
    { type: 'note', tone: 'src', text: '依据：报错原文由本软件自带的 SDCC 4.4.0 实际编译采得。' },
  ],
};

// ─────────────────────────── ⑥ 现象排查 ───────────────────────────

const FAQ_SYMPTOM: Array<{ scene: string; steps: string[] }> = [
  {
    scene: '灯不亮',
    steps: [
      '先看「运行情况」的口线电平，锁存器那位是 0 吗？不是 0 是程序写反了。',
      '锁存器是 0 还不亮，查电路：LED 要 k 接引脚、a 经电阻接 VCC，接反不亮。',
      '串电阻了吗？直连 VCC 会过流，仿真判「烧毁」，按「复位」恢复，根治是串 470Ω。',
      '接的是 P0 口就必须外接上拉（LED + 电阻到 VCC 就算），不然高不起来。',
      '线接的脚和代码写的脚是同一个吗（线接 P1.0、代码写 P1^1 就对不上）？',
      '底部「电路诊断」有没有红色提醒。仿真速度选了「慢 4 倍 / 慢 10 倍」或延时写太大，灯其实在闪只是周期太长。',
      '还查不出来就载入例程「流水灯」跑一遍，例程亮就是你自己代码的事。',
    ],
  },
  {
    scene: '灯全亮、不流动（或全灭不动）',
    steps: [
      '全亮常见于流水灯数据写反，低电平点亮时 0xFE 是只有第 0 位亮。',
      '流水不动，检查循环：移位函数（_cror_ / _crol_，要 #include <intrins.h>）或 code 表逐个取，两选一。数组下标别越界。',
      '全灭，是不是把口写成了 0xFF（全 1 = 全灭），或主循环没进 for。',
      '拿不准就在循环里加一个灯的翻转，先证明程序在跑，再排方向。',
    ],
  },
  {
    scene: '乱闪、乱跳（程序跑飞）',
    steps: [
      'main 里没有 while (1)，程序跑完就没指令可执行，会乱跑。主体包进死循环。',
      '中断编号写越界（interrupt 后面只能 0~5）。中断函数里写长延时也会拖乱主程序。',
      '数组越界写坏内存。局部数组开太大挤爆片内 RAM（小模式 128 字节可用）。',
      '复位按钮按一下能恢复正常，更说明是程序跑飞而不是硬件问题。',
    ],
  },
  {
    scene: '串口收到乱码',
    steps: [
      '两边波特率不一致是最常见原因：程序 9600、终端也 9600，顶栏晶振 11.0592MHz。12MHz 配 9600 误差 8.5% 必乱（见「计算器」）。',
      'TI / RI 没软件清零：只收到第一个字符就没了的典型原因。',
      '线接交叉了吗？TXD 对 RXD，同名对同名不通。',
      '终端的「HEX 显示」开着吗？开着时看到的是 41 42 这种字节值，不是字符。',
    ],
  },
  {
    scene: '串口什么都没收到',
    steps: [
      '电路里放了「USB 转串口」元件吗？底部「串口终端」就挂在它身上，没放它什么都看不到。终端里有按钮帮你自动放好接好。',
      '三根线都接了吗（TXD、RXD、GND）？GND 不接信号没有参考点。',
      'SCON 开了接收吗？方式 1 要 SCON = 0x50（REN = 1）。T1 启动了吗（TR1 = 1）？',
      '程序真的在发吗？暂停看口线电平，P3.1 有没有在跳。',
    ],
  },
  {
    scene: '按键没反应',
    steps: [
      '按键另一头接地了吗？两头悬空读数不定。',
      '接的是「对角」脚吗？1、2 是一路、3、4 是一路，接同一路的两只脚等于没接。',
      '代码读的脚和接线的脚是同一个吗？',
      '程序在等按键吗？循环里要反复读（while (1) 里 if (KEY == 0) …），只读一次的程序错过就没了。',
    ],
  },
  {
    scene: '按一下，程序跳了好几下',
    steps: [
      '机械按键按下 / 松开瞬间会「抖」，电平要跳十几毫秒才稳。',
      '检测到 0 后先延时 10 毫秒左右再判断一次（消抖），确认还是 0 才算数。',
      '松手也要等，等按键回 1 再继续，否则一次按压被当成很多次。',
    ],
  },
  {
    scene: '数码管缺段（有的段不亮）',
    steps: [
      '段码表对吗？共阴 0~9 是 0x3F、0x06、0x5B、0x4F、0x66、0x6D、0x7D、0x07、0x7F、0x6F（位序从低到高是 a b c d e f g，键盘例程用的就是这张表），共阳 = 共阴按位取反。',
      '共阴 / 共阳选反了？「元件参数」里的「公共端」和代码要对上。',
      '每个段脚串电阻了吗？缺电阻段电流大，整管可能被仿真判异常。',
      '段线少接了一根？a~g、dp 八根逐根对照接线表。',
    ],
  },
  {
    scene: '四位数码管只亮一位 / 乱闪',
    steps: [
      '只亮一位 = 位选没轮流开：程序要把 D1~D4（或 PNP 位选脚）一位一位轮流写 0（共阳）。',
      '乱闪是每位停的时间不对，1~2 毫秒一位，太快太慢都乱。轮完一轮再刷新段码。',
      '四位写同一个段码只能显示同一个字。要让每位显示自己的数字：送位 X 的段码，开位 X，关位 X，换下一位。',
      '仿真速度调「实时」看效果更接近真机。',
    ],
  },
  {
    scene: 'LCD1602 不显示 / 花屏',
    steps: [
      '上电后先等 20ms 左右再初始化（LCD 自己要先复位）。',
      '「开机四连」写了没有：0x38（功能设置）→ 0x0C（开显示）→ 0x06（地址自动 +1）→ 0x01（清屏）。',
      '每次写之前等忙标志了吗？忙标志是读回字节的最高位，忙就再等，例程的 lcd_wait_ready 是现成的。',
      'RS / RW / E 顺序对吗：先备好 RS、RW，再放数据，E 最后给一个高→低的下降沿。',
      'V0 悬空（仿真里）。数据线用 P0 的话每根要 10k 上拉，否则读回显状态读到 0。',
    ],
  },
  {
    scene: '中断不进来',
    steps: [
      '三道开关按顺序查：分开关（ET0 / EX0 / ES…）开了吗？总开关 EA 开了吗？定时器启动了吗（TR0 / TR1）？',
      'interrupt 后面的编号对吗？T0 是 1、串口是 4（对照「常用寄存器」里的编号表）。',
      '中断标志到了吗？外部中断看 IE0 / IE1 有没有变 1（IT0 选下降沿触发时，P3.2 要来一个 1→0 的跳变）。',
      '中断函数里别写 delay_ms，堵住后面的中断，现象像偶尔才进一次。',
    ],
  },
  {
    scene: '蜂鸣器不响 / 一直响个不停',
    steps: [
      '分清有源还是无源。有源写 0 就响，无源给固定电平永远不响，要定时器输出几百到几千赫兹的方波。',
      '接反了吗：正极接 VCC、负极接引脚（写 0 响）。',
      '有源一直响是引脚被写成了常 0，检查主循环是不是忘了改它。',
      '例程「蜂鸣器播放音乐（小星星）」的接法和方波写法可以照抄。想按按键出声，看例程「简易电子琴（四个键四个音）」。',
    ],
  },
  {
    scene: '提示元件「烧毁」了',
    steps: [
      'LED / 蜂鸣器不串电阻直连电源，电流过大，仿真判烧毁，这次运行里它一直不亮不响。',
      '按「复位」恢复。根治是串上 470Ω（LED）再用。',
      '电阻太小（比如 10Ω）一样过流，限流电阻按 R = (5 − 灯压降) ÷ 10mA 算。',
    ],
  },
  {
    scene: '编译说程序超过 8192 字节',
    steps: [
      'STC89C52RC 的程序空间就是 8KB，看「编译输出」顶上的进度条用了多少。',
      '大常数表最占地方，能用 unsigned char（1 字节）就别用 int（2 字节），加 code 放进程序存储器。',
      '少用浮点和长除法，它们会带进一大段库代码。不用 printf 就别包含 stdio.h。',
    ],
  },
  {
    scene: '仿真很慢 / 和真机对不上',
    steps: [
      '看编辑器右上角的仿真速度。「不限速」跑得快但时间和真实脱钩，「实时」按晶振真实速度跑。',
      '软件延时和晶振挂钩，顶栏换晶振延时就变（见「计算器」）。',
      '真机上还有仿真建模不了的东西（电源纹波、线太长、元件质量），现象差一点属正常。',
    ],
  },
];

const FAQ_SYMPTOM_SECTION: RefSection = {
  id: 'faq-symptom',
  title: '现象排查',
  group: '排错',
  keywords: ['排查', '不亮', '全亮', '乱闪', '跑飞', '乱码', '没反应', '缺段', '不显示', '烧毁', '慢', '抖'],
  blocks: [
    { type: 'p', text: '编译通过了、程序在跑，现象却不对？按步骤一步一步查。先查程序这一侧（口线电平、寄存器），再查电路那一侧（接线、元件参数），仿真里两边都看得见。' },
    ...FAQ_SYMPTOM.flatMap((item): RefBlock[] => [{ type: 'h', text: item.scene }, { type: 'steps', items: item.steps }]),
    { type: 'note', tone: 'tip', text: '通用套路：先用例程证明环境和接法没问题，再改你自己的代码。改一处跑一次，别攒一堆一起试。更详细的排查讲解在帮助中心的「调试」分组。' },
    { type: 'note', tone: 'src', text: '依据：排查步骤照本软件帮助中心的排查篇，段码表对过内置例程。' },
  ],
};

// steps 块不在 RefBlock 里，塞进去前换成 p 序列（保持类型干净）
// —— 直接扩展类型更省事：在 RefBlock 里加 steps。见下方类型合并说明。

// ─────────────────────────── ⑦ 关键字速查 ───────────────────────────

export interface KeywordRow {
  kw: string;
  what: string;
  example: string;
}

export const KEYWORDS: KeywordRow[] = [
  { kw: 'sfr', what: '给一个 8 位特殊功能寄存器起名字（P0、TMOD 这些就是这么来的）', example: 'sfr P1 = 0x90;' },
  { kw: 'sfr16', what: '声明 16 位的特殊功能寄存器（低字节在前）', example: 'sfr16 DPTR = 0x82;' },
  { kw: 'sbit', what: '给可位寻址字节里的一位起名字，之后当开关用', example: 'sbit LED = P1^0;   LED = 0;' },
  { kw: 'bit', what: '定义一个位变量（只装 0 或 1，存在片内位寻址区）', example: 'bit flag = 0;   flag = 1;' },
  { kw: 'code', what: '常数表放进程序存储器（ROM），不占宝贵的 RAM', example: 'unsigned char code TAB[] = {0x3F, 0x06};' },
  { kw: 'data', what: '变量放片内低 128 字节 RAM（直接寻址，最快）', example: 'unsigned char data buf;' },
  { kw: 'idata', what: '变量放片内全 256 字节 RAM（间接寻址，高 128 字节只能这样够到）', example: 'unsigned char idata buf2;' },
  { kw: 'bdata', what: '变量放进位寻址区（0x20~0x2F），之后能被 sbit 指到它的某一位', example: 'unsigned char bdata flags;  sbit F1 = flags^1;' },
  { kw: 'xdata', what: '变量放片外 RAM，这颗芯片上没有，只有仿真里的大模式在用', example: 'unsigned char xdata buf;' },
  { kw: 'pdata', what: '片外 RAM 的低 256 字节（比 xdata 快一点），本芯片同样没有', example: 'unsigned char pdata buf;' },
  { kw: 'interrupt', what: '声明中断函数，后面跟中断编号（T0 是 1、串口是 4）', example: 'void t0_isr(void) interrupt 1 { … }' },
  { kw: 'using', what: '中断函数改用第几组工作寄存器 R0~R7（不写也行，编译器会处理）', example: 'void t0_isr(void) interrupt 1 using 2 { … }' },
  { kw: 'reentrant', what: '可重入函数，被递归调用或中断和主程序同时调同一个函数时才需要', example: 'unsigned int fact(unsigned char n) reentrant { … }' },
  { kw: 'volatile', what: '告诉编译器这个变量会被外部改（比如中断），别把它优化掉。主程序和中断共享的变量建议加', example: 'volatile unsigned char tick = 0;' },
];

const KEYWORDS_SECTION: RefSection = {
  id: 'keywords',
  title: '关键字速查',
  group: '速查',
  keywords: ['关键字', 'sbit', 'sfr', 'bit', 'code', 'xdata', 'idata', 'data', 'bdata', 'interrupt', 'using', 'volatile', 'reentrant'],
  blocks: [
    { type: 'p', text: '51 的 C 语言比课本的 C 多一批专属关键字，都是 Keil 课本写法。本软件编译时自动转成 SDCC 认的写法，照抄课本就行（SDCC 原生写法前面加两个下划线，如 __sbit、__code）。' },
    { type: 'table', head: ['关键字', '一句话', '例子'], rows: KEYWORDS.map((k) => [k.kw, k.what, k.example]) },
    { type: 'note', tone: 'tip', text: 'sfr / sbit 是给地址起名字，code / data / idata / xdata 是变量放哪儿，interrupt / using 是中断用的，bit / volatile 是普通 C 修饰词。' },
    { type: 'note', tone: 'src', text: '依据：转换清单照本软件的 Keil 写法转换器，volatile 是 SDCC 直接支持的标准 C 关键字。' },
  ],
};

// ─────────────────────────── ⑧ 本软件小抄 ───────────────────────────

const SNCC_SECTION: RefSection = {
  id: 'sncc',
  title: '本软件小抄',
  group: '速查',
  keywords: ['快捷键', '烧录', '单步', '断点', '复制', '缩放', '画布', '旋转', '小抄', '帮助', '全屏'],
  blocks: [
    { type: 'p', text: '这一页只收「这个软件怎么用」最常用的几手。更全的讲解在帮助中心。' },

    { type: 'h', text: '编译、运行、调试' },
    {
      type: 'table',
      head: ['操作', '怎么按'],
      rows: [
        ['编译并运行', '点编辑器上方的绿色按钮。编过了画布立刻动起来'],
        ['单步', '点「单步」按钮，一次走一行，黄色高亮是当前行'],
        ['断点', '在代码行号左边的空白处点一下（出现红点），运行到那自动停'],
        ['暂停 / 运行 / 复位', '编辑器上方的三个按钮，复位让程序从头跑'],
        ['看内部状态', '右下「运行情况」：寄存器、口线电平、256 字节片内 RAM'],
        ['仿真速度', '编辑器右上角：不限速 / 实时 / 慢 4 倍 / 慢 10 倍'],
      ],
    },

    { type: 'h', text: '烧录口诀（先点烧录，再断电上电）' },
    {
      type: 'steps',
      items: [
        '先点「编译并运行」编译（有 HEX 才有得烧）。',
        '点顶栏「烧录」，选对 COM 口（名字带 CH340 的那个）。',
        '点「开始烧录」。STC 的规矩：先点烧录，后断电。',
        '看到「请给板子断电、再重新上电」：把板子断电几秒、再上电（拔插 USB 线也行），这叫冷启动。',
        '进度走完显示「烧录完成」，再断电重上电一次，程序从头开始跑。',
      ],
    },
    { type: 'note', tone: 'warn', text: '顺序反了（先上电后点烧录）板子进不了下载模式，卡片会一直停在「请断电再上电」。排错细节看帮助中心的「烧录失败排查表」。' },

    { type: 'h', text: '画布操作' },
    {
      type: 'table',
      head: ['操作', '怎么按'],
      rows: [
        ['放元件', '按住元件库卡片拖到画布（点卡片只是看介绍）'],
        ['连线', '从一个引脚的小圆点按住拖到另一个引脚，悬停能看到这条线连着谁'],
        ['旋转 90°', '选中元件按空格 = 逆时针转，Shift + 空格 = 顺时针（没选中时空格按住 = 平移画布）'],
        ['镜像翻转', 'X = 左右翻转，Y = 上下翻转（再按一次翻回来）'],
        ['复制', 'Ctrl + D 复制选中的元件'],
        ['删除', 'Delete 或 Backspace'],
        ['多选', 'Shift + 点击'],
        ['缩放 / 平移', '滚轮缩放（指哪放哪）；右键拖动平移；F 键整个电路居中'],
        ['导线拐点', '双击导线加拐点；选中后拖小方块调走线；Esc 取消'],
        ['取消', 'Esc（正在拉的线 / 选中的元件 / 弹出的面板）'],
      ],
    },

    { type: 'h', text: '主界面与窗口' },
    {
      type: 'table',
      head: ['操作', '怎么按'],
      rows: [
        ['打开本资料', '在主界面点「资料速查」卡片'],
        ['全局搜索', '在主界面点「全局搜索」卡片：例程、本资料的每一节、软件功能都能搜'],
        ['帮助中心', '点顶栏的「帮助中心」按钮'],
        ['全屏 ⇄ 小窗口', '点右上角的 ⤢，或带字的「全屏」按钮'],
        ['保存实验', '顶栏「保存」，实验存在「文档\\芯工坊\\实验」文件夹'],
      ],
    },
    { type: 'note', tone: 'tip', text: '学新外设：顶栏「例程…」载入一个现成例子，点「编译并运行」看现象，对着本资料的「典型接线」和「常用寄存器」读懂它，再改一个参数跑。' },
    { type: 'note', tone: 'src', text: '依据：快捷键和操作照本软件帮助中心，没收录帮助中心里没有的快捷键。' },
  ],
};

// ─────────────────────────── 组装 ───────────────────────────

/** 全部章节（目录树按 group 分组、组内按这里的顺序） */
export const REF_SECTIONS: RefSection[] = [
  PINS_SECTION,
  REGS_SECTION,
  WIRING_SECTION,
  CALC_SECTION,
  FAQ_COMPILE_SECTION,
  FAQ_SYMPTOM_SECTION,
  KEYWORDS_SECTION,
  SNCC_SECTION,
];

/** 稳定锚点：`节id#块序号`（表格行还能带 `:行号`，块序号 = 块在这一节里的下标，内容顺序不变就一直有效） */
export interface RefAnchor {
  anchor: string;
  sectionId: string;
  blockIndex: number;
}

/** 章节内部跳转的合法锚点集合（面板用它校验跳转目标；表格行也各占一条，搜索条目的 key 才不重） */
export const REF_ANCHORS: RefAnchor[] = REF_SECTIONS.flatMap((s) =>
  s.blocks.flatMap((b, i) => {
    const base: RefAnchor[] = [{ anchor: `${s.id}#${i}`, sectionId: s.id, blockIndex: i }];
    if (b.type === 'table') {
      for (let r = 0; r < b.rows.length; r++) base.push({ anchor: `${s.id}#${i}:${r}`, sectionId: s.id, blockIndex: i });
    }
    return base;
  }),
);

export function isAnchorValid(anchor: string): boolean {
  if (REF_ANCHORS.some((a) => a.anchor === anchor)) return true;
  // 纯节号（不带块号）也算合法：跳到节首
  return !anchor.includes('#') && !anchor.includes(':') && REF_SECTIONS.some((s) => s.id === anchor);
}

/** 解析锚点：'pins' / 'pins#4' / 'keywords#2:5' → 节 id、块号（可能为空）、表格行号（可能为空） */
export function parseAnchor(anchor: string): { sectionId: string; blockIndex: number | null; rowIndex: number | null } {
  const colon = anchor.indexOf(':');
  const rowIndex = colon >= 0 ? Number(anchor.slice(colon + 1)) : null;
  const head = colon >= 0 ? anchor.slice(0, colon) : anchor;
  const i = head.indexOf('#');
  if (i < 0) return { sectionId: head, blockIndex: null, rowIndex: Number.isInteger(rowIndex) ? rowIndex : null };
  const idx = Number(head.slice(i + 1));
  return { sectionId: head.slice(0, i), blockIndex: Number.isInteger(idx) ? idx : null, rowIndex: Number.isInteger(rowIndex) ? rowIndex : null };
}

/** 给全局搜索的条目（searchSources/reference.ts 用） */
export interface RefSearchItem {
  anchor: string;
  title: string;
  subtitle: string;
  keywords: string[];
}

export function refSearchItems(): RefSearchItem[] {
  const byAnchor = new Map<string, RefSearchItem>();
  const push = (item: RefSearchItem): void => {
    const hit = byAnchor.get(item.anchor);
    if (hit) {
      // 同一个落点只留一条，关键词合并（比如寄存器 h 里带 TMOD 又是 TMOD 的专条）
      hit.keywords = [...new Set([...hit.keywords, ...item.keywords])];
      return;
    }
    byAnchor.set(item.anchor, item);
  };
  for (const s of REF_SECTIONS) {
    // 每节一条
    push({ anchor: s.id, title: s.title, subtitle: `资料速查 · ${s.group}`, keywords: s.keywords });
    // 每个 h 小节一条（标题就是那一小节的话）
    s.blocks.forEach((b, i) => {
      if (b.type === 'h') push({ anchor: `${s.id}#${i}`, title: b.text, subtitle: s.title, keywords: s.keywords });
    });
  }
  // 关键字每条一个（带行号的锚点保证 key 不重；面板会滚到那一行）
  for (const s of REF_SECTIONS) {
    if (s.id !== 'keywords') continue;
    s.blocks.forEach((b, i) => {
      if (b.type === 'table') {
        b.rows.forEach((row, r) => {
          push({ anchor: `${s.id}#${i}:${r}`, title: row[0], subtitle: row[1], keywords: ['关键字', 'keyword', row[0]] });
        });
      }
    });
  }
  // 寄存器名补关键词（TMOD、SBUF 这些要能直接搜到；落点和 h 小节合并）
  const regNames = ['TMOD', 'TCON', 'SCON', 'PCON', 'IE', 'IP', 'TH0', 'TL0', 'TH1', 'TL1', 'SBUF', 'PSW', 'DPTR'];
  const regs = REF_SECTIONS.find((s) => s.id === 'regs');
  if (regs) {
    regs.blocks.forEach((b, i) => {
      if (b.type !== 'h') return;
      const hit = regNames.filter((n) => b.text.includes(n));
      if (hit.length) push({ anchor: `${regs.id}#${i}`, title: hit.join(' / '), subtitle: '寄存器', keywords: ['寄存器', ...hit] });
    });
  }
  return [...byAnchor.values()];
}
