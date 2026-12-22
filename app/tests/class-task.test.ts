/**
 * 课堂任务卡的逻辑测试：文件格式校验（docs/HOME.md §7）、导出↔导入往返一致、坏文件被拒、
 * 截止时间的黄红判断，以及勾选 / 学生信息 / 页签请求这三个小仓库。
 * （面板和任务条是界面组件，照规矩不走这套，由界面冒烟和无头截图验。）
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

/** 重新载入模块（仓库有缓存，每个用例要一份干净的） */
async function fresh() {
  const types = await import('../src/tasks/types');
  const tasksStore = await import('../src/tasks/store');
  return { types, tasksStore };
}

/** 一张字段齐全的任务卡（照 docs/HOME.md §7 的样例） */
function goodCard(): Record<string, unknown> {
  return {
    kind: 'sncc-task',
    version: 1,
    id: 't-20261217-01',
    title: '把流水灯改成呼吸灯',
    teacher: '王老师',
    createdAt: 1766000000000,
    dueAt: 1766400000000,
    goal: '把流水灯改成呼吸灯：灯的亮度慢慢变、慢慢灭，循环往复',
    steps: ['载入流水灯例程', '把延时 500 毫秒的亮灭改成亮度渐变', '编译运行，看着灯呼吸'],
    tips: '试试占空比从 0 慢慢加到 100 再减回来',
    base: { type: 'example', id: 'flow-led' },
    requirements: [
      { text: '必须用定时器', doneHint: '代码里有 TMOD / TH0' },
      { text: '至少 4 个灯参与', doneHint: '电路里 4 个灯都接在口线上' },
    ],
  };
}

describe('任务卡：格式校验', () => {
  it('字段齐全的卡能过，可空字段缺了就补默认值', async () => {
    const { types } = await fresh();
    const r = types.parseTaskCard(goodCard());
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.task.id).toBe('t-20261217-01');
    expect(r.task.title).toBe('把流水灯改成呼吸灯');
    expect(r.task.base).toEqual({ type: 'example', id: 'flow-led' });
    expect(r.task.requirements).toEqual([
      { text: '必须用定时器', doneHint: '代码里有 TMOD / TH0' },
      { text: '至少 4 个灯参与', doneHint: '电路里 4 个灯都接在口线上' },
    ]);

    const lean = goodCard();
    delete lean.teacher;
    delete lean.tips;
    delete lean.requirements;
    delete lean.dueAt;
    const r2 = types.parseTaskCard(lean);
    expect('error' in r2).toBe(false);
    if ('error' in r2) return;
    expect(r2.task.teacher).toBe('');
    expect(r2.task.tips).toBe('');
    expect(r2.task.requirements).toEqual([]);
    expect(r2.task.dueAt).toBeNull();
  });

  it('基于当前实验的卡（base.type = project）也能过', async () => {
    const { types } = await fresh();
    const card = goodCard();
    card.base = {
      type: 'project',
      project: { name: '我的实验', source: 'void main(){}', circuit: { version: 1, parts: [], wires: [] }, clockHz: 11059200, model: 'small' },
    };
    const r = types.parseTaskCard(card);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.task.base.type).toBe('project');
  });

  it('不是任务卡的都拒：kind 错、version 错、缺 id / 标题 / 目标、步骤或要求格式不对', async () => {
    const { types } = await fresh();
    const bad = (patch: (c: Record<string, unknown>) => void): unknown => {
      const c = goodCard();
      patch(c);
      return c;
    };
    expect('error' in types.parseTaskCard({ ...goodCard(), kind: 'sncc-homework' })).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.kind = 42)))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.version = 2)))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => delete c.id))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.title = '  ')))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => delete c.goal))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.steps = '第一步')))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.steps = [1, 2])))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.requirements = ['用定时器'])))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.requirements = [{ doneHint: '少了正文' }])))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.createdAt = '昨天')))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.dueAt = '周五')))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.base = { type: 'example' })))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.base = { type: 'other' })))).toBe(true);
    expect('error' in types.parseTaskCard(bad((c) => void (c.base = { type: 'project', project: { name: 'x' } })))).toBe(true);
    expect('error' in types.parseTaskCard(null)).toBe(true);
    expect('error' in types.parseTaskCard([goodCard()])).toBe(true);
    expect('error' in types.parseTaskCard('不是对象')).toBe(true);
    // 报错要能直接给学生看：一句中文，不抛异常
    const r = types.parseTaskCard({ ...goodCard(), kind: 'nope' });
    expect('error' in r && r.error.length > 4).toBe(true);
  });
});

