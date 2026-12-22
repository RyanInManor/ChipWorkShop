/**
 * 右上：代码编辑器（Monaco，和 VS Code 同一个内核）。
 *
 * 给学生的功能：
 * - 课本上的 Keil C51 写法直接写：寄存器、位名有中文补全和悬停说明；编译报错是中文波浪线
 * - 写了中文标点（全角的 ；（）“” 等）当场画黄波浪线提醒——这是初学者最常见的翻车点
 * - 行号旁的空白点一下 = 打 / 取消断点；运行停住时高亮当前行
 * - 编译运行 / 单步用编辑器上方的按钮（界面不设全局快捷键，见 App.tsx）；补全里有一套能直接编过的例程片段
 * - 「视图」菜单里调字号、小地图、自动换行（记在浏览器本地，下次还认）
 *
 * 性能上讲究的三件事：
 * - Monaco 只建一次，换源码（载入例程）走 appStore.subscribe 手动比对，不经过 React
 * - 打字 300ms 防抖才通知 store（失焦时立刻补上），打字本身零重渲染
 * - 仿真每帧刷新的「当前行」直接订 simStore，不进 React 渲染；React 只订低频状态
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import type { editor } from 'monaco-editor';
import { detectFullwidthPunctuation } from '@sncc/keil2sdcc';
import { classifyBreakpoints } from '../debug/breakpoints';
import { build, reset, run, setSource, setSpeed, step, toggleRun, toggleBreakpoint } from '../actions';
import { appStore, notify, openHelp, simStore, useApp } from '../store';
import './editor.css';

/**
 * 编辑器实例的桥：编辑器把自己注册进来，别处的组件从这里拿到它（演示模式的字号走这条）。
 */
export const editorBridge: { ed: editor.IStandaloneCodeEditor | null } = { ed: null };

self.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// ───────────── 主题 ─────────────

/** 任务定的编辑器底色（深色主题）；和玻璃面板同一色系 */
const ED_BG = '#14171d';
/** 浅色主题的编辑器底色：和画布同一张「纸」（styles.css 的 --sheet，R2 体检 B8） */
const ED_BG_LIGHT = '#f6f5ef';
/** 风景没取到主色调时的强调色（= styles.css 的 --accent 默认值） */
const DEFAULT_ACCENT = '#2aa876';

/** 上次定义主题时用的强调色和深浅；变了才重定义，省得每次都重写一遍 */
let snccTheme = { accent: '', light: false };

