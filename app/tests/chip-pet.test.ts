/**
 * 芯片养成（chip-pet）的逻辑测试：经验表、等级曲线、成就判断、存档引擎（事件来了就加、
 * 第一次启用一次性补发、清学习记录不掉经验、小惊喜开关）。界面（PetMini / PetOverlay / 面板）
 * 照规矩不走这套，由无头截图验。
 * 测试环境是 node：本机存储用 vi.stubGlobal 顶上（照 app/tests/home.test.ts 的做法）。
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

/** 假的本机存储（测试环境是 node，没有真的） */
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** 固定的「今天」，避开真实日期的边角 */
const T = new Date(2026, 11, 10, 9, 0, 0).getTime(); // 2026-12-10 09:00 本地时间
const DAY = 86400000;

async function fresh() {
  const learn = await import('../src/home/learnEvents');
  const pet = await import('../src/pet/state');
  return { learn, pet };
}

import { ACHIEVEMENTS, type AchvCounters } from '../src/pet/achievements';
import { LEVEL_XP, levelFromXp, xpForEvent, xpProgress, XP } from '../src/pet/rules';
import { catchUpXp } from '../src/pet/state';

const zeroCounters = (): AchvCounters => ({
  quizOk: 0,
  quizDone: 0,
  buildOk: 0,
  buildFail: 0,
  runCount: 0,
  ownRuns: 0,
  flashOk: 0,
  examplesRunCount: 0,
  gamesPlayed: 0,
  gamesWon: 0,
  tasksSubmitted: 0,
  visitTotal: 0,
  visitStreak: 0,
  quizStreak: 0,
  level: 1,
  seenExamples: [],
});

describe('经验表 xpForEvent（数值和面板上列的「怎么长经验」一一对应）', () => {
  const ctx = { seenExamples: [], dailyDay: null as string | null };
  it('答题：答对 +10，答错 +2', () => {
    expect(xpForEvent({ t: 'quiz', id: 'q1', ok: true, at: T }, ctx)).toBe(XP.quizOk);
    expect(xpForEvent({ t: 'quiz', id: 'q1', ok: false, at: T }, ctx)).toBe(XP.quizMiss);
  });
  it('编译：成功 +3，没成功 +1', () => {
    expect(xpForEvent({ t: 'build', ok: true, at: T }, ctx)).toBe(XP.buildOk);
    expect(xpForEvent({ t: 'build', ok: false, at: T }, ctx)).toBe(XP.buildFail);
  });
  it('运行：第一次跑某例程 +40，跑过的 +20，自己的工程 +20', () => {
    expect(xpForEvent({ t: 'run', example: 'flow-led', at: T }, ctx)).toBe(XP.runFirst);
    expect(xpForEvent({ t: 'run', example: 'flow-led', at: T }, { ...ctx, seenExamples: ['flow-led'] })).toBe(XP.runAgain);
    expect(xpForEvent({ t: 'run', at: T }, ctx)).toBe(XP.runAgain);
  });
  it('烧录：成功 +30，没成功 +5', () => {
    expect(xpForEvent({ t: 'flash', ok: true, at: T }, ctx)).toBe(XP.flashOk);
    expect(xpForEvent({ t: 'flash', ok: false, at: T }, ctx)).toBe(XP.flashFail);
  });
  it('小游戏：赢 +15，玩完不分输赢 +8，输 +5', () => {
    expect(xpForEvent({ t: 'game', id: 'draw-guess', result: 'win', at: T }, ctx)).toBe(XP.gameWin);
    expect(xpForEvent({ t: 'game', id: 'draw-guess', result: 'done', at: T }, ctx)).toBe(XP.gameDone);
    expect(xpForEvent({ t: 'game', id: 'draw-guess', result: 'lose', at: T }, ctx)).toBe(XP.gameLose);
  });
  it('例程与任务卡：打开例程 +2、打开任务卡 +3、交作业 +25', () => {
    expect(xpForEvent({ t: 'example-open', id: 'uart', name: '串口', at: T }, ctx)).toBe(XP.exampleOpen);
    expect(xpForEvent({ t: 'task', id: 't1', name: '任务', phase: 'open', at: T }, ctx)).toBe(XP.taskOpen);
    expect(xpForEvent({ t: 'task', id: 't1', name: '任务', phase: 'submit', at: T }, ctx)).toBe(XP.taskSubmit);
  });
  it('每日来访：每天第一次 +5，同一天再来不重复给', () => {
    const today = T;
    const again = T + 3600000;
    const nextDay = T + DAY;
    expect(xpForEvent({ t: 'app-open', at: today }, { seenExamples: [], dailyDay: null })).toBe(XP.appOpenDaily);
    expect(xpForEvent({ t: 'app-open', at: again }, { seenExamples: [], dailyDay: '2026-12-10' })).toBe(0);
    expect(xpForEvent({ t: 'app-open', at: nextDay }, { seenExamples: [], dailyDay: '2026-12-10' })).toBe(XP.appOpenDaily);
  });
});

