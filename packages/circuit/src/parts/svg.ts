/**
 * SVG 外观的公共小工具。
 * 画布底色是浅色（#f6f5ef 纸色），元件线条用深色 #333，通电/点亮用亮色。
 * 所有坐标都是元件局部坐标，原点 (0,0) 在左上角，引脚端点和 PinDef 完全一致。
 * 注意：svg 里刻意不用 <defs> 和 id（避免多实例/多类型撞名），光晕用半透明圆叠加；
 * "渐变"用纯色 + 半透明叠层模拟。
 */

export const S = '#333';
/** 浅色纸底上的引脚名小字 */
export const LABEL = '#55565a';
/** 深色本体上的丝印小字 */
export const SILK = '#9aa0a8';
/** 常规线宽 */
export const LINE = 1.4;

/**
 * 把 extra 里的属性合并进默认属性串：同名属性以 extra 为准（删掉默认的再拼上）。
 * 没有这步会画出 fill="a" ... fill="b" 这种重复属性——浏览器宽容，严格 XML 直接报错。
 */
function merge(base: string, extra: string): string {
  if (!extra) return base;
  let out = base;
  for (const m of extra.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) {
    out = out.replace(new RegExp(` ${m[1]}="[^"]*"`), '');
  }
  return out + ' ' + extra;
}

/** 引脚端点的小圆点（测试会检查每个引脚坐标都出现在 svg 里） */
export function pin(x: number, y: number): string {
  return `<circle cx="${x}" cy="${y}" r="2.2" fill="${S}" stroke="none"/>`;
}

export function pins(list: Array<{ x: number; y: number }>): string {
  return list.map((p) => pin(p.x, p.y)).join('');
}

/** 从引脚点到元件本体的短引线（圆头） */
export function stub(x1: number, y1: number, x2: number, y2: number): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${S}" stroke-width="1.4" stroke-linecap="round"/>`;
}

export function rect(x: number, y: number, w: number, h: number, extra = ''): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}"${merge(` rx="2" fill="none" stroke="${S}" stroke-width="1.4"`, extra)}/>`;
}

export function rectFill(x: number, y: number, w: number, h: number, fill: string, extra = ''): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}"${merge(` rx="2" fill="${fill}" stroke="${S}" stroke-width="1.4"`, extra)}/>`;
}

export function circle(cx: number, cy: number, r: number, extra = ''): string {
  return `<circle cx="${cx}" cy="${cy}" r="${r}"${merge(` fill="none" stroke="${S}" stroke-width="1.4"`, extra)}/>`;
}

export function line(x1: number, y1: number, x2: number, y2: number, extra = ''): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${merge(` stroke="${S}" stroke-width="1.4" stroke-linecap="round"`, extra)}/>`;
}

/** 路径（默认无填充、深色圆头描边） */
export function pathEl(d: string, extra = ''): string {
  return `<path d="${d}"${merge(` fill="none" stroke="${S}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"`, extra)}/>`;
}

/** 实心三角箭头，指向 angleDeg 方向（0°=向右，90°=向下），(tx,ty) 是箭尖 */
export function arrowHead(tx: number, ty: number, angleDeg: number, size = 4.5, fill = S): string {
  const a = (angleDeg * Math.PI) / 180;
  const back = { x: tx - size * Math.cos(a), y: ty - size * Math.sin(a) };
  const perp = { x: Math.sin(a), y: -Math.cos(a) };
  const w = size * 0.62;
  const p1 = `${round(back.x + perp.x * w)},${round(back.y + perp.y * w)}`;
  const p2 = `${round(back.x - perp.x * w)},${round(back.y - perp.y * w)}`;
  return `<polygon points="${round(tx)},${round(ty)} ${p1} ${p2}" fill="${fill}" stroke="none"/>`;
}

function round(v: number): string {
  return String(Math.round(v * 100) / 100);
}

export function text(x: number, y: number, s: string, size = 9, fill = S, anchor = 'middle', extra = ''): string {
  const esc = s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  const base = ` x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-family="'Segoe UI','Microsoft YaHei',sans-serif"`;
  return `<text${merge(base, extra)}>${esc}</text>`;
}

export function mono(x: number, y: number, s: string, size: number, fill: string, anchor = 'middle', extra = ''): string {
  const esc = s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  const base = ` x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-family="Consolas,monospace"`;
  return `<text${merge(base, extra)}>${esc}</text>`;
}

/**
 * 引脚名小字（画在引脚旁的短线/引线附近）。dy 是相对引脚点的基线偏移，
 * 横向引线习惯放线上方（dy≈-1.8），字号不小于 7。
 */
export function pinLabel(x: number, y: number, s: string, size = 7, fill = LABEL): string {
  return mono(x, y - 1.8, s, size, fill);
}

/** 柔和光晕：三层半透明圆，从外到内越来越实 */
export function glow(cx: number, cy: number, r: number, color: string): string {
  return (
    `<circle cx="${cx}" cy="${cy}" r="${r * 2.3}" fill="${color}" opacity="0.10" stroke="none"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 1.55}" fill="${color}" opacity="0.18" stroke="none"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 1.05}" fill="${color}" opacity="0.28" stroke="none"/>`
  );
}

/** 七段数码管的一段（横向或纵向六边形）。horiz=true 横段 */
export function segPoly(cx: number, cy: number, len: number, horiz: boolean): string {
  const h = 2.6;
  const l = len / 2;
  const pts = horiz
    ? `${cx - l},${cy} ${cx - l + h * 1.6},${cy - h} ${cx + l - h * 1.6},${cy - h} ${cx + l},${cy} ${cx + l - h * 1.6},${cy + h} ${cx - l + h * 1.6},${cy + h}`
    : `${cx},${cy - l} ${cx + h},${cy - l + h * 1.6} ${cx + h},${cy + l - h * 1.6} ${cx},${cy + l} ${cx - h},${cy + l - h * 1.6} ${cx - h},${cy - l + h * 1.6}`;
  return `<polygon points="${pts}"/>`;
}