function mixHex(bg: string, fg: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  const m = (a: number, b: number) => Math.round(a + (b - a) * t);
  const hx = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hx(m(ch(bg, 1), ch(fg, 1)))}${hx(m(ch(bg, 3), ch(fg, 3)))}${hx(m(ch(bg, 5), ch(fg, 5)))}`;
}
function withAlpha(hex: string, a: number): string {
  return hex + Math.round(a * 255)
    .toString(16)
    .padStart(2, '0');
}

/**
 * 定义（或按新强调色 / 新主题刷新）sncc（深色）和 sncc-light（浅色）两套主题。
 * 强调色跟着每日风景走，选中行 / 当前行 / 光标都从它派生；注释、关键字等配色固定。
 *
 * ★ colors 里的颜色必须带 # 前缀：Monaco 解析不带 # 的值会直接当 #ff0000 纯红
 *   （Color.fromHex 解析失败兜底成红）——以前行号、括号配对、警告波浪线全屏发红就是这里漏了 #，
 *   看着像满屏报错（R2 体检 C11）。rules 里的 token 颜色按 VS Code 惯例不带 #，别混。
 */
function defineSnccTheme(opts: { accent?: string; light?: boolean }): void {
  const acc = opts.accent && /^#[0-9a-fA-F]{6}$/.test(opts.accent) ? opts.accent.toLowerCase() : DEFAULT_ACCENT;
  const light = !!opts.light;
  // 两套主题的定义只在参数变了时重写；setTheme 每次都要调——创建编辑器时 create 的
  // theme 参数会把全局主题拨回 'sncc'（深色），浅色下靠这里的 setTheme 拨回 sncc-light
  if (acc !== snccTheme.accent || light !== snccTheme.light) {
    snccTheme = { accent: acc, light };
    defineSnccThemeRules(acc);
  }
  monaco.editor.setTheme(light ? 'sncc-light' : 'sncc');
}

function defineSnccThemeRules(acc: string): void {
  monaco.editor.defineTheme('sncc', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6e7987', fontStyle: 'italic' },
      { token: 'keyword', foreground: '6aa6ff' },
      { token: 'number', foreground: 'e2a578' },
      { token: 'string', foreground: '9fce87' },
      { token: 'string.escape', foreground: 'c9e3b4' },
      { token: 'type', foreground: '48b08c' },
      { token: 'identifier', foreground: 'd7dce3' },
      { token: 'preprocessor', foreground: '7ec8dc' },
      { token: 'delimiter', foreground: '98a0ac' },
      { token: 'delimiter.bracket', foreground: '9aa2ae' },
      { token: 'operator', foreground: 'aab3bf' },
    ],
    colors: {
      'editor.background': ED_BG,
      'editor.foreground': '#d7dce3',
      'editorLineNumber.foreground': '#454e59',
      'editorLineNumber.activeForeground': '#aeb6c2',
      'editorCursor.foreground': acc,
      'editor.selectionBackground': withAlpha(acc, 0.3),
      'editor.inactiveSelectionBackground': withAlpha(acc, 0.16),
      'editor.lineHighlightBackground': mixHex(ED_BG, acc, 0.1),
      'editorIndentGuide.background': '#262d36',
      'editorIndentGuide.activeBackground': '#39414d',
      'editorGutter.background': ED_BG,
      'editorWhitespace.foreground': '#2e3540',
      'editorBracketMatch.background': withAlpha(acc, 0.2),
      'editorBracketMatch.border': withAlpha(acc, 0.45),
      'editorBracketHighlight.foreground1': '#8fa1b8',
      'editorBracketHighlight.foreground2': '#b09a7e',
      'editorBracketHighlight.foreground3': '#7ea3b0',
      'editorError.foreground': '#e5484d',
      'editorWarning.foreground': '#e0a52d',
      'editorOverviewRuler.errorForeground': withAlpha('#e5484d', 0.67),
      'editorOverviewRuler.warningForeground': withAlpha('#e0a52d', 0.67),
      'editorWidget.background': '#1a1f27',
      'editorWidget.border': '#2c3440',
      'editorSuggestWidget.background': '#1a1f27',
      'editorSuggestWidget.border': '#2c3440',
      'editorSuggestWidget.selectedBackground': withAlpha(acc, 0.22),
      'editorHoverWidget.background': withAlpha('#1a1f27', 0.94),
      'editorHoverWidget.border': '#2c3440',
      'scrollbarSlider.background': withAlpha('#ffffff', 0.08),
      'scrollbarSlider.hoverBackground': withAlpha('#ffffff', 0.14),
      'scrollbarSlider.activeBackground': withAlpha('#ffffff', 0.2),
    },
  });
  // 浅色一套：纸底（和画布同色）、深字，语法配色和深色同一色相、明度压到浅底上看得清
  monaco.editor.defineTheme('sncc-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '5f6e7a', fontStyle: 'italic' },
      { token: 'keyword', foreground: '1660c9' },
      { token: 'number', foreground: 'a85a1d' },
      { token: 'string', foreground: '337a35' },
      { token: 'string.escape', foreground: '55953f' },
      { token: 'type', foreground: '0d8a60' },
      { token: 'identifier', foreground: '2b3036' },
      { token: 'preprocessor', foreground: '1179a5' },
      { token: 'delimiter', foreground: '5d6672' },
      { token: 'delimiter.bracket', foreground: '636c78' },
      { token: 'operator', foreground: '465059' },
    ],
    colors: {
      'editor.background': ED_BG_LIGHT,
      'editor.foreground': '#2b3036',
      'editorLineNumber.foreground': '#9aa1a9',
      'editorLineNumber.activeForeground': '#5c6670',
      'editorCursor.foreground': acc,
      'editor.selectionBackground': withAlpha(acc, 0.28),
      'editor.inactiveSelectionBackground': withAlpha(acc, 0.14),
      'editor.lineHighlightBackground': mixHex(ED_BG_LIGHT, acc, 0.09),
      'editorIndentGuide.background': '#dcd9cd',
      'editorIndentGuide.activeBackground': '#c2bfb2',
      'editorGutter.background': ED_BG_LIGHT,
      'editorWhitespace.foreground': '#d5d2c5',
      'editorBracketMatch.background': withAlpha(acc, 0.22),
      'editorBracketMatch.border': withAlpha(acc, 0.5),
      'editorBracketHighlight.foreground1': '#4a6a94',
      'editorBracketHighlight.foreground2': '#8f6437',
      'editorBracketHighlight.foreground3': '#25708a',
      'editorError.foreground': '#cc3a3f',
      'editorWarning.foreground': '#b8821f',
      'editorOverviewRuler.errorForeground': withAlpha('#cc3a3f', 0.67),
      'editorOverviewRuler.warningForeground': withAlpha('#b8821f', 0.67),
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#d9d6c9',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#d9d6c9',
      'editorSuggestWidget.selectedBackground': withAlpha(acc, 0.2),
      'editorHoverWidget.background': withAlpha('#ffffff', 0.96),
      'editorHoverWidget.border': '#d9d6c9',
      'scrollbarSlider.background': withAlpha('#000000', 0.14),
      'scrollbarSlider.hoverBackground': withAlpha('#000000', 0.22),
      'scrollbarSlider.activeBackground': withAlpha('#000000', 0.3),
    },
  });
}

// ───────────── 寄存器 / 位 / 写法的中文说明（补全 + 悬停共用） ─────────────

interface IntelInfo {
  /** reg = 特殊功能寄存器，bit = 位，kw = C51 课本写法，ckw = C 语言关键字（R05 #6 补全） */
  kind: 'reg' | 'bit' | 'kw' | 'ckw';
  /** 一句话：是什么 */
  doc: string;
  /** 常用写法（可省） */
  sample?: string;
}

const INTEL_LIST: Array<[string, IntelInfo]> = [
  ['P0', {
    kind: 'reg',
    doc: 'P0 口：P0.0~P0.7 共 8 根输入/输出引脚。它是「漏极开路」输出，当普通 I/O 用时通常要接上拉电阻。接数码管、LCD1602 的数据口最常见。',
    sample: 'P0 = 0xC0;          // 整个口一起输出\nsbit P0_0 = P0^0;   // 单独控制 P0.0',
  }],
  ['P1', {
    kind: 'reg',
    doc: 'P1 口：8 根通用 I/O，内部带上拉电阻，点灯、接按键最常用的口。',
    sample: 'P1 = 0xFE;         // P1.0 输出低电平，其余高\nsbit LED = P1^0;   // 起别名后 LED = 0; 就是点亮',
  }],
  ['P2', {
    kind: 'reg',
    doc: 'P2 口：8 根通用 I/O，接多位数码管时常用整个口送位选或段码。',
    sample: 'P2 = 0x01;   // 选中第 1 位数码管（位选）',
  }],
  ['P3', {
    kind: 'reg',
    doc: 'P3 口：8 根 I/O，每根还有第二功能：P3.0/P3.1 是串口收发（RXD/TXD），P3.2/P3.3 是外部中断 0/1，P3.4/P3.5 是定时器 0/1 的外部计数输入。',
  }],
  ['TMOD', {
    kind: 'reg',
    doc: '定时器方式寄存器：低 4 位管定时器0，高 4 位管定时器1。方式设错定时就不准。',
    sample: 'TMOD = 0x01;   // 定时器0：方式1（16 位定时）\nTMOD = 0x20;   // 定时器1：方式2（当串口波特率发生器）',
  }],
  ['TCON', {
    kind: 'reg',
    doc: '定时器控制寄存器：TR0/TR1 是启动开关，TF0/TF1 是「计满了」标志，低 4 位是外部中断的 IE0/IE1、IT0/IT1。',
    sample: 'TR0 = 1;   // 启动定时器0\nIT0 = 1;   // 外部中断0 下降沿触发',
  }],
  ['TH0', {
    kind: 'reg',
    doc: '定时器0 计数初值的高 8 位。11.0592MHz 定时 50ms 就是 0x4C。',
    sample: 'TH0 = (65536 - 46080) / 256;   // 50ms 初值高 8 位',
  }],
  ['TL0', {
    kind: 'reg',
    doc: '定时器0 计数初值的低 8 位。中断里要重新装初值，不然只会定时一次。',
    sample: 'TL0 = (65536 - 46080) % 256;   // 50ms 初值低 8 位',
  }],
  ['TH1', {
    kind: 'reg',
    doc: '定时器1 计数初值的高 8 位。串口 9600 波特率（11.0592MHz）标准写法就是 0xFD。',
    sample: 'TH1 = 0xFD;   // 9600 波特率',
  }],
  ['TL1', {
    kind: 'reg',
    doc: '定时器1 计数初值的低 8 位。方式2（波特率发生器）下 TH1 会自动重装进 TL1，两个写成一样的。',
    sample: 'TL1 = 0xFD;',
  }],
  ['SCON', {
    kind: 'reg',
    doc: '串口控制寄存器：选工作方式、允许接收。收发完成标志 RI/TI 也在里面。',
    sample: 'SCON = 0x50;   // 方式1：8 位 UART + 允许接收',
  }],
  ['SBUF', {
    kind: 'reg',
    doc: '串口收发共用的数据缓冲：写它 = 发送，读它 = 接收。发完 TI 变 1、收完 RI 变 1，都要软件清 0。',
    sample: 'SBUF = ch;              // 把一个字节发出去\nwhile (!TI); TI = 0;    // 等发完，清标志',
  }],
  ['PCON', {
    kind: 'reg',
    doc: '电源控制寄存器。平时只用最高位 SMOD：SMOD = 1 时串口波特率加倍。',
    sample: 'PCON |= 0x80;   // 波特率加倍：9600 变 19200',
  }],
  ['IE', {
    kind: 'reg',
    doc: '中断允许寄存器：EA 是总开关，其余位分别允许各路中断。按位写更直观（EA = 1; ET0 = 1;）。',
    sample: 'EA = 1;    // 总开关，不开谁都不响应\nIE = 0x82; // 等价于 EA=1、ET0=1',
  }],
  ['IP', {
    kind: 'reg',
    doc: '中断优先级寄存器：对应位 = 1 的那路中断优先响应。课本例程基本不用动它。',
  }],
  ['T2CON', {
    kind: 'reg',
    doc: '定时器2 控制寄存器（52 单片机才有定时器2）：启动位 TR2、工作方式都在这里，课本例程很少用。',
  }],
  ['RCAP2H', {
    kind: 'reg',
    doc: '定时器2 的重装初值高 8 位，和 RCAP2L 一起放初值，配合 T2CON 使用。',
  }],
  ['RCAP2L', {
    kind: 'reg',
    doc: '定时器2 的重装初值低 8 位。',
  }],
  ['TH2', {
    kind: 'reg',
    doc: '定时器2 的计数高 8 位，TR2 = 1 才开始计数。',
  }],
  ['TL2', {
    kind: 'reg',
    doc: '定时器2 的计数低 8 位。',
  }],
  ['EA', {
    kind: 'bit',
    doc: '总中断开关：EA = 1 才允许响应任何中断，EA = 0 全部不响应。开任何中断前先写它。',
  }],
  ['ET0', {
    kind: 'bit',
    doc: '定时器0 中断允许位：ET0 = 1 且 EA = 1，定时器0 计满就进中断服务程序（interrupt 1）。',
  }],
  ['ET1', {
    kind: 'bit',
    doc: '定时器1 中断允许位：ET1 = 1 且 EA = 1，定时器1 计满进中断（interrupt 3）。',
  }],
  ['ET2', {
    kind: 'bit',
    doc: '定时器2 中断允许位（52 才有），对应 interrupt 5。',
  }],
  ['EX0', {
    kind: 'bit',
    doc: '外部中断0 允许位：EX0 = 1 时，P3.2 引脚上的信号能触发中断（interrupt 0）。',
  }],
  ['EX1', {
    kind: 'bit',
    doc: '外部中断1 允许位：信号从 P3.3 引脚进来，对应 interrupt 2。',
  }],
  ['ES', {
    kind: 'bit',
    doc: '串口中断允许位：ES = 1 且 EA = 1，每收/发完一个字节进一次中断（interrupt 4）。',
  }],
  ['TR0', {
    kind: 'bit',
    doc: '定时器0 启动位：TR0 = 1 开始计数，TR0 = 0 停下。',
  }],
  ['TR1', {
    kind: 'bit',
    doc: '定时器1 启动位：TR1 = 1 开始计数。串口初始化的最后一句就是 TR1 = 1;。',
  }],
  ['TR2', {
    kind: 'bit',
    doc: '定时器2 启动位（52 才有）。',
  }],
  ['TF0', {
    kind: 'bit',
    doc: '定时器0 溢出标志：计满自动变 1。开了中断会自动进服务程序并清 0，查询方式要自己写 TF0 = 0;。',
  }],
  ['TF1', {
    kind: 'bit',
    doc: '定时器1 溢出标志，含义和 TF0 一样。',
  }],
  ['TF2', {
    kind: 'bit',
    doc: '定时器2 溢出标志（52 才有），要软件清 0。',
  }],
  ['EXF2', {
    kind: 'bit',
    doc: '定时器2 的外部触发标志（T2EX/P1.1 引脚捕捉时置位），要软件清 0。',
  }],
  ['TI', {
    kind: 'bit',
    doc: '发送完成标志：一个字节发完硬件置 1，必须软件清零（TI = 0;）才能等下一次。',
  }],
  ['RI', {
    kind: 'bit',
    doc: '接收完成标志：收到一个字节硬件置 1，读完 SBUF 后软件清零（RI = 0;）。',
  }],
  ['REN', {
    kind: 'bit',
    doc: '串口允许接收位：REN = 1 才会收。SCON = 0x50 里低 4 位那个 1 就是它。',
  }],
  ['SM0', {
    kind: 'bit',
    doc: '串口方式选择位（和 SM1 搭配）：01 = 方式1，最常用的 8 位 UART。',
  }],
  ['SM1', {
    kind: 'bit',
    doc: '串口方式选择位：SCON = 0x50 就是 SM0/SM1 = 01（方式1）。',
  }],
  ['sbit', {
    kind: 'kw',
    doc: 'C51 写法：给一根引脚或一个位起别名，之后像变量一样读写。编译时会自动转成 SDCC 认的 __sbit __at。',
    sample: 'sbit LED = P1^0;   // 之后 LED = 0; LED = 1; 控制的就是 P1.0',
  }],
  ['code', {
    kind: 'kw',
    doc: 'C51 写法：把数组放进程序存储器（Flash），不占宝贵的 RAM。段码表、字库都要加它。会自动转成 __code。',
    sample: 'unsigned char code tab[] = {0xC0, 0xF9, 0xA4};',
  }],
  ['data', {
    kind: 'kw',
    doc: 'C51 写法：变量放片内低 128 字节 RAM（不写也是默认这里）。访问最快，空间最少，要省着用。',
    sample: 'unsigned char data cnt = 0;',
  }],
  ['idata', {
    kind: 'kw',
    doc: 'C51 写法：变量放片内全部 256 字节 RAM（含高 128 字节，52 单片机才有）。',
    sample: 'unsigned char idata buf[16];',
  }],
  ['xdata', {
    kind: 'kw',
    doc: 'C51 写法：变量放片外 RAM。STC89C52RC 没有片外 RAM，别用它。',
    sample: 'unsigned int xdata table[256];',
  }],
  ['interrupt', {
    kind: 'kw',
    doc: 'C51 写法：中断服务程序。函数名任意，后面的数字是中断号：外部中断0=0，定时器0=1，外部中断1=2，定时器1=3，串口=4。会自动转成 __interrupt。',
    sample: 'void timer0_isr(void) interrupt 1\n{\n    // 定时器0 计满 50ms 来一次\n}',
  }],
  ['using', {
    kind: 'kw',
    doc: 'C51 写法：指定中断用哪组工作寄存器（R0~R7 共 4 组），能加快中断进出。不写也能对，课本例程一般省略。',
  }],
];

const C_KEYWORDS: Array<[string, IntelInfo]> = [
  ['#include', {
    kind: 'ckw',
    doc: '把头文件的内容搬进来：P0、TMOD 这些寄存器的名字都在 reg52.h 里，程序开头先写它。',
    sample: '#include <reg52.h>',
  }],
  ['#define', {
    kind: 'ckw',
    doc: '起一个常数名字：编译时把名字整个换成后面的数，不占内存。名字习惯全大写。',
    sample: '#define LED_ON 0',
  }],
  ['void', {
    kind: 'ckw',
    doc: '「没有类型」：函数不返回值、或不需要参数时写它。',
    sample: 'void main(void)\n{\n}',
  }],
  ['main', {
    kind: 'ckw',
    doc: '程序入口：单片机复位后从这里开始跑。每个程序必须有一个 main。',
    sample: 'void main(void)\n{\n    while (1)\n    {\n        // 程序在这里不停地转\n    }\n}',
  }],
  ['while', {
    kind: 'ckw',
    doc: '条件成立就一直循环。while (1) 是「永远循环」，单片机程序的主循环都这么写。',
    sample: 'while (1)\n{\n    P1 = 0xFE;   // 反复把 0xFE 送到 P1 口\n}',
  }],
  ['for', {
    kind: 'ckw',
    doc: '知道要循环几次时用它。也常拿来做软件延时。',
    sample: 'unsigned int i;\nfor (i = 0; i < 110; i++)\n    ;   // 空语句：纯粹耗时间（延时）',
  }],
  ['if', {
    kind: 'ckw',
    doc: '条件成立才执行。配合 else：不成立时走另一条路。',
    sample: 'if (KEY == 0)      // 按键按下（低电平）\n    P1 = 0x00;\nelse\n    P1 = 0xFF;',
  }],
  ['else', {
    kind: 'ckw',
    doc: '跟在 if 后面：条件不成立时走这里。',
    sample: 'if (a > b)\n    max = a;\nelse\n    max = b;',
  }],
  ['do', {
    kind: 'ckw',
    doc: '先干一次再判断条件的循环（while 是先判断）。至少执行一次。',
    sample: 'do\n{\n    i++;\n} while (i < 10);   // 注意结尾的分号',
  }],
  ['switch', {
    kind: 'ckw',
    doc: '按一个值分几路走（比如按键选花样）。每个 case 结尾记得 break。',
    sample: 'switch (mode)\n{\n    case 0:\n        P1 = 0xFE;\n        break;\n    default:\n        break;\n}',
  }],
  ['case', {
    kind: 'ckw',
    doc: 'switch 里的一路：值对上就从这里进。',
    sample: 'case 1:\n    P1 = 0x0F;\n    break;',
  }],
  ['default', {
    kind: 'ckw',
    doc: 'switch 里哪一路都没对上时走这里。',
    sample: 'default:\n    break;',
  }],
  ['break', {
    kind: 'ckw',
    doc: '跳出当前这层循环或 switch。只跳一层，外层循环还在。',
    sample: 'while (1)\n{\n    if (KEY == 0) break;   // 按下就离开循环\n}',
  }],
  ['continue', {
    kind: 'ckw',
    doc: '跳过这一轮剩下的部分，直接进下一轮循环（循环本身不停）。',
    sample: 'for (i = 0; i < 8; i++)\n{\n    if (i == 3) continue;   // 第 3 个跳过不处理\n}',
  }],
  ['return', {
    kind: 'ckw',
    doc: '函数到这里就回去。有返回值的函数要带回一个值。',
    sample: 'unsigned char add(unsigned char a, unsigned char b)\n{\n    return a + b;\n}',
  }],
  ['unsigned char', {
    kind: 'ckw',
    doc: '最常用的变量类型：0~255 的整数，正好 1 个字节。单片机里能省则省。',
    sample: 'unsigned char cnt = 0;   // 8 位无符号：0~255',
  }],
  ['unsigned int', {
    kind: 'ckw',
    doc: '0~65535 的整数，占 2 个字节（SDCC 里低字节在前）。延时、计数常用它。',
    sample: 'unsigned int ms = 500;   // 16 位无符号：0~65535',
  }],
  ['int', {
    kind: 'ckw',
    doc: '带符号整数（-32768~32767）。没必要时用 unsigned char 更省内存。',
    sample: 'int delta = -5;',
  }],
  ['char', {
    kind: 'ckw',
    doc: '一个字节，常拿来放字符（实际存的是它的编号，如 \'A\' 是 65）。',
    sample: 'char c = \'A\';',
  }],
  ['long', {
    kind: 'ckw',
    doc: '4 字节整数（范围大，但 51 上算得慢），除非必要别用。',
    sample: 'unsigned long ticks = 0;',
  }],
  ['bit', {
    kind: 'ckw',
    doc: 'C51 写法：一个位（0 或 1），片内位寻址区只占 1 个位。',
    sample: 'bit flag = 0;   // 只装 0 或 1',
  }],
  ['sfr', {
    kind: 'ckw',
    doc: 'C51 写法：声明一个特殊功能寄存器（课本讲原理用，平时 reg52.h 都帮你声明好了）。',
    sample: 'sfr P1 = 0x90;',
  }],
  ['const', {
    kind: 'ckw',
    doc: '只读：写上后编译器帮你盯着，谁改它就报错。',
    sample: 'const unsigned char LIMIT = 100;',
  }],
  ['sizeof', {
    kind: 'ckw',
    doc: '算一个类型/变量占几个字节，编译时就算好。',
    sample: 'unsigned char n = sizeof(unsigned int);   // n = 2',
  }],
  ['goto', {
    kind: 'ckw',
    doc: '无条件跳到标号处。课本不推荐用，会把程序绕乱，尽量用循环和函数。',
    sample: 'goto cleanup;\n/* … */\ncleanup:\n    return;',
  }],
  ['typedef', {
    kind: 'ckw',
    doc: '给类型起别名。进阶写法，课本例程很少用。',
    sample: 'typedef unsigned char u8;',
  }],
  ['struct', {
    kind: 'ckw',
    doc: '把几个变量捆成一包（结构体）。',
    sample: 'struct point { unsigned char x; unsigned char y; };\nstruct point p;',
  }],
];

/** C 关键字并进同一张表：悬停 / 补全都认 */
const INTEL: ReadonlyMap<string, IntelInfo> = new Map([...INTEL_LIST, ...C_KEYWORDS] as Array<[string, IntelInfo]>);
/** 补全候选的完整顺序（寄存器 / 位 / C51 写法 + C 关键字） */
const ALL_WORD_LIST: ReadonlyArray<readonly [string, IntelInfo]> = [...INTEL_LIST, ...C_KEYWORDS];
/** 带井号的关键字的插入文本（模板：Tab 跳到尖括号里改头文件名） */
const HASH_INSERT: Readonly<Record<string, string>> = {
  '#include': '#include <${1:reg52.h}>',
  '#define': '#define ${1:NAME} ${2:0}',
};

function intelDoc(name: string, info: IntelInfo): string {
  return info.sample ? `${info.doc}\n\n\`\`\`c\n${info.sample}\n\`\`\`` : info.doc;
}

