/**
 * 全局搜索面板：一个搜索框找例程、题目、资料、设置、功能、帮助（从主界面的卡片进，界面不设快捷键）。
 * 输入即搜（60ms 防抖），↑↓ 选、Enter 执行、Esc 关（Esc 由宿主 HomePanelHost 统一听，
 * 中文输入法组字时宿主自己会跳过）；结果按组排、每组最多 4 条，底部报总数。
 * 题目条目（quiz: 开头）不离开面板，就地展开题干、答案和解析；其余条目执行前面板先收起来，
 * 让学生当场看到变化（例程进工作台、设置改完立刻见效、别的功能直接换面板）。
 * 条目来自 app/src/home/searchSources/ 的所有来源（见 home/search.ts）：
 * 打开时收集一次并缓存（几秒内重开不重收；老师刚导入的例程、题库下次打开就能搜到）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { collectSearchEntries, type SearchEntry } from '../home/search';
import { groupRows, loadRecents, pickByKeys, recordRecent, searchAll, RECENT_SHOW } from './logic';
import { quizFromKey } from './quizView';
import { difficultyName, type QuizQuestion } from '../daily/quiz';
import type { HomePanelProps } from '../home/panels';
import './search.css';

/** 收集过的条目缓存。TTL 之内重开面板直接用；过了就后台重收一遍（数据都在内存里，开销可忽略） */
let cache: { at: number; list: SearchEntry[] } | null = null;
const CACHE_TTL_MS = 5000;

async function loadEntries(): Promise<SearchEntry[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.list;
  const list = await collectSearchEntries();
  cache = { at: Date.now(), list };
  return list;
}

/** 空输入时固定给几条「常用」（按 key 从当前条目里挑，功能没了就跳过） */
const FAVORITE_KEYS = ['example:flow-led', 'help:quick-start', 'quiz:kou01'] as const;

/** 展示行：分组标题或一条结果 */
type Row = { kind: 'label'; text: string } | { kind: 'entry'; entry: SearchEntry };

/** 防抖之后用 searchAll（按空格拆词，几个词都得对上）；分组截取在 groupRows */
const SEARCH_LIMIT = 48;

