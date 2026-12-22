/**
 * stage 共用的小图标：16px 线性、描边 1.6、圆头，不用 emoji（照 DESIGN.md 第 6 节）。
 * 只有几笔的装饰性图形；预览假名单用的通用图标也在这里，省得每张假卡片自己画。
 */
import type { ReactNode } from 'react';

export function Glyph({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/* ── 右栏在用的 ── */

/** 换一题 */
export function IconRefresh() {
  return (
    <Glyph>
      <path d="M12.8 6.4A5 5 0 1 0 13 8.6" />
      <path d="M13 3.2v3.2h-3.2" />
    </Glyph>
  );
}

/** 今日知识卡 */
export function IconBulb() {
  return (
    <Glyph size={18}>
      <path d="M8 1.8a4.2 4.2 0 0 1 2.4 7.7c-.5.4-.8.9-.8 1.5h-3.2c0-.6-.3-1.1-.8-1.5A4.2 4.2 0 0 1 8 1.8Z" />
      <path d="M6.6 13.4h2.8" />
    </Glyph>
  );
}

/** AI 资讯：一小段电波 */
export function IconSignal() {
  return (
    <Glyph>
      <path d="M3 9.3a7 7 0 0 1 10 0" />
      <path d="M5.3 11.6a3.8 3.8 0 0 1 5.4 0" />
      <path d="M8 13.9h.01" />
    </Glyph>
  );
}

/** 学习小数据：三根小柱子 */
export function IconChart() {
  return (
    <Glyph>
      <path d="M2.5 13.5h11" />
      <path d="M4.6 13.5V8.2" />
      <path d="M8 13.5V4" />
      <path d="M11.4 13.5V6.4" />
    </Glyph>
  );
}

/** 例程卡片：一块小芯片 */
export function IconChip({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.2" />
      <path d="M6.4 4.2V2.4M9.6 4.2V2.4M6.4 13.6v-1.8M9.6 13.6v-1.8M4.2 6.4H2.4M4.2 9.6H2.4M13.6 6.4h-1.8M13.6 9.6h-1.8" />
    </Glyph>
  );
}

/* ── 预览假名单用的（假卡片点不开真面板，图标随便是哪几笔都行） ── */

export function IconDice() {
  return (
    <Glyph>
      <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.4" />
      <path d="M5.6 5.6h.01M10.4 5.6h.01M8 8h.01M5.6 10.4h.01M10.4 10.4h.01" />
    </Glyph>
  );
}

export function IconSeedling() {
  return (
    <Glyph>
      <path d="M8 13.5V8" />
      <path d="M8 8C8 5.5 6.2 3.6 3.4 3.4 3.6 6 5.5 8 8 8Z" />
      <path d="M8 8c0-2.1 1.6-3.8 4-4-.2 2.3-1.9 4-4 4Z" />
      <path d="M5 13.5h6" />
    </Glyph>
  );
}

export function IconTrophy() {
  return (
    <Glyph>
      <path d="M5 2.8h6v3.4a3 3 0 0 1-6 0Z" />
      <path d="M5 3.8H3.2v1a2 2 0 0 0 1.8 2M11 3.8h1.8v1a2 2 0 0 1-1.8 2" />
      <path d="M8 9.4v2.2" />
      <path d="M5.6 13.6h4.8M6.6 11.6h2.8" />
    </Glyph>
  );
}

export function IconCards() {
  return (
    <Glyph>
      <rect x="2.4" y="4.4" width="8.4" height="9.2" rx="1.4" />
      <path d="M5.4 4.4V3.6a1.2 1.2 0 0 1 1.2-1.2h6a1.2 1.2 0 0 1 1.2 1.2v7.6a1.2 1.2 0 0 1-1.2 1.2h-.8" />
    </Glyph>
  );
}

export function IconPuzzle() {
  return (
    <Glyph>
      <path d="M6.4 2.8h3.2v2a1.4 1.4 0 1 0 2.8 0v1.6h1.6v3.2h-2a1.4 1.4 0 1 0 0 2.8h2v1.6H6.4a1.6 1.6 0 0 1-1.6-1.6V4.4a1.6 1.6 0 0 1 1.6-1.6Z" />
    </Glyph>
  );
}

export function IconBook() {
  return (
    <Glyph>
      <path d="M8 4.2C7.2 3.3 5.8 3 4.4 3H2.8v9.6h1.8c1.3 0 2.6.4 3.4 1.2.8-.8 2.1-1.2 3.4-1.2h1.8V3h-1.6c-1.4 0-2.8.3-3.6 1.2Z" />
      <path d="M8 4.4v9.4" />
    </Glyph>
  );
}

export function IconNotebook() {
  return (
    <Glyph>
      <rect x="3.4" y="2.6" width="9.2" height="10.8" rx="1.4" />
      <path d="M6 2.6v10.8M8.6 6h2M8.6 8.6h2" />
    </Glyph>
  );
}

export function IconTasks() {
  return (
    <Glyph>
      <path d="M3 4.4h1.6M3 8h1.6M3 11.6h1.6" />
      <path d="M6.8 4.4h6.2M6.8 8h6.2M6.8 11.6h6.2" />
    </Glyph>
  );
}

export function IconReport() {
  return (
    <Glyph>
      <path d="M4 2.8h5.6L12.6 5.6v7.6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1Z" />
      <path d="M9.4 2.8v3h3" />
      <path d="M5.4 9.2l1.6 1.4 3.4-3.2" />
    </Glyph>
  );
}

export function IconImport() {
  return (
    <Glyph>
      <path d="M8 2.6v7" />
      <path d="m5.2 6.8 2.8 2.8 2.8-2.8" />
      <path d="M3 10.6v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2" />
    </Glyph>
  );
}

export function IconPack() {
  return (
    <Glyph>
      <rect x="2.6" y="5" width="10.8" height="8.4" rx="1.4" />
      <path d="M5.4 5V3.8a1.2 1.2 0 0 1 1.2-1.2h2.8a1.2 1.2 0 0 1 1.2 1.2V5" />
      <path d="M2.6 8.4h10.8" />
    </Glyph>
  );
}

export function IconCalc() {
  return (
    <Glyph>
      <rect x="3.4" y="2.4" width="9.2" height="11.2" rx="1.4" />
      <path d="M5.6 5h4.8" />
      <path d="M5.8 8h.01M8 8h.01M10.2 8h.01M5.8 10.6h.01M8 10.6h.01M10.2 10.6h.01" />
    </Glyph>
  );
}

export function IconPin() {
  return (
    <Glyph>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M8 2.4v3.2M8 10.4v3.2M2.4 8h3.2M10.4 8h3.2" />
    </Glyph>
  );
}
