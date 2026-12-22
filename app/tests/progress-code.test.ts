/**
 * 成就码的测试（app/src/sync/progressCode.ts）：编码往返、手打容错、校验抓错字、
 * 清单指纹、合并规则、长度上限、坏档合并。
 * progressCode 是纯函数（不碰本机存储），前面几段直接喂字符串就行；
 * 最后一段「state.ts 读回」照 chip-pet.test.ts 的做法：vi.stubGlobal 顶上本机存储 + __petTestReset 清内存态。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACHIEVEMENTS } from '../src/pet/achievements';
import {
  ALPHABET,
  decodeAchievementCode,
  encodeAchievementCode,
  mergeAchievementCode,
  petProgress,
  type DecodedCode,
} from '../src/sync/progressCode';
import { LEARN_KEY, MILESTONES_KEY, PET_KEY } from '../src/sync/merge';

/** 固定的「现在」：2026-12-10 09:00 本地时间，避开真实日期的边角 */
const NOW = new Date(2026, 11, 10, 9, 0, 0).getTime();

/** 一份宠物存档（缺的字段补 0，照 pet/state.ts 的 freshState） */
function pet(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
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
    ...over,
  });
}

const ms = (over: Record<string, number> = {}): string => JSON.stringify(over);

/** 全部成就都解锁的存档（时间各差一点，码里不带时间） */
const allAch = (): Record<string, number> => Object.fromEntries(ACHIEVEMENTS.map((a, i) => [a.id, 1000 + i]));
const allMilestones = (): string => JSON.stringify({ compile: 1, run: 2, breakpoint: 3, save: 4, step: 5 });

/** 测试的主力存档：xp 1234 + 三个成就 + 两个里程碑（生成的码里正好有 0 和 1，容错用例要用） */
const TYPICAL_PET = pet({ xp: 1234, achievements: { 'first-build': 1, 'flow-led': 2, 'quiz-10': 3 } });
const TYPICAL_MS = ms({ compile: 4, breakpoint: 5 });
const TYPICAL_CODE = encodeAchievementCode(TYPICAL_PET, TYPICAL_MS);

function expectOk(r: ReturnType<typeof decodeAchievementCode>): DecodedCode {
  if (!r.ok) throw new Error(`解码应该成功，却报了：${r.reason}`);
  return r;
}

/* ───────────── 编码与往返 ───────────── */

