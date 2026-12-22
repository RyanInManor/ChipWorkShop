/**
 * 存档合并规则的测试（app/src/sync/merge.ts）：每个键一条规则，每条规则至少一个用例。
 * merge.ts 是纯函数：不碰本机存储，只喂两份「键 → 文字」。测试环境是 node，
 * 本机存储照 chip-pet.test.ts 的做法用 vi.stubGlobal 顶上（merge.ts 引的 pet/state → store 那条链顶层要读它）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  applyConflictChoice,
  mergeBank,
  mergeDraw,
  mergeExamples,
  mergeKeys,
  mergeLearnlog,
  mergeMilestones,
  mergePet,
  mergeQuiz,
  mergeSongs,
  mergeSpot,
  mergeTasks,
  portableBootKeys,
  IDENTITY_KEY,
  LAST_EDITED_KEY,
  LEARN_KEY,
  PET_KEY,
  STUDENT_KEY,
} from '../src/sync/merge';
import { LEARN_LOG_MAX, type LearnEvent } from '../src/home/learnEvents';
import { XP } from '../src/pet/rules';

/** 固定的「今天」：2026-12-10 09:00 本地时间，避开真实日期的边角 */
const NOW = new Date(2026, 11, 10, 9, 0, 0).getTime();
const DAY = 86400000;

const ev = (e: LearnEvent): string => JSON.stringify([e]);
const parse = <T,>(s: string): T => JSON.parse(s) as T;

/* ───────────── 学习记录 ───────────── */

describe('学习记录 sncc.learnlog.v1', () => {
  it('两边整条并起来，同一笔（类型@时间）去重，按时间排', () => {
    const mine = JSON.stringify([
      { t: 'quiz', at: 100, id: 'q1', ok: true },
      { t: 'build', at: 200, ok: false },
    ]);
    const theirs = JSON.stringify([
      { t: 'quiz', at: 100, id: 'q1', ok: true }, // 和本机同一笔：去重
      { t: 'quiz', at: 50, id: 'q2', ok: false }, // 更早的：并进来且排前面
    ]);
    const out = parse<LearnEvent[]>(mergeLearnlog(mine, theirs));
    expect(out.map((e) => [e.t, e.at])).toEqual([
      ['quiz', 50],
      ['quiz', 100],
      ['build', 200],
    ]);
  });

  it('超过 3000 条留新的', () => {
    const many = JSON.stringify(Array.from({ length: LEARN_LOG_MAX + 100 }, (_, i) => ({ t: 'example-open', at: i, id: `e${i}`, name: `n${i}` })));
    const out = parse<LearnEvent[]>(mergeLearnlog(many, '[]'));
    expect(out).toHaveLength(LEARN_LOG_MAX);
    expect(out[0].at).toBe(100); // 最旧的 100 条被挤掉
    expect(out[out.length - 1].at).toBe(LEARN_LOG_MAX + 99);
  });

  it('坏掉的一边当空，另一边原样', () => {
    expect(mergeLearnlog('不是json', ev({ t: 'quiz', at: 1, id: 'q', ok: true }))).toBe(JSON.stringify([{ t: 'quiz', at: 1, id: 'q', ok: true }]));
    expect(mergeLearnlog(ev({ t: 'quiz', at: 1, id: 'q', ok: true }), '不是json')).toBe(JSON.stringify([{ t: 'quiz', at: 1, id: 'q', ok: true }]));
  });
});

/* ───────────── 芯芯存档 ───────────── */

/** 一份宠物存档（缺的字段补 0） */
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

