/**
 * 芯片养成 · 数值规则（纯函数，测试直接测）。
 *
 * 经验只来自学习事件（app/src/home/learnEvents.ts 记的那几类），每来一笔加一次——
 * 不从整份记录重算（记录有上限、也可能被学生清掉，宠物不能跟着缩水）。
 * 第一次启用时的一次性补发在 state.ts 里做，那里也是照这张表折算的。
 */
import type { LearnEvent } from '../home/learnEvents';
import { dayKey } from '../home/learnEvents';

/** 每类事件给多少经验（学生看到的数字就是这张表，面板上原样列出） */
export const XP = {
  /** 每天第一次打开芯工坊（「每日来访」） */
  appOpenDaily: 5,
  quizOk: 10,
  quizMiss: 2,
  /** 跑起一个例程：跑过的 +20，第一次跑这个例程 +40 */
  runAgain: 20,
  runFirst: 40,
  buildOk: 3,
  buildFail: 1,
  flashOk: 30,
  flashFail: 5,
  gameWin: 15,
  /** 玩完了不分输赢的小游戏 */
  gameDone: 8,
  gameLose: 5,
  exampleOpen: 2,
  taskOpen: 3,
  taskSubmit: 25,
} as const;

/** 算经验要用到的宠物现状（state.ts 的存档里就有） */
export interface XpContext {
  /** 跑起来过的例程编号（去重） */
  seenExamples: readonly string[];
  /** 上次领「每日来访」经验的本地日期 YYYY-MM-DD；null = 从没领过 */
  dailyDay: string | null;
}

/** 一个事件值多少经验。今天领没领「每日来访」看事件自己的时间，不看现在几点 */
export function xpForEvent(ev: LearnEvent, ctx: XpContext): number {
  switch (ev.t) {
    case 'app-open': {
      const today = dayKey(ev.at);
      return ctx.dailyDay === today ? 0 : XP.appOpenDaily;
    }
    case 'quiz':
      return ev.ok ? XP.quizOk : XP.quizMiss;
    case 'build':
      return ev.ok ? XP.buildOk : XP.buildFail;
    case 'run':
      return ev.example && !ctx.seenExamples.includes(ev.example) ? XP.runFirst : XP.runAgain;
    case 'flash':
      return ev.ok ? XP.flashOk : XP.flashFail;
    case 'game':
      return ev.result === 'win' ? XP.gameWin : ev.result === 'lose' ? XP.gameLose : XP.gameDone;
    case 'example-open':
      return XP.exampleOpen;
    case 'task':
      return ev.phase === 'submit' ? XP.taskSubmit : XP.taskOpen;
    default:
      return 0;
  }
}

/* ───────────── 等级与成长阶段 ───────────── */

/** 升到第 n 级需要的累计经验（索引 0 = 1 级的起点）。6 级 = 6 个形态，满级就停在芯灵 */
export const LEVEL_XP = [0, 30, 100, 220, 400, 650] as const;

export const MAX_LEVEL = LEVEL_XP.length;

export interface StageDef {
  level: number;
  /** 形态名 */
  name: string;
  /** 给学生的一句话 */
  blurb: string;
}

/** 六个成长阶段：一颗小芯片从晶圆蛋长成芯灵 */
export const STAGES: StageDef[] = [
  { level: 1, name: '晶圆蛋', blurb: '壳里的小芯片还在睡，多陪陪它。' },
  { level: 2, name: '芯芽', blurb: '破壳了，头顶冒出两根小引脚。' },
  { level: 3, name: '小芯芯', blurb: '有了圆滚滚的身体，眼睛亮晶晶。' },
  { level: 4, name: '跑跑芯', blurb: '长出四条小短腿，能在面包板上跑了。' },
  { level: 5, name: '亮亮芯', blurb: '引脚会发光了，走到哪儿都亮一下。' },
  { level: 6, name: '芯灵', blurb: '满级形态：头顶一圈光环，浑身冒着光。' },
];

/** 这份经验现在是几级（1 起，最高 6） */
export function levelFromXp(xp: number): number {
  const v = Math.max(0, Math.floor(xp));
  let lv = 1;
  for (let i = 1; i < LEVEL_XP.length; i += 1) {
    if (v >= LEVEL_XP[i]) lv = i + 1;
  }
  return lv;
}

/** 经验条要的数：升到下一级还差多少；满级时 need = 0 */
export interface XpProgress {
  level: number;
  /** 本级已经攒下的经验 */
  into: number;
  /** 升到下一级一共要多少（本级内）；满级 0 */
  need: number;
  /** 满级 true */
  maxed: boolean;
}

export function xpProgress(xp: number): XpProgress {
  const level = levelFromXp(xp);
  if (level >= MAX_LEVEL) return { level, into: xp - LEVEL_XP[MAX_LEVEL - 1], need: 0, maxed: true };
  const base = LEVEL_XP[level - 1];
  const next = LEVEL_XP[level];
  return { level, into: xp - base, need: next - base, maxed: false };
}

/** 面板「怎么长经验」的说明，跟 XP 表一一对应（别手写第二份数字） */
export const XP_RULES: Array<{ label: string; xp: string }> = [
  { label: '每天第一次打开芯工坊', xp: `+${XP.appOpenDaily}` },
  { label: '每日一题答对', xp: `+${XP.quizOk}` },
  { label: '答错（试了也有功劳）', xp: `+${XP.quizMiss}` },
  { label: '例程跑起来', xp: `+${XP.runAgain}` },
  { label: '第一次跑某个例程', xp: `+${XP.runFirst}` },
  { label: '编译成功', xp: `+${XP.buildOk}` },
  { label: '编译没成功（也是练习）', xp: `+${XP.buildFail}` },
  { label: '烧录成功', xp: `+${XP.flashOk}` },
  { label: '烧录没成功（试过就算）', xp: `+${XP.flashFail}` },
  { label: '小游戏赢一局', xp: `+${XP.gameWin}` },
  { label: '玩完一局不分输赢', xp: `+${XP.gameDone}` },
  { label: '输了一局（下次再来）', xp: `+${XP.gameLose}` },
  { label: '打开一个例程看看', xp: `+${XP.exampleOpen}` },
  { label: '打开老师发的作业', xp: `+${XP.taskOpen}` },
  { label: '交一份作业', xp: `+${XP.taskSubmit}` },
];
