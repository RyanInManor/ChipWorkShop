/**
 * 烧录舱（顶栏「烧录」按钮正下方的卡片）的纯逻辑 + 一键烧录流程。
 *
 * 分两块：
 * - 纯函数（pickPort / dockState）：给什么推什么，不打接口、不起定时器，测试直接测；
 * - 一键流程（startOneClickFlash / choosePort / cancelDock …）：自动编译 → 自动选口
 *   → 开烧 → 盯任务，全部状态收在模块内的 flow 里，界面只读 getDockSnapshot()。
 *
 * 界面（FlashDock.tsx / TopBar.tsx）只渲染快照，不自己推状态。
 */
import type { FlashJobInfo, SerialPortInfo } from '@sncc/protocol';
import { cancelFlash as cancelFlashApi, compileSource, fetchPorts as fetchPortsApi } from './api';
import { isFlashCodeStale, noteBuiltForFlash, startFlash } from './actions';
import { appStore } from './store';
import { BOARD_PORT_RE, FAIL_TEXT, PHASE_TEXT, portLooksForeign } from './flashText';

// ───────────── 选口：0 个等板子 / 1 个直接用 / 多个滤出像板子的再让人选 ─────────────

export type PickPortResult =
  | { kind: 'noboard' }
  | { kind: 'use'; port: SerialPortInfo }
  | { kind: 'confirm'; port: SerialPortInfo }
  | { kind: 'pick'; ports: SerialPortInfo[]; defaultPort: string };

/**
 * 从串口列表里挑出要烧的那个口。
 * - 0 个 → noboard（等板子接上）；
 * - 1 个 → 直接用；唯一口的厂商号（VID）是「不常见的烧录芯片」→ confirm（先问一句，Q33：
 *   学校电脑常有虚拟串口 / 别的设备占着唯一一个口，闷头开烧会把学生带进「给板子断电」的干等）；
 *   拿不到 VID 就照老规矩直接用；
 * - 多个 → 先滤出描述像板子的（BOARD_PORT_RE）；滤完只剩 1 个 → 直接用；
 *   否则要让学生选，默认高亮上次烧过的口（lastUsed 在候选里才用，不在就高亮第一个）。
 * 一个口都没有像板子的描述时，不硬滤（可能只是描述写得怪），把整份列表摆出来让人选。
 */
export function pickPort(ports: SerialPortInfo[], lastUsed: string): PickPortResult {
  const list = Array.isArray(ports) ? ports.filter((p) => !!p && typeof p.port === 'string') : [];
  if (!list.length) return { kind: 'noboard' };
  if (list.length === 1) {
    const only = list[0];
    if (portLooksForeign(only)) return { kind: 'confirm', port: only };
    return { kind: 'use', port: only };
  }
  const boards = list.filter((p) => BOARD_PORT_RE.test(p.description ?? ''));
  const cands = boards.length ? boards : list;
  if (cands.length === 1) return { kind: 'use', port: cands[0] };
  const def = cands.some((p) => p.port === lastUsed) ? lastUsed : cands[0].port;
  return { kind: 'pick', ports: cands, defaultPort: def };
}

// ───────────── 卡片状态推演：任务字段 + 流程线索 → 卡片八态之一 ─────────────

export type DockCardState = 'prep' | 'noboard' | 'pick' | 'confirm' | 'wait' | 'run' | 'done' | 'fail';

/** 流程自己的线索（还没有任务时卡片在干嘛）；有了任务就以任务字段为准 */
export interface DockFlowHints {
  /** 正在自动编译 */
  compiling?: boolean;
  /** 没检测到板子，还在等 */
  noboard?: boolean;
  /** 接了多块板子，等人选 */
  pick?: { ports: SerialPortInfo[]; defaultPort: string } | null;
  /** 唯一的串口带着「不像板子」的厂商号，等人点头（Q33） */
  confirm?: SerialPortInfo | null;
}

