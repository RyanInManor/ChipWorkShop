/**
 * 音乐播放引擎（模块级单例，不挂在 React 树上）：
 * 页面切换、组件卸载都不会让它停；设置「打开芯工坊就放音乐」开着时打开软件就自动放，
 * 被浏览器拦下就等用户第一次点按窗口再接上；关着时只拉曲单、点播放键才响（Q36）。
 * - 真曲目：本机服务 GET /api/music 拉曲单，音频走 GET /music/xxx.mp3（127.0.0.1，不联网）。
 * - 曲单是空的 / 拿不到：**安静**（Q40，2026-12-18 作者定的「不要程序合成轻音乐」——别人的包里
 *   一段时间内就是没有曲子），给一句怎么看自己的歌；想听的学生点播放条上的「内置轻音乐」小入口
 *   才切到虚拟曲目（app/src/audio.ts 的 focusMusic 生成式音乐，纯 WebAudio 离线可放），点过记下来，
 *   下次打开曲单还是空时才自动切。曲目全放不出来时也一样：先安静，除非学生选过内置轻音乐。
 * 状态放在这里自己的小仓库里，界面用 useSyncExternalStore(player.subscribe, player.getSnapshot) 接。
 */
import type { MusicPlaylist, MusicTrack } from '@sncc/protocol';
import { PRESETS, focusMusic, getAudioContext, unlockAudio, type Preset } from '../audio';
import { appStore } from '../store';

/** localStorage 键：记住音量、静音、上次听到哪首哪一秒、内置轻音乐的预设、有没有选过「放内置轻音乐」 */
const STORAGE_KEY = 'sncc.player.v1';
const DEFAULT_VOLUME = 0.7;

/* ── Q40：没有曲子时的安静提示（播放条上给学生看的话） ── */
/** 曲单是空的：告诉他怎么放自己的歌 */
const EMPTY_HINT = '还没有音乐。想听自己的歌：把 mp3 放进软件文件夹的「music-local」文件夹，再打开一次芯工坊就有了。';
/** 服务连不上：不是文件的事，不指路 */
const SERVICE_FAIL_HINT = '音乐服务没连上，暂时放不了曲子。';
/** 曲单里有、但全都放不出来（文件可能坏了） */
const BROKEN_HINT = '曲子都放不出来（文件可能坏了）。';

/* ── 内置轻音乐的虚拟曲目 ── */
const VIRTUAL_ID = 'sncc-focus';
const VIRTUAL_BASE_TITLE = '内置轻音乐';
const VIRTUAL_DEFAULT_PRESET: Preset = 'calm';

function presetName(p: Preset): string {
  return PRESETS.find((x) => x.id === p)?.name ?? p;
}

function virtualTrack(p: Preset): MusicTrack {
  return {
    id: VIRTUAL_ID,
    title: `${VIRTUAL_BASE_TITLE} · ${presetName(p)}`,
    src: `sncc-focus://${p}`,
  };
}

/** 界面实际听到的音量：静音就是 0 */
function actualVolume(): number {
  return state.muted ? 0 : state.volume;
}

/**
 * 播放方式（作者 12-16 晚定的：一个按钮轮着切）：
 * - default 默认：按顺序放，整张放完从头再来
 * - repeat  单曲循环：这一首放完再放这一首
 * - shuffle 随机：打乱顺序，一轮放完重新洗牌，不会连着放同一首
 */
export type PlayMode = 'default' | 'repeat' | 'shuffle';
export const PLAY_MODES: PlayMode[] = ['default', 'repeat', 'shuffle'];
export const PLAY_MODE_NAMES: Record<PlayMode, string> = { default: '默认', repeat: '单曲循环', shuffle: '随机' };
export const PLAY_MODE_DESC: Record<PlayMode, string> = {
  default: '按顺序放，整张放完从头再来',
  repeat: '这一首放完再放这一首',
  shuffle: '打乱顺序放，不会连着放同一首',
};

