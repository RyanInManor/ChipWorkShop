/**
 * 存档合并的纯函数：两份「键 → 文字」（本机一份、U 盘存档一份）合成一份，另给出要学生拿主意的冲突。
 * 不碰本机存储、不碰网络——测试直接测（app/tests/sync-merge.test.ts）。
 *
 * 总规矩（照学情报告合并的思路）：
 *   - 学习记录是明细，能对账的按整条去重取并集；计数器这类没有明细的取两边的大者；
 *   - 经验另算一遍「用合并后的学习记录折算」，和两边的大者再取大——成就和等级只会涨不会缩；
 *   - 名字 / 班级两边不一样不自动定，放进 conflicts 让学生在界面里挑；
 *   - 本机偏好（外观、音量、面板…）是这台电脑的事，不合并。
 *
 * 每个键的形状都按 app 里读写它的那份代码来（learnEvents.ts / pet/state.ts / daily/DailyPanel.tsx /
 * teacherkit/store.ts / games/buzzer/storage.ts / games/draw/solo.ts / games/spot/game.ts /
 * tasks/store.ts / fun/fun-milestones.tsx），坏了缺了都当「没有」，绝不抛错。
 */
import { LEARN_LOG_MAX, learnStats, type LearnEvent } from '../home/learnEvents';
import { catchUpXp } from '../pet/state';

/* ───────────── 键名（和 app 里各处读写的一致，别造第二份名字） ───────────── */

export const LEARN_KEY = 'sncc.learnlog.v1';
export const PET_KEY = 'sncc.pet.v1';
export const QUIZ_KEY = 'sncc.quiz.v1';
export const BANK_KEY = 'sncc.custombank.v1';
export const EXAMPLES_KEY = 'sncc.customexamples.v1';
export const SONG_KEY = 'sncc.buzzersong.v1';
export const SPOT_KEY = 'sncc.spotfault.v1';
export const MILESTONES_KEY = 'sncc.fun.milestones.v1';
export const DRAW_KEY = 'sncc.drawguess.v1';
export const TASKS_KEY = 'sncc.tasks.v1';
export const STUDENT_KEY = 'sncc.student.v1';
export const IDENTITY_KEY = 'sncc.report.identity.v1';
export const LAST_EDITED_KEY = 'sncc.lastEditedAt';

/** 当前实验这一组：整体跟着「最后编辑时间」晚的那边走，不逐键拆 */
export const PROJECT_GROUP: readonly string[] = [
  'sncc.project.v1',
  'sncc.projectFile.v1',
  'sncc.projectBaseline.v1',
  'sncc.draftSnapshots.v1',
  'sncc.breakpoints.v1',
  LAST_EDITED_KEY,
];

/** 本机偏好：不同步（两边都留本机的） */
export const PREFERENCE_KEYS: readonly string[] = [
  'sncc.settings.v1',
  'sncc.player.v1',
  'sncc.editor.v1',
  'sncc.bottom.v1',
  'sncc.search.v1',
  'sncc.flashLastPort.v1',
  'sncc.idle.v1',
  'sncc.present.v1',
  'sncc.skin',
  'sncc.debug.v1',
  'sncc.launch',
  'sncc.fun',
  'sncc.news.v1',
];

/** 自建例程存本机的大小上限（和 teacherkit/store.ts 的 EXAMPLES_BYTES_LIMIT 一致） */
const EXAMPLES_BYTES_LIMIT = 4 * 1024 * 1024;
/** seenExamples 最多留多少个（和 pet/state.ts 的 EXAMPLES_MAX 一致） */
const EXAMPLES_MAX = 100;
/** 曲库最多多少首（和 games/buzzer/storage.ts 的 SHELF_MAX 一致） */
const SHELF_MAX = 50;
const DAY_MS = 86400000;

/* ───────────── 防御式小工具（缺字段、类型不对都不抛错） ───────────── */

type AnyObj = Record<string, unknown>;
const isObj = (v: unknown): v is AnyObj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** 计数器类的数：负数、小数都修成从 0 起的整数 */
const cnt = (v: unknown): number => Math.max(0, Math.floor(num(v)));
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const max = (...vs: number[]): number => Math.max(...vs);

/** 解析一份键值文字；坏了当没有 */
function parseVal(s: string | undefined): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** "2026-12-17" / "2026-12-9"（每日一题的日期不补零）→ 可比较的数字；不像日期回 0 */
function dayNum(s: string): number {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  if (!m) return 0;
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
}

