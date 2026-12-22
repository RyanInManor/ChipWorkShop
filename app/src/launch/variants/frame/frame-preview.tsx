/**
 * ?panels=preview 时用的假功能名单：只为看「功能卡片多起来」时主界面长什么样。
 * 只在这个目录里用，不往 app/src/home/panels/ 放假文件；编号都带 preview- 前缀，
 * 不会跟真功能撞名（真名单里的 openHomePanel 对这些编号回 false，点了没面板是正常的）。
 */
import type { JSX } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { HomePanelDef, HomePanelGroup, HomePanelProps } from '../../../home/panels';

/** 线性图标：20px、描边 1.6、圆头（照 DESIGN.md，不用 emoji） */
function G({ children }: { children: ReactNode }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const IconDice: ComponentType = () => (
  <G>
    <rect x="3" y="3" width="14" height="14" rx="3" />
    <circle cx="7.2" cy="7.2" r="0.4" />
    <circle cx="12.8" cy="12.8" r="0.4" />
    <circle cx="12.8" cy="7.2" r="0.4" />
    <circle cx="7.2" cy="12.8" r="0.4" />
  </G>
);
const IconBook: ComponentType = () => (
  <G>
    <path d="M4 4.5h5a2 2 0 0 1 2 2V16a1.6 1.6 0 0 0-1.6-1.6H4Z" />
    <path d="M16 4.5h-5a2 2 0 0 0-2 2V16a1.6 1.6 0 0 1 1.6-1.6H16Z" />
  </G>
);
const IconBoard: ComponentType = () => (
  <G>
    <path d="M3.5 16.5v-6M9 16.5V6M14.5 16.5v-9" />
    <path d="M3 3h14" />
  </G>
);
const IconWrench: ComponentType = () => (
  <G>
    <path d="M14.5 7a3.4 3.4 0 0 1-4.6 3.2L5.6 14.5a1.5 1.5 0 0 1-2.1-2.1l4.3-4.3A3.4 3.4 0 0 1 12 3.6l-2 2 1 2.4 2.4 1 2-2c.1-.3.1-.7.1-1Z" />
  </G>
);

const Nil: ComponentType = () => null;

/** 假面板：什么都不渲染（预览时没人真的打开它） */
function fakeLoad(): Promise<{ default: ComponentType<HomePanelProps> }> {
  return Promise.resolve({ default: Nil as ComponentType<HomePanelProps> });
}

interface FakeDef {
  id: string;
  title: string;
  desc: string;
  group: HomePanelGroup;
  order?: number;
  icon: ComponentType;
  badge?: () => string | null;
}

const FAKE_LIST: FakeDef[] = [
  { id: 'preview-draw-guess', title: '元件你画我猜', desc: '看图猜元件，猜完讲一句它的脾气', group: 'fun', order: 1, icon: IconDice, badge: () => '3 级' },
  { id: 'preview-chip-pet', title: '芯片养成', desc: '答对题、跑例程，你的芯片会长大', group: 'fun', order: 2, icon: IconDice, badge: () => null },
  { id: 'preview-quiz-rush', title: '限时答题', desc: '一分钟里能答对几道题', group: 'fun', order: 3, icon: IconDice, badge: () => '连对 5 天' },
  { id: 'preview-pin-map', title: '引脚拼图', desc: '把 40 个脚摆回该在的位置', group: 'fun', order: 4, icon: IconDice, badge: () => null },
  { id: 'preview-ref-book', title: '资料速查', desc: '寄存器、段码表、公式，一搜就有', group: 'study', order: 1, icon: IconBook, badge: () => null },
  { id: 'preview-mistakes', title: '错题本', desc: '答错的题自动收进来，考前翻一遍', group: 'study', order: 2, icon: IconBook, badge: () => '3 题' },
  { id: 'preview-notes', title: '课堂笔记', desc: '跟实验记在一起的小本子', group: 'study', order: 3, icon: IconBook, badge: () => null },
  { id: 'preview-flash-cards', title: '记忆卡片', desc: '今天该复习的 5 张卡', group: 'study', order: 4, icon: IconBook, badge: () => '5 张' },
  { id: 'preview-report', title: '学情报告', desc: '全班做了多少题、跑了多少例程', group: 'teacher', order: 1, icon: IconBoard, badge: () => null },
  { id: 'preview-task-maker', title: '任务卡', desc: '把一道题打包发给学生', group: 'teacher', order: 2, icon: IconBoard, badge: () => null },
  { id: 'preview-homework', title: '作业收发', desc: '收作业、看谁交了', group: 'teacher', order: 3, icon: IconBoard, badge: () => '2 份' },
  { id: 'preview-bank', title: '题库导入', desc: '导入老师自己的题库文件', group: 'teacher', order: 4, icon: IconBoard, badge: () => null },
  { id: 'preview-calc', title: '波特率计算', desc: '晶振、波特率、重装值对不上就查它', group: 'tool', order: 1, icon: IconWrench, badge: () => null },
  { id: 'preview-code-convert', title: 'Keil 转换', desc: '看看课本代码转成什么样', group: 'tool', order: 2, icon: IconWrench, badge: () => null },
];

export const PREVIEW_PANELS: HomePanelDef[] = FAKE_LIST.map((d) => ({
  ...d,
  size: 'md',
  load: fakeLoad,
}));

/** 网址里带 ?panels=preview 时用假名单（只在 frame 这套主界面生效） */
export function wantPanelsPreview(): boolean {
  try {
    return new URLSearchParams(location.search).get('panels') === 'preview';
  } catch {
    return false;
  }
}

export function PreviewNote(): JSX.Element {
  return (
    <p className="fr-preview-note">现在是预览名单（?panels=preview），用来看卡片摆满的样子；点卡片不会真打开面板。</p>
  );
}
