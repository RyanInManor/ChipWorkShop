/**
 * 学情报告的纯逻辑：解析学生交来的记录文件（.snccreport.json / .sncchomework.json）、
 * 按学生合并、算每道题的全班答对率、构造学生导出的 .snccreport.json。
 * 不碰界面、不碰本机存储——测试直接测（app/tests/learn-report.test.ts）。
 *
 * 两种文件都归一化成 ReportEntry；同一个学生交了几份就几份，合并规则见 mergeEntries。
 */
import type { LearnEvent, LearnStats } from '../home/learnEvents';

/* ───────────── 基础类型 ───────────── */

export interface QuizRecord {
  id: string;
  ok: boolean;
  at: number;
}
export interface FlashRecord {
  at: number;
  ok: boolean;
}
export interface GameRecord {
  at: number;
  id: string;
  result: 'win' | 'lose' | 'done';
  score?: number;
}
/** 一份作业文件里属于「作业」的部分（其余数字归并进 stats） */
export interface HomeworkInfo {
  taskId: string;
  taskTitle: string;
  submittedAt: number;
  note: string;
  /** 作业里带的工程（和 .sncc.json 里的 project 同形）；没有或不像就是 null。「打开看看」之前还要过 openProjectContent 的校验 */
  project: unknown | null;
}
/** 归一化后的一份学生记录（一份文件 = 一份） */
export interface ReportEntry {
  fileName: string;
  sourceKind: 'report' | 'homework';
  student: string;
  className: string;
  /** 导出时间（报告）或交作业时间（作业）；文件里没写就是 0 */
  at: number;
  stats: LearnStats;
  quizDetail: QuizRecord[];
  flashLog: FlashRecord[];
  gameLog: GameRecord[];
  /** sourceKind === 'homework' 时才有 */
  homework: HomeworkInfo | null;
  /** 作业里带的工程；报告文件没有 */
  project: unknown | null;
  /** 烧录成功数（stats.flashOk）是不是真的知道：学习记录文件永远知道；作业文件 2026-12-18 前没有
   *  这个字段——不知道就标 false，界面显示「—」，别把没记过当成 0 成功 */
  flashOkKnown: boolean;
}

/* ───────────── 小工具（防御式读 JSON：缺字段、类型不对都不抛错） ───────────── */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function uniq(list: string[]): string[] {
  return [...new Set(list)];
}

function quizOf(v: unknown): QuizRecord | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id.trim()) return null;
  if (typeof v.ok !== 'boolean') return null;
  return { id: v.id.trim(), ok: v.ok, at: num(v.at) };
}
function flashOf(v: unknown): FlashRecord | null {
  if (!isObj(v) || typeof v.ok !== 'boolean') return null;
  return { at: num(v.at), ok: v.ok };
}
const GAME_RESULTS = ['win', 'lose', 'done'] as const;
function gameOf(v: unknown): GameRecord | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id.trim()) return null;
  const result = typeof v.result === 'string' && (GAME_RESULTS as readonly string[]).includes(v.result) ? (v.result as GameRecord['result']) : 'done';
  const g: GameRecord = { at: num(v.at), id: v.id.trim(), result };
  if (typeof v.score === 'number' && Number.isFinite(v.score)) g.score = v.score;
  return g;
}

/** stats 里 games 的一项 */
function gameStatOf(v: unknown): { played: number; win: number; best: number } {
  const o = isObj(v) ? v : {};
  return { played: Math.max(0, Math.floor(num(o.played))), win: Math.max(0, Math.floor(num(o.win))), best: Math.max(0, num(o.best)) };
}

