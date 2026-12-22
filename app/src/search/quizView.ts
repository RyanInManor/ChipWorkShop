/**
 * 从搜索条目的 key 找回题目本身。面板对 quiz: 开头的条目不执行别的动作，
 * 就地展开题干、正确答案和解析（「搜着学」，不离开搜索面板）。
 * 条目来自 builtin-quiz 来源（key = 'quiz:<题目 id>'，题目 id 是稳定编号）；
 * 老师导入的题也在 allQuestions() 里，所以一样能展开。
 */
import { QUIZ, type QuizQuestion } from '../daily/quiz';
import { allQuestions } from '../home/shared';

/** 条目 key 是不是题目条目；是的话把题目找回来（不是、或者题目已不在库里，回 null） */
export function quizFromKey(key: string): QuizQuestion | null {
  if (!key.startsWith('quiz:')) return null;
  const id = key.slice('quiz:'.length);
  return allQuestions(QUIZ).find((q) => q.id === id) ?? null;
}
