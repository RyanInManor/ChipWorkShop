/**
 * A+ 的 life 块（layer 插槽）：让风景「活」一点，两样都克制——
 *  (a) 跟着风景走的微粒层：整屏 <canvas>（不接鼠标），按今天风景的标题 / 调色板判断画什么——
 *      标题带 雪/冬/冰/snow/winter，或调色板很亮很淡 → 缓慢飘落的雪（近大远小、带一点横漂和快慢差）；
 *      带 雨/rain → 细雨丝（短斜线，落得快）；带 夜/星/月/night/star → 眨眼的星 + 几只萤火；
 *      带 海/湖/河/浪/sea/ocean/lake/river → 水面光斑（下三分之一，慢慢明灭）；其它 → 极淡浮尘。
 *      存在感是「注意到才看见」：不盖照片、不像贴纸；数量按面积（2560×1440 ≈ 120，1100×700 ≈ 40）。
 *  (b) 鼠标视差：鼠标移动时背景照片朝反方向极慢偏移（最多 ±10px，rAF 里 lerp，离开 / 停下后慢慢回中），
 *      保留 launch.css 原有的 40s 1.00→1.06 kenburns 放大——那个动画动的是 transform，
 *      这里写 <img> 的独立 translate 属性（CSS 里 translate 先于 transform 合成，互不打架）；
 *      选择器只在 .launch.aplus 里生效（见 life.css），暗纱的 600ms 淡入（父元素的 opacity）不碰。
 *
 * 开发专用：网址加 &fx=snow|rain|stars|sea|dust 强制指定种类——只给开发验收用，
 * 学生不会带着这个参数打开软件；没有 fx（或拼错）时永远按风景自动判断。
 * 再加 &fxstrong=1 是「明显一些」的版本（数量 ×2.6、个头 ×1.5）——同样只给对比挑选用，默认不带。
 *
 * 性能：只动 transform / opacity / translate；canvas 背板按 devicePixelRatio 取，最多 1.5 倍；
 * 页面不可见（document.visibilityState）或风景没就位（.launch-bg.is-ready）时不跑；
 * 卸载时 rAF / 监听 / 内联样式全部收回。prefers-reduced-motion: reduce 时两样都不做（照片回到原样）。
 * 开发验收用：每帧脚本耗时记在 window.__apLife 的 60 帧环形缓冲里（组件卸载时删掉）。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { LaunchPageProps } from '../../LaunchPage';
import { useScenePalette, type ScenePalette } from '../../../home/palette';
import type { APlusPiece } from '../index';
import './life.css';

type FxKind = 'snow' | 'rain' | 'stars' | 'sea' | 'dust';

const FX_KINDS: readonly FxKind[] = ['snow', 'rain', 'stars', 'sea', 'dust'];

/** 开发参数 ?fx=…：强制指定种类。没写或拼错回 null（= 按风景自动判断） */
function forcedFx(): FxKind | null {
  try {
    const v = (new URLSearchParams(window.location.search).get('fx') ?? '').trim().toLowerCase();
    return (FX_KINDS as readonly string[]).includes(v) ? (v as FxKind) : null;
  } catch {
    return null;
  }
}

/** 开发参数 ?fxstrong=1：粒子「明显一些」。没写回 false（= 默认的淡） */
function forcedStrong(): boolean {
  try {
    const v = (new URLSearchParams(window.location.search).get('fxstrong') ?? '').trim().toLowerCase();
    return v === '1' || v === 'on';
  } catch {
    return false;
  }
}

/** 调色板「很亮很淡」：整图亮度够高，五个主色平均起来又白又没饱和度（雪原、雾天这类白茫茫的） */
function paleBright(p: ScenePalette): boolean {
  if (p.brightness < 0.55) return false;
  let lum = 0;
  let sat = 0;
  for (const c of p.colors) {
    const n = parseInt(c.slice(1), 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    lum += (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    sat += mx === 0 ? 0 : (mx - mn) / mx;
  }
  return lum / p.colors.length > 0.66 && sat / p.colors.length < 0.28;
}

/** 按标题关键词 + 调色板判断画什么；顺序照 雪→雨→星→水，避免「雪夜」这类两个都沾的来回跳 */
function detectFx(title: string, palette: ScenePalette | null): FxKind {
  const t = title.toLowerCase();
  if (/雪|冬|冰|snow|winter/.test(t)) return 'snow';
  if (/雨|rain/.test(t)) return 'rain';
  if (/夜|星|月|night|star|moon/.test(t)) return 'stars';
  if (/海|湖|河|浪|sea|ocean|lake|river/.test(t)) return 'sea';
  if (palette && paleBright(palette)) return 'snow';
  return 'dust';
}

/** 一颗粒：位置 + 深度（z：0.35 远 ~ 1 近，管大小 / 快慢 / 透明度）+ 各自的节奏参数 */
interface P {
  x: number;
  y: number;
  z: number;
  r: number;
  a: number;
  vy: number;
  phase: number;
  freq: number;
  amp: number;
}

/** 萤火：绕着自己的家画 Lissajous，慢慢飞 */
interface Fly {
  x: number;
  y: number;
  ax: number;
  ay: number;
  f1: number;
  f2: number;
  p1: number;
  p2: number;
  sp: number;
  ph: number;
}

/** 柔光圆点贴图（径向渐变）：海面光斑 / 萤火的光晕用它，每帧不再现造渐变 */
function makeSoftDot(rgb: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb},0.9)`);
    grad.addColorStop(0.45, `rgba(${rgb},0.38)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return c;
}

