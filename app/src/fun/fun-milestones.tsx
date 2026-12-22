/**
 * 趣味功能 · 里程碑
 *
 * 学生第一次做成这几件事时，从小芯片旁边冒出一个小徽章，停 3 秒淡出：
 *   第一次编译通过 / 第一次运行程序 / 第一次打断点 / 第一次保存实验 / 第一次单步
 * 已达成的记在本机存储 sncc.fun.milestones.v1（{ 成就id: 达成时间 }），不重复提示。
 * 小芯片面板里的「成就」列表读的就是同一个键（fun-chip.tsx 自己也认得它）。
 *
 * 依赖关系：徽章的位置优先找 fun-chip 的锚点；fun-chip 没装（或正躲着）就放在画布右下角同一个位置。
 *
 * 怎么盯住这几件事（不改任何现有代码，只看状态仓库）：
 *   - 编译通过 / 运行 / 断点 / 保存：appStore.subscribe 里比对前后状态（整段包 try/catch，规矩 18）
 *   - 单步：F10 的按键和编辑器工具条上「单步」按钮的点击（capture 阶段监听，不拦、只看）
 */
import { appStore, type ProjectFile } from '../store';
import './fun-milestones.css';

const LS_KEY = 'sncc.fun.milestones.v1';
/** 徽章停留时长 */
const HOLD_MS = 3000;
/** 淡出动画时长 */
const OUT_MS = 400;

interface MilestoneDef {
  id: string;
  title: string;
  sub: string;
  /** 徽章上的小图标（自己写的静态 SVG） */
  icon: string;
  /** 图标的颜色 */
  color: string;
}

const DEFS: MilestoneDef[] = [
  {
    id: 'compile',
    title: '第一次编译通过！',
    sub: '你的代码变成 HEX 了',
    color: '#7ddc8f',
    icon: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 8.4 6 11.6 13.2 4.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
  {
    id: 'run',
    title: '第一次运行程序！',
    sub: '程序跑起来了，看看画布上的变化',
    color: '#8fc7ff',
    icon: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.4v9.2c0 .6.7 1 1.2.7l7-4.6a.8.8 0 0 0 0-1.4l-7-4.6A.8.8 0 0 0 5 3.4Z" fill="currentColor"/></svg>',
  },
  {
    id: 'breakpoint',
    title: '第一次打断点！',
    sub: '程序跑到这一行会停下来等你',
    color: '#f0708a',
    icon: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="4.2" fill="currentColor"/></svg>',
  },
  {
    id: 'save',
    title: '第一次保存实验！',
    sub: '实验存进「实验」文件夹了',
    color: '#8fc7ff',
    icon: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h8l2.5 2.5v8a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M5.5 2.8v3.4h5V2.8M5.5 13.2V9h5v4.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  },
  {
    id: 'step',
    title: '第一次单步！',
    sub: '一行一行看程序怎么走',
    color: '#c9a6ff',
    icon: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h7M7 1.8 9.8 4.5 7 7.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="12" r="2.2" fill="currentColor"/></svg>',
  },
];

function load(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, number>;
  } catch {
    return {};
  }
}

/** 记下一件成就。返回 false = 早就达成过（不提示） */
function record(id: string): boolean {
  const cur = load();
  if (cur[id]) return false;
  cur[id] = Date.now();
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(cur));
  } catch {
    // 存不下也就少个“不重复提示”，这次照样冒徽章
  }
  return true;
}

/** 徽章锚点：优先找装了的小芯片；没装 / 正躲着就退回画布右下角（再不行就屏幕右下角） */
function anchor(): { x: number; y: number } {
  const chip = document.querySelector('.fun-chip');
  if (chip && !(chip as HTMLElement).dataset.hidden) {
    const r = chip.getBoundingClientRect();
    if (r.width > 0 && r.bottom > 0 && r.right < window.innerWidth - 12) {
      return { x: r.left, y: r.top };
    }
  }
  const wrap = document.querySelector('.canvas-wrap');
  if (wrap) {
    const r = wrap.getBoundingClientRect();
    return { x: r.right - CHIP_W - 16, y: r.bottom - 64 - 14 };
  }
  return { x: window.innerWidth - CHIP_W - 16, y: window.innerHeight - 100 };
}

