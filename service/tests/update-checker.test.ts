/**
 * 网络源检查和下载的测试。用本机 http 服务器当「更新源」——
 * 真正的公网源反正要靠 HTTPS + SHA-256，行为在这里能一模一样地模拟。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { downloadPackage, fetchLatestManifest } from '../src/update/checker';
import { makeTestZip } from './helpers/makeTestZip';

let server: http.Server | null = null;
let port = 0;

/** 起一个只属于这个测试的本机 http 服务器 */
async function listen(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<number> {
  server = http.createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  return port;
}

afterAll(() => {
  server?.close();
});

const sha256Hex = (data: Buffer | string): string => crypto.createHash('sha256').update(data).digest('hex');

const latestJson = (url: string, bytes: number, sha: string): string =>
  JSON.stringify({
    format: 1,
    version: '0.3.0',
    releasedAt: '2026-12-17',
    notes: ['测试版：修了些东西', '又修了些'],
    minFrom: '0.1.0',
    url,
    bytes,
    sha256: sha,
  });

beforeEach(() => {
  server?.close();
  server = null;
});

describe('取清单 fetchLatestManifest', () => {
  it('正常的源取回来，校验通过', async () => {
    const p = await listen((req, res) => {
      res.end(latestJson(`http://127.0.0.1:${port}/pkg.zip`, 100, sha256Hex('x')));
    });
    const m = await fetchLatestManifest(`http://127.0.0.1:${p}/latest.json`);
    expect(m?.version).toBe('0.3.0');
    expect(m?.notes).toEqual(['测试版：修了些东西', '又修了些']);
  });

  it('断网 / 超时 / 坏 JSON 一律静默返回 null，绝不抛错', async () => {
    // 挂着不回话的源（模拟被墙 / 网卡住）：300ms 超时就得放弃
    const p1 = await listen(() => undefined /* 永不回话 */);
    const t0 = Date.now();
    const hung = await fetchLatestManifest(`http://127.0.0.1:${p1}/latest.json`, 300);
    expect(hung).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000);

    // 根本没有服务的地址（连接拒绝）
    const refused = await fetchLatestManifest('http://127.0.0.1:9/latest.json');
    expect(refused).toBeNull();

    // 回了不是清单的东西
    const p2 = await listen((req, res) => res.end('<html>我不是 json</html>'));
    expect(await fetchLatestManifest(`http://127.0.0.1:${p2}/latest.json`)).toBeNull();
  });
});

describe('下载更新包 downloadPackage', () => {
  it('下完核对大小和 SHA-256，文件落在指定位置', async () => {
    const zipBytes = makeTestZip([{ name: 'app/dist/index.html', data: '<html>新</html>' }]);
    const p = await listen((req, res) => {
      res.setHeader('Content-Length', String(zipBytes.length));
      res.end(zipBytes);
    });
    const dest = path.join(os.tmpdir(), `sncc-u1-dl-${process.pid}.zip`);
    try {
      await downloadPackage(`http://127.0.0.1:${p}/pkg.zip`, zipBytes.length, sha256Hex(zipBytes), dest);
      expect(fs.readFileSync(dest).equals(zipBytes)).toBe(true);
    } finally {
      fs.rmSync(dest, { force: true });
    }
  });

  it('SHA-256 对不上：报错并删掉半成品', async () => {
    const zipBytes = makeTestZip([{ name: 'app/dist/index.html', data: 'x' }]);
    const p = await listen((req, res) => res.end(zipBytes));
    const dest = path.join(os.tmpdir(), `sncc-u1-dl-bad-${process.pid}.zip`);
    await expect(downloadPackage(`http://127.0.0.1:${p}/pkg.zip`, zipBytes.length, sha256Hex('别的'), dest)).rejects.toThrow(/SHA-256/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('下到的比说明的大（半路换包）：立刻停', async () => {
    const p = await listen((req, res) => res.end('这串字节比说明的长得多得多'));
    const dest = path.join(os.tmpdir(), `sncc-u1-dl-big-${process.pid}.zip`);
    await expect(downloadPackage(`http://127.0.0.1:${p}/pkg.zip`, 4, sha256Hex('abcd'), dest)).rejects.toThrow(/大/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('进度有回报', async () => {
    const zipBytes = makeTestZip([{ name: 'app/x', data: 'x' }]);
    const p = await listen((req, res) => res.end(zipBytes));
    const dest = path.join(os.tmpdir(), `sncc-u1-dl-prog-${process.pid}.zip`);
    let last = { loaded: 0, total: 0 };
    try {
      await downloadPackage(`http://127.0.0.1:${p}/pkg.zip`, zipBytes.length, sha256Hex(zipBytes), dest, (x) => {
        last = x;
      });
      expect(last.loaded).toBe(zipBytes.length);
    } finally {
      fs.rmSync(dest, { force: true });
    }
  });
});
