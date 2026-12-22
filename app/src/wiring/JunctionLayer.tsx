/**
 * 接线点图层：把 doc 里所有接线点画成一个实心小圆点（和导线结点一个色），选中的加一圈虚线外框。
 *
 * 这是**纯视觉层**（css 里 pointer-events: none）：点它 = 点它底下的引脚热区（选中接线点、
 * 从它拖着连线都走画布原有的引脚通道），所以挂载时放在引脚层（PinsLayer）**下面**。
 * 元件拖动时跟着整体偏移（offsets 画布传进来，和 PartBody 的画法一致）。
 * 本文件不改 Canvas.tsx（那边另一路在改）——挂载由主会话接。
 */
import { memo } from 'react';
import { JUNCTION_TYPE, type CircuitDoc } from '@sncc/circuit';
import { useApp } from '../store';
import './junction.css';

/** 画布拖动元件时的整体偏移（和 Canvas 里 offsets 一个形状） */
interface Offsets {
  dx: number;
  dy: number;
  ids: string[];
}

export const JunctionLayer = memo(function JunctionLayer({ doc, offsets }: { doc: CircuitDoc; offsets?: Offsets }) {
  const selected = useApp((s) => s.selected);
  const junctions = doc.parts.filter((p) => p.type === JUNCTION_TYPE);
  if (!junctions.length) return null;
  return (
    <g className="junction-layer">
      {junctions.map((j) => {
        const o = offsets && offsets.ids.includes(j.id) ? offsets : null;
        const x = j.x + (o ? o.dx : 0);
        const y = j.y + (o ? o.dy : 0);
        const sel = selected.includes(j.id);
        return (
          <g key={j.id} className="junction" transform={`translate(${x} ${y})`} data-part={j.id}>
            {sel && <circle r={9.5} className="junction-sel" />}
            <circle r={4.6} className="junction-dot" />
          </g>
        );
      })}
    </g>
  );
});