/** 两边取「晚的那天」；一边没有就取另一边 */
const laterDay = (a: string | null, b: string | null): string | null => {
  if (!a) return b;
  if (!b) return a;
  return dayNum(a) >= dayNum(b) ? a : b;
};

/** 本地日期 YYYY-MM-DD（和 learnEvents 的 dayKey 同一算法；测试传固定 now 用） */
function dayKeyOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 一串日期里，从 anchor（今天或昨天）往回连续数有多少天（照 learnEvents streakDays 的走法） */
function streakFromDays(days: Set<string>, now: number): number {
  let cursor = now;
  if (!days.has(dayKeyOf(cursor))) cursor -= DAY_MS;
  let n = 0;
  for (let i = 0; i < 3660; i += 1) {
    if (!days.has(dayKeyOf(cursor))) break;
    n += 1;
    cursor -= DAY_MS;
  }
  return n;
}

/** 事件像不像一条学习记录（t 是文字、at 是数字就行，明细字段各管各的） */
const isEvent = (v: unknown): v is LearnEvent => isObj(v) && typeof v.t === 'string' && typeof v.at === 'number';

/* ───────────── 每个键的合并在自己的小函数里 ───────────── */

/** 学习记录：整条去重（类型@时间）取并集，按时间排，超过上限留新的 */
export function mergeLearnlog(mine: string, theirs: string): string {
  const seen = new Set<string>();
  const out: LearnEvent[] = [];
  for (const e of [...arr(parseVal(mine)), ...arr(parseVal(theirs))]) {
    if (!isEvent(e)) continue;
    const k = `${e.t}@${e.at}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  out.sort((a, b) => a.at - b.at);
  return JSON.stringify(out.slice(-LEARN_LOG_MAX));
}

/** 宠物存档里逐个取大的计数器 */
interface PetCounters {
  quizOk: number;
  quizDone: number;
  buildOk: number;
  buildFail: number;
  runCount: number;
  ownRuns: number;
  flashCount: number;
  flashOk: number;
  gamesPlayed: number;
  gamesWon: number;
  tasksSubmitted: number;
  visitTotal: number;
  visitStreak: number;
  visitBestStreak: number;
  quizStreak: number;
}

const PET_COUNTER_KEYS: readonly (keyof PetCounters)[] = [
  'quizOk',
  'quizDone',
  'buildOk',
  'buildFail',
  'runCount',
  'ownRuns',
  'flashCount',
  'flashOk',
  'gamesPlayed',
  'gamesWon',
  'tasksSubmitted',
  'visitTotal',
  'visitStreak',
  'visitBestStreak',
  'quizStreak',
];

/** 用合并后的学习记录重算一遍：宠物补发用的那套折算（照 pet/state.ts 的 initFromLog） */
export function countersFromLog(log: LearnEvent[], now: number): { counters: PetCounters; xpFromLog: number } {
  const stats = learnStats(log, now);
  const gamesPlayed = Object.values(stats.games).reduce((s, g) => s + g.played, 0);
  const gamesWon = Object.values(stats.games).reduce((s, g) => s + g.win, 0);
  const counters: PetCounters = {
    quizOk: stats.quizOk,
    quizDone: stats.quizDone,
    buildOk: stats.buildOk,
    buildFail: stats.buildFail,
    runCount: stats.runCount,
    ownRuns: max(0, stats.runCount - stats.examplesRun.length),
    flashCount: stats.flashCount,
    flashOk: stats.flashOk,
    gamesPlayed,
    gamesWon,
    tasksSubmitted: stats.tasksSubmitted.length,
    visitTotal: stats.activeDays,
    visitStreak: streakFromDays(new Set(log.filter((e) => e.t === 'app-open').map((e) => dayKeyOf(e.at))), now),
    visitBestStreak: 0,
    quizStreak: stats.streakDays,
  };
  const xpFromLog = catchUpXp({
    ...counters,
    examplesRunCount: stats.examplesRun.length,
    level: 1,
    seenExamples: stats.examplesRun,
  });
  return { counters, xpFromLog };
}

/** 芯芯存档：经验 / 计数器逐个取大（再用合并后的记录折算一遍托底）、seenExamples 并集、成就并集取早、日期取晚 */
export function mergePet(mine: string, theirs: string, logText: string, now: number): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine; // 一边坏了就整份用另一边（像它自己读档的自愈）
  if (!isObj(b)) return mine;
  const log = arr(parseVal(logText)).filter(isEvent);
  const fromLog = countersFromLog(log, now);

  const out: AnyObj = { ...a };
  for (const k of PET_COUNTER_KEYS) {
    out[k] = max(cnt(a[k]), cnt(b[k]), cnt(fromLog.counters[k]));
  }
  // 例程编号：并集（本机的在前，存档里新的接上），最多留 EXAMPLES_MAX 个
  const seen = new Set<string>();
  const examples: string[] = [];
  for (const x of [...arr(a.seenExamples), ...arr(b.seenExamples)]) {
    if (typeof x !== 'string' || seen.has(x)) continue;
    seen.add(x);
    examples.push(x);
  }
  out.seenExamples = examples.slice(-EXAMPLES_MAX);
  // 连对天数不能比总数 / 最好成绩还大
  out.visitBestStreak = max(cnt(out.visitBestStreak), cnt(out.visitStreak));
  out.visitStreak = Math.min(cnt(out.visitStreak), cnt(out.visitBestStreak), cnt(out.visitTotal));
  // 上次来访 / 上次答对的日子：取晚的（连着的天数接着两头里靠今天的那头算）
  out.dailyDay = laterDay(str(a.dailyDay) || null, str(b.dailyDay) || null);
  out.quizOkDay = laterDay(str(a.quizOkDay) || null, str(b.quizOkDay) || null);
  // 成就：并集，都有的取早的达成时刻
  const ach: Record<string, number> = {};
  const achA = isObj(a.achievements) ? a.achievements : {};
  const achB = isObj(b.achievements) ? b.achievements : {};
  for (const [id, at] of Object.entries(achA)) ach[id] = num(at);
  for (const [id, at] of Object.entries(achB)) ach[id] = id in ach ? Math.min(ach[id], num(at)) : num(at);
  out.achievements = ach;
  // 经验：两边的大者，再和「用合并后的记录折算」比一次（明细并起来往往比任何一边都多）
  const xp = max(Math.floor(num(a.xp)), Math.floor(num(b.xp)), Math.floor(fromLog.xpFromLog));
  out.xp = max(0, xp);
  // 小惊喜开关是本机的偏好，留 a 的（out 里已经带着）
  return JSON.stringify(out);
}

/** 每日一题：做过的题按编号并集（对过就算对、时间取早），连对取大、上次答对取晚 */
export function mergeQuiz(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  const doneA = isObj(a.done) ? a.done : {};
  const doneB = isObj(b.done) ? b.done : {};
  const done: AnyObj = {};
  for (const [id, rec] of Object.entries(doneA)) {
    if (isObj(rec)) done[id] = { at: num(rec.at), ok: rec.ok === true };
  }
  for (const [id, rec] of Object.entries(doneB)) {
    if (!isObj(rec)) continue;
    const prev = done[id];
    done[id] = isObj(prev)
      ? { at: Math.min(num(prev.at), num(rec.at)), ok: prev.ok === true || rec.ok === true }
      : { at: num(rec.at), ok: rec.ok === true };
  }
  return JSON.stringify({ done, streak: max(cnt(a.streak), cnt(b.streak)), lastOkDay: laterDay(str(a.lastOkDay) || null, str(b.lastOkDay) || null) });
}

/** 按 id 把两边的条目并成一份（本机的在前，存档里新的接上） */
function unionById(listA: unknown, listB: unknown): unknown[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const item of [...arr(listA), ...arr(listB)]) {
    const id = isObj(item) ? str(item.id) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}

/** 一串文字去重取并集（本机的在前，存档里新的接上） */
function unionStrings(listA: unknown, listB: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...arr(listA), ...arr(listB)]) {
    if (typeof item !== 'string' || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** 老师的题库：题目按编号并集；标题留本机的 */
export function mergeBank(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  return JSON.stringify({ kind: 'sncc-bank', version: 1, title: str(a.title), questions: unionById(a.questions, b.questions) });
}

/** 自建例程：按编号并集；并起来超过本机存得下的大小就留新做的这份（mine） */
export function mergeExamples(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  const merged = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: unionById(a.examples, b.examples) });
  return merged.length > EXAMPLES_BYTES_LIMIT ? mine : merged;
}

/** 曲库：曲子按编号并集（超量留前 SHELF_MAX 首），正在编辑的还指本机那首 */
export function mergeSongs(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  const songs = unionById(a.songs, b.songs).slice(0, SHELF_MAX);
  const ids = new Set(songs.map((s) => (isObj(s) ? str(s.id) : '')));
  const current = ids.has(str(a.currentId)) ? str(a.currentId) : (isObj(songs[0]) ? str((songs[0] as AnyObj).id) : null);
  return JSON.stringify({ songs, currentId: current });
}

/** 电路找茬：最高分取大、过过的关卡并集、局数取大 */
export function mergeSpot(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  return JSON.stringify({
    best: max(cnt(a.best), cnt(b.best)),
    clearedIds: unionStrings(a.clearedIds, b.clearedIds),
    runs: max(cnt(a.runs), cnt(b.runs)),
  });
}

/** 趣味里程碑：并集，都有的取早的达成时刻 */
export function mergeMilestones(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  const out: AnyObj = {};
  for (const [id, at] of Object.entries(a)) out[id] = num(at);
  for (const [id, at] of Object.entries(b)) out[id] = id in out ? Math.min(out[id] as number, num(at)) : num(at);
  return JSON.stringify(out);
}

/** 你画我猜：最佳一轮取大；画到一半的那轮是本机的事，留本机的 */
export function mergeDraw(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  return JSON.stringify({ ...a, best: max(cnt(a.best), cnt(b.best)) });
}

/** 任务卡的要求清单：每个任务的每个勾选位，勾过就算勾过（取或） */
export function mergeTasks(mine: string, theirs: string): string {
  const a = parseVal(mine);
  const b = parseVal(theirs);
  if (!isObj(a)) return isObj(b) ? theirs : mine;
  if (!isObj(b)) return mine;
  const out: AnyObj = {};
  for (const [id, list] of Object.entries(a)) {
    if (Array.isArray(list) && list.every((x) => typeof x === 'boolean')) out[id] = [...list];
  }
  for (const [id, list] of Object.entries(b)) {
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'boolean')) continue;
    const prev = out[id];
    out[id] = Array.isArray(prev) ? list.map((x, i) => x === true || prev[i] === true) : [...list];
  }
  return JSON.stringify(out);
}

/* ───────────── 名字 / 班级：不一样就让学生挑 ───────────── */

export interface MergeConflict {
  /** 哪个键（sncc.student.v1 / sncc.report.identity.v1） */
  key: string;
  /** 键里的字段（name / className / student） */
  field: string;
  /** 给学生看的叫法 */
  label: string;
  mine: string;
  theirs: string;
}

/**
 * 「名字 / 班级」键的合并：逐个字段比。
 * 一边空着就补上另一边的；都填了且不一样 = 冲突（先留本机的，让学生在界面里挑）。
 */
function identityMerge(a: string, b: string, key: string, labels: Array<[string, string]>, conflicts: MergeConflict[]): string {
  const oa = parseVal(a);
  const ob = parseVal(b);
  const va = isObj(oa) ? oa : {};
  const vb = isObj(ob) ? ob : {};
  const out: AnyObj = { ...va };
  for (const [field, label] of labels) {
    const fa = str(va[field]).trim();
    const fb = str(vb[field]).trim();
    if (!fa && fb) out[field] = fb; // 本机没填，存档里有：补上
    else if (fa && fb && fa !== fb) conflicts.push({ key, field, label, mine: fa, theirs: fb });
  }
  return JSON.stringify(out);
}

/** 学生在界面里挑完之后，把选择落进合并结果（另一个字段不动） */
export function applyConflictChoice(merged: Record<string, string>, c: MergeConflict, pick: 'mine' | 'theirs'): void {
  const cur = parseVal(merged[c.key]);
  const base: AnyObj = isObj(cur) ? { ...cur } : {};
  base[c.field] = pick === 'mine' ? c.mine : c.theirs;
  merged[c.key] = JSON.stringify(base);
}

/* ───────────── 总入口 ───────────── */

export interface MergeResult {
  /** 合并完的全部 sncc.* 键值（写回本机存储、也写回存档的就是它） */
  merged: Record<string, string>;
  /** 要学生拿主意的冲突（名字 / 班级两边不一样）；用 applyConflictChoice 落选择 */
  conflicts: MergeConflict[];
}

/**
 * 合并两份键值。mine = 本机现在的，theirs = 存档里的（都是 localStorage 里的原文）。
 * now 只给测试用（连对天数的「今天」）。
 */
export function mergeKeys(mine: Record<string, string>, theirs: Record<string, string>, now: number = Date.now()): MergeResult {
  const merged: Record<string, string> = {};
  const conflicts: MergeConflict[] = [];
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs)]);
  // 学习记录先合出来（芯芯的经验折算要用它；键的遍历顺序不保证谁先谁后）
  const mergedLog =
    mine[LEARN_KEY] === undefined
      ? theirs[LEARN_KEY]
      : theirs[LEARN_KEY] === undefined || mine[LEARN_KEY] === theirs[LEARN_KEY]
        ? mine[LEARN_KEY]
        : mergeLearnlog(mine[LEARN_KEY], theirs[LEARN_KEY]);
  if (mergedLog !== undefined) merged[LEARN_KEY] = mergedLog;
  // 先把「跟着最后编辑时间走」的当前实验那组定下来：哪边晚用哪边整组
  const mineEdited = num(parseVal(mine[LAST_EDITED_KEY]));
  const theirsEdited = num(parseVal(theirs[LAST_EDITED_KEY]));
  const projectSide = theirsEdited > mineEdited ? theirs : mine;
  for (const key of keys) {
    const m = mine[key];
    const t = theirs[key];
    if (m === undefined) {
      // 本机没有的键：全收存档的（学习记录 / 成就这类都得带过来）
      merged[key] = t;
      continue;
    }
    if (t === undefined) {
      merged[key] = m;
      continue;
    }
    // 芯芯两边一样也要走一遍合并：经验还有一道「按合并后的记录重算」的托底
    if (m === t && key !== PET_KEY) {
      merged[key] = m;
      continue;
    }
    switch (key) {
      case LEARN_KEY:
        merged[key] = mergedLog ?? m; // 上面已经合好了，这里直接用
        break;
      case PET_KEY:
        merged[key] = mergePet(m, t, mergedLog ?? m, now);
        break;
      case QUIZ_KEY:
        merged[key] = mergeQuiz(m, t);
        break;
      case BANK_KEY:
        merged[key] = mergeBank(m, t);
        break;
      case EXAMPLES_KEY:
        merged[key] = mergeExamples(m, t);
        break;
      case SONG_KEY:
        merged[key] = mergeSongs(m, t);
        break;
      case SPOT_KEY:
        merged[key] = mergeSpot(m, t);
        break;
      case MILESTONES_KEY:
        merged[key] = mergeMilestones(m, t);
        break;
      case DRAW_KEY:
        merged[key] = mergeDraw(m, t);
        break;
      case TASKS_KEY:
        merged[key] = mergeTasks(m, t);
        break;
      case STUDENT_KEY:
        merged[key] = identityMerge(m, t, key, [['name', '名字'], ['className', '班级']], conflicts);
        break;
      case IDENTITY_KEY:
        merged[key] = identityMerge(m, t, key, [['student', '名字'], ['className', '班级']], conflicts);
        break;
      default:
        if (PROJECT_GROUP.includes(key)) {
          merged[key] = projectSide[key];
        } else {
          // 本机偏好 + 没见过的键：留本机的
          merged[key] = m;
        }
    }
  }
  return { merged, conflicts };
}

/* ───────────── U 盘模式启动 ───────────── */

/** 有专门合并规矩的数据键。其余的（本机偏好、没见过的键）在 U 盘模式启动时跟存档走，见 portableBootKeys */
const MERGED_DATA_KEYS: ReadonlySet<string> = new Set<string>([
  LEARN_KEY,
  PET_KEY,
  QUIZ_KEY,
  BANK_KEY,
  EXAMPLES_KEY,
  SONG_KEY,
  SPOT_KEY,
  MILESTONES_KEY,
  DRAW_KEY,
  TASKS_KEY,
  STUDENT_KEY,
  IDENTITY_KEY,
  ...PROJECT_GROUP,
]);

/**
 * U 盘模式启动时装档案：本机现有的（mine）和 U 盘里的（theirs）合成一份，装进本机存储的就是它。
 * 数据键照 mergeKeys 合——芯芯、成就、学习记录只会多不会少；本机偏好和没见过的键跟 U 盘走
 * （U 盘模式的窗口就是「U 盘里的那个人」，皮肤、音量是他带着的）；U 盘里没有的键留本机的。
 * 学校电脑重启还原以后本机是空的，结果就是 U 盘那份；在作者家里（正式版和 U 盘版可能共用同一份本机存储）两份都有，
 * 取并集，谁也不丢——12-17 以前是直接盖：U 盘里旧的档案一启动就把这台电脑上更新的芯芯进度冲掉了。
 */
export function portableBootKeys(mine: Record<string, string>, theirs: Record<string, string>, now: number = Date.now()): Record<string, string> {
  const { merged } = mergeKeys(mine, theirs, now);
  for (const key of Object.keys(merged)) {
    if (!MERGED_DATA_KEYS.has(key) && theirs[key] !== undefined) merged[key] = theirs[key];
  }
  return merged;
}
