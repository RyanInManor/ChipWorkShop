/**
 * 芯片养成 · 存档与事件引擎（纯 TS，不碰界面；测试直接测）。
 *
 * 存档在本机存储 sncc.pet.v1。经验「事件来了就加」——不从整份学习记录重算：
 * 学习记录有 3000 条上限、还可能被学生清掉，宠物不能跟着缩水。
 * 只在第一次启用时做一次性补发：把 learnStats() 的累计数按同一张经验表折算成起始经验，
 * 已经够格的成就也当场记成「已解锁」（不冒卡片、不响音效——那是以前做成的，不是现在的新鲜事）。
 *
 * 界面要 reacts 化的数据（等级、经验、成就列表）走 subscribePet / petSnapshot；
 * 惊喜卡片是引擎排队的（petCards / dismissCard / subscribeCards），PetOverlay 一个一个往外放。
 */
import { dayKey, learnLog, learnStats, subscribeLearn, type LearnEvent } from '../home/learnEvents';
import { play } from '../sfx';
import { ACHIEVEMENTS, type AchvCounters } from './achievements';
import { LEVEL_XP, levelFromXp, STAGES, xpForEvent, XP, type XpContext } from './rules';

const KEY = 'sncc.pet.v1';
/** seenExamples 最多记多少个例程编号（够用又不让存档无限长） */
const EXAMPLES_MAX = 100;
/** 卡片队列上限：一转眼解锁一大串时后面的先略掉（每个要停 3 秒，别让学生等太久） */
const CARDS_MAX = 8;

export interface PetState {
  v: 1;
  xp: number;
  /** 跑起来过的例程编号（去重，旧的先丢） */
  seenExamples: string[];
  quizOk: number;
  quizDone: number;
  buildOk: number;
  buildFail: number;
  runCount: number;
  /** 跑自己的工程（不带例程编号）的次数 */
  ownRuns: number;
  flashCount: number;
  flashOk: number;
  gamesPlayed: number;
  gamesWon: number;
  tasksSubmitted: number;
  /** 来过的天数（每天第一次打开算一天） */
  visitTotal: number;
  /** 连续来访天数 */
  visitStreak: number;
  /** 来访最长连了多少天（断了不清零，留着看历史最好成绩） */
  visitBestStreak: number;
  /** 上次领「每日来访」经验的本地日期 YYYY-MM-DD；null = 从没领过 */
  dailyDay: string | null;
  /** 上次答对题的日期（连对天数用） */
  quizOkDay: string | null;
  /** 连着答对题的天数 */
  quizStreak: number;
  /** 已解锁成就：id -> 达成时刻 */
  achievements: Record<string, number>;
  /** 小惊喜（卡片 + 音效）开不开 */
  surpriseOn: boolean;
}

/** 惊喜卡片（成就解锁 / 升级进化） */
export interface PetCard {
  uid: number;
  kind: 'achv' | 'level';
  /** 成就 id 或 'level' */
  id: string;
  title: string;
  desc: string;
  at: number;
}

const DAY_MS = 86400000;
/** 本地日期的前一天（中国没有夏令时，直接减一天够用） */
const prevDay = (at: number): string => dayKey(at - DAY_MS);