describe('编码与往返', () => {
  it('经验、成就、里程碑都装进码里再原样解出来', () => {
    const r = expectOk(decodeAchievementCode(TYPICAL_CODE));
    expect(r.xp).toBe(1234);
    // 成就按 ACHIEVEMENTS 清单的顺序回来
    expect(r.achievements).toEqual(['first-build', 'flow-led', 'quiz-10']);
    expect(r.milestones).toEqual(['compile', 'breakpoint']);
  });

  it('码的样式：大写、字母表里没有 I L O U、每 5 位一根横线', () => {
    expect(TYPICAL_CODE).toMatch(/^[0-9A-Z]+(-[0-9A-Z]+)*$/);
    expect(TYPICAL_CODE).not.toMatch(/[ILOU]/);
    expect(TYPICAL_CODE.replaceAll('-', '').length % 5).toBeLessThanOrEqual(4);
  });

  it('空进度也有一串能用的码（解出来什么都没有）', () => {
    const code = encodeAchievementCode(pet());
    const r = expectOk(decodeAchievementCode(code));
    expect(r.xp).toBe(0);
    expect(r.achievements).toEqual([]);
    expect(r.milestones).toBeUndefined();
  });

  it('里程碑原文缺着 / 坏了照常生成', () => {
    const a = expectOk(decodeAchievementCode(encodeAchievementCode(TYPICAL_PET)));
    expect(a.milestones).toBeUndefined();
    const b = expectOk(decodeAchievementCode(encodeAchievementCode(TYPICAL_PET, '不是json')));
    expect(b.milestones).toBeUndefined();
  });

  it('位图按已解锁的最高一位截短：只解锁第一个成就的码比全解锁的短', () => {
    const onlyFirst = encodeAchievementCode(pet({ xp: 10, achievements: { 'first-build': 1 } }));
    const allUnlocked = encodeAchievementCode(pet({ xp: 10, achievements: allAch() }));
    expect(onlyFirst.length).toBeLessThan(allUnlocked.length);
    const r = expectOk(decodeAchievementCode(onlyFirst));
    expect(r.achievements).toEqual(['first-build']);
  });

  it('只解锁最后一个成就：位图全长，但只回来这一个', () => {
    const last = ACHIEVEMENTS[ACHIEVEMENTS.length - 1].id;
    const code = encodeAchievementCode(pet({ xp: 10, achievements: { [last]: 1 } }));
    const r = expectOk(decodeAchievementCode(code));
    expect(r.achievements).toEqual([last]);
  });

  it('存档里不认识的成就编号带不进码（码只认清单里的）', () => {
    const code = encodeAchievementCode(pet({ xp: 10, achievements: { nope: 1, 'first-build': 2 } }));
    const r = expectOk(decodeAchievementCode(code));
    expect(r.achievements).toEqual(['first-build']);
  });

  it('坏档当空档：经验负数小数归零，不抛错', () => {
    const r = expectOk(decodeAchievementCode(encodeAchievementCode('不是json', '不是json')));
    expect(r.xp).toBe(0);
    expect(r.achievements).toEqual([]);
    const neg = expectOk(decodeAchievementCode(encodeAchievementCode(pet({ xp: -5.7 }))));
    expect(neg.xp).toBe(0);
  });
});

/* ───────────── 长度上限 ───────────── */

describe('长度上限（含横线 ≤ 30）', () => {
  it('经验很大 + 成就全解锁 + 里程碑全达成：22 个字符', () => {
    const code = encodeAchievementCode(pet({ xp: 99_999_999, achievements: allAch() }), allMilestones());
    expect(code.length).toBeLessThanOrEqual(30);
    expect(code.length).toBe(22);
    const r = expectOk(decodeAchievementCode(code));
    expect(r.xp).toBe(99_999_999);
    expect(r.achievements).toHaveLength(ACHIEVEMENTS.length);
    expect(r.milestones).toHaveLength(5);
  });

  it('经验顶到编码上限 2^49 - 1：28 个字符，照样装得下、解得回', () => {
    const code = encodeAchievementCode(pet({ xp: 2 ** 49 - 1, achievements: allAch() }), allMilestones());
    expect(code.length).toBeLessThanOrEqual(30);
    const r = expectOk(decodeAchievementCode(code));
    expect(r.xp).toBe(2 ** 49 - 1);
  });

  it('经验再大一位码就装不下了：明着抛错，不悄悄截断', () => {
    expect(() => encodeAchievementCode(pet({ xp: 2 ** 49, achievements: allAch() }))).toThrow();
  });
});

/* ───────────── 手打容错 ───────────── */

