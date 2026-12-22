/**
 * 资料速查 · 典型接线图（SVG 字符串，纯生成、无状态）。
 * 画法照 docs/DESIGN.md 第 6 节：浅色图纸卡 + 线条 #333，引脚旁有名称。
 * 这里画的是课本上常见的典型接法：LED 低电平点亮、P0 必带上拉、
 * 四位数码管共阳 + PNP 位选、LCD1602 数据线接 P0 + 10k 上拉（例程 lcd1602）、
 * 矩阵键盘行扫低、列读、串口交叉接（例程 uart）。
 * 教材板（木西 MX-MCS51-JCB）的接法和其中几张不同（灯给 1 亮、数码管共阴、键盘在 P2 口），
 * 内置例程照教材板画；每张图下面注了一行教材板的接法，整表在帮助「木西教材板接线速查」。
 * 每张图下面的接线表在 data.ts 里（wireTables）。
 */

const C = '#333';
const C_DIM = '#6b6f66';
const C_ACC = '#b3392f';
const C_VCC = '#2f6b46';
const PAPER = '#f6f5ef';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function line(x1: number, y1: number, x2: number, y2: number, w = 1.4): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C}" stroke-width="${w}" stroke-linecap="round"/>`;
}
function text(x: number, y: number, s: string, opts: { size?: number; fill?: string; anchor?: string; mono?: boolean; bold?: boolean } = {}): string {
  const { size = 12, fill = C, anchor = 'middle', mono = false, bold = false } = opts;
  const fam = mono ? 'Consolas, monospace' : "'Segoe UI', 'Microsoft YaHei', sans-serif";
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-family="${fam}"${bold ? ' font-weight="600"' : ''}>${esc(s)}</text>`;
}
/** 引脚小圆点 */
function dot(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="2.6" fill="${C}"/>`;
}
function box(x: number, y: number, w: number, h: number, label: string, opts: { fill?: string; sub?: string } = {}): string {
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${opts.fill ?? '#eceade'}" stroke="${C}" stroke-width="1.4" rx="6"/>`;
  if (label) s += text(x + w / 2, y + h / 2 + (opts.sub ? -2 : 4), label, { bold: true });
  if (opts.sub) s += text(x + w / 2, y + h / 2 + 14, opts.sub, { size: 10.5, fill: C_DIM });
  return s;
}
/** 电阻（横放，长 34 高 10） */
function res(x: number, y: number, label: string): string {
  return box(x - 17, y - 5, 34, 10, '', {}) + text(x, y - 9, label, { size: 10.5, mono: true });
}
function resV(x: number, y: number, label: string): string {
  return box(x - 5, y - 17, 10, 34, '', {}) + text(x + 11, y + 4, label, { size: 10.5, mono: true, anchor: 'start' });
}
/** VCC 符号：向上箭头 */
function vcc(x: number, y: number): string {
  return (
    line(x, y, x, y - 12) +
    `<path d="M ${x - 5} ${y - 12} L ${x} ${y - 20} L ${x + 5} ${y - 12} Z" fill="none" stroke="${C_VCC}" stroke-width="1.4"/>` +
    text(x, y - 24, 'VCC(+5V)', { size: 10.5, fill: C_VCC, mono: true })
  );
}
/** GND 符号：三横 */
function gnd(x: number, y: number): string {
  return (
    line(x, y, x, y + 10) +
    line(x - 9, y + 10, x + 9, y + 10) +
    line(x - 5.5, y + 14, x + 5.5, y + 14) +
    line(x - 2.5, y + 18, x + 2.5, y + 18)
  );
}
/** LED（竖放，a 上 k 下，总高 30） */
function ledV(x: number, y: number, label: string): string {
  return (
    line(x, y, x, y + 4) +
    `<path d="M ${x - 9} ${y + 4} L ${x + 9} ${y + 4} L ${x} ${y + 20} Z" fill="none" stroke="${C_ACC}" stroke-width="1.4"/>` +
    line(x - 9, y + 20, x + 9, y + 20, 1.8) +
    line(x - 12, y + 6, x - 4, y + 0, 1) + line(x - 12, y + 13, x - 4, y + 7, 1) +
    line(x, y + 20, x, y + 30) +
    text(x + 13, y + 14, label, { size: 10.5, mono: true, anchor: 'start', fill: C_ACC })
  );
}
/** NPN 三极管（B 在左，C 上，E 下） */
function npn(x: number, y: number): string {
  return (
    `<circle cx="${x}" cy="${y}" r="13" fill="none" stroke="${C}" stroke-width="1.4"/>` +
    line(x - 12, y - 5, x - 12, y + 5) +
    line(x - 12, y, x + 2, y) +
    line(x + 2, y - 10, x + 2, y + 10) +
    line(x + 2, y - 10, x + 10, y - 16) +
    line(x + 2, y + 10, x + 10, y + 16) +
    `<path d="M ${x - 7} ${y + 3} L ${x - 3} ${y + 2} L ${x - 6} ${y - 1} Z" fill="${C}" stroke="none"/>`
  );
}
/** 单片机框（左到右出线），pins: [{x,y,label}] */
function mcu(x: number, y: number, w: number, h: number, pins: Array<{ x: number; y: number; label: string }>): string {
  let s = box(x, y, w, h, 'STC89C52RC', { fill: '#e3e0d2', sub: '单片机' });
  for (const p of pins) {
    s += line(p.x - 10, p.y, p.x, p.y);
    s += dot(p.x, p.y);
    s += text(p.x - 13, p.y + 4, p.label, { size: 10.5, mono: true, anchor: 'end' });
  }
  return s;
}
function frame(w: number, h: number, inner: string): string {
  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" role="img"><rect x="0.7" y="0.7" width="${w - 1.4}" height="${h - 1.4}" fill="${PAPER}" stroke="#c9c4b2" stroke-width="1.2" rx="10"/>${inner}</svg>`;
}