function freshState(): PetState {
  return {
    v: 1,
    xp: 0,
    seenExamples: [],
    quizOk: 0,
    quizDone: 0,
    buildOk: 0,
    buildFail: 0,
    runCount: 0,
    ownRuns: 0,
    flashCount: 0,
    flashOk: 0,
    gamesPlayed: 0,
    gamesWon: 0,
    tasksSubmitted: 0,
    visitTotal: 0,
    visitStreak: 0,
    visitBestStreak: 0,
    dailyDay: null,
    quizOkDay: null,
    quizStreak: 0,
    achievements: {},
    surpriseOn: true,
  };
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 读档；坏了或缺字段就当没启用过（走补发，自愈） */
function loadRaw(): PetState | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = raw as Record<string, unknown>;
    if (o.v !== 1 || !isNum(o.xp) || typeof o.achievements !== 'object' || o.achievements === null || Array.isArray(o.achievements)) return null;
    const s = freshState();
    const num = (k: keyof PetState): number => (isNum(o[k]) ? (o[k] as number) : (s[k] as number));
    s.xp = Math.max(0, Math.floor(num('xp')));
    s.quizOk = num('quizOk');
    s.quizDone = num('quizDone');
    s.buildOk = num('buildOk');
    s.buildFail = num('buildFail');
    s.runCount = num('runCount');
    s.ownRuns = num('ownRuns');
    s.flashCount = num('flashCount');
    s.flashOk = num('flashOk');
    s.gamesPlayed = num('gamesPlayed');
    s.gamesWon = num('gamesWon');
    s.tasksSubmitted = num('tasksSubmitted');
    s.visitTotal = num('visitTotal');
    s.visitStreak = num('visitStreak');
    s.visitBestStreak = num('visitBestStreak');
    s.quizStreak = num('quizStreak');
    if (typeof o.dailyDay === 'string') s.dailyDay = o.dailyDay;
    if (typeof o.quizOkDay === 'string') s.quizOkDay = o.quizOkDay;
    if (Array.isArray(o.seenExamples)) s.seenExamples = o.seenExamples.filter((x): x is string => typeof x === 'string').slice(-EXAMPLES_MAX);
    s.achievements = o.achievements as Record<string, number>;
    if (typeof o.surpriseOn === 'boolean') s.surpriseOn = o.surpriseOn;
    return s;
  } catch {
    return null;
  }
}

function save(s: PetState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 存不下就留在内存里，这次会话里宠物照常活着
  }
}

/* ───────────── 存档与通知（React 用 useSyncExternalStore 订阅） ───────────── */

let state: PetState | null = null;
const petListeners = new Set<() => void>();

/** 现在的存档（没有就建：第一次启用 → 补发）。React 的 getSnapshot 用它 */
export function petSnapshot(): PetState {
  if (!state) initFromLog();
  return state!;
}

function commit(next: PetState): void {
  state = next;
  save(next);
  for (const cb of [...petListeners]) {
    try {
      cb();
    } catch {
      // 界面听的人出错不怪引擎
    }
  }
}

/** 存档变了就叫我一次（PetMini / 面板的宠物跟着动） */
export function subscribePet(cb: () => void): () => void {
  petListeners.add(cb);
  return () => {
    petListeners.delete(cb);
  };
}

/* ───────────── 惊喜卡片队列 ───────────── */

let cardSeq = 0;
let cards: PetCard[] = [];
const cardListeners = new Set<() => void>();

function pushCard(c: Omit<PetCard, 'uid'>): void {
  cardSeq += 1;
  cards = [...cards, { ...c, uid: cardSeq }].slice(-CARDS_MAX);
  for (const cb of [...cardListeners]) {
    try {
      cb();
    } catch {
      // 同上
    }
  }
}

/** 现在排着队的卡片（第一张是正在/马上要出的） */
export function petCards(): PetCard[] {
  return cards;
}

/** 看完了（PetOverlay 放完一张叫一次），下一张顶上来 */
export function dismissCard(uid: number): void {
  if (!cards.some((c) => c.uid === uid)) return;
  cards = cards.filter((c) => c.uid !== uid);
  for (const cb of [...cardListeners]) {
    try {
      cb();
    } catch {
      // 同上
    }
  }
}

/** 卡片队列变了叫我一次（PetOverlay 用） */
export function subscribeCards(cb: () => void): () => void {
  cardListeners.add(cb);
  return () => {
    cardListeners.delete(cb);
  };
}

/* ───────────── 计数快照 → 成就判断 ───────────── */

function counters(s: PetState): AchvCounters {
  return {
    quizOk: s.quizOk,
    quizDone: s.quizDone,
    buildOk: s.buildOk,
    buildFail: s.buildFail,
    runCount: s.runCount,
    ownRuns: s.ownRuns,
    flashOk: s.flashOk,
    examplesRunCount: s.seenExamples.length,
    gamesPlayed: s.gamesPlayed,
    gamesWon: s.gamesWon,
    tasksSubmitted: s.tasksSubmitted,
    visitTotal: s.visitTotal,
    visitStreak: s.visitStreak,
    quizStreak: s.quizStreak,
    level: levelFromXp(s.xp),
    seenExamples: s.seenExamples,
  };
}

