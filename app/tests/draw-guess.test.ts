/**
 * 你画我猜（draw-guess）的纯逻辑测试：词库、个人模式的出题/计分/存档、同屏轮流的轮换记分，
 * 外加每日哲理的数量和元件哲理的覆盖（PART_PHILOSOPHY 要盖住 packages/circuit 里登记的全部元件）。
 * 界面组件照规矩不走这套，由无头截图验。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PART_DEFS } from '@sncc/circuit';
import { DRAW_WORDS, TIER_NAME, TIER_POINTS, buildWordQueue, shuffle, tierOf, type WordTier } from '../src/games/draw/words';
import {
  SOLO_DRAW_MS,
  SOLO_GRACE_MS,
  SOLO_ROUND_MAX,
  SOLO_ROUND_SIZE,
  SOLO_SAVE_KEY,
  applyAnswer,
  loadSolo,
  newRound,
  newRoundTypes,
  optionsFor,
  pointsFor,
  roundFinished,
  roundVerdict,
  saveSolo,
  soloPool,
} from '../src/games/draw/solo';
import {
  TEAM_MAX,
  TEAM_MIN,
  createTeamGame,
  currentRoundNo,
  currentTeam,
  currentWord,
  finishTurn,
  gameFinished,
  scoreboard,
  totalTurns,
  winners,
  wordPoints,
} from '../src/games/draw/team';
import { PART_PHILOSOPHY, PHILOSOPHY, dailyPhilosophy, partPhilosophy } from '../src/philosophy/philosophy';

/** 固定种子：测试要的是可复现的“随机” */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 假的本机存储（测试环境是 node，没有真的） */
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('你画我猜 · 词库', () => {
  it('至少 60 个词，三档都有货，档名和分值齐全', () => {
    expect(DRAW_WORDS.length).toBeGreaterThanOrEqual(60);
    const tiers: WordTier[] = ['easy', 'mid', 'abstract'];
    for (const t of tiers) {
      expect(DRAW_WORDS.filter((w) => w.tier === t).length).toBeGreaterThanOrEqual(15);
      expect(TIER_NAME[t]).toBeTruthy();
      expect(TIER_POINTS[t]).toBeGreaterThan(0);
    }
    // 词不重复
    const set = new Set(DRAW_WORDS.map((w) => w.word));
    expect(set.size).toBe(DRAW_WORDS.length);
  });

  it('抽词堆：按档位过滤、一条不少、洗过牌', () => {
    const all = buildWordQueue(undefined, seeded(7));
    expect(all).toHaveLength(DRAW_WORDS.length);
    expect(new Set(all).size).toBe(DRAW_WORDS.length);
    const easy = buildWordQueue('easy', seeded(7));
    expect(easy).toHaveLength(DRAW_WORDS.filter((w) => w.tier === 'easy').length);
    for (const w of easy) expect(tierOf(w)).toBe('easy');
    // 不在词库里的词按中等算
    expect(tierOf('不存在的词')).toBe('mid');
  });

  it('洗牌不改原数组', () => {
    const src = [1, 2, 3, 4, 5];
    const out = shuffle(src, seeded(3));
    expect(src).toEqual([1, 2, 3, 4, 5]);
    expect(out.slice().sort((a, b) => a - b)).toEqual(src);
  });
});

describe('你画我猜 · 个人模式', () => {
  it('题池 = packages/circuit 登记的全部元件，都有名字', () => {
    const pool = soloPool();
    expect(pool.map((p) => p.type).sort()).toEqual(Object.keys(PART_DEFS).sort());
    for (const p of pool) expect(p.name).toBeTruthy();
  });

  it('一轮抽 5 个不重复的元件', () => {
    const types = newRoundTypes(seeded(11));
    expect(types).toHaveLength(SOLO_ROUND_SIZE);
    expect(new Set(types).size).toBe(SOLO_ROUND_SIZE);
    for (const t of types) expect(PART_DEFS[t]).toBeTruthy();
  });

  it('四个选项：含谜底、不重复、顺序打乱；同类元件优先当陪选', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const opts = optionsFor('led', seeded(seed));
      expect(opts).toHaveLength(4);
      expect(new Set(opts).size).toBe(4);
      expect(opts).toContain('led');
    }
    // 电源的陪选优先同类（vcc 的同类里只有 gnd，也会被选进来）
    const opts = optionsFor('vcc', seeded(5));
    expect(opts).toContain('gnd');
  });

  it('计分：画的过程中越早越高（100→60），画完 40，超时 0', () => {
    expect(pointsFor(0)).toBe(100);
    expect(pointsFor(SOLO_DRAW_MS / 2)).toBe(80);
    expect(pointsFor(SOLO_DRAW_MS)).toBe(60);
    expect(pointsFor(SOLO_DRAW_MS + 1)).toBe(40);
    expect(pointsFor(SOLO_DRAW_MS + SOLO_GRACE_MS)).toBe(40);
    expect(pointsFor(SOLO_DRAW_MS + SOLO_GRACE_MS + 1)).toBe(0);
  });

  it('记答案、翻题、答完判赢（得分过半）', () => {
    let round = newRound(seeded(13));
    expect(roundFinished(round)).toBe(false);
    for (let i = 0; i < SOLO_ROUND_SIZE; i += 1) {
      round = applyAnswer(round, { type: round.types[i], choice: round.types[i], points: 100 });
    }
    expect(round.score).toBe(SOLO_ROUND_MAX);
    expect(roundFinished(round)).toBe(true);
    expect(roundVerdict(round)).toBe('win');
    // 250 分整 = 过半，算赢；249 算输
    const half = applyAnswer(newRound(seeded(13)), { type: 'led', choice: 'led', points: 250 });
    expect(roundVerdict({ ...half, idx: SOLO_ROUND_SIZE })).toBe('win');
    const less = applyAnswer(newRound(seeded(13)), { type: 'led', choice: 'led', points: 249 });
    expect(roundVerdict({ ...less, idx: SOLO_ROUND_SIZE })).toBe('lose');
  });

  it('存档：存了能读回来；坏数据、没存过都不炸', () => {
    const round = newRound(seeded(17));
    saveSolo({ v: 1, best: 320, round });
    const loaded = loadSolo();
    expect(loaded).toEqual({ v: 1, best: 320, round });
    // 没存过
    store.delete(SOLO_SAVE_KEY);
    expect(loadSolo()).toEqual({ v: 1, best: 0 });
    // 坏 JSON
    store.set(SOLO_SAVE_KEY, '{not json');
    expect(loadSolo()).toEqual({ v: 1, best: 0 });
    // 进度里混着不认识的元件类型：整段进度不要，best 留着
    store.set(SOLO_SAVE_KEY, JSON.stringify({ v: 1, best: 99, round: { types: ['led', 'no-such-part'], idx: 1, score: 0, answers: [] } }));
    expect(loadSolo().round).toBeUndefined();
    expect(loadSolo().best).toBe(99);
  });
});

