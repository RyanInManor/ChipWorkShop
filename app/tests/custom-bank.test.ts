/**
 * 老师工具三「题库例程」（custom-bank）的逻辑测试：
 * - 题库文件 .snccbank.json 的校验与往返；坏文件被拒、报错说人话；
 * - 编号（id）和自带题库 / 文件内部重复时自动改名；
 * - 插座：登记 provider 后 allQuestions(QUIZ) 里多出老师的题，「答过就顺延」照常工作；
 * - 例程：.sncc.json 校验、本机存取往返、坏存档跳过、容量超限不崩；
 * - openCustomExample 按 id 找到例程并调 loadExample（在真界面里打开由无头截图另验）。
 * （面板组件照工程规矩不走这套。）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/store';
import type { BankQuestion } from '../src/teacherkit/store';

/** loadExample 会开确认对话框、整体换工程——单测里只关心“找没找到、传没传对”，真开由无头截图验 */
vi.mock('../src/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/actions')>();
  return { ...actual, loadExample: vi.fn(async () => true) };
});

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

/** 一道长得对的题 */
const q = (id: string, over: Partial<{ stem: string; answer: 0 | 1 | 2 | 3 }> = {}): BankQuestion => ({
  id,
  stem: over.stem ?? `题 ${id}`,
  options: ['甲', '乙', '丙', '丁'],
  answer: over.answer ?? 0,
  explain: '因为',
  difficulty: 1,
  tags: ['口线'],
});

const validProject: Project = {
  name: '流水灯',
  source: '#include <reg52.h>\r\nvoid main() { P1 = 0x00; }',
  circuit: { version: 1, parts: [{ id: 'led1', type: 'led', x: 0, y: 0, props: {} }], wires: [] },
  clockHz: 11059200,
  model: 'small',
};

const bankFile = (questions: unknown[], title = '测试题库') => JSON.stringify({ kind: 'sncc-bank', version: 1, title, questions });

describe('题库文件：校验与往返', () => {
  it('导出再导入，题目原样回来；本机存档也读得回来', async () => {
    const tk = await import('../src/teacherkit/store');
    const qs = [q('t1'), q('t2', { answer: 2 })];
    expect(tk.saveBank('一班题库', qs)).toEqual({ ok: true });
    expect(tk.loadBank()).toEqual({ title: '一班题库', questions: qs });

    const r = tk.parseBankFile(tk.bankToJson('一班题库', qs));
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    expect(r.title).toBe('一班题库');
    expect(r.questions).toEqual(qs);
    expect(r.renamed).toBe(0);
  });

  it('坏文件被拒，报错说人话', async () => {
    const tk = await import('../src/teacherkit/store');
    const cases: [string, string, RegExp][] = [
      ['空文件', '', /空的/],
      ['不是 JSON', '这不是一个{JSON', /打不开/],
      ['开头就不对', JSON.stringify({ sncc: '1' }), /不是芯工坊的题库文件/],
      ['缺题目列表', JSON.stringify({ kind: 'sncc-bank', version: 1 }), /没有题目列表/],
      ['题干空着', bankFile([q('x'), { id: 'y', stem: '', options: ['甲', '乙', '丙', '丁'], answer: 0 }]), /第 2 道题/],
      ['选项只有 3 个', bankFile([{ id: 'x', stem: 's', options: ['甲', '乙', '丙'], answer: 0 }]), /选项/],
      ['正确答案越界', bankFile([{ id: 'x', stem: 's', options: ['甲', '乙', '丙', '丁'], answer: 4 }]), /正确答案/],
      ['超过 300 道', bankFile(Array.from({ length: 301 }, (_, i) => q(`x${i}`))), /最多存 300 道/],
    ];
    for (const [name, text, want] of cases) {
      const r = tk.parseBankFile(text);
      expect(r.ok, name).toBe(false);
      const message = r.ok === false ? r.error : '';
      expect(message, name).toMatch(want);
    }
  });

  it('编号和自带题库重复、文件内部重复：自动改名并数出来', async () => {
    const tk = await import('../src/teacherkit/store');
    const quiz = await import('../src/daily/quiz');
    const r = tk.parseBankFile(bankFile([q('kou01'), q('kou01'), q('my-q1')]));
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    // kou01 是自带题库占过的 → -2；第二道 kou01 和刚改的名也撞了 → -3；自己的编号不动
    expect(r.questions.map((x) => x.id)).toEqual(['kou01-2', 'kou01-3', 'my-q1']);
    expect(r.renamed).toBe(2);
    // 改完的编号和自带题库绝不重号，题与题之间也不重号
    const ids = new Set(r.questions.map((x) => x.id));
    expect(ids.size).toBe(r.questions.length);
    for (const builtin of quiz.QUIZ) expect(ids.has(builtin.id)).toBe(false);
  });

  it('手工写的文件缺 explain / 难度 / 标签：能导入，给默认值', async () => {
    const tk = await import('../src/teacherkit/store');
    const r = tk.parseBankFile(bankFile([{ id: 'x1', stem: 's', options: ['甲', '乙', '丙', '丁'], answer: 1 }]));
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    expect(r.questions[0]).toMatchObject({ id: 'x1', explain: '', difficulty: 2, tags: [] });
  });

  it('本机存档坏掉：当没有，不让软件带停', async () => {
    const tk = await import('../src/teacherkit/store');
    store.set(tk.BANK_KEY, '{{{不是JSON');
    expect(tk.loadBank()).toEqual({ title: '', questions: [] });
  });
});

