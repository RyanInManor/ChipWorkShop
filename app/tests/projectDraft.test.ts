/**
 * 草稿落盘和草稿快照的测试（R08 #9a #9b）。
 * - #9a 防丢稿：关窗 / 页面被挡住之前要能把“还在防抖窗口里的草稿”立刻写下去（flushDraft）；
 *   界面那一半（pagehide / visibilitychange / sncc:confirm-close 里调它）在 App.tsx，代码核对 + 无头实测，见 work/A5/summary.md。
 * - #9b 快照（只做数据层）：草稿每次落盘顺带留快照，最多 20 份、两份至少隔 30 秒、单独一个键；
 *   本地存储写满 / 数据坏了只能少留快照，不能抛错把界面带停。
 * 测试里的 localStorage 是假的（Map）：环境是 node，本来就没有 localStorage；也不碰真的浏览器存储。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appStore,
  draftSnapshotCount,
  flushDraft,
  getDraftSnapshot,
  metaStore,
  recordDraftSnapshot,
  SNAPSHOT_MAX,
  SNAPSHOT_MIN_GAP_MS,
  type Project,
} from '../src/store';

const LS_PROJECT = 'sncc.project.v1';
const LS_SNAPSHOTS = 'sncc.draftSnapshots.v1';
const T0 = 1_000_000_000_000;

/** 最普通的假 localStorage：一个 Map */
function makeStorage(map = new Map<string, string>()): Storage {
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

/** 装不下太多份快照的假 localStorage：一次写的数组超过 maxItems 份就当“写满”（真实浏览器是字节配额，这里是条数配额，道理一样） */
function makeCountLimitedStorage(maxItems: number): { storage: Storage; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      ...makeStorage(map),
      setItem: (k: string, v: string) => {
        let arr: unknown[] | null = null;
        try {
          const parsed: unknown = JSON.parse(v);
          if (Array.isArray(parsed)) arr = parsed;
        } catch {
          /* 不是数组就按普通值放行 */
        }
        if (arr && arr.length > maxItems) {
          const e = new Error('配额满了');
          e.name = 'QuotaExceededError';
          throw e;
        }
        map.set(k, String(v));
      },
    },
  };
}