export type WiringKind = 'led' | 'button' | 'buzzer' | 'seg1' | 'seg4' | 'lcd' | 'keypad' | 'uart';

// ── ① LED：VCC → 电阻 → LED → 引脚（低电平点亮） ──
function svgLed(): string {
  const x = 230;
  let s = mcu(30, 60, 90, 180, [{ x: 120, y: 120, label: 'P1.0' }]);
  s += vcc(x, 60);
  s += line(x, 60, x, 66);
  s += resV(x, 84, '470Ω');
  s += line(x, 101, x, 110);
  s += ledV(x, 110, 'LED');
  s += text(x - 13, 116, 'a', { size: 10.5, mono: true, anchor: 'end' });
  s += text(x - 13, 136, 'k', { size: 10.5, mono: true, anchor: 'end' });
  s += line(x, 140, x, 170);
  s += line(x, 170, 130, 170);
  s += dot(120, 170) + line(120, 120, 120, 170);
  s += text(360, 80, '程序写 P1.0 = 0 → 灯亮', { size: 12.5, bold: true });
  s += text(360, 102, '写 1 → 灯灭（低电平点亮）', { size: 12.5, bold: true });
  s += text(360, 132, '限流电阻 R = (5V − 2V) ÷ 10mA ≈ 300Ω', { size: 11.5, fill: C_DIM });
  s += text(360, 150, '常用 470Ω（1kΩ 也行，更暗更安全）', { size: 11.5, fill: C_DIM });
  s += text(360, 168, '不串电阻 = 过流，仿真里直接判烧毁', { size: 11.5, fill: C_ACC });
  s += text(360, 200, '接 P0 的话：LED + 电阻到 VCC 就算上拉，', { size: 11.5, fill: C_DIM });
  s += text(360, 216, '不用再另接（P0.0~P0.7 是开漏输出）', { size: 11.5, fill: C_DIM });
  s += text(30, 236, '教材板（木西）另一种接法：引脚经三极管驱动灯的正极，写 1 亮。例程照它画，详见帮助「木西教材板接线速查」', { size: 11, fill: C_ACC, anchor: 'start' });
  return frame(560, 250, s);
}

