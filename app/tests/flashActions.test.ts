/**
 * 烧录盯梢（actions.ts 里的模块级轮询）和“旧 HEX 拦截”快照的测试。
 *
 * 背景（R09 #2）：轮询原来放在烧录面板组件里，切到别的底部标签就整个停了——
 * 烧完了角标还在转、也不报“烧录完成”。现在提升到 actions 层，测试直接驱动它：
 * 用假的 ./api（不碰本机服务、不碰串口），手动把任务从“进行中”扳到“结束”。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlashJobInfo } from '@sncc/protocol';

/** 假的 api 层：任务表放在这里，测试手动改任务状态来驱动轮询 */
const apiMock = vi.hoisted(() => {
  type Job = {
    id: string;
    running: boolean;
    exitCode: number | null;
    ok: boolean | null;
    log: string;
    needPowerCycle: boolean;
    startedAt: number;
    finishedAt?: number;
    phase?: string;
    progress?: number | null;
    failReason?: string;
  };
  const state = { jobs: new Map<string, Job>(), startCalls: 0, getJobCalls: 0 };
  return {
    state,
    compileSource: vi.fn(),
    fetchPorts: vi.fn(() => Promise.resolve({ ports: [] })),
    startFlash: vi.fn(() => {
      state.startCalls += 1;
      const job: Job = {
        id: `job-${state.startCalls}`,
        running: true,
        exitCode: null,
        ok: null,
        log: '[SNCC] 正在启动烧录工具……',
        needPowerCycle: false,
        startedAt: Date.now(),
        phase: '启动烧录工具',
        progress: null,
        failReason: '',
      };
      state.jobs.set(job.id, job);
      return Promise.resolve({ ...job });
    }),
    getFlashJob: vi.fn((id: string) => {
      state.getJobCalls += 1;
      const j = state.jobs.get(id);
      return Promise.resolve(j ? { ...j } : null);
    }),
    cancelFlash: vi.fn(() => Promise.resolve()),
    fetchFlashJobs: vi.fn(() => Promise.resolve([...state.jobs.values()])),
  };
});

vi.mock('../src/api', () => apiMock);

import {
  adoptRunningFlashJob,
  isFlashCodeStale,
  noteBuiltForFlash,
  startFlash,
} from '../src/actions';
import { appStore } from '../src/store';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 把假任务扳到结束态（下次轮询就能看到） */
function finishJob(id: string, ok: boolean, failReason = ''): void {
  const j = apiMock.state.jobs.get(id);
  if (!j) return;
  j.running = false;
  j.ok = ok;
  j.exitCode = ok ? 0 : 1;
  j.finishedAt = Date.now();
  j.failReason = failReason;
  j.log += ok ? '\n\n[SNCC] 烧录完成！' : `\n\n[SNCC] 烧录没成功（${failReason}）。`;
}

beforeEach(() => {
  apiMock.state.jobs.clear();
  apiMock.state.startCalls = 0;
  apiMock.state.getJobCalls = 0;
  apiMock.startFlash.mockClear();
  apiMock.getFlashJob.mockClear();
  appStore.set({ flashJob: null, flashJobId: null, notice: null, bottomTab: 'flash' });
});

afterEach(async () => {
  // 所有任务都扳成结束，盯梢的定时器自己会停，不留到下一个测试。
  // 盯梢现在一律 500ms 一拍（不再降频）：要等够一拍，它看到任务结束才会把定时器收掉，
  // 不然残留的定时器会在下一个测试里偷偷问串（“被拒绝的任务”那条断言 0 次就会被它顶破）
  for (const [id, j] of apiMock.state.jobs) {
    if (j.running) finishJob(id, false, 'interrupted');
  }
  await sleep(700);
});

