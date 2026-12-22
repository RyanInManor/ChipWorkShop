/**
 * frame（风景画框）的配色工具：把今天的风景主色调成右栏要用的几层颜色。
 * 关键一条（作者点的）：雪景这种偏白偏灰的图，右栏底色不能跟着发白——
 * 所有底色都先往黑里压一遍，再把亮度钳到「白字压得住」的范围；
 * 钳多狠按风景亮度（--scene-bright，0 暗 ~ 1 亮）走：图越亮压得越狠。
 * 调色板没算出来时（palette 为 null）走这里的兜底色，和 CSS 里的兜底一致。
 */
import type { ScenePalette } from '../../../home/palette';

/** 一套主题下的几层颜色 */
export interface ToneLayer {
  /** 右栏底色 */
  rail: string;
  /** 右栏顶部那层极淡的高光（background-image 字符串） */
  sheen: string;
  /** 卡片底 */
  card: string;
  /** 卡片悬停底 */
  cardHover: string;
  /** 卡片描边 */
  border: string;
  /** 例程小卡 / 选项 / 功能卡的实底 */
  chip: string;
  chipHover: string;
  /** 图景回声层上的暗纱（background 字符串） */
  echoVeil: string;
}

export interface FrameTone {
  dark: ToneLayer;
  light: ToneLayer;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return [16, 20, 26];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/** 混色：k = 往 b 那边走多少（0~1） */
function mix(a: string, b: string, k: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex([x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k]);
}

/** 感知亮度（0~1，sRGB 粗算，够用） */
function lum(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** 把颜色往黑压到亮度上限以内（只压不抬：图很暗时保持原样） */
function darkenTo(hex: string, maxLum: number): string {
  const l = lum(hex);
  if (l <= maxLum || l <= 0.001) return hex;
  const k = maxLum / l;
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex([r * k, g * k, b * k]);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 兜底调色板：拿不准今天的图时用一套沉稳的深青绿（和 CSS 里的兜底一致） */
const FALLBACK_COLORS = ['#2f4a44', '#3b5a52', '#253a36', '#4a6a60', '#1c2e2a'];

/** 由一份调色板算出 frame 用的整套颜色；palette 为 null 用兜底 */
export function frameTone(palette: ScenePalette | null): FrameTone {
  const colors = palette && palette.colors.length >= 5 ? palette.colors : FALLBACK_COLORS;
  const bright = palette ? Math.max(0, Math.min(1, palette.brightness)) : 0.4;
  const s1 = colors[0];
  const s2 = colors[1] ?? s1;

  // 右栏底的亮度上限：图越亮（雪景）压得越狠，图暗（夜景）少压一点留着色
  const railMaxL = 0.34 - bright * 0.14; // 亮图 ≈ 0.22，暗图 ≈ 0.31
  const railBase = darkenTo(mix(s1, '#0b0d12', 0.38), railMaxL);
  const cardBase = darkenTo(mix(s2, '#0b0d12', 0.3), railMaxL - 0.02);

  const dark: ToneLayer = {
    rail: rgba(railBase, 0.88),
    sheen: 'linear-gradient(180deg, rgba(255,255,255,0.05), rgba(255,255,255,0) 24%)',
    card: rgba(mix(cardBase, '#ffffff', 0.05), 0.55),
    cardHover: rgba(mix(cardBase, '#ffffff', 0.09), 0.72),
    border: 'rgba(255,255,255,0.1)',
    chip: rgba(mix(cardBase, '#ffffff', 0.04), 0.5),
    chipHover: rgba(mix(cardBase, '#ffffff', 0.1), 0.68),
    echoVeil: `linear-gradient(180deg, ${rgba(mix(railBase, '#080a0e', 0.55), 0.66)}, ${rgba(mix(railBase, '#080a0e', 0.7), 0.8)})`,
  };

  // 浅色主题：白底上罩一层很淡的场景色，深色字照样压得住；描边走深色半透明
  const light: ToneLayer = {
    rail: rgba(mix(s1, '#ffffff', 0.9), 0.92),
    sheen: 'none',
    card: 'rgba(255,255,255,0.7)',
    cardHover: 'rgba(255,255,255,0.92)',
    border: 'rgba(15,23,32,0.1)',
    chip: 'rgba(255,255,255,0.58)',
    chipHover: 'rgba(255,255,255,0.9)',
    echoVeil: `linear-gradient(180deg, ${rgba(mix(s1, '#ffffff', 0.86), 0.9)}, ${rgba(mix(s1, '#ffffff', 0.9), 0.94)})`,
  };

  return { dark, light };
}

/** 把整套颜色写成 .fr 根元素上的 CSS 变量（CSS 侧全部带兜底） */
export function toneVars(tone: FrameTone): Record<string, string> {
  return {
    '--fr-rail-bg-d': tone.dark.rail,
    '--fr-rail-sheen-d': tone.dark.sheen,
    '--fr-card-d': tone.dark.card,
    '--fr-card-hover-d': tone.dark.cardHover,
    '--fr-card-border-d': tone.dark.border,
    '--fr-chip-d': tone.dark.chip,
    '--fr-chip-hover-d': tone.dark.chipHover,
    '--fr-echo-veil': tone.dark.echoVeil,
    '--fr-rail-bg-l': tone.light.rail,
    '--fr-rail-sheen-l': tone.light.sheen,
    '--fr-card-l': tone.light.card,
    '--fr-card-hover-l': tone.light.cardHover,
    '--fr-card-border-l': tone.light.border,
    '--fr-chip-l': tone.light.chip,
    '--fr-chip-hover-l': tone.light.chipHover,
    '--fr-echo-veil-l': tone.light.echoVeil,
  };
}
