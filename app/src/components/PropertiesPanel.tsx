/**
 * 左侧「元件参数」面板：选中元件后按卡片显示——
 * 元件（标号 + 一句说明）、参数（可调参数，超范围行内报错）、引脚（接到哪个网络 + 实时电压电流）、
 * 运行情况（一句话概括），底部是删除按钮。多选时给数量和批量转方向 / 翻转 / 删除；什么都不选时显示画布概况。
 *
 * 性能：外层只订阅低频的 appStore（选中、工程）；每帧刷新的运行态只在引脚表、运行情况
 * 这两张卡的子组件里订阅（useSyncExternalStore 只让调用它的组件重渲染），
 * 这样仿真跑着的时候输入框不会跟着每帧重渲染、也不会丢焦点。
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { JUNCTION_TYPE, type PartDef, type PartInst, type PinState, type PropDef } from '@sncc/circuit';
import { deleteSelection, flipParts, partLabel, rotateParts, setPartLabel, setPartProps, setWireVia } from '../actions';
import { computeNets, defOf, pinKey, type Nets, type Net } from '../circuitUtil';
import { useApp, useSim } from '../store';
import { wiringWarnings } from '../wiring';
import './propertiesPanel.css';

// ───────────────────────── 格式化小工具 ─────────────────────────

function fmtVolt(v: number | undefined | null): string {
  if (v == null || !Number.isFinite(v)) return '浮空';
  return `${v.toFixed(2)} V`;
}

function fmtMa(v: number | undefined | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) < 0.005) return '0.00 mA';
  return `${v.toFixed(2)} mA`;
}

/** 频率 / 晶振：能上 MHz 就上 MHz，去尾零（11059200 → 11.0592 MHz，2700 → 2.7 kHz） */
function fmtHz(hz: number): string {
  if (hz >= 1e6) return `${trimNum(hz / 1e6)} MHz`;
  if (hz >= 1e3) return `${trimNum(hz / 1e3)} kHz`;
  return `${hz} Hz`;
}

/** 数字按 12 位有效数字归一，消掉 2.1+0.1 之类的浮点尾巴 */
function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '';
  return String(Number(v.toPrecision(12)));
}

function trimNum(v: number): string {
  return String(Math.round(v * 10000) / 10000);
}

function clamp(v: number, min?: number, max?: number): number {
  if (min != null && v < min) return min;
  if (max != null && v > max) return max;
  return v;
}

function bitCount(b: number): number {
  let x = b & 0xff;
  let n = 0;
  while (x) {
    n += x & 1;
    x >>= 1;
  }
  return n;
}

/** 网络的人话名字：电源符号用 VCC / GND，没接线的说「没接」，其余按顺序叫「网络 1」…… */
function netName(net: Net): string {
  if (net.power === 'vcc') return 'VCC';
  if (net.power === 'gnd') return 'GND';
  if (net.pins.length <= 1) return '没接';
  return `网络 ${net.id + 1}`;
}

// ───────────────────────── 数码管段码 → 字符 ─────────────────────────

// 位序和引擎的 SEG_NAMES 一致：bit0~6 = A B C D E F G
const SEG_CHARS: Array<[string, number]> = [
  ['0', 0b00111111], ['1', 0b00000110], ['2', 0b01011011], ['3', 0b01001111],
  ['4', 0b01100110], ['5', 0b01101101], ['6', 0b01111101], ['7', 0b00000111],
  ['8', 0b01111111], ['9', 0b01101111], ['A', 0b01110111], ['b', 0b01111100],
  ['C', 0b00111001], ['d', 0b01011110], ['E', 0b01111001], ['F', 0b01110001],
];

function segMask(segments?: boolean[]): number {
  let m = 0;
  for (let i = 0; i < 7; i++) if (segments?.[i]) m |= 1 << i;
  return m;
}

/** 认得出的字符（0~9AbCdEF），认不出返回 null */
function segChar(segments?: boolean[]): string | null {
  const m = segMask(segments);
  if (!m) return null;
  return SEG_CHARS.find(([, mask]) => mask === m)?.[0] ?? null;
}

function litSegNames(segments?: boolean[]): string {
  return ['A', 'B', 'C', 'D', 'E', 'F', 'G'].filter((_, i) => segments?.[i]).join(' ');
}

// ───────────────────────── 运行情况：23 种元件各一句概括 ─────────────────────────

type RunLevel = 'on' | 'off' | 'warn' | 'err';

