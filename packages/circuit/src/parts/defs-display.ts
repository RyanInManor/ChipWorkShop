/**
 * 显示类元件的定义：一位/四位数码管、LCD1602、8×8 点阵。
 */
import type { PartDef, PartInst } from '../types';
import { LCD_GLYPHS, SEG_NAMES } from './display-dev';
import { LABEL, SILK, glow, mono, pin, pins, rectFill, stub, text } from './svg';

interface SegGeo {
  key: string;
  cx: number;
  cy: number;
  len: number;
  horiz: boolean;
}

/** 一个数码管位框内 7 段 + dp 的几何位置 */
function segGeom(ox: number, oy: number, w: number, h: number): { segs: SegGeo[]; dp: { cx: number; cy: number } } {
  const segs: SegGeo[] = [
    { key: 'a', cx: ox + w / 2, cy: oy + 2.5, len: w - 9, horiz: true },
    { key: 'g', cx: ox + w / 2, cy: oy + h / 2, len: w - 11, horiz: true },
    { key: 'd', cx: ox + w / 2, cy: oy + h - 2.5, len: w - 9, horiz: true },
    { key: 'f', cx: ox + 2.5, cy: oy + h / 4 + 1, len: h / 2 - 7, horiz: false },
    { key: 'b', cx: ox + w - 2.5, cy: oy + h / 4 + 1, len: h / 2 - 7, horiz: false },
    { key: 'e', cx: ox + 2.5, cy: oy + (3 * h) / 4 - 1, len: h / 2 - 7, horiz: false },
    { key: 'c', cx: ox + w - 2.5, cy: oy + (3 * h) / 4 - 1, len: h / 2 - 7, horiz: false },
  ];
  return { segs, dp: { cx: ox + w - 3.5, cy: oy + h - 4.5 } };
}

/** 数码管颜色：黑体、熄灭段暗红、点亮段亮红 */
const SEG_BODY = '#1a1c20';
const SEG_SLOT = '#131417';
const SEG_OFF = '#4a2a31';
const SEG_ON = '#ff5240';

const COMMON_PROPS = [
  {
    key: 'common',
    label: '公共端',
    type: 'select' as const,
    options: [
      { value: 'cathode', label: '共阴' },
      { value: 'anode', label: '共阳' },
    ],
    help: '共阴：com 接 GND，段脚给高电平亮；共阳相反',
  },
];

// ───────────────────────── 一位数码管 ─────────────────────────

const SEG1_PIN_Y: number[] = [10, 20, 30, 40, 50, 60, 70, 80, 90];

const sevenseg1Def: PartDef = {
  type: 'sevenseg1',
  name: '一位数码管',
  category: 'display',
  description: '8 个 LED 段拼成一位数字。共阴时 com 接 GND，段脚给高电平亮',
  refPrefix: 'DS',
  size: { w: 80, h: 100 },
  pins: [
    ...SEG_NAMES.map((seg, i) => ({
      name: seg,
      x: 0,
      y: SEG1_PIN_Y[i],
      kind: 'input' as const,
      label: seg.toUpperCase(),
      description: `${seg.toUpperCase()} 段`,
    })),
    { name: 'com', x: 80, y: 50, kind: 'passive', label: 'COM', description: '公共端' },
  ],
  propDefs: COMMON_PROPS,
  defaultProps: { common: 'cathode' },
  svg: (): string => {
    let s = rectFill(14, 4, 52, 92, SEG_BODY, 'rx="3.5"');
    s += rectFill(17, 7, 46, 86, SEG_SLOT, 'rx="2" stroke="none"');
    const g = segGeom(18, 8, 44, 84);
    for (const seg of g.segs) s += segPolyDim(seg);
    s += `<circle cx="${g.dp.cx}" cy="${g.dp.cy}" r="2.6" fill="${SEG_OFF}" stroke="none"/>`;
    for (let i = 0; i < 8; i++) {
      s += stub(0, SEG1_PIN_Y[i], 14, SEG1_PIN_Y[i]);
      s += mono(8, SEG1_PIN_Y[i] - 1.8, SEG_NAMES[i].toUpperCase(), 7, LABEL);
    }
    s += stub(66, 50, 80, 50);
    s += mono(73, 48.2, 'COM', 7, LABEL);
    s += text(40, 98.5, '共阴 / 共阳', 7, '#8a8574');
    s += pins([...SEG_NAMES.map((_, i) => ({ x: 0, y: SEG1_PIN_Y[i] })), { x: 80, y: 50 }]);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const segments = (state as { segments?: boolean[] })?.segments ?? [];
    const g = segGeom(18, 8, 44, 84);
    let out = '';
    for (const seg of g.segs) {
      const i = SEG_NAMES.indexOf(seg.key as (typeof SEG_NAMES)[number]);
      if (segments[i]) out += segPolyLit(seg);
    }
    if (segments[7]) out += glow(g.dp.cx, g.dp.cy, 2.6, SEG_ON) + `<circle cx="${g.dp.cx}" cy="${g.dp.cy}" r="2.6" fill="${SEG_ON}" stroke="none"/>`;
    return out;
  },
};