const CHIP_W = 236;
const CHIP_H = 54;

/** 冒一个徽章：出现在锚点上方，停 3 秒，淡出，自己把自己删掉 */
function showBadge(def: MilestoneDef): void {
  const el = document.createElement('div');
  el.className = 'fun-milestone-badge';
  el.style.setProperty('--milestone-color', def.color);
  el.innerHTML = `<span class="fun-milestone-icon">${def.icon}</span><span class="fun-milestone-txt"><b>${def.title}</b><i>${def.sub}</i></span>`;

  const a = anchor();
  // 同一瞬间冒了几个就往下错开，别叠在一起
  const already = document.querySelectorAll('.fun-milestone-badge').length;
  let xMax = window.innerWidth - CHIP_W - 8;
  // 小芯片贴着画布右缘：徽章别伸进右边代码面板里，横向也收在画布里头
  const wrap = document.querySelector('.canvas-wrap');
  if (wrap) xMax = Math.min(xMax, wrap.getBoundingClientRect().right - CHIP_W - 8);
  const x = Math.max(8, Math.min(xMax, a.x - 6));
  const y = Math.max(8, a.y - CHIP_H - 16 - already * (CHIP_H + 8));
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
  document.body.appendChild(el);

  window.setTimeout(() => el.classList.add('fun-milestone-out'), HOLD_MS);
  window.setTimeout(() => el.remove(), HOLD_MS + OUT_MS);
}

function fire(id: string): void {
  try {
    const def = DEFS.find((d) => d.id === id);
    if (!def || !record(id)) return;
    showBadge(def);
  } catch (e) {
    console.error('[趣味功能] 里程碑弹徽章时出错', e);
  }
}

/** 盯状态仓库：编译通过 / 运行 / 断点 / 保存 */
function watchStores(): void {
  let prevBuild: unknown = appStore.get().build;
  let prevRun = appStore.get().runState;
  let prevBpCount = appStore.get().breakpointLines.length;
  let prevFile: ProjectFile | null = appStore.get().projectFile;

  appStore.subscribe(() => {
    // 整段包 try/catch：这里抛错不许带停排在后面的界面（工程规矩 18）
    try {
      const s = appStore.get();
      if (s.build !== prevBuild) {
        prevBuild = s.build;
        if (s.build?.ok) fire('compile');
      }
      if (s.runState !== prevRun) {
        prevRun = s.runState;
        if (s.runState === 'running') fire('run');
      }
      if (s.breakpointLines.length !== prevBpCount) {
        const wasEmpty = prevBpCount === 0;
        prevBpCount = s.breakpointLines.length;
        if (wasEmpty && prevBpCount > 0) fire('breakpoint');
      }
      if (s.projectFile !== prevFile) {
        const before = prevFile;
        prevFile = s.projectFile;
        // 页面刚打开时本地存储里那份“上次存成哪个文件”不算保存；要这次真的点了保存（没有→有，或时间戳变新）才算
        if (s.projectFile && (!before || s.projectFile.savedAt > before.savedAt)) fire('save');
      }
    } catch (e) {
      console.error('[趣味功能] 里程碑盯状态时出错', e);
    }
  });
}

/** 盯「单步」：F10 按键（编辑器里按的也算）和工具条上的单步按钮。只看不拦 */
function watchStep(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'F10') fire('step');
    },
    true,
  );
  window.addEventListener(
    'click',
    (e) => {
      try {
        const t = e.target as Element | null;
        const btn = t?.closest?.('.ed-btn');
        if (btn && btn.querySelector('.ed-btn-label-step')) fire('step');
      } catch {
        // 看不出是谁点的就算了
      }
    },
    true,
  );
}

/** install()：没有界面要常驻，装两个监听就完事 */
export default function install(): void {
  try {
    watchStores();
    watchStep();
  } catch (e) {
    console.error('[趣味功能] fun-milestones 没装上', e);
  }
}