// ───────────── 代码片段（真 SDCC 编译验证过，见 work/w1/run-verify.mjs） ─────────────

interface SnippetDef {
  /** 补全列表里显示的触发词（打这个词再回车） */
  label: string;
  detail: string;
  /** 要插入的代码。占位符只有 ${1:默认值} 和光标 $0 两种 */
  code: string;
}

/** 片段真身。work/w1/snippets-check.mjs 会在打包后核对它和验证过的文本一字不差 */
export const SNIPPETS: SnippetDef[] = [
  {
    label: 'main',
    detail: '程序骨架：#include <reg52.h> + main 大循环',
    code: `#include <reg52.h>

void main(void)
{
    while (1)
    {
\${1:/* 主循环：程序在这里不停地转 */}
    }
}
`,
  },
  {
    label: 'delay',
    detail: '延时函数：delay_ms(ms)，软件延时',
    code: `/* 软件延时：大约 ms 毫秒（11.0592MHz 的粗略值，要准请用定时器） */
void delay_ms(unsigned int ms)
{
    unsigned int i;
    while (ms--)
    {
        for (i = 0; i < 110; i++)
            ;
    }
}
`,
  },
  {
    label: 'sbit',
    detail: '给引脚起别名：sbit 名字 = P1^0;',
    code: `sbit \${1:LED} = P1^0;    /* 给 P1.0 起别名；写 LED = 0 让它输出低电平 */
`,
  },
  {
    label: 'timer0',
    detail: '定时器0：每 50ms 进一次中断（初始化 + 服务程序）',
    code: `/* 定时器0：11.0592MHz 晶振，每 50ms 进一次中断 */
void timer0_init(void)
{
    TMOD = 0x01;                  /* 定时器0 用方式1：16 位定时 */
    TH0 = (65536 - 46080) / 256;  /* 50ms 对应的计数初值（高 8 位） */
    TL0 = (65536 - 46080) % 256;  /* 低 8 位 */
    ET0 = 1;                      /* 允许定时器0 中断 */
    EA = 1;                       /* 打开总中断开关 */
    TR0 = 1;                      /* 启动定时器0 */
}

void timer0_isr(void) interrupt 1   /* 定时器0 的中断服务程序 */
{
    TH0 = (65536 - 46080) / 256;  /* 重装初值：不加这句只会定时一次 */
    TL0 = (65536 - 46080) % 256;
$0
}
`,
  },
  {
    label: 'uart',
    detail: '串口初始化：9600 波特率（11.0592MHz）',
    code: `/* 串口初始化：方式1、9600 波特率（11.0592MHz 晶振）。
   发送一个字节：SBUF = 那个字节;  等 TI 变 1 再发下一个。
   接收：等 RI 变 1，读 SBUF；不用中断收发就不用开 ES。 */
void uart_init(void)
{
    SCON = 0x50;   /* 方式1：8 位 UART，允许接收 */
    TMOD |= 0x20;  /* 定时器1 用方式2，专职当波特率发生器 */
    TH1 = 0xFD;    /* 9600 波特率的初值 */
    TL1 = 0xFD;
    TR1 = 1;       /* 启动定时器1 */
}
`,
  },
  {
    label: 'int0',
    detail: '外部中断0 服务程序模板',
    code: `/* 用之前要在初始化里开：IT0 = 1; EX0 = 1; EA = 1; */
void int0_isr(void) interrupt 0   /* 外部中断0：信号从 P3.2 引脚进来 */
{
$0
}
`,
  },
  {
    label: 'segtable',
    detail: '数码管段码表（code 数组，不占 RAM）',
    code: `unsigned char code \${1:seg_table}[] = {0xC0, 0xF9, 0xA4, 0xB0, 0x99, 0x92, 0x82, 0xF8};  /* 共阳数码管 0~7 的段码，查表送 P0 */
`,
  },
];