function segPolyDim(seg: SegGeo): string {
  return `<polygon points="${segPoints(seg)}" fill="${SEG_OFF}" stroke="none"/>`;
}
function segPolyLit(seg: SegGeo): string {
  const h = seg.len / 2 + 2.5;
  return (
    `<circle cx="${seg.cx}" cy="${seg.cy}" r="${h}" fill="${SEG_ON}" opacity="0.12" stroke="none"/>` +
    `<circle cx="${seg.cx}" cy="${seg.cy}" r="${h * 0.62}" fill="${SEG_ON}" opacity="0.14" stroke="none"/>` +
    `<polygon points="${segPoints(seg)}" fill="${SEG_ON}" stroke="none"/>`
  );
}
function segPoints(seg: SegGeo): string {
  const { cx, cy, len, horiz } = seg;
  const h = 2.4;
  const l = len / 2;
  return horiz
    ? `${cx - l},${cy} ${cx - l + 4},${cy - h} ${cx + l - 4},${cy - h} ${cx + l},${cy} ${cx + l - 4},${cy + h} ${cx - l + 4},${cy + h}`
    : `${cx},${cy - l} ${cx + h},${cy - l + 4} ${cx + h},${cy + l - 4} ${cx},${cy + l} ${cx - h},${cy + l - 4} ${cx - h},${cy - l + 4}`;
}

// ───────────────────────── 四位数码管 ─────────────────────────

const DIGIT_OX = [10, 50, 90, 130];
/** 段引脚 a~dp 排在上沿的 x（从左到右和段名同序，间距 20） */
const SEG4_SEG_X: number[] = [10, 30, 50, 70, 90, 110, 130, 150];
/** 位选脚排在下沿：从左到右是 d4 d3 d2 d1（和 P0.0~P0.3 顺着接，不用交叉） */
const SEG4_DIG_X: number[] = [32, 64, 96, 128];

const sevenseg4Def: PartDef = {
  type: 'sevenseg4',
  name: '四位数码管',
  category: 'display',
  description: '动态扫描显示：段线共用（上沿 a~dp），位选脚在下沿（从左到右 d4~d1），一位一位轮流开',
  refPrefix: 'DS',
  size: { w: 160, h: 100 },
  pins: [
    ...SEG_NAMES.map((seg, i) => ({
      name: seg,
      x: SEG4_SEG_X[i],
      y: 0,
      kind: 'input' as const,
      label: seg.toUpperCase(),
      description: `${seg.toUpperCase()} 段（四位共用）`,
    })),
    ...[1, 2, 3, 4].map((d) => ({
      name: `d${d}`,
      x: SEG4_DIG_X[4 - d],
      y: 100,
      kind: 'input' as const,
      label: `D${d}`,
      description: `位选 ${d}——选通显示从左数第 ${d} 位数字（下沿引脚从右数第 ${d} 个）`,
    })),
  ],
  propDefs: COMMON_PROPS,
  defaultProps: { common: 'cathode' },
  svg: (): string => {
    let s = rectFill(6, 6, 148, 88, SEG_BODY, 'rx="3.5"');
    for (let d = 0; d < 4; d++) {
      s += rectFill(DIGIT_OX[d] - 1, 16, 30, 68, SEG_SLOT, 'rx="2" stroke="none"');
      const g = segGeom(DIGIT_OX[d], 18, 28, 64);
      for (const seg of g.segs) s += segPolyDim(seg);
      s += `<circle cx="${g.dp.cx}" cy="${g.dp.cy}" r="2.2" fill="${SEG_OFF}" stroke="none"/>`;
    }
    for (let i = 0; i < 8; i++) {
      s += stub(SEG4_SEG_X[i], 0, SEG4_SEG_X[i], 6);
      s += mono(SEG4_SEG_X[i], 13.5, SEG_NAMES[i].toUpperCase(), 7, SILK);
    }
    for (let d = 1; d <= 4; d++) {
      const x = SEG4_DIG_X[4 - d];
      s += stub(x, 94, x, 100);
      s += mono(x, 91, `D${d}`, 7, SILK);
    }
    const pinList = [
      ...SEG_NAMES.map((_, i) => ({ x: SEG4_SEG_X[i], y: 0 })),
      ...[1, 2, 3, 4].map((d) => ({ x: SEG4_DIG_X[4 - d], y: 100 })),
    ];
    s += pins(pinList);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as { segments?: boolean[]; digitSegments?: boolean[][] };
    let out = '';
    for (let d = 0; d < 4; d++) {
      const g = segGeom(DIGIT_OX[d], 18, 28, 64);
      // 优先按位的余辉段码（动态扫描时每位显示自己的数字）；没有就退回四位并集
      const segments = st?.digitSegments?.[d] ?? st?.segments ?? [];
      for (const seg of g.segs) {
        const i = SEG_NAMES.indexOf(seg.key as (typeof SEG_NAMES)[number]);
        if (segments[i]) out += segPolyLit(seg);
      }
      if (segments[7]) out += `<circle cx="${g.dp.cx}" cy="${g.dp.cy}" r="2.2" fill="${SEG_ON}" stroke="none"/>`;
    }
    return out;
  },
};