/** 从文件里的 stats 字段还原出一份完整的 LearnStats（缺的补零） */
function statsOf(v: unknown): LearnStats {
  const o = isObj(v) ? v : {};
  const games: LearnStats['games'] = {};
  for (const [k, g] of Object.entries(isObj(o.games) ? o.games : {})) games[k] = gameStatOf(g);
  return {
    activeDays: Math.max(0, Math.floor(num(o.activeDays))),
    firstAt: num(o.firstAt) > 0 ? num(o.firstAt) : null,
    lastAt: num(o.lastAt) > 0 ? num(o.lastAt) : null,
    quizDone: Math.max(0, Math.floor(num(o.quizDone))),
    quizOk: Math.max(0, Math.floor(num(o.quizOk))),
    quizOkIds: uniq(arr(o.quizOkIds).map(str).filter(Boolean)),
    todayOk: o.todayOk === true,
    streakDays: Math.max(0, Math.floor(num(o.streakDays))),
    buildOk: Math.max(0, Math.floor(num(o.buildOk))),
    buildFail: Math.max(0, Math.floor(num(o.buildFail))),
    runCount: Math.max(0, Math.floor(num(o.runCount))),
    examplesRun: uniq(arr(o.examplesRun).map(str).filter(Boolean)),
    flashCount: Math.max(0, Math.floor(num(o.flashCount))),
    flashOk: Math.max(0, Math.floor(num(o.flashOk))),
    lastFlashAt: num(o.lastFlashAt) > 0 ? num(o.lastFlashAt) : null,
    games,
    tasksSubmitted: uniq(arr(o.tasksSubmitted).map(str).filter(Boolean)),
  };
}

/* ───────────── 解析 ───────────── */

export type ParseResult = { ok: true; entry: ReportEntry } | { ok: false; error: string };

/** 解析一个学生交来的文件（.snccreport.json 或 .sncchomework.json，内容读成字符串传进来） */
export function parseReportFile(text: string, fileName: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: `${fileName}：不是能打开的 JSON 文件（内容坏了）` };
  }
  if (!isObj(data)) return { ok: false, error: `${fileName}：内容不是一份记录（应该是一个对象）` };
  const kind = str(data.kind);
  if (kind === 'sncc-report') return parseReport(data, fileName);
  if (kind === 'sncc-homework') return parseHomework(data, fileName);
  return { ok: false, error: `${fileName}：不是学习记录（.snccreport.json）也不是作业（.sncchomework.json）` };
}

function parseReport(data: Record<string, unknown>, fileName: string): ParseResult {
  const quizDetail = arr(data.quizDetail).map(quizOf).filter((x): x is QuizRecord => !!x);
  const flashLog = arr(data.flashLog).map(flashOf).filter((x): x is FlashRecord => !!x);
  const gameLog = arr(data.gameLog).map(gameOf).filter((x): x is GameRecord => !!x);
  const stats = statsOf(data.stats);
  const examplesRun = uniq([...arr(data.examplesRun).map(str).filter(Boolean), ...stats.examplesRun]);
  const tasksSubmitted = uniq([...arr(data.tasksSubmitted).map(str).filter(Boolean), ...stats.tasksSubmitted]);
  return {
    ok: true,
    entry: {
      fileName,
      sourceKind: 'report',
      student: str(data.student) || '没写名字',
      className: str(data.className),
      at: num(data.exportedAt),
      stats: { ...stats, examplesRun, tasksSubmitted },
      quizDetail,
      flashLog,
      gameLog,
      homework: null,
      project: null,
      flashOkKnown: true,
    },
  };
}

