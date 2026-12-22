/**
 * Q40（2026-12-18 作者定的两条）：「不要程序合成轻音乐」+「把 mp3 丢进 music-local 就能听」的服务端已另测；
 * 这里管播放引擎：曲单是空的就**安静**——不再自动切到程序生成的「内置轻音乐」，
 * 给一句怎么看自己的歌；想听内置轻音乐的学生自己在播放条上点那个小入口（点过记下来，下次曲单还是空时才自动切）。
 *
 * 旧代码的毛病：boot 拉到空曲单 / 服务连不上，一律 enterVirtual 自动放生成式音乐——别人的包里
 * 一段时间内就是没有曲子，学生一打开软件就放合成音乐，不合适。
 *
 * 曲单有货的场合 Q40 一根手指头都不碰（最后一条用例钉着）。
 * node 测试环境没有 document / Audio / localStorage / fetch，用最简单的桩（同 q36 的办法）；
 * 引擎是模块级单例，每条用例 vi.resetModules() 后重新 import 一份新的。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../src/store';
import type { MusicTrack } from '@sncc/protocol';

/* ───────────── 桩：浏览器全局物 ───────────── */

let playMode: 'ok' | 'deny' = 'ok';
let playAttempts: string[] = [];

class FakeAudio {
  preload = 'auto';
  volume = 1;
  muted = false;
  src = '';
  currentTime = 0;
  duration = NaN;
  error: { code: number } | null = null;
  private ls: Array<[string, () => void]> = [];
  addEventListener(t: string, fn: () => void): void {
    this.ls.push([t, fn]);
  }
  private emit(t: string): void {
    for (const [n, fn] of this.ls) if (n === t) fn();
  }
  play(): Promise<void> {
    playAttempts.push(this.src);
    if (playMode === 'deny') return Promise.reject(new DOMException('模拟浏览器拦下自动播放', 'NotAllowedError'));
    this.emit('play');
    return Promise.resolve();
  }
  pause(): void {
    this.emit('pause');
  }
  removeAttribute(_n: string): void {
    /* 桩里不需要 */
  }
}

const docListeners: Record<string, Array<(e?: unknown) => void>> = {};
const fakeDocument = {
  addEventListener(t: string, fn: (e?: unknown) => void): void {
    (docListeners[t] ??= []).push(fn);
  },
  removeEventListener(t: string, fn: (e?: unknown) => void): void {
    docListeners[t] = (docListeners[t] ?? []).filter((f) => f !== fn);
  },
};
const fakeWindow = {
  addEventListener(): void {
    /* pagehide 存档用，桩里不用管 */
  },
  removeEventListener(): void {},
};

const memStore = new Map<string, string>();
const fakeLocalStorage = {
  getItem: (k: string): string | null => memStore.get(k) ?? null,
  setItem: (k: string, v: string): void => {
    memStore.set(k, v);
  },
  removeItem: (k: string): void => {
    memStore.delete(k);
  },
  clear: (): void => {
    memStore.clear();
  },
};

const TRACKS: MusicTrack[] = [
  { id: 'a', title: 'Fake Song A', src: '/music/a.mp3', seconds: 120 },
  { id: 'b', title: 'Fake Song B', src: '/music/b.mp3', seconds: 90 },
];

/** 服务回了空曲单（别人的包里没有音乐时的常态） */
function stubFetchEmpty(): void {
  globalThis.fetch = (async () => ({ ok: true, json: async () => ({ ok: true, tracks: [] }) })) as unknown as typeof fetch;
}
/** 服务连不上 */
function stubFetchDead(): void {
  globalThis.fetch = (async () => {
    throw new Error('连不上');
  }) as unknown as typeof fetch;
}
function stubFetchTracks(): void {
  globalThis.fetch = (async () =>
    ({ ok: true, json: async () => ({ ok: true, tracks: TRACKS }) })) as unknown as typeof fetch;
}