export interface PlayerState {
  tracks: MusicTrack[];
  /** 当前第几首（0 起）；-1 = 还没有曲目 */
  index: number;
  playing: boolean;
  /** 0~1 */
  volume: number;
  muted: boolean;
  mode: PlayMode;
  /** 当前这首已经播到第几秒（内置轻音乐时是已播的墙钟时间） */
  time: number;
  /** 当前这首总长（秒）；内置轻音乐没有总长，一直是 0 */
  duration: number;
  /** 真曲目 = false；曲单为空 / 拿不到、正在放内置轻音乐 = true */
  virtual: boolean;
  /** 自动播放被浏览器拦下了，等用户第一次点按窗口任意处再接着放 */
  blocked: boolean;
  /** 没有曲目 / 连不上服务时给学生看的一句话（正常播放 / 内置轻音乐时为空） */
  hint: string;
}

const state0: PlayerState = {
  tracks: [],
  index: -1,
  playing: false,
  volume: DEFAULT_VOLUME,
  muted: false,
  mode: 'default',
  time: 0,
  duration: 0,
  virtual: false,
  blocked: false,
  hint: '正在找今天的曲单……',
};

let state: PlayerState = state0;

const listeners = new Set<() => void>();
/** 这轮里放不出来的曲子 id：换下一首时跳过它们，免得在坏文件上死循环 */
const failedIds = new Set<string>();
/** 随机播放的顺序表（下标 = 这一轮的第几首，值 = 曲目下标）；shufflePos 是当前这首在表里的位置 */
let shuffleOrder: number[] = [];
let shufflePos = 0;

let audio: HTMLAudioElement | null = null;
let unlockInstalled = false;
let ctxWatched = false;
let lastSavedAt = 0;
/** 防止同一次 boot 并发重跑；跑完后允许再调（曲单以后有货了，重新 boot 能切回真曲目） */
let bootPromise: Promise<void> | null = null;
/** 最近一次不是 0 的音量：音量拖到 0 以后点「取消静音」要回到这里（否则取消了还是没声，R11 #11） */
let lastLoudVolume = DEFAULT_VOLUME;
/** Q40：学生在播放条上选过「放内置轻音乐」（曲单为空时的备选）。选过才自动切，默认不开 */
let virtualOptIn = false;
/** 最近一次进入安静状态用的提示句：点「不放内置轻音乐」回到安静时要把它请回来 */
let lastQuietHint = EMPTY_HINT;
/** 上次停在第几首、第几秒：关掉软件再开接着这里放 */
let lastLocalIndex = 0;
let lastLocalTime = 0;

function emit(): void {
  for (const l of listeners) l();
}

function setState(patch: Partial<PlayerState>): void {
  state = { ...state, ...patch };
  emit();
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.preload = 'auto';
  a.volume = state.volume;
  a.muted = state.muted;
  // playing 以音频元素自己的事件为准，谁调的 pause / 浏览器自己暂停都算数
  a.addEventListener('play', () => setState({ playing: true }));
  a.addEventListener('pause', () => setState({ playing: false }));
  a.addEventListener('timeupdate', () => {
    if (state.virtual) return; // 内置轻音乐不走音频元素
    setState({ time: a.currentTime });
    const now = Date.now();
    if (now - lastSavedAt > 5000) {
      lastSavedAt = now;
      saveNow();
    }
  });
  a.addEventListener('loadedmetadata', () => {
    if (state.virtual) return;
    setState({ duration: Number.isFinite(a.duration) ? a.duration : 0 });
  });
  // 一首放完接着放下一首（默认是整单循环；单曲循环就再放这一首；随机按洗好的顺序走）；全坏的场景在 onAudioError / play 失败里兜底
  a.addEventListener('ended', () => {
    saveNow();
    loadTrack(state.mode === 'repeat' ? state.index : nextIndex(1), true);
  });
  a.addEventListener('error', () => onAudioError(a));
  audio = a;
  return a;
}

