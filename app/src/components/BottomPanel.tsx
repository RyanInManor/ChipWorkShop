/**
 * 底部面板：串口终端 / 编译输出 / 转换说明 / 电路诊断 / 烧录。
 *
 * 重做版（W3）：
 * - 外壳：一行分段标签 + 状态角标；面板高度可拖拽（200~520px，存 localStorage sncc.bottom.v1）；可整体收起。
 * - 样式在同目录 bottomPanel.css，用 styles.css「底部面板」段的同名类覆盖（覆盖清单见 work/W3/summary.md）。
 * - 串口：HEX 显示 / 时间戳 / 自动滚到底 / 输入历史 ↑↓ / 多行粘贴逐行发。
 * - 烧录：优先用 FlashJobInfo 的 phase / progress 字段；旧服务没这些字段时，再从 log 文本里兜底解析。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ClipboardEvent as ReactClipboardEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { PART_DEFS, type CircuitDoc, type CircuitIssue, type PartInst } from '@sncc/circuit';
import type { CompileResponse, FlashJobInfo, SerialPortInfo } from '@sncc/protocol';
import { addPart, addWire, adoptRunningFlashJob, cancelFlash, downloadHex, fetchFlashJobs, fetchPorts, getFlashJob, isFlashCodeStale, select, startFlash } from '../actions';
import { labelFor } from '../circuitUtil';
import { FAIL_TEXT, PHASE_TEXT } from '../flashText';
import { sendSerial } from '../sim/client';
import { appStore, notify, simStore, useApp, useSim, type BottomTab, type SerialLine } from '../store';
import { ScopePanel } from '../scope/ScopePanel';
import { scopeBetaOn } from '../scope/store';
import './bottomPanel.css';

type Finding = CompileResponse['findings'][number];
type Diag = CompileResponse['diagnostics'][number];

const TABS: Array<{ id: BottomTab; label: string }> = [
  { id: 'serial', label: '串口终端' },
  { id: 'build', label: '编译输出' },
  { id: 'findings', label: '转换说明' },
  { id: 'issues', label: '电路诊断' },
  { id: 'flash', label: '烧录' },
];

// 波形页（Q25）：隐藏的测试功能，本机存储里 sncc.scope.beta = "1" 才出现；见 app/src/scope/store.ts
if (scopeBetaOn()) TABS.push({ id: 'scope', label: '波形' });

/** 一次最多渲染最近多少行（串口缓冲上限 400 行；性能剖析 Q1：窗口大了缓冲打满时整表重画会卡） */
const MAX_SERIAL_RENDER = 400;
/** 面板高度的本地存储键和上下限。
 *  默认 240（原 300）：1366×768 机房屏上底部面板占 300px 后中间画布只剩 346px 高（L1 实测），
 *  收到 240 给画布和左右栏各让 60px；下限跟着放低到 180，想看长串口日志时仍可拖大。 */
const LAYOUT_KEY = 'sncc.bottom.v1';
const HEIGHT_MIN = 180;
const HEIGHT_MAX = 520;
const HEIGHT_DEFAULT = 240;
/** 矮窗口空面板自动收起（Q46）：开关 sncc.bottomAutoCollapse = "1" 才生效（默认关）。
 *  只在「视口高 < 900 且面板还没内容」时把默认状态改成收起（只露标题栏）；
 *  面板有了内容会自动展开一次（见下面的 effect），用户手动展开 / 拖动过之后一切照旧。 */
const AUTO_COLLAPSE_KEY = 'sncc.bottomAutoCollapse';
const AUTO_COLLAPSE_MAX_VH = 900;

/** 「面板还没有内容」的判据：没编译过（build 为空）、不在运行也没暂停、串口一条没来、没有烧录任务在跑 */
function bottomPanelIsEmpty(): boolean {
  const s = appStore.get();
  return s.build == null && s.runState !== 'running' && s.runState !== 'paused' && s.serial.length === 0 && !s.flashJob?.running;
}

/** 这次打开要不要把底部面板默认收起（只露标题栏）：开关打开 + 视口不够高 + 面板是空的，三个都满足才收 */
function autoCollapseDefault(): boolean {
  let on = false;
  try {
    on = localStorage.getItem(AUTO_COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
  return on && window.innerHeight < AUTO_COLLAPSE_MAX_VH && bottomPanelIsEmpty();
}
/** 烧录页串口列表的自动刷新间隔：插拔串口才变化，不用刷得勤（R09 #3，以前是 4 秒） */
const PORTS_REFRESH_MS = 15000;

interface PanelLayout {
  height: number;
  collapsed: boolean;
}

function clampHeight(h: number): number {
  if (!Number.isFinite(h)) return HEIGHT_DEFAULT;
  return Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, Math.round(h)));
}

function loadLayout(): PanelLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return { height: HEIGHT_DEFAULT, collapsed: autoCollapseDefault() };
    const p = JSON.parse(raw) as Partial<PanelLayout>;
    return { height: clampHeight(Number(p.height) || HEIGHT_DEFAULT), collapsed: p.collapsed === true };
  } catch {
    return { height: HEIGHT_DEFAULT, collapsed: autoCollapseDefault() };
  }
}

function saveLayout(l: PanelLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
  } catch {
    // 存不下就存不下，只影响下次打开时记住高度
  }
}

// ───────────────── 小工具 ─────────────────