describe('任务卡：导出↔导入往返一致', () => {
  it('parse → JSON 字符串 → parse，任务卡一字不差', async () => {
    const { types } = await fresh();
    const first = types.parseTaskCard(goodCard());
    expect('task' in first).toBe(true);
    if (!('task' in first)) return;
    const text = JSON.stringify(first.task, null, 2);
    const second = types.parseTaskCard(JSON.parse(text));
    expect(second).toEqual(first);
  });

  it('整理过的卡（多余字段、首尾空格）往返后是干净的', async () => {
    const { types } = await fresh();
    const messy = goodCard();
    messy.title = ' 呼吸灯任务 ';
    messy.steps = [' 载入例程 ', '', '改代码'];
    messy.requirements = [{ text: ' 用定时器 ', doneHint: undefined, extra: '多余字段' }];
    const r = types.parseTaskCard(messy);
    expect('task' in r).toBe(true);
    if (!('task' in r)) return;
    const again = types.parseTaskCard(JSON.parse(JSON.stringify(r.task)));
    expect(again).toEqual(r);
    expect(r.task.title).toBe('呼吸灯任务');
    expect(r.task.steps).toEqual(['载入例程', '改代码']);
    expect(r.task.requirements).toEqual([{ text: '用定时器', doneHint: '' }]);
  });
});

describe('截止时间的黄红判断', () => {
  it('没定 = none；还早 = ok；不到一天 = soon；过了 = over（边界：正好 24 小时算 soon）', async () => {
    const { types } = await fresh();
    const now = new Date(2026, 11, 17, 10).getTime();
    expect(types.dueStatus(null, now)).toBe('none');
    expect(types.dueStatus(now + 2 * 86400000, now)).toBe('ok');
    expect(types.dueStatus(now + types.DUE_SOON_MS, now)).toBe('soon');
    expect(types.dueStatus(now + types.DUE_SOON_MS - 1, now)).toBe('soon');
    expect(types.dueStatus(now + types.DUE_SOON_MS + 1, now)).toBe('ok');
    expect(types.dueStatus(now - 1, now)).toBe('over');
    expect(types.dueStatus(now - 86400000, now)).toBe('over');
    expect(types.dueStatus(Number.NaN, now)).toBe('none');
  });

  it('给人看的那句话：还早报「X月X日 HH:MM 截止」，快到了报「还剩」，过了报「已截止」', async () => {
    const { types } = await fresh();
    const now = new Date(2026, 11, 17, 10, 30).getTime();
    expect(types.dueText(now + 3 * 86400000, now)).toBe('12月20日 10:30 截止');
    expect(types.dueText(now + 2 * 3600000 + 5 * 60000, now)).toBe('12月17日 12:35（还剩 2 小时 5 分）');
    expect(types.dueText(now + 40 * 60000, now)).toBe('12月17日 11:10（还剩 40 分钟）');
    expect(types.dueText(now - 60000, now)).toBe('12月17日 10:29 已截止');
  });
});

describe('勾选 / 学生信息 / 页签请求', () => {
  it('要求清单的勾选：按任务卡 id 存进 sncc.tasks.v1，别的任务不串', async () => {
    const { types, tasksStore } = await fresh();
    expect(tasksStore.loadChecks('t1', 3)).toEqual([false, false, false]);
    tasksStore.setCheck('t1', 1, true);
    tasksStore.setCheck('t1', 2, true);
    tasksStore.setCheck('t2', 0, true);
    expect(tasksStore.loadChecks('t1', 3)).toEqual([false, true, true]);
    expect(tasksStore.loadChecks('t2', 2)).toEqual([true, false]);
    expect(JSON.parse(store.get('sncc.tasks.v1') ?? '{}')).toHaveProperty('t1');
    // 存过的条数比要求多 / 少都裁到正好
    expect(tasksStore.loadChecks('t1', 2)).toEqual([false, true]);
    expect(tasksStore.loadChecks('t3', 1)).toEqual([false]);
  });

  it('勾选存档坏了（不是对象 / 里面混着不是数组的）当没有处理', async () => {
    store.set('sncc.tasks.v1', '{"t1": "yes", "t2": [true, 3], "t3": [false, true]}');
    const { tasksStore } = await fresh();
    expect(tasksStore.loadChecks('t1', 1)).toEqual([false]);
    expect(tasksStore.loadChecks('t2', 2)).toEqual([false, false]);
    expect(tasksStore.loadChecks('t3', 2)).toEqual([false, true]);
  });

  it('名字和班级只填一遍：两个老键一起写（sncc.student.v1 + sncc.report.identity.v1），下次自动带上；两份都坏了才是空的', async () => {
    const { tasksStore } = await fresh();
    tasksStore.saveStudent({ name: '张三', className: '单片机 1 班' });
    expect(tasksStore.loadStudent()).toEqual({ name: '张三', className: '单片机 1 班' });
    expect(JSON.parse(store.get('sncc.report.identity.v1') ?? '{}')).toEqual({ student: '张三', className: '单片机 1 班' });
    // 交作业那份坏了：拿学习记录那份顶上（以前各存各的，学生得填两遍；现在互为后备）
    store.set('sncc.student.v1', '{坏掉的');
    expect(tasksStore.loadStudent()).toEqual({ name: '张三', className: '单片机 1 班' });
    store.set('sncc.report.identity.v1', '[]');
    expect(tasksStore.loadStudent()).toEqual({ name: '', className: '' });
    store.set('sncc.student.v1', '{"name": 42, "className": "x"}');
    expect(tasksStore.loadStudent()).toEqual({ name: '', className: 'x' });
    // 只有旧版软件留下的学习记录身份（没填班级）：也认
    store.set('sncc.student.v1', '{"name":"   ","className":""}');
    store.set('sncc.report.identity.v1', '{"student":"李四"}');
    expect(tasksStore.loadStudent()).toEqual({ name: '李四', className: '' });
  });

  it('交作业的提交编号：每份作业一个、记在 sncc.submission.v1；同一个作业重交拿到的还是那一个；存档坏了 / 存不进去也不耽误交', async () => {
    const { tasksStore } = await fresh();
    const a = tasksStore.loadSubmissionId('t1');
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(tasksStore.loadSubmissionId('t1')).toBe(a);
    const b = tasksStore.loadSubmissionId('t2');
    expect(b).not.toBe(a);
    expect(JSON.parse(store.get('sncc.submission.v1') ?? '{}')).toEqual({ t1: a, t2: b });
    store.set('sncc.submission.v1', '{"t1": 42, "t9": "keep"}');
    expect(tasksStore.loadSubmissionId('t9')).toBe('keep');
    expect(tasksStore.loadSubmissionId('t1')).toMatch(/^[0-9a-f]{24}$/);
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('写满了');
      },
    });
    expect(tasksStore.loadSubmissionId('t1')).toMatch(/^[0-9a-f]{24}$/);
  });

  it('页签请求：每次 n +1；带「交作业」的请求 submitFocus 只被消费一次', async () => {
    const { tasksStore } = await fresh();
    expect(tasksStore.getTabRequest()).toEqual({ tab: 'do', n: 0, submitFocus: 0 });
    tasksStore.requestTaskTab('make');
    expect(tasksStore.getTabRequest()).toEqual({ tab: 'make', n: 1, submitFocus: 0 });
    expect(tasksStore.consumeSubmitFocusRequest()).toBe(false);
    tasksStore.requestTaskTab('do', true);
    const req = tasksStore.getTabRequest();
    expect(req.tab).toBe('do');
    expect(req.n).toBe(2);
    expect(req.submitFocus).toBe(1);
    expect(tasksStore.consumeSubmitFocusRequest()).toBe(true);
    expect(tasksStore.consumeSubmitFocusRequest()).toBe(false);
    tasksStore.requestTaskTab('do');
    expect(tasksStore.consumeSubmitFocusRequest()).toBe(false);
  });
});