// ── ② 按键：引脚 → 按键 → GND（平时读 1，按下读 0） ──
function svgButton(): string {
  let s = mcu(30, 60, 90, 140, [{ x: 120, y: 120, label: 'P3.2' }]);
  s += line(120, 120, 210, 120);
  // 按键符号：两个小圆 + 一根斜杆（按下才闭合）
  s += dot(210, 120) + dot(280, 120);
  s += `<circle cx="210" cy="120" r="3.4" fill="none" stroke="${C}" stroke-width="1.4"/>`;
  s += `<circle cx="280" cy="120" r="3.4" fill="none" stroke="${C}" stroke-width="1.4"/>`;
  s += line(210, 112, 280, 108);
  s += text(245, 95, '轻触按键', { size: 11.5 });
  s += text(245, 140, '1、2 一组 · 3、4 一组', { size: 10.5, fill: C_DIM });
  s += text(245, 155, '接「对角」两个脚', { size: 10.5, fill: C_DIM });
  s += line(280, 120, 340, 120);
  s += gnd(340, 120);
  s += text(420, 85, '平时引脚读 1，按下读 0', { size: 12.5, bold: true });
  s += text(420, 108, '所以代码都是 if (KEY == 0)', { size: 11.5, fill: C_DIM });
  s += text(420, 132, '51 的口是准双向口，不用外接上拉，', { size: 11.5, fill: C_DIM });
  s += text(420, 150, '另一头必须接地，两头悬空读数不定', { size: 11.5, fill: C_DIM });
  s += text(420, 180, '机械按键按下会「抖」10ms 左右，', { size: 11.5, fill: C_ACC });
  s += text(420, 197, '检测后延时 10ms 再确认一次（消抖）', { size: 11.5, fill: C_ACC });
  return frame(560, 240, s);
}

// ── ③ 蜂鸣器：三极管驱动（真板子的接法） ──
function svgBuzzer(): string {
  const x = 300;
  let s = mcu(30, 70, 90, 130, [{ x: 120, y: 120, label: 'P1.5' }]);
  s += line(120, 120, 165, 120);
  s += res(182, 120, '1kΩ');
  s += line(199, 120, 287, 120);
  s += npn(300, 120);
  s += text(265, 138, 'NPN', { size: 10.5, fill: C_DIM });
  s += line(310, 104, 310, 96);
  // 蜂鸣器：+ 在上（VCC），− 接 C
  s += vcc(310, 30);
  s += line(310, 30, 310, 36);
  s += box(288, 36, 44, 26, 'BZ', { sub: '' });
  s += text(310, 58, '蜂鸣器', { size: 10.5 });
  s += text(330, 47, '+', { size: 12, mono: true, fill: C_ACC, anchor: 'start' });
  s += line(310, 62, 310, 76);
  s += text(330, 73, '−', { size: 12, mono: true, fill: C_ACC, anchor: 'start' });
  s += gnd(310, 136);
  s += text(430, 90, '有源：给 0 就响（音调固定）', { size: 12.5, bold: true });
  s += text(430, 112, '无源：要不停输出方波才响，', { size: 12.5, bold: true });
  s += text(430, 130, '方波频率就是音调（能唱歌）', { size: 12.5, bold: true });
  s += text(430, 160, '仿真里可以直驱，真板子引脚带不动，', { size: 11.5, fill: C_DIM });
  s += text(430, 177, '像这样经三极管放大再推', { size: 11.5, fill: C_DIM });
  s += text(430, 200, 'P1.5 = 0 → 响，P1.5 = 1 → 停', { size: 11.5, mono: true, fill: C_DIM });
  s += text(30, 234, '教材板（木西）：无源蜂鸣器经 PNP 三极管接在 P3.5 上（中间有跳线帽 J2），例程「蜂鸣器（滴 — 滴 —）」照它画', { size: 11, fill: C_ACC, anchor: 'start' });
  return frame(560, 250, s);
}

