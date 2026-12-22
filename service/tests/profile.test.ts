/**
 * 存档（便携模式 / U 盘）的测试：service/src/profile.ts 的读写 / 扫描 / 拉推，加上 main.ts 里那几条路由。
 * 全部在临时目录里跑；「U 盘」用临时目录冒充（roots 注入），绝不真扫 C~Z、不碰真实的「文档」。
 */
import { afterEach, beforeAll, afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createProfileStore, isPortableMode, resolveDataDir, type ProfileStore } from '../src/profile';
import { createApp } from '../src/main';
import type { AppDeps } from '../src/main';

let tmpDirs: string[] = [];
function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-prt-'));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  tmpDirs = [];
});

const PROJECT = { sncc: '1', project: { name: 'x', source: '', circuit: { parts: [] }, clockHz: 11059200, model: 'small' } };

/** 一个便携模式的 store：数据目录、本机实验目录、「U 盘」根都指向临时目录（盘的信息用假的，不真去问 Windows） */
function makeStore(
  opts: { root?: string; dataDir?: string; roots?: string[]; systemDrive?: string; drives?: Map<string, { removable: boolean; label: string }> } = {},
): { store: ProfileStore; dataDir: string; localDir: string; root: string } {
  const dataDir = opts.dataDir ?? path.join(makeDir(), 'data');
  const localDir = makeDir();
  const root = opts.root ?? makeDir();
  const fakeDrives = opts.drives ?? new Map<string, { removable: boolean; label: string }>();
  const store = createProfileStore({
    env: { SNCC_PORTABLE: '1', SNCC_DATA_DIR: dataDir, ...(opts.systemDrive ? { SystemDrive: opts.systemDrive } : {}) },
    localDir: () => localDir,
    roots: opts.roots ?? [root],
    driveInfo: async () => fakeDrives,
  });
  return { store, dataDir, localDir, root };
}

/** 放一份存档（形状和 U 盘上的一样：profile.json + 实验\*.sncc.json） */
function putArchive(dir: string, keys: Record<string, string>, experiments: Array<[string, string]> = []): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(keys), 'utf8');
  if (experiments.length) {
    fs.mkdirSync(path.join(dir, '实验'), { recursive: true });
    for (const [name, content] of experiments) fs.writeFileSync(path.join(dir, '实验', name), content, 'utf8');
  }
  return path.join(dir, 'profile.json');
}

/* ───────────── 环境变量判定 ───────────── */

describe('便携模式判定（只认环境变量）', () => {
  it('SNCC_PORTABLE=1 开；SNCC_DATA_DIR 也算；都没有 = 普通模式', () => {
    expect(isPortableMode({ SNCC_PORTABLE: '1' })).toBe(true);
    expect(isPortableMode({ SNCC_PORTABLE: 'true' })).toBe(true);
    expect(isPortableMode({ SNCC_DATA_DIR: 'D:\\x' })).toBe(true);
    expect(isPortableMode({})).toBe(false);
    expect(isPortableMode({ SNCC_PORTABLE: '0' })).toBe(false);
    expect(isPortableMode({ SNCC_PORTABLE: '' })).toBe(false);
  });

  it('数据目录：SNCC_DATA_DIR 优先；只有便携开关时落到含 data 的目录；普通模式 null', () => {
    expect(resolveDataDir({ SNCC_DATA_DIR: 'D:\\随身' })).toBe(path.resolve('D:\\随身'));
    const d = resolveDataDir({ SNCC_PORTABLE: '1' });
    expect(d).toContain('data');
    expect(resolveDataDir({})).toBeNull();
  });
});

/* ───────────── 档案读写 ───────────── */

