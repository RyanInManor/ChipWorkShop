/**
 * 主界面插座之三：几家功能共用的几个小登记处（都是主会话的文件，别人只调用、不改它）。
 *   - 额外例程（老师导入的例程）：老师工具那头 set，主界面和例程表这头 get；
 *   - 额外题目（老师导入的题库）：同上，每日一题从 allQuestions() 取；
 *   - 待机风景的「先别进」：小游戏一局进行中、烧录进行中……调 holdIdle，待机风景看到有人按着就不进来；
 *   - 全局搜索的来源：各家功能把自己的条目登记进来（见 search.ts）。
 * 有了这些，同时开工的几个功能谁也不用等谁、不互相 import 对方还没写出来的文件。
 */
import { useSyncExternalStore } from 'react';
import type { Example } from '../examples';
import type { QuizQuestion } from '../daily/quiz';

// ───────────── 额外例程 ─────────────

let extraExamples: Example[] = [];
const exampleListeners = new Set<() => void>();

/** 现在的全部例程 = 自带的 + 老师导入的（主界面、例程下拉都从这里拿） */
export function allExamples(builtin: readonly Example[]): Example[] {
  return [...extraExamples, ...builtin];
}

export function setExtraExamples(list: Example[]): void {
  extraExamples = Array.isArray(list) ? list.slice() : [];
  for (const cb of [...exampleListeners]) cb();
}

/** 主界面用：全部例程（自带的 + 老师导入的）；老师导入了新的会自动重画 */
export function useAllExamples(builtin: readonly Example[]): Example[] {
  useSyncExternalStore(
    (cb) => {
      exampleListeners.add(cb);
      return () => {
        exampleListeners.delete(cb);
      };
    },
    () => extraExamples,
  );
  return allExamples(builtin);
}

// ───────────── 额外题目 ─────────────

let questionsProvider: (() => QuizQuestion[]) | null = null;

/** 老师工具那头登记“怎么拿到老师导入的题”（每次现问，导入新题库后立刻生效） */
export function setExtraQuestionsProvider(fn: (() => QuizQuestion[]) | null): void {
  questionsProvider = fn;
}

/** 现在的全部题目 = 自带的 + 老师导入的（每日一题、全局搜索都从这里拿） */
export function allQuestions(builtin: readonly QuizQuestion[]): QuizQuestion[] {
  if (!questionsProvider) return builtin.slice();
  try {
    const extra = questionsProvider();
    return Array.isArray(extra) && extra.length ? [...extra, ...builtin] : builtin.slice();
  } catch {
    return builtin.slice();
  }
}

// ───────────── 待机风景「先别进」 ─────────────

const holds = new Set<string>();
const holdListeners = new Set<() => void>();

/** 我这边有事进行中（一局游戏、一次烧录……），待机风景先别进来。key 用你的功能编号 */
export function holdIdle(key: string): void {
  if (holds.has(key)) return;
  holds.add(key);
  for (const cb of [...holdListeners]) cb();
}

export function releaseIdle(key: string): void {
  if (!holds.delete(key)) return;
  for (const cb of [...holdListeners]) cb();
}

export function idleHeld(): boolean {
  return holds.size > 0;
}

/** 待机风景用：有人按着就别进来，按着的人松手了会叫我一次 */
export function subscribeIdleHold(cb: () => void): () => void {
  holdListeners.add(cb);
  return () => {
    holdListeners.delete(cb);
  };
}
