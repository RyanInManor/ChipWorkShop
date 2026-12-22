/**
 * 更新接口的接线测试（main.ts 的 /api/update/*）：
 * 注入一个假的更新调度器，验证路由通、Host / Content-Type 这些闸没被绕开。
 * 本机服务只许本机访问的 403 检查是现成的（isLocalHost），这里确认更新接口也一样被它罩着。
 */
import http from 'node:http';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/main';
import type { UpdateController, UpdateStatus } from '../src/update/controller';

const fakeStatus = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
  current: '0.2.0',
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
  sources: [],
  checkedAt: null,
  ...over,
});

function makeFakeController(): UpdateController {
  // 状态带一点记忆：installFile / setAutoCheck 改的字段，status() 读得回来（和真身一样）
  let readyVersion: string | null = '0.3.0';
  let autoCheck = true;
  return {
    status: () => fakeStatus({ readyVersion, autoCheck }),
    checkNow: vi.fn(async () => fakeStatus({ checkedAt: 1, readyVersion })),
    prepare: vi.fn(async () => fakeStatus({ readyVersion })),
    installFile: vi.fn(async (p: string) => {
      readyVersion = '0.9.9';
      return fakeStatus({ readyVersion });
    }),
    apply: () => fakeStatus({ readyVersion }),
    setAutoCheck: (on: boolean) => {
      autoCheck = on;
      return fakeStatus({ autoCheck, readyVersion });
    },
    init: () => undefined,
  };
}

let server: http.Server | null = null;
let port = 0;

afterAll(() => {
  server?.close();
});

async function start(app: http.RequestListener): Promise<void> {
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
}

const get = (path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
  });

const post = (path: string, body: Buffer | string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Length': Buffer.byteLength(body), ...headers } },
      (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });

describe('/api/update/* 接线', () => {
  it('GET /api/update/status 回当前状态', async () => {
    await start(createApp({ updateController: makeFakeController() }));
    const r = await get('/api/update/status');
    expect(r.status).toBe(200);
    const j = JSON.parse(r.body) as { ok: boolean; status: UpdateStatus };
    expect(j.ok).toBe(true);
    expect(j.status.readyVersion).toBe('0.3.0');
  });

  it('非本机的 Host 一律 403（更新接口也不许外面碰）', async () => {
    await start(createApp({ updateController: makeFakeController() }));
    const r = await get('/api/update/status', { Host: 'evil.example.com' });
    expect(r.status).toBe(403);
  });

  it('install-file：Content-Type 不是 zip / 字节流就 415', async () => {
    await start(createApp({ updateController: makeFakeController() }));
    const r = await post('/api/update/install-file', Buffer.from([1, 2, 3]), { 'Content-Type': 'text/plain' });
    expect(r.status).toBe(415);
    const r2 = await post('/api/update/install-file', Buffer.from([1, 2, 3]), { 'Content-Type': 'application/zip' });
    expect(r2.status).toBe(200);
    const j = JSON.parse(r2.body) as { ok: boolean; status: UpdateStatus };
    expect(j.ok).toBe(true);
    expect(j.status.readyVersion).toBe('0.9.9');
  });

  it('POST /api/update/settings 能关掉自动检查', async () => {
    await start(createApp({ updateController: makeFakeController() }));
    const r = await post('/api/update/settings', JSON.stringify({ autoCheck: false }), { 'Content-Type': 'application/json' });
    expect(r.status).toBe(200);
    const j = JSON.parse(r.body) as { status: UpdateStatus };
    expect(j.status.autoCheck).toBe(false);
  });

  it('POST /api/update/check 把调度器的失败转成 ok:false + 中文 error', async () => {
    const controller = makeFakeController();
    (controller.checkNow as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('有一件更新的事正在做，稍等一下'));
    await start(createApp({ updateController: controller }));
    const r = await post('/api/update/check', '', { 'Content-Type': 'application/json' });
    expect(r.status).toBe(200);
    const j = JSON.parse(r.body) as { ok: boolean; error?: string };
    expect(j.ok).toBe(false);
    expect(j.error).toContain('正在做');
  });
});
