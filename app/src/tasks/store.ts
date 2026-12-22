/**
 * 课堂任务卡的状态（小仓库，只管任务卡这一摊）：
 *  - 现在做着的任务（打开任务卡后放进来的；工作台的任务条和面板都读它）
 *  - 要求清单的勾选（存 sncc.tasks.v1，按任务卡 id；任务条上点一下就记下）
 *  - 学生自己填的名字 / 班级（全软件共用一份，下次交作业自动带上；只存这两个，别的个人信息不碰）
 *  - 交作业的提交编号（按任务卡 id，服务靠它认出「同一个人的重交」）
 *  - 「打开面板并切到某个页签」的请求（任务条的按钮 → 面板，隔着 openHomePanel 传个话）
 * 本机存储读写都 try/catch：存不下（无痕模式 / 写满）就只在这次开着的时候有用，别把界面带停。
 */
import { useSyncExternalStore } from 'react';
import { loadStudentIdentity, saveStudentIdentity, type StudentIdentity } from '../studentIdentity';
import { newTaskId, type TaskFile } from './types';

// ───────────── 现在做着的任务 ─────────────

let current: TaskFile | null = null;
const taskSubs = new Set<() => void>();

export function setCurrentTask(task: TaskFile): void {
  current = task;
  for (const cb of [...taskSubs]) cb();
}

export function getTask(): TaskFile | null {
  return current;
}

/** React 用：现在做着的任务（没打开任务卡是 null） */
export function useTask(): TaskFile | null {
  return useSyncExternalStore(
    (cb) => {
      taskSubs.add(cb);
      return () => {
        taskSubs.delete(cb);
      };
    },
    () => current,
  );
}

// ───────────── 要求清单的勾选（sncc.tasks.v1，按任务卡 id）─────────────

const LS_CHECKS = 'sncc.tasks.v1';

function loadAllChecks(): Record<string, boolean[]> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_CHECKS) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, boolean[]> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(v) && v.every((x) => typeof x === 'boolean')) out[id] = v as boolean[];
    }
    return out;
  } catch {
    return {};
  }
}

function persistChecks(all: Record<string, boolean[]>): void {
  try {
    localStorage.setItem(LS_CHECKS, JSON.stringify(all));
  } catch {
    // 存不下就只留在内存里
  }
}

/** 读一个任务的勾选（长度补齐 / 裁到正好 count 个，false 开头） */
export function loadChecks(taskId: string, count: number): boolean[] {
  const saved = loadAllChecks()[taskId] ?? [];
  const out: boolean[] = [];
  for (let i = 0; i < count; i += 1) out[i] = saved[i] === true;
  return out;
}

/** 勾上 / 取消一条要求。回勾选后的那份数组（长度和 requirements 一致，由调用方保证 index 合法） */
export function setCheck(taskId: string, index: number, done: boolean): boolean[] {
  const all = loadAllChecks();
  const saved = all[taskId] ?? [];
  // 写成没有空洞的数组：稀疏数组存盘会变成 null，读回来就会被整条当坏数据丢掉
  const list: boolean[] = [];
  const len = Math.max(index + 1, saved.length);
  for (let i = 0; i < len; i += 1) list[i] = saved[i] === true;
  list[index] = done;
  all[taskId] = list;
  persistChecks(all);
  checksVersion += 1;
  for (const cb of [...checkSubs]) cb();
  return loadChecks(taskId, len);
}

let checksVersion = 0;
const checkSubs = new Set<() => void>();

function subscribeChecks(cb: () => void): () => void {
  checkSubs.add(cb);
  return () => {
    checkSubs.delete(cb);
  };
}

/** React 用：某个任务的勾选（别处勾了会自动重画）。toggle(i) 勾上 / 取消第 i 条 */
export function useChecks(taskId: string, count: number): [boolean[], (index: number) => void] {
  useSyncExternalStore(subscribeChecks, () => checksVersion);
  const checks = loadChecks(taskId, count);
  const toggle = (index: number): void => {
    setCheck(taskId, index, !loadChecks(taskId, count)[index]);
  };
  return [checks, toggle];
}

// ───────────── 学生自己填的名字 / 班级（全软件共用一份，见 studentIdentity.ts）─────────────

export type StudentInfo = StudentIdentity;

export function loadStudent(): StudentInfo {
  return loadStudentIdentity();
}

export function saveStudent(info: StudentInfo): void {
  saveStudentIdentity(info);
}

// ───────────── 交作业的提交编号（sncc.submission.v1，按任务卡 id）─────────────
// 每份作业第一次交的时候生成一个，以后重交都带着它：本机服务靠它认出「这是同一个人的那份」，新的替换旧的；
// 同名同班的另一个人编号不同，谁也不覆盖谁（service/src/handout.ts）。只是个随机串，不含任何个人信息。

const LS_SUBMISSION = 'sncc.submission.v1';

