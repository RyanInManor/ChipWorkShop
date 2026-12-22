/**
 * 界面上“做事”的入口：编译、运行、单步、改电路、存取工程……
 * 组件只管调用这里的函数，不直接碰仿真线程和本机服务。
 */
import { JUNCTION_TYPE, PART_DEFS, type CircuitDoc, type PartInst, type PinRef, type Wire } from '@sncc/circuit';
import type { CompileResponse, FlashJobInfo, FlashRequest, PortsResponse } from '@sncc/protocol';
import {
  cancelFlash as cancelFlashApi,
  compileSource,
  fetchFlashJobs as fetchFlashJobsApi,
  fetchPorts as fetchPortsApi,
  getFlashJob as getFlashJobApi,
  startFlash as startFlashApi,
} from './api';
import { defOf, labelFor, newId, orthogonalizeVia, pinPosition, reanchorVia, rewireAfterFlip, rotateInst, rewireAfterRotate, rotOf, toggleFlip } from './circuitUtil';
import { EXAMPLES } from './examples';
import { restoredIds, restoredWireIds } from './canvas/reveal';
import { recordLearn } from './home/learnEvents';
import { sim } from './sim/client';
import { appStore, askConfirm, loadProject, notify, setProjectFile, simStore, type Project } from './store';
import { isProjectDirty, setSavedProject } from './projectSaved';
import { describeChange, pushCircuitHistory, redoDoc, resetCircuitHistory, undoDoc } from './circuitHistory';
import { play } from './sfx';
import { pruneJunctions, splitWireAt } from './wiring/junction';

/** 仿真速度里 0 是“不限速”，不能写 `speed || 1`（那会把不限速悄悄变回实时） */
const normSpeed = (speed: number): number => (Number.isFinite(speed) ? speed : 1);

export function setSource(source: string): void {
  appStore.set((s) => ({ project: { ...s.project, source } }));
}

export function setProject(patch: Partial<Project>): void {
  appStore.set((s) => ({ project: { ...s.project, ...patch } }));
}

/** 撤销 / 重做把电路换回去的那一下自己不进历史 */
let restoring = false;

/** 改了电路：留一份撤销用的底、更新状态；已经装了程序的话让仿真线程跟着换 */
function applyCircuit(circuit: CircuitDoc): void {
  const s = appStore.get();
  if (!restoring) pushCircuitHistory(s.project.circuit);
  appStore.set({ project: { ...s.project, circuit } });
  if (s.runState !== 'empty') sim.post({ type: 'setCircuit', circuit, clockHz: s.project.clockHz });
}

// ───────────── 撤销 / 重做（只管电路；代码的撤销是编辑器自己的）─────────────

function restoreCircuit(circuit: CircuitDoc): void {
  restoring = true;
  try {
    applyCircuit(circuit);
  } finally {
    restoring = false;
  }
  // 选中的元件 / 导线已经不在这一份里的，别再选中
  const s = appStore.get();
  const partIds = new Set(circuit.parts.map((p) => p.id));
  const wireIds = new Set(circuit.wires.map((w) => w.id));
  const selected = s.selected.filter((id) => partIds.has(id));
  const selectedWire = s.selectedWire && wireIds.has(s.selectedWire) ? s.selectedWire : null;
  if (selected.length !== s.selected.length || selectedWire !== s.selectedWire) appStore.set({ selected, selectedWire });
}

/** 撤销 / 重做以后请画布看一眼：这一步换回来的元件、导线要是落在屏幕外，画布自己滚过去（见 canvas/reveal.ts）。
 *  有元件换回来就只看元件：它的线连得到处都是，线上的接线点也跟着回来，连线一起框进来会把画面缩得很小
 *  （12-19 实测：放大到 400% 撤销删一个拨码开关，10 根线上的接线点把它缩回 114%）。只换回来了线（撤销「删线」）才看线 */
function askReveal(before: CircuitDoc, after: CircuitDoc): void {
  const real = restoredIds(before, after).filter((id) => {
    const p = after.parts.find((q) => q.id === id);
    return !!p && p.type !== JUNCTION_TYPE;
  });
  appStore.set({ reveal: { n: (appStore.get().reveal?.n ?? 0) + 1, ids: real, wireIds: real.length ? [] : restoredWireIds(before, after) } });
}

/** 撤销上一步电路改动。返回 false = 没有可撤销的 */
export function undoCircuit(): boolean {
  const cur = appStore.get().project.circuit;
  const prev = undoDoc(cur);
  if (!prev) {
    notify('info', '电路没有可以撤销的改动。代码的撤销在右边编辑器里，按 Ctrl+Z');
    return false;
  }
  restoreCircuit(prev);
  askReveal(cur, prev);
  notify('info', `已撤销：${describeChange(prev, cur)}`);
  return true;
}

