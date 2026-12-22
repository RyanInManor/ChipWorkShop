/**
 * 连线辅助的两层覆盖层：挂进画布 SVG 的世界坐标系组（Canvas.tsx 里 data-world="1" 的那个 <g>）。
 * 只读 doc 和 scale，自己不拦任何鼠标事件（pointerEvents="none"），画的东西都在导线 / 元件之上、
 * 引脚之下——挂在 PinsLayer 前面就行（接入清单见 work/WI/summary.md）。
 * 世界坐标里的尺寸一律除以 scale：屏幕上大小恒定，放大缩小时光圈 / 红光不会忽大忽小。
 * 样式在 wiring.css（wr- 前缀，颜色只用 styles.css 的变量），动画只动 opacity（不触发重排），
 * prefers-reduced-motion 时全部关掉。
 */
import { memo, useMemo } from 'react';
import type { CircuitDoc, PinRef } from '@sncc/circuit';
import { defOf, partSize, pathOf, pinKey, pinPositions, wireRoute } from '../circuitUtil';
import { pinHints } from './pinHints';
import { wiringWarnings } from './warnings';
import './wiring.css';

const MIN_SCALE = 0.05;

/**
 * 拖线 / 悬停引脚时给别的引脚画光圈：'ok' 绿圈呼吸、'bad' 红圈快闪、'same' 淡圈不动。
 * from 传 null 就什么都不画（没在拖线时整层不渲染）。
 * 包了 memo（WI2）：拖线预览每帧重渲染画布时，只要 doc / from / scale 没变这层就跳过
 * （from 是 draft.from，同一个对象引用；memo 里 pinHints 也只在 doc / from 变化时才算）。
 */
export const WiringHints = memo(function WiringHints({ doc, from, scale, maxRings = 400 }: { doc: CircuitDoc; from: PinRef | null; scale: number; maxRings?: number }) {
  const hints = useMemo(() => (from ? pinHints(doc, from) : []), [doc, from]);
  if (!from || hints.length === 0) return null;
  const k = 1 / Math.max(MIN_SCALE, scale);
  return (
    <g className="wr-hints" pointerEvents="none">
      {hints.slice(0, maxRings).map((h) => (
        <circle key={pinKey(h.ref)} className={`wr-hint wr-hint-${h.state}`} cx={h.x} cy={h.y} r={9.5 * k} strokeWidth={2 * k} />
      ))}
    </g>
  );
});

/**
 * 连线体检的红光：wiringWarnings 说有问题的元件画一圈红框、有问题的导线沿原线描一条红光带。
 * 一根线 / 一个元件被说了好几件事也只画一处（红框标题栏以后要接「问题清单」再补）。
 */
export function WiringWarningsLayer({ doc, scale }: { doc: CircuitDoc; scale: number }) {
  const k = 1 / Math.max(MIN_SCALE, scale);
  const marks = useMemo(() => {
    const warns = wiringWarnings(doc);
    const partIds = [...new Set(warns.filter((w) => w.partId).map((w) => w.partId!))];
    const wireIds = [...new Set(warns.filter((w) => w.wireId).map((w) => w.wireId!))];
    const boxes = partIds.flatMap((id) => {
      const inst = doc.parts.find((p) => p.id === id);
      const def = inst ? defOf(inst) : undefined;
      if (!inst || !def) return [];
      const ps = partSize(inst, def);
      return [{ id, x: inst.x, y: inst.y, w: ps.w, h: ps.h }];
    });
    const pinMap = new Map<string, { x: number; y: number }>();
    for (const inst of doc.parts) {
      const def = defOf(inst);
      if (!def) continue;
      for (const p of pinPositions(inst, def)) pinMap.set(pinKey({ part: inst.id, pin: p.name }), { x: p.x, y: p.y });
    }
    const paths = wireIds.flatMap((wid) => {
      const w = doc.wires.find((q) => q.id === wid);
      if (!w) return [];
      const pa = pinMap.get(pinKey(w.a));
      const pb = pinMap.get(pinKey(w.b));
      if (!pa || !pb) return [];
      return [{ id: wid, d: pathOf(wireRoute(w, pa, pb)) }];
    });
    return { boxes, paths };
  }, [doc]);
  if (!marks.boxes.length && !marks.paths.length) return null;
  return (
    <g className="wr-warnings" pointerEvents="none">
      {marks.paths.map((p) => (
        <path key={p.id} className="wr-warn-wire" d={p.d} fill="none" strokeWidth={10 * k} />
      ))}
      {marks.boxes.map((b) => (
        <rect key={b.id} className="wr-warn-part" x={b.x - 5 * k} y={b.y - 5 * k} width={b.w + 10 * k} height={b.h + 10 * k} rx={7 * k} strokeWidth={2 * k} />
      ))}
    </g>
  );
}
