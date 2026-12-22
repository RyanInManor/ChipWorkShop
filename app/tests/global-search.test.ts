/**
 * 全局搜索的逻辑测试。面板组件本身是界面，照规矩不走这套（由无头截图验）：
 * 这里守匹配打分、分组截取、最近打开的存取、例程关键词、题库来源和「key 找回题目」。
 * 测试环境是 node：来源模块会被 search.ts 的 glob 一并载入（里面引到了界面模块），
 * 所以先把 document / location / localStorage 用最小的桩立起来。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchEntry } from '../src/home/search';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  // skins/index.ts 在模块顶层就碰 document（挂皮肤），sfx.ts 会挂事件监听；node 环境给个最小桩
  vi.stubGlobal('document', {
    documentElement: { dataset: {} as Record<string, string> },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  vi.stubGlobal('location', { search: '' });
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const entry = (key: string, title: string, group: string, keywords: string[] = []): SearchEntry => ({
  key,
  title,
  group,
  keywords,
  run: () => undefined,
});

describe('匹配（home/search.ts）', () => {
  it('标题开头命中 > 标题中间 > 副标题 > 只在关键词里', async () => {
    const { matchEntry } = await import('../src/home/search');
    const a = matchEntry(entry('x:a', '流水灯', '例程'), '流水灯');
    const b = matchEntry(entry('x:b', '经典流水灯实验', '例程'), '流水灯');
    const c = matchEntry(entry('x:c', '别的', '例程', ['流水灯']), '流水灯');
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
    expect(c).toBeGreaterThan(0);
  });

  it('拼音首字母、俗称放在 keywords 里也能搜到（流水灯 → lsd / 跑马灯；led 也在结果前排）', async () => {
    const { searchEntries } = await import('../src/home/search');
    const ex = await import('../src/home/searchSources/builtin-examples');
    const list = ex.default();
    const flow = list.find((e) => e.key === 'example:flow-led');
    for (const q of ['lsd', '跑马灯', '流水']) {
      const hit = searchEntries(list, q, 5)[0];
      expect(hit, `搜索词「${q}」应该先命中流水灯`).toBe(flow);
    }
    // led 也是关键词。标题或说明里带着 led 的例程分数更高，排在流水灯前面是应当的；
    // 流水灯要排在所有「只靠关键词命中 led」的例程最前面。
    // （0.4.5 起标题带 LED 的例程不止一个了，写死「前三」会过期——2026-12-21 改成按规则断言）
    const all = searchEntries(list, 'led', list.length);
    const rank = all.findIndex((e) => e.key === flow.key);
    expect(rank, '搜 led 没搜到流水灯').toBeGreaterThan(-1);
    for (const e of all.slice(0, rank)) {
      const own = `${e.title} ${e.subtitle ?? ''}`.toLowerCase().includes('led');
      expect(own, `《${e.title}》排在流水灯前面，可它的标题和说明里都没有 led`).toBe(true);
    }
  });

  it('多个词是与的关系（searchAll 包一层）：都出现才算', async () => {
    const { searchAll } = await import('../src/search/logic');
    const list = [entry('a', '定时器闪灯', '例程', ['timer']), entry('b', '定时器中级玩法', '例程')];
    expect(searchAll(list, '定时 timer', 5).map((e) => e.key)).toEqual(['a']);
    expect(searchAll(list, '定时器', 5)).toHaveLength(2);
    expect(searchAll(list, '定时 矩阵', 5)).toEqual([]);
    expect(searchAll(list, '   ', 5)).toEqual([]);
  });

  it('空格全角半角、大小写、空白都不影响', async () => {
    const { matchEntry } = await import('../src/home/search');
    const e = entry('a', 'LCD1602 液晶', '例程');
    expect(matchEntry(e, 'LCD1602')).toBeGreaterThan(0);
    expect(matchEntry(e, 'lcd1602')).toBe(matchEntry(e, 'LCD1602'));
    expect(matchEntry(e, '')).toBe(0);
    expect(matchEntry(e, '   ')).toBe(0);
  });
});

describe('来源：例程（builtin-examples）', () => {
  it('每个自带例程都有一条，key 和组名对', async () => {
    const ex = await import('../src/home/searchSources/builtin-examples');
    const { EXAMPLES } = await import('../src/examples');
    const list = ex.default();
    expect(list).toHaveLength(EXAMPLES.length);
    for (const model of EXAMPLES) {
      const e = list.find((x) => x.key === `example:${model.id}`);
      expect(e, `例程 ${model.id} 应该有条目`).toBeTruthy();
      expect(e?.group).toBe('例程');
      expect(typeof e?.run).toBe('function');
    }
  });
});

describe('来源：题库（builtin-quiz）+ key 找回题目', () => {
  it('每道题一条（自带的 + 老师导入的），key 都能换回题目本身', async () => {
    const quiz = await import('../src/home/searchSources/builtin-quiz');
    const shared = await import('../src/home/shared');
    const { QUIZ } = await import('../src/daily/quiz');
    // 模拟老师导入了一套题：来源要把它一并给出
    shared.setExtraQuestionsProvider(() => [
      { id: 't-1', stem: '老师出的题', options: ['a', 'b', 'c', 'd'], answer: 2, explain: '因为', difficulty: 1, tags: ['口线'] },
    ]);
    const list = quiz.default();
    expect(list).toHaveLength(QUIZ.length + 1);
    const keys = new Set(list.map((e) => e.key));
    expect(keys.size).toBe(list.length);
    const { quizFromKey } = await import('../src/search/quizView');
    for (const e of list) {
      expect(quizFromKey(e.key), `${e.key} 应该能找回题目`).not.toBeNull();
      expect(e.group).toBe('题目');
    }
    // 老师那道题也在里面
    expect(quizFromKey('quiz:t-1')?.stem).toBe('老师出的题');
  });

  it('不是 quiz: 开头的 key、或题目已不在库里：回 null，不抛错', async () => {
    const { quizFromKey } = await import('../src/search/quizView');
    expect(quizFromKey('example:flow-led')).toBeNull();
    expect(quizFromKey('quiz:没有这题')).toBeNull();
    expect(quizFromKey('quiz:')).toBeNull();
    expect(quizFromKey('quiz')).toBeNull();
  });
});

describe('来源：设置（builtin-settings）', () => {
  it('主题、音效、音乐、皮肤都有条目；run 不抛错（测试环境没有真的界面）', async () => {
    const s = await import('../src/home/searchSources/builtin-settings');
    const list = s.default();
    const keys = list.map((e) => e.key);
    for (const k of ['setting:theme-light', 'setting:theme-dark', 'setting:sfx-on', 'setting:sfx-off', 'setting:music-on']) {
      expect(keys, `${k} 应该在`).toContain(k);
    }
    expect(list.some((e) => e.key.startsWith('setting:skin-'))).toBe(true);
    expect(() => list.find((e) => e.key === 'setting:theme-light')?.run()).not.toThrow();
  });
});

describe('来源：帮助（builtin-help）', () => {
  it('帮助中心每一节一条，组名「帮助」', async () => {
    const h = await import('../src/home/searchSources/builtin-help');
    const { HELP_SECTIONS } = await import('../src/help/content');
    const list = h.default();
    expect(list).toHaveLength(HELP_SECTIONS.length);
    expect(list.every((e) => e.group === '帮助')).toBe(true);
    expect(list.some((e) => e.key === 'help:quick-start')).toBe(true);
  });
});

describe('分组截取（logic.ts）', () => {
  it('按 例程/资料/题目/设置/功能/帮助 排，每组最多 4 条，total 报截取前的总数', async () => {
    const { groupRows, GROUP_CAP } = await import('../src/search/logic');
    const list: SearchEntry[] = [];
    for (let i = 0; i < 6; i += 1) list.push(entry(`e${i}`, `例程${i}`, '例程'));
    for (let i = 0; i < 5; i += 1) list.push(entry(`q${i}`, `题目${i}`, '题目'));
    for (let i = 0; i < 2; i += 1) list.push(entry(`s${i}`, `设置${i}`, '设置'));
    list.push(entry('z', '冷门组', '冷门'));
    const g = groupRows(list);
    expect(g.total).toBe(14);
    const groups = g.rows.map((e) => e.group);
    expect([...new Set(groups)]).toEqual(['例程', '题目', '设置', '冷门']);
    expect(groups.filter((x) => x === '例程')).toHaveLength(GROUP_CAP);
    expect(groups.filter((x) => x === '题目')).toHaveLength(GROUP_CAP);
  });

  it('没匹配上：rows 空、total 0', async () => {
    const { groupRows } = await import('../src/search/logic');
    expect(groupRows([])).toEqual({ rows: [], total: 0 });
  });
});

describe('最近打开（logic.ts，本机存储 sncc.search.v1）', () => {
  it('记一笔、同一条去重留最新、最多 20 条', async () => {
    const { recordRecent, loadRecents, RECENT_MAX } = await import('../src/search/logic');
    for (let i = 0; i < RECENT_MAX + 3; i += 1) recordRecent(entry(`k${i}`, `条目${i}`, '例程'), 1000 + i);
    let list = loadRecents();
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].key).toBe(`k${RECENT_MAX + 2}`);
    recordRecent(entry('k3', '条目3', '例程'), 99999);
    list = loadRecents();
    expect(list[0].key).toBe('k3');
    expect(list.filter((r) => r.key === 'k3')).toHaveLength(1);
    const raw = JSON.parse(store.get('sncc.search.v1') ?? '[]') as unknown[];
    expect(raw).toHaveLength(RECENT_MAX);
  });

  it('存的内容坏了只认长得像的，不让面板停', async () => {
    store.set('sncc.search.v1', '不是 JSON');
    let { loadRecents } = await import('../src/search/logic');
    expect(loadRecents()).toEqual([]);
    store.set('sncc.search.v1', JSON.stringify([{ key: 'a', title: '甲', group: '例程', at: 5 }, '垃圾', null, { key: '', title: '乙', group: 'x' }]));
    ({ loadRecents } = await import('../src/search/logic'));
    const list = loadRecents();
    expect(list).toHaveLength(1);
    expect(list[0].key).toBe('a');
  });
});

describe('按 key 挑条目（常用名单）', () => {
  it('功能下架了就悄悄跳过，不抛错', async () => {
    const { pickByKeys } = await import('../src/search/logic');
    const list = [entry('example:flow-led', '流水灯', '例程')];
    expect(pickByKeys(list, ['example:flow-led', 'panel:不存在的', 'help:也没了'])).toEqual([list[0]]);
    expect(pickByKeys(list, [])).toEqual([]);
  });
});

describe('例程关键词表（exampleEntries.ts）', () => {
  it('内置例程都在名单里；流水灯有 lsd / led / 跑马灯', async () => {
    const { EXAMPLE_KEYWORDS, exampleKeywords } = await import('../src/search/exampleEntries');
    const { EXAMPLES } = await import('../src/examples');
    for (const ex of EXAMPLES) {
      expect(Object.keys(EXAMPLE_KEYWORDS), `例程 ${ex.id} 应该补关键词`).toContain(ex.id);
    }
    const kws = exampleKeywords({ id: 'flow-led', name: '流水灯' });
    for (const k of ['lsd', 'led', '跑马灯']) expect(kws).toContain(k);
  });

  it('老师导入的例程不在名单里：从名字里取英文字母段当关键词', async () => {
    const { exampleKeywords } = await import('../src/search/exampleEntries');
    expect(exampleKeywords({ id: 't-9', name: 'LED 心形灯' })).toEqual(['led']);
    expect(exampleKeywords({ id: 't-10', name: '纯中文名字' })).toEqual([]);
  });
});

describe('性能：一次按键的匹配要在 5ms 内', () => {
  it('600 条条目、30 个搜索词，平均每次匹配 < 5ms', async () => {
    const { searchEntries } = await import('../src/home/search');
    const { exampleKeywords } = await import('../src/search/exampleEntries');
    const { EXAMPLES } = await import('../src/examples');
    const examples = await import('../src/home/searchSources/builtin-examples');
    const quiz = await import('../src/home/searchSources/builtin-quiz');
    const settings = await import('../src/home/searchSources/builtin-settings');
    const help = await import('../src/home/searchSources/builtin-help');
    // 撑到 600 条上下：把例程条目复制扩容（模拟条目多起来的情况），其余用真来源
    const real = [...examples.default(), ...quiz.default(), ...settings.default(), ...help.default()];
    const padded = [...real];
    let i = 0;
    while (padded.length < 600) {
      const base = real[i % real.length];
      padded.push({ ...base, key: `pad:${i}`, title: `${base.title} 变体${i}`, keywords: [...(base.keywords ?? []), ...exampleKeywords(EXAMPLES[i % EXAMPLES.length])] });
      i += 1;
    }
    const queries = ['lsd', '流水', '中断', '定时', '串口', '数码管', 'lcd', 'pwm', '浅色', '深色', '皮肤', '音效', '帮助', '上手', '烧录', '按键', '电机', '舵机', '点阵', '键盘', '题目', '单选', '入门', '进阶', 'zhongduan', 'shuma', 'fmz', 'ck', 'led', '口线'];
    const t0 = performance.now();
    let hits = 0;
    for (const q of queries) hits += searchEntries(padded, q, 48).length;
    const perQuery = (performance.now() - t0) / queries.length;
    expect(hits).toBeGreaterThan(0);
    expect(perQuery).toBeLessThan(5);
    console.log(`[global-search] 600 条、${queries.length} 个搜索词，平均 ${perQuery.toFixed(3)} 毫秒/次`);
  });
});
