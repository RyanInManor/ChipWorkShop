/**
 * 趣味功能 · 小芯片
 *
 * 工作台的画布右下角住着一只小芯片（DIP 封装的样子，自己画的 SVG，64px）：
 *   - 没事的时候偶尔眨眨眼；
 *   - 编译中眼睛眯成一条缝（专注）；编译通过笑 1.5 秒、身边冒几颗小星；编译出错晕 1.6 秒（眼睛打转、身体晃两下）；
 *   - 程序跑起来后，它头顶一排 8 个小灯实时显示 P1 口 8 个引脚的电平（和「运行情况」面板的口线电平一个口径：亮 = 高电平）；
 *   - 暂停时打瞌睡，冒 zZ。
 *
 * 性能：运行中界面每 50ms 来一帧，这里绝不为帧做 React 重渲染——
 *   灯用 ref 拿 DOM、requestAnimationFrame 里读 simStore 直接改 class，只在电平真的变了才写；
 *   状态仓库的订阅只改 data-* 属性（同样不重渲染）。React 只在“点开/关面板”这种低频事件里重画。
 *   量化的数挂在 window.__snccFunChip 上（renders = 组件渲染次数 / ledWrites = 灯的 class 写入次数）。
 *
 * 尊重 prefers-reduced-motion：不眨眼、不晃、不冒星星和 zZ，只换表情和颜色。
 * 不自动说话、不弹气泡；点它一下才出小面板（现在在干什么 + 成就 + 先躲起来）。
 * 「先躲起来」= 滑到屏幕右边缘只露一小条，点一下回来。
 */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { appStore, simStore } from '../store';
import './fun-chip.css';

const CHIP_SIZE = 64;

const reduceMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 给性能测量用的计数器（ui-shot 的 --eval 读它） */
const stats = { renders: 0, ledWrites: 0 };

/* ── 成就名单：和 fun-milestones 共用同一个本机存储键，这里只负责展示 ── */
const LS_ACH = 'sncc.fun.milestones.v1';
const ACHIEVEMENTS: Array<{ id: string; title: string }> = [
  { id: 'compile', title: '第一次编译通过' },
  { id: 'run', title: '第一次运行程序' },
  { id: 'breakpoint', title: '第一次打断点' },
  { id: 'save', title: '第一次保存实验' },
  { id: 'step', title: '第一次单步' },
];