/** 音频加载失败（404、编码不支持等）：跳下一首；全都放不了就安静下来（选过内置轻音乐的才自动切过去，Q40） */
function onAudioError(a: HTMLAudioElement): void {
  if (!a.error || state.virtual) return;
  const cur = state.tracks[state.index];
  if (!cur) return;
  failedIds.add(cur.id);
  if (playableCount() === 0) {
    allFailed();
    return;
  }
  loadTrack(nextIndex(1), true);
}

function playableCount(): number {
  return state.tracks.filter((t) => t.id !== VIRTUAL_ID && !failedIds.has(t.id)).length;
}

/** 下一首的下标：跳过放不出来的；全坏时回到自己（调用方先查 playableCount） */
function pickNext(from: number): number {
  const n = state.tracks.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (!failedIds.has(state.tracks[i].id)) return i;
  }
  return from;
}

function pickPrev(from: number): number {
  const n = state.tracks.length;
  for (let step = 1; step <= n; step++) {
    const i = (from - step + n) % n;
    if (!failedIds.has(state.tracks[i].id)) return i;
  }
  return from;
}

/** 随机模式下上一首 / 下一首（dir = 1 下一首，-1 上一首）：顺着这一轮洗好的顺序表走，到头重新洗牌 */
function pickShuffle(dir: 1 | -1): number {
  const others = state.tracks.map((_, i) => i).filter((i) => i !== state.index && !failedIds.has(state.tracks[i].id));
  if (others.length === 0) return state.index;
  // 顺序表过期（曲目变了、或者和当前这首对不上）就重洗一张：正在放的这首排第一，其余打乱
  if (shuffleOrder.length !== others.length + 1 || shuffleOrder[shufflePos] !== state.index) {
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    shuffleOrder = [state.index, ...others];
    shufflePos = 0;
  }
  let pos = shufflePos + dir;
  if (pos >= shuffleOrder.length) {
    // 这一轮放完了：重洗一张，从新表的第二首接着放（第一首是正在放的这首，所以不会连着重放）
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    shuffleOrder = [state.index, ...others];
    pos = 1;
  } else if (pos < 0) {
    pos = shuffleOrder.length - 1; // 往回绕到这一轮的最后一首
  }
  shufflePos = pos;
  return shuffleOrder[pos];
}

/** 下一首是谁：随机模式走顺序表，其余按顺序（都跳过放不出来的） */
function nextIndex(dir: 1 | -1): number {
  return state.mode === 'shuffle' ? pickShuffle(dir) : dir > 0 ? pickNext(state.index) : pickPrev(state.index);
}

/** 换曲：先换 src 再按需起播；起播交给 tryPlay，它管得住浏览器的拦截 */
function loadTrack(index: number, autoplay: boolean): void {
  const t = state.tracks[index];
  if (!t || state.virtual) return;
  const a = ensureAudio();
  a.volume = state.volume;
  a.muted = state.muted;
  a.src = t.src;
  setState({ index, time: 0, duration: t.seconds ?? 0 });
  saveNow();
  if (autoplay) void tryPlay();
}

async function tryPlay(): Promise<void> {
  if (state.tracks.length === 0 || !state.tracks[state.index]) return;
  if (state.virtual) {
    if (state.playing && !state.blocked) return; // 已经在放（重复 boot 别打断）
    playVirtual();
    return;
  }
  const a = ensureAudio();
  try {
    await a.play();
    // 这首能放：之前的“放不出来”记录不作数了（文件可能已经补上）
    failedIds.clear();
    setState({ blocked: false, hint: '' });
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError') {
        // 浏览器不让自动播：等用户第一次点按窗口（installUnlock 里装了监听）再接上
        setState({ playing: false, blocked: true });
        return;
      }
      if (err.name === 'AbortError') return; // 换曲把这次播放打断，交给新那次
    }
    // 其余（编码不支持、媒体数据坏等）按加载失败处理
    const cur = state.tracks[state.index];
    if (cur) failedIds.add(cur.id);
    if (playableCount() === 0) {
      allFailed();
      return;
    }
    loadTrack(pickNext(state.index), true);
  }
}