describe('等级曲线（6 级 = 6 个形态）', () => {
  it('升到第 n 级的门槛', () => {
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(LEVEL_XP[1] - 1)).toBe(1);
    expect(levelFromXp(LEVEL_XP[1])).toBe(2);
    expect(levelFromXp(LEVEL_XP[2] - 1)).toBe(2);
    expect(levelFromXp(LEVEL_XP[2])).toBe(3);
    expect(levelFromXp(LEVEL_XP[5])).toBe(6);
    expect(levelFromXp(999999)).toBe(6);
  });
  it('经验条：本级攒了多少 / 还差多少；满级时 maxed', () => {
    expect(xpProgress(40)).toEqual({ level: 2, into: 10, need: 70, maxed: false });
    expect(xpProgress(LEVEL_XP[5] + 12).maxed).toBe(true);
    expect(xpProgress(LEVEL_XP[5] + 12).level).toBe(6);
  });
});

describe('成就清单（只写能从学习事件判断的）', () => {
  it('至少 20 个，编号不重复', () => {
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
  });
  it('空白计数下没有任何成就会误解锁', () => {
    for (const a of ACHIEVEMENTS) expect(a.check(zeroCounters())).toBe(false);
  });
  it('几个代表性成就的判断', () => {
    const flow = ACHIEVEMENTS.find((a) => a.id === 'flow-led')!;
    expect(flow.check({ ...zeroCounters(), seenExamples: ['flow-led'] })).toBe(true);
    expect(flow.check({ ...zeroCounters(), seenExamples: ['uart'] })).toBe(false);
    const grit = ACHIEVEMENTS.find((a) => a.id === 'build-grit')!;
    expect(grit.check({ ...zeroCounters(), buildFail: 5 })).toBe(false);
    expect(grit.check({ ...zeroCounters(), buildFail: 5, buildOk: 1 })).toBe(true);
    const max = ACHIEVEMENTS.find((a) => a.id === 'level-max')!;
    expect(max.check({ ...zeroCounters(), level: 5 })).toBe(false);
    expect(max.check({ ...zeroCounters(), level: 6 })).toBe(true);
  });
});

