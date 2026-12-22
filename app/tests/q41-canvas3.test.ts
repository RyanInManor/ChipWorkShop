/**
 * Q41 画布第三棒的红绿检查（修 bug 三步：先红、撤修复验红、装修复变绿）：
 *  1. 挪一个带手排拐点的元件以后，每根线每一段要么水平要么竖直（容差 0.5）——
 *     reanchorVia 贴轴要「保住和邻段共用的坐标」（真实案例：流水灯 w86，挪 p2 之后以前会变成
 *     M-94 268 L-94 122 L14 230 L28 230，第二段全斜）；松手落盘（moveParts）和拖动预览（geomOf）
 *     都要在贴轴之后套 orthogonalizeVia 兜底，两边同算法，拖动中和松手后的形状才一模一样。
 *  2. 「帮我整理」把斜线算成要整理的（脏线），两条通道（保守 rewireLegacy + 大整理 rewire）都能理直。
 *  3. 上次编译之后代码改过，点「运行」要先编译再跑（提示「代码改过了，先编译」）；
 *     编译不过就不跑（不拿旧程序顶着）；没改过就照旧直接运行。
 * reanchorVia 不带旧引脚位置时保持老行为（最近轴）——circuit-edit.test.ts 钉着那几个输出，不能破。
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { CompileResponse } from '@sncc/protocol';
import type { CircuitDoc } from '@sncc/circuit';

const apiMock = vi.hoisted(() => ({
  compileSource: vi.fn(),
  fetchPorts: vi.fn(() => Promise.resolve({ ports: [] })),
  getFlashJob: vi.fn(() => Promise.resolve(null)),
  cancelFlash: vi.fn(() => Promise.resolve(null)),
  fetchFlashJobs: vi.fn(() => Promise.resolve([])),
  startFlash: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../src/api', () => apiMock);

/** 假的仿真线程：发给它的消息按先后记下来（「真的重新跑了没有」看这里） */
class FakeWorker {
  static sent: Array<{ type: string }> = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  postMessage(m: { type: string }): void {
    FakeWorker.sent.push(m);
  }
  terminate(): void {}
}
vi.stubGlobal('Worker', FakeWorker);

import { appStore, type Project } from '../src/store';
import { moveParts, noteBuiltForFlash, run } from '../src/actions';
import { hasSlantSeg, orthogonalizeVia, reanchorVia, wireRoute } from '../src/circuitUtil';
import { tidyCircuit, tidyStage } from '../src/tidy/tidyCircuit';
import { tidyReport } from '../src/tidy/tidyReport';

/** 等某个条件成立（最多 2 秒）：编译是异步的，运行在它之后才发生 */
const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};

/** 折线里有没有斜段（容差 0.5，和 circuitUtil.axisOf 同一口径）——任务里定的检查：每段要么水平要么竖直 */
const noSlant = (pts: Array<[number, number]>): boolean => !hasSlantSeg(pts);

/** 流水灯 w86 的最小复现：两只 VCC 旗（引脚在 (28,122) / (28,230)），手排拐点横→竖→横 */
function w86Doc(): CircuitDoc {
  return {
    version: 1,
    parts: [
      { id: 'pa', type: 'vcc', x: 8, y: 86, props: {} }, // 引脚 vcc 在 (28,122)
      { id: 'pb', type: 'vcc', x: 8, y: 194, props: {} }, // 引脚 vcc 在 (28,230)
    ],
    wires: [{ id: 'w86', a: { part: 'pa', pin: 'vcc' }, b: { part: 'pb', pin: 'vcc' }, via: [[14, 122], [14, 230]] }],
  };
}

describe('hasSlantSeg：斜段判据', () => {
  test('横平竖直 = 没有斜段；带一段斜的 = 有', () => {
    expect(hasSlantSeg([[0, 0], [10, 0], [10, 10]])).toBe(false);
    expect(hasSlantSeg([[0, 0], [10, 10]])).toBe(true);
    expect(hasSlantSeg([[0, 0], [0.4, 10]])).toBe(false); // 0.5 以内的歪算抖动，不算斜
  });
});

