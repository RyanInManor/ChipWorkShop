/**
 * 今日速览面板：启动页左下角的一条又宽又矮的玻璃面板。
 * 左边三个标签：AI 资讯（断网时给缓存）/ 每日一题 / 开始实验；右端一格常驻的“今日知识卡”。
 * 宽 min(62vw, 1100px)、最高 220px，内部内容区自己滚动；右下角是播放器的位置，面板不往那里伸。
 * 样式都在 daily.css（照 DESIGN.md，只用 styles.css 里的现成变量）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { NewsCategory, NewsItem } from '@sncc/protocol';
import type { ReactNode } from 'react';
import { EXAMPLES } from '../examples';
import { useNews, formatFetchedAt } from './useNews';
import { QUIZ, nextQuizIndex, dailyTipIndex, pickAnother, difficultyName } from './quiz';
import type { QuizQuestion } from './quiz';
import { play, streakCue } from '../sfx';
import { recordLearn } from '../home/learnEvents';
import { allQuestions } from '../home/shared';
import { TIPS, TIP_COUNT } from './tips';
import './daily.css';

export type { NewsCategory, NewsItem };

export interface DailyPanelProps {
  /** 新闻分类，默认 AI（作者只选了人工智能） */
  category?: NewsCategory;
  /** 上次在做的实验名 */
  projectName?: string;
  /** 上次编辑的时间戳 */
  lastEditedAt?: number;
  /** 继续上次的实验 */
  onResume?: () => void;
  /** 从例程开始（id 是 EXAMPLES 里的 id） */
  onOpenExample?: (id: string) => void;
  className?: string;
}

type Tab = 'news' | 'quiz' | 'lab';

const CATEGORY_LABEL: Record<NewsCategory, string> = {
  ai: 'AI 资讯',
  tech: '科技资讯',
  game: '游戏资讯',
  hot: '热点资讯',
};

/* ───────── 图标：16px 线性、描边 1.6、圆头，不用 emoji ───────── */

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function IconRefresh() {
  return (
    <Glyph>
      <path d="M12.8 6.4A5 5 0 1 0 13 8.6" />
      <path d="M13 3.2v3.2h-3.2" />
    </Glyph>
  );
}

function IconBulb() {
  return (
    <Glyph>
      <path d="M8 1.8a4.2 4.2 0 0 1 2.4 7.7c-.5.4-.8.9-.8 1.5h-3.2c0-.6-.3-1.1-.8-1.5A4.2 4.2 0 0 1 8 1.8Z" />
      <path d="M6.6 13.4h2.8" />
    </Glyph>
  );
}

function IconResume() {
  return (
    <Glyph>
      <path d="M5.5 3.2 12.4 8l-6.9 4.8Z" />
    </Glyph>
  );
}

/* ───────── 小工具 ───────── */

