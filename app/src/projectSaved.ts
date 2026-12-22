/**
 * “上一次保存（或载入例程、从文件夹打开、从文件导入）时工程的内容”，拿它和现在的内容比，知道有没有没保存的改动。
 *
 * 按内容比、不按对象引用：
 *  - 改了又改回去，算没改；
 *  - 基线跟着草稿一起记在本机，关掉软件再打开还认得（上次改了没保存的，一打开小点就亮）。
 * 之前是按对象引用比的：刚打开软件（基线是空的）、刚载入例程（基线被清掉）这两种最常见的情形下，
 * “未保存”的小点永远不亮——12-16 人性化审核发现，学生改半天没有任何“还没存”的提醒。
 *
 * 单独放一个文件，是因为整体换掉工程的入口（载入例程、导入，在 actions.ts / ProjectButtons.tsx）也要能动它，
 * 而 actions 不该反过来引用组件。
 */
import { appStore, type Project } from './store';

const LS_BASELINE = 'sncc.projectBaseline.v1';

/** 基线（序列化的工程内容）。null = 没有基线：这份实验在文件夹里没有对应的文件了（比如被删了），一律算有没保存的改动 */
let baseline: string | null = null;
/** 最近一次记下的那个工程对象：和它还是同一个对象就不用再序列化一遍 */
let baselineRef: Project | null = null;
let cache: { ref: Project; text: string } | null = null;
let inited = false;

function textOf(project: Project): string {
  if (!cache || cache.ref !== project) cache = { ref: project, text: JSON.stringify(project) };
  return cache.text;
}

function persist(): void {
  try {
    if (baseline !== null) localStorage.setItem(LS_BASELINE, baseline);
    else localStorage.removeItem(LS_BASELINE);
  } catch {
    // 存不了就不记基线，下次打开把恢复出来的草稿当基线
  }
}

function init(): void {
  if (inited) return;
  inited = true;
  try {
    const raw = localStorage.getItem(LS_BASELINE);
    if (raw) {
      baseline = raw;
      return;
    }
  } catch {
    // 读不了就当没有
  }
  // 第一次用（或者老版本没记过）：把现在这份——自动恢复的草稿，或者全新的空实验——当作基线
  baseline = textOf(appStore.get().project);
  persist();
}

/** 最近一次记作基线的工程对象（没记过为 null）。判断“有没有没保存的改动”请用 isProjectDirty */
export function getSavedProject(): Project | null {
  init();
  return baselineRef;
}

/** 记下“这个工程的内容已经保存过”。传 null = 它在文件夹里的文件没了，之后的改动一律算没保存 */
export function setSavedProject(project: Project | null): void {
  inited = true;
  baselineRef = project;
  const next = project ? textOf(project) : null;
  if (next === baseline) return;
  baseline = next;
  persist();
}

/** 现在的工程和上一次保存的内容一样不一样 */
export function isProjectDirty(): boolean {
  init();
  const project = appStore.get().project;
  if (baselineRef === project) return false;
  if (baseline === null) return true;
  return textOf(project) !== baseline;
}