function newSubmissionId(): string {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function loadAllSubmissionIds(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_SUBMISSION) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string' && v) out[id] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** 这份作业的提交编号（没有就现生成一个并记下来；存不下就只在这次开着的时候有用） */
export function loadSubmissionId(taskId: string): string {
  const all = loadAllSubmissionIds();
  const got = all[taskId];
  if (got) return got;
  const fresh = newSubmissionId();
  all[taskId] = fresh;
  try {
    localStorage.setItem(LS_SUBMISSION, JSON.stringify(all));
  } catch {
    // 存不下：这次交的带得上，下次重交会多出一份「名字 (2)」，不会丢谁的
  }
  return fresh;
}

// ───────────── 老师重发同一份作业：按内容记编号（sncc.task.identity.v1）─────────────
// 同一份作业点两次「发出去」，编号和创建时间不变 → 两次的文件内容一字不差 → 本机服务认出是同一份，
// 直接替换，不再另存「流水灯 (2)」。改了内容再发（换基础例程、改要求）：编号不同服务照旧另存「(2)」，旧版还在——这个保护不动。
// 记法：把作业内容（除编号/创建时间外）算个指纹，按指纹记编号。关了面板再开、隔天重发同样内容，都拿回同一个编号；
// 编号按内容绑定，不会串到别的作业上。学生的要求勾选、提交编号都按任务编号存——编号稳，这些才对得上。

export interface TaskIdentity {
  id: string;
  createdAt: number;
}

const LS_TASK_IDENTITY = 'sncc.task.identity.v1';
const TASK_IDENTITY_MAX = 50;

/** 内容指纹（FNV-1a 32 位 + 长度；只为对上「上次发过的这份」，不是安全哈希） */
function contentKey(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i += 1) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}-${body.length}`;
}

function loadIdentities(): Record<string, TaskIdentity> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_TASK_IDENTITY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, TaskIdentity> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const o = v as { id?: unknown; createdAt?: unknown };
      if (typeof o?.id === 'string' && o.id && typeof o.createdAt === 'number' && Number.isFinite(o.createdAt)) out[k] = { id: o.id, createdAt: o.createdAt };
    }
    return out;
  } catch {
    return {};
  }
}

function persistIdentities(all: Record<string, TaskIdentity>): void {
  try {
    localStorage.setItem(LS_TASK_IDENTITY, JSON.stringify(all));
  } catch {
    // 存不下就只在这次开着的时候有用：面板里把编号写回了草稿，同一次开着点两下还是不会出「(2)」
  }
}

/** 只留最近 TASK_IDENTITY_MAX 条（按创建时间），别记一屏幕旧的 */
function pruneIdentities(all: Record<string, TaskIdentity>): Record<string, TaskIdentity> {
  const entries = Object.entries(all);
  if (entries.length <= TASK_IDENTITY_MAX) return all;
  return Object.fromEntries(entries.sort((a, b) => a[1].createdAt - b[1].createdAt).slice(-TASK_IDENTITY_MAX));
}

/**
 * 给一份要发出去的作业定编号：这份内容以前发过就拿回上次的编号和创建时间（文件一字不差，服务不再另存「(2)」）；
 * 没发过就新造一个并记下来。`assigned` 传草稿里已有的编号（打开已有作业接着改，或这次开着面板时发过）——
 * 有它就沿用它，并把「这份内容 ↔ 这个编号」也记下来，下次重发同样的内容照样拿回它。
 * body 是出去的作业内容去掉编号/创建时间后的 JSON 文本（调用方拼好传进来）。
 */
export function stableTaskIdentity(body: string, now: number, assigned?: TaskIdentity): TaskIdentity {
  const key = contentKey(body);
  const all = loadIdentities();
  if (assigned) {
    all[key] = assigned;
    persistIdentities(pruneIdentities(all));
    return assigned;
  }
  const got = all[key];
  if (got) return got;
  const fresh: TaskIdentity = { id: newTaskId(now), createdAt: now };
  all[key] = fresh;
  persistIdentities(pruneIdentities(all));
  return fresh;
}

// ───────────── 「打开面板并切到某页签」的请求 ─────────────

export type TaskTab = 'do' | 'make';

export interface TabRequest {
  tab: TaskTab;
  /** 每次请求 +1，面板靠它知道「有新请求来了」 */
  n: number;
  /** 「交作业」按钮会让面板滚到交作业那张卡：每请求一次 +1 */
  submitFocus: number;
}

let tabReq: TabRequest = { tab: 'do', n: 0, submitFocus: 0 };
const tabSubs = new Set<() => void>();

export function requestTaskTab(tab: TaskTab, focusSubmit = false): void {
  tabReq = { tab, n: tabReq.n + 1, submitFocus: focusSubmit ? tabReq.submitFocus + 1 : tabReq.submitFocus };
  for (const cb of [...tabSubs]) cb();
}

export function getTabRequest(): TabRequest {
  return tabReq;
}

let seenSubmitFocus = 0;
/** 面板用：这次请求是不是带着「滚到交作业」来的（是就滚过去亮一下，并且只亮这一次）。
 *  放在模块级：面板关掉会卸载，ref 记不住上回看到哪 */
export function consumeSubmitFocusRequest(): boolean {
  if (tabReq.submitFocus === seenSubmitFocus) return false;
  seenSubmitFocus = tabReq.submitFocus;
  return true;
}

/** React 用：最近一次页签请求 */
export function useTabRequest(): TabRequest {
  return useSyncExternalStore(
    (cb) => {
      tabSubs.add(cb);
      return () => {
        tabSubs.delete(cb);
      };
    },
    () => tabReq,
  );
}
