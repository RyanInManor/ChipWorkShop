/**
 * 学习事件：学生在软件里做过的“算数的事”——答了题、跑了例程、烧了板子、玩了小游戏……
 * 谁做了谁往这里记一笔（recordLearn）；芯片养成、成就、学情报告都只读这一份——
 * 各记各的会漏、会打架。纯 TS 不碰界面，测试直接测。
 * 记在本机存储 sncc.learnlog.v1，最多留 3000 条（旧的先丢）；换电脑不带，要带走走「学情报告」导出。
 */
export type LearnEvent =
  | { t: 'app-open'; at: number }
  | { t: 'quiz'; at: number; id: string; ok: boolean }
  | { t: 'example-open'; at: number; id: string; name: string }
  /** 编译了一次（成没成）；example = 当时载入的例程编号，自己的工程没有 */
  | { t: 'build'; at: number; ok: boolean; example?: string }
  /** 编译并运行起来了 */
  | { t: 'run'; at: number; example?: string }
  | { t: 'flash'; at: number; ok: boolean }
  /** 小游戏玩了一局：win 赢了 / lose 输了 / done 不分输赢玩完了 */
  | { t: 'game'; at: number; id: string; result: 'win' | 'lose' | 'done'; score?: number }
  /** 任务卡：open 打开了老师发的卡 / submit 交了作业 */
  | { t: 'task'; at: number; id: string; name: string; phase: 'open' | 'submit' };

/** recordLearn 收的东西：同 LearnEvent，只是 at 可以不给（默认现在） */
export type LearnEventInput = {
  [K in LearnEvent['t']]: Omit<Extract<LearnEvent, { t: K }>, 'at'> & { at?: number };
}[LearnEvent['t']];

const KEY = 'sncc.learnlog.v1';
export const LEARN_LOG_MAX = 3000;

let cache: LearnEvent[] | null = null;
const subs = new Set<(ev: LearnEvent) => void>();

function isEvent(v: unknown): v is LearnEvent {
  if (!v || typeof v !== 'object') return false;
  const o = v as { t?: unknown; at?: unknown };
  return typeof o.t === 'string' && typeof o.at === 'number';
}

function load(): LearnEvent[] {
  if (cache) return cache;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    cache = Array.isArray(raw) ? raw.filter(isEvent) : [];
  } catch {
    // 坏数据当没有处理
    cache = [];
  }
  return cache;
}

function persist(list: LearnEvent[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // 存不下就只留在内存里，这一次用着还行
  }
}

/** 整份记录（拷贝，改它不影响存档） */
export function learnLog(): LearnEvent[] {
  return load().slice();
}

/** 清空记录（设置里“清掉学习记录”用）。清完会通知订阅的人重新算 */
export function clearLearnLog(): void {
  cache = [];
  persist(cache);
  for (const cb of [...subs]) {
    try {
      cb({ t: 'app-open', at: Date.now() });
    } catch {
      /* 听的人出错不怪记的人 */
    }
  }
}

/** 记一笔。at 不给就是现在 */
export function recordLearn(input: LearnEventInput): LearnEvent {
  const at = input.at ?? Date.now();
  const ev = { ...input, at } as LearnEvent;
  const list = load();
  list.push(ev);
  if (list.length > LEARN_LOG_MAX) list.splice(0, list.length - LEARN_LOG_MAX);
  persist(list);
  for (const cb of [...subs]) {
    try {
      cb(ev);
    } catch {
      /* 听的人出错不怪记的人 */
    }
  }
  return ev;
}

/** 每记一笔就叫我一次（芯片养成、成就用它当场反应）。回一个取消订阅的函数 */
export function subscribeLearn(cb: (ev: LearnEvent) => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

/** 本地日期 YYYY-MM-DD（连对天数、学情报告按它分天） */
export function dayKey(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface GameStat {
  played: number;
  win: number;
  best: number;
}

export interface LearnStats {
  /** 用了多少天（有任何记录的天） */
  activeDays: number;
  firstAt: number | null;
  lastAt: number | null;
  quizDone: number;
  quizOk: number;
  /** 答对的题的编号（去重，按第一次答对的先后） */
  quizOkIds: string[];
  /** 今天有没有答对过 */
  todayOk: boolean;
  /** 连对天数：从今天（今天还没答对就从昨天）往回数，天天都有答对的天数 */
  streakDays: number;
  buildOk: number;
  buildFail: number;
  runCount: number;
  /** 跑起来过的例程编号（去重，按先后） */
  examplesRun: string[];
  flashCount: number;
  flashOk: number;
  lastFlashAt: number | null;
  games: Record<string, GameStat>;
  /** 交过作业的任务卡编号（去重） */
  tasksSubmitted: string[];
}

/** 从一份记录里算出各项数字（不给就用整份记录）。now 给了就按那一刻当“今天”（测试用） */
export function learnStats(log: LearnEvent[] = learnLog(), now: number = Date.now()): LearnStats {
  const s: LearnStats = {
    activeDays: 0,
    firstAt: null,
    lastAt: null,
    quizDone: 0,
    quizOk: 0,
    quizOkIds: [],
    todayOk: false,
    streakDays: 0,
    buildOk: 0,
    buildFail: 0,
    runCount: 0,
    examplesRun: [],
    flashCount: 0,
    flashOk: 0,
    lastFlashAt: null,
    games: {},
    tasksSubmitted: [],
  };
  const days = new Set<string>();
  const okDays = new Set<string>();
  const quizIds = new Set<string>();
  const runIds = new Set<string>();
  const taskIds = new Set<string>();
  for (const e of log) {
    days.add(dayKey(e.at));
    if (s.firstAt === null || e.at < s.firstAt) s.firstAt = e.at;
    if (s.lastAt === null || e.at > s.lastAt) s.lastAt = e.at;
    switch (e.t) {
      case 'quiz':
        s.quizDone += 1;
        if (e.ok) {
          s.quizOk += 1;
          okDays.add(dayKey(e.at));
          if (!quizIds.has(e.id)) {
            quizIds.add(e.id);
            s.quizOkIds.push(e.id);
          }
        }
        break;
      case 'build':
        if (e.ok) s.buildOk += 1;
        else s.buildFail += 1;
        break;
      case 'run':
        s.runCount += 1;
        if (e.example && !runIds.has(e.example)) {
          runIds.add(e.example);
          s.examplesRun.push(e.example);
        }
        break;
      case 'flash':
        s.flashCount += 1;
        if (e.ok) s.flashOk += 1;
        if (s.lastFlashAt === null || e.at > s.lastFlashAt) s.lastFlashAt = e.at;
        break;
      case 'game': {
        const g = (s.games[e.id] ??= { played: 0, win: 0, best: 0 });
        g.played += 1;
        if (e.result === 'win') g.win += 1;
        if (typeof e.score === 'number' && e.score > g.best) g.best = e.score;
        break;
      }
      case 'task':
        if (e.phase === 'submit' && !taskIds.has(e.id)) {
          taskIds.add(e.id);
          s.tasksSubmitted.push(e.id);
        }
        break;
      default:
        break;
    }
  }
  s.activeDays = days.size;
  const today = dayKey(now);
  s.todayOk = okDays.has(today);
  let cursor = new Date(now);
  if (!s.todayOk) cursor = new Date(cursor.getTime() - 86400000);
  // 最多往回数 10 年，免得记录坏了在这里转不停
  for (let i = 0; i < 3660; i += 1) {
    if (!okDays.has(dayKey(cursor.getTime()))) break;
    s.streakDays += 1;
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return s;
}
