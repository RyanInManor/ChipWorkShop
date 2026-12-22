/**
 * “要学生拿主意”的小对话框（换实验前问没保存的改动、退出前问一声）。
 * 状态在 store 的 confirm 里，由 askConfirm() 弹出来；两个屏（启动页 / 工作台）都挂在最外层。
 * 不用浏览器自带的 confirm：那个在桌面窗口里会露出一行网址，像网页不像软件。
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { appStore, useApp } from '../store';
import './confirmDialog.css';

export function ConfirmDialog() {
  const req = useApp((s) => s.confirm);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!req) return undefined;
    // 焦点放在“取消”上：随手按回车 = 选不丢东西的那一个
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        appStore.get().confirm?.onCancel?.();
        return;
      }
      // Tab 只在这两个按钮之间走，别跑到后面的界面上
      if (e.key === 'Tab') {
        e.preventDefault();
        (document.activeElement === okRef.current ? cancelRef.current : okRef.current)?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req]);

  if (!req) return null;
  return createPortal(
    <div
      className="cf-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) req.onCancel?.();
      }}
    >
      <div className="panel cf-card" role="alertdialog" aria-modal="true" aria-labelledby="cf-title">
        <div className="cf-title" id="cf-title">
          {req.title}
        </div>
        <div className="cf-body">{req.body}</div>
        <div className="cf-actions">
          <button ref={cancelRef} className="btn" onClick={() => req.onCancel?.()}>
            {req.cancelText}
          </button>
          <button ref={okRef} className={`btn ${req.danger ? 'danger solid' : 'primary'}`} onClick={() => req.onOk?.()}>
            {req.okText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
