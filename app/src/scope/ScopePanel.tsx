/**
 * 底部面板的「波形」页（Q25）：看电路里引脚的电平怎么随时间变。
 *
 * 只在 beta 开着时显示（本机存储 sncc.scope.beta = "1"，见 store.ts 的 SCOPE_BETA_KEY）。
 * - 探头：从下拉里选「元件 + 引脚」，最多同时 4 路；每路一行数字波形。
 * - 采样在仿真工作线程里做（scope/sampler.ts），这里每秒收十来份快照，用 Canvas 画出来。
 * - 时基、边沿触发（触发点放画面 1/4 处）、单次抓一屏、暂停波形（只定画面，仿真照跑）。
 * - 颜色从界面的 CSS 变量取（--accent/--text/--dim/--panel-border/--warn），皮肤换了跟着换。
 * - 没有任何键盘快捷键。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PART_DEFS, type CircuitDoc } from '@sncc/circuit';
import { labelFor } from '../circuitUtil';
import { notify, useApp } from '../store';
import { sim } from '../sim/client';
import { scopeStore } from './store';
import type { ScopeChannelSnapshot, ScopeProbeSpec, ScopeSnapshot, ScopeTriggerSpec } from './sampler';
import { channelGeometry, cycleToX, timeTicks, SCOPE_DIVS } from './geometry';
import { S_HIGH, S_LOW, S_Z } from './ring';
import './scope.css';

/** 时基档位：一格多少毫秒 */
const TIMEBASES = [0.1, 0.5, 1, 5, 20];
const AXIS_H = 20;
/** 一行里上下留白（波形不贴边） */
const ROW_PAD = 4;

interface ScopeUi {
  snap: ScopeSnapshot | null;
  probes: ScopeProbeSpec[];
  trigger: ScopeTriggerSpec | null;
  msPerDiv: number;
}

/** 波形页自己的状态（模块级：切到别的页签再回来，探头还在） */
function useScopeUi(): ScopeUi {
  return useSyncExternalStore(scopeStore.subscribe, () => scopeStore.get() as ScopeUi);
}

function setScopeUi(patch: Partial<ScopeUi>): void {
  scopeStore.set(patch);
}

const keyOf = (p: ScopeProbeSpec): string => `${p.partId}|${p.pin}`;

/** 电平状态的中文 */
function stateText(st: number): string {
  return st === S_HIGH ? '高' : st === S_LOW ? '低' : '不定';
}

/** 界面现在用的颜色（跟着皮肤 / 主题 / 风景强调色走） */
function readColors(el: HTMLElement | null): { line: string; dim: string; grid: string; text: string; accent: string; warn: string } {
  const cs = getComputedStyle(el ?? document.body);
  return {
    line: cs.getPropertyValue('--text').trim() || '#e9e7e1',
    dim: cs.getPropertyValue('--dim').trim() || '#b9bfc7',
    grid: cs.getPropertyValue('--panel-border').trim() || 'rgba(255,255,255,0.09)',
    text: cs.getPropertyValue('--text').trim() || '#e9e7e1',
    accent: cs.getPropertyValue('--accent').trim() || '#2aa876',
    warn: cs.getPropertyValue('--warn').trim() || '#e0a52d',
  };
}

/** 把一块 canvas 按设备像素比准备好，返回 2D 上下文和 CSS 尺寸；没空间回 null */
function prepCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 8 || h < 6) return null;
  const dpr = window.devicePixelRatio || 1;
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

