import { describe, expect, it, vi } from 'vitest';

// 设置读回：三个音量的越界值要回默认，不能夹成 100%（12-18 审计：musicVolume=7 被当成满音量）
describe('设置读回：音量越界回默认', () => {
  it('musicVolume=7 / buzzerVolume=-3 / sfxVolume=50 回默认；范围内的照常保留', async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k: string, v: string) => {
        mem.set(k, String(v));
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    });
    try {
      mem.set('sncc.settings.v1', JSON.stringify({ musicVolume: 7, buzzerVolume: -3, sfxVolume: 50 }));
      vi.resetModules();
      const bad = (await import('../src/store')).appStore.get().settings;
      expect(bad.musicVolume).toBe(0.5);
      expect(bad.buzzerVolume).toBe(0.6);
      expect(bad.sfxVolume).toBe(0.4);

      mem.set('sncc.settings.v1', JSON.stringify({ musicVolume: 0.2, buzzerVolume: 0.9, sfxVolume: 0 }));
      vi.resetModules();
      const ok = (await import('../src/store')).appStore.get().settings;
      expect(ok.musicVolume).toBe(0.2);
      expect(ok.buzzerVolume).toBe(0.9);
      expect(ok.sfxVolume).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
