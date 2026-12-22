/**
 * 作业文件存取（U 盘 / 桌面上的「芯工坊作业」文件夹）。
 * 全部在临时目录里跑：「U 盘」和「桌面」都是临时文件夹，问 Windows 的地方和「打开文件夹」都注入假实现，
 * 绝不碰真的桌面、真的 U 盘，也不弹任何窗口。
 */
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from '../src/main';
import { createHandoutStore, sanitizeHandoutName, type HandoutPlaces } from '../src/handout';
import { createProfileStore } from '../src/profile';
import { createProjectsStore } from '../src/projects';

const dirs: string[] = [];
function tmp(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** 假的「问 Windows」：默认没有 U 盘、桌面在临时目录 */
function fakePlaces(opts: { usb?: { drive: string; label?: string }; desktop?: string | null } = {}): () => Promise<HandoutPlaces> {
  return async () => ({
    drives: [
      { drive: 'C:', removable: false, label: '系统' },
      ...(opts.usb ? [{ drive: opts.usb.drive, removable: true, label: opts.usb.label ?? '' }] : []),
      { drive: 'D:', removable: false, label: '资料' },
    ],
    desktop: opts.desktop ?? null,
  });
}

/** 一套什么都不碰外界的依赖：U 盘 / 桌面都是临时文件夹，打开文件夹只记下来 */
function lab(opts: { usb?: boolean; desktop?: boolean; places?: () => Promise<HandoutPlaces> } = {}) {
  const root = tmp('sncc-handout-');
  const usbDir = path.join(root, 'U盘');
  const desktopDir = path.join(root, '桌面');
  fs.mkdirSync(usbDir, { recursive: true });
  fs.mkdirSync(desktopDir, { recursive: true });
  const revealed: string[] = [];
  const store = createHandoutStore({
    places: opts.places ?? fakePlaces(),
    ...(opts.usb ? { usbRoot: usbDir } : {}),
    ...(opts.desktop ? { desktopDir } : {}), // 没给 desktopDir 时走环境变量 / places（测试里都不该有）
    portable: false,
    reveal: (folder) => void revealed.push(folder),
  });
  return { root, usbDir, desktopDir, revealed, store };
}

const TASK = JSON.stringify({ kind: 'sncc-task', version: 1, id: 't1', title: '流水灯', goal: '', steps: [], tips: [], base: { type: 'example', id: 'led-blink' }, requirements: [] });
const HOMEWORK = JSON.stringify({ kind: 'sncc-homework', version: 1, sid: 'stu-aaaa', taskId: 't1', taskTitle: '流水灯', student: '张三', className: '一班', submittedAt: Date.now(), project: {}, note: '', summary: {}, quizDetail: [] });

describe('sanitizeHandoutName（文件名清洗）', () => {
  it('普通名字补上后缀；已经带着后缀的不重复补', () => {
    expect(sanitizeHandoutName('流水灯', 'task')).toBe('流水灯.sncctask.json');
    expect(sanitizeHandoutName('流水灯.sncctask.json', 'task')).toBe('流水灯.sncctask.json');
    expect(sanitizeHandoutName('一班_张三_流水灯', 'homework')).toBe('一班_张三_流水灯.sncchomework.json');
    expect(sanitizeHandoutName(' 流水灯.SNCCHOMEWORK.JSON ', 'homework')).toBe('流水灯.sncchomework.json');
  });

  it('带着另一种文件的后缀来的，换成对的后缀', () => {
    expect(sanitizeHandoutName('流水灯.sncchomework.json', 'task')).toBe('流水灯.sncctask.json');
    expect(sanitizeHandoutName('作业.sncctask.json', 'homework')).toBe('作业.sncchomework.json');
  });

  it('Windows 不许的字符全换成下划线，路径分隔符也换掉（没法拿文件名拼出别的文件夹）', () => {
    expect(sanitizeHandoutName('a/b\\c:d*e?f"g<h>i|j', 'task')).toBe('a_b_c_d_e_f_g_h_i_j.sncctask.json');
    expect(sanitizeHandoutName('..\\..\\桌面\\坏', 'task')).toBe('.._.._桌面_坏.sncctask.json');
    expect(sanitizeHandoutName('坏\u0000名\u001f字', 'task')).toBe('坏_名_字.sncctask.json');
    // 看不见的「从右往左」控制符：留着的话资源管理器里文件名会倒着显示
    expect(sanitizeHandoutName('作业\u202Etxt', 'task')).toBe('作业_txt.sncctask.json');
    expect(sanitizeHandoutName('a\u200bb\uFEFFc', 'task')).toBe('a_b_c.sncctask.json');
  });

  it('末尾的点和空格去掉（Windows 会偷偷删掉它们，名字就对不上了）', () => {
    expect(sanitizeHandoutName('流水灯... ', 'task')).toBe('流水灯.sncctask.json');
  });

  it('Windows 保留的设备名前面补下划线', () => {
    expect(sanitizeHandoutName('CON', 'task')).toBe('_CON.sncctask.json');
    expect(sanitizeHandoutName('com1', 'task')).toBe('_com1.sncctask.json');
    expect(sanitizeHandoutName('LPT9.sncctask.json', 'task')).toBe('_LPT9.sncctask.json');
    expect(sanitizeHandoutName('console', 'task')).toBe('console.sncctask.json'); // 只是开头像，不算
  });

  it('太长的名字截到 80 个字；空名字、光有非法字符的名字回 null', () => {
    const long = '很'.repeat(120);
    const got = sanitizeHandoutName(long, 'task')!;
    expect(got).toBe('很'.repeat(80) + '.sncctask.json');
    expect(sanitizeHandoutName('a'.repeat(100) + '.sncctask.json', 'task')).toBe('a'.repeat(80) + '.sncctask.json');
    // emoji 之类 surrogate pair 算一个字，不会截出半个
    const emoji = sanitizeHandoutName('💡'.repeat(100), 'task')!;
    expect(Array.from(emoji.slice(0, -'.sncctask.json'.length)).length).toBe(80);
    expect(sanitizeHandoutName('', 'task')).toBeNull();
    expect(sanitizeHandoutName('   ', 'task')).toBeNull();
    expect(sanitizeHandoutName('///', 'task')).toBe('___.sncctask.json'); // 全换成下划线，是个能用的名字
    expect(sanitizeHandoutName('...', 'task')).toBeNull();
    expect(sanitizeHandoutName(undefined, 'task')).toBeNull();
    expect(sanitizeHandoutName(123, 'task')).toBeNull();
  });
});

describe('存作业文件', () => {
  it('存到桌面：桌面\芯工坊作业\名字.sncctask.json，内容原样', async () => {
    const l = lab({ desktop: true });
    const r = await l.store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: TASK });
    expect(r).toMatchObject({ ok: true, name: '流水灯.sncctask.json', replaced: false });
    const file = path.join(l.desktopDir, '芯工坊作业', '流水灯.sncctask.json');
    expect(r.path).toBe(file);
    expect(fs.readFileSync(file, 'utf8')).toBe(TASK);
  });

  it('存到 U 盘：U盘\芯工坊作业\名字；同名同内容再存一次不重写', async () => {
    const l = lab({ usb: true });
    const r = await l.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(r.ok).toBe(true);
    const file = path.join(l.usbDir, '芯工坊作业', '流水灯.sncctask.json');
    expect(fs.existsSync(file)).toBe(true);
    const before = fs.statSync(file).mtimeMs;
    await new Promise((d) => setTimeout(d, 15));
    const again = await l.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(again).toMatchObject({ ok: true, replaced: false, path: file });
    expect(fs.statSync(file).mtimeMs).toBe(before);
  });

  it('老师的作业重名但内容不一样：不覆盖，另存成「名字 (2)」', async () => {
    const l = lab({ desktop: true });
    await l.store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: TASK });
    const other = TASK.replace('流水灯', '呼吸灯');
    const r = await l.store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: other });
    expect(r).toMatchObject({ ok: true, name: '流水灯 (2).sncctask.json', replaced: false });
    expect(fs.readFileSync(path.join(l.desktopDir, '芯工坊作业', '流水灯.sncctask.json'), 'utf8')).toBe(TASK);
    expect(fs.readFileSync(path.join(l.desktopDir, '芯工坊作业', '流水灯 (2).sncctask.json'), 'utf8')).toBe(other);
    const third = await l.store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: TASK.replace('流水灯', '跑马灯') });
    expect(third.name).toBe('流水灯 (3).sncctask.json');
  });

  it('学生重交自己的作业（提交编号相同）：新的替换旧的，一个人一份', async () => {
    const l = lab({ usb: true });
    const first = await l.store.save({ target: 'usb', kind: 'homework', name: '一班_张三_流水灯', text: HOMEWORK });
    expect(first.replaced).toBe(false);
    const edited = HOMEWORK.replace('"note":""', '"note":"改好了"');
    const again = await l.store.save({ target: 'usb', kind: 'homework', name: '一班_张三_流水灯', text: edited });
    expect(again).toMatchObject({ ok: true, replaced: true, name: '一班_张三_流水灯.sncchomework.json' });
    const files = fs.readdirSync(path.join(l.usbDir, '芯工坊作业'));
    expect(files).toEqual(['一班_张三_流水灯.sncchomework.json']); // 没留下临时文件，也没有第二份
    expect(fs.readFileSync(path.join(l.usbDir, '芯工坊作业', files[0]), 'utf8')).toBe(edited);
  });

  it('同名但不是同一个人（提交编号不同 / 旧版软件没带编号 / 原来的文件不是 JSON）：另存「名字 (2)」，谁也不覆盖谁', async () => {
    const l = lab({ usb: true });
    const dir = path.join(l.usbDir, '芯工坊作业');
    const put = (name: string, text: string) => l.store.save({ target: 'usb', kind: 'homework', name, text });
    await put('一班_张三_流水灯', HOMEWORK);
    // 同名同班的另一个张三
    const other = await put('一班_张三_流水灯', HOMEWORK.replace('stu-aaaa', 'stu-bbbb'));
    expect(other).toMatchObject({ ok: true, replaced: false, name: '一班_张三_流水灯 (2).sncchomework.json' });
    expect(fs.readFileSync(path.join(dir, '一班_张三_流水灯.sncchomework.json'), 'utf8')).toBe(HOMEWORK); // 第一个人的没被动
    // 旧版软件交的作业（文件里没有编号）
    const legacy = JSON.stringify({ ...JSON.parse(HOMEWORK), sid: undefined });
    const r3 = await put('一班_张三_流水灯', legacy);
    expect(r3.name).toBe('一班_张三_流水灯 (3).sncchomework.json');
    // 原来的同名文件根本不是 JSON（拷坏了）：也不覆盖
    fs.writeFileSync(path.join(dir, '李四_流水灯.sncchomework.json'), '不是 JSON');
    const r4 = await put('李四_流水灯', HOMEWORK);
    expect(r4).toMatchObject({ ok: true, replaced: false, name: '李四_流水灯 (2).sncchomework.json' });
    expect(fs.readFileSync(path.join(dir, '李四_流水灯.sncchomework.json'), 'utf8')).toBe('不是 JSON');
  });

  it('写了一半的旧临时文件：下次存的时候顺手收走（只收放了一分钟以上的，刚写的不动）；这次没写成的自己擦掉', async () => {
    const l = lab({ usb: true });
    const dir = path.join(l.usbDir, '芯工坊作业');
    fs.mkdirSync(dir, { recursive: true });
    const stale = path.join(dir, '旧的.sncctask.json.tmp-1-2-3');
    const fresh = path.join(dir, '别人的.sncctask.json.tmp-9-8-7');
    const keep = path.join(dir, '不是临时文件.tmp-x');
    for (const p of [stale, fresh, keep]) fs.writeFileSync(p, '半个文件');
    const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);
    fs.utimesSync(stale, dayAgo, dayAgo);
    fs.utimesSync(keep, dayAgo, dayAgo);
    const r = await l.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(r.ok).toBe(true);
    expect(fs.readdirSync(dir).sort()).toEqual(['别人的.sncctask.json.tmp-9-8-7', '流水灯.sncctask.json', '不是临时文件.tmp-x'].sort());
    // U 盘拔了：写不成，自己刚写的临时文件不能留在那儿
    const l2 = lab({ usb: true });
    fs.writeFileSync(path.join(l2.usbDir, '芯工坊作业'), '占位');
    const bad = await l2.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(bad.ok).toBe(false);
    expect(fs.readdirSync(l2.usbDir)).toEqual(['芯工坊作业']);
  });

  it('文件名带着 .. 和分隔符：存不出去，只会落进「芯工坊作业」文件夹', async () => {
    const l = lab({ desktop: true });
    const r = await l.store.save({ target: 'desktop', kind: 'task', name: '..\\..\\偷换的', text: TASK });
    expect(r.ok).toBe(true);
    expect(r.path!.startsWith(path.join(l.desktopDir, '芯工坊作业') + path.sep)).toBe(true);
    expect(fs.existsSync(path.join(l.root, '偷换的.sncctask.json'))).toBe(false);
  });

  it('没插 U 盘 / 找不到桌面：ok=false 加一句中文，不写任何文件', async () => {
    const l = lab({ desktop: true, places: fakePlaces({ desktop: null }) });
    const noUsb = await l.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(noUsb.ok).toBe(false);
    expect(noUsb.error).toContain('U 盘');
    const none = lab({ places: fakePlaces({ desktop: null }) });
    const t = await none.store.targets();
    expect(t).toEqual({ ok: true, usb: null, desktop: null, portable: false });
    const noDesk = await none.store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: TASK });
    expect(noDesk.ok).toBe(false);
    expect(noDesk.error).toContain('桌面');
    expect(fs.readdirSync(none.root)).toEqual(['U盘', '桌面']); // 什么都没建
  });

  it('要求的种类 / 目标 / 内容不对：ok=false，不抛异常', async () => {
    const l = lab({ usb: true, desktop: true });
    expect((await l.store.save({ target: 'usb', kind: '别的', name: 'a', text: 'x' } as never)).ok).toBe(false);
    expect((await l.store.save({ target: '别处', kind: 'task', name: 'a', text: 'x' } as never)).ok).toBe(false);
    expect((await l.store.save({ target: 'usb', kind: 'task', name: 'a', text: 42 } as never)).ok).toBe(false);
    expect((await l.store.save({ target: 'usb', kind: 'task', name: '...', text: 'x' })).ok).toBe(false);
    expect((await l.store.save({ target: 'usb', kind: 'task', name: 'a', text: 'x'.repeat(4 * 1024 * 1024 + 1) })).ok).toBe(false);
    expect(fs.existsSync(path.join(l.usbDir, '芯工坊作业'))).toBe(false); // 连文件夹都没建
  });

  it('U 盘拔了 / 写保护：写不进去时报「写不进 U 盘」，不留半个文件', async () => {
    const l = lab({ usb: true });
    // 用一个同名普通文件占住「芯工坊作业」这个名字，mkdir 就建不出文件夹
    fs.writeFileSync(path.join(l.usbDir, '芯工坊作业'), '占位');
    const r = await l.store.save({ target: 'usb', kind: 'task', name: '流水灯', text: TASK });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('写不进 U 盘');
  });

  it('U 盘模式和没给 U 盘根时，U 盘 = Windows 报的第一块可移动磁盘（固定硬盘不算）', async () => {
    const l = lab({ places: fakePlaces({ usb: { drive: 'E:', label: '我的U盘' }, desktop: null }) });
    const t = await l.store.targets();
    expect(t).toEqual({ ok: true, usb: { drive: 'E:', label: '我的U盘' }, desktop: null, portable: false });
    const l2 = lab({ places: fakePlaces({ desktop: path.join(l.root, '真桌面') }) });
    const t2 = await l2.store.targets();
    expect(t2.usb).toBeNull();
    expect(t2.desktop).toBe(path.join(l.root, '真桌面', '芯工坊作业'));
  });

  it('便携模式：U 盘 = 软件所在的那个盘（只看盘符，不往里写）', async () => {
    const root = tmp('sncc-handout-app-');
    const store = createHandoutStore({ places: fakePlaces(), portable: true, appRoot: path.join(root, '芯工坊 SNCC'), reveal: () => {} });
    const t = await store.targets();
    expect(t.portable).toBe(true);
    expect(t.usb!.drive).toBe(path.parse(root).root.replace(/[\\/]$/, ''));
  });

  it('环境变量 SNCC_HANDOUT_DESKTOP（开发实例 / 冒烟把「桌面」指到别处）：桌面 = 那个文件夹\\芯工坊作业；没设就是 Windows 报的桌面', async () => {
    const root = tmp('sncc-handout-env-');
    const envDir = path.join(root, '别处的桌面');
    const before = process.env.SNCC_HANDOUT_DESKTOP;
    process.env.SNCC_HANDOUT_DESKTOP = envDir;
    try {
      const store = createHandoutStore({ places: fakePlaces({ desktop: path.join(root, '真桌面') }), reveal: () => {} });
      expect((await store.targets()).desktop).toBe(path.join(envDir, '芯工坊作业'));
      const r = await store.save({ target: 'desktop', kind: 'task', name: '流水灯', text: TASK });
      expect(r.path).toBe(path.join(envDir, '芯工坊作业', '流水灯.sncctask.json'));
      expect(fs.existsSync(path.join(root, '真桌面'))).toBe(false); // 没往「真桌面」写
    } finally {
      if (before === undefined) delete process.env.SNCC_HANDOUT_DESKTOP;
      else process.env.SNCC_HANDOUT_DESKTOP = before;
    }
    const plain = createHandoutStore({ places: fakePlaces({ desktop: path.join(root, '真桌面') }), reveal: () => {} });
    expect((await plain.targets()).desktop).toBe(path.join(root, '真桌面', '芯工坊作业'));
  });
});

