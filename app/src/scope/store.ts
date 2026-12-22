/**
 * 波形页（示波器）界面这一侧的状态（Q25）。
 * - scopeStore：工作线程送来的波形快照（每秒十来份，只有波形页订阅）
 * - scopeBetaOn()：波形页现在是隐藏的测试功能；本机存储里 sncc.scope.beta = "1" 才显示页签
 */
import { useSyncExternalStore } from 'react';
import type { ScopeProbeSpec, ScopeSnapshot, ScopeTriggerSpec } from './sampler';

/** 本机存储的开关键：设成 "1" 底部面板才出现「波形」页签 */
export const SCOPE_BETA_KEY = 'sncc.scope.beta';

export function scopeBetaOn(): boolean {
  try {
    return localStorage.getItem(SCOPE_BETA_KEY) === '1';
  } catch {
    return false;
  }
}

type Listener = () => void;

function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<T>): void {
      state = { ...state, ...patch };
      for (const l of listeners) {
        try {
          l();
        } catch (e) {
          console.error('[SNCC] 波形数据到了，但界面处理时出错', e);
        }
      }
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export interface ScopeUiState {
  snap: ScopeSnapshot | null;
  /** 在看的探头（最多 4 路） */
  probes: ScopeProbeSpec[];
  /** 边沿触发设置；null = 不触发 */
  trigger: ScopeTriggerSpec | null;
  /** 时基：一格多少毫秒 */
  msPerDiv: number;
}

export const scopeStore = createStore<ScopeUiState>({ snap: null, probes: [], trigger: null, msPerDiv: 1 });

/** 波形页订阅快照用 */
export function useScopeSnap(): ScopeSnapshot | null {
  return useSyncExternalStore(scopeStore.subscribe, () => scopeStore.get().snap);
}
