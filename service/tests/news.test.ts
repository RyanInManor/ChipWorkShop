/**
 * 新闻模块测试。全程不访问网络：fetch 用假的，时间注入成固定值，缓存放系统临时目录。
 */
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNews, parseAtom, parseRss } from '../src/news';
import type { FetchLike } from '../src/news';

/** 固定的“现在”，具体是哪天无所谓 */
const NOW = 1_800_000_000_000;

let tmpDirs: string[] = [];
function makeCacheDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-news-test-'));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  tmpDirs = [];
});

interface FakeRoute {
  body: string;
  /** 非 200 时回这个状态码 */
  status?: number;
}

/** 假 fetch：按地址查表；没配到的地址一律抛“网络断开”（模拟离线） */
function fakeFetch(routes: Record<string, FakeRoute>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const fn: FetchLike = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error('网络断开');
    if (route.status && route.status !== 200) return { ok: false, status: route.status, text: async () => '' };
    return { ok: true, status: 200, text: async () => route.body };
  };
  return Object.assign(fn, { calls });
}

const ITHOME = 'https://www.ithome.com/rss/';
const SSPAI = 'https://sspai.com/feed';
const QBITAI = 'https://www.qbitai.com/feed';
const LEIPHONE = 'https://www.leiphone.com/feed';
const GCORES = 'https://www.gcores.com/rss';
const BILI_RANK = 'https://api.bilibili.com/x/web-interface/ranking/v2';
const TOUTIAO = 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc';
const ZHIHU = 'https://api.zhihu.com/topstory/hot-list?limit=10';

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>IT之家</title><link>https://www.ithome.com/</link>
<item>
  <title><![CDATA[微软发布新系统 &amp; 预览版]]></title>
  <link>https://www.ithome.com/1/1.htm</link>
  <description>&lt;p&gt;IT之家消息，这是第一篇&lt;/p&gt;&lt;p&gt;&lt;img src="https://img.example/a.png"&gt;&lt;/p&gt;带&#34;引号&#34;的文本</description>
  <pubDate>Wed, 16 Dec 2026 06:00:00 GMT</pubDate>
</item>
<item>
  <title>坏链接的条目</title>
  <link>javascript:void(0)</link>
  <description>不该出现</description>
</item>
<item>
  <title>没有时间的条目</title>
  <link>https://www.ithome.com/1/3.htm</link>
  <description><![CDATA[<p>CDATA 里的 <b>粗体</b> 正文</p>]]></description>
</item>
<item>
  <title>带 enclosure 的条目</title>
  <link>https://www.ithome.com/1/4.htm</link>
  <enclosure url="https://img.example/cover.jpg" type="image/jpeg" length="123" />
  <pubDate>Wed, 16 Dec 2026 05:00:00 GMT</pubDate>
</item>
<item>
  <title>音频不算图</title>
  <link>https://www.ithome.com/1/5.htm</link>
  <enclosure url="https://audio.example/x.mp3" type="audio/mpeg" length="1" />
  <pubDate>Wed, 16 Dec 2026 04:00:00 GMT</pubDate>
</item>
</channel></rss>`;

const ATOM_FIXTURE = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>测试博客</title>
<entry>
  <title>第一篇 A&amp;B 文章</title>
  <link rel="alternate" type="text/html" href="https://blog.example/posts/1"/>
  <published>2026-12-15T08:30:00Z</published>
  <content type="html">&lt;p&gt;正文一&lt;/p&gt;&lt;img src="https://img.example/atom.png"/&gt;</content>
</entry>
<entry>
  <title><![CDATA[第二篇：CDATA 标题]]></title>
  <link href="https://blog.example/posts/2"/>
  <updated>2026-12-14T00:00:00Z</updated>
  <summary>只有摘要 &amp; 没有正文</summary>
</entry>
</feed>`;

