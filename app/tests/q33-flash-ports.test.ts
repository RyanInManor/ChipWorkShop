/**
 * Q33 烧录舱改动：
 * - pickPort：唯一的串口带着「不像板子」的厂商号（VID）→ confirm（先问一句，别闷头开烧）；
 *   VID 是常见烧录芯片 / 拿不到 VID → 照老规矩直接用；多口的老规矩不变。
 * - dockState / 快照：confirm 态带 confirmPort。
 * - 一键流程：confirm 时不开烧（startFlash 一次都不叫）；「还是要试试」→ 用那个口开烧；
 *   取消 → 整个收摊。
 * - boardPrepLine：offboard / boardPrep / 兜底三档；portLooksForeign 的名单判断。
 * 全程用假的 ./api，不碰串口、不叫真的烧录工具。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SerialPortInfo } from '@sncc/protocol';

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
  const state = { jobs: new Map<string, Job>(), startCalls: 0 };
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
    getFlashJob: vi.fn(() => Promise.resolve(null)),
    cancelFlash: vi.fn(() => Promise.resolve()),
    fetchFlashJobs: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock('../src/api', () => apiMock);

import {
  __resetDockForTests,
  cancelDock,
  dockState,
  getDockSnapshot,
  pickPort,
  startOneClickFlash,
  usePortAnyway,
} from '../src/flashDock';
import { BOARD_VIDS, GENERIC_BOARD_PREP, OFFBOARD_TEXT, boardPrepLine, portLooksForeign } from '../src/flashText';
import { appStore } from '../src/store';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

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

/** 板载 CH340（带 VID，服务 /api/ports 报的形状） */
const BOARD: SerialPortInfo = { port: 'COM3', description: 'USB-SERIAL CH340', vid: '1A86', pid: '7523' };
/** 不是烧录芯片的 USB 串口（比如开发板之外的一个设备） */
const FOREIGN: SerialPortInfo = { port: 'COM7', description: 'USB Serial Device', vid: '2341', pid: '0001' };