export interface DockView {
  state: DockCardState;
  /** 步骤灯：-1 = 还没开始；0 连上 / 1 上电 / 2 擦除 / 3 写入 / 4 完成 */
  step: number;
  /** 阶段一句话（.fd-stage；done/fail 的结果文案由卡片自己拼，这里给空串） */
  stage: string;
  /** 写入进度 0~1。只用任务给的 progress，没有就 null（不从日志里猜） */
  progress: number | null;
  /** ok=false 且是学生自己点的取消：中性色，不算失败 */
  cancelled: boolean;
  /** fail 态的一句话原因 */
  failText: string;
  /** done/fail 的用时秒数 */
  seconds: number | null;
  /** wait 态从哪一刻开始等（= 任务开始时刻，服务的 3 分钟超时也从它算） */
  waitSince: number | null;
  /** pick 态的候选串口 */
  pickPorts: SerialPortInfo[];
  pickDefault: string | null;
  /** confirm 态要问的那个串口 */
  confirmPort: SerialPortInfo | null;
}

/** 阶段 → 步骤灯序号（连上 = 串口已打开；上电 = 等学生动手；之后按擦/写/完推进） */
const STEP_BY_PHASE: Record<string, number> = {
  启动烧录工具: 0,
  等待上电: 1,
  已连上板子: 2,
  切换高速模式: 2,
  正在擦除: 2,
  正在写入: 3,
  写入芯片配置: 3,
  收尾: 3,
};

export function dockState(job: FlashJobInfo | null, hints: DockFlowHints = {}): DockView {
  const base: DockView = { state: 'prep', step: -1, stage: '正在准备…', progress: null, cancelled: false, failText: '', seconds: null, waitSince: null, pickPorts: [], pickDefault: null, confirmPort: null };
  if (hints.compiling) return { ...base, stage: '正在编译…' };
  if (hints.noboard) return { ...base, state: 'noboard', stage: '没检测到板子' };
  if (hints.confirm) {
    return { ...base, state: 'confirm', stage: '这个串口看起来不像单片机板', confirmPort: hints.confirm };
  }
  if (hints.pick) {
    return {
      ...base,
      state: 'pick',
      stage: `接了 ${hints.pick.ports.length} 块板子，点一下要烧哪一块`,
      pickPorts: hints.pick.ports,
      pickDefault: hints.pick.defaultPort,
    };
  }
  if (!job) return base;

  if (!job.running) {
    const secs = job.finishedAt ? Math.max(1, Math.round((job.finishedAt - job.startedAt) / 1000)) : null;
    if (job.ok === true) return { ...base, state: 'done', step: 4, stage: '', seconds: secs };
    // 学生自己点的取消：不是失败，卡片用中性色
    const cancelled = job.failReason === 'cancel';
    const failText =
      (job.failReason && FAIL_TEXT[job.failReason]) ||
      (job.exitCode !== null && job.exitCode !== 0 ? `烧录工具退出了（退出码 ${job.exitCode}）。` : FAIL_TEXT.unknown);
    const step = job.phase === '拒绝' ? -1 : Math.min(3, STEP_BY_PHASE[job.phase ?? ''] ?? 0);
    return { ...base, state: 'fail', step, cancelled, failText, seconds: secs };
  }

  if (job.needPowerCycle || job.phase === '等待上电') {
    return { ...base, state: 'wait', step: 1, stage: '', waitSince: job.startedAt };
  }
  const phase = job.phase ?? '';
  // 任务刚交出去、工具还在起：算 prep（步骤灯停在“连上”这一格，表示已经动起来了）
  if (phase === '启动烧录工具' || !phase) return { ...base, state: 'prep', step: 0, stage: PHASE_TEXT[phase] ?? '正在启动烧录工具……' };
  const progress = typeof job.progress === 'number' && Number.isFinite(job.progress) ? Math.min(1, Math.max(0, job.progress)) : null;
  return { ...base, state: 'run', step: STEP_BY_PHASE[phase] ?? 2, stage: PHASE_TEXT[phase] ?? phase, progress };
}

// ───────────── 上次烧过的串口（记在本机存储里，多块板子时默认高亮它） ─────────────

const LS_LAST_PORT = 'sncc.flashLastPort.v1';

export function loadFlashLastPort(): string {
  try {
    return localStorage.getItem(LS_LAST_PORT) ?? '';
  } catch {
    return '';
  }
}

function saveFlashLastPort(port: string): void {
  try {
    localStorage.setItem(LS_LAST_PORT, port);
  } catch {
    // 存不下就存不下，只影响下次默认高亮
  }
}

