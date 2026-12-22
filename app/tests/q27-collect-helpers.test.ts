/**
 * q27 ⑤⑥ 的纯逻辑：拖文件夹的识别（dropHasFolder）和学情报告页签的记 / 取（loadReportTab / saveReportTab）。
 * （全局监听的装法、面板长什么样，由界面冒烟和无头截图验。）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function fresh() {
  return await import('../src/report/collectDrop');
}

/** 假的 DataTransfer：真拖文件夹时 files 是空的，items 里摸得出目录 entry */
function fakeDt(opts: { files?: Array<{ name: string }>; entries?: Array<{ isDirectory: boolean; isFile: boolean }> }): DataTransfer {
  return {
    files: opts.files ?? [],
    items: (opts.entries ?? []).map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
  } as unknown as DataTransfer;
}

describe('q27 ⑤：拖文件夹的识别', () => {
  it('拖着文件夹（files 空、items 里有目录 entry）认出来', async () => {
    const { dropHasFolder } = await fresh();
    expect(dropHasFolder(fakeDt({ entries: [{ isDirectory: true, isFile: false }] }))).toBe(true);
  });

  it('拖着真文件交给窗口原来那套，不认成文件夹', async () => {
    const { dropHasFolder } = await fresh();
    expect(dropHasFolder(fakeDt({ files: [{ name: '张三.sncchomework.json' }] }))).toBe(false);
  });

  it('啥都没有 / items 摸不出 entry（浏览器不给）：不算文件夹', async () => {
    const { dropHasFolder } = await fresh();
    expect(dropHasFolder(fakeDt({}))).toBe(false);
    expect(
      dropHasFolder({ files: [], items: [{ kind: 'file', webkitGetAsEntry: () => null }] } as unknown as DataTransfer),
    ).toBe(false);
    expect(dropHasFolder(null)).toBe(false);
  });
});

describe('q27 ⑥：学情报告页签的记 / 取', () => {
  it('默认「我的记录」；记了「收作业汇总」下次取回来还是它', async () => {
    const { loadReportTab, saveReportTab } = await fresh();
    expect(loadReportTab()).toBe('mine');
    saveReportTab('collect');
    expect(loadReportTab()).toBe('collect');
    expect(store.get('sncc.report.tab.v1')).toBe('collect');
    saveReportTab('mine');
    expect(loadReportTab()).toBe('mine');
  });

  it('存档坏了 / 存不进去都不耽误：读回默认页，写也不炸', async () => {
    const { loadReportTab, saveReportTab } = await fresh();
    store.set('sncc.report.tab.v1', '别的东西');
    expect(loadReportTab()).toBe('mine');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('炸了');
      },
      setItem: () => {
        throw new Error('写满了');
      },
    });
    expect(loadReportTab()).toBe('mine');
    expect(() => saveReportTab('collect')).not.toThrow();
  });
});
