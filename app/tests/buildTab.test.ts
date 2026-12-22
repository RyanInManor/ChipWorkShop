/**
 * 编译时底部页签的去留（R05 #13）、编译失败时说明旧程序还在跑（R06 #13）、复位提示（R06 #11）。
 * 用假的 ./api：compileSource 按测试的意思回“通过”或“没通过”，不碰本机服务。
 * 仿真线程（浏览器的 Worker）在测试环境里没有：换成一个假的，消息收下就丢。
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

/** 测试环境里没有仿真线程（浏览器的 Worker）：换成一个只收不回的假线程，发给它的消息丢掉就行 */
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}
vi.stubGlobal('Worker', FakeWorker);

import { build, reset } from '../src/actions';
import { appStore } from '../src/store';

const base = { codeBytes: 0, codeLimit: 8192, dialect: 'keil', changed: false, findings: [], durationMs: 1, rawOutput: '' };
const okRes = { ...base, ok: true, hex: ':0100000000FE', codeBytes: 1, diagnostics: [] } as unknown as CompileResponse;
const badRes = {
  ...base,
  ok: false,
  diagnostics: [{ severity: 'error', line: 3, column: 1, message: 'syntax error', zh: '语法错误', hint: '' }],
} as unknown as CompileResponse;

describe('编译时底部页签的去留', () => {
  beforeEach(() => {
    apiMock.compileSource.mockReset();
    appStore.set({
      project: { ...appStore.get().project, source: 'void main(void) { while (1); }' },
      bottomTab: 'serial',
      building: false,
      notice: null,
      runState: 'ready',
    });
  });

  it('编译通过：学生正看着串口终端，页签留在原地，提示条报「编译通过」', async () => {
    apiMock.compileSource.mockResolvedValue(okRes);
    expect(await build(false)).toBe(true);
    expect(appStore.get().bottomTab).toBe('serial');
    expect(appStore.get().notice?.kind).toBe('info');
    expect(appStore.get().notice?.cue).toBe('success');
    expect(appStore.get().notice?.text).toContain('编译通过');
  });

  it('编译没通过：切到「编译输出」去（错误在那儿）', async () => {
    apiMock.compileSource.mockResolvedValue(badRes);
    expect(await build(false)).toBe(false);
    expect(appStore.get().bottomTab).toBe('build');
    expect(appStore.get().notice?.text).toContain('有 1 个错误');
    expect(appStore.get().notice?.text ?? '').not.toContain('上一次编译');
  });

  it('没通过、而旧程序还在画布上跑着：提示里说清现在跑的是上一次编译的程序', async () => {
    appStore.set({ runState: 'running' });
    apiMock.compileSource.mockResolvedValue(badRes);
    await build(false);
    expect(appStore.get().notice?.text).toContain('上一次编译的程序');
  });
});

describe('复位后说一声', () => {
  beforeEach(() => {
    apiMock.compileSource.mockReset();
    appStore.set({ notice: null });
  });

  it('运行中复位：回到开头接着跑', () => {
    appStore.set({ runState: 'running' });
    reset();
    expect(appStore.get().notice?.text).toContain('重新开始跑了');
    expect(appStore.get().runState).toBe('running');
  });

  it('暂停着复位：回到开头停着，提示去点「运行」', () => {
    appStore.set({ runState: 'paused' });
    reset();
    expect(appStore.get().notice?.text).toContain('点「运行」');
    expect(appStore.get().runState).toBe('paused');
  });

  it('还没有程序：什么都不说', () => {
    appStore.set({ runState: 'empty' });
    reset();
    expect(appStore.get().notice).toBeNull();
  });
});
