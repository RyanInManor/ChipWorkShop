/**
 * 新闻模块：给启动页取新闻。只用免费、无需登录的公开接口（RSS / Atom / 公开 JSON）。
 * 四个分类各配 1~2 个源（2026-12-16 在本机逐一实测过能直连，探测记录在 work/n1/）；
 * 作者只常看人工智能，所以默认分类是 ai，不认识的分类也按 ai 处理。
 * 缓存在 build/news-cache/<分类>.json（带 fetchedAt，界面显示“内容取于…”用），10 分钟内不重复打网。
 * 断网不能拖住启动页：单个源 6 秒超时、不重试；全失败就拿上一次缓存垫上（stale 标记），
 * 从来没成功过就给空列表和一句“联网后这里会显示今天的资讯”。
 * 结构上做成 createNews({ fetchImpl, now, cacheDir })，测试里注入假 fetch，不用访问网络。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { NewsCategory, NewsItem, NewsResponse } from '@sncc/protocol';
import { projectRoot } from './toolchain';

/** 缓存有效期：10 分钟内同一分类不重复请求 */
const TTL_MS = 10 * 60 * 1000;
/** 单个源的超时：启动页不能被新闻拖住，6 秒封顶；断了网就直接走缓存，不重试 */
const FETCH_TIMEOUT_MS = 6000;
/** 每个分类最多返回多少条 */
const MAX_ITEMS = 30;
/** 摘要最长多少字 */
const SUMMARY_LEN = 120;
/** 有些站点会拦不带浏览器特征的请求 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 SNCC/0.1';

type ParseKind = 'rss' | 'atom' | 'toutiao' | 'zhihu' | 'bilibili';

interface FeedSource {
  /** 中文站名（给界面显示） */
  name: string;
  url: string;
  /** 用哪种解析器 */
  parse: ParseKind;
  /** B 站排行榜是全站的，游戏分类只挑游戏分区的条目 */
  onlyGame?: boolean;
}

const SOURCES: Record<NewsCategory, FeedSource[]> = {
  tech: [
    { name: 'IT之家', url: 'https://www.ithome.com/rss/', parse: 'rss' },
    { name: '少数派', url: 'https://sspai.com/feed', parse: 'rss' },
  ],
  game: [
    { name: '机核', url: 'https://www.gcores.com/rss', parse: 'rss' },
    { name: 'B站', url: 'https://api.bilibili.com/x/web-interface/ranking/v2', parse: 'bilibili', onlyGame: true },
  ],
  ai: [
    { name: '量子位', url: 'https://www.qbitai.com/feed', parse: 'rss' },
    { name: '雷峰网', url: 'https://www.leiphone.com/feed', parse: 'rss' },
  ],
  hot: [
    { name: '头条热榜', url: 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc', parse: 'toutiao' },
    { name: '知乎热榜', url: 'https://api.zhihu.com/topstory/hot-list?limit=10', parse: 'zhihu' },
  ],
};

/** 测试注入用：只要实现 ok / status / text 就够，真 Response 天然满足 */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;

export interface NewsOptions {
  /** 换成假实现做测试；不传用全局 fetch */
  fetchImpl?: FetchLike;
  /** 测试里固定时间用 */
  now?: () => number;
  /** 缓存目录；默认 <工程>/build/news-cache */
  cacheDir?: string;
}

interface CacheFile {
  category: NewsCategory;
  fetchedAt: number;
  items: NewsItem[];
}

/* ---------------- 文本清洗 ---------------- */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  yen: '¥',
  times: '×',
};

/** 解码 HTML 实体：常见命名实体 + 十进制 / 十六进制数字实体（如 &#34; &#x22;） */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = /^#[xX]/.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body] ?? whole;
  });
}

/** 把 CDATA 包着的原文取出来 */
function unwrapCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

/** 任意一段（标题 / 摘要 / 正文）压成一行干净文本：去标签、解实体、去多余空白 */
export function htmlToText(s: string): string {
  let t = decodeEntities(unwrapCdata(s)); // 第一层解出来可能是转义过的 HTML（比如 IT之家）
  t = t.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  t = t.replace(/<[^>]+>/g, ' ');
  t = decodeEntities(t); // 正文里还有再转义过一层的实体，补一刀
  return t.replace(/\s+/g, ' ').trim();
}

/** 截前 n 字（按字符截，不劈开 emoji 这类代理对） */
function cut(s: string, n: number): string {
  return Array.from(s).length > n ? Array.from(s).slice(0, n).join('') : s;
}

/* ---------------- XML 小工具 ---------------- */

