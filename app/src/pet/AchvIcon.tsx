/**
 * 成就 / 升级卡片上的小图标（16px 线性、描边 1.6、圆头，不用 emoji，照 DESIGN.md 第 6 节）。
 * kind 对应成就的类别（achievements.ts 的 AchvKind），'level' 给升级卡用。
 */
import type { AchvKind } from './achievements';

function I({ children }: { children: React.ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function AchvIcon({ kind }: { kind: AchvKind | 'level' }) {
  switch (kind) {
    case 'build':
      return (
        <I>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M5.6 8.2l1.8 1.8 3.2-3.6" />
        </I>
      );
    case 'run':
      return (
        <I>
          <path d="M5.2 3.2v9.6c0 .5.6.9 1 .6l6.6-4.3a.7.7 0 0 0 0-1.2L6.2 2.6a.7.7 0 0 0-1 .6z" />
        </I>
      );
    case 'flash':
      return (
        <I>
          <rect x="4.5" y="4.5" width="7" height="7" rx="1.4" />
          <path d="M6.5 4.5v-2M9.5 4.5v-2M6.5 13.5v-2M9.5 13.5v-2M4.5 6.5h-2M4.5 9.5h-2M11.5 6.5h2M11.5 9.5h2" />
        </I>
      );
    case 'quiz':
      return (
        <I>
          <path d="M2.5 4.5h7M2.5 8h5" />
          <path d="M9.5 12.6l2 2 3-3.6" />
        </I>
      );
    case 'streak':
      return (
        <I>
          <rect x="2.5" y="3.5" width="11" height="10" rx="1.8" />
          <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
          <path d="M6 10.4l1.6 1.6 2.6-3" />
        </I>
      );
    case 'game':
      return (
        <I>
          <path d="M4.8 5h6.4a3.7 3.7 0 0 1 3.6 4.4l-.4 1.8a2 2 0 0 1-3.4.9L9.8 11H6.2l-1.2 1.1a2 2 0 0 1-3.4-.9l-.4-1.8A3.7 3.7 0 0 1 4.8 5z" />
          <path d="M5.4 7.4v2M4.4 8.4h2M11 7.7h.01M12.2 9h.01" />
        </I>
      );
    case 'task':
      return (
        <I>
          <path d="M2.5 4h11v6.5a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5V4z" />
          <path d="M8 6.5v4M6.3 8.7L8 10.4l1.7-1.7" />
        </I>
      );
    case 'visit':
      return (
        <I>
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" />
        </I>
      );
    case 'grow':
      return (
        <I>
          <path d="M8 13.5V7" />
          <path d="M8 7C8 4.5 6.2 3 3.5 3c0 2.7 1.8 4.4 4.5 4z" />
          <path d="M8 9c0-2 1.5-3.4 4-3.4 0 2.4-1.6 3.9-4 3.9z" />
        </I>
      );
    case 'level':
      return (
        <I>
          <path d="M8 2.5l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.8l4-.6z" />
        </I>
      );
    default:
      return (
        <I>
          <circle cx="8" cy="8" r="5.5" />
        </I>
      );
  }
}
