/**
 * q27 ③：老师重发同一份作业不再冒「名字 (2)」——编号和创建时间按内容记（sncc.task.identity.v1）。
 * 同一份内容拿回同一个编号；改了内容另起新编号（服务照旧另存「(2)」，这个保护不动）；
 * 打开已有作业接着改时沿用草稿带来的编号；存档坏了 / 存不进去不耽误发。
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
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function fresh() {
  return await import('../src/tasks/store');
}

describe('q27 ③：重发同一份作业的编号', () => {
  it('同一份内容两次拿回同一个编号和创建时间（服务端按内容认出同一份，不再另存「(2)」）', async () => {
    const { stableTaskIdentity } = await fresh();
    const body = '{"kind":"sncc-task","title":"流水灯","goal":"改成呼吸灯"}';
    const a = stableTaskIdentity(body, 1000);
    const b = stableTaskIdentity(body, 9999); // 隔了很久再发同样的内容
    expect(b.id).toBe(a.id);
    expect(b.createdAt).toBe(a.createdAt);
    expect(a.id).toMatch(/^t-\d{8}-[0-9a-z]{2}$/);
    expect(store.get('sncc.task.identity.v1')).toBeTruthy();
  });

  it('内容改了（换例程 / 改要求）就换新编号：服务照旧另存「(2)」，旧版还在', async () => {
    const { stableTaskIdentity } = await fresh();
    const a = stableTaskIdentity('{"title":"流水灯","goal":"A"}', 1000);
    const b = stableTaskIdentity('{"title":"流水灯","goal":"A 改"}', 2000);
    expect(b.id).not.toBe(a.id);
    expect(b.createdAt).not.toBe(a.createdAt);
  });

  it('草稿里已有编号（打开已有作业接着改）：沿用并记下来，重发同样内容拿回它', async () => {
    const { stableTaskIdentity } = await fresh();
    const body = '{"title":"已有的作业"}';
    const got = stableTaskIdentity(body, 5000, { id: 't-20261201-zz', createdAt: 1111 });
    expect(got).toEqual({ id: 't-20261201-zz', createdAt: 1111 });
    // 下次（哪怕关了面板再开）发同样内容：拿回的还是草稿那个编号
    expect(stableTaskIdentity(body, 6000)).toEqual({ id: 't-20261201-zz', createdAt: 1111 });
    // 同一份内容，不传 assigned（比如新会话第一次发）：也拿回记下的那个
    expect(stableTaskIdentity(body, 7000)).toEqual({ id: 't-20261201-zz', createdAt: 1111 });
  });

  it('存档坏了当没有处理：照样发得出去（新编号）；存档里混着坏条目不拖垮好条目；存不进去也不耽误', async () => {
    const { stableTaskIdentity } = await fresh();
    store.set('sncc.task.identity.v1', '{坏掉的');
    const a = stableTaskIdentity('{"title":"x"}', 1000);
    expect(a.id).toMatch(/^t-\d{8}-[0-9a-z]{2}$/);
    // 先正常记一条，再往存档里掺坏条目：好的那条照样查得回来
    const body = '{"title":"k2 的内容"}';
    const good = stableTaskIdentity(body, 1000);
    const raw = JSON.parse(store.get('sncc.task.identity.v1') ?? '{}') as Record<string, unknown>;
    raw['坏条目'] = { id: 42, createdAt: '昨天' };
    raw['不是对象'] = '文字';
    store.set('sncc.task.identity.v1', JSON.stringify(raw));
    expect(stableTaskIdentity(body, 1000)).toEqual(good);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('写满了'); } });
    expect(() => stableTaskIdentity('{"title":"y"}', 2000)).not.toThrow();
  });

  it('记的条数到顶只留最近的 50 条，而且最新那条还查得回来', async () => {
    const { stableTaskIdentity } = await fresh();
    for (let i = 0; i < 60; i += 1) stableTaskIdentity(`{"title":"作业${i}"}`, 1000 + i);
    const raw = JSON.parse(store.get('sncc.task.identity.v1') ?? '{}') as Record<string, unknown>;
    expect(Object.keys(raw).length).toBe(50);
    // 最新的（作业59，createdAt 1059）没被裁掉：还是原来那个编号
    const newest = stableTaskIdentity('{"title":"作业59"}', 9999);
    expect(newest.createdAt).toBe(1059);
    expect(newest.id).toMatch(/^t-\d{8}-[0-9a-z]{2}$/);
  });
});
