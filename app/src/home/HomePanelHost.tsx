/**
 * 功能面板的宿主：主界面点了一张卡片，这里把那个面板懒加载出来盖在屏幕上（玻璃大窗 + 标题 + 关闭）。
 * Esc 关；点窗外的暗处不关（小游戏、编辑到一半的东西，误点一下不该丢）。
 * 挂在 App 最外层：启动页和工作台里都能开。面板只能从卡片和搜索进去，界面不设全局快捷键（2026-12-17 定）。
 */
import { Component, Suspense, lazy, useEffect, useRef, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { appStore } from '../store';
import { closeHomePanel, findHomePanel, openHomePanel, useHomePanelOpen, type HomePanelDef, type HomePanelProps } from './panels';
import { useDodgeWindowButtons } from '../components/dodgeWindowButtons';
import './homePanel.css';

/** 面板本体只建一次：同一个面板关了再开不重新下载、不重新建组件类型 */
const bodies = new Map<string, LazyExoticComponent<ComponentType<HomePanelProps>>>();
function bodyOf(def: HomePanelDef) {
  let body = bodies.get(def.id);
  if (!body) {
    body = lazy(def.load);
    bodies.set(def.id, body);
  }
  return body;
}

/** 面板自己出错：只在它那一格里显示一句话，别把整个软件带停 */
class PanelBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[主界面功能] ' + this.props.name + ' 出错', error, info.componentStack);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="home-panel-broken" role="alert">
        <b>「{this.props.name}」出了点问题</b>
        <span>关掉再开一次多半就好了。还不行就重启芯工坊。</span>
      </div>
    );
  }
}

export function HomePanelHost() {
  const id = useHomePanelOpen();
  const def = id ? findHomePanel(id) : undefined;
  // 窗顶伸进右上角窗口按钮区的时候，把窗推到按钮区下面（面板大小各不相同，换面板会再量一次）
  const layerRef = useRef<HTMLDivElement>(null);
  useDodgeWindowButtons(layerRef, def);

  // 开发用：网址带 ?panel=<编号> 就一打开把那个面板弹出来（各家功能自己验的时候用；学生那边是点主界面的卡片）
  useEffect(() => {
    let want = '';
    try {
      want = (new URLSearchParams(location.search).get('panel') ?? '').trim();
    } catch {
      want = '';
    }
    if (want && !openHomePanel(want)) console.error('[主界面功能] 网址里要打开的面板没登记：' + want);
  }, []);

  // Esc 关面板（正在问“要不要丢掉改动”的时候让对话框先处理）
  useEffect(() => {
    if (!id) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (appStore.get().confirm) return;
      e.preventDefault();
      e.stopPropagation();
      closeHomePanel();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [id]);

  if (!def) return null;
  const Body = bodyOf(def);
  return createPortal(
    <div className="home-panel-layer" data-size={def.size ?? 'lg'} ref={layerRef}>
      <div className="home-panel-window" role="dialog" aria-modal="true" aria-label={def.title}>
        <header className="home-panel-head">
          <span className="home-panel-icon" aria-hidden="true">
            <def.icon />
          </span>
          <span className="home-panel-title">{def.title}</span>
          {def.desc ? <span className="home-panel-desc">{def.desc}</span> : null}
          <button type="button" className="home-panel-close" aria-label="关掉（Esc）" title="关掉（Esc）" onClick={closeHomePanel}>
            ×
          </button>
        </header>
        <div className="home-panel-body">
          <PanelBoundary key={def.id} name={def.title}>
            <Suspense fallback={<div className="home-panel-loading">正在打开……</div>}>
              <Body onClose={closeHomePanel} />
            </Suspense>
          </PanelBoundary>
        </div>
      </div>
    </div>,
    document.body,
  );
}