describe('档案读写（数据目录的 profile.json）', () => {
  it('写进去的能读回来；info 里键升序、带修改时间', () => {
    const { store, dataDir } = makeStore();
    expect(store.portable()).toBe(true);
    expect(store.info().keyCount).toBe(0);
    const r = store.put({ 'sncc.pet.v1': '{"xp":30}', 'sncc.skin': 'a-glass', 'sncc.tasks.v1': '{}' });
    expect(r.ok).toBe(true);
    expect(r.keyCount).toBe(3);
    const info = store.info();
    expect(info.portable).toBe(true);
    expect(info.dataDir).toBe(dataDir);
    expect(info.keys).toEqual({ 'sncc.pet.v1': '{"xp":30}', 'sncc.skin': 'a-glass', 'sncc.tasks.v1': '{}' });
    expect(Object.keys(info.keys)).toEqual(Object.keys(info.keys).sort());
    expect(info.updatedAt).not.toBeNull();
    // 文件真的是 JSON 键值
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'profile.json'), 'utf8')) as Record<string, string>;
    expect(raw['sncc.skin']).toBe('a-glass');
  });

  it('再写一遍是原子覆盖（不留临时文件），不是追加', () => {
    const { store, dataDir } = makeStore();
    store.put({ a: '1' });
    store.put({ b: '2' });
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'profile.json'), 'utf8')) as Record<string, string>;
    expect(raw).toEqual({ b: '2' });
    expect(fs.readdirSync(dataDir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('键值不是字符串：当格式不对，一个字都不写', () => {
    const { store, dataDir } = makeStore();
    expect(store.put({ a: 123 } as unknown as Record<string, string>).ok).toBe(false);
    expect(store.put('not-an-object' as unknown as Record<string, string>).ok).toBe(false);
    expect(store.put([{ a: '1' }] as unknown as Record<string, string>).ok).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'profile.json'))).toBe(false);
  });

  it('坏档案：当空、改名 profile.bad-*.json 留在原地', () => {
    const { store, dataDir } = makeStore();
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'profile.json'), '{oops', 'utf8');
    const info = store.info();
    expect(info.keyCount).toBe(0);
    expect(info.error).toBeTruthy();
    const leftovers = fs.readdirSync(dataDir);
    expect(leftovers.some((n) => n.startsWith('profile.bad-') && n.endsWith('.json'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'profile.json'))).toBe(false); // 原名已经不在了
    // 接着写新档案不受影响
    expect(store.put({ a: '1' }).ok).toBe(true);
  });

  it('写不进去（数据目录的路径被一个文件占着）：报错不抛', () => {
    const fileAsDir = makeDir();
    fs.writeFileSync(path.join(fileAsDir, 'blocker'), 'x', 'utf8');
    const s = createProfileStore({ env: { SNCC_DATA_DIR: path.join(fileAsDir, 'blocker') }, localDir: () => fileAsDir });
    expect(s.put({ a: '1' }).ok).toBe(false);
  });
});

/* ───────────── 扫描 ───────────── */