function summarize(type: string, view: unknown, pins?: Record<string, PinState>): { text: string; level: RunLevel } {
  const v = (view ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'stc89c52rc': {
      const latch = (v.latch as number[] | undefined) ?? [];
      const hex = (x: number | undefined) => (x == null ? '--' : (x & 0xff).toString(16).toUpperCase().padStart(2, '0'));
      return {
        text: `P0~P3 口锁存值 ${hex(latch[0])} ${hex(latch[1])} ${hex(latch[2])} ${hex(latch[3])}（十六进制）`,
        level: 'on',
      };
    }
    case 'vcc':
      return { text: `输出 ${fmtVolt(Number(v.voltage))}，电路取用 ${fmtMa(Number(v.currentMa))}`, level: 'on' };
    case 'gnd':
      return { text: '参考地（0V）', level: 'off' };
    case 'resistor': {
      const ma = Number(v.currentMa ?? 0);
      const volts = Number(v.volts);
      return {
        text: `流过 ${fmtMa(ma)}，压降 ${Number.isFinite(volts) ? fmtVolt(volts) : '—'}`,
        level: Math.abs(ma) >= 0.005 ? 'on' : 'off',
      };
    }
    case 'pot': {
      const ratio = Number(v.ratio ?? 0);
      const wv = pins?.w?.voltage;
      const wtxt = wv != null && Number.isFinite(wv) ? `，w 脚 ${fmtVolt(wv)}` : '';
      return { text: `滑片在 ${Math.round(ratio * 100)}%${wtxt}`, level: 'off' };
    }
    case 'led': {
      if (v.burnt === true) return { text: '烧了：电流过大，复位仿真后恢复', level: 'err' };
      if (v.on === true) return { text: `亮着，电流 ${fmtMa(Number(v.current))}`, level: 'on' };
      return { text: '不亮', level: 'off' };
    }
    case 'npn':
    case 'pnp': {
      const mode = String(v.mode ?? 'off');
      const text = mode === 'sat' ? '饱和导通（当开关全开）' : mode === 'active' ? '放大导通' : '截止（没导通）';
      return { text, level: mode === 'off' ? 'off' : 'on' };
    }
    case 'sevenseg1': {
      const segs = v.segments as boolean[] | undefined;
      const ch = segChar(segs);
      if (ch) return { text: `显示 ${ch}${segs?.[7] ? '（含小数点）' : ''}`, level: 'on' };
      const lit = litSegNames(segs);
      return lit ? { text: `亮着段：${lit}`, level: 'on' } : { text: '没亮', level: 'off' };
    }
    case 'sevenseg4': {
      const digitSegs = (v.digitSegments as boolean[][] | undefined) ?? [];
      const joined = [0, 1, 2, 3].map((d) => segChar(digitSegs[d]) ?? '·').join('');
      return joined === '····' ? { text: '四位都没亮', level: 'off' } : { text: `显示 ${joined}`, level: 'on' };
    }
    case 'lcd1602': {
      const lines = (v.lines as string[] | undefined) ?? ['', ''];
      if (v.powered === false) return { text: '还没通电（查 VDD / VSS 接线）', level: 'warn' };
      if (v.blank === true) return { text: '屏幕不显示（查对比度脚 v0 或显示开关）', level: 'warn' };
      const t1 = (lines[0] ?? '').trim();
      const t2 = (lines[1] ?? '').trim();
      if (!t1 && !t2) return { text: '屏幕是空的', level: 'off' };
      return { text: `第1行「${t1 || '空'}」第2行「${t2 || '空'}」`, level: 'on' };
    }
    case 'matrix8x8': {
      const rows = (v.rows as number[] | undefined) ?? [];
      const n = rows.reduce((sum, b) => sum + bitCount(b), 0);
      return n ? { text: `亮着 ${n} 个点`, level: 'on' } : { text: '全暗', level: 'off' };
    }
    case 'button':
      return v.closed === true ? { text: '按着', level: 'on' } : { text: '松开', level: 'off' };
    case 'sw3':
      return { text: (v as { pos?: number }).pos === 1 ? '拨在 2-3' : '拨在 1-2', level: 'off' };
    case 'dip4': {
      const pos = (v.positions as boolean[] | undefined) ?? [];
      const on = pos.map((p, i) => (p ? i + 1 : 0)).filter(Boolean);
      return on.length ? { text: `ON：第 ${on.join('、')} 位`, level: 'on' } : { text: '四位全 OFF', level: 'off' };
    }
    case 'keypad4x4': {
      const pressed = (v.pressed as string[] | undefined) ?? [];
      return pressed.length ? { text: `按着：${pressed.join('、')}`, level: 'on' } : { text: '没有键被按住', level: 'off' };
    }
    case 'buzzer_active':
    case 'buzzer_passive': {
      if (v.on !== true) return { text: '没响', level: 'off' };
      return { text: `响着，${fmtHz(Number(v.frequency ?? 0))}`, level: 'on' };
    }
    case 'dcmotor': {
      const speed = Number(v.speed ?? 0);
      if (Math.abs(speed) < 0.005) return { text: '停着', level: 'off' };
      return { text: `${speed > 0 ? '正转' : '反转'} · 全速的 ${Math.round(Math.abs(speed) * 100)}%`, level: 'on' };
    }
    case 'servo': {
      const angle = Number(v.angle ?? 0);
      const target = Number(v.targetAngle ?? angle);
      return Math.abs(angle - target) < 0.5
        ? { text: `停在 ${fmtNum(angle)}°`, level: 'off' }
        : { text: `转到 ${fmtNum(angle)}°（目标 ${fmtNum(target)}°）`, level: 'on' };
    }
    case 'stepper28byj48': {
      const angle = Number(v.angle ?? 0);
      const mod = ((angle % 360) + 360) % 360;
      return { text: `转轴在 ${fmtNum(mod)}°`, level: 'off' };
    }
    case 'hc595': {
      const outs = (v.outputs as boolean[] | undefined) ?? [];
      const high = outs.map((o, i) => (o ? `Q${i}` : '')).filter(Boolean);
      return high.length
        ? { text: `输出高电平：${high.join(' ')}`, level: 'on' }
        : { text: '八个输出都是低电平', level: 'off' };
    }
    case 'uart': {
      const baud = Number(v.baud ?? 0);
      return baud > 0
        ? { text: `波特率 ${baud}，串口已连通`, level: 'on' }
        : { text: '还没测到波特率（让单片机先发一次数据）', level: 'warn' };
    }
    default:
      return { text: '—', level: 'off' };
  }
}

