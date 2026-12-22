/**
 * 左侧元件库：分类标签 + 搜索 + 卡片网格，一眼看到每个元件长什么样。
 * 卡片上半画元件的真实外观（浅色纸底，和画布一致）：整体完整缩进约 96×72 的框里，
 * 线宽按缩放比例补粗；两种例外——
 *  1) 单片机原图 140×400，缩完只剩 0.18 倍什么都看不清，改画一张横放的简图（按引脚分组，标注实物尺寸）；
 *  2) LED / 数码管 / 点阵不亮时是一块深色认不出来，用官方的点亮状态叠一层“识别照”。
 * 加元件只有一条路：把卡片拖到画布上。左键点卡片只是看介绍（介绍卡留在旁边，鼠标移开也不走）；
 * 悬停 / 键盘聚焦也会弹出同一张介绍卡。
 */
import { memo, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PartCategory, PartDef, PartInst, PropDef } from '@sncc/circuit';
import { listParts } from '@sncc/circuit';
import './partsLibrary.css';

export const CATEGORY_NAMES: Record<PartCategory, string> = {
  mcu: '单片机',
  display: '显示',
  input: '输入',
  output: '声动',
  basic: '基础元件',
  logic: '逻辑芯片',
  comm: '通信',
  sense: '传感 · 时钟 · 存储',
  power: '电源',
};
const CATEGORY_ORDER: PartCategory[] = ['mcu', 'display', 'input', 'output', 'basic', 'logic', 'comm', 'sense', 'power'];

const PIN_KIND_NAMES: Record<string, string> = {
  passive: '无源',
  input: '输入',
  output: '输出',
  io: '双向',
  power: '电源',
};

/** 介绍卡放在卡片右侧（元件库在最左边，右边是画布）；太靠下就往上收 */
function tipAt(def: PartDef, el: HTMLElement): TipState {
  const r = el.getBoundingClientRect();
  return { def, x: r.right + 8, y: Math.max(8, Math.min(r.top, window.innerHeight - 340)) };
}

// ───────────────────────── 缩略图 ─────────────────────────

/** 缩略图内容框约 96×72；svg 的 viewBox 四周留 6 单位空白（和画布渲染一致，引脚圆点不贴边） */
const THUMB_W = 96;
const THUMB_H = 72;
const PAD = 12;

const ALL_SEGS = [true, true, true, true, true, true, true, true];

/** 显示类元件不亮时是一片深色，用官方的点亮状态做“识别照”（几何就是真元件的几何） */
const PREVIEW_STATES: Record<string, unknown> = {
  led: { on: true, current: 10 },
  sevenseg1: { segments: ALL_SEGS },
  sevenseg4: { digitSegments: [ALL_SEGS, ALL_SEGS, ALL_SEGS, ALL_SEGS] },
  matrix8x8: { rows: [0x18, 0x3c, 0x7e, 0xff, 0xff, 0x7e, 0x3c, 0x18] },
};

/**
 * 缩小后 1.4 单位的线条在屏幕上不到 1.4px，会发虚。
 * 把常规细线（≤1.6）按缩放比例补粗，让屏幕上的视觉粗细回到约 1.4px；
 * 上限 1.8 倍，免得 LCD、矩阵键盘这类密线条元件糊成一团。≥2 的粗线是刻意强调，保持原样。
 */
function boostStrokes(svg: string, scale: number): string {
  const f = Math.min(1.8, Math.max(1, 1 / scale));
  if (f <= 1.02) return svg;
  return svg.replace(/stroke-width="([0-9.]+)"/g, (m, v) => {
    const n = Number(v);
    return n > 0 && n <= 1.6 ? `stroke-width="${Math.round(n * f * 100) / 100}"` : m;
  });
}

/**
 * 渲染后不足 8px 高的文字标注直接不画（Q08 F3）：迷你图纸缩到卡片尺寸后，
 * 位号、引脚名这类小字互相压成一团；元件名和说明卡片下方本来就有，形状照旧。
 * 阈值按缩放后的实际像素算：缩放比 × svg 里的 font-size < 8 才丢。
 */
function stripTinyText(svg: string, scale: number): string {
  return svg.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, (m) => {
    const f = /font-size="([\d.]+)"/.exec(m);
    const fs = f ? Number(f[1]) : 12;
    return fs * scale < 8 ? '' : m;
  });
}

/** 一排 8 根小引脚梳齿（单片机简图用）；up=朝上，否则朝下 */
function PinComb({ x0, up }: { x0: number; up: boolean }) {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => {
        const x = x0 + i * 5.2;
        return <line key={`${up ? 't' : 'b'}${x}`} x1={x} y1={up ? 26 : 60} x2={x} y2={up ? 19 : 67} stroke="#333" strokeWidth={1.6} />;
      })}
    </>
  );
}