/** 重做刚撤销的那一步。返回 false = 没有可重做的 */
export function redoCircuit(): boolean {
  const cur = appStore.get().project.circuit;
  const next = redoDoc(cur);
  if (!next) {
    notify('info', '没有可以重做的了');
    return false;
  }
  restoreCircuit(next);
  askReveal(cur, next);
  notify('info', `已重做：${describeChange(cur, next)}`);
  return true;
}

/**
 * 要整体换掉现在的实验之前问一句：有没保存的改动就让学生选（回去保存 / 不保存直接换）。
 * 返回 true = 可以换。没改动、或者学生选了“直接换”都是 true。
 */
export async function confirmReplace(): Promise<boolean> {
  if (!isProjectDirty()) return true;
  return askConfirm({
    title: '现在的实验还没保存',
    body: '换掉以后，改的代码和电路就找不回来了。\n想保存：点「回去保存」，再点顶栏的「保存」。',
    okText: '不保存，直接换',
    cancelText: '回去保存',
    danger: true,
  });
}

// ───────────── 编译 / 运行 ─────────────

function pushBreakpoints(): void {
  const { build, breakpointLines } = appStore.get();
  const map = new Map((build?.lines ?? []).map((l) => [l.line, l.addr] as const));
  sim.post({ type: 'setBreakpoints', addrs: breakpointLines.map((l) => map.get(l)).filter((x): x is number => x !== undefined) });
}

function loadToSim(res: CompileResponse): void {
  const s = appStore.get();
  sim.post({
    type: 'load',
    hex: res.hex ?? '',
    circuit: s.project.circuit,
    clockHz: s.project.clockHz,
    xramSize: s.project.model === 'large' ? 1024 : 0,
    addrLines: res.addrLines ?? [],
  });
  appStore.set({ runState: 'ready', speed: normSpeed(s.speed) });
  sim.post({ type: 'setSpeed', speed: normSpeed(s.speed) });
  pushBreakpoints();
}

/** 编译；成功就装进仿真器。autoRun = 装完直接开跑；staleNote = 成功提示前带上「代码改过了，先编译」（点「运行」时代码已经改过的那一路，见 run） */
export async function build(autoRun: boolean, staleNote = false): Promise<boolean> {
  const s = appStore.get();
  if (s.building) return false;
  if (!s.project.source.trim()) {
    notify('warn', '还没有代码。在右边编辑器里写一个，或从顶栏「例程」挑一个现成的。');
    return false;
  }
  // 编译的时候不把底部的页签拽到「编译输出」（R05 #13）：学生多半正盯着串口终端等输出，一按 F5 页签跳走就看不到了；
  // 编译通过有提示条报信，没通过才切过去（错误在那儿）
  appStore.set({ building: true });
  try {
    const res = await compileSource({ source: s.project.source, filename: 'main.c', model: s.project.model });
    appStore.set({ build: res });
    if (!res.ok || !res.hex) {
      recordLearn({ t: 'build', ok: false, example: currentExample?.id });
      const n = res.diagnostics.filter((d) => d.severity === 'error').length;
      // 没编过的时候旧程序还在画布上跑着，界面看起来一切正常——说清楚现在跑的是旧的（R06 #13）
      const old = appStore.get().runState === 'running' ? '画布上现在跑的还是上一次编译的程序。' : '';
      appStore.set({ bottomTab: 'build' });
      notify('error', n ? `编译没通过，有 ${n} 个错误。看「编译输出」里的中文说明。${old}` : `编译没通过，看「编译输出」。${old}`);
      return false;
    }
    // 烧录防线的快照（R09 #1）：记下“这份 HEX 是用哪份代码、哪种存储模式编出来的”，
    // 放在 build() 里是因为只有它知道编译请求用的是哪份源码（编译期间学生可能又敲了字）。
    // s 是请求发起时的状态，正是编进 HEX 的那份
    noteBuiltForFlash(s.project.source, s.project.model);
    loadToSim(res);
    // include 类 findings 是「reg52.h 这行不用改」的顺带说明，不算转换次数（和底部面板的计数同一个口径，Q28）
    const changed = res.changed ? `，自动转换了 ${res.findings.filter((f) => f.kind !== 'include').length} 处课本写法` : '';
    notify('info', `${staleNote ? '代码改过了，先编译。' : ''}编译通过，程序 ${res.codeBytes} 字节（上限 ${res.codeLimit}），用时 ${res.durationMs} 毫秒${changed}`, 'success');
    recordLearn({ t: 'build', ok: true, example: currentExample?.id });
    if (autoRun) {
      recordLearn({ t: 'run', example: currentExample?.id });
      run();
    }
    return true;
  } catch (e) {
    notify('error', `连不上本机服务：${(e as Error).message}`);
    return false;
  } finally {
    appStore.set({ building: false });
  }
}

/** 没改代码、只想重新装一次（比如改了晶振或电路里的单片机） */
export function reloadSim(): void {
  const { build } = appStore.get();
  if (build?.ok && build.hex) loadToSim(build);
}