// ───────────── 一键流程 ─────────────

/** 没在烧时查串口的间隔：服务端列串口要 1~2 秒，别查太勤；同一份结果复用，查的时候卡片不闪 */
export const DOCK_PROBE_MS = 2000;
/** 完成后自动收起：先让庆祝亮 4 秒，再过 3 秒按钮也变回「烧录」 */
export const DOCK_DONE_COLLAPSE_MS = 4000;
export const DOCK_DONE_IDLE_MS = 3000;

type FlowPhase = 'probing' | 'compiling' | 'noboard' | 'pick' | 'confirm' | 'flashing' | 'local-fail';

interface Flow {
  active: boolean;
  collapsed: boolean;
  phase: FlowPhase;
  /** 本地拦下的失败文案（编译没过 / 大模式 / 工具没找到…） */
  failText: string;
  cancelled: boolean;
  candidates: SerialPortInfo[];
  defaultPort: string;
  /** 唯一串口不像板子时等人点头的那个口（confirm 态） */
  confirmPort: SerialPortInfo | null;
  /** 挑好、正要开烧的口 */
  pendingPort: string;
  /** 开烧后选中的口（卡片上显示用） */
  chosenPort: string;
  jobId: string | null;
  hex: string;
  /** 任务的结束态处理过了（自动收起的定时器只排一次） */
  endHandled: boolean;
  probing: boolean;
  probeTimer: ReturnType<typeof setInterval> | null;
}

const freshFlow = (): Flow => ({
  active: false,
  collapsed: false,
  phase: 'probing',
  failText: '',
  cancelled: false,
  candidates: [],
  defaultPort: '',
  confirmPort: null,
  pendingPort: '',
  chosenPort: '',
  jobId: null,
  hex: '',
  endHandled: true,
  probing: false,
  probeTimer: null,
});

let flow: Flow = freshFlow();

/** 给界面（和测试）看的快照；state='idle' = 完全空闲，按钮就是普通的「烧录」 */
export interface DockSnapshot {
  state: 'idle' | DockCardState;
  collapsed: boolean;
  compiling: boolean;
  stage: string;
  step: number;
  progress: number | null;
  pickPorts: SerialPortInfo[];
  pickDefault: string | null;
  /** confirm 态要问的那个串口（其余态为 null） */
  confirmPort: SerialPortInfo | null;
  failText: string;
  cancelled: boolean;
  seconds: number | null;
  waitSince: number | null;
  /** 开烧后选中的串口（.fd-port） */
  port: string;
}

const IDLE_SNAPSHOT: DockSnapshot = {
  state: 'idle',
  collapsed: false,
  compiling: false,
  stage: '',
  step: -1,
  progress: null,
  pickPorts: [],
  pickDefault: null,
  confirmPort: null,
  failText: '',
  cancelled: false,
  seconds: null,
  waitSince: null,
  port: '',
};

let snap: DockSnapshot = IDLE_SNAPSHOT;
const listeners = new Set<() => void>();

function sameSnap(a: DockSnapshot, b: DockSnapshot): boolean {
  if (a === b) return true;
  return (
    a.state === b.state &&
    a.collapsed === b.collapsed &&
    a.compiling === b.compiling &&
    a.stage === b.stage &&
    a.step === b.step &&
    a.progress === b.progress &&
    a.pickDefault === b.pickDefault &&
    a.failText === b.failText &&
    a.cancelled === b.cancelled &&
    a.seconds === b.seconds &&
    a.waitSince === b.waitSince &&
    a.port === b.port &&
    (a.confirmPort?.port ?? '') === (b.confirmPort?.port ?? '') &&
    a.pickPorts.length === b.pickPorts.length &&
    a.pickPorts.every((p, i) => p.port === b.pickPorts[i]?.port && p.description === b.pickPorts[i]?.description)
  );
}

function emit(next: DockSnapshot): void {
  if (sameSnap(snap, next)) return;
  snap = next;
  // 订阅者出错不带停别的（工程规矩 18：一个订阅者抛错，后面的界面就收不到通知了）
  for (const l of listeners) {
    try {
      l();
    } catch (e) {
      console.error('[SNCC] 烧录舱快照已更新，但有个订阅者处理时出错', e);
    }
  }
}