// ───────────────────────── 子组件 ─────────────────────────

/** 一张小卡片：细标题 + 内容 */
function Card({ title, extra, children }: { title: string; extra?: string; children: ReactNode }) {
  return (
    <section className="pp-card">
      <div className="pp-head">
        <span className="pp-card-title">{title}</span>
        {extra != null && <span className="pp-extra">{extra}</span>}
      </div>
      {children}
    </section>
  );
}

/** 标号输入框：编辑期间本地打字不打断，失焦 / 回车落库；清空则回到自动编号 */
function LabelInput({ partId, value }: { partId: string; value: string }) {
  const [text, setText] = useState(value);
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setText(value);
  }, [value]);
  return (
    <input
      className="input"
      value={text}
      aria-label="元件标号（会显示在画布上）"
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.trim()) setPartLabel(partId, e.target.value);
      }}
      onBlur={() => {
        focusedRef.current = false;
        setPartLabel(partId, text); // 空白会被 setPartLabel 落成「用自动编号」
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** 数字参数：本地打字，超出范围行内红字且不提交；Enter / 失焦提交；上下方向键按步进微调 */
const NumberField = memo(function NumberField({
  pd,
  value,
  partId,
  propKey,
}: {
  pd: PropDef;
  value: number;
  partId: string;
  propKey: string;
}) {
  const [text, setText] = useState(() => fmtNum(value));
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setText(fmtNum(value));
  }, [value]);

  const parsed = Number(text.trim());
  const empty = text.trim() === '';
  const notNum = !empty && !Number.isFinite(parsed);
  const tooSmall = Number.isFinite(parsed) && pd.min != null && parsed < pd.min;
  const tooBig = Number.isFinite(parsed) && pd.max != null && parsed > pd.max;
  const invalid = empty || notNum || tooSmall || tooBig;
  const err = empty || notNum ? '请输入数字' : tooSmall ? `最小 ${fmtNum(pd.min ?? 0)}` : `最大 ${fmtNum(pd.max ?? 0)}`;

  const commit = (): boolean => {
    if (invalid) return false;
    setPartProps(partId, { [propKey]: parsed });
    return true;
  };

  return (
    <>
      <span className="unit">
        <input
          className={`input pp-num${invalid ? ' pp-num-bad' : ''}`}
          type="text"
          inputMode="decimal"
          value={text}
          aria-label={pd.label}
          aria-invalid={invalid || undefined}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            focusedRef.current = false;
            if (!commit()) setText(fmtNum(value)); // 提交不了就回到原值
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              setText(fmtNum(value));
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const step = pd.step ?? 1;
              const base = Number.isFinite(parsed) ? parsed : value;
              const next = clamp(base + (e.key === 'ArrowUp' ? step : -step), pd.min, pd.max);
              setText(fmtNum(next));
              setPartProps(partId, { [propKey]: next }); // 微调是完整的一次改动，立刻生效
            }
          }}
        />
        {pd.unit && <i>{pd.unit}</i>}
      </span>
      {invalid && <div className="pp-err">{err}</div>}
    </>
  );
});