describe('扫描存档（fake 的「U 盘」）', () => {
  it('找到「芯工坊存档」和「便携版 data」两种形状，按时间新到旧；本机的数据目录跳过', async () => {
    const root = makeDir();
    const dataDir = path.join(root, '本机软件', 'data'); // 本机自己的就放在扫描根里，必须被跳过
    const { store } = makeStore({ root, dataDir });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'profile.json'), '{"own":1}', 'utf8');

    const a1 = putArchive(path.join(root, '芯工坊存档'), { 'sncc.pet.v1': '{}' }, [['流水灯.sncc.json', JSON.stringify(PROJECT)]]);
    const a2 = putArchive(path.join(root, '随身软件', 'data'), { 'sncc.pet.v1': '{}', 'sncc.skin': 'cyber' });
    // 把 a1 的时间弄旧一点，看排序
    const old = new Date(Date.now() - 86400000);
    fs.utimesSync(a1, old, old);

    const scan = await store.scan();
    expect(scan.ok).toBe(true);
    expect(scan.archives.map((a) => a.path.toLowerCase())).toEqual([a2.toLowerCase(), a1.toLowerCase()]);
    expect(scan.archives[1].keyCount).toBe(1);
    expect(scan.archives[1].experiments).toBe(1);
    expect(scan.archives[0].experiments).toBe(0);
    // 本机自己的没进来
    expect(scan.archives.map((a) => a.path.toLowerCase())).not.toContain(path.join(dataDir, 'profile.json').toLowerCase());
  });

  it('系统目录不翻、隔两层的数据目录不算', async () => {
    const root = makeDir();
    const { store } = makeStore({ root });
    putArchive(path.join(root, '$RECYCLE.BIN', 'data'), { a: '1' });
    putArchive(path.join(root, '一层', '二层', 'data'), { a: '1' });
    expect((await store.scan()).archives.filter((a) => !a.fresh)).toEqual([]);
  });

  it('全新的 U 盘（什么都没有）：列出一个「可以新建存档」的位置，带着盘符和卷标', async () => {
    const root = makeDir();
    const drives = new Map([[path.resolve(root).toLowerCase(), { removable: true, label: '我的U盘' }]]);
    const { store } = makeStore({ root, drives });
    const scan = await store.scan();
    expect(scan.archives.length).toBe(1);
    const a = scan.archives[0];
    expect(a.fresh).toBe(true);
    expect(a.path).toBe(path.join(root, '芯工坊存档', 'profile.json'));
    expect(a.drive).toBe(root);
    expect(a.removable).toBe(true);
    expect(a.label).toBe('我的U盘');
    // 问不到盘的信息（没有 PowerShell 的机器）也照样列得出来，只是不带卷标
    const bare = makeStore({ root });
    const b = (await bare.store.scan()).archives[0];
    expect(b.fresh).toBe(true);
    expect(b.label).toBeUndefined();
    expect(b.removable).toBeUndefined();
  });

  it('系统盘不提；盘上已经有存档就不再提新建；可移动磁盘排在本地磁盘前面', async () => {
    const usb = makeDir();
    const fixed = makeDir();
    const sys = makeDir();
    const drives = new Map([
      [path.resolve(usb).toLowerCase(), { removable: true, label: 'U盘' }],
      [path.resolve(fixed).toLowerCase(), { removable: false, label: '新加卷' }],
    ]);
    const { store } = makeStore({ roots: [sys, fixed, usb], systemDrive: sys, drives });
    // fixed 上已经有便携版的 data：它不再算「可以新建」
    putArchive(path.join(fixed, '芯工坊 SNCC', 'data'), { 'sncc.pet.v1': '{}' });
    const list = (await store.scan()).archives;
    expect(list.map((a) => a.fresh)).toEqual([undefined, true]);
    expect(list[1].drive).toBe(usb);
    // 系统盘和已有存档的盘都没被当成新建的位置
    expect(list.some((a) => a.fresh && a.drive === sys)).toBe(false);
    expect(list.some((a) => a.fresh && a.drive === fixed)).toBe(false);
    // 两个都是空的：可移动的排前面（上面那个 fixed 已经被放了存档，这里换两个新的）
    const usb2 = makeDir();
    const fixed2 = makeDir();
    const drives2 = new Map([
      [path.resolve(usb2).toLowerCase(), { removable: true, label: 'U盘' }],
      [path.resolve(fixed2).toLowerCase(), { removable: false, label: '新加卷' }],
    ]);
    const { store: s2 } = makeStore({ roots: [fixed2, usb2], systemDrive: sys, drives: drives2 });
    const l2 = (await s2.scan()).archives.filter((a) => a.fresh);
    expect(l2.map((a) => a.drive)).toEqual([usb2, fixed2]);
  });

  it('往「新建」的位置存过去：文件夹自己建、档案写进去；以后它就是一份真存档了', async () => {
    const root = makeDir();
    const { store, localDir } = makeStore({ root });
    fs.writeFileSync(path.join(localDir, '流水灯.sncc.json'), JSON.stringify(PROJECT), 'utf8');
    const fresh = (await store.scan()).archives[0];
    // 读 / 拉：还是空的，但不出错
    expect(store.read(fresh.path)).toEqual({ ok: true, keys: {}, experiments: [] });
    expect(store.pull(fresh.path)).toEqual({ ok: true, copied: 0, renamed: 0, skipped: 0 });
    // 写 + 推
    expect(store.write(fresh.path, { 'sncc.pet.v1': '{"xp":30}' }).ok).toBe(true);
    expect(fs.existsSync(path.join(root, '芯工坊存档', 'profile.json'))).toBe(true);
    expect(store.push(fresh.path)).toEqual({ ok: true, copied: 1, renamed: 0, skipped: 0 });
    expect(fs.existsSync(path.join(root, '芯工坊存档', '实验', '流水灯.sncc.json'))).toBe(true);
    const after = (await store.scan()).archives;
    expect(after.length).toBe(1);
    expect(after[0].fresh).toBeUndefined();
    expect(after[0].keyCount).toBe(1);
    expect(after[0].experiments).toBe(1);
  });

  it('U 盘里拷了一份芯工坊（还没用过）：新建的位置就是它自己的数据文件夹，存过去以后从 U 盘启动打开就是这份进度', async () => {
    const root = makeDir();
    const { store, localDir } = makeStore({ root, drives: new Map([[path.resolve(root).toLowerCase(), { removable: true, label: 'U盘' }]]) });
    const appDir = path.join(root, '芯工坊 SNCC');
    fs.mkdirSync(path.join(appDir, 'service', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'service', 'dist', 'main.js'), '// 假装是包里的服务', 'utf8');
    fs.writeFileSync(path.join(appDir, '启动 芯工坊（U盘模式）.bat'), '@echo off', 'utf8');
    fs.writeFileSync(path.join(localDir, '流水灯.sncc.json'), JSON.stringify(PROJECT), 'utf8');
    const list = (await store.scan()).archives;
    expect(list.length).toBe(1);
    expect(list[0].fresh).toBe(true);
    expect(list[0].inApp).toBe(true);
    expect(list[0].path).toBe(path.join(appDir, 'data', 'profile.json'));
    expect(list[0].label).toBe('U盘');
    expect(store.write(list[0].path, { 'sncc.pet.v1': '{"xp":30}' }).ok).toBe(true);
    expect(store.push(list[0].path).ok).toBe(true);
    // 和 U 盘模式用的是同一个位置：<软件文件夹>\data\profile.json + 实验\
    expect(JSON.parse(fs.readFileSync(path.join(appDir, 'data', 'profile.json'), 'utf8'))).toEqual({ 'sncc.pet.v1': '{"xp":30}' });
    expect(fs.existsSync(path.join(appDir, 'data', '实验', '流水灯.sncc.json'))).toBe(true);
    // 现在它是一份真存档了（形状二），不再算「新建」
    const after = (await store.scan()).archives;
    expect(after.length).toBe(1);
    expect(after[0].fresh).toBeUndefined();
    expect(after[0].experiments).toBe(1);
    // 对照：同一个盘上没有芯工坊时，新建的是单独的「芯工坊存档」文件夹
    const bare = makeDir();
    const b = (await makeStore({ root: bare }).store.scan()).archives[0];
    expect(b.inApp).toBeUndefined();
    expect(b.path).toBe(path.join(bare, '芯工坊存档', 'profile.json'));
  });

  it('「新建」也只认列出来的那几个位置：别的路径（穿越出去的）照样不收', async () => {
    const root = makeDir();
    const { store } = makeStore({ root });
    await store.scan();
    const sneak = path.join(root, '芯工坊存档', '..', '..', '别处', '芯工坊存档', 'profile.json');
    expect(store.write(sneak, { a: '1' }).ok).toBe(false);
    expect(store.push(sneak).ok).toBe(false);
  });
});