/** 新解锁的成就。quiet = 只记账不冒卡片不响（补发时用）；返回这轮解锁的成就 */
function checkAchievements(s: PetState, at: number, quiet: boolean): AchvDefUnlocked[] {
  const c = counters(s);
  const got: AchvDefUnlocked[] = [];
  for (const a of ACHIEVEMENTS) {
    if (s.achievements[a.id] !== undefined) continue;
    let ok = false;
    try {
      ok = a.check(c);
    } catch {
      ok = false;
    }
    if (!ok) continue;
    s.achievements[a.id] = at;
    got.push(a);
  }
  if (got.length && !quiet && s.surpriseOn) {
    for (const a of got) {
      pushCard({ kind: 'achv', id: a.id, title: a.title, desc: a.desc, at });
      play('quiz-ok');
    }
  }
  return got;
}

interface AchvDefUnlocked {
  id: string;
  title: string;
  desc: string;
}

/* ───────────── 事件处理 ───────────── */

function handleEvent(ev: LearnEvent): void {
  const cur = petSnapshot();
  const next: PetState = { ...cur, achievements: { ...cur.achievements } };
  const ctx: XpContext = { seenExamples: cur.seenExamples, dailyDay: cur.dailyDay };
  let xp = cur.xp + xpForEvent(ev, ctx);

  switch (ev.t) {
    case 'app-open': {
      const today = dayKey(ev.at);
      if (cur.dailyDay !== today) {
        // 新的一天第一次来：来访天数 +1，连着来的把 streak 续上
        next.visitTotal = cur.visitTotal + 1;
        next.visitStreak = cur.dailyDay === prevDay(ev.at) ? cur.visitStreak + 1 : 1;
        next.visitBestStreak = Math.max(cur.visitBestStreak, next.visitStreak);
        next.dailyDay = today;
      }
      break;
    }
    case 'quiz': {
      next.quizDone = cur.quizDone + 1;
      if (ev.ok) {
        next.quizOk = cur.quizOk + 1;
        const today = dayKey(ev.at);
        if (cur.quizOkDay !== today) {
          next.quizStreak = cur.quizOkDay === prevDay(ev.at) ? cur.quizStreak + 1 : 1;
          next.quizOkDay = today;
        }
      }
      break;
    }
    case 'build':
      if (ev.ok) next.buildOk = cur.buildOk + 1;
      else next.buildFail = cur.buildFail + 1;
      break;
    case 'run': {
      next.runCount = cur.runCount + 1;
      if (ev.example) {
        if (!cur.seenExamples.includes(ev.example)) {
          next.seenExamples = [...cur.seenExamples, ev.example].slice(-EXAMPLES_MAX);
        }
      } else {
        next.ownRuns = cur.ownRuns + 1;
      }
      break;
    }
    case 'flash':
      next.flashCount = cur.flashCount + 1;
      if (ev.ok) next.flashOk = cur.flashOk + 1;
      break;
    case 'game':
      next.gamesPlayed = cur.gamesPlayed + 1;
      if (ev.result === 'win') next.gamesWon = cur.gamesWon + 1;
      break;
    case 'task':
      if (ev.phase === 'submit') next.tasksSubmitted = cur.tasksSubmitted + 1;
      break;
    case 'example-open':
    default:
      break;
  }

  next.xp = Math.max(0, Math.floor(xp));
  const before = levelFromXp(cur.xp);
  const after = levelFromXp(next.xp);

  const unlocked = checkAchievements(next, ev.at, false);
  if (after > before && next.surpriseOn) {
    // 升级 / 进化：卡片 + 一声上行音；宠物本体的撒光动画由 PetMini / 面板自己看等级变化来放
    pushCard({ kind: 'level', id: 'level', title: STAGES[after - 1].name, desc: `长到了 ${after} 级！${STAGES[after - 1].blurb}`, at: ev.at });
    play('success');
  }

  commit(next);
}

/* ───────────── 第一次启用：一次性补发 ───────────── */