/** 一行参数：按类型给控件；悬停整行有 help 提示，help 同时以灰色小字显示 */
function PropRow({ pd, props, partId }: { pd: PropDef; props: Record<string, string | number | boolean>; partId: string }) {
  return (
    <div className="pp-prop" title={pd.help || undefined}>
      <label className="kv">
        <span>{pd.label}</span>
        {pd.type === 'select' ? (
          <select
            className="input"
            value={props[pd.key] != null ? String(props[pd.key]) : pd.options?.length ? String(pd.options[0].value) : ''}
            onChange={(e) => setPartProps(partId, { [pd.key]: e.target.value })}
          >
            {pd.options?.map((o) => (
              <option key={String(o.value)} value={String(o.value)}>
                {o.label}
              </option>
            ))}
          </select>
        ) : pd.type === 'check' ? (
          <input
            type="checkbox"
            className="pp-check"
            checked={props[pd.key] === true || props[pd.key] === 'true'}
            onChange={(e) => setPartProps(partId, { [pd.key]: e.target.checked })}
          />
        ) : pd.type === 'number' ? (
          <NumberField pd={pd} value={Number(props[pd.key] ?? 0)} partId={partId} propKey={pd.key} />
        ) : (
          <input
            className="input"
            value={String(props[pd.key] ?? '')}
            onChange={(e) => setPartProps(partId, { [pd.key]: e.target.value })}
          />
        )}
      </label>
      {pd.help && <div className="pp-help">{pd.help}</div>}
    </div>
  );
}

