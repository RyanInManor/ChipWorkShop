/**
 * 界面的状态。分两个仓库：
 * - appStore：低频的东西（工程、编译结果、选中的元件、设置……）
 * - simStore：仿真跑起来后每秒几十次刷新的运行态，只有需要它的面板订阅
 */
import { useSyncExternalStore } from 'react';
import type { CircuitDoc, PinRef } from '@sncc/circuit';
import type { CompileResponse, FlashJobInfo, HealthInfo, SceneryInfo } from '@sncc/protocol';
import type { SimFrame } from './sim/protocol';
import { bootFullscreen } from './windowBridge';

/** 'scope'（波形页，Q25）是隐藏的测试页：sncc.scope.beta=1 才出现在页签里，见 app/src/scope/store.ts */
export type BottomTab = 'serial' | 'build' | 'findings' | 'issues' | 'flash' | 'scope';
export type RunState = 'empty' | 'ready' | 'running' | 'paused';
/** 现在显示哪一屏：启动页（风景 + 音乐 + 今日速览）/ 工作台 */
export type View = 'launch' | 'work';
export type Theme = 'dark' | 'light';
/** 没有放进音乐文件时，用内置的生成式轻音乐顶上 */
export type MusicPreset = 'calm' | 'focus' | 'rainy' | 'stream';

export interface Project {
  name: string;
  source: string;
  circuit: CircuitDoc;
  clockHz: number;
  model: 'small' | 'large';
}

/** 这个实验在「文档\SNCC\实验」文件夹里对应的文件（没存过就是 null） */
export interface ProjectFile {
  name: string;
  /** 最近一次保存的时间（毫秒时间戳） */
  savedAt: number;
}

export interface Settings {
  theme: Theme;
  /** 强调色每天跟着风景的主色调变 */
  accentFromScenery: boolean;
  /** 面板不透明的程度（0.5~1）：越小，风景从面板里透出来得越多 */
  panelOpacity: number;
  /** 打开芯工坊就放音乐 */
  musicAutoplay: boolean;
  /** 下面两项只管“没有音乐文件时”的内置生成式轻音乐；曲单的音量在播放器里调 */
  musicVolume: number;
  musicPreset: MusicPreset;
  /** 仿真里蜂鸣器的音量（0~1） */
  buzzerVolume: number;
  /** 操作音效（编译、烧录、放元件这些动作的提示音）：开/关 */
  sfxOn: boolean;
  /** 操作音效的音量（0~1）；只管音效，音乐和蜂鸣器各有各的音量 */
  sfxVolume: number;
}

/**
 * 操作音效的名字（app/src/sfx.ts 按名字现场合成，不播音频文件）。
 * 放在 store 这头是因为 notify 的第三个参数用它；具体每个音怎么响、用在哪，见 sfx.ts 头上的清单。
 */
export type SfxCue =
  | 'success'
  | 'error'
  | 'warn'
  | 'power-cycle'
  | 'add'
  | 'remove'
  | 'wire-add'
  | 'wire-remove'
  | 'run'
  | 'pause'
  | 'break'
  | 'quiz-ok'
  | 'quiz-no'
  | 'quiz-next'
  | 'enter'
  // 0.4.5 新增 8 个（Q61）：定义见 sfx.ts 的 CUES，触发点见各文件里的 play(...) / notify(..., cue)
  | 'tidy'
  | 'step'
  | 'reset'
  | 'flash-start'
  | 'update'
  | 'sent'
  | 'skin'
  | 'quiz-streak';

export interface SerialLine {
  /** 稳定的行编号（自增）。列表用 key={id}：缓冲满了挤掉最早的行时，其余行的编号不变，界面不用整表重画 */
  id: number;
  dir: 'mcu' | 'me' | 'sys';
  text: string;
}