const TOUTIAO_FIXTURE = JSON.stringify({
  data: [
    { Title: '第一条热点', Url: 'https://www.toutiao.com/trending/1/', Image: { url: 'https://p3.example/1.png' } },
    { Title: '第二条热点', Url: 'http://www.toutiao.com/trending/2/' },
    { Title: '缺链接的不算' },
  ],
});

const ZHIHU_FIXTURE = JSON.stringify({
  data: [
    {
      target: {
        title: '如何评价这件事？',
        url: 'https://api.zhihu.com/questions/2116298525655033367',
        created: 1797344887,
        excerpt: '这是 &lt;b&gt;摘要&lt;/b&gt; 正文',
      },
      children: [{ thumbnail: 'https://pica.zhimg.com/t1.png' }],
    },
  ],
});

const BILI_FIXTURE = JSON.stringify({
  code: 0,
  data: {
    list: [
      { title: '游戏视频', bvid: 'BV1game1', tname: '手机游戏', desc: '游戏介绍', pic: 'http://i0.hdslb.com/1.jpg', pubdate: 1797220800 },
      { title: '美食视频', bvid: 'BV1food1', tname: '美食圈', desc: '不该出现', pic: 'http://i0.hdslb.com/2.jpg', pubdate: 1797307200 },
    ],
  },
});

const GCORES_ONE_ITEM = `<rss version="2.0"><channel><title>机核</title>
<item><title>机核的_gaming_文章</title><link>https://www.gcores.com/articles/1</link>
<description><![CDATA[<img src="https://image.gcores.com/1.webp" /><p>正文</p>]]></description>
<pubDate>Wed, 16 Dec 2026 10:00:00 +0800</pubDate></item>
</channel></rss>`;

/** 造一个 n 条的 RSS：前 withTime 条带时间（越靠前越新），后面的不带时间 */
function buildRss(n: number, withTime: number): string {
  const items = Array.from({ length: n }, (_, k) => {
    const time = k < withTime ? `<pubDate>${new Date(1_700_000_000_000 + (n - k) * 60_000).toUTCString()}</pubDate>` : '';
    return `<item><title>条目${k}</title><link>https://s.example/${k}</link><description>描述${k}</description>${time}</item>`;
  });
  return `<rss version="2.0"><channel><title>t</title>${items.join('')}</channel></rss>`;
}

describe('RSS / Atom 解析', () => {
  it('RSS：CDATA、实体、配图、时间，坏链接丢弃（解析保持文档顺序，排序在合并时做）', () => {
    const items = parseRss(RSS_FIXTURE, 'IT之家');
    expect(items).toHaveLength(4); // javascript: 链接的那条被丢掉
    expect(items[0].title).toBe('微软发布新系统 & 预览版');
    expect(items[0].url).toBe('https://www.ithome.com/1/1.htm');
    expect(items[0].time).toBe(Date.parse('Wed, 16 Dec 2026 06:00:00 GMT'));
    expect(items[0].img).toBe('https://img.example/a.png'); // 描述里转义过的 <img>
    expect(items[0].summary).not.toContain('<');
    expect(items[0].summary).toContain('带"引号"的文本');
    const noTime = items[1];
    expect(noTime.title).toBe('没有时间的条目');
    expect(noTime.time).toBeUndefined();
    expect(noTime.summary).toBe('CDATA 里的 粗体 正文');
    expect(items[2].img).toBe('https://img.example/cover.jpg'); // enclosure
    expect(items[3].title).toBe('音频不算图');
    expect(items[3].img).toBeUndefined(); // 音频 enclosure 不能当配图
    expect(items.map((i) => i.url)).toEqual([
      'https://www.ithome.com/1/1.htm',
      'https://www.ithome.com/1/3.htm',
      'https://www.ithome.com/1/4.htm',
      'https://www.ithome.com/1/5.htm',
    ]);
  });

  it('Atom：link href、published/updated、CDATA 标题', () => {
    const items = parseAtom(ATOM_FIXTURE, '测试博客');
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe('第一篇 A&B 文章');
    expect(items[0].url).toBe('https://blog.example/posts/1');
    expect(items[0].time).toBe(Date.parse('2026-12-15T08:30:00Z'));
    expect(items[0].img).toBe('https://img.example/atom.png');
    expect(items[0].summary).toBe('正文一');
    expect(items[1].title).toBe('第二篇：CDATA 标题');
    expect(items[1].url).toBe('https://blog.example/posts/2'); // 没有 rel 的 link 也能取到
    expect(items[1].time).toBe(Date.parse('2026-12-14T00:00:00Z'));
    expect(items[1].summary).toBe('只有摘要 & 没有正文');
  });
});