/* ── 内置轻音乐（虚拟曲目）的播放 ── */

let virtualPreset: Preset = VIRTUAL_DEFAULT_PRESET;
let virtualTicker: ReturnType<typeof setInterval> | null = null;
let virtualStamp = 0;
let virtualElapsed = 0;

/** 内置轻音乐没有总长也没有 timeupdate，已播时长自己用墙钟计 */
function startVirtualTicker(): void {
  if (virtualTicker) return;
  virtualStamp = performance.now();
  virtualTicker = setInterval(() => {
    if (!state.virtual) return;
    setState({ time: virtualElapsed + (performance.now() - virtualStamp) / 1000 });
  }, 1000);
}

function stopVirtualTicker(): void {
  if (!virtualTicker) return;
  clearInterval(virtualTicker);
  virtualTicker = null;
  virtualElapsed += (performance.now() - virtualStamp) / 1000;
  setState({ time: virtualElapsed });
}

function resetVirtualClock(): void {
  stopVirtualTicker();
  virtualElapsed = 0;
  setState({ time: 0 });
}

/** WebAudio 的“被拦”是 AudioContext 挂起：等它真正 running 了把 blocked 摘掉 */
function watchAudioContext(): void {
  if (ctxWatched) return;
  const c = getAudioContext();
  if (!c) return;
  ctxWatched = true;
  c.addEventListener('statechange', () => {
    if (c.state === 'running' && state.blocked && state.virtual) setState({ blocked: false });
  });
}

function playVirtual(): void {
  const c = getAudioContext();
  const blocked = !c || c.state === 'suspended';
  unlockAudio();
  watchAudioContext();
  focusMusic.setPreset(virtualPreset);
  if (!state.playing) focusMusic.start(virtualPreset, actualVolume());
  else focusMusic.setVolume(actualVolume()); // 被拦后重试只补一次音量，别把和弦重起
  startVirtualTicker();
  setState({ playing: true, blocked, hint: '' });
}

function pauseVirtual(): void {
  focusMusic.stop();
  stopVirtualTicker();
  setState({ playing: false });
}

/** 上一首 / 下一首 = 在四个预设之间轮换，曲名跟着换 */
function cyclePreset(dir: 1 | -1): void {
  const i = PRESETS.findIndex((x) => x.id === virtualPreset);
  const n = PRESETS.length;
  virtualPreset = PRESETS[((i < 0 ? 0 : i) + dir + n) % n].id;
  const wasPlaying = state.playing;
  resetVirtualClock();
  setState({ tracks: [virtualTrack(virtualPreset)], index: 0 });
  if (wasPlaying) focusMusic.setPreset(virtualPreset); // 播放中换风格：环境声当场跟着换
  saveNow();
}

/** 切到内置轻音乐（学生点过入口，或者选过之后曲单又是空的） */
function enterVirtual(autoplay: boolean): void {
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
  }
  resetVirtualClock();
  setState({ tracks: [virtualTrack(virtualPreset)], index: 0, virtual: true, time: 0, duration: 0, hint: '' });
  if (autoplay) void tryPlay();
}

/**
 * Q40：切到安静（曲单空 / 拿不到 / 真曲目全坏，且学生没选过内置轻音乐）。
 * 不响，把生成式音乐停干净，播放条上给一句怎么听自己的歌。
 */
function enterQuiet(hint: string): void {
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
  }
  resetVirtualClock();
  lastQuietHint = hint;
  setState({ tracks: [], index: -1, virtual: false, playing: false, blocked: false, time: 0, duration: 0, hint });
}

/** 没有可放的真曲目时要不要自动上内置轻音乐：学生选过（virtualOptIn）才自动，默认安静（Q40） */
function enterVirtualOrQuiet(quietHint: string, autoplay: boolean): void {
  if (virtualOptIn) enterVirtual(autoplay);
  else enterQuiet(quietHint);
}

