/**
 * 工作台画布右上角的芯片养成小挂件（作者 12-17 挑的「画布右上角，小号」）：点它打开「芯片养成」面板。
 * 挂在画布纸里面（Canvas.tsx 的 .canvas-wrap），跟着画布走；不挡左上角的元件数、不挡底部的缩放条。
 * 画布纸是浅色的，所以它在纸上的样子和别处的深色挂件不一样（样式在 pet.css 的 .canvas-pet 一段）。
 */
import { Component, Suspense, lazy, type ReactNode } from 'react';
import { openHomePanel } from '../home/panels';

/** 挂件很轻，但没必要跟着画布进首屏：用到才加载 */
const PetMini = lazy(() => import('./PetMini').then((m) => ({ default: m.PetMini })));

/** 养成引擎或存档出了错，只少这一个挂件，画布照常 */
class PetGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function CanvasPet() {
  return (
    <div className="canvas-pet">
      <PetGuard>
        <Suspense fallback={null}>
          <PetMini size="sm" onClick={() => openHomePanel('chip-pet')} />
        </Suspense>
      </PetGuard>
    </div>
  );
}
