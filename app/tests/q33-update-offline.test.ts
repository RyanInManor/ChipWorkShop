/**
 * Q33：断网时点「检查更新」要说「没连上网，查不了」，不说「已经是最新版本」。
 * navigator.onLine 只有界面这头看得到（服务查网络源失败是静默的）；
 * 断网也照样问服务——更新源里还有 U 盘扫描那条路，U 盘里真有包就照常有新版。
 * checkUpdateNow 打桩，不碰真服务、不碰网。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const clientMock = vi.hoisted(() => ({
  checkUpdateNow: vi.fn(),
  fetchUpdateStatus: vi.fn(() => Promise.resolve(null)),
}));

vi.mock('../src/update/updateClient', () => ({
  ...clientMock,
  checkUpdateNow: clientMock.checkUpdateNow,
  applyUpdate: vi.fn(),
  installUpdateFile: vi.fn(),
  prepareUpdate: vi.fn(),
  setAutoCheck: vi.fn(),
}));

import { updateStore } from '../src/update/updateStore';

/** 服务回话的最小形状（available=null = 服务那边「没有新版」） */
const STATUS = (over: Record<string, unknown> = {}) => ({
  current: '0.3.0',
  autoCheck: true,
  busy: false,
  phase: 'idle',
  error: null,
  available: null,
  readyVersion: null,
  readyNotes: [],
  progress: null,
  justUpdated: null,
  lastFailure: null,
  sources: [{ name: '网盘', url: 'https://example.com/latest.json' }],
  checkedAt: 1,
  ...over,
});

beforeEach(() => {
  clientMock.checkUpdateNow.mockReset();
  updateStore.set({ status: null, manualCheckDone: false, netCheckFailed: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('断网时检查更新（Q33）', () => {
  it('navigator.onLine=false 且没有查到新版：标 netCheckFailed，不再标「已经是最新版本」', async () => {
    clientMock.checkUpdateNow.mockResolvedValue(STATUS());
    vi.stubGlobal('navigator', { onLine: false });
    const { checkNow } = await import('../src/update/updateStore');
    await checkNow();
    const s = updateStore.get();
    expect(s.netCheckFailed).toBe(true);
    expect(s.manualCheckDone).toBe(false);
  });

  it('在线且没查到新版：照旧「已经是最新版本」（manualCheckDone），不标断网', async () => {
    clientMock.checkUpdateNow.mockResolvedValue(STATUS());
    vi.stubGlobal('navigator', { onLine: true });
    const { checkNow } = await import('../src/update/updateStore');
    await checkNow();
    const s = updateStore.get();
    expect(s.netCheckFailed).toBe(false);
    expect(s.manualCheckDone).toBe(true);
  });

  it('断网但 U 盘里扫到了新版本：照常标「有新版」，不算查不了', async () => {
    clientMock.checkUpdateNow.mockResolvedValue(
      STATUS({ available: { version: '0.4.0', notes: ['修了些问题'], minFromBlocked: false, from: 'local' } }),
    );
    vi.stubGlobal('navigator', { onLine: false });
    const { checkNow } = await import('../src/update/updateStore');
    await checkNow();
    const s = updateStore.get();
    expect(s.netCheckFailed).toBe(false);
    expect(s.status?.available?.version).toBe('0.4.0');
  });

  it('服务没应答（断网时也可能发生）：走原来的错误提示路径，不标 netCheckFailed', async () => {
    clientMock.checkUpdateNow.mockRejectedValue(new Error('连不上'));
    vi.stubGlobal('navigator', { onLine: false });
    const { checkNow } = await import('../src/update/updateStore');
    await checkNow();
    expect(updateStore.get().netCheckFailed).toBe(false);
  });
});