/** 按“收到的字节”把文本转成十六进制显示（单片机一个字节一个字节发时字符可能拼在一起） */
function toHexDump(text: string): string {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0'));
  return out.join(' ');
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 数一数某种程度的诊断有几条（角标用）。显示顺序由本机服务排好，界面不再排（见 BuildOutput） */
function countSev(diags: Diag[], sev: string): number {
  let n = 0;
  for (const d of diags) if (d.severity === sev) n += 1;
  return n;
}

/** 跳到编辑器的某一行（约定：带 n，同一行重复点击也能再跳一次） */
function jumpTo(line: number, column?: number, seq = 0): void {
  if (line > 0) appStore.set({ jump: { line, column, n: Date.now() + seq } });
}

// ───────────────── 串口终端 ─────────────────

/**
 * 电路里没有串口模块时，帮学生放一个并接好线：模块 TXD→P3.0，模块 RXD→P3.1，GND→地。
 * （原有行为，保持不变）
 */
function addUartModule(): void {
  const doc = appStore.get().project.circuit;
  const mcu = doc.parts.find((p) => p.type === 'stc89c52rc');
  if (!mcu) {
    notify('warn', '先在电路里放一个 STC89C52RC 单片机。');
    return;
  }
  if (doc.parts.some((p) => p.type === 'uart')) return;
  const mcuDef = PART_DEFS[mcu.type];
  const uartDef = PART_DEFS.uart;
  const uart = addPart('uart', mcu.x + mcuDef.size.w + 90, mcu.y);
  const gnd = addPart('gnd', mcu.x + mcuDef.size.w + 90 + Math.round(uartDef.size.w / 2), mcu.y + uartDef.size.h + 60);
  if (!uart || !gnd) return;
  addWire({ part: uart.id, pin: 'txd' }, { part: mcu.id, pin: 'P30' });
  addWire({ part: uart.id, pin: 'rxd' }, { part: mcu.id, pin: 'P31' });
  addWire({ part: uart.id, pin: 'gnd' }, { part: gnd.id, pin: 'gnd' });
  appStore.set({ selected: [] });
  notify('info', '已放好「USB 转串口」并接好线。TXD → P3.0，RXD → P3.1。');
}

/**
 * 串口消息没有时间戳字段（SerialLine 在 store.ts，不归底部面板改）。
 * 行有稳定的自增 id（单片机连续发的字符合并进同一行时 id 不变），按 id 记“这一行的第一个字节什么时候到的”。
 */
const serialTimes = new Map<number, number>();
function serialTime(line: SerialLine): number {
  let t = serialTimes.get(line.id);
  if (!t) {
    t = Date.now();
    serialTimes.set(line.id, t);
  }
  return t;
}

const SerialRow = memo(function SerialRow({ line, ts, hex }: { line: SerialLine; ts: boolean; hex: boolean }) {
  const text = line.dir === 'mcu' && hex ? toHexDump(line.text) : line.text;
  const tag = line.dir === 'me' ? '发' : line.dir === 'mcu' ? '收' : '系统';
  return (
    <div className={`serial-line ${line.dir}`}>
      {ts && <span className="bp-time">{formatClock(serialTime(line))}</span>}
      <span className="tag">{tag}</span>
      <span className="serial-text">{text}</span>
    </div>
  );
});

function SerialTerminal() {
  const serial = useApp((s) => s.serial);
  const doc = useApp((s) => s.project.circuit);
  const [line, setLine] = useState('');
  const [hexMode, setHexMode] = useState(false); // 十六进制发送：发送前把 "31 32" 这样的文本变成字节
  const [hexView, setHexView] = useState(false); // HEX 显示：收到的内容按十六进制看
  const [appendNl, setAppendNl] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [timestamps, setTimestamps] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1); // 正在翻到第几条历史；-1 = 不在历史里
  const draftRef = useRef(''); // 翻历史之前输入框里的草稿
  const autoScrollRef = useRef(autoScroll);
  const boxRef = useRef<HTMLDivElement>(null);
  const uartPart = doc.parts.find((p) => p.type === 'uart');
  autoScrollRef.current = autoScroll;

  // 时间戳表只留还活着的行，别让长时间跑着的界面把它撑大
  useEffect(() => {
    if (serialTimes.size > 2000) {
      const live = new Set(serial.map((l) => l.id));
      for (const k of serialTimes.keys()) if (!live.has(k)) serialTimes.delete(k);
    }
  }, [serial]);

  // 自动滚到底：只有开着的时候跟。手动往上翻 = 想看旧内容，替他把“自动滚”关掉，新内容就不会抢滚动
  useEffect(() => {
    const el = boxRef.current;
    if (el && autoScroll) el.scrollTop = el.scrollHeight;
  }, [serial, autoScroll]);

  const onScroll = () => {
    const el = boxRef.current;
    if (!el || !autoScrollRef.current) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (!atBottom) setAutoScroll(false);
  };

  /** 按当前开关把一行待发文字变成真正的串口内容 */
  const payloadOf = useCallback(
    (raw: string): string => {
      if (hexMode) {
        return raw
          .trim()
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((t) => String.fromCharCode(parseInt(t, 16)))
          .join('');
      }
      return appendNl ? `${raw}\r\n` : raw;
    },
    [hexMode, appendNl],
  );

  const rememberHistory = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    setHistory((h) => (h[h.length - 1] === t ? h : [...h.slice(-49), t]));
    setHistIdx(-1);
    draftRef.current = '';
  }, []);

  const sendOne = useCallback(
    (raw: string) => {
      if (!uartPart) return;
      const text = payloadOf(raw);
      if (!text) return;
      sendSerial(uartPart.id, text);
    },
    [uartPart, payloadOf],
  );

  const send = () => {
    if (!line) return;
    sendOne(line);
    rememberHistory(line);
    setLine('');
  };

  /** 多行粘贴：一行一行发，不被粘贴板里夹带的换行缠住 */
  const onPaste = (e: ReactClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || !/\r?\n/.test(text)) return;
    e.preventDefault();
    const lines = text
      .split(/\r?\n/)
      .map((s) => s.replace(/\r/g, '').trimEnd())
      .filter((s) => s.length > 0);
    for (const l of lines) sendOne(l);
    if (lines.length > 1) notify('info', `粘贴了 ${lines.length} 行，已逐行发送。`);
  };

  /** 输入历史：↑ 逐条往前翻，↓ 往回翻，翻过了回到草稿 */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // 输入法选字中：回车是给输入法的，不是“发送”
    if (e.key === 'Enter') {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      if (histIdx === -1) {
        draftRef.current = line;
        const idx = history.length - 1;
        setHistIdx(idx);
        setLine(history[idx]);
      } else if (histIdx > 0) {
        setHistIdx(histIdx - 1);
        setLine(history[histIdx - 1]);
      }
      return;
    }
    if (e.key === 'ArrowDown' && histIdx !== -1) {
      e.preventDefault();
      if (histIdx < history.length - 1) {
        setHistIdx(histIdx + 1);
        setLine(history[histIdx + 1]);
      } else {
        setHistIdx(-1);
        setLine(draftRef.current);
      }
    }
  };

  // 最多渲染最近 2000 行；更早的直接不渲染
  const visible = serial.length > MAX_SERIAL_RENDER ? serial.slice(serial.length - MAX_SERIAL_RENDER) : serial;

  return (
    <div className="serial">
      <div className="serial-main">
        {!uartPart && (
          <div className="serial-help">
            <span>电路里还没有「USB 转串口」。单片机的 printf / 串口输出要靠它才能看到。</span>
            <button className="btn sm" onClick={addUartModule}>
              帮我放一个并接好线
            </button>
          </div>
        )}
        <div className="bp-serial-tools">
          <span className="bp-tools-label">显示</span>
          <label className="inline">
            <input type="checkbox" checked={hexView} onChange={(e) => setHexView(e.target.checked)} title="把收到的字节按十六进制显示" />
            HEX 显示
          </label>
          <label className="inline">
            <input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} />
            时间戳
          </label>
          <label className="inline">
            <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
            自动滚到底
          </label>
          <span className="spacer" />
          <button className="btn sm" onClick={() => appStore.set({ serial: [] })} title="清空收发记录">
            清屏
          </button>
        </div>
        <div className="serial-log" ref={boxRef} onScroll={onScroll}>
          {visible.length === 0 && <span className="dim">（还没有收到单片机发来的内容）</span>}
          {visible.map((l) => (
            <SerialRow key={l.id} line={l} ts={timestamps} hex={hexView} />
          ))}
        </div>
      </div>
      <div className="serial-input">
        <label className="inline" title='发送前把 "31 32 0A" 这样的十六进制文本变成字节发出去'>
          <input type="checkbox" checked={hexMode} onChange={(e) => setHexMode(e.target.checked)} />
          十六进制发送
        </label>
        <label className="inline">
          <input type="checkbox" checked={appendNl} onChange={(e) => setAppendNl(e.target.checked)} disabled={hexMode} />
          加回车换行
        </label>
        <input
          className="input grow"
          value={line}
          placeholder={uartPart ? '在这里打字，回车发给单片机（↑↓ 翻历史）…' : '先放一个 USB 转串口'}
          disabled={!uartPart}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <button className="btn primary sm" onClick={send} disabled={!uartPart || !line}>
          发送
        </button>
      </div>
    </div>
  );
}