describe('芯芯存档 sncc.pet.v1', () => {
  it('计数器逐个取大', () => {
    const out = parse<Record<string, number>>(mergePet(pet({ quizOk: 3, buildOk: 5 }), pet({ quizOk: 7, buildOk: 1 }), '[]', NOW));
    expect(out.quizOk).toBe(7);
    expect(out.buildOk).toBe(5);
  });

  it('seenExamples 并集（上限 100），成就并集取早的达成时刻', () => {
    const mine = pet({ seenExamples: ['a', 'b'], achievements: { 'first-build': 100, 'first-run': 300 } });
    const theirs = pet({ seenExamples: ['b', 'c'], achievements: { 'first-build': 200, 'first-flash': 50 } });
    const out = parse<{ seenExamples: string[]; achievements: Record<string, number> }>(mergePet(mine, theirs, '[]', NOW));
    expect(out.seenExamples).toEqual(['a', 'b', 'c']);
    expect(out.achievements).toEqual({ 'first-build': 100, 'first-run': 300, 'first-flash': 50 });
  });

  it('经验取两边的大者；合并后的学习记录折算得更多就再抬上去', () => {
    // 本机烧录成功过 1 次（30 经验），存档又烧成过 1 次 —— 明细并起来是 2 次，
    // 但存档的 xp 只有 30（比如在别的电脑上存档没跟上）：合并后按重算的算。
    // 折算里「来过的天」也给经验：两天各来过 = 2×5，所以一共 2×30 + 2×5
    const log = JSON.stringify([
      { t: 'flash', at: NOW - DAY, ok: true },
      { t: 'flash', at: NOW - 2 * DAY, ok: true },
    ]);
    const out = parse<{ xp: number }>(mergePet(pet({ xp: XP.flashOk }), pet({ xp: XP.flashOk }), log, NOW));
    expect(out.xp).toBe(XP.flashOk * 2 + XP.appOpenDaily * 2);
  });

  it('等级经验只涨不缩：一边的 xp 高就留高的', () => {
    const out = parse<{ xp: number }>(mergePet(pet({ xp: 500 }), pet({ xp: 100 }), '[]', NOW));
    expect(out.xp).toBe(500);
  });

  it('来访天数取大；上次来访取晚的；连对不会比总数还大', () => {
    const mine = pet({ visitTotal: 10, visitStreak: 3, visitBestStreak: 5, dailyDay: '2026-12-09' });
    const theirs = pet({ visitTotal: 4, visitStreak: 4, visitBestStreak: 4, dailyDay: '2026-12-10' });
    const out = parse<{ visitTotal: number; visitStreak: number; visitBestStreak: number; dailyDay: string | null }>(mergePet(mine, theirs, '[]', NOW));
    expect(out.visitTotal).toBe(10);
    expect(out.visitStreak).toBe(4);
    expect(out.visitBestStreak).toBe(5);
    expect(out.dailyDay).toBe('2026-12-10'); // 两头里靠今天的那天
  });

  it('连对答题天数取大，上次答对取晚的', () => {
    const mine = pet({ quizStreak: 2, quizOkDay: '2026-12-08' });
    const theirs = pet({ quizStreak: 6, quizOkDay: '2026-12-09' });
    const out = parse<{ quizStreak: number; quizOkDay: string | null }>(mergePet(mine, theirs, '[]', NOW));
    expect(out.quizStreak).toBe(6);
    expect(out.quizOkDay).toBe('2026-12-09');
  });

  it('一边的存档坏了：整份用另一边（自己读档也是这么自愈的）', () => {
    expect(mergePet('坏的', pet({ xp: 9 }), '[]', NOW)).toBe(pet({ xp: 9 }));
    expect(mergePet(pet({ xp: 9 }), '坏的', '[]', NOW)).toBe(pet({ xp: 9 }));
  });
});

/* ───────────── 每日一题 ───────────── */

describe('每日一题 sncc.quiz.v1', () => {
  it('做过的题按编号并集：对过就算对、时间取早；连对取大、上次答对取晚（日期不补零也能比）', () => {
    const mine = JSON.stringify({
      done: { q1: { at: 100, ok: false }, q2: { at: 200, ok: true } },
      streak: 2,
      lastOkDay: '2026-12-10',
    });
    const theirs = JSON.stringify({
      done: { q1: { at: 90, ok: true }, q3: { at: 300, ok: false } },
      streak: 5,
      lastOkDay: '2026-12-9', // 每日一题存的日期不补零
    });
    const out = parse<{ done: Record<string, { at: number; ok: boolean }>; streak: number; lastOkDay: string | null }>(mergeQuiz(mine, theirs));
    expect(out.done.q1).toEqual({ at: 90, ok: true }); // 对过就算对，时间取早
    expect(out.done.q2).toEqual({ at: 200, ok: true });
    expect(out.done.q3).toEqual({ at: 300, ok: false });
    expect(out.streak).toBe(5);
    expect(out.lastOkDay).toBe('2026-12-10'); // 12-10 比 12-9 晚，别按文字比出 "9" > "10"
  });
});