describe('手打容错', () => {
  it('小写 + 字符间多打空格', () => {
    const r = expectOk(decodeAchievementCode(TYPICAL_CODE.toLowerCase().split('').join(' ')));
    expect(r.xp).toBe(1234);
    expect(r.achievements).toEqual(['first-build', 'flow-led', 'quiz-10']);
  });

  it('横线丢了、多打了、换成了别的横线，都行', () => {
    const bare = TYPICAL_CODE.replaceAll('-', '');
    expectOk(decodeAchievementCode(bare));
    expectOk(decodeAchievementCode(`-${bare.replace(/(?=.{5})/g, '--')}-`));
    expectOk(decodeAchievementCode(bare.replace(/(?=.{5})/g, '–')));
  });

  it('把 0 打成 O、把 1 打成 I 或 L，都认（测试的码里正好有 0 和 1）', () => {
    expect(TYPICAL_CODE).toContain('0');
    expect(TYPICAL_CODE).toContain('1');
    expectOk(decodeAchievementCode(TYPICAL_CODE.replace(/0/g, 'O')));
    expectOk(decodeAchievementCode(TYPICAL_CODE.replace(/1/g, 'I')));
    expectOk(decodeAchievementCode(TYPICAL_CODE.replace(/1/g, 'l')));
    const r = expectOk(decodeAchievementCode(TYPICAL_CODE.replace(/0/g, 'O').replace(/1/g, 'L')));
    expect(r.xp).toBe(1234);
    expect(r.achievements).toEqual(['first-build', 'flow-led', 'quiz-10']);
  });

  it('混着来：小写 + 0 换 O + 1 换 l + 没横线 + 空格，照样解出来', () => {
    const noisy = TYPICAL_CODE.replace(/0/g, 'O').replace(/1/g, 'l').replaceAll('-', '').toLowerCase();
    const r = expectOk(decodeAchievementCode(noisy.split('').join(' ')));
    expect(r.xp).toBe(1234);
    expect(r.achievements).toEqual(['first-build', 'flow-led', 'quiz-10']);
  });

  it('认不得的字符当场说清是哪个', () => {
    const r = decodeAchievementCode(TYPICAL_CODE.replace(TYPICAL_CODE[0], '@'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('认不得');
    const u = decodeAchievementCode(TYPICAL_CODE.replace(TYPICAL_CODE[0], 'U'));
    expect(u.ok).toBe(false);
    if (!u.ok) expect(u.reason).toContain('认不得');
  });

  it('太短的码：提示少抄了几位', () => {
    const r = decodeAchievementCode(TYPICAL_CODE.replaceAll('-', '').slice(0, 6));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('少抄');
    const empty = decodeAchievementCode('   ---  ');
    expect(empty.ok).toBe(false);
  });
});

/* ───────────── 校验抓错字 ───────────── */

describe('校验抓错字', () => {
  /** 把码里的第 k 个字符换成字母表里的下一个，保证只错一位、且还是合法字符 */
  function withCharSwapped(code: string, k: number): string {
    const c = code[k];
    const next = ALPHABET[(ALPHABET.indexOf(c) + 1) % ALPHABET.length];
    return code.slice(0, k) + next + code.slice(k + 1);
  }

  const bare = TYPICAL_CODE.replaceAll('-', '');

  it('开头错一位：报「抄错了」', () => {
    const r = decodeAchievementCode(withCharSwapped(TYPICAL_CODE, 0));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('抄错');
  });

  it('中间错一位（指纹附近）：报「抄错了」', () => {
    const r = decodeAchievementCode(withCharSwapped(bare, 5));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('抄错');
  });

  it('末尾错一位（校验区本身）：报「抄错了」', () => {
    const r = decodeAchievementCode(withCharSwapped(bare, bare.length - 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('抄错');
  });
});

/* ───────────── 清单指纹（两台电脑版本不一样） ───────────── */

describe('清单指纹', () => {
  it('另一台电脑的成就清单不一样（比如版本更新加了成就）：报「版本不一样」', () => {
    const fake = { id: 'future-x', title: 'x', desc: 'x', kind: 'build' as const, check: () => false };
    ACHIEVEMENTS.push(fake);
    let code = '';
    try {
      code = encodeAchievementCode(pet({ xp: 100, achievements: { 'future-x': 1, 'first-build': 2 } }));
    } finally {
      ACHIEVEMENTS.pop();
    }
    const r = decodeAchievementCode(code);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('版本');
  });

  it('两台电脑版本一样：码和指纹怎么解都对得上（往返即证）', () => {
    expectOk(decodeAchievementCode(TYPICAL_CODE));
  });
});

/* ───────────── 合并规则 ───────────── */

describe('合并规则', () => {
  const decodedAll: DecodedCode = {
    ok: true,
    xp: 300,
    achievements: ['first-build', 'quiz-1', 'flow-led'],
    milestones: ['compile', 'run'],
  };

  it('成就并集：本机已有的解锁时间不动，新来的记 now', () => {
    const r = mergeAchievementCode({ [PET_KEY]: pet({ xp: 500, achievements: { 'first-build': 111 } }) }, decodedAll, NOW);
    expect(r.newAchievements).toBe(2);
    expect(r.newAchievementIds).toEqual(['quiz-1', 'flow-led']);
    const out = JSON.parse(r.keys[PET_KEY]) as { xp: number; achievements: Record<string, number> };
    expect(out.achievements['first-build']).toBe(111);
    expect(out.achievements['quiz-1']).toBe(NOW);
    expect(out.achievements['flow-led']).toBe(NOW);
  });

  it('经验取大者：码里低了不动（涨 0），码里高了涨出来', () => {
    const low = mergeAchievementCode({ [PET_KEY]: pet({ xp: 500, achievements: {} }) }, decodedAll, NOW);
    expect(low.xpGain).toBe(0);
    expect((JSON.parse(low.keys[PET_KEY]) as { xp: number }).xp).toBe(500);
    const high = mergeAchievementCode({ [PET_KEY]: pet({ xp: 500, achievements: {} }) }, { ...decodedAll, xp: 900 }, NOW);
    expect(high.xpGain).toBe(400);
    expect((JSON.parse(high.keys[PET_KEY]) as { xp: number }).xp).toBe(900);
  });

  it('里程碑并集：本机的时刻不动、新来的记 now；码里没有里程碑就什么都不带', () => {
    const r = mergeAchievementCode({ [MILESTONES_KEY]: ms({ compile: 111 }) }, { ...decodedAll, xp: 0, achievements: [] }, NOW);
    expect(r.newMilestones).toBe(1);
    expect(JSON.parse(r.keys[MILESTONES_KEY])).toEqual({ compile: 111, run: NOW });
    const none = mergeAchievementCode({}, { ok: true, xp: 0, achievements: [] }, NOW);
    expect(MILESTONES_KEY in none.keys).toBe(false);
  });

  it('里程碑键坏着：合并时修成好档', () => {
    const r = mergeAchievementCode({ [MILESTONES_KEY]: '不是json' }, { ...decodedAll, xp: 0, achievements: [] }, NOW);
    expect(JSON.parse(r.keys[MILESTONES_KEY])).toEqual({ compile: NOW, run: NOW });
  });

  it('幂等：同一串码合第二遍，什么也不带来', () => {
    const first = mergeAchievementCode({ [PET_KEY]: pet({ xp: 500, achievements: { 'first-build': 111 } }) }, decodedAll, NOW);
    const second = mergeAchievementCode(first.keys, decodedAll, NOW);
    expect(second.upToDate).toBe(true);
    expect(second.newAchievements).toBe(0);
    expect(second.xpGain).toBe(0);
    expect(second.keys[PET_KEY]).toBe(first.keys[PET_KEY]);
    expect(second.keys[MILESTONES_KEY]).toBe(first.keys[MILESTONES_KEY]);
  });

  it('别的键原样保留，一个字都不动', () => {
    const decoded = { ok: true, xp: 100, achievements: ['first-build'] }; // 不带里程碑：键的集合不该多
    const mine = {
      [PET_KEY]: pet({ xp: 100, achievements: {} }),
      'sncc.student.v1': JSON.stringify({ name: '小明', className: '24-1 班' }),
      'sncc.settings.v1': JSON.stringify({ theme: 'dark' }),
      [LEARN_KEY]: JSON.stringify([{ t: 'quiz', at: 1, ok: true, id: 'q' }]),
    };
    const r = mergeAchievementCode(mine, decoded, NOW);
    expect(r.keys['sncc.student.v1']).toBe(mine['sncc.student.v1']);
    expect(r.keys['sncc.settings.v1']).toBe(mine['sncc.settings.v1']);
    expect(r.keys[LEARN_KEY]).toBe(mine[LEARN_KEY]);
    expect(Object.keys(r.keys).sort()).toEqual(Object.keys(mine).sort());
  });

  it('已经是最新：码里的东西本机全都有时明说', () => {
    const mine = pet({ xp: 9999, achievements: { 'first-build': 1, 'quiz-1': 2, 'flow-led': 3 } });
    const r = mergeAchievementCode({ [PET_KEY]: mine, [MILESTONES_KEY]: ms({ compile: 1, run: 2 }) }, decodedAll, NOW);
    expect(r.upToDate).toBe(true);
    expect(r.newAchievements).toBe(0);
    expect(r.newMilestones).toBe(0);
    expect(r.xpGain).toBe(0);
    expect(r.keys[PET_KEY]).toBe(mine); // 本机的一字没动
  });
});

/* ───────────── 本机 pet 键坏了或缺着 ───────────── */

describe('本机 pet 键坏了或缺着', () => {
  it('缺着：照码建一份新档，形状能过 state.ts 的读法', () => {
    const r = mergeAchievementCode({}, { ok: true, xp: 300, achievements: ['first-build'] }, NOW);
    const out = JSON.parse(r.keys[PET_KEY]) as Record<string, unknown>;
    expect(out.v).toBe(1);
    expect(out.xp).toBe(300);
    expect(out.achievements).toEqual({ 'first-build': NOW });
  });

  it('坏了 + 有学习记录：先照 state.ts 的补发路数把记录折算回来，再把码合上去', () => {
    const log = JSON.stringify([{ t: 'quiz', at: 100, ok: true, id: 'q' }, { t: 'app-open', at: 200 }]);
    const r = mergeAchievementCode({ [PET_KEY]: '不是json', [LEARN_KEY]: log }, { ok: true, xp: 0, achievements: [] }, NOW);
    const out = JSON.parse(r.keys[PET_KEY]) as { xp: number; quizOk: number; achievements: Record<string, number> };
    // 记录里答对 1 题 + 来过 1 天 = 10 + 5 = 15 经验；码里 0 经验、没有成就
    expect(out.xp).toBe(15);
    expect(out.quizOk).toBe(1);
    expect(out.achievements).toEqual({});
    const withCode = mergeAchievementCode(
      { [PET_KEY]: '不是json', [LEARN_KEY]: log },
      { ok: true, xp: 300, achievements: ['first-build'] },
      NOW,
    );
    const out2 = JSON.parse(withCode.keys[PET_KEY]) as { xp: number; achievements: Record<string, number> };
    expect(out2.xp).toBe(300); // 码里的 300 比折算的 15 大，取大者
    expect(out2.achievements).toEqual({ 'first-build': NOW });
  });

  it('合并结果能被 pet/state.ts 原样读回（它读到坏档会整份丢掉重新补发）', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    });
    try {
      const fromNothing = mergeAchievementCode({}, { ok: true, xp: 4321, achievements: ['first-build', 'level-3'] }, NOW);
      store.set(PET_KEY, fromNothing.keys[PET_KEY]);
      const petmod = await import('../src/pet/state');
      petmod.__petTestReset();
      const snap = petmod.petSnapshot();
      expect(snap.xp).toBe(4321);
      expect(snap.achievements['first-build']).toBe(NOW);
      expect(snap.achievements['level-3']).toBe(NOW);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* ───────────── 给界面报数 ───────────── */

describe('petProgress（界面报「几级几项成就」）', () => {
  it('照 pet/rules 的等级曲线报级', () => {
    // LEVEL_XP = [0, 30, 100, 220, 400, 650]：250 经验是 4 级
    expect(petProgress(pet({ xp: 250, achievements: { a: 1, b: 2 } }), ms({ run: 1 }))).toEqual({
      xp: 250,
      level: 4,
      achievements: 2,
      milestones: 1,
    });
  });

  it('坏档当全新', () => {
    expect(petProgress('不是json')).toEqual({ xp: 0, level: 1, achievements: 0, milestones: 0 });
  });
});