/* ───────────── sync 读 / 写 / 拉 / 推 ───────────── */

describe('sync 读 / 写', () => {
  it('读认 scan 给过的路径；别的路径（穿越、别的文件夹）一律不收', () => {
    const { store, root } = makeStore();
    const p = putArchive(path.join(root, '芯工坊存档'), { a: '1' });
    const r = store.read(p);
    expect(r.ok).toBe(true);
    expect(r.keys).toEqual({ a: '1' });

    const outside = putArchive(makeDir(), { secret: '1' }); // 不在扫描根里
    const bads: unknown[] = [outside, p + '.bad', path.join(root, '..', '..', 'etc', 'profile.json'), '', 'D:\\芯工坊存档\\profile.json', 123, 'C:\\Windows\\profile.json'];
    for (const bad of bads) {
      expect(store.read(bad as string).ok).toBe(false);
      expect(store.pull(bad as string).ok).toBe(false);
      expect(store.push(bad as string).ok).toBe(false);
      expect(store.write(bad as string, { a: '1' }).ok).toBe(false);
    }
  });

  it('写回存档是原子覆盖；值不是字符串不写', () => {
    const { store, root } = makeStore();
    const p = putArchive(path.join(root, '随身软件', 'data'), { a: '1' });
    expect(store.write(p, { b: '2' }).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(p, 'utf8'))).toEqual({ b: '2' });
    expect(store.write(p, { b: 3 }).ok).toBe(false);
    expect(JSON.parse(fs.readFileSync(p, 'utf8'))).toEqual({ b: '2' });
  });
});