// ── ④ 一位数码管（共阴）：段选 + 公共端接地 ──
function svgSeg1(): string {
  const pinY = (i: number) => 56 + i * 16;
  const pins = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 120, y: pinY(i), label: `P1.${i}` }));
  let s = mcu(30, 30, 90, 200, pins);
  s += box(420, 40, 110, 150, '', { sub: '' });
  s += text(475, 96, '8', { size: 44, mono: true });
  s += text(475, 178, '一位数码管', { size: 11 });
  for (let i = 0; i < 8; i++) {
    const y = 56 + i * 16;
    s += line(120, y, 240, y);
    s += box(240, y - 5, 40, 10, '', {});
    s += line(280, y, 420, y);
    s += dot(420, y);
    s += text(426, y + 4, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'][i], { size: 10, mono: true, anchor: 'start' });
  }
  s += text(260, 44, '470Ω ×8', { size: 11, fill: C_DIM });
  // com 接地
  s += line(530, 115, 548, 115);
  s += dot(530, 115);
  s += text(548, 108, 'COM', { size: 10, mono: true, anchor: 'end' });
  s += gnd(548, 115);
  s += text(300, 218, '共阴 COM 接地，段脚给 1 亮。共阳相反（COM 接 VCC，段脚给 0 亮）', { size: 11.5 });
  s += text(300, 236, '段码表：0=0x3F 1=0x06 2=0x5B …（共阴，和键盘例程里的表一样）', { size: 11, fill: C_DIM, mono: true });
  return frame(560, 250, s);
}

// ── ⑤ 四位数码管（共阳，课本常见接法）：段选共用 + PNP 位选 ──
// 上半：段选（P0 → 470Ω → a~dp）；下半：位选（P2 → 1kΩ → PNP；E→VCC，C→D1~D4）
function svgSeg4(): string {
  const segY = (i: number) => 52 + i * 13;
  const pins = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 120, y: segY(i), label: `P0.${i}` }));
  let s = mcu(30, 26, 90, 200, pins);
  s += box(430, 40, 110, 110, '', { sub: '' });
  s += text(458, 92, '8 8', { size: 26, mono: true });
  s += text(512, 92, '8 8', { size: 26, mono: true });
  s += text(485, 164, '四位数码管', { size: 11 });
  for (let i = 0; i < 8; i++) {
    const y = segY(i);
    s += line(120, y, 250, y);
    s += box(250, y - 4, 34, 8, '', {});
    s += line(284, y, 430, y);
    s += dot(430, y);
    s += text(424, y + 4, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'][i], { size: 9.5, mono: true, anchor: 'end' });
  }
  s += text(210, 40, '470Ω ×8（段选，四位共用）', { size: 11, fill: C_DIM });
  // 下半：位选链（画一组完整的 + 注明 ×4）
  const by = 216;
  s += box(30, 196, 90, 40, '', { sub: '' });
  s += text(75, 220, 'P2.0~P2.3', { size: 10.5, mono: true });
  for (let i = 0; i < 2; i++) {
    const y = by - 6 + i * 12;
    const qx = 330 + i * 100;
    s += line(120, y, qx - 20, y);
    s += box(qx - 20, y - 4, 26, 8, '', {});
    s += npn(qx + 12, y);
    s += text(qx - 6, y - 10, i === 0 ? '1kΩ ×4（位选）' : '', { size: 10.5, fill: C_DIM });
    s += line(qx + 22, y - 13, qx + 22, y - 26);
    s += vcc(qx + 22, y - 46);
    s += line(qx + 22, y + 13, qx + 22, y + 30);
    s += dot(qx + 22, y + 30);
    s += text(qx + 28, y + 34, i === 0 ? `D${i + 1}` : `D${i + 1}…`, { size: 9.5, mono: true, anchor: 'start' });
  }
  s += text(300, 246, 'PNP：E 接 VCC、C 接位选脚 D1~D4、B 经电阻接引脚，引脚写 0 = 选中这一位', { size: 10.5, fill: C_DIM });
  s += text(280, 264, '动态扫描：一位一位轮流开，每位停 1~2 毫秒（共阳给 0 选中）', { size: 11.5 });
  s += text(30, 286, '教材板（木西）是共阴：段线接 P1（和灯共用驱动）、位 1~4 接 P0.3~P0.0 给 0 选中。例程「四位数码管（动态扫描）」照它画', { size: 11, fill: C_ACC, anchor: 'start' });
  return frame(560, 298, s);
}

