/**
 * 窗口按钮。一打开就是全屏、窗口没有标题栏（desktop\SnccWindow.cs）：最小化 / 退出全屏 / 关闭只能由界面给。
 *
 * 全屏：右上角一组「— ⤢ ×」，做成系统标题栏那三颗的样子——通到窗口上边和右边的窄长条，
 *       和左边的工具按钮之间有一条分隔线。以前它们和帮助 / 主题按钮一个样式、图标只有 10 像素，
 *       「退出全屏 ⤢」和「关闭 ×」挨在一起分不清（作者 12-17：「退出全屏和右上角窗口退出冲突了」）。
 * 小窗口：系统标题栏自带「— □ ×」，右上角就不再放任何东西（以前在它们正下方顶着界面自己的一颗
 *       「⛶ 全屏」，两摞按钮撞在右上角）。「全屏」改成一颗带字的按钮（FullscreenButton），放在离右上角远一点的地方。
 * 没有桌面窗口（备用窗口 / 浏览器）时什么都不显示——那里有自己的标题栏。
 *
 * float（启动页用，只在全屏时有）：右上角是时钟的地方，按钮平时隐形，鼠标移到那个角上才浮出来盖在时钟上面
 *（作者 12-16 在四个摆法里挑的这个）。工作台顶栏里没有时钟，按钮照常显示。
 */
import type { ReactNode } from 'react';
import { useApp } from '../store';
import { hostBridge, minimizeWindow, requestClose, toggleFullscreen } from '../windowBridge';
import './windowButtons.css';

/** 全屏时右上角那三颗；小窗口时什么都不显示（标题栏自己有） */
export function WindowButtons({ float = false }: { float?: boolean }): ReactNode {
  // 桌面窗口只会在启动时出一次，不用订阅变化
  if (!hostBridge()) return null;
  return <CaptionButtons float={float} />;
}

/** 小窗口时的「全屏」按钮（全屏时什么都不显示）：带字，放在离右上角远一点的地方，别和系统标题栏的按钮摞在一起 */
export function FullscreenButton({ className = '' }: { className?: string }): ReactNode {
  if (!hostBridge()) return null;
  return <FullscreenButtonForHost className={className} />;
}

function FullscreenButtonForHost({ className }: { className?: string }): ReactNode {
  const fullscreen = useApp((s) => s.windowFullscreen);
  if (fullscreen) return null;
  return (
    <button
      type="button"
      className={`win-fullscreen${className ? ` ${className}` : ''}`}
      onClick={toggleFullscreen}
      title="全屏"
      aria-label="全屏"
    >
      <svg viewBox="0 0 10 10" width="12" height="12" aria-hidden="true">
        <path d="M0 3V0h3M7 0h3v3M10 7v3H7M3 10H0V7" fill="none" stroke="currentColor" strokeWidth="1.1" />
      </svg>
      <span>全屏</span>
    </button>
  );
}

function CaptionButtons({ float }: { float: boolean }): ReactNode {
  const fullscreen = useApp((s) => s.windowFullscreen);
  if (!fullscreen) return null;
  const buttons = (
    <div className="win-btns" role="group" aria-label="窗口">
      <button type="button" className="win-btn" onClick={minimizeWindow} title="最小化" aria-label="最小化">
        <svg viewBox="0 0 10 10" width="12" height="12" aria-hidden="true">
          <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      </button>
      <button
        type="button"
        className="win-btn win-restore"
        onClick={toggleFullscreen}
        title="退出全屏，变回带标题栏的小窗口"
        aria-label="退出全屏"
      >
        <svg viewBox="0 0 10 10" width="12" height="12" aria-hidden="true">
          <path d="M2.5 2.5V.5h7v7h-2" fill="none" stroke="currentColor" strokeWidth="1.1" />
          <rect x=".5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      </button>
      <button type="button" className="win-btn win-close" onClick={requestClose} title="关闭芯工坊" aria-label="关闭">
        <svg viewBox="0 0 10 10" width="12" height="12" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      </button>
    </div>
  );
  return float ? <div className="win-corner">{buttons}</div> : buttons;
}