// ───────────────────────── LCD1602 ─────────────────────────

const LCD_PIN_NAMES = ['vss', 'vdd', 'v0', 'rs', 'rw', 'e', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'a', 'k'];
const LCD_PIN_KIND: Record<string, 'power' | 'input' | 'io' | 'passive'> = {
  vss: 'power',
  vdd: 'power',
  v0: 'input',
  rs: 'input',
  rw: 'input',
  e: 'input',
  d0: 'io',
  d1: 'io',
  d2: 'io',
  d3: 'io',
  d4: 'io',
  d5: 'io',
  d6: 'io',
  d7: 'io',
  a: 'passive',
  k: 'passive',
};

/** 屏幕字符区：两行 16 列，字符格 11×21，字符用 11px 等宽 */
const LCD_SCREEN = { x: 12, y: 10, w: 176, h: 42 };
const LCD_CHAR_W = 11;
const LCD_ROW_H = 21;
const LCD_BASE = [25, 46]; // 两行字符的基线 y
const lcdCharX = (c: number): number => LCD_SCREEN.x + 2 + c * LCD_CHAR_W;

const lcdDef: PartDef = {
  type: 'lcd1602',
  name: 'LCD1602',
  category: 'display',
  description: '两行 × 16 列字符液晶。v0 悬空或接低就是正常对比度',
  refPrefix: 'LCD',
  size: { w: 200, h: 80 },
  pins: LCD_PIN_NAMES.map((name, i) => ({
    name,
    x: 10 + i * 12,
    y: 80,
    kind: LCD_PIN_KIND[name],
    label: name.toUpperCase(),
    description:
      name === 'vss'
        ? '地'
        : name === 'vdd'
          ? '5V 电源'
          : name === 'v0'
            ? '对比度（悬空或 ≤2V 都正常）'
            : name === 'rs'
              ? '0=命令 1=数据'
              : name === 'rw'
                ? '0=写 1=读'
                : name === 'e'
                  ? '使能（下降沿锁存）'
                  : name === 'a'
                    ? '背光 LED 正极（经 100Ω 电阻接 5V；接反不亮）'
                    : name === 'k'
                      ? '背光 LED 负极（接地）'
                      : `数据线 ${i - 6}`,
  })),
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(2, 2, 196, 74, '#1f8a5f', 'rx="4"');
    s += rectFill(8, 6, 184, 50, '#14724b', 'rx="3" stroke="none"');
    s += rectFill(LCD_SCREEN.x, LCD_SCREEN.y, LCD_SCREEN.w, LCD_SCREEN.h, '#cfe7a2', 'rx="1.5" stroke="#6fae5c" stroke-width="1"');
    // 16×2 字符格：竖线和行分隔线，暗示字符区
    for (let c = 1; c < 16; c++) {
      s += `<line x1="${LCD_SCREEN.x + c * LCD_CHAR_W}" y1="${LCD_SCREEN.y + 2}" x2="${LCD_SCREEN.x + c * LCD_CHAR_W}" y2="${LCD_SCREEN.y + LCD_SCREEN.h - 2}" stroke="#b3cd8a" stroke-width="0.6"/>`;
    }
    s += `<line x1="${LCD_SCREEN.x + 2}" y1="${LCD_SCREEN.y + LCD_ROW_H}" x2="${LCD_SCREEN.x + LCD_SCREEN.w - 2}" y2="${LCD_SCREEN.y + LCD_ROW_H}" stroke="#b3cd8a" stroke-width="0.6"/>`;
    // 未上电时的"鬼影"字样，告诉学生这里会出字
    s += mono(lcdCharX(0), LCD_BASE[0], 'SNCC LCD1602', 11, '#a9bd85', 'start');
    s += mono(lcdCharX(0), LCD_BASE[1], '16 x 2 chars', 11, '#a9bd85', 'start');
    s += text(184, 68, 'HD44780', 7, '#d6efe0', 'end', 'opacity="0.8"');
    for (let i = 0; i < 16; i++) {
      const x = 10 + i * 12;
      s += stub(x, 74, x, 80);
      // 引脚名竖排（丝印方向），避免 16 个名字横向挤在一起
      s += mono(x + 2.6, 84, LCD_PIN_NAMES[i].toUpperCase(), 7, LABEL, 'start', `transform="rotate(90 ${x + 2.6} 84)"`);
    }
    s += pins(LCD_PIN_NAMES.map((_, i) => ({ x: 10 + i * 12, y: 80 })));
    return s;
  },
  svgState: (part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as {
      lines?: string[];
      cursorVisible?: boolean;
      cursorBlink?: boolean;
      cursorRow?: number;
      cursorCol?: number;
      blank?: boolean;
      powered?: boolean;
      backlight?: boolean;
    };
    if (!st || st.blank) {
      // 对比度不对 / 关显示 / 没电：屏幕发暗，什么都不显示
      return `<rect x="${LCD_SCREEN.x}" y="${LCD_SCREEN.y}" width="${LCD_SCREEN.w}" height="${LCD_SCREEN.h}" fill="#7c9a76" opacity="0.92" stroke="none"/>`;
    }
    const glyphs = LCD_GLYPHS.get(part.id);
    let out = '';
    // 先把屏幕"刷新"一遍：盖掉静态层的鬼影字样和格线，再写真实内容
    out += `<rect x="${LCD_SCREEN.x}" y="${LCD_SCREEN.y}" width="${LCD_SCREEN.w}" height="${LCD_SCREEN.h}" fill="#d3e8a4" stroke="none"/>`;
    // 背光亮（A/K 有足额电流）：屏幕泛一层暖光、屏幕外也透出一点亮边——接没接背光一眼能看出（Q38）
    if (st.backlight) {
      out += `<rect x="${LCD_SCREEN.x - 3}" y="${LCD_SCREEN.y - 3}" width="${LCD_SCREEN.w + 6}" height="${LCD_SCREEN.h + 6}" rx="5" fill="#ffe98f" opacity="0.30" stroke="none"/>`;
      out += `<rect x="${LCD_SCREEN.x}" y="${LCD_SCREEN.y}" width="${LCD_SCREEN.w}" height="${LCD_SCREEN.h}" rx="1.5" fill="#fbf3bd" opacity="0.32" stroke="none"/>`;
    }
    const lines = st.lines ?? ['                ', '                '];
    for (let r = 0; r < 2; r++) {
      const line2 = (lines[r] ?? '').padEnd(16, ' ').slice(0, 16);
      for (let c = 0; c < 16; c++) {
        const code = line2.codePointAt(c) ?? 0x20;
        const x = lcdCharX(c);
        const y = LCD_BASE[r];
        if (code >= 0xe000 && code <= 0xe007 && glyphs) {
          // 自定义字符：按 CGRAM 点阵逐像素画（5×7 点，2px 点距 2.2）
          const base = (code - 0xe000) * 8;
          for (let py = 0; py < 7; py++) {
            const bits = glyphs[base + py] ?? 0;
            for (let px = 0; px < 5; px++) {
              if ((bits >> (4 - px)) & 1) {
                out += `<rect x="${x + px * 2.2}" y="${y - 10 + py * 2.2}" width="2" height="2" fill="#143314" stroke="none"/>`;
              }
            }
          }
        } else if (code !== 0x20) {
          out += mono(x, y, String.fromCharCode(code), 11, '#143314', 'start');
        }
      }
    }
    if (st.cursorBlink) {
      out += `<rect x="${LCD_SCREEN.x + 1.2 + (st.cursorCol ?? 0) * LCD_CHAR_W}" y="${LCD_SCREEN.y + 2 + (st.cursorRow ?? 0) * LCD_ROW_H}" width="9.6" height="17" fill="#143314" opacity="0.85" stroke="none"/>`;
    } else if (st.cursorVisible) {
      out += `<rect x="${LCD_SCREEN.x + 1.2 + (st.cursorCol ?? 0) * LCD_CHAR_W}" y="${LCD_BASE[st.cursorRow ?? 0] + 2.5}" width="9" height="2" fill="#143314" stroke="none"/>`;
    }
    return out;
  },
};