describe('烧录盯梢（切标签不停）', () => {
  it('烧录完成后：状态落位、报“烧录完成”', async () => {
    const j = await startFlash({ hex: ':00', port: 'COM5' });
    expect(appStore.get().flashJobId).toBe(j.id);
    expect(appStore.get().flashJob?.running).toBe(true);

    finishJob(j.id, true);
    await sleep(900); // 等一次 500ms 的轮询

    const after = appStore.get().flashJob;
    expect(after?.running).toBe(false);
    expect(after?.ok).toBe(true);
    expect(appStore.get().notice?.text).toContain('烧录完成');
    expect(apiMock.state.getJobCalls).toBeGreaterThanOrEqual(1);
  });

  it('★任务在跑时一律 500ms 一拍，人在别的标签页也照常问（2026-12-17 改：不再降频到 4 秒——顶栏烧录舱卡片在任何页签都可能开着，进度靠这一拍推着走）', async () => {
    const j = await startFlash({ hex: ':00', port: 'COM5' });
    // 学生切到“编译输出”去看别的
    appStore.set({ bottomTab: 'build' });

    // 500ms 一拍：这一秒多里至少问了两回（要是还在“人不在烧录页降频 4 秒”，这里会是 0）
    await sleep(1300);
    expect(apiMock.state.getJobCalls).toBeGreaterThanOrEqual(2);

    // 任务结束照样被看见、照样报信
    finishJob(j.id, true);
    await sleep(900);

    expect(apiMock.state.getJobCalls).toBeGreaterThanOrEqual(2);
    const after = appStore.get().flashJob;
    expect(after?.running).toBe(false); // 角标（flashJob.running）会停
    expect(appStore.get().notice?.text).toContain('烧录完成');
  });

  it('失败也更新状态，但不出提示条（失败只有失败卡）；取消不出声也不算报错', async () => {
    const j = await startFlash({ hex: ':00', port: 'COM5' });
    finishJob(j.id, false, 'handshake');
    await sleep(900);
    expect(appStore.get().flashJob?.ok).toBe(false);
    expect(appStore.get().flashJob?.failReason).toBe('handshake');
    expect(appStore.get().notice?.text ?? '').not.toContain('烧录');

    const j2 = await startFlash({ hex: ':00', port: 'COM5' });
    finishJob(j2.id, false, 'cancel');
    await sleep(900);
    expect(appStore.get().flashJob?.failReason).toBe('cancel');
    expect(appStore.get().notice?.text ?? '').not.toContain('烧录');
  });

  it('被服务当场拒绝的任务（running=false）：写进状态但不盯梢', async () => {
    apiMock.startFlash.mockImplementationOnce(() =>
      Promise.resolve({
        id: 'rejected-1',
        running: false,
        exitCode: 1,
        ok: false,
        log: '[SNCC] 已经有一个烧录任务在跑（编号 x）。',
        needPowerCycle: false,
        startedAt: Date.now(),
        finishedAt: Date.now(),
        phase: '拒绝',
        progress: null,
        failReason: 'busy',
      } satisfies FlashJobInfo),
    );
    const j = await startFlash({ hex: ':00', port: 'COM5' });
    expect(j.running).toBe(false);
    expect(appStore.get().flashJobId).toBe('rejected-1');
    await sleep(750);
    expect(apiMock.state.getJobCalls).toBe(0); // 没起轮询
  });
});

describe('接手正在跑的任务', () => {
  it('另一个窗口（或刷新前）点的烧录：能接过来盯', () => {
    apiMock.state.jobs.set('remote-1', {
      id: 'remote-1',
      running: true,
      exitCode: null,
      ok: null,
      log: '',
      needPowerCycle: false,
      startedAt: Date.now(),
      failReason: '',
    });
    expect(adoptRunningFlashJob(apiMock.state.jobs.get('remote-1') as FlashJobInfo)).toBe(true);
    expect(appStore.get().flashJobId).toBe('remote-1');

    // 已经在盯同一个任务：不再重复接手
    expect(adoptRunningFlashJob(apiMock.state.jobs.get('remote-1') as FlashJobInfo)).toBe(false);
  });

  it('没在跑的任务不接手', () => {
    expect(
      adoptRunningFlashJob({
        id: 'done-1',
        running: false,
        exitCode: 0,
        ok: true,
        log: '',
        needPowerCycle: false,
        startedAt: 1,
        finishedAt: 2,
      }),
    ).toBe(false);
    expect(appStore.get().flashJobId).toBeNull();
  });
});

describe('旧 HEX 拦截的快照（R09 #1）', () => {
  it('没编译成功过（没有快照）：不算旧（由“还没编译”的拦截负责）', () => {
    // 本 describe 头一个跑，文件里还没人记过快照
    expect(isFlashCodeStale()).toBe(false);
  });

  it('编译后改了源码 = 旧；改回去了 = 不旧', () => {
    const base = appStore.get().project;
    noteBuiltForFlash(base.source, base.model);
    expect(isFlashCodeStale()).toBe(false);

    appStore.set({ project: { ...base, source: `${base.source}\n// 改了一行` } });
    expect(isFlashCodeStale()).toBe(true);

    appStore.set({ project: base });
    expect(isFlashCodeStale()).toBe(false);
  });

  it('存储模式改了也算旧（它进 HEX）；只改电路不算（电路不进 HEX）', () => {
    const base = appStore.get().project;
    noteBuiltForFlash(base.source, base.model);

    appStore.set({ project: { ...base, model: 'large' } });
    expect(isFlashCodeStale()).toBe(true);
    appStore.set({ project: base });

    // 电路怎么改都不影响烧出去的程序（HEX 只从源码来），不算旧
    appStore.set({
      project: { ...base, circuit: { ...base.circuit, parts: [...base.circuit.parts] } },
    });
    expect(isFlashCodeStale()).toBe(false);
  });
});