/** 片段 → 可编译的纯文本（${1:x} 换成 x，$0 删掉），给补全预览用 */
function snippetPlain(code: string): string {
  return code.replace(/\$\{1:([^}]*)\}/g, '$1').replace(/\$0/g, '');
}

// ───────────── 全角标点检测 ─────────────
// 和本机编译服务用的是同一套（keil2sdcc 的 detectFullwidthPunctuation，R05 #4）：
// 编辑器里当场标的黄波浪线，和编译输出里的警告一条不差、文案一字不差。
// 覆盖全角区全部字符 + 全角空格 + 不间断空格这类“看不见的字符”+ 代码位置的一切中文；
// 注释和字符串里写中文不误报（那里写中文是正常的）。

/** 全角提示在编辑器 marker 上统一署的名 */
const FW_SOURCE = 'SNCC';

// ───────────── 补全 / 悬停（整个应用注册一次） ─────────────

let intelRegistered = false;
function registerIntel(): void {
  if (intelRegistered) return;
  intelRegistered = true;

  monaco.languages.registerCompletionItemProvider('c', {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      if (!word.word) return { suggestions: [] };
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      // 学生已经敲了 “#” 的话（# 的光标在它后面），插入文本就不再带 “#”，免得变成 ##include
      const hashBefore = position.lineNumber >= 1 && word.startColumn >= 2
        ? model.getLineContent(position.lineNumber)[word.startColumn - 2] === '#'
        : false;
      const kindOf = (info: IntelInfo): monaco.languages.CompletionItemKind =>
        info.kind === 'reg'
          ? monaco.languages.CompletionItemKind.Variable
          : info.kind === 'bit'
            ? monaco.languages.CompletionItemKind.Constant
            : monaco.languages.CompletionItemKind.Keyword;
      const detailOf = (info: IntelInfo): string =>
        info.kind === 'reg'
          ? '特殊功能寄存器'
          : info.kind === 'bit'
            ? '位（可单独读写）'
            : info.kind === 'ckw'
              ? 'C 语言关键字'
              : 'C51 课本写法';
      const suggestions: monaco.languages.CompletionItem[] = [];
      for (const [name, info] of ALL_WORD_LIST) {
        // “#include / #define”这类带井号的：插入整句（井号已经敲过就去掉），并按片段处理模板
        const isHash = name.startsWith('#');
        const body = isHash ? HASH_INSERT[name] : name;
        const insertText = isHash && hashBefore ? body.replace(/^#/, '') : body;
        suggestions.push({
          label: name,
          kind: kindOf(info),
          detail: detailOf(info),
          documentation: { value: intelDoc(name, info) },
          insertText,
          insertTextRules: isHash ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range,
          sortText: `0${name.replace(/^#/, '')}`, // 排在自带关键字前面（井号不参与排序，inc 打头也能排进来）
        });
      }
      for (const sn of SNIPPETS) {
        suggestions.push({
          label: sn.label,
          kind: monaco.languages.CompletionItemKind.Snippet,
          detail: sn.detail,
          documentation: { value: `\`\`\`c\n${snippetPlain(sn.code)}\n\`\`\`` },
          insertText: sn.code,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
          sortText: `1${sn.label}`,
        });
      }
      return { suggestions };
    },
  });

  monaco.languages.registerHoverProvider('c', {
    provideHover(model, position) {
      const w = model.getWordAtPosition(position);
      if (!w) return null;
      const info = INTEL.get(w.word);
      if (!info) return null;
      const kindName =
        info.kind === 'reg'
          ? '特殊功能寄存器'
          : info.kind === 'bit'
            ? '位（可单独读写）'
            : info.kind === 'ckw'
              ? 'C 语言关键字'
              : 'C51 课本写法';
      return {
        range: new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn),
        contents: [
          { value: `**${w.word}** · ${kindName}` },
          { value: intelDoc(w.word, info) },
        ],
      };
    },
  });
}