/** 界面订阅快照（useSyncExternalStore 用）；快照对象只在真的变了才换引用 */
export function subscribeDock(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getDockSnapshot(): DockSnapshot {
  return snap;
}

/** 由 flow + 状态仓库里的任务推一份卡片快照 */
function recompute(): void {
  const f = flow;
  if (!f.active) {
    emit(IDLE_SNAPSHOT);
    return;
  }
  if (f.phase === 'local-fail') {
    // 当场拦下的失败（编译没过 / 大模式 / 工具没找到…）：没有任务，文案在 failText 里
    emit({
      state: 'fail',
      collapsed: f.collapsed,
      compiling: false,
      stage: '',
      step: -1,
      progress: null,
      pickPorts: [],
      pickDefault: null,
      confirmPort: null,
      failText: f.failText,
      cancelled: f.cancelled,
      seconds: null,
      waitSince: null,
      port: f.chosenPort,
    });
    return;
  }
  const job = f.jobId ? appStore.get().flashJob : null;
  const mine = job && job.id === f.jobId ? job : null;
  const view = dockState(mine, {
    compiling: f.phase === 'compiling',
    noboard: f.phase === 'noboard',
    pick: f.phase === 'pick' ? { ports: f.candidates, defaultPort: f.defaultPort } : null,
    confirm: f.phase === 'confirm' ? f.confirmPort : null,
  });
  emit({
    state: view.state,
    collapsed: f.collapsed,
    compiling: f.phase === 'compiling',
    stage: view.stage,
    step: view.step,
    progress: view.progress,
    pickPorts: view.pickPorts,
    pickDefault: view.pickDefault,
    confirmPort: view.confirmPort,
    failText: view.failText,
    cancelled: view.cancelled,
    seconds: view.seconds,
    waitSince: view.waitSince,
    port: f.chosenPort,
  });
}

// ── 定时器 ──

function stopProbe(): void {
  if (flow.probeTimer) {
    clearInterval(flow.probeTimer);
    flow.probeTimer = null;
  }
}

let doneCollapseTimer: ReturnType<typeof setTimeout> | null = null;
let doneIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearDoneTimers(): void {
  if (doneCollapseTimer) {
    clearTimeout(doneCollapseTimer);
    doneCollapseTimer = null;
  }
  if (doneIdleTimer) {
    clearTimeout(doneIdleTimer);
    doneIdleTimer = null;
  }
}

/** 烧成了：卡片亮 4 秒（庆祝看得见）自动收起，再过 3 秒按钮也回「烧录」 */
function scheduleDoneAutoHide(): void {
  clearDoneTimers();
  doneCollapseTimer = setTimeout(() => {
    if (flow.active && !flow.collapsed) {
      flow.collapsed = true;
      recompute();
    }
  }, DOCK_DONE_COLLAPSE_MS);
  doneIdleTimer = setTimeout(
    () => {
      resetToIdle();
    },
    DOCK_DONE_COLLAPSE_MS + DOCK_DONE_IDLE_MS,
  );
}

// ── 查串口（一次只查一份，结果复用；查的时候列表不清空，卡片不闪） ──

async function probeOnce(): Promise<'use' | 'pick' | 'confirm' | 'noboard' | 'gone'> {
  const f = flow;
  if (f.probing) return 'gone'; // 上一次还没回话，别叠着查
  f.probing = true;
  let ports: SerialPortInfo[] = [];
  try {
    const r = await fetchPortsApi();
    ports = r.ports ?? [];
  } catch {
    ports = []; // 服务一时够不着：当没板子，下一拍再查
  } finally {
    f.probing = false;
  }
  if (f !== flow || !f.active) return 'gone';
  const v = pickPort(ports, loadFlashLastPort());
  if (v.kind === 'use') {
    f.pendingPort = v.port.port;
    return 'use';
  }
  if (v.kind === 'confirm') {
    // 唯一的口带着「不像板子」的厂商号：先问一句，别闷头开烧（Q33）；问的时候别再查口了
    f.phase = 'confirm';
    f.confirmPort = v.port;
    stopProbe();
    recompute();
    return 'confirm';
  }
  if (v.kind === 'pick') {
    f.phase = 'pick';
    f.candidates = v.ports;
    f.defaultPort = v.defaultPort;
    recompute();
    return 'pick';
  }
  return 'noboard';
}

function startProbe(): void {
  if (flow.probeTimer) return;
  flow.probeTimer = setInterval(() => {
    void (async () => {
      const f = flow;
      if (!f.active) return;
      // 开烧之后就别再查串口了（烧录工具自己占着口）
      if (f.phase !== 'noboard' && f.phase !== 'pick' && f.phase !== 'probing') return;
      const v = await probeOnce();
      if (f !== flow || !f.active) return;
      if (v === 'use') {
        stopProbe();
        void beginFlash();
      }
    })();
  }, DOCK_PROBE_MS);
}

// ── 流程主体 ──

function failLocal(text: string): void {
  const f = flow;
  stopProbe();
  f.phase = 'local-fail';
  f.failText = text;
  f.cancelled = false;
  recompute();
}

async function beginFlash(): Promise<void> {
  const f = flow;
  const port = f.pendingPort;
  const hex = f.hex;
  if (!port || !hex) {
    failLocal('没有可烧录的内容，先编译出 HEX 再烧。');
    return;
  }
  f.phase = 'flashing';
  f.chosenPort = port;
  f.jobId = null;
  f.endHandled = false;
  saveFlashLastPort(port);
  recompute();
  const j = await startFlash({ hex, port }).catch(() => null);
  if (f !== flow || !f.active) return;
  if (!j) {
    failLocal('启动烧录失败：连不上本机服务。看一眼右上角的工具状态，再点「再试一次」。');
    return;
  }
  f.jobId = j.id;
  if (!j.running) {
    // 服务当场拒绝（一次只能烧一块、HEX 不合法…）：任务已经是结束态，走统一的失败展示
    f.endHandled = true;
    recompute();
    return;
  }
  // 往后的进度由 actions.watchFlashJob 轮询着写进状态仓库，订阅在那头把卡片推着走
  recompute();
}

async function runFlow(): Promise<void> {
  const f = flow;
  const st = appStore.get();
  // 当场能拦下的先拦下（照底部烧录页 blockReason 的顺序），卡片里讲清楚怎么办，不悄悄失败
  if (st.health && !st.health.stcgal.found) {
    failLocal(st.health.stcgal.hint || FAIL_TEXT['tool-missing']);
    return;
  }
  if (st.project.model === 'large') {
    failLocal('存储模式是「大模式」。这类程序要用片外内存，这块板子（STC89C52RC）上没有，烧进去也跑不对。把顶栏的存储模式切回「小模式」，重新编译后再烧。');
    return;
  }
  if (!st.project.source.trim()) {
    failLocal('还没有代码，先在右边编辑器里写一个（或从顶栏「例程」挑一个现成的），再点烧录。');
    return;
  }
  // 没编译过 / 编译没过 / 代码改过 → 自动编译一次，不用学生先去点 F5
  const needBuild = !st.build?.ok || !st.build.hex || isFlashCodeStale();
  if (needBuild) {
    f.phase = 'compiling';
    recompute();
    const res = await compileSource({ source: st.project.source, filename: 'main.c', model: st.project.model }).catch(() => null);
    if (f !== flow || !f.active) return; // 中途被取消 / 重开：这份结果不要了
    if (!res) {
      failLocal('连不上本机服务，编译没法进行。看一眼右上角的工具状态，再点「再试一次」。');
      return;
    }
    appStore.set({ build: res });
    if (!res.ok || !res.hex) {
      appStore.set({ bottomTab: 'build' }); // 错误的中文说明在「编译输出」里，把页签带过去
      failLocal('编译没通过，看底部「编译输出」里的中文说明，改好再点烧录。');
      return;
    }
    // 烧录防线的快照和 F5 同一套（只有它知道编进 HEX 的是哪份代码）
    noteBuiltForFlash(st.project.source, st.project.model);
    f.hex = res.hex;
  } else {
    f.hex = st.build!.hex!;
  }
  // 找板子：第一把就问一次，问完按结果分流
  f.phase = 'probing';
  recompute();
  const v = await probeOnce();
  if (f !== flow || !f.active) return;
  if (v === 'use') {
    await beginFlash();
    return;
  }
  if (v === 'pick') return; // 卡片停在“点一下要烧哪一块”，等 choosePort
  if (v === 'confirm') return; // 卡片停在“这个口像不像板子”那一问，等 usePortAnyway / 取消
  // 没板子：等，接上就自动开始
  f.phase = 'noboard';
  recompute();
  startProbe();
}

/** 顶栏「烧录」的一键入口：自动编译、自动选口、开烧 */
export function startOneClickFlash(): void {
  if (flow.active) return;
  resetToIdle();
  flow.active = true;
  flow.collapsed = false;
  flow.endHandled = false;
  recompute();
  void runFlow();
}

/** pick 态里学生点了一块板子：从那块开始烧 */
export function choosePort(port: string): void {
  const f = flow;
  if (!f.active || f.phase !== 'pick') return;
  if (!f.candidates.some((p) => p.port === port)) return;
  f.pendingPort = port;
  stopProbe();
  void beginFlash();
}

/** confirm 态里学生点了「还是要试试」：就用这个不像板子的口开烧 */
export function usePortAnyway(): void {
  const f = flow;
  if (!f.active || f.phase !== 'confirm') return;
  const port = f.confirmPort?.port ?? '';
  if (!port) return;
  f.pendingPort = port;
  f.confirmPort = null;
  stopProbe();
  void beginFlash();
}

/** 卡片上的「取消」：烧录在跑就喊停工具（等任务真结束再收）；还没开烧就直接收摊 */
export function cancelDock(): void {
  const f = flow;
  if (!f.active) return;
  const job = f.jobId ? appStore.get().flashJob : null;
  const mine = job && job.id === f.jobId ? job : null;
  if (mine && mine.running) {
    void cancelFlashApi(mine.id).catch(() => undefined);
    return;
  }
  resetToIdle();
}

/** 卡片上的「关闭 ×」：烧录在跑只收起来（按钮上的进度环还在），其余整个收摊 */
export function closeDock(): void {
  const f = flow;
  if (!f.active) return;
  const job = f.jobId ? appStore.get().flashJob : null;
  const mine = job && job.id === f.jobId ? job : null;
  if (mine && mine.running) {
    collapseDock();
    return;
  }
  resetToIdle();
}

export function collapseDock(): void {
  if (!flow.active || flow.collapsed) return;
  flow.collapsed = true;
  recompute();
}

/** 展开是学生自己动的手：完成后的“自动收起”取消，卡片留着他看 */
export function expandDock(): void {
  if (!flow.active || !flow.collapsed) return;
  clearDoneTimers();
  flow.collapsed = false;
  recompute();
}

export function toggleDockCollapsed(): void {
  if (flow.collapsed) expandDock();
  else collapseDock();
}

/** 失败卡的「再试一次」：整个流程从头来 */
export function retryDock(): void {
  const job = flow.jobId ? appStore.get().flashJob : null;
  if (job && job.id === flow.jobId && job.running) return; // 还在烧，别重入
  resetToIdle();
  startOneClickFlash();
}

/** 顶栏「烧录」按钮的点击：空闲 = 一键开烧；流程活着 = 展开 / 收起卡片 */
export function dockButtonClick(): void {
  if (!flow.active) startOneClickFlash();
  else toggleDockCollapsed();
}

function resetToIdle(): void {
  stopProbe();
  clearDoneTimers();
  flow = freshFlow();
  recompute();
}

// 任务结束的收尾在状态仓库的订阅里做：watchFlashJob（actions 层）把结束的任务写进来，
// 这里只认“自己那个编号”的任务，别窗口烧它的不抢。
appStore.subscribe(() => {
  try {
    const f = flow;
    if (!f.active) return;
    const job = appStore.get().flashJob;
    if (f.jobId && job && job.id === f.jobId && !job.running && !f.endHandled) {
      f.endHandled = true;
      stopProbe();
      if (job.ok === true) scheduleDoneAutoHide();
      // 失败 / 取消：卡片停住，等「再试一次」或关闭
    }
    recompute();
  } catch (e) {
    // 出错不许往外冒（冒出去会打断状态仓库对后面订阅者的通知）
    console.error('[SNCC] 烧录舱跟着任务状态更新时出错', e);
  }
});

/** 测试用：把流程整个清掉（定时器、状态），回到空闲 */
export function __resetDockForTests(): void {
  resetToIdle();
}
