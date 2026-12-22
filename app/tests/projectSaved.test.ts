/**
 * 「未保存」小点的基线测试（R08 #3，主会话已修，这里核对）。
 * 项目Saved 的基线是模块级单例：每个场景用 vi.resetModules() + 动态 import 拿全新的模块，
 * 本地存储也是每个测试一套假的（node 环境本来没有 localStorage，更不碰真的浏览器存储）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/store';

const LS_PROJECT = 'sncc.project.v1';
const LS_BASELINE = 'sncc.projectBaseline.v1';

let backing = new Map<string, string>();

function installStorage(map = new Map<string, string>()): void {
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
}

/** 一份形状合法的工程（界面存草稿的形状） */
const draft = (name: string, source: string): Project => ({
  name,
  source,
  circuit: { version: 1, parts: [], wires: [] },
  clockHz: 11059200,
  model: 'small',
});

/** 拿一套全新的 projectSaved + store（模块级基线归零，本地存储用当前 stub 的这套） */
async function fresh() {
  vi.resetModules();
  const saved = await import('../src/projectSaved');
  const store = await import('../src/store');
  return { ...saved, appStore: store.appStore };
}

beforeEach(() => {
  backing = new Map<string, string>();
  installStorage(backing);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('#3 未保存基线：两种最常见的情形下小点要能亮', () => {
  it('刚打开软件（草稿是上次自动留的）：草稿自己就是基线，一改就亮；改回原样算没改', async () => {
    backing.set(LS_PROJECT, JSON.stringify(draft('昨天的实验', '昨天写的代码')));
    const { appStore, isProjectDirty } = await fresh();
    expect(isProjectDirty()).toBe(false); // 刚打开、什么都没动：不亮
    appStore.set((s) => ({ project: { ...s.project, source: '今天改的' } }));
    expect(isProjectDirty()).toBe(true); // 一改就亮（修前这里是永远不亮）
    appStore.set((s) => ({ project: { ...s.project, source: '昨天写的代码' } }));
    expect(isProjectDirty()).toBe(false); // 按内容比：改了又改回去 = 没改过
  });

  it('载入例程后：例程本身是基线，改了才亮', async () => {
    const example = draft('流水灯', '例程代码');
    const { appStore, isProjectDirty, setSavedProject } = await fresh();
    setSavedProject(example);
    appStore.set({ project: example }); // loadExample 里就是“装进编辑器 + 记基线”两件事
    expect(isProjectDirty()).toBe(false);
    appStore.set((s) => ({ project: { ...s.project, source: '学生改过' } }));
    expect(isProjectDirty()).toBe(true);
  });

  it('全新软件（没存过、也没草稿）：空实验是基线，一改就亮', async () => {
    const { appStore, isProjectDirty } = await fresh();
    expect(isProjectDirty()).toBe(false);
    appStore.set((s) => ({ project: { ...s.project, source: '第一个字' } }));
    expect(isProjectDirty()).toBe(true);
  });

  it('正在开的实验文件被删掉（setSavedProject(null)）：一律算有没保存的改动，点保存要重新起名', async () => {
    const { appStore, isProjectDirty, setSavedProject } = await fresh();
    const p = draft('作业', '');
    appStore.set({ project: p });
    setSavedProject(p);
    expect(isProjectDirty()).toBe(false);
    setSavedProject(null);
    expect(isProjectDirty()).toBe(true);
  });

  it('基线跟着记在本机：改了没保存，关掉软件再打开，一打开小点就亮', async () => {
    const p0 = draft('作业', '上次保存的');
    let h = await fresh();
    h.appStore.set({ project: p0 });
    h.setSavedProject(p0);
    h.appStore.set((s) => ({ project: { ...s.project, source: '改了没存' } }));
    expect(h.isProjectDirty()).toBe(true);
    expect(backing.get(LS_BASELINE) ?? '').toContain('上次保存的'); // 基线存的是保存那一刻的内容
    // “重开软件”：草稿还在存储里（自动保存写的那份），基线也是
    backing.set(
      LS_PROJECT,
      JSON.stringify(draft('作业', '改了没存')),
    );
    h = await fresh();
    expect(h.appStore.get().project.source).toBe('改了没存'); // 草稿回来了
    expect(h.isProjectDirty()).toBe(true); // 一打开就亮：相对“上次保存的”确实有没存的改动
  });
});
