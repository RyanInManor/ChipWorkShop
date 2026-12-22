/**
 * 演示模式（present-mode）的纯逻辑测试：开关状态（本机存储 + <html data-present>）、
 * 按键大字的文案、编辑器字号的放大 / 恢复。
 * 浮层 / 开关是界面组件，照规矩不走这套，由无头截图验（work/PM/summary.md 的截图清单）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PresentModule = typeof import('../src/present/present');

/** 假的本机存储和文档（测试环境是 node，都没有真的） */
const store = new Map<string, string>();
const rootDataset: Record<string, string> = {};

beforeEach(() => {
  store.clear();
  for (const k of Object.keys(rootDataset)) delete rootDataset[k];
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('document', { documentElement: { dataset: rootDataset } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules(); // present.ts 有模块级状态，每个用例要一份干净的
});

/** 载入一份干净的 present 模块（存根先放好） */
async function fresh(): Promise<PresentModule> {
  return await import('../src/present/present');
}

describe('演示模式开关', () => {
  it('默认关着；打开后写本机存储、<html> 带上 data-present', async () => {
    const m = await fresh();
    expect(m.presentOn()).toBe(false);
    expect(rootDataset.present).toBeUndefined();
    m.setPresent(true);
    expect(m.presentOn()).toBe(true);
    expect(store.get('sncc.present.v1')).toBe('1');
    expect(rootDataset.present).toBe('1');
  });

  it('关掉后本机存储的键删掉、data-present 摘掉', async () => {
    const m = await fresh();
    m.setPresent(true);
    m.togglePresent();
    expect(m.presentOn()).toBe(false);
    expect(store.has('sncc.present.v1')).toBe(false);
    expect(rootDataset.present).toBeUndefined();
  });

  it('刷新后（重新装模块）从本机存储恢复，还开着', async () => {
    store.set('sncc.present.v1', '1');
    const m = await fresh();
    expect(m.presentOn()).toBe(true);
    expect(rootDataset.present).toBe('1');
  });

  it('订阅者收到通知；其中一个出错不带停别的', async () => {
    const m = await fresh();
    const got: boolean[] = [];
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.subscribePresent(() => {
      throw new Error('炸了');
    });
    const off = m.subscribePresent(() => got.push(m.presentOn()));
    m.setPresent(true);
    expect(got).toEqual([true]);
    expect(err).toHaveBeenCalled(); // 出错的那个记了控制台，没带停第二个
    off();
    err.mockRestore();
  });
});

describe('按键大字的文案', () => {
  const mPromise = fresh();
  const key = (k: string, mods: Partial<{ ctrl: boolean; shift: boolean; alt: boolean; meta: boolean }> = {}): string | null => {
    return mPromise.then((m) =>
      m.presentKeyLabel({
        key: k,
        ctrlKey: !!mods.ctrl,
        shiftKey: !!mods.shift,
        altKey: !!mods.alt,
        metaKey: !!mods.meta,
      }),
    );
  };

  it('任务里点名的三样：F5、Ctrl+S、空格', async () => {
    expect(await key('F5')).toBe('F5');
    expect(await key('s', { ctrl: true })).toBe('Ctrl+S');
    expect(await key(' ')).toBe('空格');
  });

  it('组合键按 Ctrl+Shift+Alt+Win 的顺序排，字母转大写', async () => {
    expect(await key('p', { ctrl: true, shift: true })).toBe('Ctrl+Shift+P');
    expect(await key('Delete', { ctrl: true, alt: true, shift: true })).toBe('Ctrl+Shift+Alt+Del');
    expect(await key('x', { meta: true })).toBe('Win+X');
    expect(await key('F4', { alt: true })).toBe('Alt+F4');
    expect(await key('Enter', { ctrl: true })).toBe('Ctrl+回车');
  });

  it('纯打字不显示：单个字符、Shift+字母的大写、Shift+符号、单按修饰键', async () => {
    expect(await key('a')).toBeNull();
    expect(await key('A', { shift: true })).toBeNull();
    expect(await key('9', { shift: true })).toBeNull();
    expect(await key('Control', { ctrl: true })).toBeNull();
    expect(await key('Shift')).toBeNull();
  });

  it('命名键翻成学生看的名字', async () => {
    expect(await key('Enter')).toBe('回车');
    expect(await key('Escape')).toBe('Esc');
    expect(await key('ArrowLeft')).toBe('←');
    expect(await key('NumpadAdd')).toBe('NumpadAdd'); // 表外的照抄
  });
});

describe('编辑器字号的放大 / 恢复', () => {
  it('开着 = 调到最大档 24（行高 round(24*1.6)=38）', async () => {
    const m = await fresh();
    const calls: Array<{ fontSize?: number; lineHeight?: number }> = [];
    const ok = m.applyEditorFont(
      {
        updateOptions: (o) => {
          calls.push(o);
        },
      },
      true,
    );
    expect(ok).toBe(true);
    expect(calls).toEqual([{ fontSize: m.PRESENT_FONT_SIZE, lineHeight: 38 }]);
    expect(m.PRESENT_FONT_SIZE).toBe(24);
  });

  it('关掉 = 恢复学生自己调过的档（sncc.editor.v1），没有就用默认 14', async () => {
    const m = await fresh();
    const calls: Array<{ fontSize?: number; lineHeight?: number }> = [];
    const ed = {
      updateOptions: (o: { fontSize?: number; lineHeight?: number }) => {
        calls.push(o);
      },
    };
    store.set('sncc.editor.v1', JSON.stringify({ fontSize: 16, minimap: false, wordWrap: false }));
    m.applyEditorFont(ed, false);
    expect(calls[0]).toEqual({ fontSize: 16, lineHeight: 26 });
    store.delete('sncc.editor.v1');
    m.applyEditorFont(ed, false);
    expect(calls[1]).toEqual({ fontSize: m.EDITOR_FONT_DEFAULT, lineHeight: Math.round(14 * 1.6) });
    expect(m.EDITOR_FONT_DEFAULT).toBe(14);
  });

  it('存坏了的字号当没有；编辑器没建出来（在启动页）不动', async () => {
    const m = await fresh();
    store.set('sncc.editor.v1', '不是JSON');
    expect(m.savedEditorFontSize()).toBeNull();
    store.set('sncc.editor.v1', JSON.stringify({ fontSize: '哈哈' }));
    expect(m.savedEditorFontSize()).toBeNull();
    expect(m.applyEditorFont(null, true)).toBe(false);
  });
});