/** 照同一张经验表，把学习记录里的累计数折算成起始经验 */
export function catchUpXp(c: AchvCounters): number {
  const nonWinGames = Math.max(0, c.gamesPlayed - c.gamesWon);
  return (
    c.quizOk * XP.quizOk +
    c.buildOk * XP.buildOk +
    c.flashOk * XP.flashOk +
    c.examplesRunCount * XP.runFirst +
    Math.max(0, c.runCount - c.examplesRunCount) * XP.runAgain +
    c.gamesWon * XP.gameWin +
    // 记录里分不清「输」和「不分输赢」，补发时一律按玩完算（8），宁可少给不夸大
    nonWinGames * XP.gameDone +
    c.tasksSubmitted * XP.taskSubmit +
    c.visitTotal * XP.appOpenDaily
  );
}

function initFromLog(): void {
  const loaded = loadRaw();
  if (loaded) {
    state = loaded;
    return;
  }
  const s = freshState();
  const stats = learnStats();
  const now = Date.now();
  // 有记录的日子都算来过；把每天的日期集合摸一遍算「连续来访」（一次性的事，翻一遍记录不心疼）
  const days = new Set<string>(learnLog().map((e) => dayKey(e.at)));
  const today = dayKey(now);
  s.visitTotal = stats.activeDays;
  let cursor = days.has(today) ? now : now - DAY_MS;
  for (let i = 0; i < 3660; i += 1) {
    if (!days.has(dayKey(cursor))) break;
    s.visitStreak += 1;
    cursor -= DAY_MS;
  }
  s.visitBestStreak = s.visitStreak;
  s.dailyDay = days.has(today) ? today : null;
  s.quizOk = stats.quizOk;
  s.quizDone = stats.quizDone;
  s.buildOk = stats.buildOk;
  s.buildFail = stats.buildFail;
  s.runCount = stats.runCount;
  s.flashCount = stats.flashCount;
  s.flashOk = stats.flashOk;
  s.seenExamples = stats.examplesRun.slice(-EXAMPLES_MAX);
  for (const g of Object.values(stats.games)) {
    s.gamesPlayed += g.played;
    s.gamesWon += g.win;
  }
  s.tasksSubmitted = stats.tasksSubmitted.length;
  s.quizStreak = stats.streakDays;
  s.quizOkDay = stats.todayOk ? today : null;
  s.xp = catchUpXp({
    quizOk: s.quizOk,
    quizDone: s.quizDone,
    buildOk: s.buildOk,
    buildFail: s.buildFail,
    runCount: s.runCount,
    ownRuns: Math.max(0, s.runCount - s.seenExamples.length),
    flashOk: s.flashOk,
    examplesRunCount: s.seenExamples.length,
    gamesPlayed: s.gamesPlayed,
    gamesWon: s.gamesWon,
    tasksSubmitted: s.tasksSubmitted,
    visitTotal: s.visitTotal,
    visitStreak: s.visitStreak,
    quizStreak: s.quizStreak,
    level: 1,
    seenExamples: s.seenExamples,
  });
  // 以前就够格的成就：当场记成已解锁，不冒卡片不响
  checkAchievements(s, now, true);
  commit(s);
}

/* ───────────── 引擎：听学习事件 ───────────── */

let engineOn = false;

/** 把引擎接上（幂等）：开始听学习事件。PetMini / PetOverlay / 面板 / petBadge 都会叫它 */
export function ensurePetEngine(): void {
  if (engineOn) return;
  engineOn = true;
  petSnapshot(); // 建档 / 补发，赶在任何事件之前
  subscribeLearn(handleEvent);
}

/* ───────────── 对外的小 getter ───────────── */

/** 现在几级（1~6） */
export function petLevel(): number {
  ensurePetEngine();
  return levelFromXp(petSnapshot().xp);
}

/** 登记文件角标用的：「3 级」 */
export function petBadge(): string {
  ensurePetEngine();
  return `${levelFromXp(petSnapshot().xp)} 级`;
}

/** 面板开关：小惊喜（卡片 + 音效）开 / 关 */
export function setSurpriseOn(on: boolean): void {
  const cur = petSnapshot();
  if (cur.surpriseOn === on) return;
  commit({ ...cur, surpriseOn: on });
}

/** 测试用：清内存态（存档由测试自己 stub 的 localStorage 管） */
export function __petTestReset(): void {
  state = null;
  cards = [];
  engineOn = false;
}

/** 升级曲线给界面画刻度用（6 级的累计经验门槛） */
export const LEVEL_THRESHOLDS = LEVEL_XP;
