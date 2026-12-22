/**
 * 老师把学生交来的文件「拖进窗口」→ 直接送进「收作业汇总」（主会话 App.tsx 的拖放处理调 dropHandins）。
 * 这里只是个传话的小仓库：文件先排队，面板开着就立刻收，没开就先把面板打开（学情报告 → 收作业汇总），
 * 等它挂出来再把排队的文件交过去。收文件、汇成绩单都在 TeacherCollect.tsx。
 * 另带两件小事：① 拖整个文件夹到窗口别处（浏览器给不出文件，原来静默没反应）给一句提示（watchFolderDrops）；
 * ② 学情报告「上次看的页签」的记 / 取（loadReportTab / saveReportTab，记在 sncc.report.tab.v1）。
 */
import { useSyncExternalStore } from 'react';
import { openHomePanel } from '../home/panels';
import { notify } from '../store';
import { isHandoutCollectable } from '../tasks/handout';

let queue: File[] = [];
/** 每来一批 +1：面板靠它知道「有新的一批到了」 */
let batch = 0;
const subs = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

/** 主会话调：有人把作业 / 学习记录文件拖进了窗口。只收认得的两种（.sncchomework.json / .snccreport.json），回收下几个 */
export function dropHandins(files: File[]): number {
  const got = files.filter((f) => isHandoutCollectable(f.name));
  if (got.length === 0) return 0;
  queue.push(...got);
  batch += 1;
  openHomePanel('learn-report');
  for (const cb of [...subs]) cb();
  return got.length;
}

/** React 用：现在排着队还没被收走的文件（每次有新的一批都会重画；收走的由 takeDroppedHandins 取走） */
export function useDroppedHandins(): { n: number; files: File[] } {
  useSyncExternalStore(subscribe, () => batch);
  return { n: batch, files: queue };
}

/** 面板收走排队的文件（取走后队伍清空） */
export function takeDroppedHandins(): File[] {
  const got = queue;
  queue = [];
  return got;
}

/* ───────────── 拖文件夹到窗口别处：给一句提示 ───────────── */

/** 这次拖的东西里有没有文件夹（浏览器对文件夹的 files 是空的，要从 items 里摸 entry 看） */
export function dropHasFolder(dt: DataTransfer | null): boolean {
  if (!dt || dt.files.length > 0) return false; // 拖着真文件：窗口那层（App.tsx）本来就会接，别抢话
  for (const item of Array.from(dt.items ?? [])) {
    try {
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) return true;
    } catch {
      // 这一项摸不到 entry，跳过
    }
  }
  return false;
}

let folderWatchOn = false;

function onFolderDragOver(e: DragEvent): void {
  // 允许 drop（浏览器规矩：最后一次 dragover 不 preventDefault，drop 事件根本不会来）；真文件的那次 App.tsx 自己也会拦
  if (dropHasFolder(e.dataTransfer)) e.preventDefault();
}

function onFolderDrop(e: DragEvent): void {
  if (!dropHasFolder(e.dataTransfer)) return;
  const el = e.target as Element | null;
  if (el?.closest?.('.rp-drop')) return; // 拖到「收作业汇总」的虚线框上：那块自己会收（递归读文件夹），别再喊一嗓子
  notify('info', '收作业请把文件夹拖到「收作业汇总」面板上：功能条 → 学情报告 → 收作业汇总，拖到那块的虚线框里');
}

/**
 * 装一次「文件夹拖到窗口别处」的提示监听（工作台的作业条挂出来时调；装过就不重复装）。
 * 只提示不动手：真要把文件夹在窗口别处也接住（递归收进来），得改 App.tsx 的拖文件入口——那是别人的文件。
 */
export function watchFolderDrops(): void {
  if (folderWatchOn) return;
  folderWatchOn = true;
  window.addEventListener('dragover', onFolderDragOver, true);
  window.addEventListener('drop', onFolderDrop, true);
}

/* ───────────── 学情报告「上次看的页签」 ───────────── */

export type ReportTab = 'mine' | 'collect';

const LS_REPORT_TAB = 'sncc.report.tab.v1';

/** 上次看到哪个页签；没记过 / 记坏了是 'mine'（「我的记录」，学生看的那页） */
export function loadReportTab(): ReportTab {
  try {
    return localStorage.getItem(LS_REPORT_TAB) === 'collect' ? 'collect' : 'mine';
  } catch {
    return 'mine';
  }
}

export function saveReportTab(tab: ReportTab): void {
  try {
    localStorage.setItem(LS_REPORT_TAB, tab);
  } catch {
    // 存不下就每次都落在默认页
  }
}