describe('JSON 源适配器（走 getNews 整条链路）', () => {
  it('头条热榜 + 知乎热榜：标题 / 链接 / 秒级时间 / 摘要 / 配图', async () => {
    const fetcher = fakeFetch({ [TOUTIAO]: { body: TOUTIAO_FIXTURE }, [ZHIHU]: { body: ZHIHU_FIXTURE } });
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('hot');
    expect(r.ok).toBe(true);
    expect(r.stale).toBe(false);
    expect(r.fetchedAt).toBe(NOW);
    expect(r.items.some((i) => i.title === '第一条热点' && i.img === 'https://p3.example/1.png')).toBe(true);
    expect(r.items.some((i) => i.url === 'http://www.toutiao.com/trending/2/')).toBe(true);
    // 缺链接的条目被丢掉
    expect(r.items.some((i) => i.title === '缺链接的不算')).toBe(false);
    // 问题 id 超过 2^53，必须从 api 地址字符串里抠，不能丢精度
    const zhihu = r.items.find((i) => i.title === '如何评价这件事？');
    expect(zhihu?.url).toBe('https://www.zhihu.com/question/2116298525655033367');
    expect(zhihu?.time).toBe(1797344887 * 1000);
    expect(zhihu?.img).toBe('https://pica.zhimg.com/t1.png');
    expect(zhihu?.summary).toBe('这是 摘要 正文');
  });

  it('游戏分类：机核 + B站排行榜只挑游戏分区，pubdate 秒转毫秒', async () => {
    const fetcher = fakeFetch({ [GCORES]: { body: GCORES_ONE_ITEM }, [BILI_RANK]: { body: BILI_FIXTURE } });
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('game');
    expect(r.ok).toBe(true);
    const bili = r.items.find((i) => i.title === '游戏视频');
    expect(bili?.url).toBe('https://www.bilibili.com/video/BV1game1');
    expect(bili?.time).toBe(1797220800 * 1000);
    expect(bili?.img).toBe('http://i0.hdslb.com/1.jpg');
    expect(r.items.some((i) => i.title === '美食视频')).toBe(false); // 非游戏分区被过滤
    expect(r.items.some((i) => i.title === '机核的_gaming_文章')).toBe(true);
    expect(r.items.some((i) => i.img === 'https://image.gcores.com/1.webp')).toBe(true);
  });
});

