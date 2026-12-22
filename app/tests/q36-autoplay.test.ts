/**
 * Q36：「打开芯工坊就放音乐」开关必须真的管住自动播放（2026-12-18 实测的真 bug）。
 *
 * 旧代码的毛病：PlayerDock 挂载时无条件 player.boot()，boot 拉完曲单无视设置直接起播；
 * 被浏览器拦下（blocked）以后，窗口里任意一次点击（document 的 pointerdown 解锁监听）就把音乐接上
 * ——设置里关了等于没关，学生一进工作台音乐就响。
 *
 * 这里绕过界面直接调引擎：boot() + document 上的解锁回调（pointerdown）就能稳定复现：
 *  - musicAutoplay = false：boot 只拉曲单不起播；解锁回调不碰播放；手动 player.play() 才放
 *  - musicAutoplay = true（默认）：起播被拦 → blocked = true；点一下窗口接着放（原行为保持不变）
 *  - 曲单拿不到走内置轻音乐兜底时，关着照样不自动放
 *
 * node 测试环境没有 document / Audio / localStorage / fetch，用最简单的桩；
 * 引擎是模块级单例，每条用例 vi.resetModules() 后重新 import 一份新的（设置也用新仓库另设）。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../src/store';
import type { MusicTrack } from '@sncc/protocol';

/* ───────────── 桩：浏览器全局物 ───────────── */

/** FakeAudio.play() 的行为：'deny' = 模拟浏览器拦自动播（NotAllowedError）；'ok' = 放行并发出 play 事件 */
let playMode: 'ok' | 'deny' = 'ok';
/** 每次 play() 调用记一条 src（不管成没成功）——「有没有想开始放」就看它 */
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
  { id: 'a', title: '01_Fake Song A', src: '/music/a.mp3', seconds: 120 },
  { id: 'b', title: 'Fake Song B', src: '/music/b.mp3', seconds: 90 },
];

function stubFetch(ok: boolean): void {
  globalThis.fetch = (async () =>
    ok
      ? { ok: true, json: async () => ({ ok: true, tracks: TRACKS }) }
      : { ok: false, json: async () => ({ ok: false, tracks: [] }) }) as unknown as typeof fetch;
}

/** 把「用户点了一下窗口」派发给引擎装的解锁监听 */
function firePointerDown(): void {
  for (const fn of docListeners['pointerdown'] ?? []) fn({});
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/* ───────────── 全局物的装与拆（不弄脏别的测试文件） ───────────── */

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
  playAttempts = [];
  playMode = 'ok';
  stubFetch(true);
});
afterAll(() => {
  globalThis.document = originalGlobals.document;
  globalThis.window = originalGlobals.window;
  globalThis.Audio = originalGlobals.Audio;
  globalThis.localStorage = originalGlobals.localStorage;
  globalThis.fetch = originalGlobals.fetch;
});

/** 重新 import 一份干净的引擎（单例状态归零），并可另设设置项 */
async function freshEngine(settings?: Partial<Settings>): Promise<{ player: (typeof import('../src/player/engine'))['player'] }> {
  vi.resetModules();
  const store = await import('../src/store');
  if (settings) store.appStore.set({ settings: { ...store.DEFAULT_SETTINGS, ...settings } });
  const engine = await import('../src/player/engine');
  return { player: engine.player };
}

/* ───────────── 用例 ───────────── */

describe('Q36「打开芯工坊就放音乐」开关', () => {
  it('关着：boot 只拉曲单不起播，点窗口（解锁回调）也不接上，手动播放键才放', async () => {
    playMode = 'deny'; // 模拟没有用户手势、浏览器会拦的场合
    const { player } = await freshEngine({ musicAutoplay: false });

    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.tracks.map((t) => t.id)).toEqual(['a', 'b']); // 曲单拉到了
    expect(snap.playing).toBe(false); // 没有自己开始放
    expect(snap.blocked).toBe(false); // 也没有处在“被拦待放”的状态
    expect(playAttempts).toEqual([]); // 根本没去尝试起播

    firePointerDown(); // 学生点「进入仿真平台」＝窗口里任意一次点击
    await flush();
    expect(playAttempts).toEqual([]); // ← 旧代码这里失败：解锁监听会把音乐接上
    expect(player.getSnapshot().playing).toBe(false);

    playMode = 'ok';
    player.play(); // 学生自己在播放条点了播放
    await flush();
    expect(playAttempts).toEqual(['/music/a.mp3']); // 手动播放照常能放
    expect(player.getSnapshot().blocked).toBe(false);
  });

  it('开着（默认）：boot 自动起播；被拦后点一下窗口接着放——原行为不变', async () => {
    playMode = 'deny';
    const { player } = await freshEngine(); // 默认 musicAutoplay: true

    await player.boot();
    await flush();
    expect(playAttempts).toEqual(['/music/a.mp3']); // 自动起播尝试了
    expect(player.getSnapshot().blocked).toBe(true); // 被浏览器拦下，等待解锁

    playMode = 'ok'; // 第二次（用户点过窗口后）浏览器肯放了
    firePointerDown();
    await flush();
    expect(playAttempts).toEqual(['/music/a.mp3', '/music/a.mp3']); // 解锁回调接着放
    expect(player.getSnapshot().blocked).toBe(false);
  });

  it('关着 + 曲单拿不到：切到内置轻音乐兜底时也不自动放（Q40 后：选过「内置轻音乐」的才走这条兜底）', async () => {
    playMode = 'deny';
    stubFetch(false); // 本机服务不在 / 曲单为空
    // Q40（2026-12-18）：曲单拿不到默认安静、不再自动切内置轻音乐；这里先记一笔「学生选过内置轻音乐」，
    // 让这条用例照旧走虚拟曲目兜底——它要验的东西没变：兜底也守「打开就放」的设置，不自己开口
    memStore.set('sncc.player.v1', JSON.stringify({ virtualOptIn: true }));
    const { player } = await freshEngine({ musicAutoplay: false });

    await player.boot();
    await flush();
    const snap = player.getSnapshot();
    expect(snap.virtual).toBe(true); // 走了内置轻音乐
    expect(snap.playing).toBe(false); // 但没有自己开始放
    expect(playAttempts).toEqual([]);

    firePointerDown();
    await flush();
    expect(playAttempts).toEqual([]); // 点窗口同样不接上

    player.pause(); // 收尾：停掉内置轻音乐的计时器，别给测试进程留悬着的 interval
  });
});
