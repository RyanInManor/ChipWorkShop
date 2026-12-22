/**
 * q27（2026-12-18）作业配错 + 成绩单烧录成功数 的回归测试。
 *
 * ① 换作业不再配错：学生开着一份作业，又拖进第二份、在「现在的实验还没保存」的确认框里选了「回去保存」——
 *    修复前 openTaskFile 先 setCurrentTask(新作业) 再 startTaskWork()，后者失败时不回滚：
 *    作业条已经换成新作业、工作台还是旧实验，这时「交作业」会把旧实验配上新作业的编号。
 *    这里直接调 openTaskFile，用 mock 让载入失败（等价于学生选「回去保存」），断言「现在做着的作业」没被换掉。
 * ② 成绩单的烧录列：交作业的文件带上 flashOk（成功数），老师那边读得到；老作业文件没这个字段时标成「不知道」，
 *    界面显示「—」而不是假的 0（显示在 TeacherCollect，靠 ReportEntry / MergedStudent 上的 flashOkKnown）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** mock 里控制 loadExample / parseProjectContent 的开关（vi.hoisted：vi.mock 的工厂里要用） */
const mocks = vi.hoisted(() => ({
  /** loadExample 回这个值：false = 学生在确认框里选了「回去保存」（或载入失败） */
  loadOk: true,
  loadCalls: 0,
  /** parseProjectContent 回错（= 卡里带的那份实验坏了） */
  parseError: null as string | null,
}));

vi.mock('../src/actions', () => ({
  loadExample: async () => {
    mocks.loadCalls += 1;
    return mocks.loadOk;
  },
  parseProjectContent: (input: { project: unknown }) => {
    if (mocks.parseError) return { error: mocks.parseError };
    const pr = (input.project ?? {}) as { name?: string };
    return { project: input.project, name: pr.name ?? '实验' };
  },
}));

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
  mocks.loadOk = true;
  mocks.loadCalls = 0;
  mocks.parseError = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** 重新载入模块（仓库有缓存，每个用例要一份干净的） */
async function fresh() {
  const actions = await import('../src/tasks/actions');
  const tasksStore = await import('../src/tasks/store');
  const types = await import('../src/tasks/types');
  return { actions, tasksStore, types };
}

/** 一张字段齐全的任务卡（照 docs/HOME.md §7，基础例程用真实存在的 flow-led） */
function card(id: string, title: string, base: Record<string, unknown> = { type: 'example', id: 'flow-led' }): Record<string, unknown> {
  return {
    kind: 'sncc-task',
    version: 1,
    id,
    title,
    teacher: '王老师',
    createdAt: 1766000000000,
    dueAt: null,
    goal: '把流水灯改成呼吸灯',
    steps: [],
    tips: '',
    base,
    requirements: [],
  };
}

/** 任务卡包成 File（openTaskFile 吃的就是拖进来的 File） */
function taskFile(cardObj: Record<string, unknown>, name = '作业.sncctask.json'): File {
  return new File([JSON.stringify(cardObj)], name, { type: 'application/json' });
}

describe('q27 ①：开不成的时候「现在做着的作业」保持原来那份', () => {
  it('学生选了「回去保存」（载入被退回）：作业条还是原来那份，新作业没有顶上来', async () => {
    const { actions, tasksStore } = await fresh();
    // 先开着第一份（载入成功）
    expect(await actions.openTaskFile(taskFile(card('t-A', '流水灯'), '甲.sncctask.json'))).toBeNull();
    expect(tasksStore.getTask()?.id).toBe('t-A');
    // 拖进第二份：这次载入失败（= 学生在确认框里选了「回去保存」）
    mocks.loadOk = false;
    expect(await actions.openTaskFile(taskFile(card('t-B', '数码管'), '乙.sncctask.json'))).toBeNull();
    // ★关键断言：现在做着的作业还是第一份。修复前这里已经变成 t-B（作业条和工作台对不上）
    expect(tasksStore.getTask()?.id).toBe('t-A');
    expect(tasksStore.getTask()?.title).toBe('流水灯');
  });

  it('原来没开着作业、又开不成：保持没有，别把开一半的作业留下', async () => {
    const { actions, tasksStore } = await fresh();
    mocks.loadOk = false;
    expect(await actions.openTaskFile(taskFile(card('t-B', '数码管')))).toBeNull();
    expect(tasksStore.getTask()).toBeNull();
  });

  it('基础例程找不到：作业没换、也没去载入（提示过例程的事就不该再动工作台）', async () => {
    const { actions, tasksStore } = await fresh();
    expect(await actions.openTaskFile(taskFile(card('t-A', '流水灯')))).toBeNull();
    const before = mocks.loadCalls;
    expect(await actions.openTaskFile(taskFile(card('t-B', '数码管', { type: 'example', id: 'no-such-example' }), '乙.sncctask.json'))).toBeNull();
    expect(tasksStore.getTask()?.id).toBe('t-A');
    expect(mocks.loadCalls).toBe(before);
  });

  it('卡里带的那份实验坏了：作业没换、也没去载入', async () => {
    const { actions, tasksStore } = await fresh();
    expect(await actions.openTaskFile(taskFile(card('t-A', '流水灯')))).toBeNull();
    const before = mocks.loadCalls;
    mocks.parseError = '作业里带的那份实验不完整';
    const badBase = { type: 'project', project: { name: '坏实验', source: 'void main(){}', circuit: { version: 1, parts: [], wires: [] } } };
    expect(await actions.openTaskFile(taskFile(card('t-B', '数码管', badBase), '乙.sncctask.json'))).toBeNull();
    expect(tasksStore.getTask()?.id).toBe('t-A');
    expect(mocks.loadCalls).toBe(before);
  });

  it('开成了才换：载入成功后「现在做着的作业」才是新那份', async () => {
    const { actions, tasksStore } = await fresh();
    expect(await actions.openTaskFile(taskFile(card('t-A', '流水灯')))).toBeNull();
    expect(await actions.openTaskFile(taskFile(card('t-B', '数码管'), '乙.sncctask.json'))).toBeNull();
    expect(tasksStore.getTask()?.id).toBe('t-B');
    expect(mocks.loadCalls).toBe(2);
  });
});