describe('分类与缓存', () => {
  it('不认识的分类按 ai（作者常看的分类）处理', async () => {
    const fetcher = fakeFetch({
      [QBITAI]: { body: RSS_FIXTURE },
      [LEIPHONE]: { body: GCORES_ONE_ITEM },
    });
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('not-a-category');
    expect(r.category).toBe('ai');
    expect(fetcher.calls).toContain(QBITAI);
    expect(r.items.length).toBeGreaterThan(0);
  });

  it('10 分钟内重复请求不打网；换个实例也走磁盘缓存', async () => {
    const cacheDir = makeCacheDir();
    const fetcher = fakeFetch({ [QBITAI]: { body: RSS_FIXTURE }, [LEIPHONE]: { body: GCORES_ONE_ITEM } });
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir });
    const first = await news.getNews('ai');
    expect(fetcher.calls).toHaveLength(2);
    expect(first.stale).toBe(false);
    const second = await news.getNews('ai');
    expect(fetcher.calls).toHaveLength(2); // 还是只打了这两次
    expect(second.items).toEqual(first.items);
    // 磁盘里真的有缓存，而且带 fetchedAt
    const raw = JSON.parse(fs.readFileSync(path.join(cacheDir, 'ai.json'), 'utf8')) as { fetchedAt: number; items: unknown[] };
    expect(raw.fetchedAt).toBe(NOW);
    expect(raw.items.length).toBeGreaterThan(0);
    // 另一个实例、fetch 一打就炸：靠磁盘缓存照样有内容
    const offline = createNews({ fetchImpl: fakeFetch({}), now: () => NOW, cacheDir });
    const third = await offline.getNews('ai');
    expect(third.ok).toBe(true);
    expect(third.stale).toBe(false);
    expect(third.items).toEqual(first.items);
  });

  it('超过 10 分钟会重新去取', async () => {
    let nowMs = NOW;
    const fetcher = fakeFetch({ [QBITAI]: { body: RSS_FIXTURE }, [LEIPHONE]: { body: GCORES_ONE_ITEM } });
    const news = createNews({ fetchImpl: fetcher, now: () => nowMs, cacheDir: makeCacheDir() });
    await news.getNews('ai');
    expect(fetcher.calls).toHaveLength(2);
    nowMs = NOW + 10 * 60 * 1000 + 1;
    const again = await news.getNews('ai');
    expect(fetcher.calls).toHaveLength(4);
    expect(again.fetchedAt).toBe(nowMs);
    expect(again.stale).toBe(false);
  });

  it('并发请求同一分类只抓一次', async () => {
    const fetcher = fakeFetch({ [QBITAI]: { body: RSS_FIXTURE }, [LEIPHONE]: { body: GCORES_ONE_ITEM } });
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir: makeCacheDir() });
    const [a, b] = await Promise.all([news.getNews('ai'), news.getNews('ai')]);
    expect(fetcher.calls).toHaveLength(2);
    expect(b.items).toEqual(a.items);
  });
});

describe('离线降级', () => {
  it('有缓存：断网时返回上次内容，stale 标记 + 给学生看的一句话，6 秒内返回', async () => {
    const cacheDir = makeCacheDir();
    const good = createNews({ fetchImpl: fakeFetch({ [QBITAI]: { body: RSS_FIXTURE }, [LEIPHONE]: { body: GCORES_ONE_ITEM } }), now: () => NOW, cacheDir });
    const primed = await good.getNews('ai');
    expect(primed.stale).toBe(false);

    const started = Date.now();
    const offline = createNews({ fetchImpl: fakeFetch({}), now: () => NOW + 30 * 60 * 1000, cacheDir });
    const r = await offline.getNews('ai');
    expect(Date.now() - started).toBeLessThan(6000);
    expect(r.ok).toBe(true);
    expect(r.stale).toBe(true);
    expect(r.error).toBe('现在没有联网，显示的是上次取到的内容');
    expect(r.items).toEqual(primed.items);
    expect(r.fetchedAt).toBe(NOW); // 显示“内容取于…”要用缓存的真实时间
  });

  it('没缓存：断网时给空列表 + 中文提示，6 秒内返回', async () => {
    const started = Date.now();
    const offline = createNews({ fetchImpl: fakeFetch({}), now: () => NOW, cacheDir: makeCacheDir() });
    const r = await offline.getNews('tech');
    expect(Date.now() - started).toBeLessThan(6000);
    expect(r.ok).toBe(false);
    expect(r.items).toEqual([]);
    expect(r.stale).toBe(true);
    expect(r.error).toBe('联网后这里会显示今天的资讯');
    expect(r.fetchedAt).toBe(0);
  });

  it('源返回 HTTP 错误和坏内容也按断网处理，部分源挂了不影响整体', async () => {
    const fetcher = fakeFetch({
      [QBITAI]: { body: '', status: 503 },
      [LEIPHONE]: { body: '<html>不是 RSS 的网页</html>' },
      [ITHOME]: { body: RSS_FIXTURE },
    });
    const cacheDir = makeCacheDir();
    const aiNews = createNews({ fetchImpl: fakeFetch({}), now: () => NOW, cacheDir });
    const aiResult = await aiNews.getNews('ai');
    expect(aiResult.items).toEqual([]);
    const techNews = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir });
    const r = await techNews.getNews('tech'); // 少数派没配路由 = 那个源挂了，IT之家正常
    expect(r.ok).toBe(true);
    expect(r.stale).toBe(false);
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.every((i) => i.source === 'IT之家')).toBe(true);
  });
});