// ───────────── 编辑器外观设置（存 localStorage） ─────────────

const LS_EDITOR_PREFS = 'sncc.editor.v1';
/** 字号档位（R05 #2：教室投影后排要看清，加到 24）。Ctrl+滚轮在这几档里一格一格走，见下面的「Ctrl + 滚轮」 */
const FONT_SIZES = [12, 13, 14, 16, 18, 20, 24];

interface EditorPrefs {
  fontSize: number;
  minimap: boolean;
  wordWrap: boolean;
}

function loadEditorPrefs(): EditorPrefs {
  const fallback: EditorPrefs = { fontSize: 14, minimap: false, wordWrap: false };
  try {
    const raw = localStorage.getItem(LS_EDITOR_PREFS);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<EditorPrefs>;
    return {
      fontSize: FONT_SIZES.includes(p.fontSize ?? 14) ? (p.fontSize as number) : fallback.fontSize,
      minimap: typeof p.minimap === 'boolean' ? p.minimap : fallback.minimap,
      wordWrap: typeof p.wordWrap === 'boolean' ? p.wordWrap : fallback.wordWrap,
    };
  } catch {
    return fallback;
  }
}

// ───────────── 小图标（内联 SVG，16px、描边 1.6、圆头） ─────────────

function IconPlay() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M5.2 3.6 12 8l-6.8 4.4z" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}
/** 「编译并运行」专用：圆圈里的三角。以前它和「运行」用同一个裸 ▶，两个按钮分不清（R2 体检 #10） */
function IconBuildRun() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6.7 5.5 10.8 8l-4.1 2.5z" fill="currentColor" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  );
}
function IconPause() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M5.5 4v8M10.5 4v8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function IconStep() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M3 5.5h8.5M9 2.5l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="11" cy="11.5" r="1.7" fill="currentColor" />
    </svg>
  );
}
function IconReset() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M13 8a5 5 0 1 1-1.55-3.62" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M13.2 2.7v2.6h-2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconSliders() {
  return (
    <svg className="ed-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="6" cy="4.5" r="1.7" fill="currentColor" />
      <circle cx="10.5" cy="8" r="1.7" fill="currentColor" />
      <circle cx="5" cy="11.5" r="1.7" fill="currentColor" />
    </svg>
  );
}

// ───────────── 组件 ─────────────

const RunBadge: Record<string, { text: string; cls: string }> = {
  empty: { text: '还没运行', cls: 'idle' },
  ready: { text: '就绪', cls: 'ready' },
  running: { text: '运行中', cls: 'run' },
  paused: { text: '已暂停', cls: 'pause' },
};

/** 打字 → 通知 store 的延迟；失焦/编译前会立刻补发，所以短一点没关系 */
const PUSH_DEBOUNCE_MS = 300;
/** 全角标点扫描的防抖 */
const SCAN_DEBOUNCE_MS = 450;