// ───────────────── 编译输出 ─────────────────

/** 界面里学生编辑的只有一个文件（actions.build 里 compileSource 传的就是它）。别的文件名 = 头文件里的诊断 */
const MAIN_FILE_NAME = 'main.c';

const DiagRow = memo(function DiagRow({ d, i }: { d: Diag; i: number }) {
  const cls = d.severity === 'error' || d.severity === 'warning' ? d.severity : 'info';
  const sevName = d.severity === 'error' ? '错误' : d.severity === 'warning' ? '提醒' : '提示';
  // Q48（R9 c14）：诊断属于头文件（reg52.h）时，「第 70 行」按钮会把学生带回自己只有十几行的文件里。
  // 这种行不给跳转，直接把文件和行写出来
  const inOtherFile = d.file !== '' && d.file !== MAIN_FILE_NAME;
  return (
    <div className={`diag ${cls}`}>
      {inOtherFile ? (
        <span className="loc" title="这一条在头文件里，不用去自己的代码里找">
          {d.file}
          {d.line > 0 ? `:${d.line}` : ''}
        </span>
      ) : d.line > 0 ? (
        <button className="loc bp-line-jump" title="在代码里跳到这一行" onClick={() => jumpTo(d.line, d.column, i)}>
          第 {d.line} 行
        </button>
      ) : (
        <span className="loc">全局</span>
      )}
      <span className="sev">{sevName}</span>
      <span className="zh">
        {d.zh}
        {d.hint && <em>怎么改：{d.hint}</em>}
        <small>
          {d.file}
          {d.line > 0 ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''} · 编译器原文：{d.message}
        </small>
      </span>
    </div>
  );
});

