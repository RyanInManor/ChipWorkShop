/**
 * 内联 SVG 图标：16px、线性、1.6px 描边、圆头（见 docs/DESIGN.md）。不用 emoji 当图标。
 */
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const IconSettings = (p: P) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.4" />
    <path d="M8 1.6v1.9M8 12.5v1.9M1.6 8h1.9M12.5 8h1.9M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M3.5 12.5l1.3-1.3M11.2 4.8l1.3-1.3" />
  </Svg>
);

export const IconBack = (p: P) => (
  <Svg {...p}>
    <path d="M9.8 3.6 5.4 8l4.4 4.4" />
  </Svg>
);

export const IconHelp = (p: P) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" />
    <path d="M8 11.9v.1" />
  </Svg>
);

export const IconImage = (p: P) => (
  <Svg {...p}>
    <rect x="2" y="3" width="12" height="10" rx="1.6" />
    <path d="M2 10.6 5.4 7.4l3 2.8 2.2-2 3.4 3" />
    <circle cx="10.6" cy="6" r="1" />
  </Svg>
);

export const IconExit = (p: P) => (
  <Svg {...p}>
    <path d="M6.4 2.8H4a1.2 1.2 0 0 0-1.2 1.2v8A1.2 1.2 0 0 0 4 13.2h2.4" />
    <path d="M10.4 5.2 13.2 8l-2.8 2.8M13 8H6.6" />
  </Svg>
);

/* ── 选中元件的小按钮条用的五个（12~14px、细线，和上面一套画法）── */

/** 转方向（顺时针 90°）：圆弧 + 折线箭头 */
export const IconRotate = (p: P) => (
  <Svg {...p}>
    <path d="M14 8a6 6 0 1 1-6-6c1.7 0 3.3.7 4.5 1.8L14 5.3" />
    <path d="M14 2v3.3h-3.3" />
  </Svg>
);

/** 左右翻转：中缝虚线 + 两片对折的三角 */
export const IconFlipH = (p: P) => (
  <Svg {...p}>
    <path d="M8 2.4v11.2" strokeDasharray="1.6 2.4" />
    <path d="M5.4 5.6v4.8L2.4 8l3-2.4z" />
    <path d="M10.6 5.6v4.8L13.6 8l-3-2.4z" />
  </Svg>
);

/** 上下翻转：同上，转 90° */
export const IconFlipV = (p: P) => (
  <Svg {...p}>
    <path d="M2.4 8h11.2" strokeDasharray="1.6 2.4" />
    <path d="M5.6 5.4h4.8L8 2.4l-2.4 3z" />
    <path d="M5.6 10.6h4.8L8 13.6l-2.4-3z" />
  </Svg>
);

/** 复制：两张叠着的纸 */
export const IconDuplicate = (p: P) => (
  <Svg {...p}>
    <rect x="5.8" y="5.8" width="8.4" height="8.4" rx="1.4" />
    <path d="M3.3 10H2.7a1.4 1.4 0 0 1-1.4-1.4V2.7a1.4 1.4 0 0 1 1.4-1.4h5.9a1.4 1.4 0 0 1 1.4 1.4v.7" />
  </Svg>
);

/** 删除：垃圾桶 */
export const IconTrash = (p: P) => (
  <Svg {...p}>
    <path d="M2.5 4.4h11" />
    <path d="M12.8 4.4v8.9a1.3 1.3 0 0 1-1.3 1.3H4.5a1.3 1.3 0 0 1-1.3-1.3V4.4" />
    <path d="M5.9 4.4V3.1a1.3 1.3 0 0 1 1.3-1.3h1.6a1.3 1.3 0 0 1 1.3 1.3v1.3" />
    <path d="M6.7 6.8v4.4M9.3 6.8v4.4" />
  </Svg>
);
