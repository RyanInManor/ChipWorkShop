/**
 * 主界面插座：主界面上的每个功能（你画我猜、资料速查、学情报告……）登记在这里，主界面照着这份名单摆卡片，
 * 点卡片 → HomePanelHost 把它的面板懒加载出来盖在屏幕上。
 *
 * 加一个功能 = 往 ./panels/ 放一个 <编号>.tsx，默认导出一个 HomePanelDef（写法照 panels/_example.tsx.txt）。
 * 不用改这个文件、不用改主界面——几个人同时各做各的功能，谁都不踩谁。
 */
import { useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';

export type HomePanelGroup = 'fun' | 'study' | 'teacher' | 'tool';

export const HOME_GROUP_NAME: Record<HomePanelGroup, string> = {
  fun: '趣味区',
  study: '学习区',
  teacher: '老师工具',
  tool: '小工具',
};

/** 每个功能面板都收到的参数 */
export interface HomePanelProps {
  /** 关掉自己（面板里的「返回」「完成」都调它） */
  onClose: () => void;
}

export interface HomePanelDef {
  /** 编号：小写字母、数字、横线，全软件唯一（就是文件名），也是记学习事件、存档时的名字 */
  id: string;
  /** 卡片上的名字，2~6 个字 */
  title: string;
  /** 一句话：这是干什么的（给中职学生看，术语第一次出现配一句解释） */
  desc: string;
  group: HomePanelGroup;
  /** 同一组里排第几，小的在前；不给排最后 */
  order?: number;
  /** 面板多大（默认 lg）：md 约 720×520（小游戏、速查）／lg 约 1040×680（多半够用）／xl 近全屏（要铺开的编辑器） */
  size?: 'md' | 'lg' | 'xl';
  /** 卡片上的图标：16~24px 的线性图标，描边 1.6、圆头，不用 emoji（照 DESIGN.md 第 6 节） */
  icon: ComponentType;
  /** 卡片右上角的小角标（芯片几级、连对几天……）；回空串就不显示 */
  badge?: () => string | null;
  /** 入口在别处（比如压在启动页某处的一颗链接）时设 true：主界面功能条不摆它的卡片，全局搜索照收 */
  dockHidden?: true;
  /** 面板本体：必须写 () => import('…') 懒加载，别让软件一打开就背上所有功能的代码 */
  load: () => Promise<{ default: ComponentType<HomePanelProps> }>;
}

const modules = import.meta.glob<{ default: HomePanelDef }>('./panels/*.tsx', { eager: true });

function isDef(v: unknown): v is HomePanelDef {
  const d = v as Partial<HomePanelDef> | null;
  return !!d && typeof d.id === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(d.id) && typeof d.title === 'string' && !!d.group && typeof d.load === 'function';
}

/** 登记过的全部功能（固定顺序：同组按 order，再按编号） */
export const HOME_PANELS: HomePanelDef[] = Object.values(modules)
  .map((m) => m.default)
  .filter(isDef)
  .sort((a, b) => (a.order ?? 1000) - (b.order ?? 1000) || a.id.localeCompare(b.id));

export function findHomePanel(id: string): HomePanelDef | undefined {
  return HOME_PANELS.find((p) => p.id === id);
}

// ───────────── 现在开着哪个 ─────────────

let currentId: string | null = null;
const listeners = new Set<() => void>();

/** 打开一个功能面板（已经在开着别的就换过去）。没登记过回 false */
export function openHomePanel(id: string): boolean {
  if (!findHomePanel(id)) return false;
  if (currentId === id) return true;
  currentId = id;
  for (const cb of [...listeners]) cb();
  return true;
}

export function closeHomePanel(): void {
  if (currentId === null) return;
  currentId = null;
  for (const cb of [...listeners]) cb();
}

export function homePanelOpen(): string | null {
  return currentId;
}

/** 主界面用：现在开着的面板编号（没开是 null） */
export function useHomePanelOpen(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    homePanelOpen,
  );
}

// 界面不设全局快捷键（作者 2026-12-17）：面板只从卡片、搜索、网址 ?panel= 进。
// 以前这里的 hotkey 字段和 matchHotkey（Ctrl+K / Ctrl+Shift+R 的挂法）已删，别再加回来——
// app/tests/no-global-shortcuts.test.ts 会拦

