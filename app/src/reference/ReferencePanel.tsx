/**
 * 「资料速查」面板：左边目录树（带只搜本资料的输入框）+ 右边正文。
 * 内容在 data.ts（REF_SECTIONS），引脚数据在 pinout.ts，接线图在 wiring.ts，计算器在 calc.ts。
 * 自包含，不碰全局状态；别的模块用 openReference(anchor) 打开并跳到某一节（state.ts）。
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { REF_SECTIONS, isAnchorValid, parseAnchor, type RefBlock, type RefSection } from './data';
import { MCU_PINS, type RefPin } from './pinout';
import { wiringSvg } from './wiring';
import { baudCalc, delayLoopK, hex2, machineCycleUs, timerInit, BAUD_PRESETS, FOSC_PRESETS } from './calc';
import { consumeReferenceAnchor, referenceAnchorParsed, subscribeReferenceAnchor } from './state';
import './reference.css';

// ─────────────────────────── 交互式引脚图 ───────────────────────────

const CHIP = { x: 90, y: 12, w: 160, h: 420 };
const pinY = (row: number) => 22 + row * 22;

function PinoutChip() {
  const [active, setActive] = useState<RefPin | null>(null);
  const svgPins = (side: 'L' | 'R') =>
    MCU_PINS.filter((p) => p.side === side).map((p) => {
      const y = pinY(p.row);
      const on = active?.name === p.name;
      const x1 = side === 'L' ? 50 : 250;
      const x2 = side === 'L' ? 90 : 290;
      return (
        <g key={p.name} className={on ? 'ref-pin on' : 'ref-pin'} onMouseEnter={() => setActive(p)} onClick={() => setActive(p)}>
          <line x1={x1} y1={y} x2={x2} y2={y} className="ref-pin-line" />
          <circle cx={side === 'L' ? 90 : 290} cy={y} r="3" className="ref-pin-dot" />
          <text x={side === 'L' ? 44 : 296} y={y + 3.5} className="ref-pin-label" textAnchor={side === 'L' ? 'end' : 'start'}>
            {p.label}
          </text>
          <rect x={side === 'L' ? 20 : 290} y={y - 9} width={side === 'L' ? 74 : 76} height="18" fill="transparent" />
        </g>
      );
    });

  return (
    <div className="ref-pinout">
      <svg viewBox="0 0 340 448" className="ref-pinout-svg" role="img" aria-label="STC89C52RC 引脚图：鼠标停在引脚上看说明">
        {/* 芯片本体：深灰长条 + 顶部缺口 + 1 脚圆点（和元件库里的画法一致） */}
        <rect x={CHIP.x} y={CHIP.y} width={CHIP.w} height={CHIP.h} rx="8" className="ref-chip-body" />
        <path d={`M ${CHIP.x + 74} ${CHIP.y} A 6 6 0 0 0 ${CHIP.x + 86} ${CHIP.y} Z`} className="ref-chip-notch" />
        <circle cx={CHIP.x + 9} cy={CHIP.y + 9} r="2.6" className="ref-chip-pin1" />
        <text x={CHIP.x + CHIP.w / 2} y={CHIP.y + CHIP.h / 2} className="ref-chip-name" transform={`rotate(90 ${CHIP.x + CHIP.w / 2} ${CHIP.y + CHIP.h / 2})`}>
          STC89C52RC
        </text>
        <text x={CHIP.x + 12} y={CHIP.y + CHIP.h - 10} className="ref-chip-tip">
          圆点旁边是 1 脚
        </text>
        {svgPins('L')}
        {svgPins('R')}
      </svg>
      <div className="ref-pininfo" data-on={active ? '1' : '0'}>
        {active ? (
          <>
            <div className="ref-pininfo-head">
              <span className="ref-pininfo-name">{active.label}</span>
              <span className="ref-pininfo-dip">真机 {active.dip} 脚（DIP-40）</span>
            </div>
            <div className="ref-pininfo-desc">{active.desc}</div>
            <div className="ref-pininfo-note">{active.note}</div>
          </>
        ) : (
          <div className="ref-pininfo-empty">把鼠标停到一只脚上（或点它），这里显示这只脚的说明。</div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────── 接线图 ───────────────────────────

function WiringFigure({ kind }: { kind: Parameters<typeof wiringSvg>[0] }) {
  // SVG 字符串是本目录 wiring.ts 生成的静态内容（不含任何外部输入），这里整段注入
  return <div className="ref-wire" dangerouslySetInnerHTML={{ __html: wiringSvg(kind) }} />;
}

// ─────────────────────────── 计算器 ───────────────────────────

type CalcTab = 'timer' | 'baud' | 'delay';

function CalcTimer() {
  const [fosc, setFosc] = useState(11059200);
  const [mode, setMode] = useState<0 | 1 | 2>(1);
  const [want, setWant] = useState(50);
  const [unit, setUnit] = useState<'ms' | 'us'>('ms');
  const wantUs = unit === 'ms' ? want * 1000 : want;
  const r = useMemo(() => timerInit(fosc, mode, wantUs), [fosc, mode, wantUs]);
  const cyc = machineCycleUs(fosc);
  return (
    <div className="ref-calc-body">
      <div className="ref-calc-grid">
        <label>
          晶振
          <select className="input" value={fosc} onChange={(e) => setFosc(Number(e.target.value))}>
            {FOSC_PRESETS.map((f) => (
              <option key={f.hz} value={f.hz}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          方式
          <select className="input" value={mode} onChange={(e) => setMode(Number(e.target.value) as 0 | 1 | 2)}>
            <option value={0}>方式 0（13 位）</option>
            <option value={1}>方式 1（16 位）</option>
            <option value={2}>方式 2（8 位自动重装）</option>
          </select>
        </label>
        <label>
          定时
          <span className="ref-calc-row">
            <input className="input" type="number" min={0} step="any" value={want} onChange={(e) => setWant(Number(e.target.value) || 0)} />
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value as 'ms' | 'us')}>
              <option value="ms">毫秒</option>
              <option value="us">微秒</option>
            </select>
          </span>
        </label>
      </div>
      {r.ok ? (
        <div className="ref-calc-out">
          <div className="ref-calc-main">
            TH = <b>{hex2(r.th)}</b>　TL = <b>{hex2(r.tl)}</b>　（数 {r.ticks} 个机器周期）
          </div>
          <div className="ref-calc-line">
            实际 {r.actualUs >= 1000 ? `${(r.actualUs / 1000).toFixed(3)} 毫秒` : `${r.actualUs.toFixed(2)} 微秒`}，误差{' '}
            <span className={Math.abs(r.errorPct) < 0.001 ? 'ref-ok' : Math.abs(r.errorPct) < 3 ? 'ref-mid' : 'ref-bad'}>
              {r.errorPct >= 0 ? '+' : ''}
              {r.errorPct.toFixed(2)}%
            </span>
          </div>
          <div className="ref-calc-formula">{r.formula}</div>
          <div className="ref-calc-hint">一个机器周期 = 12 ÷ {fosc} ≈ {cyc.toFixed(3)} 微秒。代码：TH = {hex2(r.th)}; TL = {hex2(r.tl)};</div>
        </div>
      ) : (
        <div className="ref-calc-out ref-calc-warn">{r.message}</div>
      )}
    </div>
  );
}

function CalcBaud() {
  const [fosc, setFosc] = useState(11059200);
  const [baud, setBaud] = useState(9600);
  const [smod, setSmod] = useState<0 | 1>(0);
  const r = useMemo(() => baudCalc(fosc, baud, smod), [fosc, baud, smod]);
  const bad = r.ok && Math.abs(r.errorPct) > 3;
  return (
    <div className="ref-calc-body">
      <div className="ref-calc-grid">
        <label>
          晶振
          <select className="input" value={fosc} onChange={(e) => setFosc(Number(e.target.value))}>
            {FOSC_PRESETS.map((f) => (
              <option key={f.hz} value={f.hz}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          想要的波特率
          <select className="input" value={baud} onChange={(e) => setBaud(Number(e.target.value))}>
            {BAUD_PRESETS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
        <label>
          SMOD（波特率加倍）
          <select className="input" value={smod} onChange={(e) => setSmod(Number(e.target.value) as 0 | 1)}>
            <option value={0}>0（不加倍）</option>
            <option value={1}>1（加倍）</option>
          </select>
        </label>
      </div>
      {r.ok ? (
        <div className="ref-calc-out">
          <div className="ref-calc-main">
            TH1（= TL1）= <b>{hex2(r.th1)}</b>
          </div>
          <div className="ref-calc-line">
            实际 {r.actualBaud.toFixed(1)} 波特率，误差{' '}
            <span className={bad ? 'ref-bad' : 'ref-ok'}>
              {r.errorPct >= 0 ? '+' : ''}
              {r.errorPct.toFixed(2)}%
            </span>
            {bad && <span className="ref-bad">　误差超过 3%，多半会乱码。换晶振或换波特率</span>}
          </div>
          <div className="ref-calc-formula">{r.formula}</div>
          <div className="ref-calc-hint">
            写进程序：TH1 = {hex2(r.th1)}; TL1 = {hex2(r.th1)}; TMOD |= 0x20; TR1 = 1;（T1 方式 2）
            {r.bitCycles % 2 !== 0 && '　每位不是整数个机器周期，接收容易出错。'}
          </div>
        </div>
      ) : (
        <div className="ref-calc-out ref-calc-warn">{r.message}</div>
      )}
    </div>
  );
}

function CalcDelay() {
  const [fosc, setFosc] = useState(11059200);
  const [want, setWant] = useState(500);
  const r = useMemo(() => delayLoopK(fosc, want), [fosc, want]);
  return (
    <div className="ref-calc-body">
      <div className="ref-calc-grid">
        <label>
          晶振
          <select className="input" value={fosc} onChange={(e) => setFosc(Number(e.target.value))}>
            {FOSC_PRESETS.map((f) => (
              <option key={f.hz} value={f.hz}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          想延时
          <span className="ref-calc-row">
            <input className="input" type="number" min={0} step="any" value={want} onChange={(e) => setWant(Number(e.target.value) || 0)} />
            毫秒
          </span>
        </label>
      </div>
      {r.ok ? (
        <div className="ref-calc-out">
          <div className="ref-calc-main">
            内层循环 K = <b>{r.k}</b>
          </div>
          <div className="ref-calc-line">
            实际 {r.actualMs.toFixed(1)} 毫秒，误差{' '}
            <span className={Math.abs(r.errorPct) < 0.001 ? 'ref-ok' : 'ref-mid'}>
              {r.errorPct >= 0 ? '+' : ''}
              {r.errorPct.toFixed(2)}%
            </span>
          </div>
          <div className="ref-calc-formula">{r.formula}</div>
          <div className="ref-calc-hint">写进代码的 K（for (j = 0; j &lt; K; j++) 那个循环，照例程 delay_ms 的形状）：{r.k}</div>
        </div>
      ) : (
        <div className="ref-calc-out ref-calc-warn">{r.message}</div>
      )}
    </div>
  );
}

function Calculator() {
  const [tab, setTab] = useState<CalcTab>('timer');
  return (
    <div className="ref-calc">
      <div className="ref-calc-tabs" role="tablist">
        <button className={tab === 'timer' ? 'on' : ''} role="tab" aria-selected={tab === 'timer'} onClick={() => setTab('timer')}>
          定时器初值
        </button>
        <button className={tab === 'baud' ? 'on' : ''} role="tab" aria-selected={tab === 'baud'} onClick={() => setTab('baud')}>
          波特率
        </button>
        <button className={tab === 'delay' ? 'on' : ''} role="tab" aria-selected={tab === 'delay'} onClick={() => setTab('delay')}>
          软件延时
        </button>
      </div>
      {tab === 'timer' && <CalcTimer />}
      {tab === 'baud' && <CalcBaud />}
      {tab === 'delay' && <CalcDelay />}
    </div>
  );
}

// ─────────────────────────── 正文块渲染 ───────────────────────────

function Block({ b, anchorBase }: { b: RefBlock; anchorBase: string }) {
  switch (b.type) {
    case 'h':
      return <h3 className="ref-h">{b.text}</h3>;
    case 'p':
      return <p className="ref-p">{b.text}</p>;
    case 'code':
      return (
        <pre className="ref-code">
          <code>{b.code}</code>
        </pre>
      );
    case 'steps':
      return (
        <ol className="ref-steps">
          {b.items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ol>
      );
    case 'table':
      return (
        <div className="ref-table-wrap">
          <table className="ref-table">
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, i) => (
                <tr key={i} data-anchor={`${anchorBase}:${i}`}>
                  {row.map((cell, j) => (
                    <td key={j} className={j === 0 ? 'ref-td-first' : ''}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'note':
      if (b.tone === 'src') return <div className="ref-src">{b.text}</div>;
      return (
        <div className={`ref-note ${b.tone}`}>
          <span className="ref-note-tag">{b.tone === 'tip' ? '小窍门' : '注意'}</span>
          <div>{b.text}</div>
        </div>
      );
    case 'pinout':
      return <PinoutChip />;
    case 'wiring':
      return <WiringFigure kind={b.kind} />;
    case 'calculator':
      return <Calculator />;
  }
}

// ─────────────────────────── 目录与搜索 ───────────────────────────

interface TocHit {
  section: RefSection;
  /** 命中的小节标题（没有则整个节命中） */
  heads: Array<{ text: string; index: number }>;
  hits: number;
}

function blockText(b: RefBlock): string {
  switch (b.type) {
    case 'p':
    case 'h':
      return b.text;
    case 'steps':
      return b.items.join(' ');
    case 'table':
      return [...b.head, ...b.rows.flat()].join(' ');
    case 'note':
      return b.text;
    case 'code':
      return b.code;
    default:
      return '';
  }
}

function sectionMatches(s: RefSection, needle: string): TocHit | null {
  const nl = needle.toLowerCase();
  let hits = 0;
  const heads: Array<{ text: string; index: number }> = [];
  s.blocks.forEach((b, i) => {
    const t = blockText(b).toLowerCase();
    let n = 0;
    let p = 0;
    while ((p = t.indexOf(nl, p)) >= 0) {
      n += 1;
      p += nl.length;
    }
    hits += n;
    if (b.type === 'h' && (b.text.toLowerCase().includes(nl) || s.keywords.some((k) => k.toLowerCase().includes(nl)))) {
      heads.push({ text: b.text, index: i });
    }
  });
  const inTitle = s.title.toLowerCase().includes(nl) || s.keywords.some((k) => k.toLowerCase().includes(nl));
  if (!hits && !inTitle && !heads.length) return null;
  return { section: s, heads, hits: hits || 1 };
}

export function ReferencePanel() {
  const sections = REF_SECTIONS;
  const [current, setCurrent] = useState<string>(() => sections[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  const needle = query.trim();
  const active = sections.find((s) => s.id === current) ?? sections[0];

  const groups = useMemo(() => {
    const out: Array<[string, RefSection[]]> = [];
    for (const s of sections) {
      const g = out.find(([name]) => name === s.group);
      if (g) g[1].push(s);
      else out.push([s.group, [s]]);
    }
    return out;
  }, [sections]);

  const tocHits = useMemo<TocHit[] | null>(() => {
    if (!needle) return null;
    const out: TocHit[] = [];
    for (const s of sections) {
      const m = sectionMatches(s, needle);
      if (m) out.push(m);
    }
    return out;
  }, [needle, sections]);

  /** 跳到 anchor（'pins'、'pins#4'、'keywords#2:5'）：切节 + 滚到块 / 行（渲染后再滚） */
  const jump = (anchor: string) => {
    const { sectionId } = parseAnchor(anchor);
    setCurrent(sections.some((s) => s.id === sectionId) ? sectionId : sections[0]?.id ?? '');
    requestAnimationFrame(() => {
      const root = bodyRef.current;
      if (!root) return;
      const el =
        root.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`) ??
        root.querySelector(`[data-anchor="${CSS.escape(`${sectionId}#${parseAnchor(anchor).blockIndex ?? 0}`)}"]`);
      if (el) el.scrollIntoView({ block: 'start' });
      else root.scrollTo({ top: 0 });
    });
  };

  // openReference() 设过来的锚点：挂载时消费一次 + 开着的时候跟着订阅走
  useEffect(() => {
    const pending = consumeReferenceAnchor();
    if (pending && isAnchorValid(pending)) jump(pending);
    const off = subscribeReferenceAnchor(() => {
      const a = referenceAnchorParsed();
      if (a) jump(`${a.sectionId}${a.blockIndex != null ? `#${a.blockIndex}` : ''}`);
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (id: string) => {
    setCurrent(id);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="ref-panel">
      <aside className="ref-side">
        <div className="ref-search">
          <input className="input" type="search" placeholder="只搜本资料，比如「上拉」「波特率」…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {needle && (
            <div className="ref-search-meta">
              {tocHits?.length ? `${tocHits.length} 节有匹配` : '没找到，换个词试试'}
              <button className="ref-clear" onClick={() => setQuery('')}>
                清空
              </button>
            </div>
          )}
        </div>
        <nav className="ref-toc">
          {needle
            ? (tocHits ?? []).map((m) => (
                <div key={m.section.id} className="ref-group">
                  <button className={`ref-toc-item ${m.section.id === active?.id ? 'on' : ''}`} onClick={() => go(m.section.id)}>
                    <span className="ref-toc-title">{m.section.title}</span>
                    <span className="ref-toc-sub">{m.section.group}</span>
                  </button>
                  {m.heads.map((h) => (
                    <button key={h.index} className="ref-toc-subitem" onClick={() => jump(`${m.section.id}#${h.index}`)}>
                      {h.text}
                    </button>
                  ))}
                </div>
              ))
            : groups.map(([name, list]) => (
                <div key={name} className="ref-group">
                  <div className="ref-group-name">{name}</div>
                  {list.map((s) => (
                    <button key={s.id} className={`ref-toc-item ${s.id === active?.id ? 'on' : ''}`} onClick={() => go(s.id)}>
                      <span className="ref-toc-title">{s.title}</span>
                    </button>
                  ))}
                </div>
              ))}
        </nav>
        <div className="ref-side-foot">这里只搜本资料。主界面的「全局搜索」能搜全部功能</div>
      </aside>
      <article className="ref-body" ref={bodyRef}>
        {active && (
          <>
            <h2 className="ref-title">{active.title}</h2>
            {active.blocks.map((b, i) => (
              <div key={i} className="ref-block" data-anchor={`${active.id}#${i}`}>
                <Block b={b} anchorBase={`${active.id}#${i}`} />
              </div>
            ))}
          </>
        )}
      </article>
    </div>
  );
}

export default ReferencePanel;