/* ───────────── 自建内容 ───────────── */

describe('老师的题库 sncc.custombank.v1', () => {
  it('题目按编号并集，标题留本机的', () => {
    const mine = JSON.stringify({ kind: 'sncc-bank', version: 1, title: '我的班', questions: [{ id: 'a' }, { id: 'b' }] });
    const theirs = JSON.stringify({ kind: 'sncc-bank', version: 1, title: '老师的', questions: [{ id: 'b' }, { id: 'c' }] });
    const out = parse<{ title: string; questions: unknown[] }>(mergeBank(mine, theirs));
    expect(out.title).toBe('我的班');
    expect(out.questions.map((q) => (q as { id: string }).id)).toEqual(['a', 'b', 'c']);
  });
});

describe('自建例程 sncc.customexamples.v1', () => {
  it('按编号并集；并起来超过 4MB 就留本机这份', () => {
    const smallMine = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: [{ id: 'a', project: {} }] });
    const smallTheirs = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: [{ id: 'b', project: {} }] });
    expect(parse<{ examples: unknown[] }>(mergeExamples(smallMine, smallTheirs)).examples.map((e) => (e as { id: string }).id)).toEqual(['a', 'b']);

    const big = 'x'.repeat(2 * 1024 * 1024);
    const mineBig = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: [{ id: 'a', desc: big }] });
    const theirsBig = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: [{ id: 'b', desc: big }] });
    // 两边各 2MB，并起来超 4MB：整份留本机（a），不带存档的 b
    const out = parse<{ examples: Array<{ id: string }> }>(mergeExamples(mineBig, theirsBig));
    expect(out.examples.map((e) => e.id)).toEqual(['a']);
  });
});

