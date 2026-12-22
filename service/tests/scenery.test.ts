/**
 * 每日风景模块测试：全部用假 fetch 和假风景包，不访问网络；缓存目录都是临时目录，不碰 build/scenery 和 assets/。
 * 覆盖：成功、坏图退级、超时、离线用内置包（按日期轮换）、包损坏退回缓存、联网优先 Bing、
 * 缓存回退、跨天刷新、只留 14 张、并发只下载一次、prefetch。
 */
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createScenery, type SceneryOptions } from '../src/scenery';

// ---------- 假数据 ----------

/** 合法的 JPEG 样张（FF D8 开头，足够大，能过校验） */
const jpeg = (size: number, fill: number): Buffer =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, fill)]);
/** 坏图样张：体积够大但没有 JPEG 文件头 */
const notJpeg = (size: number, fill: number): Buffer => Buffer.alloc(size, fill);

const UHD_BYTES = jpeg(40000, 0xaa);
const FHD_BYTES = jpeg(33000, 0xbb);
const STALE_BYTES = jpeg(35000, 0xdd);

const BING_API_BODY = {
  images: [
    {
      startdate: '20261215',
      urlbase: '/th?id=OHR.TestImage_ZH-CN1234567890',
      url: '/th?id=OHR.TestImage_ZH-CN1234567890_1920x1080.jpg&rf=LaDigue_1920x1080.jpg&pid=hp',
      copyright: '日出时的云杉林与群山，波克卢卡，斯洛文尼亚 (© 24K-Production/Alamy)',
      copyrightlink: 'https://www.bing.com/search?q=pokljuka',
      title: '白雪与山辉',
    },
  ],
};

interface PackEntry {
  file: string;
  title?: string;
  author?: string;
  license?: string;
  source?: string;
}

/** 四张的内置包样例（张数取 4 是为了让“当年第几天 mod 张数”能手工验算） */
const PACK_ENTRIES: PackEntry[] = [
  { file: '01.jpg', title: '晨雾森林', author: '张三', license: 'CC0', source: 'https://example.com/one' },
  { file: '02.jpg', title: '湖畔日出', license: 'CC0', source: 'https://example.com/two' },
  { file: '03.jpg', title: '雪山湖泊', author: '李四', license: 'CC BY 2.0' },
  { file: '04.jpg', title: '星空原野' },
];

interface Handlers {
  api?: (url: string, init?: RequestInit) => Promise<Response> | Response;
  uhd?: (url: string, init?: RequestInit) => Promise<Response> | Response;
  fhd?: (url: string, init?: RequestInit) => Promise<Response> | Response;
}

/** 假 fetch：按地址特征分发，记录每类地址被请求了几次（Bing 接口 / UHD 图 / 1920×1080 图） */
function fakeFetch(handlers: Handlers = {}) {
  const counts = { api: 0, uhd: 0, fhd: 0 };
  const fn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const call = (h: Handlers['api']) => (h ? h(url, init) : new Response(JSON.stringify(BING_API_BODY), { status: 200 }));
    if (url.includes('HPImageArchive')) {
      counts.api++;
      return call(handlers.api);
    }
    if (url.includes('_UHD.jpg')) {
      counts.uhd++;
      return handlers.uhd ? handlers.uhd(url, init) : new Response(UHD_BYTES, { status: 200 });
    }
    if (url.includes('_1920x1080.jpg')) {
      counts.fhd++;
      return handlers.fhd ? handlers.fhd(url, init) : new Response(FHD_BYTES, { status: 200 });
    }
    throw new Error(`假 fetch 不认识这个地址（picsum 已下线，出现说明代码退错了源）: ${url}`);
  };
  return { fn, counts };
}

/** 全部断网的假 fetch（每个地址都是失败；UHD 也可以挂起不响应，用来测超时） */
const offlineFetch = () =>
  fakeFetch({
    api: () => Promise.reject(new Error('断网了')),
    uhd: () => Promise.reject(new Error('断网了')),
    fhd: () => Promise.reject(new Error('断网了')),
  });

// ---------- 工具 ----------

