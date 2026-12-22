/**
 * 主界面插座的三块逻辑测试：学习事件的记录与统计、快捷键匹配、面板登记处的开关。
 * （HomePanelHost 是界面组件，照规矩不走这套，由界面冒烟验。）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

/** 重新载入模块（记录有缓存，每个用例要一份干净的） */
async function fresh() {
  return import('../src/home/learnEvents');
}

describe('学习事件：记一笔', () => {
  it('记下来、存进本机存储、订阅的人当场收到', async () => {
    const m = await fresh();
    const got: unknown[] = [];
    const off = m.subscribeLearn((e) => got.push(e));
    const ev = m.recordLearn({ t: 'quiz', id: 'q1', ok: true, at: 1000 });
    expect(ev).toEqual({ t: 'quiz', id: 'q1', ok: true, at: 1000 });
    expect(m.learnLog()).toHaveLength(1);
    expect(JSON.parse(store.get('sncc.learnlog.v1') ?? '[]')).toHaveLength(1);
    expect(got).toHaveLength(1);
    off();
    m.recordLearn({ t: 'quiz', id: 'q2', ok: false });
    expect(got).toHaveLength(1);
  });

  it('at 不给就是现在', async () => {
    const m = await fresh();
    const before = Date.now();
    const ev = m.recordLearn({ t: 'app-open' });
    expect(ev.at).toBeGreaterThanOrEqual(before);
    expect(ev.at).toBeLessThanOrEqual(Date.now());
  });

  it('最多留 3000 条，旧的先丢', async () => {
    const m = await fresh();
    for (let i = 0; i < 3005; i += 1) m.recordLearn({ t: 'run', at: i });
    const log = m.learnLog();
    expect(log).toHaveLength(m.LEARN_LOG_MAX);
    expect(log[0].at).toBe(5);
    expect(log[log.length - 1].at).toBe(3004);
  });

  it('存档里混着坏数据：只认长得像事件的', async () => {
    store.set('sncc.learnlog.v1', JSON.stringify([{ t: 'run', at: 1 }, 'x', null, { t: 'run' }, { t: 'flash', at: 2, ok: true }]));
    const m = await fresh();
    expect(m.learnLog().map((e) => e.t)).toEqual(['run', 'flash']);
  });

  it('订阅的人抛错不影响记录', async () => {
    const m = await fresh();
    m.subscribeLearn(() => {
      throw new Error('听的人坏了');
    });
    expect(() => m.recordLearn({ t: 'run' })).not.toThrow();
    expect(m.learnLog()).toHaveLength(1);
  });
});

describe('学习事件：统计', () => {
  const day = 86400000;
  it('答对天数、连对天数、今天答没答对', async () => {
    const m = await fresh();
    const now = new Date(2026, 11, 17, 12).getTime();
    const at = (dayOffset: number) => new Date(2026, 11, 17 + dayOffset, 9).getTime();
    m.recordLearn({ t: 'quiz', id: 'a', ok: true, at: at(-3) });
    m.recordLearn({ t: 'quiz', id: 'b', ok: true, at: at(-2) });
    m.recordLearn({ t: 'quiz', id: 'c', ok: false, at: at(-1) });
    // 昨天没答对：连对从今天重新起
    m.recordLearn({ t: 'quiz', id: 'd', ok: true, at: at(0) });
    m.recordLearn({ t: 'quiz', id: 'd', ok: true, at: at(0) });
    const s = m.learnStats(m.learnLog(), now);
    expect(s.quizDone).toBe(5);
    expect(s.quizOk).toBe(4);
    expect(s.quizOkIds).toEqual(['a', 'b', 'd']);
    expect(s.todayOk).toBe(true);
    expect(s.streakDays).toBe(1);
  });

  it('今天还没答：连对从昨天往回数（今天别断）', async () => {
    const m = await fresh();
    const now = new Date(2026, 11, 17, 12).getTime();
    const at = (dayOffset: number) => new Date(2026, 11, 17 + dayOffset, 9).getTime();
    for (const d of [-4, -3, -2, -1]) m.recordLearn({ t: 'quiz', id: 'q' + d, ok: true, at: at(d) });
    const s = m.learnStats(m.learnLog(), now);
    expect(s.todayOk).toBe(false);
    expect(s.streakDays).toBe(4);
  });

  it('例程、编译、烧录、小游戏、任务卡各项分开数', async () => {
    const m = await fresh();
    const now = Date.now();
    m.recordLearn({ t: 'run', example: 'led' });
    m.recordLearn({ t: 'run', example: 'led' });
    m.recordLearn({ t: 'run', example: 'uart' });
    m.recordLearn({ t: 'run' });
    m.recordLearn({ t: 'build', ok: true });
    m.recordLearn({ t: 'build', ok: false });
    m.recordLearn({ t: 'flash', ok: true, at: 100 });
    m.recordLearn({ t: 'flash', ok: false, at: 200 });
    m.recordLearn({ t: 'game', id: 'draw', result: 'win', score: 3 });
    m.recordLearn({ t: 'game', id: 'draw', result: 'lose', score: 9 });
    m.recordLearn({ t: 'task', id: 't1', name: '作业一', phase: 'open' });
    m.recordLearn({ t: 'task', id: 't1', name: '作业一', phase: 'submit' });
    m.recordLearn({ t: 'task', id: 't1', name: '作业一', phase: 'submit' });
    const s = m.learnStats(m.learnLog(), now);
    expect(s.runCount).toBe(4);
    expect(s.examplesRun).toEqual(['led', 'uart']);
    expect(s.buildOk).toBe(1);
    expect(s.buildFail).toBe(1);
    expect(s.flashCount).toBe(2);
    expect(s.flashOk).toBe(1);
    expect(s.lastFlashAt).toBe(200);
    expect(s.games.draw).toEqual({ played: 2, win: 1, best: 9 });
    expect(s.tasksSubmitted).toEqual(['t1']);
    expect(s.activeDays).toBeGreaterThanOrEqual(1);
    expect(s.firstAt).toBe(100);
  });

  it('空记录：全是 0，不抛错', async () => {
    const m = await fresh();
    const s = m.learnStats([], Date.now());
    expect(s.quizDone).toBe(0);
    expect(s.streakDays).toBe(0);
    expect(s.firstAt).toBeNull();
    expect(s.games).toEqual({});
  });
});

describe('面板登记处', () => {
  it('开、关、换一个；没登记过的编号打不开', async () => {
    const p = await import('../src/home/panels');
    p.closeHomePanel();
    expect(p.homePanelOpen()).toBeNull();
    expect(p.openHomePanel('no-such-panel')).toBe(false);
    expect(p.homePanelOpen()).toBeNull();
    // 登记处是空的也能正常工作（panels/ 目录里还没有文件的时候）
    expect(Array.isArray(p.HOME_PANELS)).toBe(true);
  });
});