function BuildOutput() {
  const build = useApp((s) => s.build);
  const building = useApp((s) => s.building);
  const health = useApp((s) => s.health);

  // 顺序直接用本机服务排好的那份（错误在前、行号升序），界面这里不再排一遍：
  // 服务会特意把“中文标点”的提醒提到它引起的那条语法错前面，那句语法错的提示词还说“上面那条黄色警告”；
  // 界面以前按“错误优先”再排一次，又把它排到后面去了（12-17 实测）
  const sorted = build?.diagnostics ?? [];

  if (health && !health.sdcc.found) {
    return (
      <div className="pad">
        <div className="msg error">{health.sdcc.hint ?? '没找到 SDCC 编译器。'}</div>
      </div>
    );
  }
  if (building) {
    return (
      <div className="pad dim bp-working">
        <span className="bp-spinner" aria-hidden="true" /> 正在编译…
      </div>
    );
  }
  if (!build) {
    return <div className="pad dim">还没编译过。写好代码后点右上角的「编译并运行」。</div>;
  }

  const errors = countSev(build.diagnostics, 'error');
  const warnings = countSev(build.diagnostics, 'warning');
  const pct = Math.min(100, (100 * build.codeBytes) / build.codeLimit);

  return (
    <div className="build">
      <div className="build-summary">
        {build.ok ? <span className="ok">编译通过</span> : <span className="bad">编译没通过</span>}
        <span>
          程序 {build.codeBytes} / {build.codeLimit} 字节
        </span>
        <span className="bar" title={`程序空间已用 ${pct.toFixed(1)}%`}>
          <i style={{ width: `${pct}%` }} />
        </span>
        <span>用时 {build.durationMs} 毫秒</span>
        {build.sdccVersion && <span title="本机编译器的版本">SDCC {build.sdccVersion}</span>}
        {build.changed && (
          <span>
            {/* Q28：include 类 findings 是「reg52.h 这行不用改」的顺带说明，不算转换次数 */}
            课本写法自动转换了 {build.findings.filter((f) => f.kind !== 'include').length} 处，
            <a onClick={() => appStore.set({ bottomTab: 'findings' })}>看说明</a>
          </span>
        )}
        <span className="spacer" />
        {build.ok && (
          <button className="btn sm" onClick={downloadHex}>
            导出 HEX
          </button>
        )}
      </div>
      {sorted.length === 0 && build.ok && <div className="pad dim small">没有任何报错和警告。</div>}
      <div className="diag-list">
        {sorted.map((d, i) => (
          <DiagRow key={i} d={d} i={i} />
        ))}
      </div>
      {build.rawOutput && (errors > 0 || !build.ok) && (
        <details className="raw">
          <summary>编译器完整输出（排错用）</summary>
          <pre>{build.rawOutput}</pre>
        </details>
      )}
    </div>
  );
}

// ───────────────── 转换说明 ─────────────────

/**
 * “原来的写法 → 现在的写法”按行号从两份源码里取：
 * 转换器约定逐行对应（同一条语句转换前后在同一行），行号可以直接对上。
 */
