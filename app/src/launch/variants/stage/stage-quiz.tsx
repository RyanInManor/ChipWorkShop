/**
 * 每日一题（stage 右栏第一格）：题目和四个选项直接摆在主界面上，答完给对错和解析。
 * 和原来的 QuizTab（app/src/daily/DailyPanel.tsx）共用同一份存档：本机存储 sncc.quiz.v1，
 * 字段 done / streak / lastOkDay、连对天数的算法都是照它抄的，一处都不能走样。
 * 选哪道题用 nextQuizIndex(done)（「答过就顺延」）；答完记一笔 recordLearn({ t:'quiz', id, ok })，
 * 底下「学习小数据」那一格跟着刷新。
 */
import { useMemo, useState } from 'react';
import { QUIZ, nextQuizIndex, difficultyName } from '../../../daily/quiz';
import type { QuizQuestion } from '../../../daily/quiz';
import { allQuestions } from '../../../home/shared';
import { recordLearn } from '../../../home/learnEvents';
import { play } from '../../../sfx';
import { IconRefresh } from './stage-icons';

/** 和 DailyPanel.tsx 的 QuizSave 同一个模子：键名、字段都不能变，两边才读的是同一份存档 */
interface QuizSave {
  /** 做过的题：id → 什么时候做的、对没对 */
  done: Record<string, { at: number; ok: boolean }>;
  /** 连对天数：连续有“答对”记录的自然日数 */
  streak: number;
  /** 上一次答对是哪天（本地日期 YYYY-M-D） */
  lastOkDay: string | null;
}

const QUIZ_LS = 'sncc.quiz.v1';

/** 和 DailyPanel.tsx 同款：本地日期 YYYY-M-D（月份日期都不补零，别“顺手修”成补零的） */
function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function loadQuizSave(): QuizSave {
  try {
    const raw = JSON.parse(localStorage.getItem(QUIZ_LS) ?? '') as Partial<QuizSave> | null;
    if (raw && typeof raw === 'object' && raw.done && typeof raw.done === 'object') {
      return {
        done: raw.done,
        streak: typeof raw.streak === 'number' ? raw.streak : 0,
        lastOkDay: typeof raw.lastOkDay === 'string' ? raw.lastOkDay : null,
      };
    }
  } catch {
    // 坏数据当没有处理
  }
  return { done: {}, streak: 0, lastOkDay: null };
}

function saveQuizSave(s: QuizSave): void {
  try {
    localStorage.setItem(QUIZ_LS, JSON.stringify(s));
  } catch {
    // 存不进去不影响做题
  }
}

/** 「换一题」：优先挑没做过的，都做过就挑个不是当前的（和 DailyPanel 的 pickAnother 同一个思路，这里按整份题库挑） */
function pickAnotherFrom(list: QuizQuestion[], current: number, done: Record<string, unknown>): number {
  const fresh: number[] = [];
  const seen: number[] = [];
  for (let i = 0; i < list.length; i += 1) {
    if (i === current) continue;
    (list[i].id in done ? seen : fresh).push(i);
  }
  const pool = fresh.length ? fresh : seen.length ? seen : [current];
  return pool[Math.floor(Math.random() * pool.length)];
}

const OPTION_LETTER = ['A', 'B', 'C', 'D'] as const;

export function StageQuiz() {
  // 题库 = 自带的 + 老师导入的（老师导入了新题库，下次打开这里就跟着换）
  const questions = useMemo(() => allQuestions(QUIZ), []);
  const [qIndex, setQIndex] = useState<number>(() => nextQuizIndex(loadQuizSave().done, questions));
  const [picked, setPicked] = useState<number | null>(null);
  const [save, setSave] = useState<QuizSave>(loadQuizSave);
  const q: QuizQuestion = questions[qIndex % questions.length];

  const answer = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    const ok = i === q.answer;
    const next: QuizSave = {
      ...save,
      done: { ...save.done, [q.id]: { at: Date.now(), ok } },
    };
    if (ok) {
      const today = dayKey();
      const yesterday = dayKey(new Date(Date.now() - 86400000));
      if (next.lastOkDay !== today) {
        // 今天已经连上的不重复加；昨天也答对了就接上，否则重新起一天
        next.streak = next.lastOkDay === yesterday ? next.streak + 1 : 1;
      }
      next.lastOkDay = today;
    }
    setSave(next);
    saveQuizSave(next);
    recordLearn({ t: 'quiz', id: q.id, ok });
    play(ok ? 'quiz-ok' : 'quiz-no');
  };

  const another = () => {
    setQIndex(pickAnotherFrom(questions, qIndex, save.done));
    setPicked(null);
    play('quiz-next');
  };

  const answered = picked !== null;
  const doneCount = Object.keys(save.done).length;

  return (
    <section className="stage-sec stage-quiz" data-qid={q.id} aria-label="每日一题">
      <div className="stage-sec-name">每日一题</div>
      <div className="stage-quiz-head">
        <span className={`stage-chip stage-chip-d${q.difficulty}`}>{difficultyName(q.difficulty)}</span>
        {q.tags.map((t) => (
          <span key={t} className="stage-chip">
            {t}
          </span>
        ))}
        <span className="stage-quiz-stat">
          已做 {doneCount} 题 · 连对 {save.streak} 天
        </span>
      </div>
      <div className="stage-quiz-stem">{q.stem}</div>
      <div className={`stage-quiz-opts${answered ? ' is-answered' : ''}`} role="group" aria-label="选项">
        {q.options.map((opt, i) => {
          const cls = !answered
            ? 'stage-quiz-opt'
            : i === q.answer
              ? 'stage-quiz-opt is-ok'
              : i === picked
                ? 'stage-quiz-opt is-no'
                : 'stage-quiz-opt is-dim';
          return (
            <button key={i} type="button" className={cls} onClick={() => answer(i)} disabled={answered}>
              <span className="stage-opt-letter" aria-hidden="true">
                {OPTION_LETTER[i]}
              </span>
              <span className="stage-opt-text">{opt}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`stage-quiz-explain${picked === q.answer ? ' is-ok' : ''}`} role="status">
          <strong>{picked === q.answer ? '答对了！' : `正确答案是 ${OPTION_LETTER[q.answer]}。`}</strong>
          {q.explain}
        </div>
      ) : null}
      <div className="stage-quiz-foot">
        <button type="button" className="stage-ghost" onClick={another}>
          <IconRefresh />
          换一题
        </button>
      </div>
    </section>
  );
}