function firePointerDown(): void {
  for (const fn of docListeners['pointerdown'] ?? []) fn({});
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const originalGlobals = {
  document: globalThis.document,
  window: globalThis.window,
  Audio: globalThis.Audio,
  localStorage: globalThis.localStorage,
  fetch: globalThis.fetch,
};
beforeEach(() => {
  globalThis.document = fakeDocument as unknown as typeof globalThis.document;
  globalThis.window = fakeWindow as unknown as typeof globalThis.window;
  globalThis.Audio = FakeAudio as unknown as typeof globalThis.Audio;
  globalThis.localStorage = fakeLocalStorage as unknown as typeof globalThis.localStorage;
  for (const k of Object.keys(docListeners)) delete docListeners[k];
  memStore.clear();
  playAttempts = [];
  playMode = 'ok';
  stubFetchEmpty();
});
afterAll(() => {
  globalThis.document = originalGlobals.document;
  globalThis.window = originalGlobals.window;
  globalThis.Audio = originalGlobals.Audio;
  globalThis.localStorage = originalGlobals.localStorage;
  globalThis.fetch = originalGlobals.fetch;
});

async function freshEngine(settings?: Partial<Settings>): Promise<{ player: (typeof import('../src/player/engine'))['player'] }> {
  vi.resetModules();
  const store = await import('../src/store');
  if (settings) store.appStore.set({ settings: { ...store.DEFAULT_SETTINGS, ...settings } });
  const engine = await import('../src/player/engine');
  return { player: engine.player };
}

/* ───────────── 用例 ───────────── */

describe('Q40 曲单为空时安静，不再自动放内置轻音乐', () => {
  it('曲单为空：boot 后安静（没切内置轻音乐、没播放尝试），提示句里有 music-local 的指引；点窗口也不会响', async () => {
    playMode = 'deny';
    const { player } = await freshEngine();

    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.tracks).toEqual([]); // ← 旧代码这里切到内置轻音乐，tracks 变成 [sncc-focus]
    expect(snap.virtual).toBe(false); // ← 旧代码这里是 true
    expect(snap.playing).toBe(false);
    expect(playAttempts).toEqual([]);
    expect(snap.hint).toContain('music-local');
    expect(snap.hint).toContain('mp3');

    firePointerDown(); // 学生点窗口：不该把任何声音点出来
    await flush();
    expect(playAttempts).toEqual([]);
    expect(player.getSnapshot().playing).toBe(false);
  });

  it('服务连不上：也安静，提示句说连不上（不给 music-local 指引，那不是文件的事）', async () => {
    playMode = 'deny';
    stubFetchDead();
    const { player } = await freshEngine();

    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.virtual).toBe(false);
    expect(snap.playing).toBe(false);
    expect(playAttempts).toEqual([]);
    expect(snap.hint).toContain('没连上');
    expect(snap.hint).not.toContain('music-local');
  });

  it('点「内置轻音乐」入口：当场开始放，选择记进本机存储；再点一下回到安静、提示句回来', async () => {
    const { player } = await freshEngine();
    await player.boot();
    await flush();
    expect(player.getSnapshot().virtual).toBe(false);

    player.setVirtualWanted(true);
    await flush();
    let snap = player.getSnapshot();
    expect(snap.virtual).toBe(true);
    expect(snap.playing).toBe(true);
    expect(JSON.parse(memStore.get('sncc.player.v1') ?? '{}').virtualOptIn).toBe(true);

    player.setVirtualWanted(false);
    await flush();
    snap = player.getSnapshot();
    expect(snap.virtual).toBe(false);
    expect(snap.playing).toBe(false);
    expect(snap.tracks).toEqual([]);
    expect(snap.hint).toContain('music-local');
    expect(JSON.parse(memStore.get('sncc.player.v1') ?? '{}').virtualOptIn).toBe(false);
  });

  it('选过「内置轻音乐」（存了记录）：下次打开曲单还是空就自动切；「打开就放」关着时不自己起播', async () => {
    playMode = 'deny';
    memStore.set('sncc.player.v1', JSON.stringify({ virtualOptIn: true }));
    const { player } = await freshEngine({ musicAutoplay: false });

    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.virtual).toBe(true); // 自动切到内置轻音乐（学生自己选过的）
    expect(snap.playing).toBe(false); // 但「打开就放」关着，不自己起播
    expect(playAttempts).toEqual([]);

    firePointerDown();
    await flush();
    expect(playAttempts).toEqual([]); // 点窗口也不接上（blocked 一直是 false）

    playMode = 'ok';
    player.play(); // 手动播放照常
    await flush();
    expect(player.getSnapshot().playing).toBe(true);
    player.pause(); // 收尾：把内置轻音乐的计时器停干净，别给测试进程留悬着的 interval
  });

  it('曲单有货：行为和现在完全一样（Q40 不碰有歌的情况）', async () => {
    stubFetchTracks();
    const { player } = await freshEngine({ musicAutoplay: false });
    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.tracks.map((t) => t.id)).toEqual(['a', 'b']);
    expect(snap.virtual).toBe(false);
    expect(snap.playing).toBe(false);
    expect(snap.hint).toBe('');
    playMode = 'ok';
    player.play();
    await flush();
    expect(playAttempts).toEqual(['/music/a.mp3']);
  });
});