function Findings() {
  const build = useApp((s) => s.build);
  const source = useApp((s) => s.project.source);

  const rows = useMemo(() => {
    if (!build || !build.changed) return [];
    const srcLines = source.split('\n');
    const convLines = build.convertedSource ? build.convertedSource.split('\n') : null;
    return build.findings.map((f: Finding, i: number) => ({
      key: i,
      line: f.line,
      detail: f.detail,
      before: (srcLines[f.line - 1] ?? '').trim(),
      after: convLines ? (convLines[f.line - 1] ?? '').trim() : '',
    }));
  }, [build, source]);

  if (!build) return <div className="pad dim">还没编译过。</div>;
  if (!build.changed) {
    return <div className="pad dim">你的代码本来就是 SDCC 认的写法，不用转换。</div>;
  }

  return (
    <div className="findings">
      <p className="bp-find-intro">
        你的代码是课本上常见的 <b>Keil 写法</b>，本机编译器（SDCC）不认。编译前自动转了{' '}
        <b>{build.findings.filter((f) => f.kind !== 'include').length} 处</b>，reg52.h 这类不用改的不算。
        编辑器里看到的始终是你写的原文。点行号跳过去。
      </p>
      <div className="diag-list">
        {rows.map((r) => (
          <div key={r.key} className="diag note bp-find">
            <button className="loc bp-line-jump" title="在代码里跳到这一行" onClick={() => jumpTo(r.line, undefined, r.key)}>
              第 {r.line} 行
            </button>
            <div className="bp-find-body">
              <span className="bp-find-detail">{r.detail}</span>
              {(r.before || r.after) && (
                <div className="bp-cmp">
                  <span className="bp-cmp-label">原</span>
                  <code>{r.before || '（空行）'}</code>
                  <span className="bp-cmp-label">现</span>
                  <code>{r.after || '（空行）'}</code>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────── 电路诊断 ─────────────────

interface IssueItem {
  key: string;
  severity: string;
  message: string;
  pin?: string;
  n: number;
}

interface IssueGroup {
  partId: string | null;
  label: string;
  selectable: boolean;
  items: IssueItem[];
}

/** 按元件分组；同一句话重复出现只留一条，次数记在 n 里 */
function groupIssues(issues: CircuitIssue[], parts: PartInst[]): IssueGroup[] {
  const doc: CircuitDoc = { version: 1, parts, wires: [] };
  const map = new Map<string, IssueGroup>();
  for (const it of issues) {
    const gid = it.partId ?? '';
    let g = map.get(gid);
    if (!g) {
      const inst = it.partId ? parts.find((p) => p.id === it.partId) : undefined;
      g = {
        partId: it.partId ?? null,
        label: inst ? labelFor(inst, doc) : it.partId ? '（已删除的元件）' : '整个电路',
        selectable: !!inst,
        items: [],
      };
      map.set(gid, g);
    }
    const key = `${it.severity}|${it.pin ?? ''}|${it.message}`;
    const found = g.items.find((x) => x.key === key);
    if (found) found.n += 1;
    else g.items.push({ key, severity: it.severity, message: it.message, pin: it.pin, n: 1 });
  }
  return [...map.values()];
}

function Issues() {
  const frame = useSim();
  const parts = useApp((s) => s.project.circuit.parts);
  const groups = useMemo(() => groupIssues(frame.issues, parts), [frame.issues, parts]);

  if (!frame.issues.length) {
    return <div className="pad dim">电路没有发现问题。接好线、跑起来之后，有问题会出现在这里。</div>;
  }

  return (
    <div className="diag-list bp-issues">
      {groups.map((g) => (
        <div key={g.partId ?? '_'} className="bp-issue-group">
          <button
            className={`bp-issue-part ${g.selectable ? '' : 'plain'}`}
            onClick={() => g.selectable && select([g.partId ?? ''], null)}
            title={g.selectable ? '在电路里选中这个元件' : undefined}
            disabled={!g.selectable}
          >
            {g.label}
            <i>{g.items.length === 1 ? '1 条' : `${g.items.length} 条`}</i>
          </button>
          {g.items.map((it) => (
            <div
              key={it.key}
              className={`diag ${it.severity === 'error' ? 'error' : 'warning'}`}
              onClick={() => g.selectable && select([g.partId ?? ''], null)}
            >
              <span className="sev">{it.severity === 'error' ? '问题' : '提醒'}</span>
              <span className="zh">
                {it.message}
                {it.pin && <small>引脚 {it.pin}</small>}
              </span>
              {it.n > 1 && <i className="bp-times">×{it.n}</i>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ───────────────── 烧录 ─────────────────

/** log 尾部最后一条 [SNCC] 提示，就是服务端写好的当前阶段 / 结果说明（旧服务兜底用） */
function lastHint(log: string): string {
  const lines = log.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (t.startsWith('[SNCC]')) return t.slice('[SNCC]'.length).trim();
  }
  return '';
}

// 阶段文字表 PHASE_TEXT、失败文字表 FAIL_TEXT 已挪到共用模块 ../flashText（顶栏烧录舱卡片同用一份），在这里导入。

/** 这些代号的任务根本没开始烧（服务端当场拦下），烧录记录里显示“被拦下”而不是“没成功” */
const REJECT_CODES = new Set(['busy', 'port', 'protocol', 'hex-empty', 'hex-invalid', 'hex-capacity', 'tool-missing']);

/** 描述里带这些字样的串口，多半是板子板载的 USB 转串口，自动选中它而不是列表第一个（R09 #4） */
const BOARD_PORT_RE = /ch340|ch341|usb[- ]?serial|usb serial/i;

/** 写入进度兜底：stcgal 的进度条文本长这样 “Writing flash:  42%|…” */
function logProgress(log: string): number | null {
  const re = /Writing flash:\s*(\d+)%/g;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(log))) last = m;
  if (!last) return null;
  const n = Number(last[1]);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) / 100 : null;
}

function FlashPanel() {
  const build = useApp((s) => s.build);
  const health = useApp((s) => s.health);
  const job = useApp((s) => s.flashJob);
  const jobId = useApp((s) => s.flashJobId);
  const model = useApp((s) => s.project.model);
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [port, setPort] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<FlashJobInfo[]>([]);
  const [viewId, setViewId] = useState<string | null>(null); // 正在回看的历史任务
  const [viewJob, setViewJob] = useState<FlashJobInfo | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0); // 等冷启动已经等了多少秒
  const logRef = useRef<HTMLPreElement>(null);
  const prevRunning = useRef<boolean | null>(null);

  // 日志区显示的任务：回看历史时显示历史那份，否则显示当前任务
  const shown = viewJob ?? job;

  const refreshPorts = useCallback(async () => {
    const r = await fetchPorts().catch((e: Error) => ({ ports: [], error: e.message }));
    const list = r.ports ?? [];
    setPorts(list);
    setError(r.error ?? '');
    setPort((p) => {
      // 已选的口还在列表里就保持不动（R09 #12：拔了板子后别让下拉框变成“看着空了其实还选着旧口”）
      if (p && list.some((x) => x.port === p)) return p;
      // 没选过（或选的口已拔掉）：优先选板子板载的那个口（描述带 CH340），没有再取列表第一个（R09 #4）
      return (list.find((x) => BOARD_PORT_RE.test(x.description)) ?? list[0])?.port ?? '';
    });
  }, []);

  /** 烧录记录（actions.ts 的 fetchFlashJobs，新的在前）；只显示最近 30 条 */
  const refreshHistory = useCallback(async () => {
    try {
      const jobs = await fetchFlashJobs();
      setHistory(jobs.slice(0, 30));
      // 服务上已经有正在跑的任务而本窗口还没盯着（刚打开软件 / 刷新过页面 / 另一个窗口先点的烧录）：
      // 把它接过来继续盯（盯的活儿在 actions 里，切标签也不停）
      const runningJob = jobs.find((j) => j.running);
      if (runningJob) adoptRunningFlashJob(runningJob);
    } catch {
      // 服务不在了就不刷了
    }
  }, []);

  useEffect(() => {
    void refreshPorts();
    void refreshHistory();
    // 回到烧录页（挂载）时立刻把当前任务拉一次，别等轮询的那一拍
    const activeId = appStore.get().flashJobId;
    if (activeId) void getFlashJob(activeId).then((j) => appStore.set({ flashJob: j })).catch(() => {});
    // 串口插拔才变化，不用刷得勤：15 秒一次兜底 + 手动「刷新」按钮（以前 4 秒一次太勤，R09 #3）
    const t = setInterval(() => {
      if (!appStore.get().flashJob?.running) void refreshPorts();
    }, PORTS_REFRESH_MS);
    return () => clearInterval(t);
  }, [refreshPorts, refreshHistory]);

  // 进度轮询在 actions.ts 里（切到别的标签也不停）；这里只管“任务从进行中变结束”时刷新烧录记录
  useEffect(() => {
    const runningNow = job?.running === true;
    if (prevRunning.current === true && !runningNow) void refreshHistory();
    prevRunning.current = runningNow;
  }, [job?.running, refreshHistory]);

  // 新任务开始时退出“回看历史”
  useEffect(() => {
    if (!jobId) return;
    setViewId(null);
    setViewJob(null);
  }, [jobId]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown?.log]);

  const start = async () => {
    if (!build?.ok || !build.hex) {
      notify('warn', '先编译出 HEX 才能烧录。');
      return;
    }
    if (!port) {
      notify('warn', '先选一个 COM 口（板子要用 USB 线接上电脑）。');
      return;
    }
    setBusy(true);
    try {
      // 任务存进状态和“盯梢”都在 actions.startFlash 里做完了，这里只管按钮的等待样子
      await startFlash({ hex: build.hex, port });
    } catch (e) {
      notify('error', `启动烧录失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const openHistory = async (id: string) => {
    setViewId(id);
    const j = await getFlashJob(id).catch(() => null);
    if (j) setViewJob(j);
  };

  const running = !!job?.running;
  const runningJob = shown?.running === true;
  // 进度和阶段：优先用服务端给的字段，字段没有（旧服务）再从日志文本里兜底
  const progress = useMemo<number | null>(() => {
    if (!runningJob || !shown) return null;
    if (shown.progress !== undefined) return shown.progress;
    return logProgress(shown.log);
  }, [runningJob, shown]);
  const stage = useMemo(() => {
    if (!runningJob || !shown) return '';
    if (shown.needPowerCycle) return '等待冷启动';
    const phase = shown.phase;
    if (phase) return PHASE_TEXT[phase] ?? phase;
    return lastHint(shown.log) || '正在启动烧录工具……';
  }, [runningJob, shown]);
  const resultHint = useMemo(() => {
    if (!shown || shown.running) return '';
    const fromLog = lastHint(shown.log);
    if (fromLog) return fromLog;
    if (shown.failReason && FAIL_TEXT[shown.failReason]) return FAIL_TEXT[shown.failReason];
    return '';
  }, [shown]);

  /** 什么情况下不能点“开始烧录”，一句话原因（也是按钮禁用的说明） */
  let blockReason = '';
  if (health && !health.stcgal.found) blockReason = '没找到烧录工具（stcgal）';
  else if (running || busy) blockReason = '正在烧录';
  else if (!build) blockReason = '还没编译，先点右上角的「编译并运行」';
  else if (!build.ok) blockReason = '编译没通过，先改好「编译输出」里的错误';
  else if (!build.hex) blockReason = '编译结果里没有 HEX，重新编译一次';
  // 代码改过没重新编译：烧的是上一次的 HEX，先拦下（R09 #1）
  else if (isFlashCodeStale()) blockReason = '代码改过了，先点「编译并运行」重新编译，再烧';
  // 大模式程序要用片外内存，这块板子上没有，烧进去跑不对（R09 #14：以前只有切下拉框时提过一次）
  else if (model === 'large') blockReason = '存储模式是「大模式」，这块板子跑不了。切回「小模式」重新编译后再烧';
  else if (!port) blockReason = '先选一个 COM 口';

  const coldBoot = running && !!job?.needPowerCycle;

  // 等冷启动的计时：从“开始等上电”算不到那么准，就用任务开始的时间（服务的 3 分钟超时也是从它算的）
  useEffect(() => {
    if (!coldBoot || !job?.startedAt) {
      setWaitSeconds(0);
      return;
    }
    const tick = (): void => setWaitSeconds(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [coldBoot, job?.startedAt]);

  return (
    <div className="flash">
      <div className="flash-left">
        {health && !health.stcgal.found && <div className="msg error">{health.stcgal.hint}</div>}

        {/* 烧录口诀：放最上面、最显眼；等冷启动时整张卡变成醒目的暖色 */}
        <div className={`bp-card bp-flow ${coldBoot ? 'bp-card-warm' : ''}`} role="status">
          {coldBoot ? (
            <>
              <b>现在请给板子断电，再重新上电</b>
              <span>拔掉 USB 线再插上也行。电脑一检测到板子就会自动继续烧录，进度条动起来之后就不用再管了。</span>
              {/* 已等多久、还会等多久（R09 #10）：3 分钟上限和服务的超时是同一个数 */}
              <small>已等 {waitSeconds} 秒 · 最多等 3 分钟，一直等不到会自动停下。</small>
            </>
          ) : (
            <>
              <b>接好串口线 · 选对 COM 口 · 点「烧录」，然后马上给板子断电再上电</b>
              <span>进度条动起来之后就不用再管了。提示「烧录完成」后，再断电重上电，程序就开始跑了。</span>
            </>
          )}
        </div>
        {/* 代码改过没重新编译：烧的是上一次编译的 HEX，先拦下并讲清怎么办（R09 #1） */}
        {!running && build?.ok && isFlashCodeStale() && (
          <div className="bp-card bp-card-warm" role="status">
            <b>代码改过了，先重新编译，再烧录</b>
            <span>现在点「开始烧录」，烧进去的还是<b>上一次编译</b>的程序。先点右上角的「编译并运行」编出新程序，再回来烧。</span>
          </div>
        )}
        {/* 大模式的程序要用片外内存，这块板子上没有：烧进去跑不对，别让学生白等一次（R09 #14） */}
        {!running && build?.ok && model === 'large' && (
          <div className="msg warn" role="status">
            存储模式是「大模式」。这类程序要用片外内存，这块板子（STC89C52RC）上没有，烧进去也跑不对。把顶栏的存储模式切回「小模式」，重新编译后再烧。
          </div>
        )}
        {!running && shown?.ok === true && (
          <div className="bp-card bp-card-good" role="status">
            <b>烧录完成</b>
            <span>程序已经在板子上跑起来了。断电再上电，就能看到新程序的效果。</span>
            {shown.finishedAt && (
              <small>用时 {Math.max(1, Math.round((shown.finishedAt - shown.startedAt) / 1000))} 秒</small>
            )}
          </div>
        )}
        {/* 学生自己点的取消：不是失败，用中性样式，别像犯了错一样（R09 #9） */}
        {!running && shown?.ok === false && shown.failReason === 'cancel' && (
          <div className="bp-card bp-card-neutral" role="status">
            <b>已取消烧录</b>
            <span>没有烧进去，板子里还是原来的程序。想再烧就重新点「开始烧录」。</span>
          </div>
        )}
        {!running && shown?.ok === false && shown.failReason !== 'cancel' && (
          <div className="bp-card bp-card-bad" role="status">
            <b>这次烧录没有成功</b>
            <span>{resultHint || `烧录工具退出了（退出码 ${shown.exitCode}）。`}</span>
          </div>
        )}

        <ol className="steps">
          <li>用 USB 线把板子接上电脑（装过 CH340 驱动才会出现 COM 口）。</li>
          <li>下面选对串口（名字带 CH340 的那个），点「开始烧录」。</li>
          <li>
            看到「等待冷启动」的提示后，给板子<b>断电再上电</b>
            （拔插 USB 线也行）。STC 的板子要这样才能进下载模式。
          </li>
          <li>提示「烧录完成」后，再断电重上电，程序就开始跑了。</li>
        </ol>

        <div className="flash-controls">
          <select className="input" value={port} onChange={(e) => setPort(e.target.value)} disabled={running} title="板子插在哪个串口上">
            {ports.length === 0 && <option value="">没找到串口</option>}
            {ports.map((p) => (
              <option key={p.port} value={p.port}>
                {p.port}
                {p.description ? ` — ${p.description}` : ''}
              </option>
            ))}
          </select>
          <button className="btn sm" onClick={() => void refreshPorts()} disabled={running}>
            刷新
          </button>
          <button
            className="btn primary"
            onClick={() => void start()}
            disabled={running || busy || !!blockReason}
            title={blockReason || '开始烧录'}
          >
            {running || busy ? '烧录中…' : '开始烧录'}
          </button>
          {running && (
            <button
              className="btn danger sm"
              onClick={() => {
                if (jobId) void cancelFlash(jobId);
              }}
            >
              取消
            </button>
          )}
          <span className="dim small">{blockReason || `程序 ${build?.codeBytes ?? 0} 字节`}</span>
        </div>

        {error && <div className="msg warn">{error}</div>}
        {ports.length === 0 && !error && <div className="dim small">现在没检测到串口。接好板子点「刷新」。</div>}
        <p className="bp-baud-note">
          波特率不用选。芯工坊先用 2400 呼叫板子，再用 19200 传程序，对这块板子（STC89C52RC，11.0592MHz 晶振）最稳。
        </p>

        {history.length > 0 && (
          <div className="bp-hist">
            <div className="bp-hist-head">烧录记录（点一条可以回看它的日志）</div>
            {history.map((h) => {
              const rejected = !h.running && h.ok === false && REJECT_CODES.has(h.failReason ?? '');
              return (
                <button
                  key={h.id}
                  className={`bp-hist-row ${(viewId ?? jobId) === h.id ? 'on' : ''}`}
                  onClick={() => void openHistory(h.id)}
                >
                  <span className="bp-hist-time">{formatClock(h.startedAt)}</span>
                  <span className={`bp-hist-status ${h.running ? 'run' : h.ok ? 'ok' : rejected ? 'blocked' : 'bad'}`}>
                    {h.running ? '进行中' : h.ok ? '成功' : rejected ? '被拦下' : '没成功'}
                  </span>
                  <span className="bp-hist-dur">
                    {h.finishedAt ? `${Math.max(1, Math.round((h.finishedAt - h.startedAt) / 1000))} 秒` : '—'}
                  </span>
                  {h.id === jobId && <span className="bp-hist-cur">当前</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flash-right">
        {runningJob && (
          <div className="bp-flash-status">
            <span className="bp-stage">{stage}</span>
            <span className={`bp-progress ${progress === null ? 'indet' : ''}`} aria-hidden="true">
              <i style={progress !== null ? { width: `${Math.round(progress * 100)}%` } : undefined} />
            </span>
            <span className="bp-pct">{progress !== null ? `${Math.round(progress * 100)}%` : ''}</span>
          </div>
        )}
        <pre className="flash-log" ref={logRef}>
          {shown?.log ?? '（烧录进度会显示在这里）'}
          {shown?.needPowerCycle && shown.running ? '\n\n▲ 现在给板子断电再上电' : ''}
        </pre>
      </div>
    </div>
  );
}

// ───────────────── 外壳：分段标签 + 拖拽高度 + 收起 ─────────────────

function Chevron({ up }: { up: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ transform: up ? 'rotate(180deg)' : undefined, transition: 'transform 160ms cubic-bezier(.2,.7,.2,1)' }}
    >
      <path
        d="M4 6.2 8 10.2 12 6.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 订阅仿真帧里的“诊断条数”这一个数字；数字不变就不重渲染外壳 */
function useIssueCount(): number {
  return useSyncExternalStore(
    simStore.subscribe,
    () => simStore.get().frame.issues.length,
  );
}

export function BottomPanel() {
  const tab = useApp((s) => s.bottomTab);
  // 角标数据都用“原始值”订阅，避免外壳跟着大对象每次都重渲染
  const errors = useApp((s) => (s.build ? countSev(s.build.diagnostics, 'error') : 0));
  const warnings = useApp((s) => (s.build ? countSev(s.build.diagnostics, 'warning') : 0));
  const findings = useApp((s) => (s.build?.changed ? s.build.findings.filter((f) => f.kind !== 'include').length : 0));
  const serialLen = useApp((s) => s.serial.length);
  const flashRunning = useApp((s) => s.flashJob?.running ?? false);
  const issueCount = useIssueCount();
  const [layout, setLayout] = useState<PanelLayout>(loadLayout);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  // Q46：因开关自动收起的面板，一旦有了内容（编译完成 / 开始运行 / 串口来数据 / 烧录）自动展开一次，
  // 学生点「编译并运行」后输出直接看得见。用户上次是自己收起的（存盘的 collapsed）不算自动收，不自动展开。
  const autoCollapsed = useRef(layout.collapsed && autoCollapseDefault());
  const hasContent = useApp((s) => s.build != null || s.runState === 'running' || s.runState === 'paused' || s.serial.length > 0 || (s.flashJob?.running ?? false));
  useEffect(() => {
    if (!autoCollapsed.current || !hasContent) return;
    autoCollapsed.current = false;
    setLayout((l) => {
      if (!l.collapsed) return l;
      const next = { ...l, collapsed: false, height: HEIGHT_DEFAULT };
      saveLayout(next);
      return next;
    });
  }, [hasContent]);

  // 串口小红点：停在串口页就把“已读”追平；不在串口页时来了新内容就亮
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (tab === 'serial') setSeen(serialLen);
  }, [tab, serialLen]);
  const serialNew = serialLen > seen;

  const onResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (layoutRef.current.collapsed) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startH: layoutRef.current.height };
  };
  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const next = clampHeight(d.startH + (d.startY - e.clientY));
    setLayout((l) => (l.height === next && !l.collapsed ? l : { ...l, height: next, collapsed: false }));
  };
  const onResizeUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    saveLayout(layoutRef.current);
  };

  const toggleCollapse = useCallback(() => {
    setLayout((l) => {
      const next = { ...l, collapsed: !l.collapsed };
      saveLayout(next);
      return next;
    });
  }, []);

  return (
    <div className="panel bottom" style={layout.collapsed ? undefined : { height: layout.height }}>
      <div
        className={`bp-resize ${layout.collapsed ? 'off' : ''}`}
        title="拖动调高度，双击收起或展开"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onDoubleClick={toggleCollapse}
      />
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => appStore.set({ bottomTab: t.id })}>
            {t.label}
            {t.id === 'serial' && serialNew && <i className="badge dot" title="有新内容" />}
            {t.id === 'build' && errors > 0 && (
              <i className="badge bad" title={`${errors} 个错误`}>
                {errors}
              </i>
            )}
            {t.id === 'build' && warnings > 0 && (
              <i className="badge warn" title={`${warnings} 个提醒`}>
                {warnings}
              </i>
            )}
            {t.id === 'findings' && findings > 0 && (
              <i className="badge info" title={`${findings} 处自动转换`}>
                {findings}
              </i>
            )}
            {t.id === 'issues' && issueCount > 0 && (
              <i className="badge warn" title={`${issueCount} 条诊断`}>
                {issueCount}
              </i>
            )}
            {t.id === 'flash' && flashRunning && <i className="badge spin" title="正在烧录" />}
          </button>
        ))}
        <span className="spacer" />
        <span className="dim small hide-narrow bp-shortcut">
          Delete 删除选中的东西 · F 电路摆到中间（画布快捷）
        </span>
        <button className="bp-fold" onClick={toggleCollapse} title={layout.collapsed ? '展开底部面板' : '收起底部面板'}>
          <Chevron up={layout.collapsed} />
        </button>
      </div>
      {!layout.collapsed && (
        <div className="tab-body">
          {tab === 'serial' && <SerialTerminal />}
          {tab === 'build' && <BuildOutput />}
          {tab === 'findings' && <Findings />}
          {tab === 'issues' && <Issues />}
          {tab === 'flash' && <FlashPanel />}
          {tab === 'scope' && <ScopePanel />}
        </div>
      )}
    </div>
  );
}