function loadAchievements(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LS_ACH);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function fmtTime(t: number): string {
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/* ── 一时的表情（编译通过 / 出错），过后回到跟着软件走的常态 ── */
let transient: 'happy' | 'dizzy' | null = null;
let transientTimer: number | undefined;

function statusLine(): string {
  const s = appStore.get();
  if (transient === 'happy') return '刚编译通过，高兴一下下。';
  if (transient === 'dizzy') return '编译没通过，被报错拍晕了。看看「编译输出」里教你怎么改。';
  if (s.building) return '正在编译你的代码……';
  if (s.runState === 'running') return '程序跑着呢。头顶那排小灯，就是 P1 口 8 个引脚现在的电平。';
  if (s.runState === 'paused') return '打个盹，程序停住了。点「单步」走一行，或点「运行」接着跑。';
  if (s.runState === 'ready') return '程序装好了，还没开跑。点「编译并运行」它就动起来。';
  return '在画布边上守着。写好代码点「编译并运行」，它就忙起来了。';
}

/* ── 小星星 / zZ：临时 DOM 元素，动画放完自己删，不走 React ── */

function burstStars(host: HTMLElement): void {
  if (reduceMotion()) return;
  for (let i = 0; i < 5; i++) {
    const s = document.createElement('span');
    s.className = 'fun-chip-star';
    s.textContent = '★';
    const ang = (Math.PI * 2 * i) / 5 + Math.random() * 0.7;
    const dist = 36 + Math.random() * 16;
    s.style.setProperty('--dx', `${Math.round(Math.cos(ang) * dist)}px`);
    s.style.setProperty('--dy', `${Math.round(Math.sin(ang) * dist - 12)}px`);
    s.style.animationDelay = `${i * 40}ms`;
    s.addEventListener('animationend', () => s.remove());
    host.appendChild(s);
  }
}

function spawnZ(host: HTMLElement): void {
  if (reduceMotion()) return;
  const s = document.createElement('span');
  s.className = 'fun-chip-zz';
  s.textContent = 'z';
  s.addEventListener('animationend', () => s.remove());
  host.appendChild(s);
}

/* ── 摆放：贴住画布区域（.canvas-wrap）的右下角，不挡工具条、缩放和滚动条；
      躲起来时贴到屏幕右边缘只露一小条 ── */

function place(host: HTMLElement): void {
  const s = appStore.get();
  const wrap = document.querySelector('.canvas-wrap');
  if (s.view !== 'work' || !wrap) {
    host.style.display = 'none';
    return;
  }
  host.style.display = '';
  const r = wrap.getBoundingClientRect();
  let left = r.right - CHIP_SIZE - 16;
  let top = r.bottom - CHIP_SIZE - 14;
  left = Math.max(r.left + 8, left);
  top = Math.max(r.top + 8, top);
  if (host.dataset.hidden === '1') {
    left = window.innerWidth - 16; // 屏幕右边缘露 16px 的一条
    top = Math.min(top, window.innerHeight - CHIP_SIZE - 8);
  }
  host.style.left = `${Math.round(left)}px`;
  host.style.top = `${Math.round(top)}px`;
}

function hideChip(host: HTMLElement): void {
  host.dataset.hidden = '1';
  host.classList.add('fun-hidden');
  place(host);
}

function unhideChip(host: HTMLElement): void {
  delete host.dataset.hidden;
  host.classList.remove('fun-hidden');
  place(host);
}

/* ── SVG：DIP 封装的小芯片。各表情的眼睛 / 嘴都先画好，用 data-mood 在 CSS 里挑一组显示 ── */

function ChipSvg() {
  return (
    <svg className="fun-chip-svg" viewBox="0 0 64 64" width={CHIP_SIZE} height={CHIP_SIZE} aria-hidden="true" focusable="false">
      <g className="fun-chip-pins">
        {[21, 30, 39, 48].map((y) => (
          <rect key={`l${y}`} className="fun-chip-pin" x="3.5" y={y} width="8" height="3.6" rx="1.6" />
        ))}
        {[21, 30, 39, 48].map((y) => (
          <rect key={`r${y}`} className="fun-chip-pin" x="52.5" y={y} width="8" height="3.6" rx="1.6" />
        ))}
      </g>
      <rect className="fun-chip-body" x="10" y="12" width="44" height="44" rx="6.5" />
      <circle className="fun-chip-notch" cx="18" cy="20" r="2.6" />
      <text className="fun-chip-text" x="32" y="52.5" textAnchor="middle">
        SNCC
      </text>
      {/* 常态的眼睛（会眨） */}
      <g className="fun-chip-eyes fun-chip-eyes-open">
        <circle className="fun-chip-eye" cx="25" cy="29" r="4.6" />
        <circle className="fun-chip-eye" cx="39" cy="29" r="4.6" />
      </g>
      {/* 专注：眯成缝 */}
      <g className="fun-chip-eyes fun-chip-eyes-focus">
        <ellipse className="fun-chip-eye" cx="25" cy="29" rx="4.6" ry="2.2" />
        <ellipse className="fun-chip-eye" cx="39" cy="29" rx="4.6" ry="2.2" />
      </g>
      {/* 开心：弯成月牙 */}
      <g className="fun-chip-eyes fun-chip-eyes-happy">
        <path className="fun-chip-eye-line" d="M20.5 29.5 Q25 24.5 29.5 29.5" />
        <path className="fun-chip-eye-line" d="M34.5 29.5 Q39 24.5 43.5 29.5" />
      </g>
      {/* 晕：两个小圈打转 */}
      <g className="fun-chip-eyes fun-chip-eyes-dizzy">
        <g className="fun-chip-spin">
          <circle className="fun-chip-eye-ring" cx="25" cy="29" r="4.2" />
          <circle className="fun-chip-spin-dot" cx="25" cy="25.4" r="1.5" />
        </g>
        <g className="fun-chip-spin fun-chip-spin-alt">
          <circle className="fun-chip-eye-ring" cx="39" cy="29" r="4.2" />
          <circle className="fun-chip-spin-dot" cx="39" cy="25.4" r="1.5" />
        </g>
      </g>
      {/* 瞌睡：闭眼 */}
      <g className="fun-chip-eyes fun-chip-eyes-sleep">
        <path className="fun-chip-eye-line" d="M21.5 29.5 Q25 32.2 28.5 29.5" />
        <path className="fun-chip-eye-line" d="M35.5 29.5 Q39 32.2 42.5 29.5" />
      </g>
      {/* 嘴 */}
      <path className="fun-chip-mouth fun-chip-mouth-idle" d="M28.5 38.5 L35.5 38.5" />
      <path className="fun-chip-mouth fun-chip-mouth-happy" d="M26.5 37.5 Q32 43 37.5 37.5" />
      <path className="fun-chip-mouth fun-chip-mouth-dizzy" d="M26.5 39 q2.75 -3 5.5 0 t5.5 0" />
      <path className="fun-chip-mouth fun-chip-mouth-sleep" d="M29.5 39 Q32 41 34.5 39" />
    </svg>
  );
}

/* ── 面板：点小芯片才出现。挂在 body 上（不留在画布的面板里，免得被裁掉） ── */

function ChipPanel({ host, onClose }: { host: HTMLElement; onClose(): void }) {
  const r = host.getBoundingClientRect();
  const W = 268;
  let x = r.left - W - 14;
  if (x < 8) x = Math.min(window.innerWidth - W - 8, r.right + 14);
  const y = Math.min(Math.max(8, r.top - 6), Math.max(8, window.innerHeight - 320));
  const ach = loadAchievements();

  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const t = e.target as Element | null;
      if (t && (t.closest('.fun-chip-panel') || t.closest('.fun-chip-btn'))) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div className="fun-chip-panel" style={{ left: x, top: y }} role="dialog" aria-label="小芯片">
      <div className="fun-chip-panel-head">画布边的小芯片</div>
      <div className="fun-chip-panel-sec">
        <div className="fun-chip-panel-cap">现在在干什么</div>
        <div className="fun-chip-panel-line">{statusLine()}</div>
      </div>
      <div className="fun-chip-panel-sec">
        <div className="fun-chip-panel-cap">成就</div>
        <ul className="fun-chip-ach">
          {ACHIEVEMENTS.map((a) => {
            const at = ach[a.id];
            return (
              <li key={a.id} className={at ? 'fun-chip-ach-row is-done' : 'fun-chip-ach-row'}>
                <span className="fun-chip-ach-dot" aria-hidden="true" />
                <span className="fun-chip-ach-name">{a.title}</span>
                <span className="fun-chip-ach-time">{at ? fmtTime(at) : '还没达成'}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <button
        type="button"
        className="fun-chip-hidebtn"
        onClick={() => {
          hideChip(host);
          onClose();
        }}
      >
        先躲起来
      </button>
    </div>,
    document.body,
  );
}

/* ── 小芯片本体。React 只画一次静态结构和面板；其余全部走 data-* / class ── */

function Chip({ host }: { host: HTMLElement }) {
  const [panelOpen, setPanelOpen] = useState(false);
  const rootRef = useRef<HTMLButtonElement>(null);
  stats.renders += 1;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;

    let prevBuild: unknown = appStore.get().build;
    let zzTimer: number | undefined;

    // 常态表情：跟着软件走。只写 data-mood，不重渲染
    const applyMood = (): void => {
      const s = appStore.get();
      let mood: string;
      if (transient) mood = transient;
      else if (s.building) mood = 'focus';
      else if (s.runState === 'paused') mood = 'sleepy';
      else mood = 'idle';
      root.dataset.mood = mood;
      if (mood === 'sleepy' && zzTimer === undefined) zzTimer = window.setInterval(() => spawnZ(host), 1400);
      if (mood !== 'sleepy' && zzTimer !== undefined) {
        window.clearInterval(zzTimer);
        zzTimer = undefined;
      }
    };

    const unsubApp = appStore.subscribe(() => {
      // 整段包 try/catch：这里抛错不许带停排在后面的界面（工程规矩 18）
      try {
        const s = appStore.get();
        if (s.build !== prevBuild) {
          prevBuild = s.build;
          if (s.build?.ok) {
            transient = 'happy';
            burstStars(host);
          } else if (s.build) {
            transient = 'dizzy';
          }
          if (transient) {
            const dur = transient === 'happy' ? 1500 : 1600;
            root.dataset.mood = transient;
            if (transientTimer !== undefined) window.clearTimeout(transientTimer);
            transientTimer = window.setTimeout(() => {
              transient = null;
              transientTimer = undefined;
              applyMood();
            }, dur);
          }
        }
        applyMood();
        place(host);
      } catch (e) {
        console.error('[趣味功能] fun-chip 处理状态时出错', e);
      }
    });

    // P1 口的 8 个灯：读 simStore 直接改 class，电平没变就一个字都不写。
    // rAF 自带节流（页面挡住时根本不走），不必跟 50ms 一帧的节奏重渲染
    const leds = root.querySelectorAll<HTMLElement>('.fun-chip-led');
    let raf = 0;
    let lastBits = -1;
    const loop = (): void => {
      try {
        const snap = simStore.get().frame.snapshot;
        const show = !!snap && appStore.get().runState !== 'empty';
        const sv = show ? 'on' : 'off';
        if (root.dataset.lights !== sv) root.dataset.lights = sv;
        const bits = snap ? snap.ports[1].pin & 255 : 0;
        if (bits !== lastBits) {
          lastBits = bits;
          for (let i = 0; i < 8; i++) {
            const on = (bits >> i) & 1;
            const el = leds[i];
            if (el && el.dataset.on !== String(on)) {
              el.dataset.on = String(on);
              stats.ledWrites += 1;
            }
          }
        }
      } catch (e) {
        console.error('[趣味功能] fun-chip 更新小灯时出错', e);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    applyMood();
    place(host);

    return () => {
      unsubApp();
      cancelAnimationFrame(raf);
      if (zzTimer !== undefined) window.clearInterval(zzTimer);
      if (transientTimer !== undefined) window.clearTimeout(transientTimer);
    };
  }, [host]);

  return (
    <>
      <button
        type="button"
        ref={rootRef}
        className="fun-chip-btn"
        data-mood="idle"
        data-lights="off"
        aria-label="小芯片。点一下看它在干什么"
        title="小芯片"
        onClick={() => {
          if (host.dataset.hidden === '1') {
            unhideChip(host);
            return;
          }
          setPanelOpen((o) => !o);
        }}
      >
        <span className="fun-chip-leds" title="P1 口 8 个引脚的电平（亮 = 高电平）">
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} className="fun-chip-led" data-on="0" data-pin={`P1.${i}`} />
          ))}
        </span>
        <ChipSvg />
      </button>
      {panelOpen ? <ChipPanel host={host} onClose={() => setPanelOpen(false)} /> : null}
    </>
  );
}

/** install()：自己的 fixed 容器挂到 body 上，React 根画小芯片 */
export default function install(): void {
  const host = document.createElement('div');
  host.className = 'fun-chip';
  host.style.width = `${CHIP_SIZE}px`;
  host.style.height = `${CHIP_SIZE}px`;
  document.body.appendChild(host);
  place(host);
  window.setInterval(() => place(host), 700);
  window.addEventListener('resize', () => place(host));
  (window as unknown as { __snccFunChip?: typeof stats }).__snccFunChip = stats;
  createRoot(host).render(<Chip host={host} />);
}