/** 往背景图上写视差偏移（独立 translate 属性，和 kenburns 的 transform 动画并存） */
function setTranslate(img: HTMLImageElement, v: string): void {
  (img.style as CSSStyleDeclaration & { translate?: string }).translate = v;
}

/** 验收用的小账本：60 帧每帧脚本耗时（ms）的环形缓冲 + 基本信息 */
interface LifePerf {
  kind: string;
  count: number;
  cssW: number;
  cssH: number;
  pxW: number;
  dpr: number;
  ring: Float32Array;
}

function Life({ scenery }: LaunchPageProps): JSX.Element | null {
  const palette = useScenePalette();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // 系统设置中途改了也要跟（改了就整块撤掉，照片回到原样）
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // fx= 强制指定优先；没有就按标题 + 调色板判断（调色板算出来前后可能不一样，跟着换）
  const kind = forcedFx() ?? detectFx(scenery?.title ?? '', palette);

  useEffect(() => {
    if (reduced) return undefined; // 减少动态：粒子、视差两样都不做
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const rootEl = canvas?.closest('.launch.aplus');
    if (!canvas || !ctx || !rootEl) return undefined;

    const dotCool = makeSoftDot('235,240,248'); // 海面光斑（偏月光白）
    const dotWarm = makeSoftDot('255,232,150'); // 萤火（暖黄）

    // 「明显一些」（?fxstrong=1，只给对比挑选用）：数量 ×2.6、个头 ×1.5；默认都是 1
    const strong = forcedStrong();
    const kN = strong ? 2.6 : 1;
    const kR = strong ? 1.5 : 1;

    let raf = 0;
    let running = false;
    let ready = false;
    let bg: HTMLImageElement | null = null;
    let shifted = false;
    let parts: P[] = [];
    let flies: Fly[] = [];
    let w = 0;
    let h = 0;
    let t = 0;
    let last = 0;
    let ri = 0;

    // —— 视差：目标（tx/ty）和当前（cx/cy），每帧往目标挪 4%；鼠标停 3 秒后目标慢慢归零 ——
    const MAX_SHIFT = 10;
    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let lastMove = -1e9;

    const perf: LifePerf = { kind, count: 0, cssW: 0, cssH: 0, pxW: 0, dpr: 1, ring: new Float32Array(60) };
    (window as unknown as { __apLife?: LifePerf }).__apLife = perf;

    const makeOne = (W: number, H: number): P => {
      const z = 0.35 + Math.random() * 0.65;
      if (kind === 'rain') {
        // amp 复用成「斜率」（横移 = 落距 × amp），freq 复用成「线长」
        return { x: Math.random() * W, y: Math.random() * H, z, r: 1, a: 0.2 + 0.3 * z, vy: 300 + Math.random() * 260, phase: 0, freq: 9 + Math.random() * 7, amp: 0.18 + 0.07 * z };
      }
      if (kind === 'stars') {
        // 静止的星；freq = 眨的速度，y 限制在上部（0~78%）
        return { x: Math.random() * W, y: Math.random() * H * 0.78, z, r: (0.6 + Math.random() * 1.1) * kR, a: 0.2 + Math.random() * 0.55, vy: 0, phase: Math.random() * Math.PI * 2, freq: 0.4 + Math.random() * 1.4, amp: 0 };
      }
      if (kind === 'sea') {
        // amp 复用成「光斑宽」（26~86px），freq = 明灭节奏；只摆在下三分之一
        return { x: Math.random() * W, y: H * (0.72 + Math.random() * 0.26), z, r: 1, a: 0.12 + 0.2 * z, vy: 0, phase: Math.random() * Math.PI * 2, freq: 0.12 + Math.random() * 0.25, amp: 26 + Math.random() * 60 };
      }
      // 雪 / 浮尘：vy 是基础速度（雪向下、浮尘向上），amp 是横漂幅度，r 直径约 1~3.5px 近大远小
      const up = kind === 'dust';
      return {
        x: Math.random() * W,
        y: Math.random() * H,
        z,
        r: (up ? 0.7 + Math.random() * 0.8 : 0.5 + Math.random() * 1.25) * kR * (0.6 + 0.4 * z),
        a: Math.min(1, (up ? 0.12 + 0.26 * z : 0.26 + 0.44 * z) * (strong ? 1.2 : 1)),
        vy: up ? -(4 + Math.random() * 7) : 10 + Math.random() * 22,
        phase: Math.random() * Math.PI * 2,
        freq: 0.25 + Math.random() * 0.45,
        amp: 5 + Math.random() * 11,
      };
    };

    const seed = (): void => {
      // 数量按面积：2560×1440≈120，1100×700≈39；海面光斑少而大、浮尘略少
      const base = Math.min(120, Math.max(24, Math.round(18 + (w * h) / 36000)));
      const mult = kind === 'sea' ? 0.55 : kind === 'dust' ? 0.85 : 1;
      const n = Math.max(12, Math.min(strong ? 320 : 120, Math.round(base * mult * kN)));
      parts = [];
      for (let i = 0; i < n; i += 1) parts.push(makeOne(w, h));
      flies = [];
      if (kind === 'stars') {
        const nf = 4 + Math.round(Math.random() * 2);
        for (let i = 0; i < nf; i += 1) {
          flies.push({
            x: w * (0.2 + Math.random() * 0.6),
            y: h * (0.25 + Math.random() * 0.5),
            ax: 40 + Math.random() * 80,
            ay: 30 + Math.random() * 60,
            f1: 0.05 + Math.random() * 0.08,
            f2: 0.03 + Math.random() * 0.06,
            p1: Math.random() * Math.PI * 2,
            p2: Math.random() * Math.PI * 2,
            sp: 0.5 + Math.random() * 0.7,
            ph: Math.random() * Math.PI * 2,
          });
        }
      }
      perf.count = n;
    };

    const fit = (): void => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5); // 背板最多 1.5 倍，别为清晰度烧内存
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      perf.cssW = w;
      perf.cssH = h;
      perf.pxW = canvas.width;
      perf.dpr = dpr;
      seed();
    };

    const stop = (): void => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      running = false;
      last = 0;
    };

    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame);
      if (document.visibilityState !== 'visible') return; // 保险：不可见就不画（visibilitychange 里也会停）
      const dt = last > 0 ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      t += dt;
      const t0 = performance.now();

      // 视差（和粒子同一条 rAF，不多开循环）
      if (now - lastMove > 3000) {
        tx += -tx * 0.02; // 鼠标停了：目标慢慢回中
        ty += -ty * 0.02;
      }
      cx += (tx - cx) * 0.04;
      cy += (ty - cy) * 0.04;
      if (bg) {
        if (Math.abs(cx) + Math.abs(cy) > 0.05) {
          setTranslate(bg, `${cx.toFixed(2)}px ${cy.toFixed(2)}px`);
          shifted = true;
        } else if (shifted) {
          setTranslate(bg, '0px 0px');
          shifted = false;
        }
      }

      ctx.clearRect(0, 0, w, h);

      if (kind === 'snow') {
        ctx.fillStyle = 'rgb(238,244,252)';
        for (const p of parts) {
          p.y += p.vy * p.z * dt;
          p.x += 3.2 * p.z * dt; // 一点恒定的微风
          if (p.y - p.r > h) {
            p.y = -p.r;
            p.x = Math.random() * w;
          }
          if (p.x - p.r > w) p.x = -p.r;
          ctx.globalAlpha = p.a;
          ctx.beginPath();
          ctx.arc(p.x + Math.sin(t * p.freq + p.phase) * p.amp, p.y, p.r, 0, 6.2832);
          ctx.fill();
        }
      } else if (kind === 'rain') {
        ctx.strokeStyle = 'rgb(198,214,232)';
        ctx.lineWidth = 1;
        for (const p of parts) {
          const v = p.vy * (0.6 + 0.4 * p.z) * dt;
          p.y += v;
          p.x -= v * p.amp; // 斜着落（风往左），横移和线段的斜率一致
          if (p.y > h + 16) {
            p.y = -16;
            p.x = Math.random() * (w + 80);
          }
          ctx.globalAlpha = p.a;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.freq * p.amp, p.y + p.freq);
          ctx.stroke();
        }
      } else if (kind === 'stars') {
        ctx.fillStyle = 'rgb(226,234,248)';
        for (const p of parts) {
          const tw = 0.5 + 0.5 * Math.sin(t * p.freq * 2 + p.phase);
          ctx.globalAlpha = p.a * (0.35 + 0.65 * tw);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, 6.2832);
          ctx.fill();
        }
        for (const f of flies) {
          const x = f.x + Math.cos(t * f.f1 + f.p1) * f.ax + Math.cos(t * f.f2 + f.p2) * f.ax * 0.4;
          const y = f.y + Math.sin(t * f.f2 + f.p2) * f.ay + Math.sin(t * f.f1 * 0.7 + f.p1) * f.ay * 0.4;
          const glow = 0.5 + 0.5 * Math.sin(t * f.sp + f.ph);
          const s = 9 + 7 * glow;
          ctx.globalAlpha = 0.14 + 0.2 * glow;
          ctx.drawImage(dotWarm, x - s / 2, y - s / 2, s, s);
          ctx.globalAlpha = 0.45 + 0.5 * glow;
          ctx.fillStyle = 'rgb(255,236,170)';
          ctx.beginPath();
          ctx.arc(x, y, 1.1, 0, 6.2832);
          ctx.fill();
        }
      } else if (kind === 'sea') {
        for (const p of parts) {
          const tw = 0.5 + 0.5 * Math.sin(t * p.freq * 2 + p.phase);
          const sw = p.amp * (0.8 + 0.4 * p.z);
          const sh = 5 + 9 * p.z;
          ctx.globalAlpha = p.a * (0.35 + 0.65 * tw);
          ctx.drawImage(dotCool, p.x - sw / 2, p.y - sh / 2, sw, sh);
        }
      } else {
        ctx.fillStyle = 'rgb(240,241,238)';
        for (const p of parts) {
          p.y += p.vy * p.z * dt; // vy 是负的：慢慢上浮
          if (p.y + p.r < 0) {
            p.y = h + p.r;
            p.x = Math.random() * w;
          }
          ctx.globalAlpha = p.a * (0.7 + 0.3 * Math.sin(t * 0.6 + p.phase));
          ctx.beginPath();
          ctx.arc(p.x + Math.sin(t * p.freq + p.phase) * p.amp, p.y, p.r, 0, 6.2832);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      perf.ring[ri] = performance.now() - t0;
      ri = (ri + 1) % 60;
    };

    const startIfReady = (): void => {
      if (running || !ready || document.visibilityState !== 'visible') return;
      running = true;
      raf = requestAnimationFrame(frame);
    };

    // —— 视差监听：挂 window（插槽盒子不接鼠标；启动页本来就是全屏的）——
    const onMove = (e: PointerEvent): void => {
      const iw = window.innerWidth || 1;
      const ih = window.innerHeight || 1;
      tx = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, -((e.clientX / iw) - 0.5) * 2 * MAX_SHIFT));
      ty = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, -((e.clientY / ih) - 0.5) * 2 * MAX_SHIFT));
      lastMove = performance.now();
    };
    const onLeave = (): void => {
      tx = 0;
      ty = 0;
    };
    const onVis = (): void => {
      if (document.visibilityState === 'visible') startIfReady();
      else stop();
    };
    const onResize = (): void => {
      if (ready) fit();
    };

    // 风景没就位不跑：250ms 探一次 .launch-bg.is-ready（淡入完成 = 图已 onLoad），就位了才起 rAF
    const probe = window.setInterval(() => {
      const ok = rootEl.querySelector('.launch-bg.is-ready img') != null;
      if (ok && !ready) {
        ready = true;
        bg = rootEl.querySelector('.launch-bg img') as HTMLImageElement | null;
        fit();
        startIfReady();
      } else if (!ok && ready) {
        // 换图了（跨天 / 重取）：骨架会先摘掉 is-ready 再淡入新图，这期间停手
        ready = false;
        bg = null;
        stop();
      }
    }, 250);

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);

    return () => {
      window.clearInterval(probe);
      stop();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
      if (bg) setTranslate(bg, '');
      delete (window as unknown as { __apLife?: LifePerf }).__apLife;
    };
  }, [reduced, kind, scenery?.url]);

  // 风景没就位整页是深色底 + 中央品牌字，这里也不画（跟 A+ 模板一样的约定）
  if (!scenery || reduced) return null;
  return (
    <div className="ap-life-root" aria-hidden="true">
      <canvas ref={canvasRef} className="ap-life-canvas" />
    </div>
  );
}

const piece: APlusPiece = { id: 'life', slot: 'layer', order: 10, Component: Life };

export default piece;