/** 这张表全都放不出来了：安静下来（选过内置轻音乐的才切过去） */
function allFailed(): void {
  enterVirtualOrQuiet(BROKEN_HINT, true);
}

/* ── 记住设置 ── */

interface SavedPrefs {
  /** 本地存过音量（用户调过）才为 true；没存过就用设置里的默认值 */
  volumeSaved: boolean;
  volume: number;
  muted: boolean;
  mode: PlayMode;
  index: number;
  /** 上次听到第几秒（只对上次那首有意义） */
  time: number;
  preset: Preset;
  /** Q40：学生在播放条上选过「放内置轻音乐」（曲单为空时的备选），选过下次还自动切 */
  virtualOptIn: boolean;
  hasSaved: boolean;
}

function loadSaved(): SavedPrefs {
  const fallback: SavedPrefs = {
    volumeSaved: false,
    volume: DEFAULT_VOLUME,
    muted: false,
    mode: 'default',
    index: 0,
    time: 0,
    preset: VIRTUAL_DEFAULT_PRESET,
    virtualOptIn: false,
    hasSaved: false,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: SavedPrefs = { ...fallback, hasSaved: true };
    if (typeof o.volume === 'number' && o.volume >= 0 && o.volume <= 1) {
      out.volume = o.volume;
      out.volumeSaved = true;
    }
    if (o.muted === true) out.muted = true;
    if (PLAY_MODES.includes(o.mode as PlayMode)) out.mode = o.mode as PlayMode;
    if (typeof o.index === 'number' && Number.isInteger(o.index) && o.index >= 0) out.index = o.index;
    if (typeof o.time === 'number' && Number.isFinite(o.time) && o.time >= 0) out.time = o.time;
    if (typeof o.preset === 'string' && PRESETS.some((p) => p.id === (o.preset as string))) {
      out.preset = o.preset as Preset;
    }
    if (o.virtualOptIn === true) out.virtualOptIn = true;
    return out;
  } catch {
    return fallback;
  }
}

/** 设置里的默认音量（appStore 只读，不回写） */
function settingsMusicVolume(): number {
  try {
    const v = appStore.get().settings.musicVolume;
    if (typeof v === 'number' && v >= 0 && v <= 1) return v;
  } catch {
    // 取不到就用引擎自己的默认值
  }
  return DEFAULT_VOLUME;
}

function saveNow(): void {
  lastLocalIndex = state.index;
  lastLocalTime = Math.floor(state.time);
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        volume: state.volume,
        muted: state.muted,
        mode: state.mode,
        index: lastLocalIndex,
        time: lastLocalTime,
        preset: virtualPreset,
        virtualOptIn,
      }),
    );
  } catch {
    // 存不了（隐私模式等）不影响播放
  }
}

/** 只装一次的监听：自动播放被拦时，用户第一次点按 / 按键就接着放 */
function installUnlock(): void {
  if (unlockInstalled) return;
  unlockInstalled = true;
  const unlock = (): void => {
    // 只有真被浏览器拦下（自动播那次）才接；设置了不自动放时 blocked 一直是 false，点窗口不会把音乐点响（Q36）
    if (state.blocked) void tryPlay();
  };
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);
  window.addEventListener('pagehide', saveNow);
}

/**
 * 设置「打开芯工坊就放音乐」（appStore 只读，Q36）：关着时 boot 只拉曲单、把播放条摆好，
 * 不自己起播，解锁监听也不会把音乐接上；学生在播放条点播放才响。
 * 读不到设置（理论上不会）按开着算，别让老升级上来的用户少了音乐。
 */
function musicAutoplayWanted(): boolean {
  try {
    return appStore.get().settings.musicAutoplay !== false;
  } catch {
    return true;
  }
}