// ── ⑥ LCD1602（照例程 lcd1602：数据接 P0 + 上拉，控制 P2.5~P2.7） ──
function svgLcd(): string {
  const pinY = (i: number) => 60 + i * 14;
  const pins = [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 120, y: pinY(i), label: `P0.${i}` })),
    { x: 120, y: 188, label: 'P2.5' },
    { x: 120, y: 202, label: 'P2.6' },
    { x: 120, y: 216, label: 'P2.7' },
  ];
  let s = mcu(30, 40, 90, 200, pins);
  // 上拉排（示意：一根 10k 从数据总线拉到 VCC，标 ×8）
  s += vcc(200, 26);
  s += resV(200, 44, '10kΩ ×8');
  s += line(200, 61, 200, 74);
  s += text(232, 46, '每个数据脚一只', { size: 10, fill: C_DIM, anchor: 'start' });
  for (let i = 0; i < 8; i++) {
    const y = pinY(i);
    s += line(120, y, 380, y);
    s += dot(380, y);
    s += text(386, y + 4, `D${i}`, { size: 9.5, mono: true, anchor: 'start' });
    if (i === 0) s += dot(200, y);
  }
  s += text(250, 48, 'D0~D7 ← P0.0~P0.7', { size: 11, mono: true, fill: C_DIM });
  // 控制线
  s += line(120, 188, 380, 188) + dot(380, 188) + text(386, 192, 'RW', { size: 9.5, mono: true, anchor: 'start' });
  s += line(120, 202, 380, 202) + dot(380, 202) + text(386, 206, 'RS', { size: 9.5, mono: true, anchor: 'start' });
  s += line(120, 216, 380, 216) + dot(380, 216) + text(386, 220, 'E', { size: 9.5, mono: true, anchor: 'start' });
  // LCD 本体
  s += box(420, 40, 120, 90, '', { sub: '' });
  s += `<rect x="428" y="48" width="104" height="42" fill="#cfe7a2" stroke="#6fae5c" rx="3"/>`;
  s += text(480, 66, 'Hello SNCC!', { size: 11, mono: true });
  s += text(480, 82, 'Count: 0', { size: 11, mono: true });
  s += text(480, 148, 'LCD1602（16 脚）', { size: 11 });
  // 电源脚
  s += text(480, 170, 'VSS→GND · VDD→VCC · V0 悬空', { size: 10.5, fill: C_DIM });
  s += text(480, 186, 'A→100Ω→VCC · K→GND（背光）', { size: 10.5, fill: C_DIM });
  s += text(280, 238, 'E 的下降沿把数据锁进去。写之前先等忙标志清零（例程里有现成写法）', { size: 11.5 });
  return frame(560, 252, s);
}