/** 取块里第一个 <tag>内容</tag> 的原文（保留转义，交给上层统一清洗） */
function pickTag(block: string, tag: string): string | undefined {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}\\s*>`, 'i'));
  return m ? m[1] : undefined;
}

/** 从块里抠第一张 http(s) 图片：enclosure / media 标签 / 正文里的 <img> */
function pickImage(block: string): string | undefined {
  const decoded = decodeEntities(unwrapCdata(block));
  const attrUrl = (attrs: string): string | undefined => /(?:^|\s)url=["']([^"']+)["']/i.exec(attrs)?.[1];
  type Candidate = { url?: string; type?: string };
  const candidates: Candidate[] = [];
  const enclosure = /<enclosure\b([^>]*)>/i.exec(decoded);
  if (enclosure) {
    candidates.push({ url: attrUrl(enclosure[1]), type: /\btype=["']([^"']*)["']/i.exec(enclosure[1])?.[1] });
  }
  for (const tag of ['media:content', 'media:thumbnail']) {
    const m = new RegExp(`<${tag}\\b([^>]*)>`, 'i').exec(decoded);
    if (m) candidates.push({ url: attrUrl(m[1]) });
  }
  const img = /<img\b[^>]*?\bsrc=["']([^"']+)["']/i.exec(decoded);
  if (img) candidates.push({ url: img[1] });
  for (const c of candidates) {
    if (!c.url || !/^https?:\/\//i.test(c.url)) continue;
    if (c.type && !c.type.includes('image')) continue; // enclosure 也可能是音频
    return c.url;
  }
  return undefined;
}

function isHttpUrl(u: string | undefined): u is string {
  return typeof u === 'string' && /^https?:\/\//i.test(u.trim());
}

/** 各种时间写法（RFC822 / ISO8601）交给 Date.parse，解析不了就算了 */
function parseTime(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const t = Date.parse(raw.trim());
  return Number.isFinite(t) ? t : undefined;
}

/** 秒级时间戳 → 毫秒；给的已经是毫秒就原样收下 */
function secondsToMs(v: number | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined;
  return v < 1e12 ? v * 1000 : v;
}

function buildItem(titleRaw: string, url: string, source: string, extra?: Partial<NewsItem>): NewsItem {
  const item: NewsItem = { title: cut(htmlToText(titleRaw), 200), url: url.trim(), source };
  if (extra) {
    if (extra.time !== undefined) item.time = extra.time;
    if (extra.summary) item.summary = cut(extra.summary, SUMMARY_LEN);
    if (extra.img) item.img = extra.img;
  }
  return item;
}

/* ---------------- RSS / Atom 解析 ---------------- */

/** 通用 RSS 2.0 解析：标题、链接、pubDate / dc:date、content:encoded / description、配图 */
export function parseRss(xml: string, sourceName: string): NewsItem[] {
  const items: NewsItem[] = [];
  const blocks = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item\s*>/gi) ?? [];
  for (const block of blocks) {
    const title = pickTag(block, 'title');
    const link = pickTag(block, 'link') ?? pickTag(block, 'guid');
    if (!title || !isHttpUrl(link)) continue;
    const descRaw = pickTag(block, 'content:encoded') ?? pickTag(block, 'description');
    const summary = htmlToText(descRaw ?? '');
    items.push(
      buildItem(title, decodeEntities(unwrapCdata(link)), sourceName, {
        time: parseTime(pickTag(block, 'pubDate') ?? pickTag(block, 'dc:date')),
        summary: summary || undefined,
        img: pickImage(block),
      }),
    );
  }
  return items;
}

/** Atom 解析：<entry>、<link href>、published / updated */
export function parseAtom(xml: string, sourceName: string): NewsItem[] {
  const items: NewsItem[] = [];
  const blocks = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry\s*>/gi) ?? [];
  for (const block of blocks) {
    const title = pickTag(block, 'title');
    const link = pickAtomLink(block);
    if (!title || !link) continue;
    const descRaw = pickTag(block, 'content') ?? pickTag(block, 'summary');
    const summary = htmlToText(descRaw ?? '');
    items.push(
      buildItem(title, link, sourceName, {
        time: parseTime(pickTag(block, 'published') ?? pickTag(block, 'updated')),
        summary: summary || undefined,
        img: pickImage(block),
      }),
    );
  }
  return items;
}

/** Atom 的链接是 <link href="..."/> 属性写法；优先 rel="alternate"（就是文章地址） */
function pickAtomLink(block: string): string | undefined {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)];
  let fallback: string | undefined;
  for (const m of links) {
    const attrs = m[1];
    const href = /\bhref=["']([^"']+)["']/i.exec(attrs)?.[1];
    if (!href || !isHttpUrl(href)) continue;
    const rel = /\brel=["']([^"']*)["']/i.exec(attrs)?.[1] ?? 'alternate';
    if (rel === 'alternate') return decodeEntities(href);
    fallback ??= decodeEntities(href);
  }
  return fallback;
}

/* ---------------- 公开 JSON 源的适配器 ---------------- */

/** 头条热榜：data[] 里 Title / Url / Image.url；没有时间和摘要 */
function parseToutiao(text: string, sourceName: string): NewsItem[] {
  const j = JSON.parse(text) as { data?: Array<{ Title?: string; Url?: string; Image?: { url?: string } }> };
  return (Array.isArray(j.data) ? j.data : []).flatMap((d) => {
    if (!d?.Title || !isHttpUrl(d.Url)) return [];
    return [buildItem(d.Title, d.Url, sourceName, { img: isHttpUrl(d.Image?.url) ? d.Image?.url : undefined })];
  });
}

/** 知乎热榜：data[].target 里 title / excerpt / created（秒）/ 问题 id；配图在 children[0].thumbnail */
function parseZhihu(text: string, sourceName: string): NewsItem[] {
  const j = JSON.parse(text) as {
    data?: Array<{
      target?: { title?: string; url?: string; created?: number; excerpt?: string };
      children?: Array<{ thumbnail?: string }>;
    }>;
  };
  return (Array.isArray(j.data) ? j.data : []).flatMap((d) => {
    const t = d?.target;
    if (!t?.title) return [];
    // 问题 id 大于 2^53，JSON 里的数字已经失真，从 api 地址字符串里抠
    const id = /\/questions\/(\d+)/.exec(t.url ?? '')?.[1];
    const url = id ? `https://www.zhihu.com/question/${id}` : isHttpUrl(t.url) ? t.url : undefined;
    if (!url || !/^https?:\/\//i.test(url)) return [];
    const thumb = d.children?.[0]?.thumbnail;
    return [
      buildItem(t.title, url, sourceName, {
        time: secondsToMs(t.created),
        summary: htmlToText(t.excerpt ?? '') || undefined,
        img: isHttpUrl(thumb) ? thumb : undefined,
      }),
    ];
  });
}

