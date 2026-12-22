/**
 * 还没编译过的时候按 F10（单步）：先编译，装好了停在程序的第一步。
 * 12-17 界面冒烟抓到：以前这时候直接 return，按 F10 一点反应都没有。
 * 用假的 ./api（compileSource 按测试的意思回话）；假的仿真线程把发给它的消息按先后记下来。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompileResponse } from '@sncc/protocol';

const apiMock = vi.hoisted(() => ({
  compileSource: vi.fn(),
  fetchPorts: vi.fn(() => Promise.resolve({ ports: [] })),
  getFlashJob: vi.fn(() => Promise.resolve(null)),
  cancelFlash: vi.fn(() => Promise.resolve(null)),
  fetchFlashJobs: vi.fn(() => Promise.resolve([])),
  startFlash: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../src/api', () => apiMock);

/** 假的仿真线程：发给它的消息记在 sent 里，好检查先后 */
class FakeWorker {
  static sent: Array<{ type: string; mode?: string }> = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  postMessage(m: { type: string; mode?: string }): void {
    FakeWorker.sent.push(m);
  }
  terminate(): void {}
}
vi.stubGlobal('Worker', FakeWorker);

import { step } from '../src/actions';
import { appStore } from '../src/store';

const base = { codeBytes: 0, codeLimit: 8192, dialect: 'keil', changed: false, findings: [], durationMs: 1, rawOutput: '' };
const okRes = { ...base, ok: true, hex: ':0100000000FE', codeBytes: 1, diagnostics: [] } as unknown as CompileResponse;
const badRes = {
  ...base,
  ok: false,
  diagnostics: [{ severity: 'error', line: 3, column: 1, message: 'syntax error', zh: '语法错误', hint: '' }],
} as unknown as CompileResponse;

/** 等某个条件成立（最多 1 秒）：编译是异步的，单步在它之后才发生 */
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};

const types = () => FakeWorker.sent.map((m) => m.type + (m.mode ? `:${m.mode}` : ''));

describe('还没编译过的时候单步', () => {
  beforeEach(() => {
    apiMock.compileSource.mockReset();
    FakeWorker.sent.length = 0;
    appStore.set({
      project: { ...appStore.get().project, source: 'void main(void) { while (1); }' },
      runState: 'empty',
      build: null,
      building: false,
      notice: null,
    });
  });

  it('先编译，装好以后直接停在第一步（不先跑起来）', async () => {
    apiMock.compileSource.mockResolvedValue(okRes);
    step('line');
    expect(apiMock.compileSource).toHaveBeenCalledTimes(1);
    await until(() => appStore.get().runState === 'paused');
    expect(appStore.get().runState).toBe('paused');
    const t = types();
    const load = t.indexOf('load');
    const st = t.indexOf('step:line');
    expect(load).toBeGreaterThanOrEqual(0);
    expect(st).toBeGreaterThan(load);
    expect(t).not.toContain('run');
    expect(t).not.toContain('pause');
  });

  it('编译没通过：不单步，状态还是「还没运行」，提示说编译没过', async () => {
    apiMock.compileSource.mockResolvedValue(badRes);
    step('line');
    await until(() => appStore.get().building === false && appStore.get().build !== null);
    await new Promise((r) => setTimeout(r, 20));
    expect(appStore.get().runState).toBe('empty');
    expect(types()).not.toContain('step:line');
    expect(appStore.get().notice?.text).toContain('编译没通过');
  });

  it('编译期间学生已经按了 F5（程序跑起来了）：不再补一次单步', async () => {
    apiMock.compileSource.mockResolvedValue(okRes);
    step('line');
    // 编译还没回话，学生按了 F5：这时 run() 看到还没装好，会自己再发起一次编译——让它直接拿到“已经在编译”
    await until(() => apiMock.compileSource.mock.calls.length === 1);
    // 模拟：编译回话之前状态被别人改成了 running（比如装好以后 F5 抢先开跑）
    appStore.set({ runState: 'running' });
    await until(() => appStore.get().building === false && appStore.get().build !== null);
    await new Promise((r) => setTimeout(r, 20));
    expect(types()).not.toContain('step:line');
  });
});

describe('已经在程序里的时候单步（原来的行为，别改坏）', () => {
  beforeEach(() => {
    apiMock.compileSource.mockReset();
    FakeWorker.sent.length = 0;
    appStore.set({ building: false, notice: null });
  });

  it('装好了还没跑：直接单步，状态变「已暂停」', () => {
    appStore.set({ runState: 'ready', build: okRes });
    step('line');
    expect(appStore.get().runState).toBe('paused');
    expect(types()).toEqual(['step:line']);
    expect(apiMock.compileSource).not.toHaveBeenCalled();
  });

  it('正跑着：先暂停再走一步', () => {
    appStore.set({ runState: 'running', build: okRes });
    step('line');
    expect(appStore.get().runState).toBe('paused');
    expect(types()).toEqual(['pause', 'step:line']);
  });

  it('按指令单步（不是按行）', () => {
    appStore.set({ runState: 'paused', build: okRes });
    step('instruction');
    expect(appStore.get().runState).toBe('paused');
    expect(types()).toEqual(['step:instruction']);
  });
});