describe('reanchorVia：贴轴保住和邻段共用的坐标（带旧引脚位置时）', () => {
  test('w86 真实案例：a 从 (28,122) 挪到 (-94,268)，第一拐点保住和出段共用的 x=14，贴 y', () => {
    const re = reanchorVia([[14, 122], [14, 230]], { x: -94, y: 268 }, { x: 28, y: 230 }, true, false, { a: { x: 28, y: 122 }, b: { x: 28, y: 230 } });
    expect(re).toEqual([[14, 268], [14, 230]]);
    // 整条路径还是横→竖→横 3 段，一段都不斜
    expect(noSlant(wireRoute({ id: 'w86', via: re }, { x: -94, y: 268 }, { x: 28, y: 230 }))).toBe(true);
  });

  test('matrix595 式（竖着出去）：a 横着挪 6，第一拐点贴回新的竖线（保住出段的走法）', () => {
    const via = [[294, 380], [294, 108], [455, 108], [455, 400]] as Array<[number, number]>;
    const re = reanchorVia(via, { x: 300, y: 400 }, { x: 520, y: 400 }, true, false, { a: { x: 294, y: 400 }, b: { x: 520, y: 400 } });
    expect(re[0]).toEqual([300, 380]);
    // 贴轴之后剩下的一小截斜段由兜底 orthogonalizeVia 补直角（调用点两处都套它）
    const wrapped = orthogonalizeVia(re, { x: 300, y: 400 }, { x: 520, y: 400 });
    expect(noSlant(wireRoute({ id: 't', via: wrapped }, { x: 300, y: 400 }, { x: 520, y: 400 }))).toBe(true);
  });

  test('单拐点两头都挪：一头保住出方向、一头保住进方向，贴成直角的 L（不再斜）', () => {
    const re = reanchorVia([[0, 100]], { x: 60, y: 50 }, { x: 160, y: 120 }, true, true, { a: { x: 0, y: 0 }, b: { x: 200, y: 100 } });
    expect(re).toEqual([[60, 120]]);
    expect(noSlant(wireRoute({ id: 't', via: re }, { x: 60, y: 50 }, { x: 160, y: 120 }))).toBe(true);
  });

  test('不带旧引脚位置：保持老行为（最近轴）——circuit-edit.test.ts 钉着的输出不变', () => {
    const via = [[294, 380], [294, 108], [455, 108], [455, 400]] as Array<[number, number]>;
    expect(reanchorVia(via, { x: 300, y: 400 }, { x: 520, y: 400 }, true, false)[0]).toEqual([300, 380]);
    const both = reanchorVia([[260, 140], [360, 200]], { x: 200, y: 180 }, { x: 420, y: 240 }, true, true);
    expect(both).toEqual([[260, 180], [360, 240]]);
    expect(reanchorVia([[123, 45]], { x: 0, y: 0 }, { x: 9, y: 9 }, false, false)).toEqual([[123, 45]]);
  });
});

describe('moveParts：挪带手排拐点的元件，松手后每根线每一段都横平竖直', () => {
  test('w86 案例：挪 a 那头的元件 (-122,+146)，线的路径里没有斜段', () => {
    const project: Project = { name: 'q41', source: '', circuit: w86Doc(), clockHz: 11059200, model: 'small' };
    appStore.set({ project });
    moveParts(['pa'], -122, 146);
    const after = appStore.get().project.circuit;
    const w = after.wires.find((x) => x.id === 'w86')!;
    // 修好后走法保住：拐点是 [[14,268],[14,230]]，路径 (−94,268)→(14,268)→(14,230)→(28,230)
    expect(w.via).toEqual([[14, 268], [14, 230]]);
    expect(noSlant(wireRoute(w, { x: -94, y: 268 }, { x: 28, y: 230 }))).toBe(true);
  });

  test('挪两个端点（单拐点）：贴成直角 L，没有斜段', () => {
    const project: Project = { name: 'q41', source: '', circuit: w86Doc(), clockHz: 11059200, model: 'small' };
    appStore.set({ project });
    moveParts(['pa', 'pb'], 60, 50);
    const after = appStore.get().project.circuit;
    const w = after.wires.find((x) => x.id === 'w86')!;
    // a 引脚 (88,172)、b 引脚 (88,280)；老贴法最近轴会留一段斜的，兜底必须把它补直
    expect(noSlant(wireRoute(w, { x: 88, y: 172 }, { x: 88, y: 280 }))).toBe(true);
  });
});