let backing = new Map<string, string>();
beforeEach(() => {
  backing = new Map<string, string>();
  vi.stubGlobal('localStorage', makeStorage(backing));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const setProjectSource = (source: string): void => {
  appStore.set((s) => ({ project: { ...s.project, source } }));
};

const proj = (source: string): Project => ({
  name: '流水灯',
  source,
  circuit: { version: 1, parts: [], wires: [] },
  clockHz: 11059200,
  model: 'small',
});

describe('#9a 防丢稿：flushDraft 把还在等的那半秒草稿立刻写下去', () => {
  it('编辑后半秒内调 flushDraft()：草稿马上在存储里，不用等防抖到点', () => {
    vi.useFakeTimers();
    setProjectSource('void main() { 关窗前写下的; }');
    expect(backing.get(LS_PROJECT) ?? '').not.toContain('关窗前写下的'); // 还在防抖窗口里
    flushDraft();
    expect(backing.get(LS_PROJECT) ?? '').toContain('关窗前写下的'); // 立刻就写下去了
    // “上次编辑时间”也记下了：启动页“继续上次的实验”靠它
    expect(metaStore.get().lastEditedAt).toBeGreaterThan(0);
    // 挂着的防抖定时器已经清掉：时间再往前走也不会再写一遍
    const written = backing.get(LS_PROJECT);
    vi.advanceTimersByTime(2000);
    expect(backing.get(LS_PROJECT)).toBe(written);
  });

  it('没有在等的防抖时 flushDraft() 不做事、不抛错', () => {
    expect(() => flushDraft()).not.toThrow();
    expect(backing.has(LS_PROJECT)).toBe(false);
  });
});

describe('#9b 草稿快照：记 / 取（数据层，给以后“恢复更早的草稿”用）', () => {
  it('记一份取一份：0 号是最新，数字越大越早，越界回 null', () => {
    recordDraftSnapshot(proj('第一版'), T0);
    recordDraftSnapshot(proj('第二版'), T0 + SNAPSHOT_MIN_GAP_MS);
    expect(draftSnapshotCount()).toBe(2);
    expect(getDraftSnapshot(0)?.project.source).toBe('第二版');
    expect(getDraftSnapshot(0)?.at).toBe(T0 + SNAPSHOT_MIN_GAP_MS);
    expect(getDraftSnapshot(1)?.project.source).toBe('第一版');
    expect(getDraftSnapshot(2)).toBeNull();
    expect(getDraftSnapshot(-1)).toBeNull();
  });

  it('两份之间至少隔 30 秒：不到 30 秒不重复记，正好 30 秒才记下一份', () => {
    recordDraftSnapshot(proj('a'), T0);
    recordDraftSnapshot(proj('b'), T0 + SNAPSHOT_MIN_GAP_MS - 1);
    expect(draftSnapshotCount()).toBe(1);
    recordDraftSnapshot(proj('c'), T0 + SNAPSHOT_MIN_GAP_MS);
    expect(draftSnapshotCount()).toBe(2);
    expect(getDraftSnapshot(0)?.project.source).toBe('c');
  });

  it('最多留 20 份，扔掉最老的', () => {
    for (let i = 0; i < SNAPSHOT_MAX + 5; i++) {
      recordDraftSnapshot(proj(`v${i}`), T0 + i * SNAPSHOT_MIN_GAP_MS);
    }
    expect(draftSnapshotCount()).toBe(SNAPSHOT_MAX);
    expect(getDraftSnapshot(0)?.project.source).toBe(`v${SNAPSHOT_MAX + 4}`); // 最新在
    expect(getDraftSnapshot(SNAPSHOT_MAX - 1)?.project.source).toBe('v5'); // 最老的 5 份被挤掉了
    expect(getDraftSnapshot(SNAPSHOT_MAX)).toBeNull();
  });

  it('草稿每次落盘顺带留快照；30 秒里的多次落盘只留一份，超过 30 秒再落盘才有下一份', () => {
    vi.useFakeTimers();
    setProjectSource('第一版');
    vi.advanceTimersByTime(500); // 防抖到点：草稿落盘 + 快照一份
    expect(backing.get(LS_PROJECT) ?? '').toContain('第一版');
    expect(draftSnapshotCount()).toBe(1);
    setProjectSource('第二版');
    vi.advanceTimersByTime(500); // 半秒后又落盘：离上一份快照不到 30 秒，不再记
    expect(backing.get(LS_PROJECT) ?? '').toContain('第二版');
    expect(draftSnapshotCount()).toBe(1);
    vi.advanceTimersByTime(SNAPSHOT_MIN_GAP_MS); // 光过时间、没编辑：不写快照
    expect(draftSnapshotCount()).toBe(1);
    setProjectSource('第三版');
    vi.advanceTimersByTime(500 + SNAPSHOT_MIN_GAP_MS); // 距上一份超过 30 秒的落盘
    expect(draftSnapshotCount()).toBe(2);
    expect(getDraftSnapshot(0)?.project.source).toBe('第三版');
    expect(getDraftSnapshot(1)?.project.source).toBe('第一版');
  });
});

describe('#9b 草稿快照：写满 / 坏数据不许把界面带停', () => {
  it('存的坏数据悄悄跳过：整段不是 JSON、不是数组、条目缺字段，都当没有；好条目照常取回', () => {
    backing.set(LS_SNAPSHOTS, '{{{不是JSON');
    expect(draftSnapshotCount()).toBe(0);
    expect(getDraftSnapshot(0)).toBeNull();
    backing.set(
      LS_SNAPSHOTS,
      JSON.stringify([
        { at: T0, project: { source: '没有名字的不合格工程' } }, // project 缺字段：整条丢
        { at: '不是数字', project: proj('x') }, // at 不合格：整条丢
        { at: T0 + SNAPSHOT_MIN_GAP_MS, project: proj('好的那份') }, // 完整的一条
      ]),
    );
    expect(draftSnapshotCount()).toBe(1);
    expect(getDraftSnapshot(0)?.project.source).toBe('好的那份');
    // 坏数据不影响往后的记录
    recordDraftSnapshot(proj('新的一份'), T0 + 2 * SNAPSHOT_MIN_GAP_MS);
    expect(draftSnapshotCount()).toBe(2);
    expect(getDraftSnapshot(0)?.project.source).toBe('新的一份');
  });

  it('取回的工程过了校验、缺的字段补默认值，以后可以直接装进编辑器', () => {
    backing.set(LS_SNAPSHOTS, JSON.stringify([{ at: T0, project: { name: '旧草稿', source: 'void main(){}' } }]));
    const s = getDraftSnapshot(0);
    expect(s?.project.circuit).toEqual({ version: 1, parts: [], wires: [] });
    expect(s?.project.clockHz).toBe(11059200);
    expect(s?.project.model).toBe('small');
  });

  it('本地存储写满：丢老留新，一次比一次少，绝不把错抛出去', () => {
    const limited = makeCountLimitedStorage(2); // 最多装下 2 份
    vi.stubGlobal('localStorage', limited.storage);
    recordDraftSnapshot(proj('a'), T0);
    recordDraftSnapshot(proj('b'), T0 + SNAPSHOT_MIN_GAP_MS);
    expect(draftSnapshotCount()).toBe(2);
    recordDraftSnapshot(proj('c'), T0 + 2 * SNAPSHOT_MIN_GAP_MS); // 3 份装不下：扔掉老的一半 → 只留最新
    expect(draftSnapshotCount()).toBe(1);
    expect(getDraftSnapshot(0)?.project.source).toBe('c');
    expect(() => recordDraftSnapshot(proj('d'), T0 + 3 * SNAPSHOT_MIN_GAP_MS)).not.toThrow(); // 照常能记
    expect(draftSnapshotCount()).toBe(2);
    expect(getDraftSnapshot(0)?.project.source).toBe('d');
  });

  it('彻底写不下（一份都装不下）：快照少留或不留都行，只要不抛错、草稿照常落盘', () => {
    const limited = makeCountLimitedStorage(0); // 一份都装不下
    vi.stubGlobal('localStorage', limited.storage);
    expect(() => {
      recordDraftSnapshot(proj('a'), T0);
      recordDraftSnapshot(proj('b'), T0 + SNAPSHOT_MIN_GAP_MS);
    }).not.toThrow();
    expect(draftSnapshotCount()).toBe(0);
  });
});
