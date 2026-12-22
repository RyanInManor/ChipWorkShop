/**
 * 全局搜索面板用的纯逻辑：结果分组截取、按空格拆词的搜索、最近打开的记录、按 key 挑条目。
 * 不依赖 React 和界面状态，node 的测试里也能直接跑（app/tests/global-search.test.ts）。
 */
import { matchEntry, searchEntries, type SearchEntry } from '../home/search';

/** 结果分组的先后：例程 / 资料 / 题目 / 设置 / 功能 / 帮助；没列出的组排在最后（按名字排） */
export const GROUP_ORDER: readonly string[] = ['例程', '资料', '题目', '设置', '功能', '帮助'];
/** 每个分组最多显示几条 */
export const GROUP_CAP = 4;

export interface GroupedRows {
  /** 按组排好、每组截过的条目（展示顺序） */
  rows: SearchEntry[];
  /** 一共匹配上多少条（每组截取之前） */
  total: number;
}

/**
 * 按空格拆词的搜索：几个词都得对上才算命中（home/search.ts 的注释写了这个规则，
 * 但它的 norm 会先把空格吃掉、拆不出词，所以在自己目录里包一层，不动那个文件）。
 * 单个词就走它原本的 searchEntries（打分规则不变）；多个词的总分 = 各词分数相加，高的在前。
 */
export function searchAll(entries: SearchEntry[], query: string, limit = 48): SearchEntry[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  if (words.length === 1) return searchEntries(entries, words[0], limit);
  const hits: Array<{ e: SearchEntry; s: number }> = [];
  for (const e of entries) {
    let s = 0;
    let ok = true;
    for (const w of words) {
      const ws = matchEntry(e, w);
      if (!ws) {
        ok = false;
        break;
      }
      s += ws;
    }
    if (ok) hits.push({ e, s });
  }
  return hits.sort((a, b) => b.s - a.s).slice(0, limit).map((h) => h.e);
}

/** 把匹配结果按分组排、每组最多留 GROUP_CAP 条。分不出组的条目按先来后到归堆 */
export function groupRows(matched: SearchEntry[]): GroupedRows {
  const order = new Map(GROUP_ORDER.map((g, i) => [g, i]));
  const groups = new Map<string, SearchEntry[]>();
  for (const e of matched) {
    const list = groups.get(e.group);
    if (list) list.push(e);
    else groups.set(e.group, [e]);
  }
  const names = [...groups.keys()].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
  const rows: SearchEntry[] = [];
  for (const g of names) rows.push(...(groups.get(g) ?? []).slice(0, GROUP_CAP));
  return { rows, total: matched.length };
}

// ───────────── 最近打开（本机存储键 sncc.search.v1） ─────────────

const LS_RECENT = 'sncc.search.v1';
/** 本机存储里最多留几条 */
export const RECENT_MAX = 20;
/** 空输入时显示几条 */
export const RECENT_SHOW = 5;

export interface RecentItem {
  key: string;
  title: string;
  subtitle?: string;
  group: string;
  /** 最近一次执行的时间（毫秒） */
  at: number;
}

/** 读最近打开的（新的在前）。存的内容坏了只认长得像的，绝不让面板停 */
export function loadRecents(): RecentItem[] {
  try {
    const raw = localStorage.getItem(LS_RECENT);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: RecentItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Partial<RecentItem>;
      if (typeof r.key !== 'string' || !r.key || typeof r.title !== 'string' || typeof r.group !== 'string') continue;
      list.push({
        key: r.key,
        title: r.title,
        subtitle: typeof r.subtitle === 'string' ? r.subtitle : undefined,
        group: r.group,
        at: typeof r.at === 'number' ? r.at : 0,
      });
    }
    list.sort((a, b) => b.at - a.at);
    return list.slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** 执行了一条就记一笔；同一条目只留最新一次，最多存 RECENT_MAX 条 */
export function recordRecent(entry: Pick<SearchEntry, 'key' | 'title' | 'subtitle' | 'group'>, now = Date.now()): RecentItem[] {
  const rest = loadRecents().filter((r) => r.key !== entry.key);
  const list: RecentItem[] = [
    { key: entry.key, title: entry.title, subtitle: entry.subtitle?.slice(0, 80), group: entry.group, at: now },
    ...rest,
  ].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(LS_RECENT, JSON.stringify(list));
  } catch {
    /* 存不下就不留痕，搜索照常能用 */
  }
  return list;
}

/** 按挑好的 key 取条目（「常用」是固定名单）：功能下架了、例程没了就悄悄跳过 */
export function pickByKeys(entries: SearchEntry[], keys: readonly string[]): SearchEntry[] {
  const map = new Map(entries.map((e) => [e.key, e] as const));
  const out: SearchEntry[] = [];
  for (const k of keys) {
    const e = map.get(k);
    if (e) out.push(e);
  }
  return out;
}