async function doBoot(): Promise<void> {
  installUnlock();
  const saved = loadSaved();
  virtualPreset = saved.preset;
  virtualOptIn = saved.virtualOptIn;
  const volume = saved.volumeSaved ? saved.volume : settingsMusicVolume();
  if (volume > 0) lastLoudVolume = volume;
  setState({ volume, muted: saved.muted, mode: saved.mode });
  const a = ensureAudio();
  a.volume = state.volume;
  a.muted = state.muted;

  // 设置「打开芯工坊就放音乐」关着时：曲单照拉、播放条照摆，就是不自己开口（Q36，2026-12-18 的真 bug：
  // 以前这里无条件 true，盖住了 App.tsx 里按设置的有条件启动，关了设置点一下窗口音乐照样响）
  const autoplay = musicAutoplayWanted();

  let real: MusicTrack[] | null = null;
  let fetchFailed = false;
  try {
    const r = await fetch('/api/music');
    if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
    const data = (await r.json()) as MusicPlaylist;
    if (data.ok && data.tracks.length > 0) real = data.tracks;
  } catch {
    fetchFailed = true; // 服务连不上：也安静（Q40），提示句说清楚是连不上、不是没有歌
    real = null;
  }

  if (real) {
    // 真曲目到手：生成式音乐停掉，切回真曲目
    if (state.virtual) {
      focusMusic.stop();
      stopVirtualTicker();
    }
    const index = Math.min(Math.max(saved.index, 0), real.length - 1);
    setState({ tracks: real, index, hint: '' });
    loadTrack(index, autoplay);
    resumeInto(real[index], saved.index === index ? saved.time : 0);
    return;
  }
  if (state.virtual) return; // 已经在内置轻音乐上（重复 boot），别打断
  // Q40（2026-12-18 作者定的）：没有曲子就安静，不再自动放程序生成的内置轻音乐——
  // 别人的包里一段时间内就是没有曲子，一打开就放合成音乐不合适。
  // 学生在播放条上点过「内置轻音乐」的（存了 virtualOptIn）才自动切，起不起播照旧由「打开芯工坊就放音乐」设置定。
  enterVirtualOrQuiet(fetchFailed ? SERVICE_FAIL_HINT : EMPTY_HINT, autoplay);
}

/** 接着上次的位置放：只对“上次那首、离结尾还远”的才有意义；要等音频元数据到了才设得上 */
function resumeInto(track: MusicTrack, at: number): void {
  const a = audio;
  if (!a || !Number.isFinite(at) || at < 5) return;
  if (track.seconds && at > track.seconds - 5) return;
  a.addEventListener(
    'loadedmetadata',
    () => {
      if (state.virtual || state.tracks[state.index] !== track || !Number.isFinite(a.duration) || at > a.duration - 5) return;
      try {
        a.currentTime = at;
      } catch {
        // 设不上就从头放，不是事儿
      }
    },
    { once: true },
  );
}

function boot(): Promise<void> {
  // 已经拿着真曲单就别再 boot 了：播放条在启动页和工作台各挂一次，每次都重拉的话
  // 一进工作台曲子就从头放、按了暂停的还会自己响起来（12-16 真窗口实测）
  if (state.tracks.length > 0 && !state.virtual) return Promise.resolve();
  if (bootPromise) return bootPromise;
  bootPromise = doBoot().finally(() => {
    bootPromise = null; // 跑完允许以后再 boot（比如音乐文件就位后主会话再调一次）
  });
  return bootPromise;
}

/* ── 对外的播放器 ── */

