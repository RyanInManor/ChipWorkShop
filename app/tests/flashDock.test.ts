/**
 * 烧录舱（顶栏「烧录」按钮下方的卡片）的测试。
 *
 * 三块：
 * - pickPort：0 个等板子 / 1 个直接用 / 多个先滤像板子的 / 默认高亮上次烧过的口；
 * - dockState：任务字段（+流程线索）→ 卡片七态之一和步骤灯序号；取消不算失败；needPowerCycle → wait；
 * - 一键流程：用假的 ./api（不碰本机服务、不碰串口）+ 假定时器驱动——
 *   自动编译 → 没板子等 → 板子出现自动开烧 → 完成（含自动收起）；
 *   多块板子要人选；编译失败不烧、能「再试一次」；取消的两条路；大模式 / 工具没找到当场拦下；
 *   任务在跑时轮询一律 500ms、人不在烧录页也照常（和 flashActions.test.ts 各守一头）；
 *   lastUsed（上次烧过的串口）的读写。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlashJobInfo, SerialPortInfo } from '@sncc/protocol';

/** 假的 api 层：任务表放在这里，测试手动改任务状态来驱动盯梢 */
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
    fetchFlashJobs: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock('../src/api', () => apiMock);

import {
  __resetDockForTests,
  cancelDock,
  choosePort,
  dockState,
  getDockSnapshot,
  loadFlashLastPort,
  pickPort,
  retryDock,
  startOneClickFlash,
} from '../src/flashDock';
import { appStore } from '../src/store';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 一份能通过的编译结果（字段按 CompileResponse 的形状给全） */
const OK_COMPILE = {
  ok: true,
  hex: ':00000001FF',
  codeBytes: 1,
  codeLimit: 8192,
  dialect: 'sdcc',
  changed: false,
  findings: [],
  diagnostics: [],
  rawOutput: '',
  durationMs: 5,
};

const BOARD: SerialPortInfo = { port: 'COM5', description: 'USB-SERIAL CH340' };

/** 把假任务扳到某个中间状态（盯梢的下一拍就能看到） */
function setJob(id: string, patch: Partial<FlashJobInfo>): void {
  const j = apiMock.state.jobs.get(id);
  if (j) Object.assign(j, patch);
}

/** 把假任务扳到结束态 */
function finishJob(id: string, ok: boolean, failReason = ''): void {
  const j = apiMock.state.jobs.get(id);
  if (!j) return;
  j.running = false;
  j.ok = ok;
  j.exitCode = ok ? 0 : 1;
  j.finishedAt = Date.now();
  j.failReason = failReason;
}

const lsMap = new Map<string, string>();

/** 推进假时钟；多走一拍空的让定时器回调里排队的 Promise 全落地 */
async function step(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
}

const mkJob = (o: Partial<FlashJobInfo> = {}): FlashJobInfo => ({
  id: 'j1',
  running: true,
  exitCode: null,
  ok: null,
  log: '',
  needPowerCycle: false,
  startedAt: 1_000_000,
  ...o,
});

beforeEach(() => {
  vi.useFakeTimers();
  lsMap.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => lsMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      lsMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      lsMap.delete(k);
    },
  });
  apiMock.state.jobs.clear();
  apiMock.state.startCalls = 0;
  apiMock.state.getJobCalls = 0;
  apiMock.compileSource.mockReset();
  apiMock.fetchPorts.mockReset();
  apiMock.fetchPorts.mockResolvedValue({ ports: [] });
  apiMock.startFlash.mockClear();
  apiMock.getFlashJob.mockClear();
  apiMock.cancelFlash.mockClear();
  const st = appStore.get();
  appStore.set({
    flashJob: null,
    flashJobId: null,
    notice: null,
    bottomTab: 'flash',
    health: null,
    build: null,
    building: false,
    project: { ...st.project, source: 'void main() { while (1) {} }', model: 'small' },
  });
});

