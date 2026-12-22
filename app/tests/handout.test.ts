/**
 * 作业文件落到哪里的逻辑：挑存法、文件名、存完的提示语、本机服务连不上时退回浏览器下载。
 * （面板是界面组件，照规矩不走这套，由界面冒烟和无头截图验。）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandoutFile, HandoutSaveResponse } from '@sncc/protocol';
import type { HandoutResult } from '../src/tasks/handout';

/** 假的本机存储（测试环境是 node，没有真的） */
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
  });
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** 重新载入模块（仓库有缓存，每个用例要一份干净的） */
async function fresh() {
  return await import('../src/tasks/handout');
}

const PLACES = { usb: { drive: 'E:', label: '我的U盘' }, desktop: 'C:\\Users\\我\\Desktop\\芯工坊作业', portable: false };

/** 一套假的对外动作：全记下来，什么都不真做 */
function fake(opts: { places?: typeof PLACES | null; saveResponse?: HandoutSaveResponse | 'throw'; list?: HandoutFile[] | 'throw'; reveal?: 'ok' | 'fail' | 'throw' } = {}) {
  const calls = { save: [] as Array<[string, string, string, string]>, download: [] as Array<[string, string]>, reveal: [] as string[], list: 0 };
  const saveResponse = opts.saveResponse ?? { ok: true, folder: 'f', name: '', replaced: false };
  const deps = {
    targets: async () => ('places' in opts ? (opts.places ?? null) : PLACES),
    save: async (target: 'usb' | 'desktop', kind: 'task' | 'homework', name: string, text: string): Promise<HandoutSaveResponse> => {
      calls.save.push([target, kind, name, text]);
      if (saveResponse === 'throw') throw new Error('本机服务返回 404');
      return saveResponse;
    },
    list: async (): Promise<HandoutFile[]> => {
      calls.list += 1;
      if (opts.list === 'throw') throw new Error('没找到 U 盘：把收来的 U 盘插上再点');
      return opts.list ?? [];
    },
    reveal: async (target: 'usb' | 'desktop') => {
      calls.reveal.push(target);
      if (opts.reveal === 'throw') throw new Error('炸了');
      return { ok: opts.reveal !== 'fail', error: opts.reveal === 'fail' ? '没找到 U 盘：插上再试' : undefined };
    },
    download: (name: string, text: string) => void calls.download.push([name, text]),
    toFile: (name: string, text: string) => ({ name, text, isFile: true }) as unknown as File,
  };
  return { calls, deps };
}

describe('挑存法', () => {
  it('上次选过的还能用就沿用；没选过 U 盘优先，再否则桌面；两处都没有 / 服务连不上 = null', async () => {
    const h = await fresh();
    expect(h.pickHandoutTarget(null, 'usb')).toBeNull();
    expect(h.pickHandoutTarget({ ...PLACES, usb: null }, null)).toBe('desktop');
    expect(h.pickHandoutTarget(PLACES, null)).toBe('usb');
    expect(h.pickHandoutTarget(PLACES, 'desktop')).toBe('desktop');
    // 上次选的 U 盘这次没插：改用桌面
    expect(h.pickHandoutTarget({ ...PLACES, usb: null }, 'usb')).toBe('desktop');
    expect(h.pickHandoutTarget({ usb: null, desktop: null, portable: false }, 'desktop')).toBeNull();
  });

  it('上次选的记在 sncc.handout.v1；存档坏了 / 存不进去都不耽误', async () => {
    const h = await fresh();
    expect(h.loadHandoutChoice()).toBeNull();
    store.set('sncc.handout.v1', '{坏掉的');
    expect(h.loadHandoutChoice()).toBeNull();
    store.set('sncc.handout.v1', '别处');
    expect(h.loadHandoutChoice()).toBeNull();
    h.saveHandoutChoice('usb');
    expect(h.loadHandoutChoice()).toBe('usb');
    expect(store.get('sncc.handout.v1')).toBe('usb');
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('写满了'); } });
    expect(() => h.saveHandoutChoice('desktop')).not.toThrow();
  });

  it('「U 盘（E: 我的U盘）」这样的说法：没卷标就只写盘符，U 盘模式下说明是软件所在的盘', async () => {
    const h = await fresh();
    expect(h.handoutPlaceLabel('usb', PLACES)).toBe('U 盘（E: 我的U盘）');
    expect(h.handoutPlaceLabel('usb', { ...PLACES, usb: { drive: 'F:', label: '' } })).toBe('U 盘（F:）');
    expect(h.handoutPlaceLabel('usb', { ...PLACES, portable: true })).toBe('U 盘（E: 软件所在的这个盘）');
    expect(h.handoutPlaceLabel('usb', null)).toBe('U 盘');
    expect(h.handoutPlaceLabel('desktop', PLACES)).toBe('桌面');
  });
});