export function run(): void {
  const s = appStore.get();
  if (s.runState === 'empty' || !s.build?.ok) {
    void build(true);
    return;
  }
  // 上次编译之后代码又改过：先编译再运行（2026-12-18 Q41——以前「运行」直接跑上次的 HEX，
  // 学生改了代码点「运行」看不到效果，以为改动没用）。编译没过就停在报错里，不拿旧程序顶着跑；
  // 编过了，成功提示里带上「代码改过了，先编译」这句话（staleNote，见 build）。
  if (isFlashCodeStale()) {
    void build(true, true);
    return;
  }
  sim.post({ type: 'run' });
  appStore.set({ runState: 'running' });
}

export function pause(): void {
  sim.post({ type: 'pause' });
  appStore.set({ runState: 'paused' });
}

export function toggleRun(): void {
  if (appStore.get().runState === 'running') pause();
  else run();
}

export function reset(): void {
  const s = appStore.get();
  if (s.runState === 'empty') return;
  sim.post({ type: 'reset' });
  play('reset');
  // 复位不改「运行 / 暂停」的状态，界面上看不出它生效了没有，学生会再点一遍（R06 #11）——说一声。
  // 运行中复位 = 回到开头接着跑；暂停着复位 = 回到开头停着，要点「运行」才跑（见 sim/engine.ts 的 reset）
  // 因为运行状态不变，复位这一刻只有 reset 这一声；暂停音只在 running→paused 时响，不会叠在一起
  notify('info', s.runState === 'running' ? '已复位：程序回到开头，重新开始跑了。' : '已复位：程序回到开头了，点「运行」从头开始跑。');
}

export function step(mode: 'line' | 'instruction'): void {
  const s = appStore.get();
  // 还没编译过（刚打开、刚换了实验）：先编译，再停在程序的第一步——和 F5 一样替学生把程序编好。
  // 以前这里直接 return：按 F10 一点反应都没有，也不说为什么（12-17 界面冒烟抓到）
  if (s.runState === 'empty') {
    void build(false).then((ok) => {
      // 编译期间学生可能已经按了别的（比如 F5）：只在“装好了还没跑”的时候接着单步
      if (ok && appStore.get().runState === 'ready') step(mode);
    });
    return;
  }
  if (s.runState === 'running') pause();
  const wasRunning = s.runState === 'running';
  appStore.set({ runState: 'paused' });
  sim.post({ type: 'step', mode });
  // 运行中点单步：先停下（那一刻响的是暂停音），只出声一次；本来就在暂停态的单步才响 step 音
  if (!wasRunning) play('step');
}

export function setSpeed(speed: number): void {
  appStore.set({ speed });
  sim.post({ type: 'setSpeed', speed: normSpeed(speed) });
}

export function toggleBreakpoint(line: number): void {
  const cur = appStore.get().breakpointLines;
  const next = cur.includes(line) ? cur.filter((l) => l !== line) : [...cur, line].sort((a, b) => a - b);
  appStore.set({ breakpointLines: next });
  pushBreakpoints();
}

export function setClock(clockHz: number): void {
  setProject({ clockHz });
  reloadSim();
}

export function setModel(model: 'small' | 'large'): void {
  setProject({ model });
}