describe('曲库 sncc.buzzersong.v1', () => {
  it('曲子按编号并集（超 50 首截掉），正在编辑的还指本机那首', () => {
    const mine = JSON.stringify({ songs: [{ id: 's1', name: '我的' }, { id: 's2', name: '也我的' }], currentId: 's2' });
    const theirs = JSON.stringify({ songs: [{ id: 's3', name: '存档的' }], currentId: 's3' });
    const out = parse<{ songs: Array<{ id: string }>; currentId: string | null }>(mergeSongs(mine, theirs));
    expect(out.songs.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(out.currentId).toBe('s2');
    // 本机正在编辑的那首两边都没有了：指到列表第一首
    const out2 = parse<{ currentId: string | null }>(mergeSongs(JSON.stringify({ songs: [], currentId: 'gone' }), theirs));
    expect(out2.currentId).toBe('s3');
  });
});

describe('小游戏 / 里程碑 / 你画我猜 / 任务卡', () => {
  it('电路找茬：最高分取大、过过的关卡并集、局数取大', () => {
    const out = parse<{ best: number; clearedIds: string[]; runs: number }>(
      mergeSpot(JSON.stringify({ best: 300, clearedIds: ['l1'], runs: 4 }), JSON.stringify({ best: 500, clearedIds: ['l1', 'l2'], runs: 2 })),
    );
    expect(out).toEqual({ best: 500, clearedIds: ['l1', 'l2'], runs: 4 });
  });

  it('趣味里程碑并集，都有的取早的达成时刻', () => {
    const out = parse<Record<string, number>>(mergeMilestones(JSON.stringify({ compile: 10, run: 30 }), JSON.stringify({ compile: 20, save: 40 })));
    expect(out).toEqual({ compile: 10, run: 30, save: 40 });
  });

  it('你画我猜最佳分取大，画到一半的那轮留本机的', () => {
    const mine = JSON.stringify({ v: 1, best: 3, round: { types: ['r'], idx: 0, score: 1, answers: [] } });
    const theirs = JSON.stringify({ v: 1, best: 9 });
    const out = parse<{ best: number; round?: unknown }>(mergeDraw(mine, theirs));
    expect(out.best).toBe(9);
    expect(out.round).toBeDefined();
  });

  it('任务卡的勾选逐位取或（长度不齐也接得上）', () => {
    const mine = JSON.stringify({ t1: [true, false], t2: [false] });
    const theirs = JSON.stringify({ t1: [false, true, false], t3: [true] });
    const out = parse<Record<string, boolean[]>>(mergeTasks(mine, theirs));
    expect(out.t1).toEqual([true, true, false]);
    expect(out.t2).toEqual([false]);
    expect(out.t3).toEqual([true]);
  });
});

/* ───────────── 整份键值的合并 ───────────── */

describe('mergeKeys：整份键值', () => {
  it('当前实验那一组整体跟着「最后编辑时间」晚的那边走', () => {
    const mine = {
      [LAST_EDITED_KEY]: '100',
      'sncc.project.v1': '{"mine":1}',
      'sncc.breakpoints.v1': '[1]',
    };
    const theirs = {
      [LAST_EDITED_KEY]: '200',
      'sncc.project.v1': '{"theirs":1}',
      'sncc.breakpoints.v1': '[2]',
    };
    const out = mergeKeys(mine, theirs, NOW).merged;
    expect(out['sncc.project.v1']).toBe('{"theirs":1}');
    expect(out['sncc.breakpoints.v1']).toBe('[2]');
    // 反过来：本机晚就全留本机的
    const out2 = mergeKeys(theirs, mine, NOW).merged;
    expect(out2['sncc.project.v1']).toBe('{"theirs":1}');
    expect(out2['sncc.breakpoints.v1']).toBe('[2]');
  });

  it('本机偏好（设置 / 皮肤）留本机的，不同步', () => {
    const mine = { 'sncc.settings.v1': '{"theme":"light"}', 'sncc.skin': 'cyber' };
    const theirs = { 'sncc.settings.v1': '{"theme":"dark"}', 'sncc.skin': 'retro' };
    const out = mergeKeys(mine, theirs, NOW).merged;
    expect(out['sncc.settings.v1']).toBe('{"theme":"light"}');
    expect(out['sncc.skin']).toBe('cyber');
  });

  it('只在一边有的键：本机没有的全收存档的，存档没有的留本机的', () => {
    const mine = { 'sncc.custombank.v1': '{"kind":"sncc-bank","version":1,"title":"","questions":[]}' };
    const theirs = { 'sncc.fun.milestones.v1': '{"compile":5}', 'sncc.news.v1': '{"cached":1}' };
    const out = mergeKeys(mine, theirs, NOW).merged;
    expect(out['sncc.fun.milestones.v1']).toBe('{"compile":5}');
    expect(out['sncc.custombank.v1']).toBe(mine['sncc.custombank.v1']);
    expect(out['sncc.news.v1']).toBe('{"cached":1}'); // 没见过的键也先收进来
  });

  it('一样的键原样（不折腾；芯芯的高经验不会被记录折算拉低）', () => {
    // 流水是空的：芯芯的计数器和经验没有可抬的，原样
    const both = { [LEARN_KEY]: '[]', [PET_KEY]: pet({ xp: 500 }) };
    const out = mergeKeys(both, { ...both }, NOW).merged;
    expect(out[LEARN_KEY]).toBe(both[LEARN_KEY]);
    expect(out[PET_KEY]).toBe(both[PET_KEY]);
  });

  it('芯芯的经验跟着合并后的学习记录走（键的顺序不影响结果）', () => {
    // 故意让 pet 排在 learnlog 前面：合并里也要先算学习记录。
    // 两边都没记经验、但流水里有烧录成功：合并后按折算抬上去（30 + 来过一天 5）
    const mine = {
      [PET_KEY]: pet({ xp: 0 }),
      [LEARN_KEY]: JSON.stringify([{ t: 'flash', at: NOW - DAY, ok: true }]),
    };
    const theirs = {
      [PET_KEY]: pet({ xp: 0 }),
      [LEARN_KEY]: JSON.stringify([{ t: 'flash', at: NOW - DAY, ok: true }]),
    };
    const out = parse<{ xp: number }>(mergeKeys(mine, theirs, NOW).merged[PET_KEY]);
    expect(out.xp).toBe(XP.flashOk + XP.appOpenDaily);
  });
});

/* ───────────── 名字 / 班级的冲突 ───────────── */

describe('名字 / 班级冲突', () => {
  it('两边都填了且不一样：放进 conflicts，合并结果先留本机的', () => {
    const mine = { [STUDENT_KEY]: JSON.stringify({ name: '李四', className: '2班' }), [IDENTITY_KEY]: JSON.stringify({ student: '李四', className: '2班' }) };
    const theirs = { [STUDENT_KEY]: JSON.stringify({ name: '张三', className: '2班' }), [IDENTITY_KEY]: JSON.stringify({ student: '张三', className: '3班' }) };
    const r = mergeKeys(mine, theirs, NOW);
    expect(r.conflicts).toEqual([
      { key: STUDENT_KEY, field: 'name', label: '名字', mine: '李四', theirs: '张三' },
      { key: IDENTITY_KEY, field: 'student', label: '名字', mine: '李四', theirs: '张三' },
      { key: IDENTITY_KEY, field: 'className', label: '班级', mine: '2班', theirs: '3班' },
    ]);
    expect(parse<{ name: string }>(r.merged[STUDENT_KEY]).name).toBe('李四');
  });

  it('一边空着就补上另一边的，不算冲突', () => {
    const mine = { [STUDENT_KEY]: JSON.stringify({ name: '', className: '' }) };
    const theirs = { [STUDENT_KEY]: JSON.stringify({ name: '张三', className: '1班' }) };
    const r = mergeKeys(mine, theirs, NOW);
    expect(r.conflicts).toEqual([]);
    expect(r.merged[STUDENT_KEY]).toBe(JSON.stringify({ name: '张三', className: '1班' }));
  });

  it('挑完之后把选择落进去：另一个字段不动', () => {
    const mine = { [STUDENT_KEY]: JSON.stringify({ name: '李四', className: '2班' }) };
    const theirs = { [STUDENT_KEY]: JSON.stringify({ name: '张三', className: '2班' }) };
    const r = mergeKeys(mine, theirs, NOW);
    applyConflictChoice(r.merged, r.conflicts[0], 'theirs');
    expect(r.merged[STUDENT_KEY]).toBe(JSON.stringify({ name: '张三', className: '2班' }));
    applyConflictChoice(r.merged, r.conflicts[0], 'mine');
    expect(r.merged[STUDENT_KEY]).toBe(JSON.stringify({ name: '李四', className: '2班' }));
  });
});

/* ───────────── U 盘模式启动时装档案 ───────────── */

describe('portableBootKeys：U 盘模式启动时把本机现有的和 U 盘里的合成一份', () => {
  it('本机是空的（学校电脑重启还原以后）：装进去的就是 U 盘那份', () => {
    const theirs = { [PET_KEY]: pet({ xp: 300 }), 'sncc.skin': 'a-glass', 'sncc.unknown.future': '{"a":1}' };
    expect(portableBootKeys({}, theirs, NOW)).toEqual(theirs);
  });

  it('U 盘里的比本机旧（家里的正式版和 U 盘版共用同一份本机存储）：本机较新的芯芯进度不被冲掉', () => {
    const mine = { [PET_KEY]: pet({ xp: 500, achievements: { 'first-build': 100, 'first-run': 300 } }), 'sncc.skin': 'default' };
    const theirs = { [PET_KEY]: pet({ xp: 100, achievements: { 'first-build': 50, 'first-flash': 900 } }), 'sncc.skin': 'a-glass' };
    const out = portableBootKeys(mine, theirs, NOW);
    const p = parse<{ xp: number; achievements: Record<string, number> }>(out[PET_KEY]);
    expect(p.xp).toBeGreaterThanOrEqual(500); // 经验取大
    expect(Object.keys(p.achievements).sort()).toEqual(['first-build', 'first-flash', 'first-run']); // 成就取并集
    expect(out['sncc.skin']).toBe('a-glass'); // 偏好跟 U 盘走：U 盘模式的窗口就是「U 盘里的那个人」
  });

  it('本机有、U 盘里没有的键留着（写回 U 盘时就带过去了）；没见过的键 U 盘里有就听 U 盘的', () => {
    const mine = { 'sncc.custombank.v1': '{"x":1}', 'sncc.unknown.future': '{"from":"local"}' };
    const theirs = { 'sncc.unknown.future': '{"from":"usb"}' };
    expect(portableBootKeys(mine, theirs, NOW)).toEqual({ 'sncc.custombank.v1': '{"x":1}', 'sncc.unknown.future': '{"from":"usb"}' });
  });
});