export function Editor() {
  const hostRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  /** 外部整篇替换源码时置位，让内容监听别把「别人改的」当成「我打的」 */
  const applying = useRef(false);
  /** 我们最后一次交给 store / 从 store 收下的源码；订阅里用它区分外部改动 */
  const expectedSource = useRef<string>(appStore.get().project.source);
  const pushTimer = useRef<number | undefined>(undefined);
  const scanTimer = useRef<number | undefined>(undefined);
  const posRef = useRef<HTMLSpanElement>(null);

  const [prefs, setPrefs] = useState<EditorPrefs>(loadEditorPrefs);
  const [prefsOpen, setPrefsOpen] = useState(false);
  /** 有还没编译过的改动（文件名旁的小黄点） */
  const [dirty, setDirty] = useState(false);
  /** 中文右键菜单：屏幕坐标（Monaco 自带菜单全英文，见 R05 #8；创建参数里 contextmenu:false 已关掉它） */
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  /** 编译前焦点在不在编辑器里（Q28）：在按钮 onMouseDown 时记（那一刻焦点还没被点按钮挪走），编译完还回去 */
  const focusReturn = useRef(false);
  /** 编辑器此刻有没有文字焦点（onDidFocusEditorText / onDidBlurEditorWidget 维护） */
  const editorFocused = useRef(false);
  /** 上一帧的 building：用来抓「编译开始 / 结束」的沿 */
  const prevBuilding = useRef(false);

  // React 只订低频状态；打字、仿真帧都不碰这些
  const runState = useApp((s) => s.runState);
  const buildInfo = useApp((s) => s.build);
  const building = useApp((s) => s.building);
  const breakpoints = useApp((s) => s.breakpointLines);
  const jump = useApp((s) => s.jump);
  const speed = useApp((s) => s.speed);
  const sceneryColor = useApp((s) => s.sceneryColor);
  // 深浅主题（R2 体检 B8）：浅色下编辑器换 sncc-light，不再顶着大黑窟窿
  const colorTheme = useApp((s) => s.settings.theme);

  // ── Monaco 只建一次 ──
  useEffect(() => {
    if (!hostRef.current) return;
    registerIntel();
    const ed = monaco.editor.create(hostRef.current, {
      value: appStore.get().project.source,
      language: 'c',
      theme: 'sncc',
      automaticLayout: true,
      glyphMargin: true,
      lineNumbersMinChars: 3,
      fontSize: prefs.fontSize,
      lineHeight: Math.round(prefs.fontSize * 1.6),
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      fontLigatures: false, // 连字会把 != 显示成 ≠，对初学者反而难认
      minimap: { enabled: prefs.minimap, renderCharacters: false },
      wordWrap: prefs.wordWrap ? 'on' : 'off',
      scrollBeyondLastLine: false,
      // 缩进和课本 / 例程 / 内置片段统一成 4 空格（R05 #12：以前编辑器 2 格、片段 4 格，两套并存）
      tabSize: 4,
      insertSpaces: true,
      autoIndent: 'full', // 回车自动缩进
      autoClosingBrackets: 'always', // 自动补右括号 / 引号
      autoClosingQuotes: 'always',
      autoClosingOvertype: 'auto',
      renderLineHighlight: 'all',
      renderLineHighlightOnlyWhenFocus: true,
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: false },
      stickyScroll: { enabled: false },
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'on',
      // 补全菜单 / 悬停说明这类浮层必须留在编辑器内部的 absolute 定位里（false）：
      // 面板 .panel 带 backdrop-filter（styles.css），会成为 fixed 定位的包含块——
      // fixedOverflowWidgets:true 让 Monaco 按浏览器视口给浮层定位，坐标又被面板偏移叠加一次，
      // 实测 1480 宽窗口下补全菜单弹在 x=1946、全屏 2560 下弹在 x=3307，整个出屏（Q28 修复）。
      // 代价：光标停在编辑区最后一行时，菜单底部会被面板的 overflow:hidden 裁掉一截——
      // 比起整个弹到屏幕外（学生什么都看不到）是可以接受的取舍。
      fixedOverflowWidgets: false,
      // 字号的 Ctrl+滚轮缩放不用 Monaco 自带的 mouseWheelZoom：它在编辑器内部另记一个“缩放级数”，
      // 和这里按档位存的字号是两套数，拼在一起会互相追着涨（实测一滚就涨到 110 像素）。
      // 自己在下面按档位走，见「Ctrl + 滚轮」
      // 自带的右键菜单全是英文（Monaco 独立版没有中文语言包）：关掉，右键弹自己的中文菜单，见 onContextMenu
      contextmenu: false,
      padding: { top: 10, bottom: 30 },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      overviewRulerBorder: false,
      // 中文注释、中文串别拦；只盯代码里真正的怪字符
      unicodeHighlight: { ambiguousCharacters: true, invisibleCharacters: true, includeComments: false, includeStrings: false },
      quickSuggestions: { other: true, comments: false, strings: false },
    });
    editorRef.current = ed;
    editorBridge.ed = ed; // 别处的组件（演示模式的字号）从这里拿到编辑器

    // 接管 Monaco 自带键位里会露出英文界面的几个（应用层 App.tsx 只拦浏览器默认行为，管不到编辑器自己的键位）：
    //   F1 → 弹软件自己的帮助中心（store 的 openHelp；Monaco 原本弹的是英文命令面板，q16 实测截图）
    //   Ctrl+Shift+P → 空处理（Monaco 命令面板，整屏英文）
    //   Ctrl+G → 空处理（英文“转到行”弹框，实测 “Current Line: 5, Character: 24...”；行跳转用编译输出的诊断行，有中文入口）
    //   Ctrl+Shift+O → 空处理（英文“转到符号”，C 模型里基本是空的）
    //   Alt+F1 → 空处理（英文“无障碍帮助”弹框）
    // 保留的：Ctrl+F / Ctrl+H / F3 查找替换（图标为主，右键菜单里有中文入口）、Ctrl+Z/Y/X/C/V/A、
    // Ctrl+/ 注释、Ctrl+Enter 下插行这些纯编辑动作——都不弹英文界面（Q28 键位清点，截图在报告里）。
    ed.addCommand(monaco.KeyCode.F1, () => openHelp());
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyP, () => {});
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyG, () => {});
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyO, () => {});
    ed.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.F1, () => {});
    // 创建参数里写的是深色 'sncc'：这里按当前设置把主题拨正（浅色主题 → sncc-light，R2 体检 B8）
    defineSnccTheme({ accent: appStore.get().sceneryColor || undefined, light: appStore.get().settings.theme === 'light' });

    /** 把编辑器当前内容交给 store（防抖补发 / 失焦立刻发） */
    const flushSource = () => {
      if (pushTimer.current !== undefined) {
        window.clearTimeout(pushTimer.current);
        pushTimer.current = undefined;
      }
      const v = ed.getValue();
      if (v !== expectedSource.current) {
        expectedSource.current = v;
        setSource(v);
      }
    };
    const schedulePush = () => {
      if (pushTimer.current !== undefined) window.clearTimeout(pushTimer.current);
      pushTimer.current = window.setTimeout(flushSource, PUSH_DEBOUNCE_MS);
    };

    /** 全角标点扫描：和编译诊断分开一个 owner，互不覆盖 */
    const runScan = () => {
      const model = ed.getModel();
      if (!model) return;
      const markers: editor.IMarkerData[] = detectFullwidthPunctuation(model.getValue()).map((h) => ({
        severity: monaco.MarkerSeverity.Warning,
        startLineNumber: h.line,
        startColumn: h.column,
        endLineNumber: h.line,
        endColumn: h.column + 1,
        message: h.message,
        source: FW_SOURCE,
      }));
      monaco.editor.setModelMarkers(model, 'sncc-fullwidth', markers);
    };
    const scheduleScan = () => {
      if (scanTimer.current !== undefined) window.clearTimeout(scanTimer.current);
      scanTimer.current = window.setTimeout(() => {
        scanTimer.current = undefined;
        runScan();
      }, SCAN_DEBOUNCE_MS);
    };

    ed.onDidChangeModelContent(() => {
      scheduleScan();
      if (applying.current) return;
      setDirty(true);
      schedulePush();
    });

    // 行号旁的空白：断点
    ed.onMouseDown((e) => {
      if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && e.target.position) {
        toggleBreakpoint(e.target.position.lineNumber);
      }
    });

    // 光标位置 → 右下角「行, 列」（直接写 DOM，不走 React）
    ed.onDidChangeCursorPosition((e) => {
      if (posRef.current) posRef.current.textContent = `行 ${e.position.lineNumber}，列 ${e.position.column}`;
    });

    // 界面不设快捷键（App.tsx）：编译运行 / 单步 / 断点都从按钮和行号旁的空白走，编辑器不再注册 F5 / F10 / F9

    // 点按钮时编辑器失焦，把没发出去的改动补交；顺手维护「焦点在不在编辑器里」（Q28 的焦点还原用）
    ed.onDidBlurEditorWidget(() => {
      editorFocused.current = false;
      flushSource();
    });
    ed.onDidFocusEditorText(() => {
      editorFocused.current = true;
    });

    // 外部换了源码（打开工程、载入例程）：整篇替换。打字走的防抖不会进这里
    //（发出去的值先记进 expectedSource），只有 store 里有「别人改的」新值才动编辑器
    const unsubStore = appStore.subscribe(() => {
      const src = appStore.get().project.source;
      const cur = editorRef.current;
      if (!cur || src === expectedSource.current || src === cur.getValue()) return;
      expectedSource.current = src;
      applying.current = true;
      cur.setValue(src);
      applying.current = false;
      setDirty(false);
    });

    scheduleScan(); // 开场也扫一遍（上次留下的代码可能有全角标点）

    return () => {
      unsubStore();
      if (pushTimer.current !== undefined) window.clearTimeout(pushTimer.current);
      if (scanTimer.current !== undefined) window.clearTimeout(scanTimer.current);
      ed.dispose();
      editorRef.current = null;
      editorBridge.ed = null;
    };
    // 只在挂载时跑一次；prefs 用下面的 effect 追加
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Ctrl + 滚轮：字号在档位上走一格（只放大代码，不动整个界面，不算“网页式缩放”）──
  // 用“捕获”方式挂在编辑器面板上，抢在 Monaco 自己的滚动处理前面拿到事件，并且不再往下传
  //（传下去它会顺手把代码滚一行；App.tsx 那个拦“整页缩放”的监听挂在 window 上，本来就要preventDefault，这里拦了也一样）。
  // 触摸板一次手势会连着来很多个小事件，150 毫秒内只算一格，免得一下滑到底
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let lastAt = 0;
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastAt < 150) return;
      lastAt = now;
      const step = e.deltaY < 0 ? 1 : -1;
      setPrefs((p) => {
        const cur = Math.max(0, FONT_SIZES.indexOf(p.fontSize));
        const next = Math.min(FONT_SIZES.length - 1, Math.max(0, cur + step));
        return { ...p, fontSize: FONT_SIZES[next] };
      });
    };
    host.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => host.removeEventListener('wheel', onWheel, { capture: true });
  }, []);

  // ── 外观设置：存本地 + 应用到 Monaco ──
  useEffect(() => {
    try {
      localStorage.setItem(LS_EDITOR_PREFS, JSON.stringify(prefs));
    } catch {
      // 存不下不影响本次使用
    }
    editorRef.current?.updateOptions({
      fontSize: prefs.fontSize,
      lineHeight: Math.round(prefs.fontSize * 1.6),
      minimap: { enabled: prefs.minimap, renderCharacters: false },
      wordWrap: prefs.wordWrap ? 'on' : 'off',
    });
  }, [prefs]);

  // ── 强调色跟每日风景走；深浅主题切换时换对应的编辑器主题 ──
  useEffect(() => {
    defineSnccTheme({ accent: sceneryColor || undefined, light: colorTheme === 'light' });
  }, [sceneryColor, colorTheme]);

  // ── 编译结束后把焦点还给编辑器（Q28）──
  // 学生在编辑器里打字 → 点「编译并运行」：按钮的 onMouseDown 先记下「那一刻焦点在编辑器里」
  //（焦点真正被点按钮挪走发生在 mousedown 的默认动作里，比这晚），编译完了还回去，接着打字就有反应。
  // 编译前焦点本来就在别处（输入框 / 速度下拉 / 点了别的面板）时不抢——focusReturn 记的就是 false。
  // 为什么不在 building 变 true 时才记快照：那次渲染时点击已经把焦点挪到按钮上（按钮随后禁用、焦点落 BODY），
  // 再量就已经量不到「原来在编辑器里」了。
  useEffect(() => {
    const started = prevBuilding.current;
    prevBuilding.current = building;
    if (!started || building) return;
    const wasInEditor = focusReturn.current;
    focusReturn.current = false;
    if (!wasInEditor) return;
    // 编译的几百毫秒里学生要是自己点去了别的输入框，就不抢
    const el = document.activeElement;
    const inOtherInput = el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
    if (!inOtherInput) editorRef.current?.focus();
  }, [building]);

  // ── 编译诊断 → 波浪线（错误红、警告黄），悬停就是中文说明 ──
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const model = ed.getModel();
    if (!model) return;
    const markers: editor.IMarkerData[] = (buildInfo?.diagnostics ?? [])
      .filter((d) => d.line > 0 && d.line <= model.getLineCount())
      .map((d) => ({
        severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        startLineNumber: d.line,
        startColumn: Math.max(1, d.column ?? 1),
        endLineNumber: d.line,
        endColumn: model.getLineMaxColumn(d.line),
        message: `${d.zh}${d.hint ? `\n\n怎么改：${d.hint}` : ''}\n\n（编译器原文：${d.message}）`,
        source: 'SDCC',
      }));
    monaco.editor.setModelMarkers(model, 'sncc', markers);
    setDirty(false); // 这次编译用的就是刚发出去的内容（按钮点击已先失焦补交过）
  }, [buildInfo]);

  // ── 断点标记：实心红点 = 会生效；空心灰点 = 这一行编译后没有机器码，程序不会停（R05 #5 / R06 #5 #6）──
  /** 装饰集合只建一次，之后 set() 覆盖——以前每次新建集合，旧的从不清理，取消断点红点不消失（R06 #6） */
  const bkptCollRef = useRef<editor.IEditorDecorationsCollection | null>(null);
  /** 已经提醒过哪一批“不会生效的断点”（同样一批只说一遍，不反复打扰） */
  const toldInvalidRef = useRef('');
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const coll = bkptCollRef.current ?? (bkptCollRef.current = ed.createDecorationsCollection());
    // “行 → 第一条机器码地址”来自上次编译；编译没通过（或还没编译）时没法判断，都按会生效画
    const { dead: invalid } = classifyBreakpoints(breakpoints, buildInfo?.lines, buildInfo?.ok === true);
    const invalidSet = new Set(invalid);
    coll.set(
      breakpoints.map((line) => {
        const dead = invalidSet.has(line);
        const tip = {
          value: dead
            ? '这一行编译后没有机器码（空行、注释行或只有花括号的行），程序不会在这里停。把断点挪到会执行的语句那一行。'
            : `断点：程序跑到第 ${line} 行会停下来。再点一下行号左边的空白取消。`,
        };
        return {
          range: new monaco.Range(line, 1, line, 1),
          options: {
            isWholeLine: true,
            glyphMarginClassName: dead ? 'bkpt bkpt-ghost' : 'bkpt',
            // 说明挂两处：鼠标停在红点上（glyphMarginHoverMessage）和停在这一行的文字上（hoverMessage）都出。
            // 以前只挂在文字上，学生把鼠标放到红点上反而什么说明都没有
            glyphMarginHoverMessage: tip,
            hoverMessage: tip,
          },
        };
      }),
    );
    if (invalid.length) {
      const key = `${buildInfo?.durationMs ?? ''}|${invalid.join(',')}`;
      if (toldInvalidRef.current !== key) {
        toldInvalidRef.current = key;
        notify('warn', `有 ${invalid.length} 个断点打在不会执行的行上（编辑器里是空心灰点），程序不会在那里停。`);
      }
    }
  }, [breakpoints, buildInfo]);
  useEffect(() => {
    return () => {
      bkptCollRef.current?.set([]); // 卸载时把断点装饰一起带走
    };
  }, []);

  // ── 当前行高亮：直接订仿真状态，不走 React 渲染 ──
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    let last: number | null = null;
    const coll = ed.createDecorationsCollection();
    const update = () => {
      const line = simStore.get().frame.line;
      if (line === last) return;
      last = line;
      coll.set(
        line ? [{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'cur-line' } }] : [],
      );
      if (line && appStore.get().runState === 'paused') ed.revealLineInCenterIfOutsideViewport(line);
    };
    update();
    return simStore.subscribe(update);
  }, []);

  // ── 点了「编译输出」里的某条 → 跳到那一行 ──
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !jump) return;
    ed.revealLineInCenter(jump.line);
    ed.setPosition({ lineNumber: jump.line, column: jump.column ?? 1 });
    ed.focus();
  }, [jump]);

  // ── 「视图」菜单：点外面就关 ──
  useEffect(() => {
    if (!prefsOpen) return;
    const close = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setPrefsOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [prefsOpen]);

  // ── 中文右键菜单：Esc 关 ──
  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctxMenu]);

  /** 右键菜单的一个条目；sep = 只是一条分隔线 */
  interface CtxEntry {
    label?: string;
    keys?: string;
    disabled?: boolean;
    run?: () => void;
    sep?: boolean;
  }

  const closeCtx = () => setCtxMenu(null);
  /** 菜单条目。编辑器不在了就都灰掉，点了没反应也不会报错 */
  const ctxEntries: CtxEntry[] = (() => {
    const ed = editorRef.current;
    const has = (id: string): boolean => !!ed && !!ed.getAction(id);
    const act = (id: string) => () => {
      editorRef.current?.getAction(id)?.run();
    };
    const cmd = (name: string) => () => {
      const e = editorRef.current;
      if (!e) return;
      e.focus(); // 点菜单时焦点跑到菜单按钮上了：先还给编辑器（选区和光标都还在）
      e.trigger('sncc-menu', name, null);
    };
    // 剪切 / 复制 / 粘贴在 Monaco 里是登记给 Ctrl+X / C / V 的“命令”，不是编辑器动作（getAction 找不到它们——
    // 所以这三项以前永远是灰的）。复制 / 剪切这里自己写剪贴板（选中了就写选中的，没选中就写光标所在的这一整行，
    // 和编辑器平时 Ctrl+C / X 的规矩一样）：菜单按钮一点焦点就离开编辑器了，靠编辑器自己那一套在有的环境里写不进去。
    // 粘贴要先读剪贴板：读不到（浏览器没放行）就告诉学生按 Ctrl+V，别让人白点
    const clip = (cut: boolean) => () => {
      const e = editorRef.current;
      const m = e?.getModel();
      if (!e || !m) return;
      e.focus(); // 点菜单时焦点跑到菜单按钮上了：先还给编辑器（选区和光标都还在）
      const sel = e.getSelection();
      if (!sel) return;
      const line = sel.startLineNumber;
      const wholeLine = sel.isEmpty();
      const text = wholeLine ? m.getLineContent(line) + '\n' : m.getValueInRange(sel);
      const range = wholeLine
        ? new monaco.Range(line, 1, line < m.getLineCount() ? line + 1 : line, line < m.getLineCount() ? 1 : m.getLineMaxColumn(line))
        : sel;
      const fallback = () => e.trigger('sncc-menu', cut ? 'cut' : 'copy', null);
      if (!navigator.clipboard) {
        fallback();
        return;
      }
      navigator.clipboard.writeText(text).then(
        () => {
          if (!cut) return;
          e.pushUndoStop();
          e.executeEdits('sncc-menu', [{ range, text: '' }]);
          e.pushUndoStop();
        },
        fallback,
      );
    };
    const paste = () => {
      const e = editorRef.current;
      if (!e) return;
      e.focus();
      void (async () => {
        let text = '';
        try {
          if (!navigator.clipboard) throw new Error('no clipboard api');
          text = await navigator.clipboard.readText();
        } catch {
          notify('warn', '现在读不到剪贴板。把光标放回代码里，按 Ctrl+V 粘贴。');
          return;
        }
        if (!text) {
          notify('info', '剪贴板里没有文字，没东西可粘贴。');
          return;
        }
        e.trigger('sncc-menu', 'paste', { text });
      })();
    };
    const selectAll = () => {
      const ed2 = editorRef.current;
      const m = ed2?.getModel();
      if (ed2 && m) ed2.setSelection(m.getFullModelRange());
    };
    return [
      { label: '撤销', keys: 'Ctrl+Z', disabled: !ed, run: cmd('undo') },
      { label: '重做', keys: 'Ctrl+Y', disabled: !ed, run: cmd('redo') },
      { sep: true },
      { label: '剪切', keys: 'Ctrl+X', disabled: !ed, run: clip(true) },
      { label: '复制', keys: 'Ctrl+C', disabled: !ed, run: clip(false) },
      { label: '粘贴', keys: 'Ctrl+V', disabled: !ed, run: paste },
      { label: '全选', keys: 'Ctrl+A', disabled: !ed, run: selectAll },
      { sep: true },
      { label: '查找 / 替换', keys: 'Ctrl+F', disabled: !has('editor.action.startFindReplaceAction'), run: act('editor.action.startFindReplaceAction') },
    ];
  })();
  const runCtx = (e: CtxEntry): void => {
    e.run?.();
    closeCtx();
  };

  /** 状态胶囊：编译状态一眼看清，有点击时跳到第一条诊断 */
  const diags = buildInfo?.diagnostics ?? [];
  const errCount = diags.filter((d) => d.severity === 'error').length;
  const warnCount = diags.length - errCount;
  let pill: { text: string; cls: string; clickable: boolean; title: string };
  if (building) {
    pill = { text: '编译中…', cls: 'busy', clickable: false, title: '正在让本机编译服务干活' };
  } else if (!buildInfo) {
    pill = { text: '还没编译', cls: 'idle', clickable: false, title: '先点「编译并运行」' };
  } else if (!buildInfo.ok) {
    const canJump = diags.some((d) => d.line > 0);
    pill = {
      text: errCount ? `${errCount} 个错误${warnCount ? ` · ${warnCount} 个警告` : ''}` : '编译没通过',
      cls: 'err',
      clickable: canJump,
      title: canJump ? '点这里跳到第一个问题' : '去下面的「编译输出」看中文说明',
    };
  } else if (warnCount > 0) {
    pill = {
      text: `通过 · ${warnCount} 个警告`,
      cls: 'warn',
      clickable: diags.some((d) => d.line > 0),
      title: '点这里跳到第一个警告',
    };
  } else {
    pill = { text: '编译通过', cls: 'ok', clickable: false, title: '没有警告' };
  }

  const jumpToFirstDiagnostic = () => {
    const ed = editorRef.current;
    if (!ed) return;
    const first =
      diags.find((d) => d.line > 0 && d.severity === 'error') ?? diags.find((d) => d.line > 0);
    if (!first) return;
    ed.revealLineInCenter(first.line);
    ed.setPosition({ lineNumber: first.line, column: Math.max(1, first.column ?? 1) });
    ed.focus();
  };

  const badge = RunBadge[runState];

  return (
    <div className="panel editor-panel">
      <div className="editor-bar" ref={barRef}>
        {/* 第一行：文件标签 + 状态 + 视图 */}
        <div className="ed-row ed-row-tabs">
          <div className="ed-tab" title="当前文件：main.c（仿真程序就这一个文件）">
            <span className="ed-tab-name">main.c</span>
            <span className={`ed-dot${dirty ? ' dirty' : ''}`} title={dirty ? '有还没编译过的改动' : '和上次编译时一致'} />
          </div>
          <span className={`run-badge ${badge.cls}`}>{badge.text}</span>
          <button
            type="button"
            className={`ed-pill ${pill.cls}`}
            onClick={jumpToFirstDiagnostic}
            disabled={!pill.clickable}
            title={pill.title}
          >
            <span className="ed-pill-dot" aria-hidden="true" />
            {pill.text}
          </button>
          <span className="spacer" />
          <div className="ed-view">
            <button
              type="button"
              className={`ed-view-btn${prefsOpen ? ' open' : ''}`}
              onClick={() => setPrefsOpen((o) => !o)}
              title="字号 / 小地图 / 自动换行"
              aria-haspopup="menu"
              aria-expanded={prefsOpen}
            >
              <IconSliders />
              视图
            </button>
            {prefsOpen && (
              <div className="ed-menu" role="menu">
                <div className="ed-menu-label">字号</div>
                <div className="ed-sizes" role="group" aria-label="编辑器字号">
                  {FONT_SIZES.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`ed-size${prefs.fontSize === n ? ' on' : ''}`}
                      aria-pressed={prefs.fontSize === n}
                      onClick={() => setPrefs({ ...prefs, fontSize: n })}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <label className="ed-switch">
                  <input
                    type="checkbox"
                    checked={prefs.minimap}
                    onChange={(e) => setPrefs({ ...prefs, minimap: e.target.checked })}
                  />
                  <span>显示小地图（右侧缩略图）</span>
                </label>
                <label className="ed-switch">
                  <input
                    type="checkbox"
                    checked={prefs.wordWrap}
                    onChange={(e) => setPrefs({ ...prefs, wordWrap: e.target.checked })}
                  />
                  <span>长行自动换行</span>
                </label>
              </div>
            )}
          </div>
        </div>
        {/* 第二行：运行这组最常用的按钮（编译并运行是主按钮）+ 仿真速度 */}
        <div className="ed-row ed-row-actions">
          <button
            className="btn primary sm ed-btn"
            title="编译，然后开跑"
            onMouseDown={() => {
              // Q28：编译完把焦点还给编辑器——在 mousedown（焦点还没走）时记快照
              focusReturn.current = editorFocused.current;
            }}
            onClick={() => void build(true)}
            disabled={building}
          >
            <IconBuildRun />
            <span className="ed-btn-label">{building ? '编译中…' : '编译并运行'}</span>
          </button>
          <button
            className="btn sm ed-btn"
            title={runState === 'running' ? '暂停' : '从停下的地方继续'}
            onClick={toggleRun}
            disabled={runState === 'empty'}
          >
            {runState === 'running' ? <IconPause /> : <IconPlay />}
            <span className="ed-btn-label ed-btn-label-run">{runState === 'running' ? '暂停' : '运行'}</span>
          </button>
          <button
            className="btn sm ed-btn"
            title={
              runState === 'empty'
                ? '先编译，再停在程序的第一步。接着再点一下走一行'
                : '单步：走到下一行源码。停在延时函数里时别一直单步，直接点「运行」让它跑完'
            }
            onClick={() => step('line')}
            disabled={building}
          >
            <IconStep />
            <span className="ed-btn-label ed-btn-label-step">单步</span>
          </button>
          <button className="btn sm ed-btn" title="复位：程序从头开始" onClick={reset} disabled={runState === 'empty' || building}>
            <IconReset />
            <span className="ed-btn-label ed-btn-label-reset">复位</span>
          </button>
          <span className="spacer" />
          <select className="input sm ed-speed" title="仿真速度" value={String(speed)} onChange={(e) => setSpeed(Number(e.target.value))}>
            <option value="0">不限速</option>
            <option value="1">实时</option>
            <option value="0.25">慢 4 倍</option>
            <option value="0.1">慢 10 倍</option>
          </select>
        </div>
      </div>
      <div className="ed-body">
        <div
          ref={hostRef}
          className="editor-host"
          onContextMenu={(e) => {
            // Monaco 自带菜单已关（contextmenu:false）：换成中文菜单。浮层挂 body（面板带毛玻璃会关住浮层）
            e.preventDefault();
            const pad = 8;
            setCtxMenu({
              x: Math.min(e.clientX, window.innerWidth - 200 - pad),
              y: Math.min(e.clientY, window.innerHeight - 300 - pad),
            });
          }}
        />
        <div className="ed-statusbar" aria-hidden="true">
          <span className="ed-keys">断点：点行号左边的空白处打 / 取消。编译运行和单步用上面的按钮</span>
          <span ref={posRef} className="ed-pos">
            行 1，列 1
          </span>
        </div>
      </div>
      {ctxMenu &&
        createPortal(
          // 编辑器面板带 container-type + overflow:hidden，会把 fixed 浮层关在里面（AGENTS 规矩 8）：菜单挂到 body
          <div
            className="ed-ctx-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeCtx();
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="ed-ctx" role="menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
              {ctxEntries.map((item, i) =>
                item.sep ? (
                  <i key={`sep${i}`} className="ed-ctx-sep" aria-hidden />
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    className="ed-ctx-item"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={() => runCtx(item)}
                  >
                    <span>{item.label}</span>
                    {item.keys && <span className="ed-ctx-keys">{item.keys}</span>}
                  </button>
                ),
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
