/**
 * 从风景里取色：给界面估一个“主色调”，再校正成适合当强调色的亮度。
 * 启动页和工作台都用；图在界面线程里用 canvas 缩小了算，服务端不参与。
 */

/** 从一张图里估主色调（#rrggbb）：缩到 32×18 后按饱和度加权平均。算不出来给空串 */
export async function dominantColor(url: string): Promise<string> {
  // 等图片“加载完成”，不等 img.decode()：窗口没显示在屏幕上时（最小化、被别的窗口整个盖住），
  // decode() 可能一直不回话，取色就永远做不完，“强调色跟风景走”也就不生效。
  // 加载完成以后图就能画，缩小这一步由 drawImage 自己解码。
  const img = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('风景图加载失败'));
    img.src = url;
  });
  try {
    await loaded;
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 18;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return '';
    g.drawImage(img, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let r = 0;
    let gr = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]);
      const mn = Math.min(d[i], d[i + 1], d[i + 2]);
      // 饱和度高、不太黑不太白的像素更有代表性
      const w = 0.15 + (mx - mn) / 255 + (mx > 30 && mx < 235 ? 0.3 : 0);
      r += d[i] * w;
      gr += d[i + 1] * w;
      b += d[i + 2] * w;
      n += w;
    }
    if (!n) return '';
    const h = (v: number) => Math.round(v).toString(16).padStart(2, '0');
    return `#${h(r / n)}${h(gr / n)}${h(b / n)}`;
  } catch {
    return '';
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/**
 * 把一个颜色校正成能当强调色用的：按钮是“强调色底 + 深色字”，所以亮度必须在 0.55~0.72 之间
 * （太暗字看不清、太亮按钮发白没有分量）；饱和度压在 0.35~0.75（太灰没精神、太艳刺眼）。
 * 只保留原图的色相——这样每天的颜色都“像那张风景”。
 * 接近无彩色的（比如雪景、黑白照片）就保持灰：灰底配深色字照样读得清，硬安一个色相反而假。
 * 启动页和工作台都只用这一个函数，别处不要再各写一份。
 */
export function readableAccent(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return '';
  const [h, s, l] = rgbToHsl(parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16));
  const [r, g, b] = hslToRgb(h, s < 0.06 ? s : clamp(s, 0.35, 0.75), clamp(l, 0.55, 0.72));
  const c = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** 颜色的相对亮度（0~1），判断“这张图整体偏亮还是偏暗”用 */
export function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return null;
  const ch = [1, 2, 3].map((i) => {
    const v = parseInt(m[i], 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