/** 一份作业文件的内容（summary 想带什么字段就在 summary 里补） */
function homeworkJson(summary: Record<string, unknown>): Record<string, unknown> {
  return {
    kind: 'sncc-homework',
    version: 1,
    taskId: 't-1',
    taskTitle: '作业一',
    student: '张三',
    className: '单片机 1 班',
    submittedAt: 2000,
    summary,
    quizDetail: [],
  };
}

describe('q27 ②：成绩单能看出烧录成功几次', () => {
  /** model 模块（每次重新载入，和上面的 fresh 一个道理） */
  async function modelFresh() {
    return await import('../src/report/model');
  }

  it('新版作业文件带 flashOk：老师那边读得到，标记成「知道」', async () => {
    const model = await modelFresh();
    const r = model.parseReportFile(JSON.stringify(homeworkJson({ flashCount: 3, flashOk: 2 })), 'a.json');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry.stats.flashCount).toBe(3);
    expect(r.entry.stats.flashOk).toBe(2);
    expect(r.entry.flashOkKnown).toBe(true);
  });

  it('老作业文件没有 flashOk：不装成 0，标记成「不知道」（界面显示「—」）', async () => {
    const model = await modelFresh();
    const r = model.parseReportFile(JSON.stringify(homeworkJson({ flashCount: 3 })), 'a.json');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry.stats.flashCount).toBe(3);
    expect(r.entry.flashOkKnown).toBe(false);
  });

  it('学习记录文件（.snccreport.json）一直带全套数字：永远算「知道」', async () => {
    const model = await modelFresh();
    const r = model.parseReportFile(JSON.stringify({ kind: 'sncc-report', version: 1, student: '张三', className: '1班', exportedAt: 1000, stats: { flashCount: 2, flashOk: 1 } }), 'a.json');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry.flashOkKnown).toBe(true);
  });

  it('按学生合并：有一份知道就显示那个数；全都不知道才是「—」', async () => {
    const model = await modelFresh();
    const old1 = model.parseReportFile(JSON.stringify(homeworkJson({ flashCount: 3 })), '旧作业.json');
    const old2 = model.parseReportFile(JSON.stringify(homeworkJson({ flashCount: 3 })), '旧作业2.json');
    const [nobody] = model.mergeEntries([old1.ok ? old1.entry : null, old2.ok ? old2.entry : null].filter((x): x is NonNullable<typeof x> => !!x));
    expect(nobody.flashOkKnown).toBe(false);

    const report = model.parseReportFile(
      JSON.stringify({ kind: 'sncc-report', version: 1, student: '张三', className: '单片机 1 班', exportedAt: 3000, stats: { flashCount: 5, flashOk: 4 } }),
      '记录.json',
    );
    const [someone] = model.mergeEntries([old1.ok ? old1.entry : null, report.ok ? report.entry : null].filter((x): x is NonNullable<typeof x> => !!x));
    expect(someone.flashOkKnown).toBe(true);
    expect(someone.stats.flashOk).toBe(4);
    expect(someone.stats.flashCount).toBe(5);
  });

  it('交作业文件构造时带 flashOk，老师解析这份文件数字对得上（types → model 闭环）', async () => {
    const { types } = await fresh();
    const hw = types.buildHomeworkFile({
      task: { id: 't-A', title: '流水灯' },
      student: '张三',
      className: '1班',
      note: '',
      submittedAt: 1000,
      project: { name: 'x', source: 'void main(){}', circuit: { version: 1, parts: [], wires: [] }, clockHz: 11059200, model: 'small' },
      summary: { quizOk: 0, quizDone: 0, flashCount: 2, flashOk: 1, runCount: 0, examplesRun: [] },
      quizDetail: [],
    });
    expect(hw.summary.flashOk).toBe(1);
    const model = await modelFresh();
    const r = model.parseReportFile(JSON.stringify(hw), 'a.json');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry.stats.flashOk).toBe(1);
    expect(r.entry.flashOkKnown).toBe(true);
  });
});