function parseHomework(data: Record<string, unknown>, fileName: string): ParseResult {
  if (typeof data.student !== 'string' || !data.student.trim()) {
    return { ok: false, error: `${fileName}：作业里没有学生姓名（缺 student 字段），收了也对不上人` };
  }
  const taskId = str(data.taskId);
  const taskTitle = str(data.taskTitle);
  const submittedAt = num(data.submittedAt);
  const quizDetail = arr(data.quizDetail).map(quizOf).filter((x): x is QuizRecord => !!x);
  const summary = isObj(data.summary) ? data.summary : {};
  const examplesRun = uniq(arr(summary.examplesRun).map(str).filter(Boolean));
  // 烧录成功数：老版软件交的作业没有这个字段（2026-12-18 之前）——没有就标「不知道」，别装成 0
  const flashOkKnown = typeof summary.flashOk === 'number' && Number.isFinite(summary.flashOk);
  // 摘要里的数字和明细都对一遍：哪个大信哪个（明细可能被截断过，摘要可能没算上最近做的）
  const quizDone = Math.max(quizDetail.length, Math.max(0, Math.floor(num(summary.quizDone))));
  const quizOk = Math.min(quizDone, Math.max(quizDetail.filter((q) => q.ok).length, Math.max(0, Math.floor(num(summary.quizOk)))));
  const project = isObj(data.project) ? data.project : null;
  return {
    ok: true,
    entry: {
      fileName,
      sourceKind: 'homework',
      student: data.student.trim(),
      className: str(data.className),
      at: submittedAt,
      stats: statsOf({
        quizDone,
        quizOk,
        runCount: summary.runCount,
        flashCount: summary.flashCount,
        ...(flashOkKnown ? { flashOk: summary.flashOk as number } : {}),
        examplesRun,
        tasksSubmitted: taskId ? [taskId] : [],
      }),
      quizDetail,
      flashLog: [],
      gameLog: [],
      homework: { taskId, taskTitle, submittedAt, note: str(data.note), project },
      project,
      flashOkKnown,
    },
  };
}

/* ───────────── 按学生合并 ───────────── */

/** 同一个学生的键：班级 + 姓名（任何一个空都用空串占位） */
export function studentKey(className: string, student: string): string {
  return `${className}\u241F${student}`;
}

export interface MergedStudent {
  key: string;
  student: string;
  className: string;
  /** 收到的所有文件（按时间从旧到新） */
  entries: ReportEntry[];
  /** 合并后的数字（规则见文件头） */
  stats: LearnStats;
  quizDetail: QuizRecord[];
  flashLog: FlashRecord[];
  gameLog: GameRecord[];
  /** 交了几次作业（按任务编号去重） */
  homeworkCount: number;
  /** 最后一次交作业的时间；没交过是 null */
  lastHomeworkAt: number | null;
  /** 带工程、能「打开看看」的作业（按时间从旧到新） */
  projects: HomeworkInfo[];
  fileCount: number;
  /** 烧录成功数是不是真的知道（收到的文件里至少一份知道、或烧录明细里有账，才算知道） */
  flashOkKnown: boolean;
}

function dedupeBy<T>(list: T[], sig: (x: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of list) {
    const s = sig(x);
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(x);
  }
  return out;
}

const quizSig = (q: QuizRecord): string => `${q.id}|${q.ok ? 1 : 0}|${q.at}`;
const flashSig = (f: FlashRecord): string => `${f.ok ? 1 : 0}|${f.at}`;
const gameSig = (g: GameRecord): string => `${g.id}|${g.result}|${g.at}`;

/**
 * 把归一化的记录按学生合并。同一个学生交两份记录：
 * 明细按整条去重取并集（同一份导出两次不会翻倍），做题数 / 烧录次数按并集重算；
 * 编译 / 运行 / 天数这些没有明细可对账的，取各份里的最大值（导出的数字是累计快照，只增不减）。
 */