/** 下载 HEX（烧录软件认的就是这个文件） */
export function downloadHex(): void {
  const { build, project } = appStore.get();
  if (!build?.ok || !build.hex) {
    notify('warn', '还没有编译出 HEX。先点「编译」。');
    return;
  }
  const name = (project.name || 'main').replace(/[\\/:*?"<>|]/g, '_');
  const blob = new Blob([build.hex.endsWith('\n') ? build.hex : `${build.hex}\n`], { type: 'text/plain' });
  triggerDownload(`${name}.hex`, blob);
}

export function triggerDownload(name: string, blob: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ───────────── 烧录到真板子（本机服务在后台跑烧录工具，界面轮询进度） ─────────────

// 烧录的进度轮询放在这里（模块级）而不放在烧录面板组件里（R09 #2）：
// 面板在切到别的底部标签时会被卸载，轮询跟着全停——烧完了没人把角标停下来、
// 也没人报“烧录完成”，回到烧录页才发现早就烧完了。
// 间隔一律 500 毫秒（原先在烧录页 600ms、人不在烧录页降频到 4 秒）：顶栏烧录舱卡片
// 可能在任何页签开着，写入进度、等待上电的卡片都靠它推着走；任务结束 stopWatch，不烧时不轮询。
const FLASH_POLL_MS = 500;

interface FlashWatch {
  id: string;
  timer: ReturnType<typeof setInterval> | null;
  /** 「请给板子断电再上电」的提示音只在出现的第一声响（原来在面板里，切标签就听不见了） */
  powerCycleAnnounced: boolean;
}

let watch: FlashWatch | null = null;

function stopWatch(): void {
  if (watch?.timer) clearInterval(watch.timer);
  watch = null;
}

/** 盯住一个烧录任务直到它结束：更新状态、等冷启动时响一声、结束时报信。已在盯同一个任务时不重复起 */
function watchFlashJob(id: string): void {
  if (watch && watch.id === id && watch.timer) return;
  stopWatch();
  const w: FlashWatch = { id, timer: null, powerCycleAnnounced: false };
  watch = w;
  w.timer = setInterval(() => {
    void getFlashJobApi(id)
      .then((j) => {
        if (w !== watch) return; // 已经换成盯别的任务了，这份旧结果不要写进状态
        appStore.set({ flashJob: j });
        if (j.needPowerCycle && !w.powerCycleAnnounced) {
          w.powerCycleAnnounced = true;
          play('power-cycle'); // 学生得离开屏幕去动手，这声要响（切了标签也响）
        }
        if (!j.running) {
          stopWatch();
          // 学过、烧过都记一笔（芯片养成、学情报告从这一笔知道「烧过板子」）；取消的也算一次尝试，不算成功
          recordLearn({ t: 'flash', ok: j.ok === true });
          if (j.ok) notify('info', '烧录完成，可以给板子断电再上电看效果了。', 'success');
          else if (j.failReason !== 'cancel') play('error'); // 失败只有失败卡不出提示条；取消是学生自己点的，不出声
        }
      })
      .catch(() => {
        // 服务一时够不着（正在退出/重启）：这一拍算没问着，下一拍继续
      });
  }, FLASH_POLL_MS);
}

/** 电脑上现在看得到的串口 */
export function fetchPorts(): Promise<PortsResponse> {
  return fetchPortsApi();
}

/** 开始烧录；返回的任务里有编号，之后拿编号查进度 */
export async function startFlash(req: FlashRequest): Promise<FlashJobInfo> {
  // 界面上点了烧录就响一声（跟串口通没通没关系）；成功/失败的结果音在轮询结束时另外响，不在这里挡
  play('flash-start');
  const j = await startFlashApi(req);
  appStore.set({ flashJob: j, flashJobId: j.id });
  if (j.running) watchFlashJob(j.id);
  // 被拒的任务（一次只能烧一块、HEX 不合法……）不需要盯：不动已有的 watcher，
  // 它可能正盯着另一个真正在跑的任务（另一个窗口先点的烧录）
  return j;
}

/** 查一次烧录任务的进度 */
export function getFlashJob(id: string): Promise<FlashJobInfo> {
  return getFlashJobApi(id);
}

/** 停止烧录（只会结束本机服务自己启动的那个烧录工具） */
export function cancelFlash(id: string): Promise<void> {
  return cancelFlashApi(id);
}

/** 这次开软件以来的烧录记录，新的在前 */
export function fetchFlashJobs(): Promise<FlashJobInfo[]> {
  return fetchFlashJobsApi();
}

/** 页面刚打开（或从另一个窗口看）时，服务上已经有正在跑的任务就把它接过来继续盯 */
export function adoptRunningFlashJob(job: FlashJobInfo): boolean {
  if (!job.running) return false;
  if (watch && watch.id === job.id) return false;
  if (appStore.get().flashJob?.running) return false; // 已经在盯一个在跑的任务（服务一次只让烧一块，不会有两个）
  appStore.set({ flashJob: job, flashJobId: job.id });
  watchFlashJob(job.id);
  return true;
}

// ───────────── 烧录防线：代码改过没重新编译（R09 #1） ─────────────

/** 最近一次成功编译时的源码和存储模式（null = 这次开软件以来还没编译成功过） */
let builtSnapshot: { source: string; model: 'small' | 'large' } | null = null;

/** 编译成功后记下“这份 HEX 是用什么编出来的”（只在 build() 里调用） */
export function noteBuiltForFlash(source: string, model: 'small' | 'large'): void {
  builtSnapshot = { source, model };
}

/**
 * 现在编辑器里的代码还是不是要烧的那个 HEX 对应的：源码或存储模式在编译之后又改过 = 旧。
 * 只比源码和存储模式——电路怎么改都不进 HEX，不影响烧出去的程序。
 */
export function isFlashCodeStale(): boolean {
  if (!builtSnapshot) return false;
  const p = appStore.get().project;
  return p.source !== builtSnapshot.source || p.model !== builtSnapshot.model;
}

// ───────────── 工程 ─────────────

/** 现在编辑器里是哪个例程（学习事件里「跑过哪些例程」靠它）；不是例程就是 null */
let currentExample: { id: string; name: string } | null = null;

/** 一份实验装进编辑器的收尾：清掉上一份的运行现场和撤销记录、忘掉“上次存成哪个文件” */
function installProject(project: Project): void {
  currentExample = null; // 换了实验就不再是「刚才那个例程」了；载入例程的那条路会在后面把它记回来
  loadProject(project);
  appStore.set({ runState: 'empty', build: null, serial: [], breakpointLines: [] });
  simStore.set({ frame: { snapshot: null, parts: {}, issues: [], line: null, seq: 0 } });
  resetCircuitHistory(); // 换了一份实验：上一份的撤销记录不再有用
  // 必须走 setProjectFile：直接写状态里的 projectFile 清不掉本地存的那份记录，
  // 刷新页面后会把“上一个实验的文件名”错配到这份工程上（从文件夹对话框打开的，由调用方再把文件名记回来）
  setProjectFile(null);
}

/**
 * 从一个文件导入实验（顶栏「从文件导入…」选的、或者直接拖进窗口的）。
 * 先看文件像不像，像的话再问一声有没有没保存的改动（见 confirmReplace）。返回 true = 换好了
 */
export async function importProjectFile(file: File): Promise<boolean> {
  const text = await file.text().catch(() => '');
  const r = parseProjectContent(text);
  if ('error' in r) {
    notify('error', `打开失败：${r.error}`);
    return false;
  }
  if (!(await confirmReplace())) return false;
  installProject(r.project);
  setSavedProject(appStore.get().project);
  notify('info', `打开了实验「${r.project.name}」`, 'success');
  return true;
}

/**
 * 检查一份内容像不像 SNCC 的实验，像就整理成能装进编辑器的工程。只检查、不动现在编辑器里的东西。
 * 内容是 { sncc, project } 的形状——从文件导入、从「文档\SNCC\实验」打开的都是它。
 */
export function parseProjectContent(content: unknown): { project: Project } | { error: string } {
  let parsed: unknown = content;
  if (typeof content === 'string') {
    try {
      parsed = JSON.parse(content);
    } catch {
      return { error: '这个文件打不开，不是芯工坊存的实验文件' };
    }
  }
  const wrapper = parsed as { project?: Record<string, unknown> } | null;
  const pr = wrapper?.project;
  const circuit = pr?.circuit as CircuitDoc | undefined;
  if (!pr || typeof pr.source !== 'string' || !circuit || !Array.isArray(circuit.parts) || !Array.isArray(circuit.wires)) {
    return { error: '这个文件不是芯工坊的实验文件，里面没有代码和电路' };
  }
  return {
    project: {
      name: typeof pr.name === 'string' && pr.name.trim() ? pr.name : '我的实验',
      source: pr.source,
      circuit: { version: 1, parts: circuit.parts.map((p) => ({ props: {}, ...p })), wires: circuit.wires },
      clockHz: typeof pr.clockHz === 'number' && pr.clockHz > 0 ? pr.clockHz : 11059200,
      model: pr.model === 'large' ? 'large' : 'small',
    },
  };
}

/** 把一份实验内容装进编辑器。形状不对就返回 error，不动现在编辑器里的东西。
 *  会整体换掉现在的实验——从界面上调用之前要先过 confirmReplace（问一声有没有没保存的改动） */
export function openProjectContent(content: unknown): { name: string } | { error: string } {
  const r = parseProjectContent(content);
  if ('error' in r) return r;
  installProject(r.project);
  return { name: appStore.get().project.name };
}

/** 导出成一个文件（拿到别的电脑、交作业用）。平时保存走「文档\SNCC\实验」文件夹，不用这个 */
export function saveProjectFile(): void {
  const project = appStore.get().project;
  const blob = new Blob([JSON.stringify({ sncc: '1', project }, null, 2)], { type: 'application/json' });
  const name = (project.name || '实验').replace(/[\\/:*?"<>|]/g, '_');
  triggerDownload(`${name}.sncc.json`, blob);
}

/** 载入例程：有没保存的改动先问一句（见 confirmReplace）。返回 false = 学生选了“回去保存”，没换 */
export async function loadExample(name: string, project: Project): Promise<boolean> {
  if (!(await confirmReplace())) return false;
  installProject(project);
  // 例程不是学生自己存的实验，也不算“相对上一次保存改过东西”：记下例程本身当基线，之后一改，小点就亮
  setSavedProject(project);
  // 现在跑的是哪个例程（学习事件里「跑过哪些例程」靠它）：自带的记编号，老师导入的没有编号就拿名字当编号
  const id = EXAMPLES.find((e) => e.name === name)?.id ?? name;
  currentExample = { id, name };
  recordLearn({ t: 'example-open', id, name });
  notify('info', `已载入例程「${name}」，点「编译并运行」看效果`, 'success');
  return true;
}

/** 现在编辑器里是哪个例程（{ id, name }）；不是例程（新建的、自己打开的文件）回 null */
export function currentExampleInfo(): { id: string; name: string } | null {
  return currentExample;
}

// ───────────── 电路编辑 ─────────────

export function addPart(type: string, x: number, y: number): PartInst | null {
  const def = PART_DEFS[type];
  if (!def) return null;
  const doc = appStore.get().project.circuit;
  const inst: PartInst = {
    id: newId(),
    type,
    // 落点对齐吸附格（2 个单位一格，和拖动元件的吸附一致），免得拖进来的元件和别的东西永远差半个格
    x: Math.round(x / 2) * 2,
    y: Math.round(y / 2) * 2,
    props: { ...def.defaultProps },
  };
  const circuit: CircuitDoc = { ...doc, parts: [...doc.parts, inst] };
  applyCircuit(circuit);
  appStore.set({ selected: [inst.id], selectedWire: null });
  return inst;
}

/** 两组拐点是不是一模一样（挪元件 / 设拐点时，没变化就不动，免得多出一步空撤销） */
function samePts(a: Array<[number, number]>, b: Array<[number, number]>): boolean {
  return a.length === b.length && a.every(([x, y], i) => x === b[i][0] && y === b[i][1]);
}

export function moveParts(ids: string[], dx: number, dy: number): void {
  const set = new Set(ids);
  const doc = appStore.get().project.circuit;
  // 挪完元件后，带手排拐点的线要把首 / 末拐点重新挂回引脚的横 / 竖延长线（见 reanchorVia）——
  // 否则拐点钉在原地、首尾斜着乱绕（例程手排的那些拐点一挪就散）。中间拐点不动，只把两端贴回新引脚的延长线。
  // 贴轴按「挪之前这段是横着走还是竖着走」保住那根轴（old 传挪之前的引脚位置），
  // 之后再套 orthogonalizeVia 兜底：任何漏网的斜段就地补成直角——和画布拖动预览（Canvas geomOf）
  // 同一套「贴轴 + 兜底」，拖动中是什么形状，松手后就是什么形状。
  const after = (p: PartInst): PartInst => (set.has(p.id) ? { ...p, x: Math.round(p.x + dx), y: Math.round(p.y + dy) } : p);
  const pinAt = (partId: string, pinName: string): { x: number; y: number } | null => {
    const p = doc.parts.find((q) => q.id === partId);
    // defOf 而不是 PART_DEFS：接线点（拖它的时候两头接的线也要跟着挂回新位置）不在 PART_DEFS 里
    return p ? pinPosition(after(p), defOf(p), pinName) : null;
  };
  const pinBefore = (partId: string, pinName: string): { x: number; y: number } | null => {
    const p = doc.parts.find((q) => q.id === partId);
    return p ? pinPosition(p, defOf(p), pinName) : null;
  };
  const circuit: CircuitDoc = {
    ...doc,
    parts: doc.parts.map((p) => after(p)),
    wires: doc.wires.map((w) => {
      if (!w.via || !w.via.length) return w;
      const aMoved = set.has(w.a.part);
      const bMoved = set.has(w.b.part);
      if (!aMoved && !bMoved) return w;
      const a = pinAt(w.a.part, w.a.pin);
      const b = pinAt(w.b.part, w.b.pin);
      if (!a || !b) return w;
      const re = orthogonalizeVia(
        reanchorVia(w.via, a, b, aMoved, bMoved, { a: pinBefore(w.a.part, w.a.pin), b: pinBefore(w.b.part, w.b.pin) }),
        a,
        b,
      );
      if (samePts(re, w.via)) return w;
      if (!re.length) {
        const { via: _v, ...rest } = w;
        return rest as Wire;
      }
      return { ...w, via: re };
    }),
  };
  applyCircuit(circuit);
}

export function setPartProps(id: string, patch: Record<string, string | number | boolean>): void {
  const doc = appStore.get().project.circuit;
  applyCircuit({ ...doc, parts: doc.parts.map((p) => (p.id === id ? { ...p, props: { ...(p.props ?? {}), ...patch } } : p)) });
}

export function setPartLabel(id: string, label: string): void {
  const doc = appStore.get().project.circuit;
  applyCircuit({ ...doc, parts: doc.parts.map((p) => (p.id === id ? { ...p, label: label.trim() || undefined } : p)) });
}

/** 连一根线。id 可以由调用方（画布的拖线预览）先定好：自动走线的错位量按 id 算，
 *  预览和松手后的正式线用同一个 id，形状就完全一致，松手不会跳一下 */
export function addWire(a: PinRef, b: PinRef, id: string = newId('w')): void {
  if (a.part === b.part && a.pin === b.pin) return;
  const doc = appStore.get().project.circuit;
  // 接线点就是「一个点上接好几根线」的地方：有一端是接线点就不判重（12-17 接线点）
  const typeOf = new Map(doc.parts.map((p) => [p.id, p.type] as const));
  const toJunction = typeOf.get(a.part) === JUNCTION_TYPE || typeOf.get(b.part) === JUNCTION_TYPE;
  const dup = toJunction
    ? false
    : doc.wires.some(
        (w) => (w.a.part === a.part && w.a.pin === a.pin && w.b.part === b.part && w.b.pin === b.pin) || (w.a.part === b.part && w.a.pin === b.pin && w.b.part === a.part && w.b.pin === a.pin),
      );
  // 重复连线不再静默（2026-12-18 Q41）：以前判重直接 return，学生不知道为什么没连上
  if (dup) {
    notify('warn', '这两个引脚已经连过一根线了，不用重复连。');
    return;
  }
  const wire: Wire = { id, a, b };
  applyCircuit({ ...doc, wires: [...doc.wires, wire] });
  appStore.set({ selectedWire: wire.id, selected: [] });
}

/**
 * 把拖着的线头直接接到一根导线的中间（T 形分支，12-17 接线点）：
 * 那根线在落点处拆成两根、中间放一个接线点（splitWireAt：离引脚太近 / 找不到线时回 null，这次连接就不做），
 * 拖的线接到接线点的引脚上。拆线和接线合成**一步**改动：撤销一次就全退回去。
 * pts 传那根线此刻显示的折线（画布 wireGeom 的 pts，两端是引脚位置）。
 * opts.id / opts.via 和 addWire 的一样：画布拖线的预览先定好新线的 id、带着拖出来的拐点，松手以后线不跳。
 * 落点旁边已有接线点时复用它，原线照样拆开。返回新线的 id（没接成返回 null）。
 */
export function connectToWire(
  start: PinRef,
  wireId: string,
  pts: Array<[number, number]>,
  x: number,
  y: number,
  opts: { id?: string; via?: Array<[number, number]> } = {},
): string | null {
  const doc = appStore.get().project.circuit;
  const r = splitWireAt(doc, wireId, pts, x, y);
  if (!r) return null;
  const j = r.doc.parts.find((p) => p.id === r.pin.part);
  if (!j || (start.part === j.id && start.pin === r.pin.pin)) return null;
  // 拖到接线点上的那个拐点就是接线点本身：离它太近的拐点去掉，不留长度为 0 的段
  const via = (opts.via ?? []).filter(([vx, vy]) => Math.hypot(vx - j.x, vy - j.y) > 0.25);
  // 预览是一条直线（一个拐点都没有）：放一个线段中点当拐点，强制就走这条直线
  // （不写拐点它会回自动走线——拆出来的两半登记的车道把终点堵着，会退回 Z 形，和拖的时候看到的不是一条线）
  if (opts.via && via.length === 0) {
    const inst = r.doc.parts.find((p) => p.id === start.part);
    const sp = inst ? pinPosition(inst, defOf(inst), start.pin) : null;
    if (sp) via.push([(sp.x + j.x) / 2, (sp.y + j.y) / 2]);
  }
  const wire: Wire = { id: opts.id ?? newId('w'), a: start, b: r.pin, ...(via.length ? { via } : {}) };
  applyCircuit({ ...r.doc, wires: [...r.doc.wires, wire] });
  appStore.set({ selectedWire: wire.id, selected: [] });
  return wire.id;
}

/** 一次删掉几样东西才出「删了……[撤销]」的提示：只删一根线、一个没连线的元件不打扰 */
const DELETE_NOTICE_MIN = 2;
/** 带「撤销」的那条提示停多久：比普通提示（7 秒）长，够看清删了什么 */
const DELETE_NOTICE_MS = 12000;

function deletedText(parts: number, wires: number): string {
  const what: string[] = [];
  if (parts > 0) what.push(`${parts} 个元件`);
  if (wires > 0) what.push(`${wires} 根线`);
  return `删了 ${what.join('、')}`;
}

/** 提示条上那颗「撤销」：电路还是删完那一下的那一份才撤（撤的就是这一步）。
 *  后来又改过的话，再撤撤掉的是别的改动，学生看不懂——不撤，说一声 */
function undoThisDelete(after: CircuitDoc): () => void {
  return () => {
    if (appStore.get().project.circuit !== after) {
      notify('info', '电路后来又改过，这一步撤销不了。要撤销最近的改动，按 Ctrl+Z');
      return;
    }
    undoCircuit();
  };
}

export function deleteSelection(): void {
  const { selected, selectedWire, project } = appStore.get();
  if (!selected.length && !selectedWire) return;
  const ids = new Set(selected);
  const before = project.circuit;
  const after = pruneJunctions({
    ...before,
    parts: before.parts.filter((p) => !ids.has(p.id)),
    wires: before.wires.filter((w) => w.id !== selectedWire && !ids.has(w.a.part) && !ids.has(w.b.part)),
  });
  applyCircuit(after);
  appStore.set({ selected: [], selectedWire: null });
  // 一次删了好几样（全选再按 Delete 这种）：当场照删、不弹框，提示条上写删了多少、带一颗「撤销」（12-19 作者定的）。
  // 接线点不算元件（和「已撤销：……」那句同一个数法）
  const real = (doc: CircuitDoc): number => doc.parts.filter((p) => p.type !== JUNCTION_TYPE).length;
  const parts = real(before) - real(after);
  const wires = before.wires.length - after.wires.length;
  if (parts + wires < DELETE_NOTICE_MIN) return;
  notify('info', deletedText(parts, wires), undefined, { label: '撤销', run: undoThisDelete(after) }, DELETE_NOTICE_MS);
}

/** 复制选中的元件（可以一次多个）：参数照抄，显示名不抄（让它自动编号），连线不带过去；副本往右下挪一点并保持选中 */
export function duplicateSelection(): void {
  const { selected, project } = appStore.get();
  if (!selected.length) return;
  const set = new Set(selected);
  const copies: PartInst[] = [];
  for (const { label: _label, ...rest } of project.circuit.parts) {
    if (set.has(rest.id)) copies.push({ ...rest, id: newId(), x: rest.x + 24, y: rest.y + 24, props: { ...(rest.props ?? {}) } });
  }
  applyCircuit({ ...project.circuit, parts: [...project.circuit.parts, ...copies] });
  appStore.set({ selected: copies.map((c) => c.id), selectedWire: null });
}

export function select(ids: string[], wire: string | null): void {
  appStore.set({ selected: ids, selectedWire: wire });
}

/** 给画布用的：元件显示名 */
export function partLabel(inst: PartInst, doc: CircuitDoc): string {
  return labelFor(inst, doc);
}

/**
 * 翻转选中的元件（axis = 'h' 左右镜像 / 'v' 上下镜像）。
 * 外观和引脚的画布位置跟着翻，电气连接不变（还是那几个引脚、还是那几根线）；
 * 连着的线端点自动跟到新引脚位置，带手排拐点的线见 rewireAfterFlip（脚没动的线不动，脚动了的线拐点跟着镜像再拉直）。
 * 同一个轴翻两次等于没翻；走 applyCircuit，撤销 / 重做照常可用。
 */
export function flipParts(ids: string[], axis: 'h' | 'v'): void {
  if (!ids.length) return;
  const set = new Set(ids);
  const doc = appStore.get().project.circuit;
  // 学生按的是「屏幕上」左右翻 / 上下翻。元件横过来以后（转过 90° / 270°）它自己的左右已经不是屏幕的左右，
  // 这时换一个轴翻，屏幕上看到的才是学生要的那个方向（先翻转后旋转：左右镜像再转 90° ＝ 先上下翻再转 90°）。
  // 线上的拐点是屏幕坐标，照旧按屏幕上的那个轴镜像。
  const parts = doc.parts.map((p) => {
    if (!set.has(p.id)) return p;
    const screenAxis = rotOf(p) % 2 === 1 ? (axis === 'h' ? 'v' : 'h') : axis;
    return toggleFlip(p, screenAxis);
  });
  applyCircuit({ ...doc, parts, wires: rewireAfterFlip(doc.parts, parts, doc.wires, set, axis) });
}

/**
 * 手动设置一根导线的拐点（画布上拖拐点 / 拖段 / 双击插点用）。
 * via 传 null 或空数组 = 删掉手排拐点，恢复自动走线。拐点只影响画法，电气连接不变。
 * 和现状一模一样就不动（免得多出一步没有变化的撤销）。
 */
export function setWireVia(wireId: string, via: Array<[number, number]> | null): void {
  const doc = appStore.get().project.circuit;
  let changed = false;
  const wires = doc.wires.map((w) => {
    if (w.id !== wireId) return w;
    const clean = (via ?? [])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      .map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]);
    if (!clean.length) {
      if (!w.via) return w;
      changed = true;
      const { via: _drop, ...rest } = w;
      return rest as Wire;
    }
    if (w.via && samePts(w.via, clean)) return w;
    changed = true;
    return { ...w, via: clean };
  });
	if (!changed) return;
	applyCircuit({ ...doc, wires });
}

/**
 * 旋转选中的元件（dir = 1 顺时针 / -1 逆时针，每步 90°）。
 * 外观、引脚位置、可点热区跟着转，电气连接不变（还是那几个引脚、还是那几根线）；
 * 元件的中心原地不动——90° / 270° 占位宽高对调时原点跟着挪半个差值（见 rotateInst），
 * 转 4 次回到原样，转回 0 时把 rot 字段去掉、存盘干净。
 * 连着的线端点自动跟到新引脚位置，带手排拐点的线见 rewireAfterRotate：
 * 拐点跟着元件朝同一个方向转 90°、首尾挂回引脚的横 / 竖线上（脚没挪位置的线不动）——
 * 和翻转的 rewireAfterFlip 共用同一套规矩。走 applyCircuit，撤销 / 重做照常可用。
 */
export function rotateParts(ids: string[], dir: 1 | -1): void {
	if (!ids.length) return;
	const set = new Set(ids);
	const doc = appStore.get().project.circuit;
	const parts = doc.parts.map((p) => {
		if (!set.has(p.id)) return p;
		const def = PART_DEFS[p.type];
		return def ? rotateInst(p, def, dir) : p;
	});
	applyCircuit({ ...doc, parts, wires: rewireAfterRotate(doc.parts, parts, doc.wires, set, dir) });
}