/** 发布时间 → “N 小时前”这种说法 */
function relativeTime(ts: number | undefined, now: number): string {
  if (!ts || ts > now + 60000) return '';
  const diff = now - ts;
  if (diff < 10 * 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 172800000) return '昨天';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function editedAgo(ts: number | undefined, now: number): string {
  if (!ts) return '';
  const diff = now - ts;
  if (diff < 60000) return '刚刚改过';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前编辑`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前编辑`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日编辑`;
}

/** 相对时间不再每秒重算，面板挂载时定一次就够 */
function useNow(): number {
  return useMemo(() => Date.now(), []);
}

/* ───────── AI 资讯 ───────── */

function NewsTab({ category, news }: { category: NewsCategory; news: ReturnType<typeof useNews> }) {
  const { items, loading, offline, fetchedAt } = news;
  const now = useNow();
  const label = CATEGORY_LABEL[category] ?? `${category} 资讯`;

  return (
    <div className="dp-news">
      <div className="dp-news-status" role="status">
        {offline && fetchedAt ? (
          <>
            <i className="dp-dot dp-dot-off" aria-hidden="true" />
            离线 · 内容取于 {formatFetchedAt(fetchedAt)}
          </>
        ) : fetchedAt ? (
          <>
            <i className="dp-dot dp-dot-ok" aria-hidden="true" />
            {label} · 取于 {formatFetchedAt(fetchedAt)}
          </>
        ) : null}
      </div>
      {loading && items.length === 0 ? (
        <div className="dp-skel" aria-label="正在取资讯">
          <i className="dp-skel-bar" style={{ width: '86%' }} />
          <i className="dp-skel-bar" style={{ width: '68%' }} />
          <i className="dp-skel-bar" style={{ width: '76%' }} />
        </div>
      ) : items.length === 0 ? (
        <div className="dp-empty">联网后这里会显示今天的 {label}</div>
      ) : (
        <ul className="dp-news-list">
          {items.slice(0, 8).map((it) => (
            <li key={it.url}>
              <a className="dp-news-item" href={it.url} target="_blank" rel="noopener noreferrer" title={it.title}>
                <span className="dp-news-t">{it.title}</span>
                <span className="dp-news-m">
                  {it.source}
                  {it.source && relativeTime(it.time, now) ? ' · ' : ''}
                  {relativeTime(it.time, now)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────── 每日一题 ───────── */

interface QuizSave {
  /** 做过的题：id → 什么时候做的、对没对 */
  done: Record<string, { at: number; ok: boolean }>;
  /** 连对天数：连续有“答对”记录的自然日数 */
  streak: number;
  /** 上一次答对是哪天（本地日期 YYYY-M-D） */
  lastOkDay: string | null;
}

const QUIZ_LS = 'sncc.quiz.v1';

function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function loadQuizSave(): QuizSave {
  try {
    const raw = JSON.parse(localStorage.getItem(QUIZ_LS) ?? '') as Partial<QuizSave> | null;
    if (raw && typeof raw === 'object' && raw.done && typeof raw.done === 'object') {
      return { done: raw.done, streak: typeof raw.streak === 'number' ? raw.streak : 0, lastOkDay: typeof raw.lastOkDay === 'string' ? raw.lastOkDay : null };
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

const OPTION_LETTER = ['A', 'B', 'C', 'D'] as const;

function QuizTab() {
  // 题池：自带的 + 老师导入的（面板打开时取一次；老师导入题库后下次打开就有了）
  const [questions] = useState<QuizQuestion[]>(() => allQuestions(QUIZ));
  // 「答过就顺延」：今天这道已经答过了（或以前做过），一打开就给下一道没做过的，别天天看同一道
  const [qIndex, setQIndex] = useState<number>(() => nextQuizIndex(loadQuizSave().done, questions));
  const [picked, setPicked] = useState<number | null>(null);
  const [save, setSave] = useState<QuizSave>(loadQuizSave);
  // 这轮连对了几题：答错清零，关面板重开重新数（跟「连对几天」的 save.streak 是两码事）
  const streakRef = useRef(0);
  const q: QuizQuestion = questions[qIndex % questions.length];

  const answer = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    const ok = i === q.answer;
    recordLearn({ t: 'quiz', id: q.id, ok });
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
    play(ok ? 'quiz-ok' : 'quiz-no');
    if (ok) {
      streakRef.current += 1;
      // 连对 3 题起，在「答对」之后多响一声更明显的（连对音自己从 0.18s 才进，给答对音让路）
      const streak = streakCue(streakRef.current);
      if (streak) play(streak);
    } else {
      streakRef.current = 0;
    }
  };

  const another = () => {
    setQIndex(pickAnother(qIndex, save.done, questions));
    setPicked(null);
    play('quiz-next');
  };

  const doneCount = Object.keys(save.done).length;
  const answered = picked !== null;

  return (
    <div className="dp-quiz">
      <div className="dp-quiz-head">
        <span className={`dp-chip dp-chip-d${q.difficulty}`}>{difficultyName(q.difficulty)}</span>
        {q.tags.map((t) => (
          <span key={t} className="dp-chip">
            {t}
          </span>
        ))}
        <span className="dp-quiz-stat">
          已做 {doneCount} 题 · 连对 {save.streak} 天
        </span>
      </div>
      <div className="dp-quiz-stem">{q.stem}</div>
      <div className={`dp-quiz-opts${answered ? ' dp-answered' : ''}`} role="group" aria-label="选项">
        {q.options.map((opt, i) => {
          const cls = answered
            ? i === q.answer
              ? 'dp-opt dp-opt-ok'
              : i === picked
                ? 'dp-opt dp-opt-no'
                : 'dp-opt dp-opt-dim'
            : 'dp-opt';
          return (
            <button key={i} type="button" className={cls} onClick={() => answer(i)} disabled={answered}>
              <span className="dp-opt-letter" aria-hidden="true">
                {OPTION_LETTER[i]}
              </span>
              <span className="dp-opt-text">{opt}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`dp-quiz-explain${picked === q.answer ? ' dp-explain-ok' : ''}`}>
          <strong>{picked === q.answer ? '答对了！' : '正确答案是 ' + OPTION_LETTER[q.answer] + '。'}</strong>
          {q.explain}
        </div>
      ) : null}
      <div className="dp-quiz-foot">
        <button type="button" className="dp-ghost" onClick={another}>
          <IconRefresh />
          换一题
        </button>
      </div>
    </div>
  );
}

/* ───────── 开始实验 ───────── */

function LabTab({ projectName, lastEditedAt, onResume, onOpenExample }: Pick<DailyPanelProps, 'projectName' | 'lastEditedAt' | 'onResume' | 'onOpenExample'>) {
  const now = useNow();
  return (
    <div className="dp-lab">
      <div className="dp-lab-side">
        <div className="dp-lab-label">上次的实验</div>
        {projectName ? (
          <>
            <div className="dp-lab-name" title={projectName}>
              {projectName}
            </div>
            <div className="dp-lab-time">{editedAgo(lastEditedAt, now)}</div>
            <button type="button" className="dp-resume" onClick={onResume} disabled={!onResume}>
              <IconResume />
              继续
            </button>
          </>
        ) : (
          <div className="dp-lab-none">还没有实验，从下面的例程挑一个开始</div>
        )}
      </div>
      <div className="dp-lab-egs" role="list" aria-label="内置例程">
        {EXAMPLES.map((ex) => (
          <button key={ex.id} type="button" className="dp-eg" role="listitem" onClick={() => onOpenExample?.(ex.id)} disabled={!onOpenExample} title={ex.desc}>
            <span className="dp-eg-name">{ex.name}</span>
            <span className="dp-eg-desc">{ex.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────── 对外 ───────── */

// 两个标签体也导出：work/j1 的渲染冒烟测试直接渲它们（不经 index.ts，界面只用 DailyPanel）
export { NewsTab, QuizTab, LabTab };

export function DailyPanel(props: DailyPanelProps) {
  const { category = 'ai', projectName, lastEditedAt, onResume, onOpenExample, className } = props;
  const [tab, setTab] = useState<Tab>('news');
  // 新闻的取数放在面板这一层：切标签不重新请求，“有新内容”的小圆点也由它说了算
  const news = useNews(category);
  const tipNo = dailyTipIndex(TIP_COUNT);
  const tip = TIPS[tipNo];
  // 「有新内容」的小绿点：只在不看资讯页的时候、又取到了比上次看时更新的内容才亮。
  // 以前只要切走就常亮，学生点回去还是原来那几条（R11 #13）
  const newsSeenRef = useRef<number | null>(null);
  useEffect(() => {
    if (tab === 'news' && news.fetchedAt != null) newsSeenRef.current = news.fetchedAt;
  }, [tab, news.fetchedAt]);
  const newsDot =
    tab !== 'news' &&
    !news.offline &&
    news.items.length > 0 &&
    news.fetchedAt != null &&
    news.fetchedAt > (newsSeenRef.current ?? news.fetchedAt);

  return (
    <section className={`dp${className ? ' ' + className : ''}`} aria-label="今日速览">
      <div className="dp-main">
        <div className="dp-tabs" role="tablist" aria-label="今日速览">
          <button
            type="button"
            className={`dp-tab${tab === 'news' ? ' dp-tab-on' : ''}`}
            role="tab"
            aria-selected={tab === 'news'}
            onClick={() => setTab('news')}
          >
            AI 资讯
            <i className={`dp-dot dp-dot-new${newsDot ? '' : ' dp-dot-hide'}`} aria-hidden="true" />
          </button>
          <button type="button" className={`dp-tab${tab === 'quiz' ? ' dp-tab-on' : ''}`} role="tab" aria-selected={tab === 'quiz'} onClick={() => setTab('quiz')}>
            每日一题
          </button>
          <button type="button" className={`dp-tab${tab === 'lab' ? ' dp-tab-on' : ''}`} role="tab" aria-selected={tab === 'lab'} onClick={() => setTab('lab')}>
            开始实验
          </button>
        </div>
        <div className="dp-content" role="tabpanel">
          {tab === 'news' ? <NewsTab category={category} news={news} /> : null}
          {tab === 'quiz' ? <QuizTab /> : null}
          {tab === 'lab' ? <LabTab projectName={projectName} lastEditedAt={lastEditedAt} onResume={onResume} onOpenExample={onOpenExample} /> : null}
        </div>
      </div>
      <aside className="dp-tip" aria-label="今日知识卡">
        <div className="dp-tip-head">
          <IconBulb />
          今日知识卡
        </div>
        <div className="dp-tip-title">{tip.title}</div>
        <div className="dp-tip-detail">{tip.detail}</div>
        <div className="dp-tip-foot">
          第 {tipNo + 1} / {TIP_COUNT} 张 · 明天换一张
        </div>
      </aside>
    </section>
  );
}
