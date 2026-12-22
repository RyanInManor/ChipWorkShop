/**
 * 选中元件后紧挨着它出现的小按钮条：转方向 / 左右翻转 / 上下翻转 / 复制 / 删除。
 * 纯组件——不知道画布的存在：位置由调用方用「窗口坐标」传进来（选区外接框 + 窗口大小），
 * 五个动作也只是回调，画布那边接自己的转方向 / 翻转 / 复制 / 删除。
 *
 * 约定（主会话接画布和写冒烟剧本用）：
 *  - 根节点 .part-toolbar，上面带 data-side="above|below"（贴在选区上边还是下边）
 *  - 按钮 .pt-btn，data-act="rotate | flip-h | flip-v | duplicate | delete"
 *  - 按下鼠标不改变焦点（onMouseDown preventDefault）：画布的键盘焦点（Delete / R / X / Y）不被抢走
 *  - hidden = true 时透明且点不到（元素还在，过渡需要）；count < 1 时整个不渲染
 *  - 浮层挂在 document.body 上（工程规矩：不留在带 overflow:hidden 的面板里）
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { createPortal } from 'react-dom';
import { placeToolbar } from '../partToolbarPlace';
import { IconDuplicate, IconFlipH, IconFlipV, IconRotate, IconTrash } from './icons';
import './partToolbar.css';

export interface PartToolbarProps {
  /** 选区在「窗口」里的外接框（getBoundingClientRect 的结果，CSS 像素）；多选时是所有选中元件的外接框 */
  anchor: { x: number; y: number; w: number; h: number };
  /** 窗口可用范围（左上角是 0,0），一般传 { w: window.innerWidth, h: window.innerHeight } */
  viewport: { w: number; h: number };
  /** 选中了几个元件（≥1）；多选时同样显示这一排 */
  count: number;
  /** 正在拖动元件时藏起来 */
  hidden?: boolean;
  onRotate: () => void;
  onFlipH: () => void;
  onFlipV: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** 按钮条离选区的距离（窗口像素） */
const GAP = 8;
/** CSS 摆出来的确定尺寸：上下内边距 4×2 + 五个 28px 按钮 + 四个 2px 缝 + 边框 1×2。挂载后用 ResizeObserver 实测纠正 */
const ESTIMATED_SIZE = { w: 4 * 2 + 28 * 5 + 2 * 4 + 1 * 2, h: 28 + 4 * 2 + 1 * 2 };

const ACTIONS: Array<{
  act: string;
  title: string;
  icon: (size: number) => JSX.Element;
  run: (p: PartToolbarProps) => void;
}> = [
  { act: 'rotate', title: '转方向（快捷键 空格）', icon: (s) => <IconRotate size={s} />, run: (p) => p.onRotate() },
  { act: 'flip-h', title: '左右翻转（快捷键 X）', icon: (s) => <IconFlipH size={s} />, run: (p) => p.onFlipH() },
  { act: 'flip-v', title: '上下翻转（快捷键 Y）', icon: (s) => <IconFlipV size={s} />, run: (p) => p.onFlipV() },
  { act: 'duplicate', title: '复制', icon: (s) => <IconDuplicate size={s} />, run: (p) => p.onDuplicate() },
  { act: 'delete', title: '删除（快捷键 Delete）', icon: (s) => <IconTrash size={s} />, run: (p) => p.onDelete() },
];

export function PartToolbar(props: PartToolbarProps): JSX.Element | null {
  const { anchor, viewport, count, hidden = false } = props;
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState(ESTIMATED_SIZE);

  // 实测自己的尺寸（万一以后样式改了数字对不上）：只在真的变了的时候 setState，免得每帧重算
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setSize((s) => (Math.abs(s.w - r.width) < 0.5 && Math.abs(s.h - r.height) < 0.5 ? s : { w: r.width, h: r.height }));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (count < 1) return null;

  const { left, top, side } = placeToolbar(anchor, viewport, size, GAP);
  return createPortal(
    <div
      ref={ref}
      className={`part-toolbar${hidden ? ' is-hidden' : ''}`}
      data-side={side}
      style={{ left, top }}
      onMouseDown={(e) => {
        // 按下不改变焦点：画布正拿着键盘焦点（Delete / R / X / Y 直接作用在元件上），点按钮条不能把它弄丢
        e.preventDefault();
      }}
      onDragStart={(e) => e.preventDefault()}
    >
      {ACTIONS.map((a) => (
        <button key={a.act} type="button" className="pt-btn" data-act={a.act} title={a.title} aria-label={a.title} onClick={() => a.run(props)}>
          {a.icon(14)}
        </button>
      ))}
    </div>,
    document.body,
  );
}
