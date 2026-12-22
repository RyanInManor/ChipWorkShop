/**
 * 全局搜索的来源登记处：各家功能把自己能被搜到的东西登记成一个「来源」，
 * 搜索面板（app/src/search）打开的时候把所有来源要一遍，再一起搜。
 *
 * 加一个来源 = 往 ./searchSources/ 放一个 <编号>.ts，默认导出一个函数：
 *   () => SearchEntry[] | Promise<SearchEntry[]>
 * 条目少、数据本来就在内存里的直接给数组；要先把功能本体懒加载出来才拿得到的，写成 async 函数。
 */
export interface SearchEntry {
  /** 全软件唯一：'<来源编号>:<条目编号>' */
  key: string;
  /** 主标题 */
  title: string;
  /** 副标题（一句话说明 / 在哪一节） */
  subtitle?: string;
  /** 额外的关键词（别名、英文名、拼音首字母……）：和标题、副标题一起参与匹配 */
  keywords?: string[];
  /** 分组名（显示用）：例程 / 资料 / 题目 / 设置 / 功能 / 帮助…… */
  group: string;
  /** 选中它以后做什么 */
  run: () => void;
}

export type SearchSource = () => SearchEntry[] | Promise<SearchEntry[]>;

const modules = import.meta.glob<{ default: SearchSource }>('./searchSources/*.ts', { eager: true });

export const SEARCH_SOURCES: SearchSource[] = Object.values(modules)
  .map((m) => m?.default)
  .filter((fn): fn is SearchSource => typeof fn === 'function');

/** 把所有来源的条目收齐（哪个来源出错只是它不出现在搜索里，不连累别的）；按 key 去重 */
export async function collectSearchEntries(): Promise<SearchEntry[]> {
  const out: SearchEntry[] = [];
  const seen = new Set<string>();
  const results = await Promise.all(
    SEARCH_SOURCES.map(async (src) => {
      try {
        return await src();
      } catch (e) {
        console.error('[全局搜索] 有一个来源没给出条目', e);
        return [];
      }
    }),
  );
  for (const list of results) {
    for (const e of list) {
      if (!e || typeof e.key !== 'string' || typeof e.title !== 'string' || typeof e.run !== 'function') continue;
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      out.push({ ...e, keywords: e.keywords ?? [] });
    }
  }
  return out;
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, '');

/**
 * 一条条目对不对得上搜索词。回 0 = 不匹配；分数越高越靠前。
 * 规则：搜索词按空格拆成几个词，每个词都得在 标题 / 副标题 / 关键词 里出现；标题开头就命中 > 标题中间 > 副标题 > 只在关键词里；标题短的靠前。
 */
export function matchEntry(entry: SearchEntry, query: string): number {
  const q = norm(query);
  if (!q) return 0;
  const title = norm(entry.title);
  const sub = norm(entry.subtitle ?? '');
  const kws = (entry.keywords ?? []).map(norm);
  let score = 0;
  for (const word of q.split(' ').filter(Boolean)) {
    let w = 0;
    if (title.startsWith(word)) w = 100;
    else if (title.includes(word)) w = 70;
    else if (sub.includes(word)) w = 40;
    else if (kws.some((k) => k.includes(word))) w = 20;
    if (!w) return 0;
    score += w;
  }
  return score * 1000 - title.length;
}

/** 搜一遍：按分数从高到低，最多给 limit 条 */
export function searchEntries(entries: SearchEntry[], query: string, limit = 12): SearchEntry[] {
  const q = query.trim();
  if (!q) return [];
  return entries
    .map((e) => ({ e, s: matchEntry(e, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.e);
}