describe('列 U 盘上的作业（老师收作业）', () => {
  function put(dir: string, rel: string, text: string, agoMs = 0): void {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text, 'utf8');
    const t = new Date(Date.now() - agoMs);
    fs.utimesSync(p, t, t);
  }

  it('从 U 盘根往下找作业和学习记录，新的在前；系统文件夹和软件自己的文件夹跳过', async () => {
    const l = lab({ usb: true });
    const u = l.usbDir;
    put(u, path.join('芯工坊作业', '一班_张三_流水灯.sncchomework.json'), HOMEWORK, 0);
    put(u, path.join('三班', '二组', '李四_流水灯.SNCCHOMEWORK.JSON'), HOMEWORK.replace('张三', '李四'), 60_000);
    put(u, '王五.snccreport.json', '{"sncc":"report"}', 120_000);
    put(u, '不要的.txt', 'x');
    put(u, path.join('芯工坊作业', '不是作业.json'), '{}');
    put(u, path.join('System Volume Information', '坏.sncchomework.json'), '{}');
    put(u, path.join('$RECYCLE.BIN', '删掉的.sncchomework.json'), '{}');
    put(u, path.join('芯工坊 SNCC_v0.3.0', 'data', '芯工坊作业', '软件里的.sncchomework.json'), '{}');
    const r = await l.store.list();
    expect(r.ok).toBe(true);
    expect(r.files!.map((f) => f.name)).toEqual(['一班_张三_流水灯.sncchomework.json', '李四_流水灯.SNCCHOMEWORK.JSON', '王五.snccreport.json']);
    expect(r.files![0].text).toBe(HOMEWORK);
    expect(r.files![1].path).toBe(path.join(u, '三班', '二组', '李四_流水灯.SNCCHOMEWORK.JSON'));
    expect(r.files![2].size).toBe(fs.statSync(path.join(u, '王五.snccreport.json')).size);
  });

  it('没插 U 盘：ok=false', async () => {
    const l = lab();
    const r = await l.store.list();
    expect(r.ok).toBe(false);
    expect(r.error).toContain('U 盘');
  });

  it('U 盘模式下不进软件自己的文件夹；超过数量上限就停，并说明没列全', async () => {
    const root = tmp('sncc-handout-usb-');
    const appDir = path.join(root, '芯工坊 SNCC');
    fs.mkdirSync(appDir, { recursive: true });
    const store = createHandoutStore({ usbRoot: root, portable: true, appRoot: appDir, places: fakePlaces(), reveal: () => {}, maxFiles: 2 });
    for (let i = 1; i <= 5; i += 1) put(root, `作业${i}.sncchomework.json`, HOMEWORK);
    put(appDir, '自己的.sncchomework.json', HOMEWORK);
    const r = await store.list();
    expect(r.files!.length).toBe(2);
    expect(r.truncated).toBe(true);
    expect(r.files!.every((f) => !f.path.startsWith(appDir))).toBe(true);
  });

  it('目录联接不会被跟出去（U 盘里一个指到别处的「传送门」，里面放着作业文件也不收）', async () => {
    const l = lab({ usb: true });
    const outside = path.join(l.root, 'U盘外面');
    put(outside, '外面的.sncchomework.json', HOMEWORK);
    const link = path.join(l.usbDir, '传送门');
    try {
      fs.symlinkSync(outside, link, 'junction');
    } catch {
      return; // 这台机器建不了目录联接：这条不测
    }
    const r = await l.store.list();
    expect(r.files!.map((f) => f.name)).toEqual([]);
  });

  it('单个太大、或者这次读的内容总量到了顶：只列名字不读内容（text 为 null）', async () => {
    const root = tmp('sncc-handout-big-');
    const big = 'x'.repeat(1024 * 1024);
    put(root, '甲.sncchomework.json', big);
    put(root, '乙.sncchomework.json', big);
    put(root, '丙.sncchomework.json', HOMEWORK);
    const store = createHandoutStore({ usbRoot: root, places: fakePlaces(), reveal: () => {}, maxTotalReadBytes: 1024 * 1024 + 512 });
    const r = await store.list();
    const byName = Object.fromEntries(r.files!.map((f) => [f.name, f]));
    // 先读到的那个大文件读得进来（目录项的先后由文件系统定，不假设谁先），第二个总量超了就不读；小文件照读
    const bigRead = [byName['甲.sncchomework.json'].text, byName['乙.sncchomework.json'].text].filter((t) => t !== null).length;
    expect(bigRead).toBe(1);
    expect(byName['丙.sncchomework.json'].text).toBe(HOMEWORK);
    expect(r.files!.length).toBe(3);
    expect(r.truncated).toBeUndefined(); // 文件都列上了，只是有的没读内容
  });
});