describe('合并与上限', () => {
  it('按时间倒序、没时间的垫底、最多 30 条', async () => {
    const big = buildRss(35, 25);
    const fetcher = fakeFetch({ [ITHOME]: { body: big } }); // 少数派没配 = 挂了，不影响
    const news = createNews({ fetchImpl: fetcher, now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('tech');
    expect(r.items).toHaveLength(30);
    // 前 25 条带时间且从新到旧（fixture 里 k 越小越新），后 5 条没时间按原顺序
    const urls = r.items.map((i) => i.url);
    expect(urls.slice(0, 25)).toEqual(Array.from({ length: 25 }, (_, k) => `https://s.example/${k}`));
    expect(urls.slice(25)).toEqual(Array.from({ length: 5 }, (_, k) => `https://s.example/${25 + k}`));
    expect(r.items[29].time).toBeUndefined();
    expect(r.items[24].time).toBeDefined();
  });
});

describe('人工智能分类的筛选', () => {
  // 综合源的订阅里什么都混着：真 AI 新闻、新车上市、蹭词的专栏、摘要里提到 AI 的周边新闻
  const mixed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>混合</title><link>https://www.qbitai.com/</link>
<item><title>某公司发布新大模型</title><link>https://www.qbitai.com/a</link><pubDate>Wed, 16 Dec 2026 06:00:00 GMT</pubDate></item>
<item><title>问界新M7正式上市</title><link>https://www.qbitai.com/b</link><pubDate>Wed, 16 Dec 2026 05:00:00 GMT</pubDate></item>
<item><title>碳硅道统｜全维推演（19）</title><link>https://www.qbitai.com/c</link><pubDate>Wed, 16 Dec 2026 04:00:00 GMT</pubDate></item>
<item><title>充电宝登机新规征求意见</title><link>https://www.qbitai.com/d</link><description>谈谈 AI 时代的出行</description><pubDate>Wed, 16 Dec 2026 03:00:00 GMT</pubDate></item>
</channel></rss>`;

  it('只留和 AI 有关的稿子：标题和摘要都看；不相关的专栏和无关新闻不出现', async () => {
    const news = createNews({ fetchImpl: fakeFetch({ [QBITAI]: { body: mixed } }), now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('ai');
    expect(r.items.map((i) => i.title)).toEqual(['某公司发布新大模型', '充电宝登机新规征求意见']);
  });

  it('筛完一条不剩时退回不筛（启动页空着更糟）', async () => {
    const offTopic = mixed.replace('某公司发布新大模型', '某公司发布新款手机').replace('谈谈 AI 时代的出行', '谈谈出行');
    const news = createNews({ fetchImpl: fakeFetch({ [QBITAI]: { body: offTopic } }), now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('ai');
    expect(r.items).toHaveLength(4);
  });

  it('别的分类不筛', async () => {
    const news = createNews({ fetchImpl: fakeFetch({ [ITHOME]: { body: mixed }, [SSPAI]: { body: mixed } }), now: () => NOW, cacheDir: makeCacheDir() });
    const r = await news.getNews('tech');
    expect(r.items).toHaveLength(8);
  });
});
