/**
 * 换实验前“先问没保存的改动”的测试（R08 #1，主会话已修，这里核对数据层的行为）。
 * 三个换实验的入口都要先过 confirmReplace：loadExample（例程下拉 / 启动页今日速览）、
 * importProjectFile（从文件导入 / 拖文件进窗口）、打开对话框走 ProjectButtons.onOpened → openProjectContent
 * （对话框那一路的界面交互用无头浏览器实测，见 work/A5/summary.md；这里测前两个入口）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appStore } from '../src/store';
import { isProjectDirty, setSavedProject } from '../src/projectSaved';
import { importProjectFile, loadExample, parseProjectContent } from '../src/actions';
import type { Project } from '../src/store';

beforeEach(() => {
  // 这些流程都会碰本地存储（草稿、基线、projectFile）：换成假的，不碰真的浏览器存储
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const proj = (name: string, source: string): Project => ({
  name,
  source,
  circuit: { version: 1, parts: [], wires: [] },
  clockHz: 11059200,
  model: 'small',
});

/** 把当前实验弄成“有没保存的改动” */
function makeDirty(): void {
  const p = proj('做了一半的实验', '还没保存的代码');
  appStore.set({ project: p });
  setSavedProject(p);
  appStore.set((s) => ({ project: { ...s.project, source: '又改了一笔' } }));
  expect(isProjectDirty()).toBe(true);
}

/** 例程文件的内容（{ sncc, project } 整包） */
const exampleJson = JSON.stringify({ sncc: '1', project: proj('拖进来的实验', '拖进来的代码') });

/** 等导入流程走到“要学生拿主意”那一步（file.text() 是异步的，多等几拍） */
async function waitConfirm(): Promise<void> {
  for (let i = 0; i < 50 && !appStore.get().confirm; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('#1 换实验前先问：有没保存的改动时弹“要学生拿主意”的框', () => {
  it('载入例程：有改动 → 先问；点“回去保存”就不换，原实验还在', async () => {
    makeDirty();
    const p = loadExample('流水灯', proj('流水灯', '例程代码'));
    await Promise.resolve(); // confirmReplace 里的第一个 await 走完
    expect(appStore.get().confirm?.title).toBe('现在的实验还没保存');
    appStore.get().confirm?.onCancel?.(); // 学生选了“回去保存”
    expect(await p).toBe(false);
    expect(appStore.get().project.source).toBe('又改了一笔'); // 什么都没换
    expect(appStore.get().confirm).toBeNull();
  });

  it('载入例程：没改动 → 不问，直接换，例程记成基线（之后一改小点就亮）', async () => {
    const p0 = proj('空实验', '');
    appStore.set({ project: p0 });
    setSavedProject(p0);
    expect(await loadExample('流水灯', proj('流水灯', '例程代码'))).toBe(true);
    expect(appStore.get().project.name).toBe('流水灯');
    expect(appStore.get().confirm).toBeNull();
    expect(isProjectDirty()).toBe(false);
    appStore.set((s) => ({ project: { ...s.project, source: '改了' } }));
    expect(isProjectDirty()).toBe(true);
  });

  it('载入例程：有改动 → 点“不保存，直接换”就换，且换过的实验清掉“上次存成哪个文件”', async () => {
    makeDirty();
    const p = loadExample('流水灯', proj('流水灯', '例程代码'));
    await Promise.resolve();
    appStore.get().confirm?.onOk?.();
    expect(await p).toBe(true);
    expect(appStore.get().project.name).toBe('流水灯');
    expect(appStore.get().projectFile).toBeNull();
  });

  it('从文件导入（拖文件进窗口走的也是它）：有改动 → 先问；取消就不换', async () => {
    makeDirty();
    const file = new File([exampleJson], '同学的实验.sncc.json', { type: 'application/json' });
    const p = importProjectFile(file);
    await waitConfirm();
    expect(appStore.get().confirm?.title).toBe('现在的实验还没保存');
    appStore.get().confirm?.onCancel?.();
    expect(await p).toBe(false);
    expect(appStore.get().project.source).toBe('又改了一笔');
  });

  it('从文件导入：没改动 → 直接换好，并给一句“打开了实验”的提示', async () => {
    const p0 = proj('空实验', '');
    appStore.set({ project: p0 });
    setSavedProject(p0);
    const file = new File([exampleJson], '同学的实验.sncc.json', { type: 'application/json' });
    expect(await importProjectFile(file)).toBe(true);
    expect(appStore.get().project.name).toBe('拖进来的实验');
    expect(appStore.get().notice?.text).toContain('拖进来的实验');
    expect(isProjectDirty()).toBe(false);
  });

  it('导进来的东西不像实验（不是 JSON / 缺电路）：报中文错、不弹“没保存”的框、不动现在的实验', async () => {
    const p0 = proj('空实验', '');
    appStore.set({ project: p0 });
    setSavedProject(p0);
    const bad = new File(['这不是JSON'], '坏了.sncc.json', { type: 'application/json' });
    expect(await importProjectFile(bad)).toBe(false);
    expect(appStore.get().notice?.kind).toBe('error');
    expect(appStore.get().confirm).toBeNull();
    expect(appStore.get().project.name).toBe('空实验');
  });

  it('内容检查（parseProjectContent）：形状对不对、缺名字补“我的实验”、坏了给中文原因', () => {
    const good = parseProjectContent(exampleJson);
    if (!('project' in good)) throw new Error('像样的实验文件应该解析得过');
    expect(good.project.name).toBe('拖进来的实验');

    const noName = parseProjectContent(JSON.stringify({ sncc: '1', project: { source: '', circuit: { version: 1, parts: [], wires: [] } } }));
    if (!('project' in noName)) throw new Error('缺名字应该补默认名，不该报错');
    expect(noName.project.name).toBe('我的实验');

    const broken = parseProjectContent('{"sncc":"1","project":{"name":"x"}}');
    expect('error' in broken && broken.error.length > 0).toBe(true);
    const notJson = parseProjectContent('{{{');
    expect('error' in notJson && notJson.error.length > 0).toBe(true);
  });
});