describe('作业文件与文件名', () => {
  it('作业文件字段齐全（docs/HOME.md §7），往返 parse 不变', async () => {
    const { types } = await fresh();
    const hw = types.buildHomeworkFile({
      task: { id: 't-20261217-01', title: '把流水灯改成呼吸灯' },
      student: '张三',
      className: '单片机 1 班',
      note: '老师我改了三版',
      submittedAt: 1766100000000,
      project: { name: '呼吸灯', source: 'void main(){}', circuit: { version: 1, parts: [], wires: [] }, clockHz: 11059200, model: 'small' },
      summary: { quizOk: 3, quizDone: 5, flashCount: 1, runCount: 7, examplesRun: ['led-blink'] },
      quizDetail: [{ id: 'q12', ok: true, at: 1766000000000 }],
    });
    expect(hw.kind).toBe('sncc-homework');
    expect(hw.version).toBe(1);
    expect(hw.taskId).toBe('t-20261217-01');
    expect(hw.student).toBe('张三');
    expect(hw.summary).toEqual({ quizOk: 3, quizDone: 5, flashCount: 1, runCount: 7, examplesRun: ['led-blink'] });
    // 作业文件不是任务卡（kind 不一样），任务卡的校验要认出来并拒掉
    const asCard = types.parseTaskCard(JSON.parse(JSON.stringify(hw)));
    expect('error' in asCard).toBe(true);
    // 作业文件本身的往返：字符串进出不丢字段
    const back = JSON.parse(JSON.stringify(hw));
    expect(back).toEqual(hw);
  });

  it('isTaskFile：认 .sncctask.json 结尾（大小写都行）；.sncc.json 的实验文件不算', async () => {
    const { types } = await fresh();
    expect(types.isTaskFile('呼吸灯任务.sncctask.json')).toBe(true);
    expect(types.isTaskFile('TASK.SNCCTASK.JSON')).toBe(true);
    expect(types.isTaskFile('我的实验.sncc.json')).toBe(false);
    expect(types.isTaskFile('作业.sncchomework.json')).toBe(false);
    expect(types.isTaskFile('x.json')).toBe(false);
  });

  it('任务编号长得像 t-20261217-xx；文件名里 Windows 不认的字符换掉', async () => {
    const { types } = await fresh();
    const id = types.newTaskId(new Date(2026, 11, 17).getTime());
    expect(id).toMatch(/^t-20261217-[0-9a-z]{2}$/);
    expect(types.sanitizeFileName('呼吸灯/任务:一?')).toBe('呼吸灯_任务_一_');
  });
});
