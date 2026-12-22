/**
 * 工作台的底：每日风景铺满窗口，上面盖一层渐变纱（保证浅色字看得清），面板是半透明玻璃压在上面。
 * 启动页自己画它的全屏风景，这里只管工作台；另有一个“全屏赏景”的覆盖层（从设置进，Esc 出来）。
 */
import { useEffect } from 'react';
import type { SceneryInfo } from '@sncc/protocol';
import { appStore, useApp } from '../store';
import { sceneryCredit } from '../sceneryCredit';

function SceneryOverlay({ scenery }: { scenery: SceneryInfo }) {
  const credit = sceneryCredit(scenery);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') appStore.set({ showScenery: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="scenery-overlay" onClick={() => appStore.set({ showScenery: false })}>
      <img src={scenery.url} alt="" draggable={false} />
      <div className="scenery-caption" onClick={(e) => e.stopPropagation()}>
        <div className="scenery-date">{scenery.date}</div>
        <div className="scenery-title">{scenery.title || '每日风景'}</div>
        {credit && <div className="scenery-credit">{credit}</div>}
        <div className="scenery-actions">
          {scenery.link && (
            <a className="btn sm" href={scenery.link} target="_blank" rel="noopener">
              了解这张图
            </a>
          )}
          <button className="btn sm" onClick={() => appStore.set({ showScenery: false })}>
            回去干活（Esc）
          </button>
        </div>
      </div>
    </div>
  );
}

export function SceneryLayer() {
  const scenery = useApp((s) => s.scenery);
  const show = useApp((s) => s.showScenery);
  return (
    <>
      {scenery?.url && <div className="scenery-bg" style={{ backgroundImage: `url("${scenery.url}")` }} />}
      <div className="scenery-veil" />
      {show && scenery?.url && <SceneryOverlay scenery={scenery} />}
    </>
  );
}
