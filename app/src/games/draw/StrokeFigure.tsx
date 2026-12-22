/**
 * 逐笔画出一个元件：把元件自己的符号图（def.svg 出来的那段 SVG 内层标记）拆成一笔一笔，
 * 按原来的先后顺序用描边动画画出来——像有人在你面前手绘。画的时候：
 *   - 有描边的形状一笔一笔出现（stroke-dasharray / stroke-dashoffset）；
 *   - 纯填色的形状在轮到它的时候「上色」淡入；
 *   - 文字标签（谜底的名字、引脚名……）画的时候先藏着，revealed 之后才浮现——提前露底就猜不了了。
 * 元件定义在 packages/circuit（图稿的唯一来源），这里只做拆笔和播放；测不到的部分由无头截图验。
 */
import { createElement as h, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { PART_DEFS, type PartInst } from '@sncc/circuit';
import { SOLO_DRAW_MS } from './solo';

type FigKind = 'stroke' | 'fade' | 'text';

interface FigItem {
  tag: string;
  attrs: Record<string, string>;
  kind: FigKind;
  /** 描边的长度（浏览器里量的，量不到按 60 算） */
  len: number;
  /** 文字内容（text / tspan 的字，是子节点不是属性） */
  text?: string;
}

interface Scheduled {
  item: FigItem;
  delay: number;
  dur: number;
  /** 有填色的描边：笔走到六成时开始上色 */
  fillDelay: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function attrsOf(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of Array.from(el.attributes)) out[a.name] = a.value;
  if (out['class']) {
    out['className'] = out['class'];
    delete out['class'];
  }
  return out;
}

/** 把 SVG 内层标记按文档顺序拆成一笔一笔（g 只当容器，text 归成「揭晓才出现」，不占画的时间） */
function collect(parent: Element, out: FigItem[]): void {
  for (const el of Array.from(parent.children)) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'text' || tag === 'tspan') {
      out.push({ tag, attrs: attrsOf(el), kind: 'text', len: 0, text: el.textContent ?? '' });
      continue;
    }
    if (tag === 'g' || tag === 'defs' || tag === 'title' || tag === 'desc') {
      collect(el, out);
      continue;
    }
    const attrs = attrsOf(el);
    const stroke = attrs['stroke'];
    const fill = attrs['fill'];
    const hasStroke = !!stroke && stroke !== 'none';
    const hasFill = !!fill && fill !== 'none' && attrs['opacity'] !== '0';
    if (!hasStroke && !hasFill) continue;
    out.push({ tag, attrs, kind: hasStroke ? 'stroke' : 'fade', len: 0 });
  }
}

/** 排时间表：一笔一笔接龙，总时长贴近 drawMs（太长的整图等比压缩，太短的适当放慢） */
function scheduleOf(items: FigItem[], drawMs: number): { list: Scheduled[]; total: number } {
  const drawable = items.filter((it) => it.kind !== 'text');
  const raw = drawable.map((it) => (it.kind === 'fade' ? 170 : Math.min(1000, 120 + it.len * 2.0)));
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  const scale = Math.min(1.6, Math.max(0.45, drawMs / total));
  const list: Scheduled[] = [];
  let cursor = 0;
  for (let i = 0; i < drawable.length; i += 1) {
    const dur = Math.max(80, Math.round(raw[i] * scale));
    if (drawable[i].kind === 'stroke') {
      list.push({ item: drawable[i], delay: cursor, dur, fillDelay: cursor + Math.round(dur * 0.6) });
    } else {
      list.push({ item: drawable[i], delay: cursor, dur, fillDelay: cursor });
    }
    cursor += dur;
  }
  return { list, total: cursor };
}

/** 图里出现的标记都是标准 SVG 形状；style 里除了动画还要塞 --dg-fill / --dg-op 两个自定义属性 */
type FigStyle = CSSProperties & Record<string, string>;

export interface StrokeFigureProps {
  /** 元件类型（packages/circuit 里的 PartDef.id） */
  type: string;
  /** 揭晓了：文字标签浮现（谜底相关的字这时候才出现） */
  revealed?: boolean;
  /** 笔画全部走完（填色也落定）时叫一次 */
  onFinish?: () => void;
  className?: string;
}