export interface Notice {
  kind: 'info' | 'warn' | 'error';
  text: string;
  /** 每条提示一个新编号，同文案重复出现也能把提示条重新点亮 */
  n: number;
  /** 这条提示要配的操作音效（不填：error/warn 按 kind 响，info 不响；见 sfx.ts） */
  cue?: SfxCue;
  /** 可选的一颗按钮（比如「去合并」）：条身照旧不接鼠标，只有这颗按钮和右边的 × 接 */
  action?: { label: string; run: () => void };
  /** 这条提示停多久（毫秒）；不填 = 7 秒。带「撤销」的那种要给学生留够看清的时间，填长一点 */
  ms?: number;
}

/** 画布「把东西带回画面」的一次请求（撤销 / 重做以后，见 actions.ts 的 undoCircuit）：
 *  n 每次加一；ids / wireIds 是这一步换回来的元件和导线，画布算出它们在哪，不在画面里就自己滚过去 */
export interface RevealRequest {
  n: number;
  ids: string[];
  wireIds: string[];
}

export interface JumpRequest {
  line: number;
  column?: number;
  n: number;
}

/**
 * 要学生拿主意的小对话框（换实验前问没保存的改动、退出前问一声）。
 * 不用浏览器自带的 confirm：那个在桌面窗口里会露出一行网址，像网页不像软件。
 */
export interface ConfirmReq {
  title: string;
  body: string;
  okText: string;
  cancelText: string;
  /** 确认键是“会丢东西”的那一种（不保存、删除），画成红色实心 */
  danger?: boolean;
  // 调用方只管描述要问的事；这两个由 askConfirm 填（见它）
  onOk?: () => void;
  onCancel?: () => void;
}

export type { SimFrame };

export interface AppState {
  project: Project;
  /** 整份工程被装载过几次（打开实验、载入例程都算）。画布靠它知道“该把电路摆到中间了”；
   *  平时加元件、连线、挪动不改这个数，所以不会把学生调好的缩放冲掉 */
  projectLoads: number;
  /** 上次把它存成「文档\SNCC\实验」里的哪个文件；没存过为 null */
  projectFile: ProjectFile | null;
  selected: string[];
  selectedWire: string | null;
  bottomTab: BottomTab;
  build: CompileResponse | null;
  building: boolean;
  runState: RunState;
  /** 仿真速度倍率；0 = 不限速 */
  speed: number;
  /** 编辑器里打了断点的行号 */
  breakpointLines: number[];
  health: HealthInfo | null;
  serial: SerialLine[];
  flashJob: FlashJobInfo | null;
  flashJobId: string | null;
  notice: Notice | null;
  /** 开着的那个“要学生拿主意”的对话框；没有为 null（见 askConfirm） */
  confirm: ConfirmReq | null;
  settings: Settings;
  scenery: SceneryInfo | null;
  /** 风景里的主色调（界面自己从图片算，#rrggbb） */
  sceneryColor: string;
  /** 全屏看风景（工作台里从设置进，Esc 出来） */
  showScenery: boolean;
  /** 帮助中心开没开（盖在工作台上的大面板） */
  showHelp: boolean;
  /** 帮助中心打开时停在哪一节（null = 停在上次的位置）。全局搜索搜到某一节就用它直接跳过去 */
  helpSection: string | null;
  /** 桌面窗口现在是不是全屏（没有标题栏那种；和“全屏看风景”不是一回事）。没有桌面窗口时永远是 false */
  windowFullscreen: boolean;
  showSettings: boolean;
  jump: JumpRequest | null;
  /** 最近一次「把东西带回画面」的请求；没请求过为 null */
  reveal: RevealRequest | null;
  view: View;
}

export const emptyCircuit = (): CircuitDoc => ({ version: 1, parts: [], wires: [] });