export function mergeEntries(entries: ReportEntry[]): MergedStudent[] {
  const groups = new Map<string, ReportEntry[]>();
  for (const e of entries) {
    const key = studentKey(e.className, e.student);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(e);
  }
  const out: MergedStudent[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => a.at - b.at || a.fileName.localeCompare(b.fileName));
    const quizDetail = dedupeBy(sorted.flatMap((e) => e.quizDetail), quizSig).sort((a, b) => a.at - b.at);
    const flashLog = dedupeBy(sorted.flatMap((e) => e.flashLog), flashSig).sort((a, b) => a.at - b.at);
    const gameLog = dedupeBy(sorted.flatMap((e) => e.gameLog), gameSig).sort((a, b) => a.at - b.at);
    const max = (pick: (s: LearnStats) => number): number => Math.max(0, ...sorted.map((e) => pick(e.stats)));
    const first = sorted.map((e) => e.stats.firstAt).filter((x): x is number => x !== null);
    const last = sorted.map((e) => e.stats.lastAt).filter((x): x is number => x !== null);
    const lastFlash = sorted.map((e) => e.stats.lastFlashAt).filter((x): x is number => x !== null);
    const games: LearnStats['games'] = {};
    for (const e of sorted) {
      for (const [id, g] of Object.entries(e.stats.games)) {
        const cur = (games[id] ??= { played: 0, win: 0, best: 0 });
        cur.played = Math.max(cur.played, g.played);
        cur.win = Math.max(cur.win, g.win);
        cur.best = Math.max(cur.best, g.best);
      }
    }
    // stats.games 缺着的时候（明细带了但摘要没算）也能数出来：从合并后的明细里数一遍，两处取大的
    const fromLog: LearnStats['games'] = {};
    for (const g of gameLog) {
      const cur = (fromLog[g.id] ??= { played: 0, win: 0, best: 0 });
      cur.played += 1;
      if (g.result === 'win') cur.win += 1;
      if (typeof g.score === 'number' && g.score > cur.best) cur.best = g.score;
    }
    for (const [id, g] of Object.entries(fromLog)) {
      const cur = (games[id] ??= { played: 0, win: 0, best: 0 });
      cur.played = Math.max(cur.played, g.played);
      cur.win = Math.max(cur.win, g.win);
      cur.best = Math.max(cur.best, g.best);
    }
    // 明细并集是准的；摘要里更大的数字（明细被截过）也不丢。答对数不超过做题数
    const quizDone = Math.max(quizDetail.length, max((s) => s.quizDone));
    const quizOk = Math.min(quizDone, Math.max(quizDetail.filter((q) => q.ok).length, max((s) => s.quizOk)));
    const flashCount = Math.max(flashLog.length, max((s) => s.flashCount));
    const flashOk = Math.min(flashCount, Math.max(flashLog.filter((f) => f.ok).length, max((s) => s.flashOk)));
    // 「成功几次」只有收到过带 flashOk 的文件、或烧录明细里有账，才算真的知道
    const flashOkKnown = sorted.some((e) => e.flashOkKnown) || flashLog.length > 0;
    const homeworkIds = uniq(sorted.filter((e) => e.sourceKind === 'homework' && e.homework?.taskId).map((e) => e.homework!.taskId));
    const lastHomeworkAt = sorted.reduce<number | null>((acc, e) => (e.sourceKind === 'homework' && e.at > 0 && (acc === null || e.at > acc) ? e.at : acc), null);
    const projects = dedupeBy(
      sorted.filter((e) => e.homework?.project).map((e) => e.homework!),
      (h) => `${h.taskId}|${h.submittedAt}`,
    );
    out.push({
      key,
      student: sorted[0].student,
      className: sorted[0].className,
      entries: sorted,
      stats: {
        activeDays: max((s) => s.activeDays),
        firstAt: first.length ? Math.min(...first) : null,
        lastAt: last.length ? Math.max(...last) : null,
        quizDone,
        quizOk,
        quizOkIds: uniq(sorted.flatMap((e) => e.stats.quizOkIds)),
        todayOk: sorted.some((e) => e.stats.todayOk),
        streakDays: max((s) => s.streakDays),
        buildOk: max((s) => s.buildOk),
        buildFail: max((s) => s.buildFail),
        runCount: max((s) => s.runCount),
        examplesRun: uniq(sorted.flatMap((e) => e.stats.examplesRun)),
        flashCount,
        flashOk,
        lastFlashAt: lastFlash.length ? Math.max(...lastFlash) : null,
        games,
        tasksSubmitted: uniq(sorted.flatMap((e) => e.stats.tasksSubmitted)),
      },
      quizDetail,
      flashLog,
      gameLog,
      homeworkCount: homeworkIds.length,
      lastHomeworkAt,
      projects,
      fileCount: sorted.length,
      flashOkKnown,
    });
  }
  return out.sort((a, b) => a.className.localeCompare(b.className) || a.student.localeCompare(b.student, 'zh-Hans-CN'));
}