export const player = {
  /** 应用启动时调一次（可重复调：并发共用同一次，以后再调会重新拉曲单） */
  boot(): Promise<void> {
    return boot();
  },

  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },

  getSnapshot(): PlayerState {
    return state;
  },

  play(): void {
    if (state.tracks.length > 0) void tryPlay();
  },

  pause(): void {
    if (state.virtual) {
      pauseVirtual();
      saveNow();
      return;
    }
    if (!audio) return;
    audio.pause();
    saveNow();
  },

  toggle(): void {
    if (state.playing) player.pause();
    else player.play();
  },

  /** 下一首：真曲目跳到下一首（跳过放不出来的；默认整单循环、随机按洗好的顺序走）；内置轻音乐换下一个预设 */
  next(): void {
    if (state.tracks.length === 0) return;
    if (state.virtual) {
      cyclePreset(1);
      return;
    }
    loadTrack(nextIndex(1), true);
  },

  /** 上一首：真曲目回到上一首（随机模式是回到随机顺序里的上一个）；内置轻音乐换上一个预设 */
  prev(): void {
    if (state.tracks.length === 0) return;
    if (state.virtual) {
      cyclePreset(-1);
      return;
    }
    loadTrack(nextIndex(-1), true);
  },

  /**
   * 点「正在播放表」里的某一首：跳过去放（Q36 备选的歌单弹层用）。
   * 内置轻音乐没有歌单（只有四个预设，用 prev / next 轮换），越界的下标一律不理。
   */
  playAt(index: number): void {
    if (state.virtual) return;
    if (!Number.isInteger(index) || index < 0 || index >= state.tracks.length) return;
    loadTrack(index, true);
  },

  /**
   * Q40：播放条上「内置轻音乐」小入口（曲单为空时的备选，默认不开）。
   * 开：当场开始放（点按钮就是用户手势），选择记进本机存储——下次打开曲单还是空时自动切；
   * 关：把生成式音乐停干净，回到安静、提示句请回来。有真曲目的时候这个入口用不上（界面也不显示）。
   */
  setVirtualWanted(on: boolean): void {
    if (on) {
      if (state.tracks.length > 0 && !state.virtual) return;
      virtualOptIn = true;
      saveNow();
      enterVirtual(true);
      return;
    }
    virtualOptIn = false;
    saveNow();
    if (state.virtual) {
      focusMusic.stop();
      enterQuiet(lastQuietHint);
      return;
    }
    if (state.tracks.length === 0) setState({ hint: lastQuietHint });
  },

  setMode(mode: PlayMode): void {
    if (!PLAY_MODES.includes(mode) || mode === state.mode) return;
    // 切到随机时当前这张顺序表作废，下一次换曲时按新状态重洗
    shuffleOrder = [];
    shufflePos = 0;
    setState({ mode });
    saveNow();
  },

  /** 点一下播放方式按钮：默认 → 单曲循环 → 随机 → 默认。返回切到了哪种 */
  cycleMode(): PlayMode {
    const next = PLAY_MODES[(PLAY_MODES.indexOf(state.mode) + 1) % PLAY_MODES.length];
    player.setMode(next);
    return next;
  },

  /** 拖进度：秒数（内置轻音乐没有进度可拖） */
  seek(t: number): void {
    if (state.tracks.length === 0 || state.virtual) return;
    const a = ensureAudio();
    const max = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : state.duration;
    const v = Math.min(Math.max(0, t), max);
    a.currentTime = v;
    setState({ time: v });
    saveNow();
  },

  /** 0~1；拖过 0 视为想听声音，顺手取消静音 */
  setVolume(v: number): void {
    const volume = Math.min(1, Math.max(0, v));
    const muted = volume > 0 ? false : state.muted;
    if (volume > 0) lastLoudVolume = volume;
    setState({ volume, muted });
    if (state.virtual) {
      focusMusic.setVolume(actualVolume());
    } else {
      const a = ensureAudio();
      a.volume = volume;
      a.muted = muted;
    }
    saveNow();
  },

  setMuted(muted: boolean): void {
    // 音量已经是 0 的时候“取消静音”等于没取消（图标变回有声的样子，其实还是一点声没有）：
    // 顺手把音量弹回上一次听得到的那个值
    if (!muted && state.volume <= 0) {
      player.setVolume(lastLoudVolume);
      return;
    }
    setState({ muted });
    if (state.virtual) focusMusic.setVolume(actualVolume());
    else ensureAudio().muted = muted;
    saveNow();
  },

  toggleMute(): void {
    player.setMuted(!state.muted);
  },
};