describe('文件名', () => {
  it('学生作业：班级_姓名_作业名.sncchomework.json；班级没填就不带；空着的用「学生」「作业」顶上；Windows 不认的字符换掉', async () => {
    const h = await fresh();
    expect(h.homeworkFileName('单片机 1 班', '张三', '把流水灯改成呼吸灯')).toBe('单片机 1 班_张三_把流水灯改成呼吸灯.sncchomework.json');
    expect(h.homeworkFileName('', '张三', '流水灯')).toBe('张三_流水灯.sncchomework.json');
    expect(h.homeworkFileName('  ', '  ', '')).toBe('学生_作业.sncchomework.json');
    expect(h.homeworkFileName('1班', '李/四', 'a:b')).toBe('1班_李_四_a_b.sncchomework.json');
  });

  it('带着哪一种旧后缀来的都换成对的后缀；收作业认两种文件（大小写不管）', async () => {
    const h = await fresh();
    expect(h.withHandoutSuffix('流水灯', 'task')).toBe('流水灯.sncctask.json');
    expect(h.withHandoutSuffix('流水灯.SNCCTASK.JSON', 'task')).toBe('流水灯.sncctask.json');
    expect(h.withHandoutSuffix('流水灯.sncchomework.json', 'task')).toBe('流水灯.sncctask.json');
    expect(h.withHandoutSuffix(' 张三_流水灯.sncchomework.json ', 'homework')).toBe('张三_流水灯.sncchomework.json');
    expect(h.isHandoutCollectable('a.sncchomework.json')).toBe(true);
    expect(h.isHandoutCollectable('b.SNCCREPORT.JSON')).toBe(true);
    expect(h.isHandoutCollectable('c.sncctask.json')).toBe(false);
    expect(h.isHandoutCollectable('d.json')).toBe(false);
  });
});

describe('存文件', () => {
  it('存到 U 盘：让本机服务存，文件名自动补上后缀，服务另存的名字带回来', async () => {
    const f = fake({ saveResponse: { ok: true, folder: 'f', name: '流水灯 (2).sncctask.json', replaced: false } });
    const h = await fresh();
    const r = await h.createHandout(f.deps).put('task', '流水灯', '{"a":1}', 'usb');
    expect(r).toEqual({ ok: true, how: 'direct', target: 'usb', name: '流水灯 (2).sncctask.json', replaced: false });
    expect(f.calls.save).toEqual([['usb', 'task', '流水灯.sncctask.json', '{"a":1}']]);
    expect(f.calls.download).toEqual([]);
  });

  it('本机服务连不上 / 旧版服务没有这个接口（抛异常）：退回浏览器下载，文件照样拿得到', async () => {
    const f = fake({ saveResponse: 'throw' });
    const h = await fresh();
    const r = await h.createHandout(f.deps).put('homework', '张三_流水灯', '{}', 'usb');
    expect(r).toMatchObject({ ok: true, how: 'download', target: 'usb', name: '张三_流水灯.sncchomework.json' });
    expect(f.calls.download).toEqual([['张三_流水灯.sncchomework.json', '{}']]);
  });

  it('没说存到哪（这台电脑两处都用不了）：直接走浏览器下载，不去麻烦服务', async () => {
    const f = fake();
    const h = await fresh();
    const r = await h.createHandout(f.deps).put('task', '流水灯', '{}', null);
    expect(r).toMatchObject({ ok: true, how: 'download', target: null });
    expect(f.calls.save).toEqual([]);
    expect(f.calls.download.length).toBe(1);
  });

  it('服务说没存成（比如 U 盘拔了）：ok=false 带中文原因，不偷偷改存到别处、也不改走下载', async () => {
    const f = fake({ saveResponse: { ok: false, error: '没找到 U 盘：把 U 盘插上再试，或者改选「桌面」' } });
    const h = await fresh();
    const r = await h.createHandout(f.deps).put('task', '流水灯', '{}', 'usb');
    expect(r).toEqual({ ok: false, how: 'direct', target: 'usb', name: '流水灯.sncctask.json', replaced: false, error: '没找到 U 盘：把 U 盘插上再试，或者改选「桌面」' });
    expect(f.calls.download).toEqual([]);
  });

  it('学生重交：replaced = true 原样带回', async () => {
    const f = fake({ saveResponse: { ok: true, folder: 'f', name: 'x.sncchomework.json', replaced: true } });
    const h = await fresh();
    expect(await h.createHandout(f.deps).put('homework', 'x', '{}', 'usb')).toMatchObject({ ok: true, replaced: true });
  });
});