describe('实验拉 / 推（三种情形）', () => {
  it('没有的拷进来；一模一样的跳过；同名不一样的另存「（来自存档 MM-DD）」不覆盖', () => {
    const { store, localDir, root } = makeStore();
    const mineName = '我的流水灯.sncc.json';
    fs.writeFileSync(path.join(localDir, mineName), JSON.stringify({ ...PROJECT, v: 1 }), 'utf8');
    // 本机这份的修改时间往后挪 10 秒：和存档里同名那份（大小一样）拉开，别落在「2 秒内算同一个」的容差里
    const later = new Date(Date.now() + 10000);
    fs.utimesSync(path.join(localDir, mineName), later, later);
    const same = '一样的.sncc.json';
    const archive = path.join(root, '芯工坊存档');
    const p = putArchive(
      archive,
      { a: '1' },
      [
        ['新的.sncc.json', JSON.stringify(PROJECT)],
        [same, JSON.stringify(PROJECT)],
        [mineName, JSON.stringify({ ...PROJECT, v: 2 })], // 和本机同名但不一样
      ],
    );
    // 「一样的」：内容和修改时间都对齐
    fs.copyFileSync(path.join(archive, '实验', same), path.join(localDir, same));
    const st = fs.statSync(path.join(archive, '实验', same));
    fs.utimesSync(path.join(localDir, same), st.atime, st.mtime);

    const r = store.pull(p);
    expect(r).toEqual({ ok: true, copied: 1, renamed: 1, skipped: 1 });
    expect(fs.existsSync(path.join(localDir, '新的.sncc.json'))).toBe(true);
    // 本机的没被覆盖
    expect(JSON.parse(fs.readFileSync(path.join(localDir, mineName), 'utf8')).v).toBe(1);
    // 另存的那份带「（来自存档 MM-DD）」
    const d = new Date(st.mtimeMs);
    const stamp = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const renamedPath = path.join(localDir, `我的流水灯（来自存档 ${stamp}）.sncc.json`);
    expect(fs.existsSync(renamedPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(renamedPath, 'utf8')).v).toBe(2);
    // 再拉一遍：全部成「跳过」
    expect(store.pull(p)).toEqual({ ok: true, copied: 0, renamed: 0, skipped: 3 });
  });

  it('推是反过来：本机的拷进存档，规则一样', () => {
    const { store, localDir, root } = makeStore();
    const archive = path.join(root, '随身软件', 'data');
    const p = putArchive(archive, {}, [['旧的.sncc.json', JSON.stringify(PROJECT)]]);
    fs.writeFileSync(path.join(localDir, '我的.sncc.json'), JSON.stringify({ ...PROJECT, v: 5 }), 'utf8');
    expect(store.push(p)).toEqual({ ok: true, copied: 1, renamed: 0, skipped: 0 });
    expect(fs.existsSync(path.join(archive, '实验', '我的.sncc.json'))).toBe(true);
    // 再推一遍：跳过
    expect(store.push(p)).toEqual({ ok: true, copied: 0, renamed: 0, skipped: 1 });
    // 同名不同内容：另存「（来自本机 MM-DD）」，不覆盖存档里那份
    fs.writeFileSync(path.join(localDir, '旧的.sncc.json'), JSON.stringify({ ...PROJECT, v: 9 }), 'utf8');
    expect(store.push(p).renamed).toBe(1);
    expect(fs.readdirSync(path.join(archive, '实验')).filter((n) => n.includes('来自本机'))).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(archive, '实验', '旧的.sncc.json'), 'utf8')).sncc).toBe('1');
  });
});

/* ───────────── 路由 ───────────── */