describe('插座：老师的题进题池', () => {
  it('登记 provider 后 allQuestions(QUIZ) 多出老师的题，排在最前面', async () => {
    const tk = await import('../src/teacherkit/store');
    const shared = await import('../src/home/shared');
    const { QUIZ } = await import('../src/daily/quiz');

    expect(shared.allQuestions(QUIZ)).toHaveLength(QUIZ.length);
    expect(tk.saveBank('tb', [q('teach-1'), q('teach-2')])).toEqual({ ok: true });
    shared.setExtraQuestionsProvider(() => tk.loadBank().questions as never);

    const all = shared.allQuestions(QUIZ);
    expect(all).toHaveLength(QUIZ.length + 2);
    expect(all[0].id).toBe('teach-1');
    expect(all.slice(2)).toEqual(QUIZ);

    // 注销 provider 就回到只有自带的
    shared.setExtraQuestionsProvider(null);
    expect(shared.allQuestions(QUIZ)).toHaveLength(QUIZ.length);
  });

  it('「答过就顺延」在带老师题的题池上照样工作', async () => {
    const tk = await import('../src/teacherkit/store');
    const shared = await import('../src/home/shared');
    const { QUIZ, nextQuizIndex } = await import('../src/daily/quiz');
    expect(tk.saveBank('tb', [q('teach-1')])).toEqual({ ok: true });
    shared.setExtraQuestionsProvider(() => tk.loadBank().questions as never);

    const questions = shared.allQuestions(QUIZ);
    const today = nextQuizIndex({}, questions);
    const done = { [questions[today].id]: 1 };
    const next = nextQuizIndex(done, questions);
    expect(next).not.toBe(today);
    expect(questions[next].id in done).toBe(false);
  });
});

describe('例程：校验、存取、容量', () => {
  it('.sncc.json 校验：像实验文件的能进，不像的说人话', async () => {
    const actions = await import('../src/actions');
    const ok = actions.parseProjectContent(JSON.stringify({ sncc: '1', project: validProject }));
    expect(ok).toHaveProperty('project');
    const bad = actions.parseProjectContent(JSON.stringify({ sncc: '1' }));
    expect('error' in bad ? bad.error : '').toMatch(/实验文件/);
    const junk = actions.parseProjectContent('这不是{JSON');
    expect('error' in junk ? junk.error : '').toMatch(/打不开/);
  });

  it('例程存取往返；编号一律 custom- 打头，不撞自带例程', async () => {
    const tk = await import('../src/teacherkit/store');
    const { EXAMPLES } = await import('../src/examples');
    const ex = tk.addCustomExample(validProject, '老师的流水灯', '第一个例程');
    expect(ex.id.startsWith('custom-')).toBe(true);
    for (const builtin of EXAMPLES) expect(builtin.id).not.toBe(ex.id);
    expect(tk.saveCustomExamples([ex])).toEqual({ ok: true });
    const loaded = tk.loadCustomExamples();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({ name: '老师的流水灯', desc: '第一个例程' });
    expect(loaded[0].project.source).toBe(validProject.source);
    expect(loaded[0].project.circuit.parts).toHaveLength(1);
  });

  it('坏存档、坏条目被跳过；缺名字的用工程名顶上', async () => {
    const tk = await import('../src/teacherkit/store');
    store.set(tk.EXAMPLES_KEY, '不是{JSON');
    expect(tk.loadCustomExamples()).toEqual([]);
    store.set(
      tk.EXAMPLES_KEY,
      JSON.stringify({
        kind: 'sncc-examples',
        version: 1,
        examples: [null, 3, { id: 'no-project' }, { id: 'c1', name: '好例程', desc: '', project: validProject }],
      }),
    );
    const list = tk.loadCustomExamples();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('c1');
    // 名字缺了 → 工程自己的名字顶上
    store.set(tk.EXAMPLES_KEY, JSON.stringify({ kind: 'sncc-examples', version: 1, examples: [{ id: 'c2', project: validProject }] }));
    expect(tk.loadCustomExamples()[0].name).toBe('流水灯');
  });

  it('容量超限：拒绝保存、不动存档；本机存储写不进也不崩', async () => {
    const tk = await import('../src/teacherkit/store');
    const big = { ...validProject, source: 'x'.repeat(4.2 * 1024 * 1024) };
    const r = tk.saveCustomExamples([tk.addCustomExample(big)]);
    expect(r.ok).toBe(false);
    const message = r.ok === false ? r.error : '';
    expect(message).toMatch(/太大/);
    expect(store.has(tk.EXAMPLES_KEY)).toBe(false);

    // setItem 直接抛错（存储满了的最后一道保险）也不崩
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    expect(tk.saveCustomExamples([tk.addCustomExample(validProject)]).ok).toBe(false);
    expect(tk.saveBank('tb', [q('x')]).ok).toBe(false);
  });
});

describe('openCustomExample：打开老师的例程', () => {
  it('按 id 找到例程，把显示名和工程交给 loadExample；没有的 id 回 false', async () => {
    const tkIndex = await import('../src/teacherkit/index');
    const actions = await import('../src/actions');
    const mockLoad = vi.mocked(actions.loadExample);

    const ex = tkIndex.addCustomExample(validProject, '老师的流水灯例程');
    expect(tkIndex.saveCustomExamples([ex])).toEqual({ ok: true });

    await expect(tkIndex.openCustomExample(ex.id)).resolves.toBe(true);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockLoad.mock.calls[0][0]).toBe('老师的流水灯例程');
    expect(mockLoad.mock.calls[0][1]).toMatchObject({ name: '老师的流水灯例程', source: validProject.source, clockHz: validProject.clockHz });
    // 开成功就切进工作台（面板可能开在启动页上）
    const { appStore } = await import('../src/store');
    expect(appStore.get().view).toBe('work');

    mockLoad.mockClear();
    await expect(tkIndex.openCustomExample('no-such-id')).resolves.toBe(false);
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