describe('存完的提示条', () => {
  it('存进 U 盘 / 桌面：说清存在哪、叫什么，带一颗「打开文件夹」按钮（点了让服务打开对应文件夹）', async () => {
    const f = fake();
    const h = await fresh();
    const tool = h.createHandout(f.deps);
    const r = await tool.put('task', '流水灯', '{}', 'usb');
    const n = h.handoutNotice('task', r, PLACES, (t) => void tool.openFolder(t));
    expect(n.kind).toBe('info');
    expect(n.cue).toBe('success');
    expect(n.text).toBe('作业已发到U 盘（E: 我的U盘）上的「芯工坊作业」文件夹：「流水灯.sncctask.json」。拷给学生，拖进芯工坊的窗口就能开工');
    expect(n.action!.label).toBe('打开文件夹');
    n.action!.run();
    expect(f.calls.reveal).toEqual(['usb']);
    await Promise.resolve();
  });

  it('学生交作业 / 另存成了 (2) / 重交替换 / 走了下载 / 没存成：各是一句话', async () => {
    const f = fake();
    const h = await fresh();
    const tool = h.createHandout(f.deps);
    const noOpen = (): void => {};
    const base: HandoutResult = { ok: true, how: 'direct', target: 'desktop', name: '一班_张三_流水灯.sncchomework.json', replaced: false };
    expect(h.handoutNotice('homework', base, PLACES, noOpen).text).toBe('作业已交：存进了桌面上的「芯工坊作业」文件夹：「一班_张三_流水灯.sncchomework.json」');
    const copy = h.handoutNotice('task', { ...base, target: 'usb', name: '流水灯 (2).sncctask.json' }, PLACES, noOpen);
    expect(copy.text).toBe('作业已发到U 盘（E: 我的U盘）上的「芯工坊作业」文件夹：同名文件已经有一份，这份存成了「流水灯 (2).sncctask.json」。拷给学生，拖进芯工坊的窗口就能开工');
    expect(h.handoutNotice('homework', { ...base, replaced: true }, PLACES, noOpen).text).toBe('作业已更新：桌面上的「芯工坊作业」文件夹里原来那份换成了这一次的（一班_张三_流水灯.sncchomework.json）');
    const dl = h.handoutNotice('homework', { ...base, how: 'download' }, PLACES, noOpen);
    expect(dl).toEqual({ kind: 'warn', text: '没能直接存进 U 盘 / 桌面（本机服务没接上，或者它的版本太旧），作业改走浏览器下载了：在「下载」文件夹里（一班_张三_流水灯.sncchomework.json），把它交给老师' });
    expect(h.handoutNotice('task', { ...base, how: 'download', target: null }, null, noOpen).text).toBe('没能直接存进 U 盘 / 桌面（本机服务没接上，或者它的版本太旧），作业改走浏览器下载了：在「下载」文件夹里（一班_张三_流水灯.sncchomework.json）。拷给学生就能用');
    expect(h.handoutNotice('task', { ...base, ok: false, error: '没找到 U 盘：把 U 盘插上再试，或者改选「桌面」' }, PLACES, noOpen)).toEqual({ kind: 'error', text: '没找到 U 盘：把 U 盘插上再试，或者改选「桌面」' });
    expect(h.handoutNotice('task', { ...base, ok: false }, PLACES, noOpen)).toEqual({ kind: 'error', text: '没存成，再试一次' });
  });

  it('「打开文件夹」打不开：回一句中文，不抛异常', async () => {
    const h = await fresh();
    expect(await h.createHandout(fake({ reveal: 'ok' }).deps).openFolder('desktop')).toBeNull();
    expect(await h.createHandout(fake({ reveal: 'fail' }).deps).openFolder('desktop')).toBe('没找到 U 盘：插上再试');
    expect(await h.createHandout(fake({ reveal: 'throw' }).deps).openFolder('desktop')).toContain('打不开');
  });
});

describe('老师收 U 盘里的作业', () => {
  it('服务列出来的每个文件包成 File 对象（文件名、内容原样）；没读到内容的不包成空文件，单独说明有几份', async () => {
    const f = fake({ list: [{ path: 'E:\\芯工坊作业\\张三.sncchomework.json', name: '张三.sncchomework.json', size: 10, mtime: 1, text: '{"a":1}' }, { path: 'E:\\大.snccreport.json', name: '大.snccreport.json', size: 99, mtime: 2, text: null }] });
    const h = await fresh();
    const r = await h.createHandout(f.deps).collectUsb();
    expect(r.files).toEqual([{ name: '张三.sncchomework.json', text: '{"a":1}', isFile: true }]);
    expect(r.skipped).toBe(1);
    expect(r.error).toBe('有 1 份文件太大或者文件太多，没能读进来（可以单独把那几个文件拖进来）');
    expect(f.calls.list).toBe(1);
    const clean = await h.createHandout(fake({ list: [{ path: 'E:\\a.snccreport.json', name: 'a.snccreport.json', size: 1, mtime: 1, text: '{}' }] }).deps).collectUsb();
    expect(clean).toEqual({ files: [{ name: 'a.snccreport.json', text: '{}', isFile: true }], skipped: 0 });
  });

  it('没插 U 盘 / 读不了：回服务说的那句中文', async () => {
    const h = await fresh();
    expect(await h.createHandout(fake({ list: 'throw' }).deps).collectUsb()).toEqual({ files: [], skipped: 0, error: '没找到 U 盘：把收来的 U 盘插上再点' });
  });
});
