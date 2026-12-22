/**
 * 演示模式的浮层：鼠标大圆环 + 点击波纹 + 按键大字 + 右下角的「退出演示」按钮。
 * 主会话把它挂到 App 最外层（ConfirmDialog 旁边）：不占布局、pointer-events 全关、不抢焦点。
 * 开关状态在 present.ts；只能从「老师工具」的卡片（或设置里的开关）进，界面不设全局快捷键（2026-12-17 定）。
 * 这里还管两件「组件活着就要做」的事：
 *  - 编辑器字号：开 = 调到最大档（走 Editor.tsx 的档位，见 present.ts），关 = 恢复学生自己的档；
 *    进工作台编辑器才建出来，所以状态一变就盯着它补两次手
 *  - 开着的时候放一颗看得见的退出按钮（浮层本体不接鼠标，按钮自己接）
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { editorBridge } from '../components/Editor';
import { appStore } from '../store';
import {
  applyEditorFont,
  presentKeyLabel,
  syncPresentDocument,
  togglePresent,
  usePresentOn,
  type EditorFontHandle,
} from './present';
import './present.css';

/** 鼠标停住多久后圆环变淡 */
const RING_IDLE_MS = 3000;
/** 按键大字停留多久后开始淡出 */
const KEY_SHOW_MS = 1500;
/** 淡出动画的时长（和 present.css 的 transition 对着改） */
const KEY_FADE_MS = 450;

/** 现在的编辑器包一层给 applyEditorFont 用（Monaco 没建出来就回 null） */
function editorHandle(): EditorFontHandle | null {
  const ed = editorBridge.ed;
  if (!ed) return null;
  return { updateOptions: (o) => ed.updateOptions(o) };
}

export function PresentOverlay() {
  const on = usePresentOn();
  const layerRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  /** 我们有没有真的把字号改大过（只有改过才需要在关的时候恢复） */
  const appliedRef = useRef(false);
  /** 编辑器建出来没有（进工作台从没有到有，要补字号） */
  const hadEditorRef = useRef(false);
  /** 按键大字：换内容时 key 换一个号，出现的小动画重新播 */
  const keyNo = useRef(0);
  const keyTimers = useRef<{ show: number; fade: number }>({ show: 0, fade: 0 });
  const [keyTip, setKeyTip] = useState<{ label: string; n: number } | null>(null);
  const [keyFade, setKeyFade] = useState(false);

  // ── 开/关：同步 <html data-present>，编辑器字号放大 / 恢复 ──
  useEffect(() => {
    syncPresentDocument(on);
    if (on) {
      appliedRef.current = applyEditorFont(editorHandle(), true);
    } else if (appliedRef.current) {
      appliedRef.current = false;
      applyEditorFont(editorHandle(), false);
    }
  }, [on]);

  // 组件卸载兜底：字号是我们改的就要还回去（正常关已经在上面还过了，这里防漏）
  useEffect(
    () => () => {
      if (appliedRef.current) applyEditorFont(editorHandle(), false);
    },
    [],
  );

  // ── 进工作台编辑器刚建出来时补字号（开着演示模式从启动页进工作台的那一下）。
  //    只认“编辑器从没有到有”这一下，平时打字、改设置触发的状态变化不碰字号 ──
  useEffect(() => {
    if (!on) return undefined;
    let t1 = 0;
    let t2 = 0;
    // 真把字号改大了就要记下，关的时候才有人负责还回去
    const reapply = () => {
      if (applyEditorFont(editorHandle(), true)) appliedRef.current = true;
    };
    const unsub = appStore.subscribe(() => {
      const has = !!editorBridge.ed;
      if (!has) {
        hadEditorRef.current = false;
        return;
      }
      if (hadEditorRef.current) return;
      hadEditorRef.current = true;
      // 编辑器的 effect 在提交完才跑：等一小会儿再补两次手，慢机器上第二下兜底
      t1 = window.setTimeout(reapply, 120);
      t2 = window.setTimeout(reapply, 700);
    });
    return () => {
      unsub();
      if (t1) window.clearTimeout(t1);
      if (t2) window.clearTimeout(t2);
    };
  }, [on]);

  // ── 开着才装的三样：圆环（rAF 合并、只改 transform）、点击波纹、按键大字 ──
  useEffect(() => {
    if (!on) return undefined;
    const ring = ringRef.current;
    const layer = layerRef.current;
    if (!ring || !layer) return undefined;

    let raf = 0;
    let idleTimer = 0;
    let mx = -200;
    let my = -200;
    const paint = (): void => {
      raf = 0;
      ring.style.transform = `translate3d(${mx}px, ${my}px, 0)`;
    };
    const wake = (): void => {
      ring.classList.remove('pm-idle');
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => ring.classList.add('pm-idle'), RING_IDLE_MS);
    };
    const onMove = (e: PointerEvent): void => {
      mx = e.clientX;
      my = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
      wake();
    };
    const onDown = (e: PointerEvent): void => {
      const r = document.createElement('div');
      r.className = 'pm-ripple';
      r.style.left = `${e.clientX}px`;
      r.style.top = `${e.clientY}px`;
      layer.appendChild(r);
      const remove = (): void => {
        r.remove();
      };
      r.addEventListener('animationend', remove, { once: true });
      window.setTimeout(remove, 800); // 系统关了动画时兜底，波纹不会留在屏幕上
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, true);
    wake();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (idleTimer) window.clearTimeout(idleTimer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [on]);

  useEffect(() => {
    if (!on) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return; // 输入法选字中的按键不是给软件的，不显示
      const label = presentKeyLabel(e);
      if (!label) return;
      keyNo.current += 1;
      setKeyTip({ label, n: keyNo.current });
      setKeyFade(false);
      if (keyTimers.current.show) window.clearTimeout(keyTimers.current.show);
      if (keyTimers.current.fade) window.clearTimeout(keyTimers.current.fade);
      keyTimers.current.show = window.setTimeout(() => {
        setKeyFade(true);
        keyTimers.current.fade = window.setTimeout(() => setKeyTip(null), KEY_FADE_MS);
      }, KEY_SHOW_MS);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (keyTimers.current.show) window.clearTimeout(keyTimers.current.show);
      if (keyTimers.current.fade) window.clearTimeout(keyTimers.current.fade);
      keyTimers.current = { show: 0, fade: 0 };
      setKeyTip(null);
    };
  }, [on]);

  if (!on) return null;
  return createPortal(
    <>
      <div ref={layerRef} className="pm-layer" aria-hidden="true">
        <div ref={ringRef} className="pm-ring" />
        {keyTip && (
          <div key={keyTip.n} className={`pm-key${keyFade ? ' pm-key-fade' : ''}`}>
            {keyTip.label}
          </div>
        )}
      </div>
      {/* 关掉演示模式的按钮：看得见、点得到（圆环那层 pointer-events 全关，按钮在它外面不受影响）。
          钉在右下角（位置和原因见 present.css 的 .pm-exit）；冒烟的 present-on 检查守着「它不许压住别的能点的东西」 */}
      <button type="button" className="btn sm pm-exit" onClick={togglePresent} title="退出演示模式，字号和鼠标显示都恢复原样" aria-label="退出演示模式">
        退出演示
      </button>
    </>,
    document.body,
  );
}