export default function GlobalSearchPanel({ onClose }: HomePanelProps) {
  const [entries, setEntries] = useState<SearchEntry[] | null>(() => (cache ? cache.list : null));
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [tookMs, setTookMs] = useState(0);
  const [sel, setSel] = useState(0);
  const [quiz, setQuiz] = useState<QuizQuestion | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 打开面板收集一次条目并缓存；有缓存先摆出来，重收完了再换（来源出错时 collectSearchEntries 自己兜住，面板不受连累）
  useEffect(() => {
    let alive = true;
    loadEntries()
      .then((list) => {
        if (alive) setEntries(list);
      })
      .catch(() => {
        if (alive) setEntries([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  // 输入即搜（60ms 防抖）。匹配是纯函数，几百条也就一毫秒上下；耗时记进 data-ms（页脚），量性能用
  useEffect(() => {
    if (entries === null) return undefined;
    const t = setTimeout(() => {
      const t0 = performance.now();
      const q = query.trim();
      if (!q) {
        // 空输入：最近打开的几条 + 固定的常用（最近的优先，去重后常用的补位）
        const recentKeys = loadRecents().slice(0, RECENT_SHOW).map((r) => r.key);
        const recents = pickByKeys(entries, recentKeys);
        const favs = pickByKeys(
          entries,
          FAVORITE_KEYS.filter((k) => !recentKeys.includes(k)),
        );
        const next: Row[] = [];
        if (recents.length) {
          next.push({ kind: 'label', text: '最近打开' });
          for (const e of recents) next.push({ kind: 'entry', entry: e });
        }
        if (favs.length) {
          next.push({ kind: 'label', text: '常用' });
          for (const e of favs) next.push({ kind: 'entry', entry: e });
        }
        setRows(next);
        setTotal(recents.length + favs.length);
      } else {
        const gr = groupRows(searchAll(entries, q, SEARCH_LIMIT));
        const next: Row[] = [];
        let lastGroup = '';
        for (const e of gr.rows) {
          if (e.group !== lastGroup) {
            next.push({ kind: 'label', text: e.group });
            lastGroup = e.group;
          }
          next.push({ kind: 'entry', entry: e });
        }
        setRows(next);
        setTotal(gr.total);
      }
      setTookMs(performance.now() - t0);
      setSel(0);
    }, 60);
    return () => clearTimeout(t);
  }, [query, entries]);

  /** 只有条目行能被键盘选中（分组标题跳过） */
  const selectable = useMemo(() => rows.filter((r): r is Extract<Row, { kind: 'entry' }> => r.kind === 'entry'), [rows]);

  // 选中的行始终看得见（↑↓ 越过一屏时跟着滚）
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  function activate(entry: SearchEntry) {
    recordRecent(entry);
    const q = quizFromKey(entry.key);
    if (q) {
      // 搜着学：题目就地展开，不离开面板
      setQuiz(q);
      return;
    }
    // 换功能的（panel: 开头）不用先收——宿主会把面板换过去；其余先收起来，让学生当场看到变化
    if (!entry.key.startsWith('panel:')) onClose();
    entry.run();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return; // 中文输入法选字时的回车、方向键不归面板管
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, Math.max(selectable.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = selectable[sel];
      if (it) activate(it.entry);
    }
  }

  if (quiz) {
    return (
      <div className="gs-quiz">
        <div className="gs-quiz-meta">
          <span>单选题</span>
          <span>{difficultyName(quiz.difficulty)}</span>
          {quiz.tags.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <p className="gs-quiz-stem">{quiz.stem}</p>
        <ul className="gs-opts">
          {quiz.options.map((opt, i) => (
            <li key={i} className={i === quiz.answer ? 'gs-opt gs-opt-ok' : 'gs-opt'}>
              <span className="gs-opt-mark">{String.fromCharCode(65 + i)}</span>
              <span className="gs-opt-text">{opt}</span>
              {i === quiz.answer ? <span className="gs-opt-tag">答案</span> : null}
            </li>
          ))}
        </ul>
        <div className="gs-explain">
          <span className="gs-explain-label">解析</span>
          {quiz.explain}
        </div>
        <button
          type="button"
          className="gs-back"
          onClick={() => {
            setQuiz(null);
            inputRef.current?.focus();
          }}
        >
          返回结果
        </button>
      </div>
    );
  }

  const empty = query.trim() === '';
  // 渲染前给条目行编上键盘选择的序号（分组标题不占序号）
  let n = -1;
  const rendered = rows.map((r) => {
    if (r.kind === 'label') return { r, idx: -1 };
    n += 1;
    return { r, idx: n };
  });

  return (
    <div className="gs-panel">
      <div className="gs-input-row">
        <svg className="gs-input-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        <input
          ref={inputRef}
          className="gs-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={entries === null ? '正在准备搜索……' : '搜例程、题目、设置、功能、帮助（支持拼音首字母）'}
          aria-label="全局搜索"
          autoFocus
          spellCheck={false}
        />
        <span className="gs-kbd">Ctrl K</span>
      </div>
      <div className="gs-list" ref={listRef} role="listbox" aria-label="搜索结果">
        {rendered.length === 0 ? (
          <div className="gs-empty">
            {entries === null
              ? '正在准备搜索……'
              : empty
                ? '直接输入想找的东西：例程名字（流水灯）、知识点（中断）、设置（浅色）、功能、帮助，都能搜。'
                : `没找到「${query.trim()}」。试试别的说法，比如：流水灯、中断、数码管、浅色。`}
          </div>
        ) : (
          rendered.map(({ r, idx }) =>
            r.kind === 'label' ? (
              <div key={`l:${r.text}:${idx}`} className="gs-label">
                {r.text}
              </div>
            ) : (
              <button
                type="button"
                key={r.entry.key}
                role="option"
                aria-selected={idx === sel}
                data-idx={idx}
                data-key={r.entry.key}
                className={idx === sel ? 'gs-row gs-row-sel' : 'gs-row'}
                onMouseEnter={() => setSel(idx)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => activate(r.entry)}
              >
                <span className="gs-row-main">
                  <span className="gs-title">{r.entry.title}</span>
                  {r.entry.subtitle ? <span className="gs-sub">{r.entry.subtitle}</span> : null}
                </span>
                <span className="gs-tag">{r.entry.group}</span>
              </button>
            ),
          )
        )}
      </div>
      <div className="gs-footer" data-ms={tookMs.toFixed(2)}>
        <span>{empty ? '输入即搜' : `共 ${total} 条`}</span>
        <span className="gs-footer-keys">↑↓ 选择 · Enter 打开 · Esc 关闭</span>
      </div>
    </div>
  );
}
