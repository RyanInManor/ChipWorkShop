/**
 * 「帮助」面板：左边目录（按分组）+ 右边正文，顶上搜索。
 * 内容在 content.ts（HELP_SECTIONS）。自包含，不碰全局状态；容器给多大它就占多大。
 */
import { Fragment, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { HELP_SECTIONS, type HelpBlock, type HelpSection } from './content';
import './help.css';

interface Match {
  section: HelpSection;
  /** 第一处命中的上下文（放进结果列表里当摘要） */
  snippet: string;
  hits: number;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 把命中词包上 <mark> */
function highlight(text: string, needle: string): ReactNode {
  if (!needle) return text;
  const re = new RegExp(escapeRe(needle), 'gi');
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<mark key={k++}>{m[0]}</mark>);
    last = m.index + m[0].length;
    if (!m[0].length) re.lastIndex += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** 正文里的 `反引号` 渲染成 <code>，再做关键词高亮 */
function inline(text: string, needle: string): ReactNode {
  const parts = text.split('`');
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <code key={i} className="help-icode">
        {highlight(part, needle)}
      </code>
    ) : (
      <Fragment key={i}>{highlight(part, needle)}</Fragment>
    ),
  );
}

/** 从一个块里抽出可搜索的纯文本 */
function blockText(b: HelpBlock): string {
  switch (b.type) {
    case 'h':
    case 'p':
    case 'tip':
    case 'warn':
      return b.text;
    case 'steps':
      return b.items.join(' ');
    case 'table':
      return [...b.head, ...b.rows.flat()].join(' ');
    case 'keys':
      return b.items.map((i) => `${i.keys.join(' ')} ${i.desc}`).join(' ');
    case 'code':
      return '';
  }
}

function snippetAround(text: string, needle: string): string {
  const i = text.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0) return text.slice(0, 64);
  const start = Math.max(0, i - 18);
  return `${start > 0 ? '…' : ''}${text.slice(start, i + needle.length + 40).trim()}${i + needle.length + 40 < text.length ? '…' : ''}`;
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板拿不到（比如非安全上下文）就算了，不打扰
    }
  };
  return (
    <div className="help-code">
      <button className="help-copy" onClick={() => void copy()}>
        {copied ? '已复制' : '复制'}
      </button>
      <pre>
        <code>{code.replace(/\n$/, '')}</code>
      </pre>
    </div>
  );
}