// ───────────────────────── 8×8 点阵 ─────────────────────────

/** 行/列引脚在上、下沿的 x（从左到右 R1~R8 / C1~C8，间距 10；真板就是这样的上下接口） */
const MATRIX_PIN_X: number[] = [10, 20, 30, 40, 50, 60, 70, 80];

const matrixDef: PartDef = {
  type: 'matrix8x8',
  name: '8×8 点阵',
  category: 'display',
  description: '64 个 LED。行脚 R1~R8 在上沿、列脚 C1~C8 在下沿；行接 LED 正极（row-anode），行给 1、列给 0 的点点亮',
  refPrefix: 'M',
  size: { w: 100, h: 110 },
  pins: [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((r) => ({
      name: `r${r}`,
      x: MATRIX_PIN_X[r - 1],
      y: 0,
      kind: 'passive' as const,
      label: `R${r}`,
      description: `第 ${r} 行（LED 正极）`,
    })),
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((c) => ({
      name: `c${c}`,
      x: MATRIX_PIN_X[c - 1],
      y: 110,
      kind: 'passive' as const,
      label: `C${c}`,
      description: `第 ${c} 列（LED 负极）`,
    })),
  ],
  propDefs: [
    {
      key: 'common',
      label: '行列极性',
      type: 'select',
      options: [
        { value: 'row-anode', label: '行接正极' },
        { value: 'row-cathode', label: '行接负极' },
      ],
    },
  ],
  defaultProps: { common: 'row-anode' },
  svg: (): string => {
    let s = rectFill(10, 12, 80, 88, SEG_BODY, 'rx="3.5"');
    // 64 个 LED 像素：暗红的小圆点（和数码管一致的熄灭色）
    for (let r = 1; r <= 8; r++) {
      for (let c = 1; c <= 8; c++) {
        s += `<circle cx="${matrixDotX(c)}" cy="${matrixDotY(r)}" r="3" fill="${SEG_OFF}" stroke="none"/>`;
        s += `<circle cx="${matrixDotX(c)}" cy="${matrixDotY(r)}" r="1.2" fill="#2e181d" stroke="none"/>`;
      }
    }
    for (let i = 0; i < 8; i++) {
      s += stub(MATRIX_PIN_X[i], 0, MATRIX_PIN_X[i], 12);
      s += mono(MATRIX_PIN_X[i] + 2.6, 2, `R${i + 1}`, 7, LABEL, 'start', `transform="rotate(90 ${MATRIX_PIN_X[i] + 2.6} 2)"`);
      s += stub(MATRIX_PIN_X[i], 100, MATRIX_PIN_X[i], 110);
      s += mono(MATRIX_PIN_X[i] + 2.6, 100, `C${i + 1}`, 7, LABEL, 'start', `transform="rotate(90 ${MATRIX_PIN_X[i] + 2.6} 100)"`);
    }
    const all = [
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((r) => ({ x: MATRIX_PIN_X[r - 1], y: 0 })),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((c) => ({ x: MATRIX_PIN_X[c - 1], y: 110 })),
    ];
    s += pins(all);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const rows = (state as { rows?: number[] })?.rows ?? [];
    let out = '';
    for (let r = 1; r <= 8; r++) {
      const bits = rows[r - 1] ?? 0;
      for (let c = 1; c <= 8; c++) {
        if ((bits >> (8 - c)) & 1) {
          const cx = matrixDotX(c);
          const cy = matrixDotY(r);
          out += `<circle cx="${cx}" cy="${cy}" r="4.4" fill="#ff5050" opacity="0.16" stroke="none"/>`;
          out += `<circle cx="${cx}" cy="${cy}" r="3" fill="#ff5240" stroke="none"/>`;
          out += `<circle cx="${cx - 0.9}" cy="${cy - 0.9}" r="1" fill="#ffd9d0" opacity="0.7" stroke="none"/>`;
        }
      }
    }
    return out;
  },
};

/** 点阵像素的格子坐标（64 个点排在本体中间：x 18.5~81.5、y 20~90，和上/下沿引脚留出引线空间） */
function matrixDotX(c: number): number {
  return 18.5 + (c - 1) * 9;
}
function matrixDotY(r: number): number {
  return 20 + (r - 1) * 10;
}

export { sevenseg1Def, sevenseg4Def, lcdDef, matrixDef, segGeom };
