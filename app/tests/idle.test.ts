/**
 * 待机风景的纯逻辑测试（app/src/idle/idleLogic.ts）：
 * - 等待档位的存取（本机存储 sncc.idle.v1）和毫秒换算（0 = 永不 = Infinity）；
 * - 开发参数 ?idleSec 的解析（平时必须不生效）；
 * - 鼠标抖动过滤（手搭在桌上的几像素不算动）；
 * - 该不该进（到点 + 没人按住 + 没开对话框 + 烧录不忙）/ 已进来时该不该立刻退出；
 * - 退出去那一下要不要开始淡出（淡出路上不重来）；
 * - 烧录忙不忙（舱在等上电 / 写入 / 准备中算忙；等插板子、等人选口不算）；
 * - 轮播图单（今天的打头、内置包跟在后面、今天的图不重复排）和换图下标。
 * 这些都是「给什么算什么」的纯函数；事件监听、淡入淡出这些 DOM 的事在无头实例上验（见 work/ID/summary.md）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_IDLE_MINUTES,
  IDLE_CHOICES,
  buildIdleImages,
  devIdleSeconds,
  idleMinutes,
  idleThresholdMs,
  isFlashBusy,
  movedPastJitter,
  mustLeaveIdle,
  nextImageIndex,
  packEntryCredit,
  packImageUrls,
  setIdleMinutes,
  shouldEnterIdle,
  shouldStartFade,
} from '../src/idle/idleLogic';
import type { IdleGuards, IdlePhase } from '../src/idle/idleLogic';

// 测试跑在 node 环境，没有 localStorage：给一份挂在 globalThis 上的内存版
function stubStorage(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

const clean: IdleGuards = { held: false, confirming: false, flashBusy: false };

describe('等待档位（sncc.idle.v1）', () => {
  beforeEach(() => stubStorage());
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('没设过 → 默认 5 分钟', () => {
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
    expect(DEFAULT_IDLE_MINUTES).toBe(5);
  });

  it('设 1 / 3 / 5 / 10 / 永不(0) 都能存回去', () => {
    for (const n of IDLE_CHOICES) {
      setIdleMinutes(n);
      expect(idleMinutes()).toBe(n);
    }
  });

  it('存了档位之外的数（旧版本 / 手改坏）→ 回到默认，不自作主张换档', () => {
    (globalThis as { localStorage: Storage }).localStorage.setItem('sncc.idle.v1', '7');
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
    (globalThis as { localStorage: Storage }).localStorage.setItem('sncc.idle.v1', 'abc');
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
  });

  it('setIdleMinutes 不收档位之外的数', () => {
    setIdleMinutes(7);
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
    setIdleMinutes(-1);
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
  });

  it('没有 localStorage 的环境（node 自测工具）也能读，回默认', () => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(idleMinutes()).toBe(DEFAULT_IDLE_MINUTES);
  });
});

describe('等待毫秒换算', () => {
  it('分钟 → 毫秒', () => {
    expect(idleThresholdMs(1)).toBe(60_000);
    expect(idleThresholdMs(5)).toBe(300_000);
    expect(idleThresholdMs(10)).toBe(600_000);
  });

  it('0（永不）= Infinity，到不了时间', () => {
    expect(idleThresholdMs(0)).toBe(Infinity);
    expect(Number.isFinite(idleThresholdMs(0))).toBe(false);
  });

  it('开发参数 idleSec 优先于档位（只给开发用）', () => {
    expect(idleThresholdMs(5, 2)).toBe(2_000);
    expect(idleThresholdMs(0, 3)).toBe(3_000); // 永不也被开发参数盖过，这是有意的（开发时才用）
    expect(idleThresholdMs(5, null)).toBe(300_000); // 平时不传 → 走档位
    expect(idleThresholdMs(5, 0)).toBe(300_000); // 非法（≤0）→ 忽略
  });
});

describe('开发参数 ?idleSec 的解析', () => {
  it('有且是正数才生效', () => {
    expect(devIdleSeconds('?fspreview&idleSec=2')).toBe(2);
    expect(devIdleSeconds('?idleSec=0.5')).toBe(0.5);
  });

  it('平时（没有这个参数）必须不生效', () => {
    expect(devIdleSeconds('?fspreview')).toBeNull();
    expect(devIdleSeconds('?idlepreview=1')).toBeNull();
    expect(devIdleSeconds('')).toBeNull();
  });

  it('非法值一律不生效', () => {
    expect(devIdleSeconds('?idleSec=0')).toBeNull();
    expect(devIdleSeconds('?idleSec=-3')).toBeNull();
    expect(devIdleSeconds('?idleSec=abc')).toBeNull();
  });
});

describe('鼠标抖动过滤', () => {
  it('第一动只立锚、不算动（不然一进来那一动就把计时清了）', () => {
    const r = movedPastJitter(null, 100, 100);
    expect(r.active).toBe(false);
    expect(r.anchor).toEqual({ x: 100, y: 100 });
  });

  it('3 像素以内的挪动不算动（手搭在桌上）', () => {
    const a = { x: 100, y: 100 };
    const r = movedPastJitter(a, 102.5, 101);
    expect(r.active).toBe(false);
    expect(r.anchor).toBe(a); // 锚不动：一直抖也一直不算
  });

  it('挪出 3 像素就算动，锚跟着挪', () => {
    const r = movedPastJitter({ x: 100, y: 100 }, 103, 100);
    expect(r.active).toBe(true);
    expect(r.anchor).toEqual({ x: 103, y: 100 });
  });

  it('斜着挪按直线距离算', () => {
    expect(movedPastJitter({ x: 0, y: 0 }, 1, 2).active).toBe(false); // 2.24
    expect(movedPastJitter({ x: 0, y: 0 }, 2, 2).active).toBe(false); // 2.83
    expect(movedPastJitter({ x: 0, y: 0 }, 3, 1).active).toBe(true); // 3.16
  });

  it('小抖动攒不出一次「动」：锚不挪，几像素里来回晃永远到不了阈值', () => {
    let anchor: { x: number; y: number } | null = { x: 50, y: 50 };
    let everActive = false;
    for (const [x, y] of [[52, 50], [50, 52], [48, 50], [50, 48]]) {
      const r = movedPastJitter(anchor, x, y);
      anchor = r.anchor;
      everActive = everActive || r.active;
    }
    expect(everActive).toBe(false);
  });
});

describe('该不该进 / 该不该立刻退出', () => {
  it('没到时间不进', () => {
    expect(shouldEnterIdle(299_999, 300_000, clean)).toBe(false);
  });

  it('到了时间、条件都干净 → 进', () => {
    expect(shouldEnterIdle(300_000, 300_000, clean)).toBe(true);
    expect(shouldEnterIdle(400_000, 300_000, clean)).toBe(true);
  });

  it('有人按住 / 开着确认框 / 烧录忙，到点也不进', () => {
    expect(shouldEnterIdle(300_000, 300_000, { ...clean, held: true })).toBe(false);
    expect(shouldEnterIdle(300_000, 300_000, { ...clean, confirming: true })).toBe(false);
    expect(shouldEnterIdle(300_000, 300_000, { ...clean, flashBusy: true })).toBe(false);
  });

  it('永不（Infinity）到不了时间', () => {
    expect(shouldEnterIdle(Number.MAX_SAFE_INTEGER, Infinity, clean)).toBe(false);
  });

  it('已经在待机里：三种情况任何一种出现都要立刻退出', () => {
    expect(mustLeaveIdle(clean)).toBe(false);
    expect(mustLeaveIdle({ ...clean, held: true })).toBe(true);
    expect(mustLeaveIdle({ ...clean, confirming: true })).toBe(true);
    expect(mustLeaveIdle({ ...clean, flashBusy: true })).toBe(true);
  });
});

describe('退出去那一下要不要开始淡出', () => {
  it('在待机里（已经盖上来、或刚挂上还没淡入）→ 开始淡出', () => {
    for (const phase of ['pre', 'in'] as IdlePhase[]) expect(shouldStartFade(phase)).toBe(true);
  });

  it('★已经在淡出的路上、或根本不在待机里 → 不再来过（鼠标一直在动，也只从第一下算 400 毫秒）', () => {
    for (const phase of ['out', 'off'] as IdlePhase[]) expect(shouldStartFade(phase)).toBe(false);
  });
});

describe('烧录忙不忙', () => {
  it('舱在准备 / 等上电 / 写入 → 忙', () => {
    for (const s of ['prep', 'wait', 'run']) expect(isFlashBusy(s, null)).toBe(true);
  });

  it('没板子在等 / 等人选口 / 已完成 / 失败 / 空闲 → 不忙（学生可能走开了）', () => {
    for (const s of ['noboard', 'pick', 'done', 'fail', 'idle']) expect(isFlashBusy(s, null)).toBe(false);
    expect(isFlashBusy(null, null)).toBe(false);
  });

  it('状态仓库里还有一笔在跑的任务（不管是谁开的）→ 忙', () => {
    expect(isFlashBusy('idle', { running: true })).toBe(true);
    expect(isFlashBusy(null, { running: true })).toBe(true);
    expect(isFlashBusy('wait', { running: false })).toBe(true);
  });
});

describe('轮播图单', () => {
  it('/api/scenery/pack 的 items → 图片地址；形状不对回空', () => {
    expect(packImageUrls([{ file: '01.jpg' }, { file: '02.jpg' }])).toEqual([
      '/scenery/pack/01.jpg',
      '/scenery/pack/02.jpg',
    ]);
    expect(packImageUrls(null)).toEqual([]);
    expect(packImageUrls({ items: [] })).toEqual([]);
    expect(packImageUrls([{ file: '../etc/passwd' }, { other: 1 }, { file: '001.jpg' }])).toEqual([]);
  });

  it('包条目的署名：摄影：谁 · 什么许可', () => {
    expect(packEntryCredit({ author: '张三', license: 'CC0' })).toBe('摄影：张三 · CC0');
    expect(packEntryCredit({ author: '张三' })).toBe('摄影：张三');
    expect(packEntryCredit({ license: 'CC0' })).toBe('CC0');
    expect(packEntryCredit(null)).toBe('');
  });

  it('整份图单：今天的打头，包里的跟在后面', () => {
    const list = buildIdleImages({ url: '/scenery/bing-2026-12-17.jpg', title: '雪山日出', credit: 'Bing (© 某某)' }, [
      { file: '01.jpg', title: '雾林小径', author: '李四', license: 'CC0' },
      { file: '02.jpg' },
    ]);
    expect(list.map((i) => i.url)).toEqual([
      '/scenery/bing-2026-12-17.jpg',
      '/scenery/pack/01.jpg',
      '/scenery/pack/02.jpg',
    ]);
    expect(list[0]).toEqual({ url: '/scenery/bing-2026-12-17.jpg', title: '雪山日出', credit: 'Bing (© 某某)' });
    expect(list[1]).toEqual({ url: '/scenery/pack/01.jpg', title: '雾林小径', credit: '摄影：李四 · CC0' });
    expect(list[2].title).toBe('内置风景'); // 包条目没写标题 → 兜底
  });

  it('今天那张就是包里的 → 不重复排', () => {
    const list = buildIdleImages({ url: '/scenery/pack/07.jpg', title: '湖畔' }, [
      { file: '07.jpg', title: '湖畔' },
      { file: '01.jpg' },
    ]);
    expect(list.map((i) => i.url)).toEqual(['/scenery/pack/07.jpg', '/scenery/pack/01.jpg']);
  });

  it('风景还没取到（null）时只用包；什么都没有就空单（待机层给深色底）', () => {
    expect(buildIdleImages(null, [{ file: '01.jpg' }]).map((i) => i.url)).toEqual(['/scenery/pack/01.jpg']);
    expect(buildIdleImages(null, null)).toEqual([]);
    expect(buildIdleImages({ url: '', title: '' }, [])).toEqual([]);
  });
});

describe('换图下标', () => {
  it('到头回第一张', () => {
    expect(nextImageIndex(0, 3)).toBe(1);
    expect(nextImageIndex(2, 3)).toBe(0);
  });

  it('只有一张 / 没有图就停在原地', () => {
    expect(nextImageIndex(0, 1)).toBe(0);
    expect(nextImageIndex(0, 0)).toBe(0);
  });
});