/** B 站排行榜：data.list 里 title / bvid / desc / pic / pubdate（秒）；游戏分类按分区名过滤 */
function parseBilibili(text: string, sourceName: string, onlyGame?: boolean): NewsItem[] {
  const j = JSON.parse(text) as {
    data?: { list?: Array<{ title?: string; bvid?: string; tname?: string; desc?: string; pic?: string; pubdate?: number }> };
  };
  const list = j.data?.list ?? [];
  return (Array.isArray(list) ? list : []).flatMap((v) => {
    if (!v?.title || !v.bvid) return [];
    if (onlyGame && !/游戏|电竞/.test(v.tname ?? '')) return [];
    return [
      buildItem(v.title, `https://www.bilibili.com/video/${v.bvid}`, sourceName, {
        time: secondsToMs(v.pubdate),
        summary: htmlToText(v.desc ?? '') || undefined,
        img: isHttpUrl(v.pic) ? v.pic : undefined,
      }),
    ];
  });
}

/* ---------------- 合并与排序 ---------------- */

/** 「人工智能」这一类只留真·AI 新闻用的词：标题或摘要里出现任何一个就算 */
const AI_TOPIC = /\bAI\b|AIGC|人工智能|大模型|智能体|Agent|机器人|具身|算力|芯片|GPU|深度学习|机器学习|神经网络|自动驾驶|智驾|世界模型|多模态|OpenAI|GPT|Claude|Gemini|DeepSeek|文心|通义|豆包|Kimi|智谱|千问|混元|生成式/;
/** 个别专栏标题很唬人但和 AI 新闻无关，不往启动页上放 */
const AI_JUNK = /碳硅道统/;

/**
 * 综合科技源的订阅里混着和 AI 无关的稿子（新车上市、充电宝新规……），所以「人工智能」这一类要筛一遍，
 * 宁缺毋滥。筛完一条不剩就退回不筛——启动页空着比混进几条不相关的更糟。
 */
function relevant(category: NewsCategory, items: NewsItem[]): NewsItem[] {
  if (category !== 'ai') return items;
  const kept = items.filter((it) => !AI_JUNK.test(it.title) && AI_TOPIC.test(`${it.title} ${it.summary ?? ''}`));
  return kept.length > 0 ? kept : items;
}