/**
 * 单片机的横放简图：原图 140×400 缩到 96×72 只有 0.18 倍，字变 1.4px、线变 0.25px，必须重画。
 * 画成横放的芯片：上边两梳 = 左侧的 P1/P3 口，下边两梳 = 右侧的 P0/P2 口，右下三根 = EA/VCC/GND；
 * 标注实物尺寸，具体引脚在悬停浮层里看。
 */
function McuThumb() {
  return (
    <svg width={92} height={66} viewBox="0 0 120 86" aria-hidden>
      {/* Q08 F3：缩略图里只留不叠的标注。原来顶上的实物尺寸行、芯片名下面的副标题叠着名字、
          右下的电源标注压住引脚名，都去掉——这些悬停浮层里都有，卡片下方也写着名字 */}
      <text x={32} y={19} fontSize={9} fill="#333" textAnchor="middle">
        P1.0~7
      </text>
      <text x={80} y={19} fontSize={9} fill="#333" textAnchor="middle">
        P3.0~7
      </text>
      <PinComb x0={14} up />
      <PinComb x0={62} up />
      <rect x={8} y={26} width={104} height={34} rx={4} fill="#f2e8c9" stroke="#333" strokeWidth={1.5} />
      <circle cx={15} cy={33} r={2.2} fill="#333" />
      <text x={60} y={47} fontSize={10} fontWeight={700} fill="#333" textAnchor="middle">
        STC89C52RC
      </text>
      <PinComb x0={14} up={false} />
      <PinComb x0={62} up={false} />
      {[102, 106, 110].map((x) => (
        <line key={x} x1={x} y1={60} x2={x} y2={67} stroke="#333" strokeWidth={1.6} />
      ))}
      <text x={32} y={79} fontSize={9} fill="#333" textAnchor="middle">
        P0.0~7
      </text>
      <text x={80} y={79} fontSize={9} fill="#333" textAnchor="middle">
        P2.0~7
      </text>
    </svg>
  );
}

const Thumb = memo(function Thumb({ def }: { def: PartDef }) {
  if (def.type === 'stc89c52rc') return <McuThumb />;
  const inst: PartInst = { id: 'thumb', type: def.type, x: 0, y: 0, props: { ...def.defaultProps } };
  const vw = def.size.w + PAD;
  const vh = def.size.h + PAD;
  const scale = Math.min(THUMB_W / vw, THUMB_H / vh);
  const preview = PREVIEW_STATES[def.type];
  const lit = def.svgState && preview ? def.svgState(inst, preview) : '';
  return (
    <svg width={Math.round(vw * scale)} height={Math.round(vh * scale)} viewBox={`${-PAD / 2} ${-PAD / 2} ${vw} ${vh}`} aria-hidden>
      <g dangerouslySetInnerHTML={{ __html: stripTinyText(boostStrokes(def.svg(inst), scale), scale) + lit }} />
    </svg>
  );
});

// ───────────────────────── 悬停浮层 ─────────────────────────

interface TipState {
  def: PartDef;
  x: number;
  y: number;
}
/** 属性的一行说明：默认值 + 可选项 + 帮助 */
function propSummary(def: PartDef, pd: PropDef): string {
  const v = def.defaultProps[pd.key];
  let s: string;
  if (pd.type === 'select') {
    const labels = (pd.options ?? []).map((o) => o.label);
    const cur = (pd.options ?? []).find((o) => String(o.value) === String(v))?.label;
    s = `${labels.join(' / ')}，默认 ${cur ?? String(v ?? '—')}`;
  } else if (pd.type === 'check') {
    s = v ? '默认开' : '默认关';
  } else {
    s = `默认 ${String(v ?? '—')}${pd.unit ?? ''}`;
  }
  return pd.help ? `${s}（${pd.help}）` : s;
}

