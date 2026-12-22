/**
 * 演示模式（present-mode）的核心状态和纯逻辑。
 * 给老师投屏上课用：字大醒目、鼠标和按键看得清。
 *
 * 状态放本机存储 `sncc.present.v1`（'1' = 开）；开着时在 <html> 上写 data-present="1"，
 * 画布高亮这类 css 规则只挂在 html[data-present='1'] 下，关掉时一个像素都不动别的界面。
 * 这份文件只放「可单测的纯逻辑」；浮层 / 开关两个组件在 PresentOverlay.tsx / PresentToggle.tsx。
 */
import { useSyncExternalStore } from 'react';

const LS_PRESENT = 'sncc.present.v1';

// ───────────── 开关状态 ─────────────

function readPresent(): boolean {
  try {
    return localStorage.getItem(LS_PRESENT) === '1';
  } catch {
    return false; // 没有本机存储（node 测试、隐私模式）就当没开过
  }
}

let on = readPresent();
const listeners = new Set<() => void>();

/** 把开关状态同步到 <html data-present>。模块装载时也调一次：刷新后还开着的话，css 不用等 React 挂载就生效 */
export function syncPresentDocument(next: boolean): void {
  try {
    if (next) document.documentElement.dataset.present = '1';
    else delete document.documentElement.dataset.present;
  } catch {
    // 没有文档（测试环境）就跳过
  }
}

/** 现在开着没有 */
export function presentOn(): boolean {
  return on;
}

export function setPresent(next: boolean): void {
  if (next === on) return;
  on = next;
  try {
    if (next) localStorage.setItem(LS_PRESENT, '1');
    else localStorage.removeItem(LS_PRESENT);
  } catch {
    // 存不下就只管这次会话
  }
  syncPresentDocument(next);
  // 订阅者互相隔离：一个出错不许带停别的（store.ts 同一款规矩）
  for (const cb of [...listeners]) {
    try {
      cb();
    } catch (e) {
      console.error('[演示模式] 有个订阅者处理时出错', e);
    }
  }
}

export function togglePresent(): void {
  setPresent(!on);
}

export function subscribePresent(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

syncPresentDocument(on);

/** React 用：现在开着没有（开了 / 关了会自动重画） */
export function usePresentOn(): boolean {
  return useSyncExternalStore(subscribePresent, presentOn);
}

// ───────────── 按键大字的文案 ─────────────

/** 浏览器键名 → 给学生看的名字；不在表里的（F1~F12、NumpadAdd 这类）照抄浏览器名字 */
const KEY_NAMES: Record<string, string> = {
  Enter: '回车',
  Escape: 'Esc',
  Backspace: '退格',
  Tab: 'Tab',
  CapsLock: '大写锁定',
  Delete: 'Del',
  Insert: 'Ins',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PrintScreen: 'PrtSc',
  ScrollLock: 'Scroll',
  ContextMenu: '菜单键',
};

/** 单按修饰键本身不显示（按住 Ctrl 不按别的键，学生看不出要做什么） */
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * 一次按键在屏幕下方显示成什么（'Ctrl+S'、'F5'、'空格'）；不显示回 null。
 * 只显示组合键和命名键：纯打字的单个字符（含 Shift+字母的大写、Shift+符号）不显示——
 * 老师演示敲代码时满屏都是字母，按键提示反而没用了。输入法选字（isComposing）在监听那头拦，不走这里。
 */
export function presentKeyLabel(e: KeyLike): string | null {
  const key = e.key;
  if (MODIFIER_KEYS.has(key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.shiftKey) mods.push('Shift');
  if (e.altKey) mods.push('Alt');
  if (e.metaKey) mods.push('Win');
  let main: string;
  if (key === ' ') {
    main = '空格';
  } else if (key.length === 1) {
    // 单个字符只有配上 Ctrl / Alt / Win 才值得显示
    if (mods.length === 0 || (mods.length === 1 && mods[0] === 'Shift')) return null;
    main = key.toUpperCase();
  } else {
    main = KEY_NAMES[key] ?? key;
  }
  return [...mods, main].join('+');
}

// ───────────── 编辑器字号：开 = 最大档，关 = 恢复学生自己的档 ─────────────

/**
 * 编辑器字号的档位在 Editor.tsx（FONT_SIZES = [12,13,14,16,18,20,24]，Ctrl+滚轮走档），最大 24。
 * 演示模式取最大档；改了 Editor.tsx 的档位表要同步这里。
 */
export const PRESENT_FONT_SIZE = 24;
/** Editor.tsx 里没存过字号时的默认档 */
export const EDITOR_FONT_DEFAULT = 14;
const LS_EDITOR_PREFS = 'sncc.editor.v1';

/** 学生自己调过的编辑器字号（存在 sncc.editor.v1，Editor.tsx 写的）；没存过 / 存坏了回 null */
export function savedEditorFontSize(): number | null {
  try {
    const raw = localStorage.getItem(LS_EDITOR_PREFS);
    if (!raw) return null;
    const v = (JSON.parse(raw) as { fontSize?: unknown }).fontSize;
    return typeof v === 'number' && v > 0 && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** 只要会 updateOptions 的东西就行——不 import Monaco，测试里好换假的 */
export interface EditorFontHandle {
  updateOptions(options: { fontSize?: number; lineHeight?: number }): void;
}

/**
 * 把编辑器字号设到演示模式要的那一档（开 = 24，关 = 学生自己的档，没有就用默认 14）。
 * 行高公式和 Editor.tsx 一致（round(字号 * 1.6)）。编辑器没挂出来（在启动页）回 false，什么都不动。
 */
export function applyEditorFont(ed: EditorFontHandle | null, present: boolean): boolean {
  if (!ed) return false;
  const size = present ? PRESENT_FONT_SIZE : savedEditorFontSize() ?? EDITOR_FONT_DEFAULT;
  ed.updateOptions({ fontSize: size, lineHeight: Math.round(size * 1.6) });
  return true;
}