const LS_PROJECT = 'sncc.project.v1';
const LS_SETTINGS = 'sncc.settings.v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    // 默认值是数组时（比如断点列表），存坏的值就整个丢掉用默认的；不能拿对象展开去合并数组
    if (Array.isArray(fallback)) return (Array.isArray(parsed) ? parsed : fallback) as T;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return { ...fallback, ...(parsed as Partial<T>) };
  } catch {
    return fallback;
  }
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accentFromScenery: true,
  panelOpacity: 0.66,
  musicAutoplay: true,
  musicVolume: 0.5,
  musicPreset: 'calm',
  buzzerVolume: 0.6,
  // 音效默认中等偏小：比蜂鸣器（0.6）和内置音乐（0.5）都低一档，机房里几十台机器一起用也不吵
  sfxOn: true,
  sfxVolume: 0.4,
};

/** 读回来的设置要过一遍：旧版本存过的值（已经去掉的选项、越界的数）不能带进现在的界面 */
function loadSettings(): Settings {
  const raw = loadJson(LS_SETTINGS, DEFAULT_SETTINGS) as Settings & Record<string, unknown>;
  const s: Settings = { ...DEFAULT_SETTINGS };
  const savedTheme = String(raw.theme ?? '');
  if (savedTheme === 'dark' || savedTheme === 'light') s.theme = savedTheme;
  // 以前有个“跟风景取色”的配色选项，现在并进了“强调色跟风景走”
  s.accentFromScenery = savedTheme === 'scenery' || raw.accentFromScenery !== false;
  if (typeof raw.panelOpacity === 'number' && raw.panelOpacity >= 0.5 && raw.panelOpacity <= 1) s.panelOpacity = raw.panelOpacity;
  if (typeof raw.musicAutoplay === 'boolean') s.musicAutoplay = raw.musicAutoplay;
  // 音量越界（旧版本的别的刻度、坏文件）一律回默认，别夹成 100%
  if (typeof raw.musicVolume === 'number' && raw.musicVolume >= 0 && raw.musicVolume <= 1) s.musicVolume = raw.musicVolume;
  if (['calm', 'focus', 'rainy', 'stream'].includes(raw.musicPreset)) s.musicPreset = raw.musicPreset;
  if (typeof raw.buzzerVolume === 'number' && raw.buzzerVolume >= 0 && raw.buzzerVolume <= 1) s.buzzerVolume = raw.buzzerVolume;
  if (typeof raw.sfxOn === 'boolean') s.sfxOn = raw.sfxOn;
  if (typeof raw.sfxVolume === 'number' && raw.sfxVolume >= 0 && raw.sfxVolume <= 1) s.sfxVolume = raw.sfxVolume;
  return s;
}