afterEach(async () => {
  // 在跑的任务全扳成结束，让盯梢看到、把定时器收掉，不留到下一个测试
  for (const [, j] of apiMock.state.jobs) {
    if (j.running) finishJob(j.id, false, 'interrupted');
  }
  await step(600);
  __resetDockForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ───────────── pickPort ─────────────

describe('pickPort：选哪个串口', () => {
  it('0 个 → 等板子；1 个 → 直接用', () => {
    expect(pickPort([], '')).toEqual({ kind: 'noboard' });
    expect(pickPort([BOARD], '').kind).toBe('use');
  });

  it('多个：只有一个像板子的 → 直接用它，不问人', () => {
    const r = pickPort(
      [
        { port: 'COM3', description: 'Intel(R) Active Management Technology' },
        { port: 'COM9', description: '蓝牙链接上的标准串行' },
        BOARD,
      ],
      '',
    );
    expect(r).toEqual({ kind: 'use', port: BOARD });
  });

  it('多个：两块像板子的 → 要人选，默认高亮上次烧过的那块', () => {
    const r = pickPort([BOARD, { port: 'COM7', description: 'USB-SERIAL CH340' }], 'COM7');
    expect(r.kind).toBe('pick');
    if (r.kind === 'pick') {
      expect(r.ports.map((p) => p.port)).toEqual(['COM5', 'COM7']);
      expect(r.defaultPort).toBe('COM7');
    }
  });

  it('多个：上次烧过的口不在候选里 → 默认高亮第一个', () => {
    const r = pickPort([BOARD, { port: 'COM7', description: 'USB-SERIAL CH340' }], 'COM99');
    expect(r.kind).toBe('pick');
    if (r.kind === 'pick') expect(r.defaultPort).toBe('COM5');
  });

  it('多个：没有一个像板子的 → 不硬滤，把整份列表摆出来让人选', () => {
    const r = pickPort(
      [
        { port: 'COM3', description: '某个调试口' },
        { port: 'COM4', description: '另一个设备' },
      ],
      '',
    );
    expect(r.kind).toBe('pick');
    if (r.kind === 'pick') expect(r.ports).toHaveLength(2);
  });
});

// ───────────── dockState：卡片状态推演 ─────────────

describe('dockState：任务字段 → 卡片状态和步骤灯', () => {
  it('没任务 → prep（步骤灯没开始）；流程线索：编译中 / 没板子 / 让人选', () => {
    expect(dockState(null)).toMatchObject({ state: 'prep', step: -1 });
    expect(dockState(null, { compiling: true })).toMatchObject({ state: 'prep', stage: '正在编译…' });
    expect(dockState(null, { noboard: true })).toMatchObject({ state: 'noboard' });
    const p = dockState(null, { pick: { ports: [BOARD], defaultPort: 'COM5' } });
    expect(p).toMatchObject({ state: 'pick', pickPorts: [BOARD], pickDefault: 'COM5' });
  });

  it('启动烧录工具 → prep（步骤灯 0 连上）；等待上电 / needPowerCycle → wait（步骤灯 1）', () => {
    expect(dockState(mkJob({ phase: '启动烧录工具' }))).toMatchObject({ state: 'prep', step: 0 });
    expect(dockState(mkJob({ phase: '等待上电' }))).toMatchObject({ state: 'wait', step: 1, waitSince: 1_000_000 });
    expect(dockState(mkJob({ phase: '启动烧录工具', needPowerCycle: true }))).toMatchObject({ state: 'wait', step: 1 });
  });

  it('连上之后的各阶段 → run；步骤灯按 擦除2 / 写入3 推进；写入百分比只用 progress', () => {
    expect(dockState(mkJob({ phase: '已连上板子' }))).toMatchObject({ state: 'run', step: 2, progress: null });
    expect(dockState(mkJob({ phase: '切换高速模式' }))).toMatchObject({ state: 'run', step: 2 });
    expect(dockState(mkJob({ phase: '正在擦除' }))).toMatchObject({ state: 'run', step: 2 });
    expect(dockState(mkJob({ phase: '正在写入', progress: 0.4 }))).toMatchObject({ state: 'run', step: 3, progress: 0.4 });
    expect(dockState(mkJob({ phase: '写入芯片配置', progress: 1 }))).toMatchObject({ state: 'run', step: 3, progress: 1 });
    expect(dockState(mkJob({ phase: '收尾', progress: 1 }))).toMatchObject({ state: 'run', step: 3 });
    // progress 没给就是 null，不从日志里猜
    expect(dockState(mkJob({ phase: '正在写入' }))).toMatchObject({ state: 'run', progress: null });
  });

  it('烧成 → done（步骤灯 4 完成，带用时秒）', () => {
    const v = dockState(mkJob({ running: false, ok: true, exitCode: 0, startedAt: 1000, finishedAt: 9400 }));
    expect(v).toMatchObject({ state: 'done', step: 4, seconds: 8 });
  });

  it('失败 → fail + 一句原因（FAIL_TEXT）；取消不算失败（cancelled=true）；被拒绝的任务步骤灯没开始', () => {
    const v = dockState(mkJob({ running: false, ok: false, exitCode: 1, failReason: 'handshake' }));
    expect(v).toMatchObject({ state: 'fail', cancelled: false });
    expect(v.failText).toContain('下载模式');

    const c = dockState(mkJob({ running: false, ok: false, exitCode: 1, failReason: 'cancel' }));
    expect(c).toMatchObject({ state: 'fail', cancelled: true });
    expect(c.failText).toContain('已取消');

    const r = dockState(mkJob({ running: false, ok: false, exitCode: 1, phase: '拒绝', failReason: 'busy' }));
    expect(r).toMatchObject({ state: 'fail', step: -1 });
  });
});

// ───────────── 一键流程（假 api + 假定时器驱动） ─────────────

describe('一键流程', () => {
  it('自动编译 → 没板子先等 → 板子一出现就自动开烧 → 完成 → 自动收起 → 回空闲', async () => {
    // 编译用“攥在手里”的承诺：编译中这一拍才拍得住（假 api 的承诺一排队就落地，中间态一闪就过）
    let resolveCompile: (v: unknown) => void = () => undefined;
    apiMock.compileSource.mockImplementation(() => new Promise((res) => { resolveCompile = res; }));
    let probeCalls = 0;
    apiMock.fetchPorts.mockImplementation(() => {
      probeCalls += 1;
      return Promise.resolve(probeCalls === 1 ? { ports: [] } : { ports: [BOARD] });
    });

    startOneClickFlash();
    await step(1);
    // 卡片在编译（代码还没编过：自动先编，不用学生先去点 F5）
    expect(getDockSnapshot()).toMatchObject({ state: 'prep', compiling: true, stage: '正在编译…' });

    resolveCompile({ ...OK_COMPILE });
    await step(1);
    expect(apiMock.compileSource).toHaveBeenCalledTimes(1);
    expect(appStore.get().build?.ok).toBe(true);

    await step(1);
    // 编译完一查：没板子 → 等着，别开烧
    expect(getDockSnapshot().state).toBe('noboard');
    expect(apiMock.startFlash).not.toHaveBeenCalled();

    // 2 秒一拍地查；板子插上了 → 自动开烧
    await step(2000);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    expect(apiMock.startFlash.mock.calls[0][0]).toMatchObject({ hex: OK_COMPILE.hex, port: 'COM5' });
    expect(getDockSnapshot()).toMatchObject({ state: 'prep', port: 'COM5' });

    // 任务在跑时轮询一律 500ms 一拍，人不在烧录页也照常（卡片可能收起成按钮上的环）
    appStore.set({ bottomTab: 'serial' });
    const callsAfterStart = apiMock.state.getJobCalls;
    await step(1000);
    expect(apiMock.state.getJobCalls - callsAfterStart).toBeGreaterThanOrEqual(2);

    // 等上电 → wait；写入 → run + 百分比
    setJob('job-1', { phase: '等待上电', needPowerCycle: true });
    await step(500);
    expect(getDockSnapshot()).toMatchObject({ state: 'wait', step: 1 });
    setJob('job-1', { phase: '正在写入', needPowerCycle: false, progress: 0.42 });
    await step(500);
    expect(getDockSnapshot()).toMatchObject({ state: 'run', step: 3, progress: 0.42 });

    // 完成 → done（按钮变“✓ 已烧录”）；4 秒后自动收起，再过 3 秒回空闲
    finishJob('job-1', true);
    await step(500);
    expect(getDockSnapshot()).toMatchObject({ state: 'done', collapsed: false });
    expect(getDockSnapshot().seconds).toBeGreaterThanOrEqual(1);
    await step(4000);
    expect(getDockSnapshot()).toMatchObject({ state: 'done', collapsed: true });
    await step(3000);
    expect(getDockSnapshot().state).toBe('idle');
  });

  it('接了多块板子：卡片让人选（默认高亮上次烧过的），点了才开始；烧过的口记下来', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({
      ports: [
        { port: 'COM9', description: '别的设备' },
        { port: 'COM5', description: 'USB-SERIAL CH340' },
        { port: 'COM7', description: 'USB-SERIAL CH340' },
      ],
    });
    lsMap.set('sncc.flashLastPort.v1', 'COM7');

    startOneClickFlash();
    await step(2);
    const s = getDockSnapshot();
    expect(s.state).toBe('pick');
    expect(s.pickPorts.map((p) => p.port)).toEqual(['COM5', 'COM7']); // 不像板子的 COM9 滤掉了
    expect(s.pickDefault).toBe('COM7'); // 上次烧过的默认高亮
    expect(apiMock.startFlash).not.toHaveBeenCalled();

    choosePort('COM5');
    await step(1);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    expect(apiMock.startFlash.mock.calls[0][0]).toMatchObject({ port: 'COM5' });
    expect(getDockSnapshot().port).toBe('COM5');
    expect(loadFlashLastPort()).toBe('COM5'); // 这次烧的口记成“上次”
  });

  it('编译没通过：不烧、不去查串口，卡片讲清怎么办，「再试一次」能重来', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE, ok: false, hex: undefined });
    startOneClickFlash();
    await step(2);
    const s = getDockSnapshot();
    expect(s.state).toBe('fail');
    expect(s.failText).toContain('编译没通过');
    expect(apiMock.startFlash).not.toHaveBeenCalled();
    expect(apiMock.fetchPorts).not.toHaveBeenCalled();
    expect(appStore.get().bottomTab).toBe('build'); // 错误的中文说明在「编译输出」里

    // 再试一次：这次编译过了、板子在 → 开烧
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({ ports: [BOARD] });
    retryDock();
    await step(2);
    expect(apiMock.compileSource).toHaveBeenCalledTimes(2);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    expect(getDockSnapshot().state).toBe('prep');
  });

  it('取消：还没开烧直接收摊；烧录在跑喊停工具，等任务结束变成“已取消”（中性，不算失败），也能再试一次', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    // 前半：等板子的时候取消 → 直接回空闲
    apiMock.fetchPorts.mockResolvedValue({ ports: [] });
    startOneClickFlash();
    await step(2);
    expect(getDockSnapshot().state).toBe('noboard');
    cancelDock();
    expect(getDockSnapshot().state).toBe('idle');
    expect(apiMock.cancelFlash).not.toHaveBeenCalled();

    // 后半：烧上了再取消 → 喊停工具，卡片变中性灰的“已取消”
    // （前半的流程只查了串口、没开烧，所以这是第一个任务 job-1）
    apiMock.fetchPorts.mockResolvedValue({ ports: [BOARD] });
    startOneClickFlash();
    await step(2000);
    expect(getDockSnapshot().state).toBe('prep'); // 开烧了
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    cancelDock();
    expect(apiMock.cancelFlash).toHaveBeenCalledWith('job-1');
    setJob('job-1', { running: false, ok: false, exitCode: 1, failReason: 'cancel', finishedAt: Date.now() });
    await step(500);
    expect(getDockSnapshot()).toMatchObject({ state: 'fail', cancelled: true });
    expect(getDockSnapshot().failText).toContain('已取消');

    retryDock();
    await step(2);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(2); // 编译结果还在、代码没改：不再编，直接开烧
  });

  it('当场拦下的两类：大模式跑不了、没找到烧录工具——不编译、不查串口，讲清怎么办', async () => {
    appStore.set({ project: { ...appStore.get().project, model: 'large' } });
    startOneClickFlash();
    await step(1);
    expect(getDockSnapshot()).toMatchObject({ state: 'fail' });
    expect(getDockSnapshot().failText).toContain('大模式');
    expect(apiMock.compileSource).not.toHaveBeenCalled();

    cancelDock();
    appStore.set({
      project: { ...appStore.get().project, model: 'small' },
      health: { app: 'sncc', version: '0.2.0', sdcc: { found: true }, stcgal: { found: false, hint: '没找到烧录工具（stcgal）' } },
    });
    startOneClickFlash();
    await step(1);
    expect(getDockSnapshot()).toMatchObject({ state: 'fail' });
    expect(getDockSnapshot().failText).toContain('没找到烧录工具');
    expect(apiMock.compileSource).not.toHaveBeenCalled();
    expect(apiMock.fetchPorts).not.toHaveBeenCalled();
  });

  it('代码改过没重新编译：再点烧录会自动重新编译一遍（烧的是新程序）', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({ ports: [BOARD] });
    startOneClickFlash();
    await step(2000);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    // 烧录在跑时点「取消」：只是喊停工具，流程还活着；等任务真的结束（已取消）再重来
    cancelDock();
    expect(apiMock.cancelFlash).toHaveBeenCalledWith('job-1');
    setJob('job-1', { running: false, ok: false, exitCode: 1, failReason: 'cancel', finishedAt: Date.now() });
    await step(500);
    expect(getDockSnapshot()).toMatchObject({ state: 'fail', cancelled: true });
    // 学生改了代码 → 现有 HEX 旧了 → 再试一次要重新编译
    appStore.set({ project: { ...appStore.get().project, source: `${appStore.get().project.source}\n// 改了一行` } });
    retryDock();
    await step(2000);
    expect(apiMock.compileSource).toHaveBeenCalledTimes(2);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(2);
  });
});