describe('打开文件夹', () => {
  it('桌面 / U 盘各自的「芯工坊作业」文件夹；没插 U 盘回 ok=false；不认识的目标回 ok=false', async () => {
    const l = lab({ usb: true, desktop: true });
    expect(await l.store.reveal({ target: 'desktop' })).toEqual({ ok: true });
    expect(await l.store.reveal({ target: 'usb' })).toEqual({ ok: true });
    expect(l.revealed).toEqual([path.join(l.desktopDir, '芯工坊作业'), path.join(l.usbDir, '芯工坊作业')]);
    expect(fs.existsSync(path.join(l.usbDir, '芯工坊作业'))).toBe(true); // 文件夹还没有就先建出来
    const none = lab({ places: fakePlaces() });
    expect((await none.store.reveal({ target: 'usb' })).ok).toBe(false);
    expect(none.revealed).toEqual([]);
    expect((await none.store.reveal({ target: 'x' } as never)).ok).toBe(false);
  });
});

describe('HTTP 接口', () => {
  let server: http.Server;
  let port = 0;
  let l: ReturnType<typeof lab>;
  let baseDeps: AppDeps;
  let badGate: string[] = [];

  beforeAll(async () => {
    l = lab({ usb: true, desktop: true });
    const staticDir = path.join(l.root, 'static');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>handout</html>');
    baseDeps = {
      healthImpl: () => ({ app: 'sncc', version: 'test', sdcc: { found: true }, stcgal: { found: true } }),
      logImpl: () => void badGate.push('log'),
      appDist: staticDir,
      projectsStore: createProjectsStore({ dir: path.join(l.root, '实验'), reveal: () => {} }),
      profileStore: createProfileStore({ env: {}, roots: [l.root] }),
      handoutStore: l.store,
    };
    server = http.createServer(createApp(baseDeps));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(async () => {
    server.close();
  });

  function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any; text: string }> {
    const data = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: url,
          headers: {
            ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c.toString('utf8')));
          res.on('end', () => {
            let json: unknown = null;
            try {
              json = text ? JSON.parse(text) : null; // 入口的 Host 闸回的是纯文字
            } catch {
              json = null;
            }
            resolve({ status: res.statusCode ?? 0, json, text });
          });
        },
      );
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
  }

  it('GET /api/handout/targets 说有没有 U 盘、桌面文件夹在哪', async () => {
    const r = await call('GET', '/api/handout/targets');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, usb: { drive: 'C:', label: '测试盘' }, desktop: path.join(l.desktopDir, '芯工坊作业'), portable: false });
  });

  it('POST /api/handout/save 存文件，回实际文件名；出错回 200 + ok=false + 中文 error', async () => {
    const ok = await call('POST', '/api/handout/save', { target: 'usb', kind: 'homework', name: '一班_张三_流水灯', text: HOMEWORK });
    expect(ok.status).toBe(200);
    expect(ok.json.ok).toBe(true);
    expect(ok.json.name).toBe('一班_张三_流水灯.sncchomework.json');
    expect(fs.readFileSync(path.join(l.usbDir, '芯工坊作业', ok.json.name), 'utf8')).toBe(HOMEWORK);
    const bad = await call('POST', '/api/handout/save', { target: 'desktop', kind: 'homework', name: '', text: HOMEWORK });
    expect(bad.status).toBe(200);
    expect(bad.json.ok).toBe(false);
    expect(typeof bad.json.error).toBe('string');
  });

  it('POST /api/handout/list 不用带内容；POST /api/handout/reveal 只认 usb / desktop', async () => {
    const list = await call('POST', '/api/handout/list', {});
    expect(list.status).toBe(200);
    expect(list.json.ok).toBe(true);
    expect(list.json.files.map((f: { name: string }) => f.name)).toContain('一班_张三_流水灯.sncchomework.json');
    const rev = await call('POST', '/api/handout/reveal', { target: 'usb' });
    expect(rev.json).toEqual({ ok: true });
    expect(l.revealed).toEqual([path.join(l.usbDir, '芯工坊作业')]);
    const bad = await call('POST', '/api/handout/reveal', { target: 'C:\\Windows' });
    expect(bad.json.ok).toBe(false);
    expect(l.revealed.length).toBe(1);
  });

  it('写接口的三道安全闸都在：别的网站网页发来的请求（Origin 不同）、不是 JSON 的、Host 不对的，一律不存', async () => {
    const before = l.revealed.length;
    const evil = await call('POST', '/api/handout/save', { target: 'desktop', kind: 'task', name: '坏人的', text: TASK }, { Origin: 'https://evil.example' });
    expect([403, 415]).toContain(evil.status);
    expect(fs.existsSync(path.join(l.desktopDir, '芯工坊作业', '坏人的.sncctask.json'))).toBe(false);
    const text = await call('POST', '/api/handout/save', { target: 'desktop', kind: 'task', name: '坏人的2', text: TASK }, { 'Content-Type': 'text/plain' });
    expect(text.status).toBe(415);
    const host = await call('POST', '/api/handout/reveal', { target: 'usb' }, { Host: 'evil.example:1234' });
    expect(host.status).toBe(403);
    expect(l.revealed.length).toBe(before);
    expect(fs.existsSync(path.join(l.desktopDir, '芯工坊作业', '坏人的2.sncctask.json'))).toBe(false);
  });
});