const tmpRoots: string[] = [];
function newTmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-s1-'));
  tmpRoots.push(d);
  return d;
}
afterAll(() => {
  for (const d of tmpRoots) fs.rmSync(d, { recursive: true, force: true });
});

/** 建一个注入好依赖的服务；不传 now 就固定在 2026-12-16 中午（本机时区） */
function make(dir: string, ff: ReturnType<typeof fakeFetch>, extra: Partial<SceneryOptions> = {}) {
  return createScenery({
    fetchImpl: ff.fn,
    cacheDir: dir,
    timeoutMs: 5000,
    now: () => new Date(2026, 11, 16, 12, 0, 0),
    // 默认指到一个不存在的目录：测试里“没有内置风景包”的场景不能被工程里真实的 assets/scenery/pack 影响
    //（工程里那个包是后来才放进去的，不这样写的话“断网、没包、没缓存”的用例会被它接住）
    packDir: path.join(dir, 'no-pack'),
    ...extra,
  });
}

/** 预置一份“昨天”的缓存（meta + 图），用来测缓存回退 */
function seedCache(dir: string, date: string, file: string, bytes: Buffer, title = '昨天的风景'): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), bytes);
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ date, title, file, source: 'bing', color: '' }, null, 2), 'utf8');
}

/** 预置内置风景包；files 不传就按 index 里的 file 全部落一个假图文件 */
function makePack(dir: string, entries: PackEntry[], files: string[] = entries.map((e) => e.file)): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(entries), 'utf8');
  for (const f of files) fs.writeFileSync(path.join(dir, f), jpeg(5000, 0x77));
}

/** 挂起直到请求被超时中断（模拟慢服务器） */
const hangUntilAborted = (url: string, init?: RequestInit): Promise<Response> =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('假超时')), { once: true });
  });

// ---------- 用例 ----------