/* ───────────── 答对率 / 每题统计 ───────────── */

/** 答对率 0~1；分母是 0 回 null（界面显示「—」，不除零） */
export function rateOf(ok: number, done: number): number | null {
  return done > 0 ? ok / done : null;
}

export interface QuestionStat {
  id: string;
  /** 多少个学生答过 */
  students: number;
  attempts: number;
  okCount: number;
  /** 答对率 0~1；没人答过是 null */
  rate: number | null;
}

/** 每道题全班答得怎么样：答过的人按答对率从低到高排（全班都不会的排最前），没人答过的不进列表 */
export function questionStats(students: MergedStudent[]): QuestionStat[] {
  const map = new Map<string, { keys: Set<string>; attempts: number; okCount: number }>();
  for (const st of students) {
    for (const q of st.quizDetail) {
      const cur = map.get(q.id) ?? { keys: new Set<string>(), attempts: 0, okCount: 0 };
      cur.keys.add(st.key);
      cur.attempts += 1;
      if (q.ok) cur.okCount += 1;
      map.set(q.id, cur);
    }
  }
  const out: QuestionStat[] = [];
  for (const [id, v] of map) {
    out.push({ id, students: v.keys.size, attempts: v.attempts, okCount: v.okCount, rate: rateOf(v.okCount, v.attempts) });
  }
  return out.sort((a, b) => {
    const ra = a.rate ?? 2;
    const rb = b.rate ?? 2;
    return ra - rb || b.attempts - a.attempts || a.id.localeCompare(b.id);
  });
}

/* ───────────── 学生导出 .snccreport.json ───────────── */

/** 导出文件的内容（kind = 'sncc-report'；写进 summary 的格式就是它） */
export interface SnccReportFile {
  kind: 'sncc-report';
  version: 1;
  student: string;
  className: string;
  exportedAt: number;
  /** learnStats() 的全部数字原样 */
  stats: LearnStats;
  /** 跑起来过的例程编号（去重） */
  examplesRun: string[];
  /** 答题明细 */
  quizDetail: QuizRecord[];
  /** 烧录记录 */
  flashLog: FlashRecord[];
  /** 游戏记录 */
  gameLog: GameRecord[];
  /** 交过的任务卡编号（去重） */
  tasksSubmitted: string[];
}

/** 从学生的学习记录构造导出文件的内容（界面把 learnLog() / learnStats() 传进来） */
export function buildReport(log: LearnEvent[], stats: LearnStats, student: string, className: string, exportedAt: number): SnccReportFile {
  return {
    kind: 'sncc-report',
    version: 1,
    student: student.trim() || '没写名字',
    className: className.trim(),
    exportedAt,
    stats,
    examplesRun: [...stats.examplesRun],
    quizDetail: log.filter((e): e is Extract<LearnEvent, { t: 'quiz' }> => e.t === 'quiz').map((e) => ({ id: e.id, ok: e.ok, at: e.at })),
    flashLog: log.filter((e): e is Extract<LearnEvent, { t: 'flash' }> => e.t === 'flash').map((e) => ({ at: e.at, ok: e.ok })),
    gameLog: log
      .filter((e): e is Extract<LearnEvent, { t: 'game' }> => e.t === 'game')
      .map((e) => (typeof e.score === 'number' ? { at: e.at, id: e.id, result: e.result, score: e.score } : { at: e.at, id: e.id, result: e.result })),
    tasksSubmitted: [...stats.tasksSubmitted],
  };
}
