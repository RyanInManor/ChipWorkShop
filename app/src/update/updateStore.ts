/**
 * 更新这一块在界面里的状态和行为。
 * 自带一个小仓库（appStore 是别人的地盘，不往里加字段）：轮询 /api/update/status、
 * 处理拖进窗口的 zip、更新完成后的提示，都在这里。
 */
import { useSyncExternalStore } from 'react';
import { extractZipEntry, readZipIndex } from '../../../service/src/update/zipReader';
import { flushDraft, notify } from '../store';
import { shutdownApp } from '../api';
import { hostBridge, requestExit } from '../windowBridge';
import {
  applyUpdate,
  checkUpdateNow,
  fetchUpdateStatus,
  installUpdateFile,
  prepareUpdate,
  setAutoCheck,
  type UpdateStatus,
} from './updateClient';

type Listener = () => void;

export interface UpdateUiState {
  /** 服务回报的更新状态（服务还没起来 / 旧版本服务没有这套接口时是 null） */
  status: UpdateStatus | null;
  /** 窗口现在有没有 zip 拖在上面（显示「松手，更新到 X.Y.Z」那层） */
  dragActive: boolean;
  /** 拖上来的包里读到的版本号（读不到就是 null，提示里不给版本号） */
  dragVersion: string | null;
  /** 拖入的包正在交给服务检查 */
  dropBusy: boolean;
  /** 手动检查过后：没查到新版时显示「已经是最新版本」 */
  manualCheckDone: boolean;
  /** 手动检查时电脑断着网：显示「没连上网，查不了」，不说「已经是最新版本」（Q33） */
  netCheckFailed: boolean;
}