function PartTooltip({ tip, pinned }: { tip: TipState; pinned: boolean }) {
  const def = tip.def;
  return (
    <div id="plib-tip" className="plib-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
      <div className="plib-tip-head">
        <b>{def.name}</b>
        <code className="plib-tip-type">{def.type}</code>
      </div>
      <p className="plib-tip-desc">{def.description}</p>
      <div className="plib-tip-sec">引脚（{def.pins.length} 个）</div>
      <ul className="plib-tip-pins">
        {def.pins.map((p) => (
          <li key={p.name}>
            <code>{p.label || p.name}</code>
            <span>{p.description ?? `${PIN_KIND_NAMES[p.kind] ?? p.kind}脚`}</span>
          </li>
        ))}
      </ul>
      {def.propDefs.length > 0 && (
        <>
          <div className="plib-tip-sec">可调属性</div>
          <ul className="plib-tip-props">
            {def.propDefs.map((pd) => (
              <li key={pd.key}>
                <span>{pd.label}</span>
                <em>{propSummary(def, pd)}</em>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="plib-tip-foot">
        {pinned ? '介绍会留到你点别处。想用它，按住左边这张卡片拖到右边的画布上。' : '按住这张卡片拖到画布上，就添进电路了（点一下可以让这张介绍一直留着）'}
      </div>
    </div>
  );
}

// ───────────────────────── 元件库面板 ─────────────────────────

export function PartsLibrary() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<PartCategory | 'all'>('all');
  const [tip, setTip] = useState<TipState | null>(null);
  // 左键点过的那张卡片的介绍：鼠标移开后也留着；点别处、再点一次这张卡、按 Esc、列表滚动时收起
  const [pinned, setPinned] = useState<TipState | null>(null);
  const parts = useMemo(() => listParts(), []);
  const needle = q.trim().toLowerCase();
  const searching = needle.length > 0;

  useEffect(() => {
    if (!pinned) return undefined;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.plib, .plib-tip')) return; // 点在元件库或介绍卡自己身上：不算“点别处”
      setPinned(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPinned(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [pinned]);

  const groups = useMemo(() => {
    const hit = (d: PartDef) =>
      !searching ||
      d.name.toLowerCase().includes(needle) ||
      d.type.toLowerCase().includes(needle) ||
      d.description.toLowerCase().includes(needle) ||
      d.pins.some((p) => p.name.toLowerCase().includes(needle) || p.label.toLowerCase().includes(needle));
    const byCat = new Map<PartCategory, PartDef[]>();
    for (const p of parts) {
      if (!hit(p)) continue;
      // 搜索时在全部分类里找；没有搜索词才按选中的分类筛
      if (!searching && cat !== 'all' && p.category !== cat) continue;
      byCat.set(p.category, [...(byCat.get(p.category) ?? []), p]);
    }
    return CATEGORY_ORDER.filter((c) => byCat.has(c)).map((c) => [c, byCat.get(c)!] as const);
  }, [parts, needle, searching, cat]);

  const showTip = (def: PartDef, el: HTMLElement) => setTip(tipAt(def, el));
  // 正在显示的介绍：鼠标正停在哪张卡上就显示哪张；没停在卡片上时，显示左键点开的那张
  const shown = tip ?? pinned;

  return (
    <section className="panel lib plib" aria-label="元件库">
      <div className="plib-head">
        <span className="panel-title">元件库</span>
        <input
          className="input plib-search"
          type="search"
          placeholder="搜名称 / 类型 / 引脚，如 P1.0"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          title="搜索时会在全部分类里找"
        />
        <div className="plib-tabs" role="group" aria-label="按分类筛选">
          <button type="button" className="plib-tab" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
            全部
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button key={c} type="button" className="plib-tab" aria-pressed={cat === c} onClick={() => setCat(c)}>
              {CATEGORY_NAMES[c]}
            </button>
          ))}
        </div>
      </div>
      <div
        className="plib-list"
        onScroll={() => {
          // 列表一滚，卡片和它的介绍卡就对不上了，都收起来
          setTip(null);
          setPinned(null);
        }}
      >
        {groups.length === 0 && <div className="dim plib-empty">没找到这个元件，换个词或清掉搜索试试</div>}
        {groups.map(([c, list]) => (
          <div key={c} className="plib-group">
            {(groups.length > 1 || searching) && <div className="plib-cat">{CATEGORY_NAMES[c]}</div>}
            <div className="plib-grid">
              {list.map((def) => (
                <button
                  key={def.type}
                  type="button"
                  className="plib-card"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-sncc-part', def.type);
                    e.dataTransfer.effectAllowed = 'copy';
                    setTip(null);
                  }}
                  // 左键点一下 = 看介绍（不添加元件）；添加只有“拖到画布上”这一条路
                  onClick={(e) => {
                    const el = e.currentTarget;
                    setPinned((cur) => (cur?.def === def ? null : tipAt(def, el)));
                  }}
                  aria-describedby={shown?.def === def ? 'plib-tip' : undefined}
                  onMouseEnter={(e) => showTip(def, e.currentTarget)}
                  onMouseLeave={() => setTip(null)}
                  onFocus={(e) => showTip(def, e.currentTarget)}
                  onBlur={() => setTip(null)}
                  aria-label={`${def.name}，${def.description}。点一下看介绍，按住拖到画布上添加`}
                >
                  <span className="plib-thumb">
                    <Thumb def={def} />
                  </span>
                  <span className="plib-name">{def.name}</span>
                  <span className="plib-desc">{def.description}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {shown && createPortal(<PartTooltip tip={shown} pinned={shown === pinned} />, document.body)}
    </section>
  );
}