export function ScopePanel() {
  const doc = useApp((s) => s.project.circuit);
  const runState = useApp((s) => s.runState);
  const ui = useScopeUi();
  const [paused, setPaused] = useState(false);
  const [singleWaiting, setSingleWaiting] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  /** 定格显示的那一份快照（暂停波形后不再跟着换） */
  const shown = useRef<ScopeSnapshot | null>(null);
  const incoming = ui.snap;
  if (!pausedRef.current) shown.current = incoming;
  const snap = paused ? shown.current : incoming;

  const rootRef = useRef<HTMLDivElement>(null);
  const axisRef = useRef<HTMLCanvasElement>(null);
  const rowRefs = useRef<Array<HTMLCanvasElement | null>>([]);

  const probes = ui.probes;
  const trigger = ui.trigger;
  const msPerDiv = ui.msPerDiv;

  // 配置一变（探头 / 触发 / 时基 / 开页）就发给工作线程；页关了告诉它别再送
  useEffect(() => {
    sim.post({ type: 'scopeSet', config: { probes, trigger, msPerDiv, viewing: true } });
    return () => {
      sim.post({ type: 'scopeSet', config: { probes, trigger, msPerDiv, viewing: false } });
    };
  }, [probes, trigger, msPerDiv]);

  // 「单次」等到抓到的快照了，按钮上的「等待触发…」就撤掉
  useEffect(() => {
    if (snap?.frozen) setSingleWaiting(false);
  }, [snap?.frozen]);

  /** 每路的快照（按 partId|pin 找） */
  const chanOf = useCallback(
    (p: ScopeProbeSpec): ScopeChannelSnapshot | undefined => snap?.channels.find((c) => c.partId === p.partId && c.pin === p.pin),
    [snap],
  );

  // ───── 画 ─────
  const draw = useCallback(() => {
    const root = rootRef.current;
    const colors = readColors(root);
    // 顶上的一格时间轴
    const axis = axisRef.current;
    if (axis) {
      const p = prepCanvas(axis);
      if (p) {
        const { ctx, w } = p;
        ctx.font = '10px Consolas, monospace';
        ctx.fillStyle = colors.dim;
        ctx.strokeStyle = colors.grid;
        for (const t of timeTicks(msPerDiv, w)) {
          ctx.beginPath();
          ctx.moveTo(t.x, AXIS_H - 6);
          ctx.lineTo(t.x, AXIS_H);
          ctx.stroke();
          ctx.fillText(t.label, Math.min(t.x + 3, w - 34), 11);
        }
        if (snap && snap.triggerCycle !== null) {
          const x = cycleToX(snap.triggerCycle, snap.startCycle, snap.samples, w);
          if (x >= 0 && x <= w) {
            ctx.strokeStyle = colors.accent;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, AXIS_H);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = colors.accent;
            ctx.fillText('触发', Math.min(x + 4, w - 30), AXIS_H - 8);
          }
        }
      }
    }
    // 每一路
    probes.forEach((probe, i) => {
      const canvas = rowRefs.current[i];
      if (!canvas) return;
      const p = prepCanvas(canvas);
      if (!p) return;
      const { ctx, w, h } = p;
      // 高 / 低两条基准线
      ctx.strokeStyle = colors.grid;
      ctx.setLineDash([2, 4]);
      for (const y of [ROW_PAD, h - ROW_PAD]) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // 每格一条竖线（和时间轴对齐）
      ctx.strokeStyle = colors.grid;
      for (let d = 1; d < SCOPE_DIVS; d++) {
        const x = (w / SCOPE_DIVS) * d;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      const ch = chanOf(probe);
      if (!ch) {
        ctx.fillStyle = colors.dim;
        ctx.font = '11px sans-serif';
        ctx.fillText(paused ? '（定格中）' : '等数据…', 8, h / 2 + 4);
        return;
      }
      const geo = channelGeometry(
        { startCycle: snap!.startCycle, count: snap!.samples, startState: ch.startState, edges: Array.from(ch.edges) },
        ROW_PAD,
        h - ROW_PAD * 2,
        w,
      );
      // 「不定」的斜纹带
      if (geo.zBands.length > 0) {
        const [zTop, zBot] = geo.zBandY;
        ctx.save();
        ctx.beginPath();
        for (let b = 0; b + 1 < geo.zBands.length; b += 2) ctx.rect(geo.zBands[b], zTop, geo.zBands[b + 1] - geo.zBands[b], zBot - zTop);
        ctx.clip();
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = colors.warn;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = -h; x < w + h; x += 6) {
          ctx.moveTo(x, zBot + 1);
          ctx.lineTo(x + (zBot - zTop) + 2, zTop - 1);
        }
        ctx.stroke();
        ctx.restore();
        // 中带上下边线，让「不定」看得更清
        ctx.strokeStyle = colors.warn;
        ctx.globalAlpha = 0.6;
        ctx.beginPath();
        for (let b = 0; b + 1 < geo.zBands.length; b += 2) {
          ctx.moveTo(geo.zBands[b], zTop);
          ctx.lineTo(geo.zBands[b + 1], zTop);
          ctx.moveTo(geo.zBands[b], zBot);
          ctx.lineTo(geo.zBands[b + 1], zBot);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // 阶梯线（被「不定」带隔开的地方分成几段）
      ctx.strokeStyle = colors.line;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      for (const seg of geo.line) {
        if (seg.length < 4) continue;
        ctx.moveTo(seg[0], seg[1]);
        for (let k = 2; k + 1 < seg.length; k += 2) ctx.lineTo(seg[k], seg[k + 1]);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    });
  }, [probes, msPerDiv, snap, chanOf, paused]);

  useEffect(() => {
    draw();
  }, [draw]);
  useEffect(() => {
    const onResize = (): void => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);

  // ───── 探头下拉 ─────
  const options = useMemo(() => {
    const used = new Set(probes.map(keyOf));
    const list: Array<{ value: string; label: string; used: boolean; mcu: boolean }> = [];
    for (const part of doc.parts) {
      const def = PART_DEFS[part.type];
      if (!def) continue;
      const lbl = labelFor(part, doc);
      for (const pin of def.pins) {
        if (pin.kind === 'power') continue;
        const value = `${part.id}|${pin.name}`;
        // 说明里已经带着引脚名（比如「P1.0（准双向口）」）就别再叠一层括号
        const desc = pin.description && pin.description.startsWith(pin.label) ? pin.description : pin.description ? `${pin.label}（${pin.description}）` : pin.label;
        list.push({
          value,
          label: `${lbl} ${desc}`,
          used: used.has(value),
          mcu: def.category === 'mcu',
        });
      }
    }
    list.sort((a, b) => (a.mcu === b.mcu ? a.label.localeCompare(b.label, 'zh') : a.mcu ? -1 : 1));
    return list;
  }, [doc, probes]);

  const addProbe = (value: string): void => {
    if (!value) return;
    const [partId, pin] = value.split('|');
    if (probes.length >= 4) {
      notify('info', '最多同时看 4 路。想看别的引脚，先把一行上的 × 点掉。');
      return;
    }
    if (probes.some((p) => p.partId === partId && p.pin === pin)) return;
    // 新探头从头记：把已定格的「单次」一并撤掉，避免拿旧沿配新线
    setScopeUi({ probes: [...probes, { partId, pin }] });
  };

  const removeProbe = (p: ScopeProbeSpec): void => {
    const idx = probes.findIndex((x) => keyOf(x) === keyOf(p));
    if (idx < 0) return;
    const rest = probes.filter((x) => keyOf(x) !== keyOf(p));
    setScopeUi({
      probes: rest,
      // 触发的那路被移掉了：触发一并关掉（行号会错位）
      trigger: trigger && trigger.ch === idx ? null : trigger && trigger.ch > idx ? { ...trigger, ch: trigger.ch - 1 } : trigger,
    });
    setSingleWaiting(false);
  };

  const setTrigger = (value: string): void => {
    setSingleWaiting(false);
    if (!value) {
      setScopeUi({ trigger: null });
      return;
    }
    const [ch, edge] = value.split(':');
    setScopeUi({ trigger: { ch: Number(ch), edge: edge === 'fall' ? 'fall' : 'rise' } });
  };

  const onSingle = (): void => {
    if (!trigger) return;
    setSingleWaiting(true);
    sim.post({ type: 'scopeSingle' });
  };

  const running = runState === 'running';
  const full = probes.length >= 4;

  return (
    <div className="scope-root" ref={rootRef}>
      <div className="scope-tools">
        <select
          className="input"
          data-scope-add
          value=""
          onChange={(e) => addProbe(e.target.value)}
          disabled={full}
          title={full ? '最多同时看 4 路，先移除一行再加' : '从电路里选一个引脚看它的波形'}
        >
          <option value="">{full ? '探头已满 4 路（先移除一行）' : '＋ 添加探头…'}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.used}>
              {o.label}
              {o.used ? '（已在看）' : ''}
            </option>
          ))}
        </select>
        <label className="scope-pin-meta">
          时基
          <select
            className="input"
            data-scope-timebase
            value={String(msPerDiv)}
            onChange={(e) => setScopeUi({ msPerDiv: Number(e.target.value) })}
            title="横轴一小格代表多长时间"
          >
            {TIMEBASES.map((t) => (
              <option key={t} value={String(t)}>
                {t} 毫秒/格
              </option>
            ))}
          </select>
        </label>
        <label className="scope-pin-meta">
          触发
          <select
            className="input"
            data-scope-trigger
            value={trigger ? `${trigger.ch}:${trigger.edge}` : ''}
            onChange={(e) => setTrigger(e.target.value)}
            title="选定某一路的上升沿或下降沿，波形从这个沿开始画（触发点在画面 1/4 处）"
          >
            <option value="">不触发</option>
            {probes.map((p, i) => (
              <option key={keyOf(p)} value={`${i}:rise`}>
                第 {i + 1} 路 {pinShort(doc, p)} 上升沿
              </option>
            ))}
            {probes.map((p, i) => (
              <option key={`f${keyOf(p)}`} value={`${i}:fall`}>
                第 {i + 1} 路 {pinShort(doc, p)} 下降沿
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn sm"
          data-scope-single
          onClick={onSingle}
          disabled={!trigger}
          title={trigger ? '等下一个匹配的沿，抓一屏就停（再按一次重新抓）' : '要先选一个触发沿，「单次」才知道等什么'}
        >
          {singleWaiting ? '等待触发…' : snap?.frozen ? '单次已抓到（再按重抓）' : '单次抓一屏'}
        </button>
        <button className="btn sm" data-scope-pause onClick={() => setPaused((p) => !p)} title="画面定格在这里，仿真不受影响">
          {paused ? '继续' : '暂停波形'}
        </button>
        {paused && <span className="scope-badge z">已定格</span>}
        <span className="scope-state" data-scope-trig-state>
          {trigger
            ? snap?.triggerCycle != null
              ? '触发：已抓到'
              : `触发：等第 ${trigger.ch + 1} 路 ${trigger.edge === 'rise' ? '上升' : '下降'}沿…`
            : '触发：不触发'}
        </span>
        <span className="scope-state">
          {running ? '正在采样' : runState === 'paused' ? '仿真已暂停' : runState === 'empty' ? '还没装程序' : '仿真停着'}
          {' · '}
          {probes.length ? `${probes.length} 路探头` : '没有探头'}
        </span>
      </div>

      {probes.length === 0 ? (
        <div className="scope-hint">
          <span>
            点上面的「＋ 添加探头」，选一个引脚（比如 U1 的 P1.0），编译并运行之后就能看到它的电平波形。
            高电平画在上面的线，低电平画在下面的线，浮空 / 电压不清画成中间的斜纹带。
          </span>
        </div>
      ) : (
        <div className="scope-body">
          <div className="scope-axis-row">
            <div className="scope-axis-pad" />
            <canvas ref={axisRef} style={{ height: AXIS_H }} />
          </div>
          <div className="scope-rows">
            {probes.map((p, i) => {
              const ch = chanOf(p);
              return (
                <div className="scope-row" key={keyOf(p)} data-pin={p.pin}>
                  <div className="scope-label">
                    <span className="scope-pin-name" title={pinFull(doc, p)}>
                      {pinShort(doc, p)}
                    </span>
                    <span className="scope-pin-meta">
                      <span className={`scope-badge ${ch ? (ch.nowState === S_HIGH ? 'high' : ch.nowState === S_LOW ? 'low' : 'z') : ''}`}>
                        {ch ? stateText(ch.nowState) : '—'}
                      </span>
                      <span className="scope-edges" title="这一路从开始采样记到的电平变化次数">
                        {ch ? `边沿 ${ch.transitions}` : '边沿 —'}
                      </span>
                      <button className="scope-remove" onClick={() => removeProbe(p)} title={`不看 ${pinShort(doc, p)} 了`} aria-label={`移除 ${pinShort(doc, p)}`}>
                        ×
                      </button>
                    </span>
                  </div>
                  <div className="scope-canvas-cell">
                    <canvas
                      ref={(el) => {
                        rowRefs.current[i] = el;
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** 行首显示的短名字：U1 · P1.0 / LED1 · A */
function pinShort(doc: CircuitDoc, p: ScopeProbeSpec): string {
  const part = doc.parts.find((x) => x.id === p.partId);
  if (!part) return p.pin;
  const def = PART_DEFS[part.type];
  const pinDef = def?.pins.find((x) => x.name === p.pin);
  return `${labelFor(part, doc)} · ${pinDef?.label ?? p.pin}`;
}

/** 悬停显示的全名：元件名 + 引脚说明 */
function pinFull(doc: CircuitDoc, p: ScopeProbeSpec): string {
  const part = doc.parts.find((x) => x.id === p.partId);
  const def = part ? PART_DEFS[part.type] : undefined;
  const pinDef = def?.pins.find((x) => x.name === p.pin);
  const partName = part ? `${labelFor(part, doc)}（${def?.name ?? part.type}）` : p.partId;
  return `${partName} ${pinDef?.label ?? p.pin}${pinDef?.description ? ` — ${pinDef.description}` : ''}`;
}
