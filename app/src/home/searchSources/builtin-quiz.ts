/**
 * 搜索来源：题库。每道题一条（自带的 QUIZ + 老师导入的，都从 shared.allQuestions 拿）。
 * 选中后在搜索面板里就地展开题干、正确答案和解析（「搜着学」，见 search/quizView.ts）——
 * 面板认 quiz: 开头的 key，所以 run 留空兜底就行。
 */
import { QUIZ, difficultyName } from '../../daily/quiz';
import { allQuestions } from '../shared';
import type { SearchEntry } from '../search';

export default function quizSource(): SearchEntry[] {
  return allQuestions(QUIZ).map((q) => ({
    key: `quiz:${q.id}`,
    title: q.stem,
    subtitle: `单选题 · ${difficultyName(q.difficulty)} · ${q.tags.join('、')}`,
    keywords: [...q.tags, difficultyName(q.difficulty), '题', '题目', '单选'],
    group: '题目',
    run: () => {
      /* 面板对 quiz: 开头的条目就地展开题目（quizView.ts），不会走到这里 */
    },
  }));
}