function Block({ b, needle }: { b: HelpBlock; needle: string }) {
  switch (b.type) {
    case 'h':
      return <h3 className="help-h">{inline(b.text, needle)}</h3>;
    case 'p':
      return <p className="help-p">{inline(b.text, needle)}</p>;
    case 'code':
      return <CodeBlock code={b.code} />;
    case 'steps':
      return (
        <ol className="help-steps">
          {b.items.map((it, i) => (
            <li key={i}>{inline(it, needle)}</li>
          ))}
        </ol>
      );
    case 'tip':
      return (
        <div className="help-note tip">
          <span className="help-note-tag">小窍门</span>
          <div>{inline(b.text, needle)}</div>
        </div>
      );
    case 'warn':
      return (
        <div className="help-note warn">
          <span className="help-note-tag">注意</span>
          <div>{inline(b.text, needle)}</div>
        </div>
      );
    case 'table':
      return (
        <div className="help-table-wrap">
          <table className="help-table">
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i}>{highlight(h, needle)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>{inline(cell, needle)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'keys':
      return (
        <div className="help-keys">
          {b.items.map((item, i) => (
            <div key={i} className="help-key-row">
              <span className="help-kbd-group">
                {item.keys.map((k, j) => (
                  <kbd key={j}>{highlight(k, needle)}</kbd>
                ))}
              </span>
              <span className="help-key-desc">{inline(item.desc, needle)}</span>
            </div>
          ))}
        </div>
      );
  }
}

export function HelpPanel({ initialSection }: { initialSection?: string }) {
  const sections = HELP_SECTIONS;
  const [current, setCurrent] = useState(() => {
    const found = initialSection ? sections.find((s) => s.id === initialSection) : undefined;
    return found?.id ?? sections[0]?.id ?? '';
  });
  const [query, setQuery] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  const needle = query.trim();
  const active = sections.find((s) => s.id === current) ?? sections[0];

  const groups = useMemo(() => {
    const out: Array<[string, HelpSection[]]> = [];
    for (const s of sections) {
      const g = out.find(([name]) => name === s.group);
      if (g) g[1].push(s);
      else out.push([s.group, [s]]);
    }
    return out;
  }, [sections]);

  const matches = useMemo<Match[]>(() => {
    if (!needle) return [];
    const out: Match[] = [];
    for (const s of sections) {
      let hits = 0;
      let snippet = '';
      for (const b of s.blocks) {
        const t = blockText(b);
        if (!t) continue;
        let i = 0;
        const low = t.toLowerCase();
        const nl = needle.toLowerCase();
        while ((i = low.indexOf(nl, i)) >= 0) {
          hits += 1;
          i += nl.length;
        }
        if (hits && !snippet) snippet = snippetAround(t, needle);
      }
      if (hits) out.push({ section: s, snippet, hits });
    }
    return out;
  }, [needle, sections]);

  const go = (id: string) => {
    setCurrent(id);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  const idx = sections.findIndex((s) => s.id === active?.id);
  const onKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement | null;
    if (t && t.closest('input, textarea, select')) return;
    if (e.key === 'ArrowRight' && idx < sections.length - 1) {
      e.preventDefault();
      go(sections[idx + 1].id);
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      go(sections[idx - 1].id);
    }
  };

  return (
    <div className="help-panel panel" tabIndex={0} onKeyDown={onKey}>
      <aside className="help-side">
        <div className="help-search">
          <input
            className="input"
            type="search"
            placeholder="搜帮助，比如「断点」「烧录」…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {needle && (
            <div className="help-search-meta">
              {matches.length ? `${matches.length} 节有匹配` : '没找到，换个词试试'}
              <button className="help-clear" onClick={() => setQuery('')}>
                清空
              </button>
            </div>
          )}
        </div>
        <nav className="help-toc">
          {needle
            ? matches.map((m) => (
                <button key={m.section.id} className={`help-toc-item ${m.section.id === active?.id ? 'on' : ''}`} onClick={() => go(m.section.id)}>
                  <span className="help-toc-title">{highlight(m.section.title, needle)}</span>
                  <span className="help-toc-snippet">{highlight(m.snippet, needle)}</span>
                </button>
              ))
            : groups.map(([name, list]) => (
                <div key={name} className="help-group">
                  <div className="help-group-name">{name}</div>
                  {list.map((s) => (
                    <button key={s.id} className={`help-toc-item ${s.id === active?.id ? 'on' : ''}`} onClick={() => go(s.id)}>
                      <span className="help-toc-title">{s.title}</span>
                    </button>
                  ))}
                </div>
              ))}
        </nav>
        <div className="help-side-foot">← → 上一节 / 下一节</div>
      </aside>
      <article className="help-body" ref={bodyRef}>
        {active && (
          <>
            <h2 className="help-title">{active.title}</h2>
            {active.blocks.map((b, i) => (
              <Block key={i} b={b} needle={needle} />
            ))}
            <div className="help-nav">
              {idx > 0 && (
                <button className="btn sm" onClick={() => go(sections[idx - 1].id)}>
                  ← {sections[idx - 1].title}
                </button>
              )}
              <span className="spacer" />
              {idx < sections.length - 1 && (
                <button className="btn sm" onClick={() => go(sections[idx + 1].id)}>
                  {sections[idx + 1].title} →
                </button>
              )}
            </div>
          </>
        )}
      </article>
    </div>
  );
}