describe('每日风景', () => {
  it('成功：联网取 Bing，优先 UHD，写缓存和元信息（credit/link 齐全）', async () => {
    const dir = newTmpDir();
    const pack = newTmpDir();
    makePack(pack, PACK_ENTRIES);
    const ff = fakeFetch();
    const info = await make(dir, ff, { packDir: pack }).getScenery();
    expect(info).toMatchObject({
      date: '2026-12-16',
      title: '日出时的云杉林与群山，波克卢卡，斯洛文尼亚',
      url: `/scenery/${encodeURIComponent('bing-2026-12-16.jpg')}`,
      source: 'bing',
      fresh: true,
      credit: '日出时的云杉林与群山，波克卢卡，斯洛文尼亚 (© 24K-Production/Alamy)',
      link: 'https://www.bing.com/search?q=pokljuka',
    });
    // 优先 UHD：只请求了 UHD，没请求 1920×1080
    expect(ff.counts).toEqual({ api: 1, uhd: 1, fhd: 0 });
    expect(fs.readFileSync(path.join(dir, 'bing-2026-12-16.jpg'))).toEqual(UHD_BYTES);
  });

  it('坏图：UHD 校验不过退 1920×1080；再坏退内置包；没包退昨天的缓存', async () => {
    // UHD 是坏图（没 JPEG 头），1920×1080 是好的 → 用 1920 的
    const dir1 = newTmpDir();
    const ff1 = fakeFetch({ uhd: () => new Response(notJpeg(40000, 0x11), { status: 200 }) });
    const info1 = await make(dir1, ff1).getScenery();
    expect(info1.source).toBe('bing');
    expect(info1.fresh).toBe(true);
    expect(ff1.counts.fhd).toBe(1);
    expect(fs.readFileSync(path.join(dir1, 'bing-2026-12-16.jpg'))).toEqual(FHD_BYTES);

    // 两个 Bing 版本都是坏图 → 内置包顶上（2026-12-16 是当年第 350 天，350 % 4 = 2 → 第 3 张 03.jpg）
    const dir2 = newTmpDir();
    const pack2 = newTmpDir();
    makePack(pack2, PACK_ENTRIES);
    const ff2 = fakeFetch({
      uhd: () => new Response(notJpeg(40000, 0x11), { status: 200 }),
      fhd: () => new Response(jpeg(100, 0x22), { status: 200 }), // 太小（<30KB），当坏图
    });
    const info2 = await make(dir2, ff2, { packDir: pack2 }).getScenery();
    expect(info2).toMatchObject({ date: '2026-12-16', source: 'pack', fresh: true, url: '/scenery/pack/03.jpg' });
    expect(ff2.counts).toEqual({ api: 1, uhd: 1, fhd: 1 });
    // 内置包不做缓存写盘（包永远都在，不需要“上一次”）
    expect(fs.existsSync(path.join(dir2, 'latest.json'))).toBe(false);

    // 没有内置包 → 回退昨天的缓存，图和元信息都没被动过
    const dir3 = newTmpDir();
    seedCache(dir3, '2026-12-15', 'bing-2026-12-15.jpg', STALE_BYTES);
    const ff3 = fakeFetch({
      uhd: () => new Response(notJpeg(40000, 0x11), { status: 200 }),
      fhd: () => new Response(notJpeg(40000, 0x11), { status: 200 }),
    });
    const info3 = await make(dir3, ff3).getScenery();
    expect(info3).toMatchObject({ date: '2026-12-15', title: '昨天的风景', source: 'bing', fresh: false });
    expect(fs.readFileSync(path.join(dir3, 'bing-2026-12-15.jpg'))).toEqual(STALE_BYTES);
    // 坏图从来没落到缓存目录里
    expect(fs.readdirSync(dir3).sort()).toEqual(['bing-2026-12-15.jpg', 'latest.json']);
  });

  it('超时：UHD 一直不响应（测试里 100ms）就退下一个源；接口也超时就用包或缓存', async () => {
    const dir1 = newTmpDir();
    const ff1 = fakeFetch({ uhd: hangUntilAborted });
    const info1 = await make(dir1, ff1, { timeoutMs: 100 }).getScenery();
    expect(info1.source).toBe('bing');
    expect(ff1.counts.fhd).toBe(1);
    expect(fs.readFileSync(path.join(dir1, 'bing-2026-12-16.jpg'))).toEqual(FHD_BYTES);

    // 接口超时、图源全断、没包 → 上一次的好图还在、元信息没被覆盖
    const dir2 = newTmpDir();
    seedCache(dir2, '2026-12-15', 'bing-2026-12-15.jpg', STALE_BYTES);
    const ff2 = fakeFetch({ api: hangUntilAborted, uhd: hangUntilAborted, fhd: hangUntilAborted });
    const info2 = await make(dir2, ff2, { timeoutMs: 100 }).getScenery();
    expect(info2).toMatchObject({ date: '2026-12-15', fresh: false });
    expect(fs.readFileSync(path.join(dir2, 'bing-2026-12-15.jpg'))).toEqual(STALE_BYTES);
    const meta = JSON.parse(fs.readFileSync(path.join(dir2, 'latest.json'), 'utf8')) as { date: string };
    expect(meta.date).toBe('2026-12-15');
  });

  it('离线：内置包按日期轮换顶上（跨天换一张），不写缓存', async () => {
    const dir = newTmpDir();
    const pack = newTmpDir();
    makePack(pack, PACK_ENTRIES);
    let clock = new Date(2026, 0, 1, 9, 0, 0); // 2026-01-01，当年第 1 天：1 % 4 = 1 → 第 2 张 02.jpg
    const ff = offlineFetch();
    const svc = make(dir, ff, { packDir: pack, now: () => clock });
    const day1 = await svc.getScenery();
    expect(day1).toMatchObject({
      date: '2026-01-01',
      source: 'pack',
      fresh: true,
      title: '湖畔日出',
      url: '/scenery/pack/02.jpg',
      credit: 'CC0',
      link: 'https://example.com/two',
    });
    // 跨天：第 2 天选下一张（2 % 4 = 2 → 03.jpg），署名带作者和许可
    clock = new Date(2026, 0, 2, 9, 0, 0);
    const day2 = await svc.getScenery();
    expect(day2).toMatchObject({
      date: '2026-01-02',
      source: 'pack',
      fresh: true,
      title: '雪山湖泊',
      url: '/scenery/pack/03.jpg',
      credit: '摄影：李四 · CC BY 2.0',
    });
    // 断网全程没有联网请求成功过；包路径不写 latest.json
    expect(ff.counts).toEqual({ api: 2, uhd: 0, fhd: 0 });
    expect(fs.existsSync(path.join(dir, 'latest.json'))).toBe(false);
  });

  it('包损坏：index.json 坏了 / 文件缺失都当作没有包，退回旧缓存或空信息', async () => {
    // index.json 坏了 + 有昨天的缓存 → 用缓存
    const dir1 = newTmpDir();
    seedCache(dir1, '2026-12-15', 'bing-2026-12-15.jpg', STALE_BYTES);
    const pack1 = newTmpDir();
    fs.writeFileSync(path.join(pack1, 'index.json'), '{ 这不是 JSON', 'utf8');
    const ff1 = offlineFetch();
    const got1 = await make(dir1, ff1, { packDir: pack1 }).getScenery();
    expect(got1).toMatchObject({ date: '2026-12-15', source: 'bing', fresh: false });

    // index.json 合法但图都没放（O2 还没交付完）+ 没有缓存 → 空信息
    const dir2 = newTmpDir();
    const pack2 = newTmpDir();
    makePack(pack2, PACK_ENTRIES, []); // index 写了，文件一个都没放
    const got2 = await make(dir2, offlineFetch(), { packDir: pack2 }).getScenery();
    expect(got2).toMatchObject({ date: '2026-12-16', source: 'none', fresh: false, url: '' });

    // index 里列了 5 张、盘上只有 4 张：缺的那张被跳过，包还是能用（2026-12-16 第 350 天，350 % 4 = 2 → 03.jpg）
    const dir3 = newTmpDir();
    const pack3 = newTmpDir();
    makePack(
      pack3,
      [...PACK_ENTRIES, { file: '05.jpg', title: '缺了的图' }],
      PACK_ENTRIES.map((e) => e.file),
    );
    const ff3 = offlineFetch();
    const got3 = await make(dir3, ff3, { packDir: pack3 }).getScenery();
    expect(got3).toMatchObject({ date: '2026-12-16', source: 'pack', fresh: true, url: '/scenery/pack/03.jpg' });

    // 包目录整个不存在 + 没有缓存 → 空信息（默认包路径在 O2 交付前就是这种情况，不能抛错）
    const dir4 = newTmpDir();
    const got4 = await make(dir4, offlineFetch()).getScenery();
    expect(got4.source).toBe('none');
  });

  it('联网成功时优先 Bing：包在也不动它', async () => {
    const dir = newTmpDir();
    const pack = newTmpDir();
    makePack(pack, PACK_ENTRIES);
    const ff = fakeFetch();
    const info = await make(dir, ff, { packDir: pack }).getScenery();
    expect(info.source).toBe('bing');
    expect(info.url).toBe('/scenery/bing-2026-12-16.jpg');
    expect(ff.counts).toEqual({ api: 1, uhd: 1, fhd: 0 });
    expect(fs.existsSync(path.join(dir, 'bing-2026-12-16.jpg'))).toBe(true);
  });

  it('缓存回退：彻底断网、没包也没缓存时给空信息，不抛错', async () => {
    const dir = newTmpDir();
    const ff = offlineFetch();
    const info = await make(dir, ff).getScenery();
    expect(info).toEqual({ date: '2026-12-16', title: '', url: '', color: '', source: 'none', fresh: false });
  });

  it('跨天刷新：同一天重复取不联网；跨天后第一次请求重新下载', async () => {
    const dir = newTmpDir();
    let clock = new Date(2026, 11, 16, 23, 59, 0);
    const ff = fakeFetch();
    const svc = make(dir, ff, { now: () => clock });
    const day1 = await svc.getScenery();
    expect(day1.date).toBe('2026-12-16');
    expect(ff.counts.api).toBe(1);
    // 同一天再来一次：直接用缓存，不联网
    await svc.getScenery();
    expect(ff.counts.api).toBe(1);
    // 跨天：日期变了，重新下载，新文件按新日期命名
    clock = new Date(2026, 11, 17, 0, 1, 0);
    const day2 = await svc.getScenery();
    expect(day2).toMatchObject({ date: '2026-12-17', fresh: true });
    expect(ff.counts.api).toBe(2);
    expect(fs.existsSync(path.join(dir, 'bing-2026-12-17.jpg'))).toBe(true);
    // 跨天后再取一次又不联网了
    await svc.getScenery();
    expect(ff.counts.api).toBe(2);
  });

  it('只保留 14 张：新图落盘后，最旧的图被清掉', async () => {
    const dir = newTmpDir();
    fs.mkdirSync(dir, { recursive: true });
    // 预置 19 张旧图，时间从旧到新
    for (let i = 1; i <= 19; i++) {
      const f = path.join(dir, `picsum-2026-11-${String(i).padStart(2, '0')}.jpg`);
      fs.writeFileSync(f, jpeg(1000, i));
      fs.utimesSync(f, new Date(2026, 10, i), new Date(2026, 10, i));
    }
    const ff = fakeFetch();
    const info = await make(dir, ff).getScenery();
    expect(info.fresh).toBe(true);
    const images = fs.readdirSync(dir).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
    expect(images.length).toBe(14);
    // 19 张旧图 + 1 张新图 = 20 张，留最新的 14 张，最旧的 6 张被清掉
    expect(fs.existsSync(path.join(dir, 'picsum-2026-11-01.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'picsum-2026-11-06.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'picsum-2026-11-07.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'bing-2026-12-16.jpg'))).toBe(true);
  });

  it('并发只下载一次：10 个请求同时来，Bing 接口和图片都只请求一次', async () => {
    const dir = newTmpDir();
    const ff = fakeFetch({ uhd: () => new Promise((res) => setTimeout(() => res(new Response(UHD_BYTES)), 50)) });
    const svc = make(dir, ff);
    const results = await Promise.all(Array.from({ length: 10 }, () => svc.getScenery()));
    expect(ff.counts).toEqual({ api: 1, uhd: 1, fhd: 0 });
    for (const r of results) {
      expect(r).toMatchObject({ date: '2026-12-16', source: 'bing', fresh: true, url: '/scenery/bing-2026-12-16.jpg' });
    }
  });

  it('prefetchScenery：今天没图就取（离线落到包上也算）；已有图是空操作；全都没有返回 false', async () => {
    // 联网：预取触发一次完整下载
    const dir1 = newTmpDir();
    const ff1 = fakeFetch();
    const ok = await make(dir1, ff1).prefetchScenery();
    expect(ok).toBe(true);
    expect(ff1.counts).toEqual({ api: 1, uhd: 1, fhd: 0 });
    // 今天已经有图：再预取不再联网
    const okAgain = await make(dir1, ff1).prefetchScenery();
    expect(okAgain).toBe(true);
    expect(ff1.counts.api).toBe(1);

    // 断网但有内置包：包顶上，算“今天有图”
    const dir2 = newTmpDir();
    const pack2 = newTmpDir();
    makePack(pack2, PACK_ENTRIES);
    const ff2 = offlineFetch();
    const viaPack = await make(dir2, ff2, { packDir: pack2 }).prefetchScenery();
    expect(viaPack).toBe(true);

    // 断网、没包、没缓存：返回 false，不抛错
    const dir3 = newTmpDir();
    const failed = await make(dir3, offlineFetch()).prefetchScenery();
    expect(failed).toBe(false);

    // 断网、没包、有昨天的缓存：不算“今天有图”，昨天的图和元信息原样保留
    const dir4 = newTmpDir();
    seedCache(dir4, '2026-12-15', 'bing-2026-12-15.jpg', STALE_BYTES);
    const stale = await make(dir4, offlineFetch()).prefetchScenery();
    expect(stale).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(dir4, 'latest.json'), 'utf8'))).toMatchObject({ date: '2026-12-15' });
  });
});
