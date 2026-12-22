/**
 * 每日一题（frame 主界面）：和今日速览的 QuizTab 共用同一份存档（本机存储 sncc.quiz.v1），
 * done / streak / lastOkDay 三个字段和连对天数的算法都照 DailyPanel.tsx 抄，两边谁答题都算数。
 * 选哪道题用 nextQuizIndex(done)（答过就顺延）；换一题优先挑没做过的。
 * 题单用 allQuestions(QUIZ)：老师导入了题库的话，老师的题也进来。
 */
import { useMemo, useState, type JSX } from 'react';
import { QUIZ, nextQuizIndex, pickAnother, difficultyName, type QuizQuestion } from '../../../daily/quiz';
import { allQuestions } from '../../../home/shared';
import { recordLearn } from '../../../home/learnEvents';
import { play } from '../../../sfx';

const LS_KEY = 'sncc.quiz.v1';
const OPTION_LETTER = ['A', 'B', 'C', 'D'] as const;

interface QuizSave {
  /** 做过的题：id → 什么时候做的、对没对 */
  done: Record<string, { at: number; ok: boolean }>;
  /** 连对天数：连续有「答对」记录的自然日数 */
  streak: number;
  /** 上一次答对是哪天（本地日期 YYYY-M-D） */
  lastOkDay: string | null;
}

function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function loadQuizSave(): QuizSave {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? '') as Partial<QuizSave> | null;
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
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    // 存不进去不影响做题
  }
}

/** 换一题：题单就是自带题库的原样（只是拷贝）时直接用 quiz.ts 的 pickAnother（下标对得上）；老师题库混进来时照同样的规则在整份题单里挑 */
function pickAnotherFrom(pool: readonly QuizQuestion[], current: number, done: Record<string, unknown>): number {
  const samePool = pool.length === QUIZ.length && pool.every((q, i) => q.id === QUIZ[i].id);
  if (samePool) return pickAnother(current, done);
  const fresh: number[] = [];
  const seen: number[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    if (i === current) continue;
    (pool[i].id in done ? seen : fresh).push(i);
  }
  const candidates = fresh.length ? fresh : seen.length ? seen : [current];
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function FrameQuiz(): JSX.Element {
  const pool = useMemo(() => allQuestions(QUIZ), []);
  // 「答过就顺延」：今天这道答过了（或以前做过）就给下一道没做过的
  const [qIndex, setQIndex] = useState<number>(() => nextQuizIndex(loadQuizSave().done, pool));
  const [picked, setPicked] = useState<number | null>(null);
  const [save, setSave] = useState<QuizSave>(loadQuizSave);
  const q: QuizQuestion = pool[qIndex % pool.length];
  const answered = picked !== null;
  const doneCount = Object.keys(save.done).length;

  const answer = (i: number): void => {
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

  const another = (): void => {
    setQIndex(pickAnotherFrom(pool, qIndex, save.done));
    setPicked(null);
    play('quiz-next');
  };

  return (
    <section className="fr-card fr-quiz" aria-label="每日一题">
      <header className="fr-card-head">
        <span className="fr-card-name">每日一题</span>
        <span className={`fr-chip fr-chip-d${q.difficulty}`}>{difficultyName(q.difficulty)}</span>
        {q.tags.slice(0, 2).map((t) => (
          <span key={t} className="fr-chip">
            {t}
          </span>
        ))}
        <span className="fr-quiz-stat">
          已做 {doneCount} 题 · 连对 {save.streak} 天
        </span>
      </header>
      <p className="fr-quiz-stem">{q.stem}</p>
      {/* data-answer 给自动检查用：不用解析题面就知道该点哪个选项 */}
      <div className={`fr-quiz-opts${answered ? ' fr-answered' : ''}`} role="group" aria-label="选项" data-answer={q.answer}>
        {q.options.map((opt, i) => {
          const cls = answered ? (i === q.answer ? 'fr-opt fr-opt-ok' : i === picked ? 'fr-opt fr-opt-no' : 'fr-opt fr-opt-dim') : 'fr-opt';
          return (
            <button key={i} type="button" className={cls} onClick={() => answer(i)} disabled={answered}>
              <span className="fr-opt-letter" aria-hidden="true">
                {OPTION_LETTER[i]}
              </span>
              <span className="fr-opt-text">{opt}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`fr-quiz-explain${picked === q.answer ? ' fr-explain-ok' : ' fr-explain-no'}`}>
          <strong>{picked === q.answer ? '答对了！' : `正确答案是 ${OPTION_LETTER[q.answer]}。`}</strong>
          {q.explain}
        </div>
      ) : null}
      <footer className="fr-quiz-foot">
        <button type="button" className="fr-ghost" onClick={another}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M12.8 6.4A5 5 0 1 0 13 8.6" />
            <path d="M13 3.2v3.2h-3.2" />
          </svg>
          换一题
        </button>
      </footer>
    </section>
  );
}
