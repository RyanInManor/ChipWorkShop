/**
 * 今日资讯的取数 hook：挂载时请求一次（6 秒超时），失败/超时/服务端降级就回退到
 * localStorage 里上次的内容并标记“离线”。10 分钟后再自动刷新一次，不轮询。
 *
 * 存储键 sncc.news.v1：{ [分类]: { fetchedAt: number, items: NewsItem[] } }
 * 这个 hook 对服务端的任何返回都健壮——旧的错误结构、非 JSON、空数组都按“取不到”处理。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NewsCategory, NewsItem } from '@sncc/protocol';

/** 单次请求超时：启动页不能被新闻拖住 */
const TIMEOUT_MS = 6000;
/** 挂载后多久自动再刷一次 */
const AUTO_REFRESH_MS = 10 * 60 * 1000;
const LS_KEY = 'sncc.news.v1';
/** 本地最多留多少条（显示只用前几条，存多了没意义） */
const MAX_CACHED = 30;

export interface NewsState {
  items: NewsItem[];
  loading: boolean;
  /** 这次请求走了服务端的缓存兜底（内容不是最新抓的） */
  stale: boolean;
  /** 这次请求没成功，展示的是本地缓存（或空） */
  offline: boolean;
  /** 现在展示的内容是什么时候取到的 */
  fetchedAt: number | null;
  /** 请求失败的原因（给人看的一句话），成功时为 null */
  error: string | null;
  refresh: () => void;
}

interface CacheEntry {
  fetchedAt: number;
  items: NewsItem[];
}

function isFiniteInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v);
}

/** 一条新闻必须是“标题 + 链接都齐”才收，缺了就不显示也不缓存 */
function sanitizeItems(raw: unknown): NewsItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NewsItem[] = [];
  for (const it of raw.slice(0, MAX_CACHED)) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Partial<NewsItem>;
    if (typeof o.title !== 'string' || !o.title.trim() || typeof o.url !== 'string' || !o.url) continue;
    out.push({
      title: o.title,
      url: o.url,
      source: typeof o.source === 'string' ? o.source : '',
      time: isFiniteInt(o.time) ? o.time : undefined,
      summary: typeof o.summary === 'string' ? o.summary : undefined,
      img: typeof o.img === 'string' ? o.img : undefined,
    });
  }
  return out;
}

function readCache(category: NewsCategory): CacheEntry | null {
  try {
    const all = JSON.parse(localStorage.getItem(LS_KEY) ?? '') as Record<string, unknown>;
    const e = all?.[category] as Partial<CacheEntry> | undefined;
    if (!e || !isFiniteInt(e.fetchedAt)) return null;
    const items = sanitizeItems(e.items);
    return items.length ? { fetchedAt: e.fetchedAt, items } : null;
  } catch {
    return null;
  }
}

function writeCache(category: NewsCategory, items: NewsItem[], fetchedAt: number): void {
  try {
    let all: Record<string, unknown> = {};
    try {
      all = JSON.parse(localStorage.getItem(LS_KEY) ?? '') as Record<string, unknown>;
    } catch {
      all = {};
    }
    if (!all || typeof all !== 'object') all = {};
    all[category] = { fetchedAt, items: items.slice(0, MAX_CACHED) };
    localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    // 存储写不进去（隐私模式/满了）不影响功能，下次断网只是没缓存
  }
}

/** 解析服务端返回：成功给内容，失败给 null；响应里的 items 做过清洗，直接用是安全的 */
function parseResponse(data: unknown): { ok: boolean; stale: boolean; items: NewsItem[]; fetchedAt: number } | null {
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  const items = sanitizeItems(o.items);
  const fetchedAt = isFiniteInt(o.fetchedAt) ? o.fetchedAt : Date.now();
  const ok = o.ok === true;
  const stale = o.stale === true;
  if (!ok || stale) {
    // 服务端降级（它的缓存也没了/取失败了）：给回来的内容还能用就用
    return items.length ? { ok: false, stale: true, items, fetchedAt } : null;
  }
  return { ok: true, stale: false, items, fetchedAt };
}

/** “内容取于 12月15日 21:03”里的时间部分 */
export function formatFetchedAt(ts: number): string {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

export function useNews(category: NewsCategory): NewsState {
  const cacheRef = useRef<CacheEntry | null>(readCache(category));
  const [items, setItems] = useState<NewsItem[]>(cacheRef.current?.items ?? []);
  const [fetchedAt, setFetchedAt] = useState<number | null>(cacheRef.current?.fetchedAt ?? null);
  const [loading, setLoading] = useState(false);
  const [stale, setStale] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** refresh() 和定时自动刷新都靠它触发重新请求 */
  const [tick, setTick] = useState(0);

  // 换分类时先把那个分类的缓存摆出来，再发请求
  useEffect(() => {
    cacheRef.current = readCache(category);
    setItems(cacheRef.current?.items ?? []);
    setFetchedAt(cacheRef.current?.fetchedAt ?? null);
    setOffline(false);
    setStale(false);
    setError(null);
    setTick((x) => x + 1);
  }, [category]);

  useEffect(() => {
    if (tick === 0) return; // 换分类的 effect 会再 +1，第一次不用跑
    const ctl = new AbortController();
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);

    const fail = (message: string) => {
      if (cancelled) return;
      const cache = readCache(category);
      if (cache) {
        setItems(cache.items);
        setFetchedAt(cache.fetchedAt);
      } else {
        setItems([]);
        setFetchedAt(null);
      }
      setOffline(true);
      setStale(false);
      setError(message);
    };

    fetch(`/api/news?cat=${encodeURIComponent(category)}`, { signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`本机服务返回 ${res.status}`);
        return (await res.json()) as unknown;
      })
      .then((data) => {
        const parsed = parseResponse(data);
        if (!parsed) throw new Error('新闻接口的返回格式不对');
        if (cancelled) return;
        // 降级的内容也存进本地，断网时还有得看
        writeCache(category, parsed.items, parsed.fetchedAt);
        setItems(parsed.items);
        setFetchedAt(parsed.fetchedAt);
        setOffline(!parsed.ok);
        setStale(parsed.stale);
        setError(parsed.ok ? null : '新闻源这次没取到，先给你上一次的内容');
      })
      .catch((err: unknown) => {
        if (cancelled || ctl.signal.aborted) {
          fail('连接超时了');
          return;
        }
        fail(err instanceof Error ? err.message : '网络请求失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [category, tick]);

  // 10 分钟后自动再刷一次（只一次；组件卸载就清掉）
  useEffect(() => {
    const t = setTimeout(() => setTick((x) => x + 1), AUTO_REFRESH_MS);
    return () => clearTimeout(t);
  }, []);

  const refresh = useCallback(() => setTick((x) => x + 1), []);

  return { items, loading, stale, offline, fetchedAt, error, refresh };
}