export function StrokeFigure({ type, revealed = false, onFinish, className }: StrokeFigureProps) {
  const def = PART_DEFS[type];
  const items = useMemo<FigItem[]>(() => {
    if (!def) return [];
    try {
      const inst: PartInst = { id: 'draw-guess-fig', type, x: 0, y: 0, props: { ...def.defaultProps } };
      const markup = def.svg(inst);
      const doc = new DOMParser().parseFromString(`<svg xmlns="${SVG_NS}">${markup}</svg>`, 'image/svg+xml');
      if (doc.getElementsByTagName('parsererror').length > 0) return [];
      const out: FigItem[] = [];
      collect(doc.documentElement, out);
      return out;
    } catch {
      return [];
    }
  }, [def, type]);

  const [plan, setPlan] = useState<{ list: Scheduled[]; total: number } | null>(null);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  // 量每一笔的长度（要进文档才量得到），量完排时间表。解析不了就没有动画的份：整张图不显示
  useEffect(() => {
    if (items.length === 0) {
      setPlan({ list: [], total: 0 });
      return;
    }
    const holder = document.createElementNS(SVG_NS, 'svg');
    holder.setAttribute('width', '0');
    holder.setAttribute('height', '0');
    holder.setAttribute('style', 'position:absolute;left:-9999px;top:0;overflow:hidden');
    document.body.appendChild(holder);
    const measured = items.map((it) => {
      if (it.kind !== 'stroke') return it;
      let len = 60;
      try {
        const el = document.createElementNS(SVG_NS, it.tag);
        for (const [k, v] of Object.entries(it.attrs)) {
          if (k === 'className') el.setAttribute('class', v);
          else el.setAttribute(k, v);
        }
        holder.appendChild(el);
        const got = (el as SVGGeometryElement).getTotalLength();
        if (Number.isFinite(got) && got > 0) len = got;
      } catch {
        len = 60;
      }
      return { ...it, len };
    });
    setPlan(scheduleOf(measured, SOLO_DRAW_MS));
    holder.remove();
  }, [items]);

  // 画完叫人（填色的淡入也落定了才叫）
  useEffect(() => {
    if (!plan || plan.total === 0) return;
    const t = setTimeout(() => onFinishRef.current?.(), plan.total + 80);
    return () => clearTimeout(t);
  }, [plan]);

  if (!def || !plan) return null;
  const pad = 6;
  const box = `${-pad} ${-pad} ${def.size.w + pad * 2} ${def.size.h + pad * 2}`;

  return (
    <svg className={className ? `dg-fig ${className}` : 'dg-fig'} viewBox={box} role="img" aria-label="一笔一笔画出来的元件">
      {plan.list.map(({ item, delay, dur, fillDelay }, i) => {
        if (item.kind === 'stroke') {
          const dash = `${Math.ceil(item.len) + 2}`;
          const anims = [`dg-draw ${dur}ms linear ${delay}ms forwards`];
          const style: FigStyle = { strokeDasharray: dash, strokeDashoffset: dash };
          if (item.attrs['fill'] && item.attrs['fill'] !== 'none') {
            anims.push(`dg-fillin 240ms linear ${fillDelay}ms forwards`);
            style.fillOpacity = '0';
            style['--dg-fill'] = item.attrs['fill-opacity'] ?? '1';
          }
          style.animation = anims.join(', ');
          return h(item.tag, { key: i, ...item.attrs, style });
        }
        return h(item.tag, {
          key: i,
          ...item.attrs,
          style: { opacity: '0', '--dg-op': item.attrs['opacity'] ?? '1', animation: `dg-opin ${dur}ms ease ${delay}ms forwards` } as FigStyle,
        });
      })}
      {revealed
        ? items
            .filter((it) => it.kind === 'text')
            .map((it, i) =>
              h(
                it.tag,
                {
                  key: `t${i}`,
                  ...it.attrs,
                  style: {
                    '--dg-op': it.attrs['opacity'] ?? '1',
                    animation: 'dg-opin 260ms ease both',
                    animationDelay: `${i * 40}ms`,
                  } as FigStyle,
                },
                it.text,
              ),
            )
        : null}
    </svg>
  );
}