function loadNumber(key: string): number {
  // 在没有浏览器的环境里（Node 下的测试、自测工具）没有 localStorage，读不到就当 0
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** 一打开停在哪一屏：地址末尾带 #work 直接进工作台（调试用），否则停在启动页 */
function initialView(): View {
  return typeof location !== 'undefined' && location.hash === '#work' ? 'work' : 'launch';
}

const LS_PROJECT_FILE = 'sncc.projectFile.v1';

/** 这几个常量和函数必须在 appStore 建出来之前就初始化好（appStore 一建就会调用它们） */
function loadProjectFile(): ProjectFile | null {
  const raw = loadJson(LS_PROJECT_FILE, null as ProjectFile | null) as ProjectFile | null;
  return raw && typeof raw.name === 'string' && raw.name && Number.isFinite(raw.savedAt) ? raw : null;
}

/** 记住“这个实验存成了哪个文件”：下次点保存直接覆盖它，不用再起名 */
export function setProjectFile(file: ProjectFile | null): void {
  appStore.set({ projectFile: file });
  try {
    if (file) localStorage.setItem(LS_PROJECT_FILE, JSON.stringify(file));
    else localStorage.removeItem(LS_PROJECT_FILE);
  } catch {
    // 存不下就存不下
  }
}

const defaultProject: Project = {
  name: '我的实验',
  source: '',
  circuit: emptyCircuit(),
  clockHz: 11059200,
  model: 'small',
};

const isPinRef = (v: unknown): boolean =>
  !!v && typeof v === 'object' && typeof (v as PinRef).part === 'string' && typeof (v as PinRef).pin === 'string';

/**
 * 读回来的工程要过一遍（设置有校验，工程以前没有）：浏览器存储里的内容可能被旧版本或手工改坏，
 * 坏电路一旦进了画布，`.parts.map` 这类地方直接抛错，整页白屏。坏了就把电路清空，代码留着。
 */
function loadStoredProject(): Project {
  const raw = loadJson(LS_PROJECT, defaultProject) as Project;
  if (!raw || typeof raw.name !== 'string' || typeof raw.source !== 'string') return defaultProject;
  const c = raw.circuit as unknown as Partial<CircuitDoc> | null | undefined;
  let circuit: CircuitDoc = emptyCircuit();
  if (c && Array.isArray(c.parts) && Array.isArray(c.wires)) {
    const okParts = c.parts.every((p) => !!p && typeof p === 'object' && typeof p.id === 'string' && typeof p.type === 'string' && Number.isFinite(p.x) && Number.isFinite(p.y));
    const okWires = c.wires.every((w) => !!w && typeof w === 'object' && typeof w.id === 'string' && isPinRef(w.a) && isPinRef(w.b));
    // 老版本存下来的元件可能没有 props：补一个空的，用到处都按“一定有”写
    if (okParts && okWires) circuit = { version: 1, parts: c.parts.map((p) => ({ props: {}, ...p })), wires: c.wires };
  }
  return {
    name: raw.name,
    source: raw.source,
    circuit,
    clockHz: Number.isFinite(raw.clockHz) && raw.clockHz > 0 ? raw.clockHz : defaultProject.clockHz,
    model: raw.model === 'large' ? 'large' : 'small',
  };
}

type Listener = () => void;

function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<T> | ((s: T) => Partial<T>)) {
      const p = typeof patch === 'function' ? (patch as (s: T) => Partial<T>)(state) : patch;
      state = { ...state, ...p };
      // 一个订阅者出错不许带停别的：它排在前面的话（比如音效模块），后面的界面更新就全收不到了。
      // 12-16 实测：音效里抛了一个错，点“进入仿真平台”界面就停在启动页不动。记到控制台，界面照常
      for (const l of listeners) {
        try {
          l();
        } catch (e) {
          console.error('[SNCC] 状态已经改了，但有个订阅者处理时出错', e);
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

let noticeCounter = 0;

export const appStore = createStore<AppState>({
  project: loadStoredProject(),
  projectLoads: 0,
  selected: [],
  selectedWire: null,
  bottomTab: 'build',
  build: null,
  building: false,
  runState: 'empty',
  speed: 1,
  breakpointLines: loadJson('sncc.breakpoints.v1', [] as number[]),
  health: null,
  serial: [],
  flashJob: null,
  flashJobId: null,
  notice: null,
  confirm: null,
  settings: loadSettings(),
  scenery: null,
  sceneryColor: '',
  showScenery: false,
  showHelp: false,
  helpSection: null,
  windowFullscreen: bootFullscreen(),
  showSettings: false,
  jump: null,
  reveal: null,
  view: initialView(),
  projectFile: loadProjectFile(),
});

export const simStore = createStore<{ frame: SimFrame }>({
  frame: { snapshot: null, parts: {}, issues: [], line: null, seq: 0 },
});

/** 片内 RAM 的最近一次转储（调试面板按需向仿真线程要，不跟着每帧走） */
export const memStore = createStore<{ iram: Uint8Array | null }>({ iram: null });

/** 上次编辑实验的时间（毫秒时间戳）：启动页的“继续上次的实验”要用 */
export const metaStore = createStore<{ lastEditedAt: number }>({ lastEditedAt: loadNumber('sncc.lastEditedAt') });

/** 取状态。selector 要返回稳定的引用（原始值或状态里已有的对象），别在里面新建对象 */
export function useApp<R>(selector: (s: AppState) => R): R {
  return useSyncExternalStore(appStore.subscribe, () => selector(appStore.get()));
}

export function useSim(): SimFrame {
  return useSyncExternalStore(simStore.subscribe, () => simStore.get().frame);
}

export function useMem(): Uint8Array | null {
  return useSyncExternalStore(memStore.subscribe, () => memStore.get().iram);
}

/** 提示条的总入口。cue = 这条提示要配的操作音效（省略时按 kind 给默认：error/warn 响，info 不响；见 sfx.ts）。
 *  action = 条上带一颗按钮，点了做这件事；ms = 这条停多久（不填 7 秒） */
export function notify(kind: Notice['kind'], text: string, cue?: SfxCue, action?: Notice['action'], ms?: number): void {
  noticeCounter += 1;
  appStore.set({ notice: { kind, text, n: noticeCounter, cue, ...(action ? { action } : {}), ...(ms ? { ms } : {}) } });
}

/** 打开帮助中心；给了 section 就直接停到那一节。帮助中心盖在工作台上，所以人在启动页时也会先进工作台 */
export function openHelp(section?: string): void {
  appStore.set({ helpSection: section ?? null, showHelp: true, view: 'work' });
}

/** 弹一个小对话框等学生拿主意：resolve(true) = 点了确认键，false = 点了取消 / Esc / 点了暗处 */
export function askConfirm(req: ConfirmReq): Promise<boolean> {
  // 同时只问一件：前一个还没答就又来一个，前一个当“取消”收场
  const prev = appStore.get().confirm;
  if (prev) {
    appStore.set({ confirm: null });
    prev.onCancel?.();
  }
  return new Promise((resolve) => {
    const onOk = (): void => {
      appStore.set({ confirm: null });
      resolve(true);
    };
    const onCancel = (): void => {
      appStore.set({ confirm: null });
      resolve(false);
    };
    appStore.set({ confirm: { ...req, onOk, onCancel } });
  });
}

/** 关掉对话框，不替学生选（组件卸载、或别的流程把它带走的时候用） */
export function dismissConfirm(): void {
  if (appStore.get().confirm) appStore.set({ confirm: null });
}

export function setSettings(patch: Partial<Settings>): void {
  const settings = { ...appStore.get().settings, ...patch };
  appStore.set({ settings });
  try {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
  } catch {
    // 存不下就存不下，不影响这次使用
  }
}

export function loadProject(project: Project): void {
  appStore.set((s) => ({ project, selected: [], selectedWire: null, build: null, projectLoads: s.projectLoads + 1 }));
}

// 自动保存：工程一变就写进浏览器本地存储（稍等半秒，免得每敲一个字都写）
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastProject = appStore.get().project;
function writeDraft(): void {
  saveTimer = null;
  const editedAt = Date.now();
  metaStore.set({ lastEditedAt: editedAt });
  try {
    localStorage.setItem(LS_PROJECT, JSON.stringify(lastProject));
    localStorage.setItem('sncc.breakpoints.v1', JSON.stringify(appStore.get().breakpointLines));
    localStorage.setItem('sncc.lastEditedAt', JSON.stringify(editedAt));
  } catch {
    // 同上
  }
  // 草稿落盘时顺带留一份快照（只做数据层，见下面的说明）
  recordDraftSnapshot(lastProject, editedAt);
}
/** 还在等的那半秒不等了，现在就写：关窗口、窗口被挡住之前调用，免得最后敲的几个字不在草稿里 */
export function flushDraft(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    writeDraft();
  }
}
appStore.subscribe(() => {
  const project = appStore.get().project;
  if (project !== lastProject) lastProject = project;
  else if (saveTimer) return; // 工程没变，只是在等上一次的保存
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeDraft, 500);
});

// ───────────── 草稿快照（只做数据层，没有界面） ─────────────
// 草稿只有一份，误删半个电路、载入例程把草稿盖掉之后就只能回到“最后一刻”。
// 这里在每次草稿落盘时顺带留一份快照：最多 20 份、两份之间至少隔 30 秒，
// 单独存一个键，以后做「恢复更早的草稿」用 getDraftSnapshot(序号) 取（0 = 最新，1 = 更早一份……）。
// 快照存不下（本地存储写满）、存的内容坏了，都只当没有这份快照，绝不把草稿和界面带停。

const LS_SNAPSHOTS = 'sncc.draftSnapshots.v1';
/** 最多留多少份快照 */
export const SNAPSHOT_MAX = 20;
/** 两份快照之间至少隔多少毫秒 */
export const SNAPSHOT_MIN_GAP_MS = 30_000;
/** 一份快照：at = 留下它的时刻，project = 那一刻的工程内容 */
export interface DraftSnapshot {
  at: number;
  project: Project;
}

/** 快照里的工程要过一遍（和 loadStoredProject 同一套底线），坏数据整份丢掉，不许进界面 */
function normalizeSnapshotProject(raw: unknown): Project | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<Project>;
  if (typeof p.name !== 'string' || typeof p.source !== 'string') return null;
  const c = p.circuit as Partial<CircuitDoc> | null | undefined;
  const circuit: CircuitDoc =
    c && Array.isArray(c.parts) && Array.isArray(c.wires)
      ? { version: 1, parts: c.parts.map((part) => ({ props: {}, ...part })), wires: c.wires }
      : emptyCircuit();
  const hz = p.clockHz;
  return {
    name: p.name,
    source: p.source,
    circuit,
    clockHz: typeof hz === 'number' && Number.isFinite(hz) && hz > 0 ? hz : 11059200,
    model: p.model === 'large' ? 'large' : 'small',
  };
}

