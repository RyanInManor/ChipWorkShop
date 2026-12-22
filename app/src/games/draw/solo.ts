/**
 * 你画我猜 · 个人模式「看画猜元件」的纯逻辑：出题、选项、计分、回合与存档。
 * 谜底是 packages/circuit 里登记过的元件类型（画的就是元件自己的符号图，画法由界面层管）。
 * 纯 TS 不碰界面，测试直接测。存档在本机存储 sncc.drawguess.v1。
 */
import { PART_DEFS } from '@sncc/circuit';
import { shuffle } from './words';

/** 一轮几题 */
export const SOLO_ROUND_SIZE = 5;
/** 一题满分（答得越早分越高） */
export const SOLO_QUESTION_MAX = 100;
/** 一轮满分 / 过半算赢 */
export const SOLO_ROUND_MAX = SOLO_ROUND_SIZE * SOLO_QUESTION_MAX;

/** 逐笔画完一幅图的目标时长（一笔一笔出现，总共 2~4 秒） */
export const SOLO_DRAW_MS = 3200;
/** 画完之后留给答题的时间；过了就当没猜出来 */
export const SOLO_GRACE_MS = 4000;

/** 可猜的元件类型：电路引擎里登记的全部（名字也从它的定义拿，别处不再维护一份） */
export function soloPool(): Array<{ type: string; name: string }> {
  return Object.keys(PART_DEFS).map((type) => ({ type, name: PART_DEFS[type].name }));
}

/** 抽一轮的题（不重复），抽不满就少几题 */
export function newRoundTypes(rnd: () => number = Math.random): string[] {
  const types = shuffle(Object.keys(PART_DEFS), rnd);
  return types.slice(0, Math.min(SOLO_ROUND_SIZE, types.length));
}

/**
 * 一道题的四个选项：谜底 + 三个陪选。陪选优先从同类元件里挑（电源对地线、数码管一位对四位，
 * 猜起来有比较、有记头），不够再从别的类里补。顺序打乱，谜底位置不定。
 */
export function optionsFor(answer: string, rnd: () => number = Math.random): string[] {
  const all = Object.keys(PART_DEFS);
  const category = PART_DEFS[answer]?.category ?? '';
  const sameKind = shuffle(all.filter((t) => t !== answer && PART_DEFS[t].category === category), rnd);
  const others = shuffle(all.filter((t) => t !== answer && PART_DEFS[t].category !== category), rnd);
  const picks = [...sameKind, ...others].slice(0, Math.min(3, all.length - 1));
  return shuffle([answer, ...picks], rnd);
}

/**
 * 一题的得分：画的过程中答对，越早越高（60~100）；画完了才答对给安慰分 40；
 * 没答上（超时 / 答错）0 分。elapsedMs 是从开始画到按下选项的毫秒数。
 */
export function pointsFor(elapsedMs: number): number {
  if (elapsedMs <= SOLO_DRAW_MS) {
    const left = 1 - Math.max(0, elapsedMs) / SOLO_DRAW_MS;
    return 60 + Math.round(40 * left);
  }
  if (elapsedMs <= SOLO_DRAW_MS + SOLO_GRACE_MS) return 40;
  return 0;
}

/** 一题的作答记录 */
export interface SoloAnswer {
  type: string;
  /** 选了谁（'' = 超时没选） */
  choice: string;
  points: number;
}

/** 一轮的进度（存档里就是这一块） */
export interface SoloRound {
  types: string[];
  idx: number;
  score: number;
  answers: SoloAnswer[];
}

/** 开新一轮 */
export function newRound(rnd: () => number = Math.random): SoloRound {
  return { types: newRoundTypes(rnd), idx: 0, score: 0, answers: [] };
}

/** 记一题、翻到下一题（不改传入的那份） */
export function applyAnswer(round: SoloRound, answer: SoloAnswer): SoloRound {
  return { ...round, idx: round.idx + 1, score: round.score + answer.points, answers: [...round.answers, answer] };
}

/** 这轮答完了吗 */
export function roundFinished(round: SoloRound): boolean {
  return round.idx >= round.types.length;
}

/** 一轮的结果：得分过半算赢 */
export function roundVerdict(round: SoloRound): 'win' | 'lose' {
  return round.score * 2 >= SOLO_ROUND_MAX ? 'win' : 'lose';
}

// ───────────────────────── 存档（sncc.drawguess.v1） ─────────────────────────

export const SOLO_SAVE_KEY = 'sncc.drawguess.v1';

export interface SoloSave {
  v: 1;
  /** 个人模式的最佳一轮 */
  best: number;
  /** 玩到一半的一轮（关掉面板再回来能接着玩） */
  round?: SoloRound;
}

const KNOWN_TYPES = new Set(Object.keys(PART_DEFS));

function saneRound(v: unknown): SoloRound | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Partial<SoloRound>;
  if (!Array.isArray(o.types) || o.types.length === 0 || typeof o.idx !== 'number' || typeof o.score !== 'number' || !Array.isArray(o.answers)) return undefined;
  if (o.idx < 0 || o.idx > o.types.length || o.types.some((t) => typeof t !== 'string' || !KNOWN_TYPES.has(t))) return undefined;
  return { types: o.types.filter((t) => typeof t === 'string'), idx: o.idx, score: o.score, answers: o.answers.filter((a) => !!a && typeof a.type === 'string') };
}

/** 读存档；缺的坏的都当没有，绝不往外抛 */
export function loadSolo(): SoloSave {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SOLO_SAVE_KEY) ?? '');
    if (!raw || typeof raw !== 'object') return { v: 1, best: 0 };
    const o = raw as Partial<SoloSave>;
    return { v: 1, best: typeof o.best === 'number' && o.best > 0 ? o.best : 0, round: saneRound(o.round) };
  } catch {
    return { v: 1, best: 0 };
  }
}

/** 写存档；写不进去就算了（这一局照玩，只是不留进度） */
export function saveSolo(s: SoloSave): void {
  try {
    localStorage.setItem(SOLO_SAVE_KEY, JSON.stringify(s));
  } catch {
    /* 本机存储满了之类：界面不受影响 */
  }
}
