/**
 * 你画我猜 · 同屏模式的画板：鼠标 / 触摸画线，几种颜色和粗细、橡皮、撤销、清空。
 * 用 SVG 折线存每一笔：撤销、橡皮（整段线条擦掉）都好做，放大了边也是光滑的。
 * 板面用纸色（和电路画布同一张「纸」），深浅主题里都成立。
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';

export interface BoardTool {
  color: string;
  width: number;
  eraser: boolean;
}

/** 画板的颜色：墨黑打头，其余是低饱和的常用色（照 DESIGN.md，不刺眼） */
export const BOARD_COLORS = ['#2b2d31', '#d94436', '#e0782e', '#30a46c', '#3272c8', '#7d5ba6'];
export const BOARD_WIDTHS = [
  { px: 3.5, name: '细' },
  { px: 7, name: '中' },
  { px: 14, name: '粗' },
];

interface Stroke {
  id: number;
  pts: Array<[number, number]>;
  color: string;
  width: number;
}

/** 一条历史记录：画了一笔 / 擦掉了哪几笔 / 清空了哪些。撤销靠它倒放 */
type Op = { t: 'draw'; stroke: Stroke } | { t: 'erase'; removed: Stroke[] } | { t: 'clear'; removed: Stroke[] };

const ERASE_RADIUS = 16;

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function DrawBoard({ boardId }: { /** 换一轮换一个值：板子和历史清零 */ boardId: string }) {
  const [tool, setTool] = useState<BoardTool>({ color: BOARD_COLORS[0], width: BOARD_WIDTHS[1].px, eraser: false });
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [ops, setOps] = useState<Op[]>([]);
  const [cur, setCur] = useState<Stroke | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const removedBag = useRef<Stroke[]>([]);
  const nextId = useRef(1);
  const drawing = useRef(false);

  // 板面尺寸取容器实际大小（一次就够；换局由 boardId 重建）
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    setSize({ w: Math.max(320, Math.round(el.clientWidth)), h: Math.max(240, Math.round(el.clientHeight)) });
  }, [boardId]);

  // 换局：清空板子和历史
  useEffect(() => {
    setStrokes([]);
    setOps([]);
    setCur(null);
    removedBag.current = [];
  }, [boardId]);

  const toLocal = (e: RPointerEvent<SVGSVGElement>): [number, number] | null => {
    if (!size) return null;
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * size.w, ((e.clientY - r.top) / r.height) * size.h];
  };

  const eraseAt = (x: number, y: number): void => {
    setStrokes((prev) => {
      const hit = prev.filter((s) => s.pts.some(([px, py]) => dist(px, py, x, y) <= ERASE_RADIUS + s.width / 2));
      if (hit.length === 0) return prev;
      const ids = new Set(hit.map((s) => s.id));
      removedBag.current.push(...hit);
      return prev.filter((s) => !ids.has(s.id));
    });
  };

  const onDown = (e: RPointerEvent<SVGSVGElement>): void => {
    if (!size) return;
    const p = toLocal(e);
    if (!p) return;
    drawing.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 无头环境里可能没有指针捕获：不挡画画 */
    }
    if (tool.eraser) {
      removedBag.current = [];
      eraseAt(p[0], p[1]);
    } else {
      setCur({ id: nextId.current++, pts: [p], color: tool.color, width: tool.width });
    }
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>): void => {
    if (!drawing.current || !size) return;
    const p = toLocal(e);
    if (!p) return;
    if (tool.eraser) {
      eraseAt(p[0], p[1]);
      return;
    }
    setCur((prev) => {
      if (!prev) return prev;
      const last = prev.pts[prev.pts.length - 1];
      if (last && dist(last[0], last[1], p[0], p[1]) < 2.2) return prev;
      return { ...prev, pts: [...prev.pts, p] };
    });
  };

  const onUp = (): void => {
    if (!drawing.current) return;
    drawing.current = false;
    if (cur && cur.pts.length >= 2) {
      const done = cur;
      setStrokes((prev) => [...prev, done]);
      setOps((prev) => [...prev, { t: 'draw', stroke: done }]);
    }
    if (tool.eraser && removedBag.current.length > 0) {
      const removed = removedBag.current;
      setOps((prev) => [...prev, { t: 'erase', removed }]);
    }
    removedBag.current = [];
    setCur(null);
  };

  const undo = (): void => {
    setOps((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      if (last.t === 'draw') setStrokes((s) => s.filter((x) => x.id !== last.stroke.id));
      if (last.t === 'erase') setStrokes((s) => [...s, ...last.removed]);
      if (last.t === 'clear') setStrokes(last.removed);
      return prev.slice(0, -1);
    });
  };

  const clear = (): void => {
    if (strokes.length === 0) return;
    setOps((prev) => [...prev, { t: 'clear', removed: strokes }]);
    setStrokes([]);
  };

  const points = (s: Stroke): string => s.pts.map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(' ');

  return (
    <div className="dg-board" ref={hostRef}>
      {size ? (
        <svg
          className={tool.eraser ? 'dg-board-svg dg-board-erasing' : 'dg-board-svg'}
          viewBox={`0 0 ${size.w} ${size.h}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={onUp}
        >
          {strokes.map((s) => (
            <polyline key={s.id} points={points(s)} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {cur && cur.pts.length > 1 ? (
            <polyline points={points(cur)} fill="none" stroke={cur.color} strokeWidth={cur.width} strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
        </svg>
      ) : null}
      <div className="dg-board-bar">
        <div className="dg-board-colors" role="group" aria-label="颜色">
          {BOARD_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={tool.color === c && !tool.eraser ? 'dg-dot dg-dot-on' : 'dg-dot'}
              style={{ background: c }}
              title="这个颜色"
              aria-label={`换成这个颜色`}
              onClick={() => setTool((t) => ({ ...t, color: c, eraser: false }))}
            />
          ))}
        </div>
        <div className="dg-board-widths" role="group" aria-label="粗细">
          {BOARD_WIDTHS.map((w) => (
            <button
              key={w.name}
              type="button"
              className={tool.width === w.px && !tool.eraser ? 'dg-wdot dg-wdot-on' : 'dg-wdot'}
              title={w.name}
              aria-label={`${w.name}线条`}
              onClick={() => setTool((t) => ({ ...t, width: w.px, eraser: false }))}
            >
              <span className="dg-wdot-inner" style={{ width: 8 + w.px * 1.4, height: 4 + w.px * 0.7 }} />
            </button>
          ))}
        </div>
        <div className="dg-board-actions">
          <button
            type="button"
            className={tool.eraser ? 'dg-tool dg-tool-on' : 'dg-tool'}
            title="把碰到的线条整段擦掉"
            onClick={() => setTool((t) => ({ ...t, eraser: !t.eraser }))}
          >
            橡皮
          </button>
          <button type="button" className="dg-tool" title="撤销上一笔" onClick={undo}>
            撤销
          </button>
          <button type="button" className="dg-tool" title="清空画板" onClick={clear}>
            清空
          </button>
        </div>
      </div>
    </div>
  );
}
