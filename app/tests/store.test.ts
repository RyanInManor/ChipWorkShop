/**
 * 状态仓库的保命测试：一个订阅者出错，不许带停别的订阅者。
 * 12-16 实测：音效模块的订阅回调抛了一个错，排在它后面的界面没收到通知，点“进入仿真平台”界面停在启动页不动。
 */
import { describe, expect, it, vi } from 'vitest';
import { appStore } from '../src/store';

describe('状态仓库：订阅者之间互相隔离', () => {
  it('排在前的订阅者抛错，后面的照样收到通知，set() 自己也不抛', () => {
    let seen = -1;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const off1 = appStore.subscribe(() => {
      throw new Error('这个订阅者坏了');
    });
    const off2 = appStore.subscribe(() => {
      seen = appStore.get().projectLoads;
    });
    try {
      const before = appStore.get().projectLoads;
      expect(() => appStore.set((s) => ({ projectLoads: s.projectLoads + 1 }))).not.toThrow();
      expect(appStore.get().projectLoads).toBe(before + 1);
      expect(seen).toBe(before + 1);
      // 出错要留痕（控制台），不能悄悄吞掉
      expect(spy).toHaveBeenCalled();
      appStore.set({ projectLoads: before });
    } finally {
      off1();
      off2();
      spy.mockRestore();
    }
  });
});