async function step(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
  apiMock.state.jobs.clear();
  apiMock.state.startCalls = 0;
  apiMock.compileSource.mockReset();
  apiMock.fetchPorts.mockReset();
  apiMock.fetchPorts.mockResolvedValue({ ports: [] });
  apiMock.startFlash.mockClear();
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
  await step(10);
  __resetDockForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('pickPort：唯一的口像不像板子（Q33）', () => {
  it('唯一口 VID 是常见烧录芯片（CH340=1A86）→ 直接用，不多问', () => {
    expect(pickPort([BOARD], '')).toEqual({ kind: 'use', port: BOARD });
  });

  it('唯一口 VID 是别的厂商（2341）→ confirm，把口带回去让学生点头', () => {
    const r = pickPort([FOREIGN], '');
    expect(r).toEqual({ kind: 'confirm', port: FOREIGN });
  });

  it('唯一口拿不到 VID（服务没报）→ 跳过这一问，照老规矩直接用', () => {
    const noVid: SerialPortInfo = { port: 'COM5', description: 'USB-SERIAL CH340' };
    expect(pickPort([noVid], '').kind).toBe('use');
  });

  it('小写 vid 也认得（服务报的十六进制可能带小写）', () => {
    expect(portLooksForeign({ vid: '1a86' })).toBe(false);
    expect(portLooksForeign({ vid: '1A86' })).toBe(false);
    expect(portLooksForeign({ vid: '2341' })).toBe(true);
    expect(portLooksForeign({ vid: '' })).toBe(false);
    expect(portLooksForeign({})).toBe(false);
  });

  it('VID 名单：CH340/CH341、PL2303、FTDI、CP210x 四家都在', () => {
    expect([...BOARD_VIDS].sort()).toEqual(['0403', '067B', '10C4', '1A86']);
  });

  it('多个口的老规矩不变：滤出像板子的让人选；没有像的整份摆出来', () => {
    const r = pickPort([FOREIGN, BOARD], '');
    expect(r.kind).toBe('pick');
    const r2 = pickPort(
      [
        { port: 'COM7', description: '调试器', vid: '2341' },
        { port: 'COM8', description: '别的口', vid: '0D9D' },
      ],
      '',
    );
    expect(r2.kind).toBe('pick');
  });
});

describe('dockState：confirm 态', () => {
  it('confirm 线索 → confirm 态 + 原话 + confirmPort；别的态 confirmPort 是 null', () => {
    const v = dockState(null, { confirm: FOREIGN });
    expect(v.state).toBe('confirm');
    expect(v.stage).toBe('这个串口看起来不像单片机板');
    expect(v.confirmPort).toEqual(FOREIGN);
    expect(dockState(null).confirmPort).toBeNull();
    expect(dockState(null, { noboard: true }).confirmPort).toBeNull();
  });
});

describe('一键流程：唯一的口不像板子时先问（假 api 驱动）', () => {
  it('confirm 态不开烧；点「还是要试试」→ 用那个口开烧；取消 → 回空闲', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({ ports: [FOREIGN] });

    startOneClickFlash();
    await step(2);
    const s = getDockSnapshot();
    expect(s.state).toBe('confirm');
    expect(s.confirmPort?.port).toBe('COM7');
    expect(s.stage).toContain('不像单片机板');
    expect(apiMock.startFlash).not.toHaveBeenCalled(); // 问的时候绝不能闷头开烧

    // 干等也不会自己开烧（confirm 态不查下一轮口）
    await step(5000);
    expect(apiMock.startFlash).not.toHaveBeenCalled();

    // 学生点头：就用这个口
    usePortAnyway();
    await step(1);
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    expect(apiMock.startFlash.mock.calls[0][0]).toMatchObject({ port: 'COM7' });
    expect(getDockSnapshot().port).toBe('COM7');

    // 收尾：把任务扳成完成，别把定时器留给下一个测试
    const j = apiMock.state.jobs.get('job-1');
    if (j) {
      j.running = false;
      j.ok = true;
      j.exitCode = 0;
      j.finishedAt = Date.now();
    }
    await step(10);
  });

  it('confirm 态点「先不烧了」→ 整个收摊回空闲，不开烧', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({ ports: [FOREIGN] });
    startOneClickFlash();
    await step(2);
    expect(getDockSnapshot().state).toBe('confirm');
    cancelDock();
    expect(getDockSnapshot().state).toBe('idle');
    expect(apiMock.startFlash).not.toHaveBeenCalled();
  });

  it('板子插上后（VID 1A86）照旧直接烧，不问多余的一句', async () => {
    apiMock.compileSource.mockResolvedValue({ ...OK_COMPILE });
    apiMock.fetchPorts.mockResolvedValue({ ports: [BOARD] });
    startOneClickFlash();
    await step(2);
    expect(getDockSnapshot().state).toBe('prep'); // 已经开烧（卡片在“启动烧录工具”）
    expect(apiMock.startFlash).toHaveBeenCalledTimes(1);
    const j = apiMock.state.jobs.get('job-1');
    if (j) {
      j.running = false;
      j.ok = true;
      j.exitCode = 0;
      j.finishedAt = Date.now();
    }
    await step(10);
  });
});

describe('boardPrepLine：烧成/失败卡上的「板上准备」一句', () => {
  it('例程标了 offboard → 「这个例程的元件不在基础板上，要自己外接。」', () => {
    expect(boardPrepLine({ offboard: true })).toBe(OFFBOARD_TEXT);
    expect(boardPrepLine({ offboard: true, boardPrep: '先这样' })).toBe(OFFBOARD_TEXT); // offboard 优先
  });

  it('例程写了 boardPrep → 原样用例程那句', () => {
    expect(boardPrepLine({ boardPrep: '板上拨码开关 SW1 全部拨到 ON' })).toBe('板上拨码开关 SW1 全部拨到 ON');
  });

  it('不是例程 / 字段没写 / 传了空 → 通用的「板上的拨码开关、跳线帽要先照例程说明拨好。」', () => {
    expect(boardPrepLine(null)).toBe(GENERIC_BOARD_PREP);
    expect(boardPrepLine(undefined)).toBe(GENERIC_BOARD_PREP);
    expect(boardPrepLine({})).toBe(GENERIC_BOARD_PREP);
    expect(boardPrepLine({ boardPrep: '   ' })).toBe(GENERIC_BOARD_PREP);
    expect(boardPrepLine('字符串也不炸')).toBe(GENERIC_BOARD_PREP);
  });
});