describe('路由（createApp 挂进真 HTTP）', () => {
  let server: http.Server;
  let server2: http.Server;
  let port = 0;
  let port2 = 0;
  let normalStore: ProfileStore;
  let portableStore: ProfileStore;
  let root = '';
  let archivePath = '';
  let staticDir = '';
  const logLines: string[] = [];
  let baseDeps: AppDeps;

  beforeAll(async () => {
    // 这组测试自己的一套目录：不进 tmpDirs（afterEach 会清那个，会把还没跑完的路由测试的地盘拆了）
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-prt-route-'));
    staticDir = path.join(root, 'static');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>prt</html>', 'utf8');
    baseDeps = {
      healthImpl: () => ({ app: 'sncc', version: 'test', sdcc: { found: true }, stcgal: { found: true } }),
      logImpl: (l) => void logLines.push(l),
      appDist: staticDir,
    };
    normalStore = createProfileStore({ env: {}, roots: [root] });
    const localDir = path.join(root, '本机实验');
    fs.mkdirSync(localDir, { recursive: true });
    portableStore = createProfileStore({ env: { SNCC_PORTABLE: '1', SNCC_DATA_DIR: path.join(root, '本机软件', 'data') }, roots: [root], localDir: () => localDir });
    archivePath = putArchive(path.join(root, '芯工坊存档'), { 'sncc.pet.v1': '{"xp":30}' }, [['新的.sncc.json', JSON.stringify(PROJECT)]]);
    server = http.createServer(createApp({ ...baseDeps, profileStore: portableStore }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    port = (server.address() as net.AddressInfo).port;
    server2 = http.createServer(createApp({ ...baseDeps, profileStore: normalStore }));
    await new Promise<void>((done) => server2.listen(0, '127.0.0.1', () => done()));
    port2 = (server2.address() as net.AddressInfo).port;
  });
  afterAll(async () => {
    server.close();
    server2.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  interface Res {
    status: number;
    json: () => Record<string, unknown>;
  }
  function req(srvPort: number, method: string, url: string, body?: unknown): Promise<Res> {
    const data = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const r = http.request(
        { host: '127.0.0.1', port: srvPort, method, path: url, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} },
        (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c.toString('utf8')));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              json: () => JSON.parse(text) as Record<string, unknown>,
            }),
          );
        },
      );
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
  }

  it('GET /api/profile：便携模式带数据目录和键值；health 带 portable / dataDir', async () => {
    const r = await req(port, 'GET', '/api/profile');
    expect(r.status).toBe(200);
    const j = r.json();
    expect(j.portable).toBe(true);
    expect(j.keyCount).toBe(0); // 数据目录还没写过
    expect(j.keys).toEqual({});
  });

  it('PUT /api/profile：便携模式写进去', async () => {
    const r = await req(port, 'PUT', '/api/profile', { keys: { 'sncc.pet.v1': '{"xp":9}' } });
    expect(r.status).toBe(200);
    expect(r.json().ok).toBe(true);
  });

  it('PUT /api/profile：普通模式回 400 + not-portable；GET 是普通形状', async () => {
    const p = await req(port2, 'PUT', '/api/profile', { keys: { a: '1' } });
    expect(p.status).toBe(400);
    expect(p.json().reason).toBe('not-portable');
    const g = await req(port2, 'GET', '/api/profile');
    expect(g.status).toBe(200);
    expect(g.json().portable).toBe(false);
    expect(g.json().dataDir).toBeNull();
  });

  it('/api/sync/scan → read；不认识的路径 ok:false；坏请求也不 500', async () => {
    const s = await req(port, 'GET', '/api/sync/scan');
    expect(s.status).toBe(200);
    const archives = s.json().archives as Array<{ path: string }>;
    expect(archives.map((a) => a.path.toLowerCase())).toContain(archivePath.toLowerCase());
    const r = await req(port, 'POST', '/api/sync/read', { path: archivePath });
    expect(r.json().ok).toBe(true);
    expect((r.json().keys as Record<string, string>)['sncc.pet.v1']).toBe('{"xp":30}');
    expect(((r.json().experiments as Array<{ name: string }>) ?? []).map((e) => e.name)).toEqual(['新的']);
    const evil = await req(port, 'POST', '/api/sync/read', { path: path.join(root, '..', 'secret', 'profile.json') });
    expect(evil.status).toBe(200);
    expect(evil.json().ok).toBe(false);
    const bad = await req(port, 'POST', '/api/sync/read', { other: 1 });
    expect(bad.json().ok).toBe(false);
  });

  it('/api/sync/pull 和 /api/sync/push 走路由也通', async () => {
    const r = await req(port, 'POST', '/api/sync/pull', { path: archivePath });
    expect(r.json().ok).toBe(true);
    expect(r.json().copied).toBe(1); // 本机实验文件夹是空的：拷进来一个
    const w = await req(port, 'POST', '/api/sync/push', { path: archivePath });
    expect(w.json().ok).toBe(true);
    expect(w.json().skipped).toBe(1); // 刚拷进来的那份和存档一模一样
  });

  it('/api/sync/write 把合并后的键写回存档', async () => {
    const w = await req(port, 'POST', '/api/sync/write', { path: archivePath, keys: { 'sncc.pet.v1': '{"xp":60}' } });
    expect(w.json().ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(archivePath, 'utf8'))).toEqual({ 'sncc.pet.v1': '{"xp":60}' });
  });
});
