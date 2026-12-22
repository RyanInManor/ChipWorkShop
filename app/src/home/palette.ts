/**
 * 风景调色板：从今天的风景照片里取 5 个主色，写在 <html> 的 --scene-1 … --scene-5 上，
 * 主界面的面板、光效、渐变都用它们——每一天的风景不一样，主界面就跟着换一套颜色。
 * 图在界面线程里用 canvas 缩小了算（32×18 那点像素，不卡），服务端不参与；算不出来就什么都不写，
 * 样式里各处都有兜底色。同一张图只算一次。
 */
import { useSyncExternalStore } from 'react';
import { readableAccent } from '../sceneryColor';

export interface ScenePalette {
  url: string;
  /** 5 个主色 #rrggbb，按在图里占的面积从大到小 */
  colors: string[];
  /** 整张图偏暗(0)还是偏亮(1) */
  brightness: number;
  /** 挑出来当强调色的那一个（校正过亮度，浅色字压在它做的光晕上还看得清） */
  accent: string;
  /** 图里最显眼的那个「艳色」（雪原里的绿皮火车、夜色里的灯）：没有就回空串。主界面的强调光点用它，才真叫每天不一样 */
  vivid: string;
}

const cache = new Map<string, ScenePalette>();
let current: ScenePalette | null = null;
const listeners = new Set<() => void>();

const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

function dist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** 从一张图里取 5 个主色（#rrggbb）：缩到 48×27，按“颜色桶”数像素，饱和的、不太黑不太白的算得更重；挨得近的只留一个 */
export async function scenePalette(url: string): Promise<ScenePalette | null> {
  const hit = cache.get(url);
  if (hit) return hit;
  const made = await extract(url);
  if (!made) return null;
  cache.set(url, made);
  return made;
}

async function extract(url: string): Promise<ScenePalette | null> {
  // 和 sceneryColor.ts 一样等 onload 不等 decode()：窗口被整个盖住时 decode() 可能一直不回话
  const img = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('风景图加载失败'));
    img.src = url;
  });
  try {
    await loaded;
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 27;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const buckets = new Map<number, { n: number; w: number; r: number; g: number; b: number }>();
    let bright = 0;
    let pixels = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const gr = d[i + 1];
      const b = d[i + 2];
      const mx = Math.max(r, gr, b);
      const mn = Math.min(r, gr, b);
      const key = ((r >> 5) << 6) | ((gr >> 5) << 3) | (b >> 5);
      const bk = buckets.get(key) ?? { n: 0, w: 0, r: 0, g: 0, b: 0 };
      const w = 0.2 + (mx - mn) / 255 + (mx > 30 && mx < 235 ? 0.3 : 0);
      bk.n += 1;
      bk.w += w;
      bk.r += r;
      bk.g += gr;
      bk.b += b;
      buckets.set(key, bk);
      bright += (0.299 * r + 0.587 * gr + 0.114 * b) / 255;
      pixels += 1;
    }
    if (!pixels || !buckets.size) return null;
    const sorted = [...buckets.values()].sort((a, b) => b.w - a.w);
    const colors: [number, number, number][] = [];
    for (const bk of sorted) {
      const rgb: [number, number, number] = [bk.r / bk.n, bk.g / bk.n, bk.b / bk.n];
      if (colors.every((c2) => dist(rgb, c2) > 48)) colors.push(rgb);
      if (colors.length === 5) break;
    }
    if (!colors.length) return null;
    // 颜色很少的图（雪原、夜景）拿主色深一号浅一号凑满 5 个，样式里按序号取用才不会落空
    while (colors.length < 5) {
      const base = colors[colors.length % colors.length];
      const k = colors.length % 2 === 0 ? 1.25 : 0.7;
      colors.push([base[0] * k, base[1] * k, base[2] * k]);
    }
    const hexes = colors.map((c2) => hex(c2[0], c2[1], c2[2]));
    // 艳色：占的地方不用大，但得够鲜艳、也不能小到只是一粒噪点（不到 1.5% 的不要）
    let vivid = '';
    let best = 0;
    for (const bk of buckets.values()) {
      const share = bk.n / pixels;
      if (share < 0.015) continue;
      const r = bk.r / bk.n;
      const gr = bk.g / bk.n;
      const b = bk.b / bk.n;
      const sat = (Math.max(r, gr, b) - Math.min(r, gr, b)) / Math.max(1, Math.max(r, gr, b));
      if (sat < 0.3) continue;
      const score = sat * Math.sqrt(share);
      if (score > best) {
        best = score;
        vivid = readableAccent(hex(r, gr, b));
      }
    }
    return { url, colors: hexes, brightness: bright / pixels, accent: readableAccent(hexes[0]), vivid };
  } catch {
    return null;
  }
}

/** 把调色板写到 <html> 的 --scene-* 变量上（null = 擦掉，回到兜底色） */
export function applyScenePalette(p: ScenePalette | null): void {
  const root = document.documentElement;
  if (!p) {
    for (let i = 1; i <= 5; i += 1) root.style.removeProperty(`--scene-${i}`);
    root.style.removeProperty('--scene-bright');
    root.style.removeProperty('--scene-accent');
    root.style.removeProperty('--scene-vivid');
    return;
  }
  p.colors.forEach((c, i) => root.style.setProperty(`--scene-${i + 1}`, c));
  root.style.setProperty('--scene-bright', p.brightness.toFixed(3));
  root.style.setProperty('--scene-accent', p.accent);
  if (p.vivid) root.style.setProperty('--scene-vivid', p.vivid);
  else root.style.removeProperty('--scene-vivid');
}

/** 当前这份调色板换成它，并写到 <html> 上；订阅 useScenePalette 的人会重画 */
export function setScenePalette(p: ScenePalette | null): void {
  current = p;
  applyScenePalette(p);
  for (const cb of [...listeners]) cb();
}

/** 主界面用：当前的风景调色板（还没算出来是 null） */
export function useScenePalette(): ScenePalette | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => current,
  );
}

/** 亮度 0~1 → 颜色字符串带上透明度（主界面的玻璃面板按风景明暗调深浅） */
export function withAlpha(hexColor: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hexColor.trim());
  if (!m) return hexColor;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
