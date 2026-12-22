/**
 * 电路找茬（spot-fault）的规则和进度存档：纯逻辑、不碰界面，测试直接测这一份。
 * 计时上限、点错扣时、算分、进度都在这里；面板（panel.tsx）只管显示和把事件喂进来。
 */

/** 每关限时（毫秒）。作者定的：每关 90 秒 */
export const LEVEL_TIME_MS = 90_000;
/** 点错一个地方 / 选错一个修法扣的时间（毫秒）：答错别罚太重，扣 10 秒 */
export const WRONG_PENALTY_MS = 10_000;
/** 过一关的基础分 */
export const LEVEL_SCORE = 100;
/** 结算时每剩 1 秒加的分 */
export const SCORE_PER_SECOND_LEFT = 2;

/** 一关的结果 */
export interface QuestionResult {
  /** 题目编号（questions.ts 里的 id） */
  id: string;
  /** 过没收 */
  ok: boolean;
  /** 过关时还剩多少毫秒（没过是 0） */
  timeLeftMs: number;
  /** 这关里点错 / 选错的次数 */
  wrong: number;
}

/** 结算分：过一关 100 分，另按过关时剩的秒数加每秒 2 分 */
export function finalScore(results: QuestionResult[]): number {
  let score = 0;
  for (const r of results) {
    if (r.ok) score += LEVEL_SCORE + Math.round((r.timeLeftMs / 1000) * SCORE_PER_SECOND_LEFT);
  }
  return score;
}

/** 进度存档（本机存储 sncc.spotfault.v1） */
export interface SpotProgress {
  /** 历史最高分 */
  best: number;
  /** 过过的关卡（题目 id，去重） */
  clearedIds: string[];
  /** 玩过几局 */
  runs: number;
}

export const SPOT_PROGRESS_KEY = 'sncc.spotfault.v1';

/** localStorage 拿不到（测试环境 / 隐私模式）就只在内存里玩，存档静默跳过 */
function local(): { getItem(k: string): string | null; setItem(k: string, v: string): void } | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSpotProgress(): SpotProgress {
  const ls = local();
  const empty: SpotProgress = { best: 0, clearedIds: [], runs: 0 };
  if (!ls) return empty;
  try {
    const raw: unknown = JSON.parse(ls.getItem(SPOT_PROGRESS_KEY) ?? '');
    if (!raw || typeof raw !== 'object') return empty;
    const o = raw as Partial<SpotProgress>;
    return {
      best: typeof o.best === 'number' && o.best > 0 ? Math.floor(o.best) : 0,
      clearedIds: Array.isArray(o.clearedIds) ? o.clearedIds.filter((x): x is string => typeof x === 'string').slice(0, 64) : [],
      runs: typeof o.runs === 'number' && o.runs > 0 ? Math.floor(o.runs) : 0,
    };
  } catch {
    return empty;
  }
}

export function saveSpotProgress(p: SpotProgress): void {
  const ls = local();
  if (!ls) return;
  try {
    ls.setItem(SPOT_PROGRESS_KEY, JSON.stringify({ best: p.best, clearedIds: p.clearedIds, runs: p.runs }));
  } catch {
    /* 存不下就算了，这局照玩 */
  }
}

/** 玩完一局把该记的并进存档：最高分、新过的关卡、局数 +1 */
export function mergeProgress(prev: SpotProgress, results: QuestionResult[], score: number): SpotProgress {
  return {
    best: Math.max(prev.best, score),
    clearedIds: [...new Set([...prev.clearedIds, ...results.filter((r) => r.ok).map((r) => r.id)])],
    runs: prev.runs + 1,
  };
}

/**
 * 修法按钮的展示顺序：0..n-1 洗一次牌（Fisher–Yates）。题库不动（每题 fixes[0] 就是对的，
 * spot-fault.test.ts 按这个断言），只洗展示顺序——不然闭眼点第一颗就满分。
 * 每次进题调一次、把结果存起来用，同一题里刷新前就稳定；rng 可以注入（测试给死值）。
 */
export function shuffledFixOrder(n: number, rng: () => number = Math.random): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = order[i];
    order[i] = order[j];
    order[j] = t;
  }
  return order;
}