/** 读出全部快照（按时间从旧到新）。存的格式坏了、个别条目坏了，都悄悄跳过，绝不让界面停 */
function loadSnapshots(): DraftSnapshot[] {
  try {
    const raw = localStorage.getItem(LS_SNAPSHOTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const list: DraftSnapshot[] = [];
    for (const item of parsed) {
      const at = (item as { at?: unknown })?.at;
      if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) continue;
      const project = normalizeSnapshotProject((item as { project?: unknown })?.project);
      if (!project) continue;
      list.push({ at, project });
    }
    list.sort((a, b) => a.at - b.at);
    return list;
  } catch {
    return [];
  }
}

/** 把快照列表写回本地存储。写满了就先扔掉老的一半再试，还不行只留最新一份，再不行就放弃（下次少留点总比界面上存不下强） */
function persistSnapshots(list: DraftSnapshot[]): boolean {
  const write = (l: DraftSnapshot[]): boolean => {
    try {
      localStorage.setItem(LS_SNAPSHOTS, JSON.stringify(l));
      return true;
    } catch {
      return false;
    }
  };
  if (write(list)) return true;
  const half = list.slice(Math.ceil(list.length / 2));
  if (half.length > 0 && half.length < list.length && write(half)) return true;
  const newest = list.slice(-1);
  return newest.length > 0 && write(newest);
}

/**
 * 记一份草稿快照（草稿每次落盘时调用）。离上一份还不到 30 秒就不重复记；
 * 超过 20 份扔掉最老的。任何失败都只当没有这份快照。
 */
export function recordDraftSnapshot(project: Project, now = Date.now()): void {
  try {
    const list = loadSnapshots();
    const last = list[list.length - 1];
    if (last && now - last.at < SNAPSHOT_MIN_GAP_MS) return;
    list.push({ at: now, project });
    while (list.length > SNAPSHOT_MAX) list.shift();
    persistSnapshots(list);
  } catch {
    // 快照存不下就算了：草稿本身不受影响
  }
}

/** 现在留了几份快照（没有 0 份） */
export function draftSnapshotCount(): number {
  return loadSnapshots().length;
}

/**
 * 按序号取一份快照：0 = 最新一份，1 = 更早一份，依此类推。越界 / 没有就回 null。
 * 给以后做「恢复更早的草稿」用；取回的 project 已经过了校验，可以直接 loadProject。
 */
export function getDraftSnapshot(index: number): DraftSnapshot | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const list = loadSnapshots();
  const i = list.length - 1 - index;
  return i >= 0 ? list[i] : null;
}