/** 按时间倒序；没时间的排在有时间的后面，保持源里原来的次序；最多 MAX_ITEMS 条 */
function sortAndCap(items: NewsItem[]): NewsItem[] {
  const indexed = items.map((it, i) => ({ it, i }));
  indexed.sort((a, b) => {
    if (a.it.time !== undefined && b.it.time !== undefined) return b.it.time - a.it.time;
    if (a.it.time !== undefined) return -1;
    if (b.it.time !== undefined) return 1;
    return a.i - b.i;
  });
  return indexed.slice(0, MAX_ITEMS).map((x) => x.it);
}

/** 作者只常看人工智能这一类：不认识的分类一律按 ai */
function normalizeCategory(raw: string): NewsCategory {
  return raw === 'tech' || raw === 'game' || raw === 'hot' ? raw : 'ai';
}

/* ---------------- 组装 ---------------- */

export function createNews(options: NewsOptions = {}) {
  const doFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  const cacheDir = options.cacheDir ?? path.join(projectRoot, 'build', 'news-cache');
  // 同一分类并发请求时只抓一次，别同一个站点被连着打两次
  const inflight = new Map<NewsCategory, Promise<NewsResponse>>();

  function cachePath(category: NewsCategory): string {
    return path.join(cacheDir, `${category}.json`);
  }

  function readCache(category: NewsCategory): CacheFile | null {
    try {
      const j = JSON.parse(fs.readFileSync(cachePath(category), 'utf8')) as CacheFile;
      if (j && typeof j.fetchedAt === 'number' && Array.isArray(j.items)) return j;
    } catch {
      // 没有缓存或者缓存坏了，当没有处理
    }
    return null;
  }

  function writeCache(c: CacheFile): void {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cachePath(c.category), JSON.stringify(c), 'utf8');
    } catch {
      // 缓存写不进去不影响这次返回
    }
  }

  async function fetchSource(s: FeedSource): Promise<NewsItem[]> {
    const resp = await doFetch(s.url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': UA, accept: 'application/rss+xml, application/atom+xml, application/json, text/xml, */*' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    const items =
      s.parse === 'rss'
        ? parseRss(text, s.name)
        : s.parse === 'atom'
          ? parseAtom(text, s.name)
          : s.parse === 'toutiao'
            ? parseToutiao(text, s.name)
            : s.parse === 'zhihu'
              ? parseZhihu(text, s.name)
              : parseBilibili(text, s.name, s.onlyGame);
    if (items.length === 0) throw new Error('解析不出条目'); // 比如被重定向到了网页首页
    return items;
  }

  async function fetchCategory(category: NewsCategory): Promise<NewsResponse> {
    const cached = readCache(category);
    if (cached && cached.items.length > 0 && now() - cached.fetchedAt < TTL_MS) {
      return { ok: true, category, items: cached.items, fetchedAt: cached.fetchedAt, stale: false };
    }
    const sources = SOURCES[category];
    const results = await Promise.allSettled(sources.map((s) => fetchSource(s)));
    const merged: NewsItem[] = [];
    results.forEach((r) => {
      if (r.status === 'fulfilled') merged.push(...r.value);
    });
    if (merged.length === 0) {
      // 断网 / 源全挂了：启动页不能报错也不能转圈，立刻拿上次的内容垫上
      if (cached && cached.items.length > 0) {
        return {
          ok: true,
          category,
          items: cached.items,
          fetchedAt: cached.fetchedAt,
          stale: true,
          error: '现在没有联网，显示的是上次取到的内容',
        };
      }
      return { ok: false, category, items: [], fetchedAt: 0, stale: true, error: '联网后这里会显示今天的资讯' };
    }
    const items = sortAndCap(relevant(category, merged));
    const fetchedAt = now();
    writeCache({ category, fetchedAt, items });
    return { ok: true, category, items, fetchedAt, stale: false };
  }

  async function getNews(rawCategory: string): Promise<NewsResponse> {
    const category = normalizeCategory(rawCategory);
    const running = inflight.get(category);
    if (running) return running;
    const task = (async () => {
      try {
        return await fetchCategory(category);
      } catch (e) {
        // 理论上到不了这（内部都接住了），兜一层保证这个接口永远不会把服务打成 500
        return { ok: false, category, items: [], fetchedAt: 0, stale: true, error: `新闻取失败了（${(e as Error)?.message ?? '未知原因'}）` };
      }
    })();
    inflight.set(category, task);
    try {
      return await task;
    } finally {
      inflight.delete(category);
    }
  }

  return { getNews };
}

/** main.ts 用的默认实例：全局 fetch + build/news-cache 磁盘缓存 */
export const getNews = createNews().getNews;
