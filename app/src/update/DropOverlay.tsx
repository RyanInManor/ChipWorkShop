/**
 * 全窗口的拖放提示层：有更新包 zip 拖在窗口上时盖一层「松手，更新到 X.Y.Z」。
 * pointer-events 关掉：拖放事件还是落到原来的元素上，由 App.tsx 的窗口级监听处理。
 */
import { createPortal } from 'react-dom';
import { updateOverlayText, useUpdate } from './updateStore';
import './update.css';

export function UpdateDropOverlay() {
  const dragActive = useUpdate((s) => s.dragActive);
  const dragVersion = useUpdate((s) => s.dragVersion);
  if (!dragActive) return null;
  return createPortal(
    <div className="upd-drop-overlay">
      <div className="upd-drop-box">
        <b>{updateOverlayText(dragVersion)}</b>
        <span>松开鼠标就开始检查这个更新包；不想更新就把文件拖走</span>
      </div>
    </div>,
    document.body,
  );
}