function createStore(initial: UpdateUiState) {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<UpdateUiState>): void {
      state = { ...state, ...patch };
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

export const updateStore = createStore({
  status: null,
  dragActive: false,
  dragVersion: null,
  dropBusy: false,
  manualCheckDone: false,
  netCheckFailed: false,
});

/** 组件里读更新状态（和 useApp 一个用法：selector 返回稳定的引用，别在里面新建对象） */
export function useUpdate<R>(selector: (s: UpdateUiState) => R): R {
  return useSyncExternalStore(updateStore.subscribe, () => selector(updateStore.get()));
}

/** 拖放提示的文字：知道版本号就带上（拖的是真更新包时能读到包里的 update.json） */
export function updateOverlayText(version: string | null): string {
  return version ? `松手，更新到 ${version}` : '松手，更新芯工坊';
}

/** 名字像不像一个更新包（.zip 才走更新的路；别的文件该干嘛干嘛） */
export function isUpdateZipName(name: string): boolean {
  return /\.zip$/i.test(name);
}

/** 字节数给人看的写法（下载进度用） */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

// ───────────── 浏览器里也能用的 zip 解压（读包里的版本号用） ─────────────

async function browserInflate(data: Uint8Array): Promise<Uint8Array> {
  // Chromium 的 DecompressionStream（Node 18+ 也有）：raw deflate，和 zip 条目对得上
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 偷看 zip 里的 update.json，拿版本号。任何一步不对都返回 null（提示里就不带版本号） */
export async function peekZipVersion(file: File): Promise<string | null> {
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const index = readZipIndex(buf);
    const entry = index.entries.find((e) => e.name === 'update.json');
    if (!entry) return null;
    const data = await extractZipEntry(buf, entry, browserInflate);
    const parsed = JSON.parse(new TextDecoder().decode(data)) as { version?: unknown };
    return typeof parsed.version === 'string' && /^\d+\.\d+\.\d+$/.test(parsed.version) ? parsed.version : null;
  } catch {
    return null;
  }
}

// ───────────── 拖放 ─────────────

let dragSession = 0;
let peekStarted = false;

/**
 * 有 zip 拖到窗口上了（App.tsx 的 dragover 会调，鼠标动一下就来一次）。
 * 只在第一次进来时读包里的版本号（读文件要几毫秒，不能跟着事件刷）；读到就显示「松手，更新到 X.Y.Z」。
 */
export function updateDragOver(file: File): void {
  if (!isUpdateZipName(file.name)) return;
  if (!updateStore.get().dragActive) {
    updateStore.set({ dragActive: true });
    peekStarted = false;
  }
  if (peekStarted) return;
  peekStarted = true;
  const session = ++dragSession;
  void peekZipVersion(file).then((v) => {
    const s = updateStore.get();
    if (session === dragSession && s.dragActive && v && v !== s.dragVersion) updateStore.set({ dragVersion: v });
  });
}

/** 拖走了 / 松手了：把那层提示收掉（下一次拖进来重新读版本号） */
export function updateDragEnd(): void {
  dragSession++;
  peekStarted = false;
  const s = updateStore.get();
  if (s.dragActive || s.dragVersion) updateStore.set({ dragActive: false, dragVersion: null });
}

/** 松手了：把这个 zip 交给服务（校验 + 暂存）。返回 true 表示这个文件归更新流程管 */
export async function updateDrop(file: File): Promise<boolean> {
  if (!isUpdateZipName(file.name)) return false;
  updateDragEnd();
  if (updateStore.get().dropBusy) return true;
  updateStore.set({ dropBusy: true });
  try {
    const status = await installUpdateFile(file);
    updateStore.set({ status, manualCheckDone: false });
    if (status.readyVersion) {
      notify('info', `更新包检查过了，${status.readyVersion} 已准备好。点「设置 → 重启并更新」完成安装。`, 'success');
    }
  } catch (e) {
    notify('error', `这个更新包装不了：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    updateStore.set({ dropBusy: false });
  }
  return true;
}

// ───────────── 设置面板里的动作 ─────────────

export async function checkNow(): Promise<void> {
  const s = updateStore.get();
  if (s.status?.busy) return;
  // 断没断网只有界面这头看得到（navigator.onLine）：服务查网络源失败是静默的，回来一律「没有新版」，
  // 断着网的学生会看到「已经是最新版本」——错误结论。断网也照样问服务：更新源里还有 U 盘扫描那条路
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  try {
    const status = await checkUpdateNow();
    const netMiss = offline && !status.available;
    updateStore.set({ status, manualCheckDone: !status.available && !netMiss, netCheckFailed: netMiss });
    if (status.available) {
      const first = status.available.notes[0] ? `：${status.available.notes[0]}` : '';
      notify('info', `有新版本 ${status.available.version}${first}`, 'update');
    }
  } catch {
    updateStore.set({ netCheckFailed: false });
    notify('error', '检查更新没成功（本机服务没应答）。');
  }
}

export async function prepare(): Promise<void> {
  try {
    const status = await prepareUpdate();
    updateStore.set({ status, manualCheckDone: false });
  } catch (e) {
    notify('error', `准备更新没成功：${e instanceof Error ? e.message : String(e)}`);
    void refresh();
  }
}

export function setAuto(on: boolean): void {
  const s = updateStore.get();
  updateStore.set({ status: s.status ? { ...s.status, autoCheck: on } : s.status });
  void setAutoCheck(on)
    .then((status) => updateStore.set({ status }))
    .catch(() => undefined);
}

/**
 * 「重启并更新」：服务那边已经把应用脚本跑起来了，这里让软件马上退出——
 * 更新不丢任何东西（实验、草稿、设置都不在软件文件夹里），所以不问「有没有没保存的改动」，直接关。
 */
export async function applyNow(): Promise<void> {
  const s = updateStore.get();
  if (!s.status?.readyVersion || s.status.busy) return;
  try {
    await applyUpdate();
  } catch (e) {
    notify('error', `更新没启动起来：${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  flushDraft();
  if (hostBridge()) {
    document.documentElement.dataset.exiting = '1';
    requestExit();
    return;
  }
  // 浏览器 / 备用窗口：没有谁替我们关窗口，留一屏说明，服务关掉后装完会自动开新的桌面窗口
  document.documentElement.dataset.exiting = '1';
  const done = document.createElement('div');
  done.className = 'exited';
  done.textContent = '正在更新芯工坊，装好会自动打开。这个窗口可以关掉了。';
  document.body.appendChild(done);
  shutdownApp().catch(() => undefined);
}

// ───────────── 后台轮询 ─────────────

let watcherStarted = false;

/** 拉一次状态并对「只提示一次」的事弹提示（更新完成、上次更新失败、发现新版本） */
async function refresh(): Promise<void> {
  try {
    const status = await fetchUpdateStatus();
    updateStore.set({ status });
  } catch {
    // 服务不在 / 还是旧版本服务：界面就只显示版本号，不显示更新块
  }
}

const seen = { justUpdated: '' as string, lastFailure: '' as string, available: '' as string };

function announce(status: UpdateStatus): void {
  if (status.justUpdated && status.justUpdated !== seen.justUpdated) {
    seen.justUpdated = status.justUpdated;
    notify('info', `已更新到 ${status.justUpdated}。实验、草稿和设置都没有动。`);
  }
  if (status.lastFailure && status.lastFailure !== seen.lastFailure) {
    seen.lastFailure = status.lastFailure;
    notify('warn', status.lastFailure);
  }
  if (status.available && status.available.version !== seen.available && status.available.version !== status.readyVersion) {
    seen.available = status.available.version;
    const first = status.available.notes[0] ? `：${status.available.notes[0]}` : '';
    const where = status.available.from === 'net' ? '到「设置」里点「更新」' : '到「设置」里点「更新」';
    notify('info', `发现新版本 ${status.available.version}${first}，${where}。`, 'update');
  }
}

/**
 * 界面一进来就调一次（App.tsx）：开始轮询更新状态。
 * 平时每 8 秒一次；服务正忙（下载 / 暂存 / 检查）时加快到 0.6 秒，进度条才动得起来。
 */
export function startUpdateWatcher(): void {
  if (watcherStarted) return;
  watcherStarted = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async (): Promise<void> => {
    try {
      await refresh();
      announce(updateStore.get().status as UpdateStatus);
    } catch {
      // 静默
    }
    const st = updateStore.get().status;
    const interval = st && (st.busy || st.phase !== 'idle') ? 600 : 8000;
    timer = setTimeout(() => void tick(), interval);
  };
  void tick();
  // 页面关掉时把最后一个定时器清掉（测试环境里防止挂着）
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      if (timer) clearTimeout(timer);
    });
  }
}