/** 引脚表：每帧只重渲染这里（电压 / 电平 / 电流随仿真刷新），网络归属只在电路变化时变 */
const PinTable = memo(function PinTable({ inst, def, nets }: { inst: PartInst; def: PartDef; nets: Nets }) {
  const frame = useSim();
  const st = frame.parts[inst.id];
  return (
    <table className="pin-table">
      <thead>
        <tr>
          <th>引脚</th>
          <th>接到</th>
          <th>电压</th>
          <th>电平</th>
          <th>电流</th>
        </tr>
      </thead>
      <tbody>
        {def.pins.map((pin) => {
          const netId = nets.netOf.get(pinKey({ part: inst.id, pin: pin.name }));
          const net = netId != null ? nets.nets[netId] : undefined;
          const p = st?.pins?.[pin.name];
          return (
            <tr key={pin.name} title={pin.description || undefined}>
              <td className="pp-pin-name">{pin.label || pin.name}</td>
              <td className="pp-pin-net">{net ? netName(net) : '—'}</td>
              <td>{p ? fmtVolt(p.voltage) : '—'}</td>
              <td className={p?.logic === 1 ? 'hi' : p?.logic === 0 ? 'lo' : undefined}>
                {p ? (p.logic === 'Z' ? '浮空' : String(p.logic)) : '—'}
              </td>
              <td>{p ? fmtMa(p.current) : '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});

/** 运行情况：一行概括 + 状态圆点。没在运行（还没有这个元件的运行态）给一句提示 */
const RunCard = memo(function RunCard({ inst }: { inst: PartInst }) {
  const frame = useSim();
  const st = frame.parts[inst.id];
  if (!st) return <div className="pp-idle">编译并运行后，这里显示它的实时状态。</div>;
  const s = summarize(inst.type, st.view, st.pins);
  return (
    <div className={`pp-run pp-run-${s.level}`}>
      <span className="pp-dot" aria-hidden="true" />
      <span>{s.text}</span>
    </div>
  );
});

// ───────────────────────── 面板本体 ─────────────────────────

export function PropertiesPanel() {
  const selected = useApp((s) => s.selected);
  const selectedWire = useApp((s) => s.selectedWire);
  const doc = useApp((s) => s.project.circuit);
  const clockHz = useApp((s) => s.project.clockHz);
  const model = useApp((s) => s.project.model);
  const nets = useMemo(() => computeNets(doc), [doc]);
  /** 连线体检（app/src/wiring）：画布上发红光的元件 / 导线，在这个面板里写清楚为什么 */
  const wiringWarns = useMemo(() => wiringWarnings(doc), [doc]);

  // 选中了一根连线：两端是谁 + 删除
  if (selectedWire) {
    const w = doc.wires.find((x) => x.id === selectedWire);
    const nameOf = (r: { part: string; pin: string }) => {
      const p = doc.parts.find((x) => x.id === r.part);
      const pin = p ? defOf(p)?.pins.find((x) => x.name === r.pin) : null;
      // 接线点不是元件、没有编号：直接写「接点」，别拼成「· 接点」
      if (p?.type === JUNCTION_TYPE) return pin?.label ?? '接点';
      return `${p ? partLabel(p, doc) : '?'} · ${pin?.label ?? r.pin}`;
    };
    return (
      <div className="panel props">
        <div className="panel-title">连线</div>
        <div className="props-body">
          <Card title="选中的连线">
            {w ? (
              <>
                <div className="kv">
                  <span>从</span>
                  <b className="pp-wire-end">{nameOf(w.a)}</b>
                </div>
                <div className="kv">
                  <span>到</span>
                  <b className="pp-wire-end">{nameOf(w.b)}</b>
                </div>
                {wiringWarns
                  .filter((x) => x.wireId === w.id)
                  .map((x, i) => (
                    <p key={i} className="pp-warn">
                      {x.message}
                    </p>
                  ))}
                <p className="desc">在画布上拖这根线上的小方块调整走线，双击线的中段加一个拐点。</p>
              </>
            ) : (
              <p className="desc">这根线刚刚被删掉了。</p>
            )}
          </Card>
        </div>
        <div className="pp-foot">
          {w?.via?.length ? (
            <button className="btn sm" onClick={() => setWireVia(w.id, null)}>
              恢复自动走线
            </button>
          ) : null}
          <button className="btn danger sm" onClick={deleteSelection}>
            删除这根线（Delete）
          </button>
        </div>
      </div>
    );
  }

  // 什么都没选：画布 / 工程概况（晶振频率、模式只在顶栏改，这里只展示）。
  // props-idle：空态只有几张只读卡，收短面板把高度让给上面的元件库（L1 布局：矮屏上这两行
  // 顶栏下拉里本来就有，收起来不丢信息；尺寸规则在 propertiesPanel.css）
  if (selected.length === 0) {
    return (
      <div className="panel props props-idle">
        <div className="panel-title">元件参数</div>
        <div className="props-body">
          <Card title="画布信息">
            <div className="kv">
              <span>元件</span>
              <b>{doc.parts.filter((p) => p.type !== JUNCTION_TYPE).length} 个</b>
            </div>
            <div className="kv">
              <span>连线</span>
              <b>{doc.wires.length} 根</b>
            </div>
            <div className="kv pp-idle-extra">
              <span>晶振频率</span>
              <b>{fmtHz(clockHz)}</b>
            </div>
            <div className="kv pp-idle-extra">
              <span>存储模式</span>
              <b>{model === 'large' ? 'large（带片外 RAM）' : 'small（仅片内 RAM）'}</b>
            </div>
          </Card>
          <p className="desc pp-idle-hint">在画布上点一个元件，这里会显示它的参数、引脚和实时状态。元件从左边库里拖进来。</p>
        </div>
      </div>
    );
  }

  // 多选：数量 + 批量转方向 / 翻转 / 删除。转 / 翻走 actions 的 rotateParts / flipParts（本来就收一组编号，
  // 一次 applyCircuit = 一步撤销），每个元件各自绕自己的中心原地转 / 翻，连着的线自动跟上。
  // 接线点不是元件：不跟着转 / 翻（flipParts 对它没有类型把关，会把 flip 字段写进接线点存盘），
  // 调用前滤掉——选中的全是接线点（框住了线的交叉处）时这三个按钮也不出。
  if (selected.length > 1) {
    const partIds = selected.filter((id) => {
      const p = doc.parts.find((q) => q.id === id);
      return p != null && p.type !== JUNCTION_TYPE;
    });
    return (
      <div className="panel props">
        <div className="panel-title">元件参数</div>
        <div className="props-body">
          <Card title="多选">
            <p className="pp-multi">选中了 {selected.length} 个元件</p>
            {partIds.length > 0 && (
              <div className="pp-flip">
                <button
                  className="btn sm"
                  onClick={() => rotateParts(partIds, -1)}
                  title="逆时针转 90°，选中的这几个元件各自绕自己的中心原地转（快捷键：选中后按空格，Shift+空格 顺时针），连着的线自动跟上"
                >
                  转方向
                </button>
                <button className="btn sm" onClick={() => flipParts(partIds, 'h')} title="左右镜像一下这几个元件（快捷键 X），连在引脚上的线会跟着挪到新的引脚位置">
                  左右翻转
                </button>
                <button className="btn sm" onClick={() => flipParts(partIds, 'v')} title="上下镜像一下这几个元件（快捷键 Y）">
                  上下翻转
                </button>
              </div>
            )}
            <p className="desc">可以一起拖动、转向、翻转、删除。改标号这类参数要先只选一个。</p>
          </Card>
        </div>
        <div className="pp-foot">
          <button className="btn danger sm" onClick={deleteSelection}>
            全部删除（Delete）
          </button>
        </div>
      </div>
    );
  }

  // 单选：元件 / 参数 / 引脚 / 运行情况 四张卡
  const inst = doc.parts.find((p) => p.id === selected[0]);
  const def = inst ? defOf(inst) : undefined;
  if (!inst || !def) return null;
  // 接线点不是元件：不给标号 / 参数 / 引脚表，只说清楚它是什么、接了几根线
  if (inst.type === JUNCTION_TYPE) {
    const wireCount = doc.wires.filter((w) => w.a.part === inst.id || w.b.part === inst.id).length;
    return (
      <div className="panel props">
        <div className="panel-title">接线点</div>
        <div className="props-body">
          <Card title="接线点">
            <div className="kv">
              <span>接到这里的导线</span>
              <b>{wireCount} 根</b>
            </div>
            <p className="desc">接线点不是元件，它把接到这里的几根导线连成同一个网络。把线头松在一根导线中间，就会生成一个接线点（T 形分支）。删掉它时，接在上面的导线一起删掉。</p>
          </Card>
        </div>
        <div className="pp-foot">
          <button className="btn danger sm" onClick={deleteSelection}>
            删除接线点（Delete）
          </button>
        </div>
      </div>
    );
  }
  const props = inst.props ?? {};
  // 这个元件被连线体检点名了（画布上发着红光）：排在最前面，先看到为什么
  const partWarns = wiringWarns.filter((w) => w.partId === inst.id);

  return (
    <div className="panel props">
      <div className="panel-title props-title">
        {def.name}
        <span className="pp-typedim">{def.type}</span>
      </div>
      <div className="props-body">
        {partWarns.length > 0 && (
          <Card title="连线问题">
            {partWarns.map((w, i) => (
              <p key={i} className="pp-warn">
                {w.message}
              </p>
            ))}
          </Card>
        )}
        <Card title="元件">
          <label className="kv">
            <span>标号</span>
            <LabelInput partId={inst.id} value={inst.label ?? partLabel(inst, doc)} />
          </label>
          <div className="pp-flip">
            <button className="btn sm" onClick={() => rotateParts([inst.id], -1)} title="逆时针转 90°，横的变竖的（快捷键：选中后按空格，Shift+空格 顺时针），中心原地不动、连着的线自动跟上">
              转方向
            </button>
            <button className="btn sm" onClick={() => flipParts([inst.id], 'h')} title="左右镜像一下这个元件（快捷键 X），连在引脚上的线会跟着挪到新的引脚位置">
              左右翻转
            </button>
            <button className="btn sm" onClick={() => flipParts([inst.id], 'v')} title="上下镜像一下这个元件（快捷键 Y）">
              上下翻转
            </button>
          </div>
          <p className="desc">{def.description}</p>
        </Card>
        {def.propDefs.length > 0 && (
          <Card title="参数">
            {def.propDefs.map((pd) => (
              <PropRow key={pd.key} pd={pd} props={props} partId={inst.id} />
            ))}
          </Card>
        )}
        <Card title="引脚" extra={`${def.pins.length} 个`}>
          <PinTable inst={inst} def={def} nets={nets} />
        </Card>
        <Card title="运行情况">
          <RunCard inst={inst} />
        </Card>
      </div>
      <div className="pp-foot">
        <button className="btn danger sm" onClick={deleteSelection}>
          删除元件（Delete）
        </button>
      </div>
    </div>
  );
}