describe('「帮我整理」把斜线算成要整理的（两条通道都能理直）', () => {
  /** 故意弄出斜线的电路：两只 VCC 旗，手排的拐点是斜的（例程笔误 / 老版本挪元件留下的那种） */
  function slantDoc(): CircuitDoc {
    return {
      version: 1,
      parts: [
        { id: 'pa', type: 'vcc', x: 280, y: 564, props: {} }, // 引脚 (300,600)
        { id: 'pb', type: 'vcc', x: 580, y: 564, props: {} }, // 引脚 (600,600)
      ],
      wires: [{ id: 'w-slant', a: { part: 'pa', pin: 'vcc' }, b: { part: 'pb', pin: 'vcc' }, via: [[420, 560], [480, 620]] }],
    };
  }
  const aPt = { x: 300, y: 600 };
  const bPt = { x: 600, y: 600 };

  test('保守通道（整齐电路走的那条）：整理完没有斜段，且记了一笔「理了线」', () => {
    const doc = slantDoc();
    const r = tidyCircuit(doc);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = r.circuit!.wires.find((x) => x.id === 'w-slant')!;
    expect(noSlant(wireRoute(w, aPt, bPt))).toBe(true);
    expect(r.changes!.rewired).toContain('w-slant');
  });

  test('大整理通道（乱电路走的那条）：整理完没有斜段', () => {
    const doc = slantDoc();
    const r = tidyStage(doc, tidyReport(doc), { separate: false, align: false, rewire: true }, true, 0, { tries: 0 });
    expect(r?.ok).toBe(true);
    const w = r!.circuit!.wires.find((x) => x.id === 'w-slant')!;
    expect(noSlant(wireRoute(w, aPt, bPt))).toBe(true);
  });

  test('整理是幂等的：理直之后再整理一遍，拐点一个都不动', () => {
    const doc = slantDoc();
    const once = tidyCircuit(doc);
    expect(once.ok).toBe(true);
    const twice = tidyCircuit(once.circuit!);
    expect(twice.ok).toBe(true);
    const w = twice.circuit!.wires.find((x) => x.id === 'w-slant')!;
    expect(noSlant(wireRoute(w, aPt, bPt))).toBe(true);
    expect(JSON.stringify(w.via ?? null)).toBe(JSON.stringify(once.circuit!.wires.find((x) => x.id === 'w-slant')!.via ?? null));
  });
});

describe('点「运行」：代码改过了要先编译再跑（不拿旧程序顶着）', () => {
  const base = { codeBytes: 1, codeLimit: 8192, dialect: 'keil', changed: false, findings: [], durationMs: 1, rawOutput: '' };
  const okRes = { ...base, ok: true, hex: ':0100000000FE', diagnostics: [] } as unknown as CompileResponse;
  const badRes = { ...base, ok: false, diagnostics: [{ severity: 'error', line: 3, column: 1, message: 'syntax error', zh: '语法错误', hint: '' }] } as unknown as CompileResponse;
  const readyProject = (source: string): Project => ({ name: 'q41', source, circuit: { version: 1, parts: [], wires: [] }, clockHz: 11059200, model: 'small' });

  beforeEach(() => {
    apiMock.compileSource.mockReset();
    FakeWorker.sent.length = 0;
    noteBuiltForFlash('旧代码', 'small'); // 上次成功编译用的是「旧代码」
    appStore.set({
      project: readyProject('旧代码'),
      runState: 'ready',
      build: okRes,
      building: false,
      notice: null,
      breakpointLines: [],
    });
  });

  test('代码改过：重新编译、编过了自动跑起来，提示带上「代码改过了，先编译」', async () => {
    appStore.set({ project: readyProject('改过的新代码') });
    apiMock.compileSource.mockResolvedValue(okRes);
    run();
    expect(apiMock.compileSource, '要先编译').toHaveBeenCalled();
    await until(() => (appStore.get().notice?.text ?? '').includes('代码改过了，先编译'));
    expect(appStore.get().notice?.text ?? '', '运行情况的提示要点破「代码改过了，先编译」').toContain('代码改过了，先编译');
    expect(FakeWorker.sent.some((m) => m.type === 'load'), '编译完的新程序要装进去').toBe(true);
    expect(FakeWorker.sent.some((m) => m.type === 'run'), '编过了要重新跑起来').toBe(true);
    expect(appStore.get().runState).toBe('running');
  });

  test('代码改过但编译没过：停在报错里，不把旧程序跑起来', async () => {
    appStore.set({ project: readyProject('改坏了的代码') });
    apiMock.compileSource.mockResolvedValue(badRes);
    run();
    await until(() => appStore.get().notice?.kind === 'error');
    expect(apiMock.compileSource).toHaveBeenCalled();
    expect(FakeWorker.sent.some((m) => m.type === 'run'), '不许跑旧程序').toBe(false);
    expect(FakeWorker.sent.some((m) => m.type === 'load'), '编不过也不许把旧的 HEX 装回去').toBe(false);
    expect(appStore.get().runState, '停在报错，不许回到运行中').not.toBe('running');
  });

  test('代码没改过：照旧直接运行，不重新编译、提示不带那句', async () => {
    apiMock.compileSource.mockResolvedValue(okRes);
    run();
    expect(apiMock.compileSource, '没改过就不许重新编译').not.toHaveBeenCalled();
    expect(FakeWorker.sent.some((m) => m.type === 'run')).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(appStore.get().notice?.text ?? '').not.toContain('代码改过了');
  });
});