describe('存档引擎：事件来了就加（不回头翻整份学习记录）', () => {
  it('记一笔加一笔，升级时排一张「进化」卡片；同一成就不重复', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    expect(pet.petSnapshot().xp).toBe(XP.quizOk);
    expect(pet.petLevel()).toBe(1);
    // 30 经验到 2 级：三道全对
    learn.recordLearn({ t: 'quiz', id: 'q2', ok: true, at: T + 1000 });
    learn.recordLearn({ t: 'quiz', id: 'q3', ok: true, at: T + 2000 });
    expect(pet.petSnapshot().xp).toBe(30);
    expect(pet.petLevel()).toBe(2);
    const cards = pet.petCards();
    // quiz-1（第一次答对）+ level（升到 2 级）
    expect(cards.map((c) => c.kind)).toEqual(['achv', 'level']);
    expect(cards[0].id).toBe('quiz-1');
    expect(cards[1].title).toBe('芯芽');
    // 再答对也不重复排「quiz-1」的卡片
    learn.recordLearn({ t: 'quiz', id: 'q4', ok: true, at: T + 3000 });
    expect(pet.petCards().filter((c) => c.id === 'quiz-1')).toHaveLength(1);
    // 存档落在本机存储里
    expect(JSON.parse(store.get('sncc.pet.v1') ?? '{}').xp).toBe(40);
  });
  it('看过的卡片出队（PetOverlay 放完叫 dismissCard）', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    expect(pet.petCards().length).toBeGreaterThan(0);
    const first = pet.petCards()[0];
    pet.dismissCard(first.uid);
    expect(pet.petCards()).toHaveLength(0);
  });
  it('小惊喜开关：关着时解锁成就不冒卡片；再打开后解锁才冒', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    pet.setSurpriseOn(false);
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    expect(pet.petCards()).toHaveLength(0);
    expect(pet.petSnapshot().achievements['quiz-1']).toBeDefined();
    pet.setSurpriseOn(true);
    // 编译成功：解锁 first-build（+3 经验，跨不过升级线，不会多出一张升级卡）
    learn.recordLearn({ t: 'build', ok: true, at: T + 1000 });
    expect(pet.petCards().map((c) => c.id)).toEqual(['first-build']);
    expect(store.get('sncc.pet.v1')).toContain('"surpriseOn":true');
  });
  it('第一次启用：把学习记录的累计数折成起始经验（一次性），不冒卡片', async () => {
    const learn = await import('../src/home/learnEvents');
    // 宠物还没启用，先攒下一段学习记录：2 题对 + 1 次编译 + 1 次烧录 + 首跑流水灯 + 赢一局
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    learn.recordLearn({ t: 'quiz', id: 'q2', ok: true, at: T });
    learn.recordLearn({ t: 'build', ok: true, at: T });
    learn.recordLearn({ t: 'flash', ok: true, at: T });
    learn.recordLearn({ t: 'run', example: 'flow-led', at: T });
    learn.recordLearn({ t: 'game', id: 'g', result: 'win', at: T });
    const pet = await import('../src/pet/state');
    pet.ensurePetEngine();
    // 2*10 + 3 + 30 + 40 + 15 + 来过 1 天*5 = 113
    expect(pet.petSnapshot().xp).toBe(113);
    expect(pet.petLevel()).toBe(3);
    expect(pet.petCards()).toHaveLength(0);
    const achv = pet.petSnapshot().achievements;
    expect(achv['quiz-1']).toBeDefined();
    expect(achv['first-flash']).toBeDefined();
    expect(achv['flow-led']).toBeDefined();
    expect(achv['game-win-1']).toBeDefined();
  });
  it('补发只有一次：重启（内存清掉、存档还在）后不再按学习记录重算', async () => {
    const learn = await import('../src/home/learnEvents');
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    const pet = await import('../src/pet/state');
    pet.ensurePetEngine();
    const xp1 = pet.petSnapshot().xp;
    expect(xp1).toBe(XP.quizOk + XP.appOpenDaily);
    // 模拟重启：模块重载，本机存储不动
    vi.resetModules();
    const learn2 = await import('../src/home/learnEvents');
    const pet2 = await import('../src/pet/state');
    pet2.ensurePetEngine();
    expect(pet2.petSnapshot().xp).toBe(xp1);
    // 新事件照常加
    learn2.recordLearn({ t: 'quiz', id: 'q2', ok: true, at: T + 60000 });
    expect(pet2.petSnapshot().xp).toBe(xp1 + XP.quizOk);
  });
  it('清掉学习记录：宠物的经验和成就不缩水', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    // 今天已经领过「每日来访」（clearLearnLog 会补一个今天的 app-open，不能再加 5 经验）
    learn.recordLearn({ t: 'app-open', at: Date.now() });
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: Date.now() });
    const xp = pet.petSnapshot().xp;
    expect(xp).toBe(XP.appOpenDaily + XP.quizOk);
    learn.clearLearnLog();
    expect(pet.petSnapshot().xp).toBe(xp);
    expect(pet.petSnapshot().achievements['quiz-1']).toBeDefined();
  });
  it('来访连着来才续 streak：断一天重新数；同一天多次打开只算一次', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'app-open', at: T });
    learn.recordLearn({ t: 'app-open', at: T + 1000 }); // 同一天：不加
    expect(pet.petSnapshot().visitTotal).toBe(1);
    expect(pet.petSnapshot().xp).toBe(XP.appOpenDaily);
    learn.recordLearn({ t: 'app-open', at: T + DAY });
    learn.recordLearn({ t: 'app-open', at: T + 2 * DAY });
    expect(pet.petSnapshot().visitStreak).toBe(3);
    expect(pet.petSnapshot().visitBestStreak).toBe(3);
    expect(pet.petSnapshot().achievements['visit-3']).toBeDefined();
    // 断两天再回来：streak 重新从 1 数
    learn.recordLearn({ t: 'app-open', at: T + 5 * DAY });
    expect(pet.petSnapshot().visitStreak).toBe(1);
    expect(pet.petSnapshot().visitBestStreak).toBe(3);
    expect(pet.petSnapshot().xp).toBe(XP.appOpenDaily * 4);
  });
  it('连着答对题的天数（quizStreak）', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: T });
    learn.recordLearn({ t: 'quiz', id: 'q2', ok: false, at: T + 1000 }); // 错的不断
    learn.recordLearn({ t: 'quiz', id: 'q3', ok: true, at: T + DAY });
    learn.recordLearn({ t: 'quiz', id: 'q4', ok: true, at: T + 2 * DAY });
    expect(pet.petSnapshot().quizStreak).toBe(3);
    expect(pet.petSnapshot().achievements['streak-3']).toBeDefined();
    // 隔了一天没答对：重新数
    learn.recordLearn({ t: 'quiz', id: 'q5', ok: true, at: T + 4 * DAY });
    expect(pet.petSnapshot().quizStreak).toBe(1);
  });
  it('例程与任务卡：首跑 +40、交作业解锁成就；跑自己的工程也记', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'run', example: 'flow-led', at: T });
    learn.recordLearn({ t: 'run', example: 'flow-led', at: T + 1000 });
    learn.recordLearn({ t: 'run', at: T + 2000 });
    learn.recordLearn({ t: 'task', id: 't1', name: '任务', phase: 'submit', at: T + 3000 });
    const s = pet.petSnapshot();
    expect(s.xp).toBe(XP.runFirst + XP.runAgain + XP.runAgain + XP.taskSubmit);
    expect(s.seenExamples).toEqual(['flow-led']);
    expect(s.ownRuns).toBe(1);
    expect(s.achievements['flow-led']).toBeDefined();
    expect(s.achievements['first-run']).toBeDefined();
    expect(s.achievements['run-own']).toBeDefined();
    expect(s.achievements['task-1']).toBeDefined();
  });
});

describe('补发折算 catchUpXp', () => {
  it('空计数折 0', () => {
    expect(catchUpXp(zeroCounters())).toBe(0);
  });
  it('照同一张表折算（跑过的例程按首跑算，输赢分不清的按玩完算）', () => {
    expect(
      catchUpXp({
        ...zeroCounters(),
        quizOk: 2,
        buildOk: 1,
        flashOk: 1,
        runCount: 3,
        examplesRunCount: 1,
        gamesPlayed: 2,
        gamesWon: 1,
        tasksSubmitted: 1,
        visitTotal: 1,
      }),
    ).toBe(2 * XP.quizOk + XP.buildOk + XP.flashOk + XP.runFirst + 2 * XP.runAgain + XP.gameWin + XP.gameDone + XP.taskSubmit + XP.appOpenDaily);
  });
});

describe('角标与等级 getter', () => {
  it('petBadge / petLevel', async () => {
    const { learn, pet } = await fresh();
    pet.ensurePetEngine();
    learn.recordLearn({ t: 'flash', ok: true, at: T }); // 30 + 5 = 35 → 2 级
    expect(pet.petLevel()).toBe(2);
    expect(pet.petBadge()).toBe('2 级');
  });
});