// ── ⑦ 4×4 矩阵键盘（行扫低、列读） ──
// 左侧 8 根口线：上 4 根是行（P3.0~P3.3），下 4 根是列（P3.4~P3.7）；右侧画键盘格子
function svgKeypad(): string {
  const rowY = (i: number) => 52 + i * 15;
  const colY = (i: number) => 120 + i * 15;
  const pins = [
    ...[0, 1, 2, 3].map((i) => ({ x: 120, y: rowY(i), label: `P3.${i}` })),
    ...[4, 5, 6, 7].map((i) => ({ x: 120, y: colY(i), label: `P3.${i}` })),
  ];
  let s = mcu(30, 32, 90, 140, pins);
  // 键盘 4×4
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      s += box(340 + c * 50, 42 + r * 34, 42, 28, String(r * 4 + c + 1), { fill: '#e7e4d6' });
    }
  }
  // 行线：从引脚走到每行键的左缘（示意接到行母线）
  for (let r = 0; r < 4; r++) {
    const y = rowY(r);
    s += line(120, y, 318, y);
    s += line(318, y, 318, 56 + r * 34);
    s += line(318, 56 + r * 34, 340, 56 + r * 34);
    s += text(314, y - 4, `R${r + 1}`, { size: 9.5, mono: true, anchor: 'end' });
  }
  // 列线：从引脚绕到键阵下方，再顶到最下面一行的底缘
  for (let c = 0; c < 4; c++) {
    const y = colY(c);
    const vx = 224 + c * 14;
    s += line(120, y, vx, y);
    s += line(vx, y, vx, 196);
    s += line(vx, 196, 361 + c * 50, 196);
    s += line(361 + c * 50, 196, 361 + c * 50, 178);
    s += text(vx - 4, y - 4, `C${c + 1}`, { size: 9.5, mono: true, anchor: 'end' });
  }
  s += text(280, 232, '行线 R1~R4 → P3.0~P3.3（输出，逐行写 0）。列线 C1~C4 → P3.4~P3.7（读 0 = 这个键按下）', { size: 11.5 });
  s += text(280, 250, '16 个键只占 8 根口线。行线、列线接在哪个口都可以，程序按实际接线写', { size: 11, fill: C_DIM });
  s += text(30, 276, '教材板（木西）：行线接 P2.4~P2.7、列线接 P2.0~P2.3。例程「4×4 矩阵键盘」照它画，键值显示在板载数码管最右一位', { size: 11, fill: C_ACC, anchor: 'start' });
  return frame(560, 290, s);
}

// ── ⑧ 串口：TXD / RXD 交叉、共地 ──
function svgUart(): string {
  let s = box(40, 60, 130, 110, 'USB 转串口', { fill: '#e3e0d2', sub: '真板子：CH340 / MAX232' });
  s += dot(170, 85) + text(162, 89, 'TXD', { size: 10.5, mono: true, anchor: 'end' });
  s += dot(170, 120) + text(162, 124, 'RXD', { size: 10.5, mono: true, anchor: 'end' });
  s += dot(170, 155) + text(162, 159, 'GND', { size: 10.5, mono: true, anchor: 'end' });
  s += box(390, 60, 130, 110, 'STC89C52RC', { fill: '#e3e0d2', sub: '单片机' });
  s += dot(390, 85) + text(398, 89, 'P3.0 RXD', { size: 10.5, mono: true, anchor: 'start' });
  s += dot(390, 120) + text(398, 124, 'P3.1 TXD', { size: 10.5, mono: true, anchor: 'start' });
  s += dot(390, 155) + text(398, 159, 'GND', { size: 10.5, mono: true, anchor: 'start' });
  // 交叉线
  s += `<path d="M 170 85 C 260 85 300 120 390 120" fill="none" stroke="${C}" stroke-width="1.6"/>`;
  s += `<path d="M 170 120 C 260 120 300 85 390 85" fill="none" stroke="${C_ACC}" stroke-width="1.6"/>`;
  s += text(280, 72, 'TXD → RXD（交叉！）', { size: 11.5, bold: true, fill: C_ACC });
  s += text(280, 106, 'RXD ← TXD', { size: 11.5, bold: true });
  s += line(170, 155, 390, 155);
  s += text(280, 150, 'GND 共地', { size: 11, fill: C_DIM });
  s += text(280, 196, '同名不能对同名：TXD 对 RXD 才通', { size: 12.5, bold: true });
  s += text(280, 216, '9600 波特率要配 11.0592MHz 晶振，不然乱码', { size: 11.5, fill: C_DIM });
  s += text(280, 236, '板载 CH340 的板子插 USB 线就等于这三根线接好了', { size: 11.5, fill: C_DIM });
  return frame(560, 250, s);
}

const GENERATORS: Record<WiringKind, () => string> = {
  led: svgLed,
  button: svgButton,
  buzzer: svgBuzzer,
  seg1: svgSeg1,
  seg4: svgSeg4,
  lcd: svgLcd,
  keypad: svgKeypad,
  uart: svgUart,
};

export function wiringSvg(kind: WiringKind): string {
  return (GENERATORS[kind] ?? (() => ''))();
}