describe('你画我猜 · 同屏轮流', () => {
  it('常量：2~4 队', () => {
    expect(TEAM_MIN).toBe(2);
    expect(TEAM_MAX).toBe(4);
  });

  it('轮换：按队出场，画完一圈回到第一队，轮次往前走', () => {
    const g = createTeamGame(['红队', '蓝队', '绿队'], 2, ['电阻', 'LED', '单片机', '中断', '串口', '蜂鸣器']);
    expect(totalTurns(g)).toBe(6);
    expect(gameFinished(g)).toBe(false);
    expect(currentTeam(g)).toBe(0);
    expect(currentRoundNo(g)).toBe(0);
    expect(currentWord(g)).toBe('电阻');
    const afterFirst = finishTurn(g, wordPoints('电阻'));
    expect(afterFirst.scores).toEqual([1, 0, 0]);
    expect(currentTeam(afterFirst)).toBe(1);
    expect(currentRoundNo(afterFirst)).toBe(0);
    const afterLap = finishTurn(finishTurn(afterFirst, 0), 3);
    expect(currentTeam(afterLap)).toBe(0);
    expect(currentRoundNo(afterLap)).toBe(1);
    expect(afterLap.scores).toEqual([1, 0, 3]);
    expect(gameFinished(afterLap)).toBe(false);
    const done = finishTurn(finishTurn(finishTurn(afterLap, 2), 1), 3);
    expect(gameFinished(done)).toBe(true);
    expect(done.scores).toEqual([3, 1, 6]);
  });

  it('出完场的 finishTurn 不再加分（防御）', () => {
    const g = createTeamGame(['甲', '乙'], 1, ['电源', '地线']);
    const done = finishTurn(finishTurn(g, 3), 0);
    expect(gameFinished(done)).toBe(true);
    const extra = finishTurn(done, 99);
    expect(extra.scores).toEqual([3, 0]);
  });

  it('词堆用完会循环，不会给出空词', () => {
    const g = createTeamGame(['甲', '乙'], 3, ['电阻']);
    expect(currentWord(g)).toBe('电阻');
    expect(currentWord(finishTurn(g, 1))).toBe('电阻');
  });

  it('结算：按分排名、同分按出场顺序、并列冠军都算', () => {
    const g = createTeamGame(['乙队', '甲队', '丙队'], 1, ['电阻', 'LED', '单片机']);
    const played = finishTurn(finishTurn(finishTurn(g, 2), 3), 2);
    const board = scoreboard(played);
    expect(board.map((r) => r.team)).toEqual([1, 0, 2]);
    expect(winners(played)).toEqual([1]);
    // 同分：先出场的排前面、一起算赢
    const tie = finishTurn(finishTurn(finishTurn(g, 2), 2), 1);
    expect(scoreboard(tie).map((r) => r.team)).toEqual([0, 1, 2]);
    expect(winners(tie)).toEqual([0, 1]);
  });
});

describe('每日哲理', () => {
  it('PHILOSOPHY 至少 60 条，每条都是不空的大白话，不署人名', () => {
    expect(PHILOSOPHY.length).toBeGreaterThanOrEqual(60);
    for (const line of PHILOSOPHY) {
      expect(line.text.length).toBeGreaterThanOrEqual(8);
      // 原创大白话：不许带“名人曰”式的出处（from 只许写「芯工坊」这种来源说明）
      expect(line.from ?? '').not.toMatch(/说|曰|语录/);
    }
    // 也不重复
    expect(new Set(PHILOSOPHY.map((l) => l.text)).size).toBe(PHILOSOPHY.length);
  });

  it('每天一句：按日期轮换，落在数组里', () => {
    const a = dailyPhilosophy(new Date(2026, 0, 1));
    const b = dailyPhilosophy(new Date(2026, 0, 2));
    expect(PHILOSOPHY).toContain(a);
    expect(PHILOSOPHY).toContain(b);
    expect(a).not.toBe(b);
  });

  it('元件哲理覆盖 packages/circuit 登记的全部元件，一句不空', () => {
    const types = Object.keys(PART_DEFS);
    expect(types.length).toBeGreaterThanOrEqual(22);
    for (const t of types) {
      expect(PART_PHILOSOPHY[t], `缺元件哲理：${t}`).toBeTruthy();
      expect(PART_PHILOSOPHY[t].length).toBeGreaterThanOrEqual(10);
      expect(partPhilosophy(t)).toBe(PART_PHILOSOPHY[t]);
    }
    expect(partPhilosophy('no-such-part')).toBe('');
  });
});
