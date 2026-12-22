/**
 * 本机服务入口（main.ts）的接口级测试。
 * 起真 HTTP 服务在 127.0.0.1 随机端口，用 node:http 客户端发请求，走完整的 Host / Origin / Content-Type 三道闸。
 * 规矩：不碰串口、不联网、不触发真退出——
 * 会出网 / 会碰硬件 / 会退进程的实现都用注入的假身；唯一跑真实现的是 /api/compile（本机 SDCC 真编译，找不到就跳过）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/main';
import type { AppDeps } from '../src/main';
import type { CompileResponse, FlashJobInfo } from '@sncc/protocol';

const testRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'work', 'r1', 'main-test');
const staticDir = path.join(testRoot, 'static');
const packDir = path.join(testRoot, 'pack');
const packEmptyDir = path.join(testRoot, 'pack-empty');

const INDEX_HTML = '<html>sncc-main-test</html>';
const SECRET = 'SNCC-SECRET';
const JPG_00 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]); // JPEG 魔数开头的假图

const SDCC_EXE = path.join(process.env['USERPROFILE'] ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin', 'sdcc.exe');
const hasSdcc = process.platform === 'win32' && fs.existsSync(SDCC_EXE);

let compileCalls = 0;
let flashCalls = 0;
let cancelCalls = 0;
let shutdownCalls = 0;
const logLines: string[] = [];
const realLog: string[] = [];

function fakeJob(id: string): FlashJobInfo {
  return { id, running: false, exitCode: null, ok: true, log: '', needPowerCycle: false, startedAt: 1 };
}

const stubDeps: AppDeps = {
  compileImpl: (): CompileResponse => {
    compileCalls += 1;
    return { ok: true, hex: ':0100000000FF', codeBytes: 1, codeLimit: 8192, dialect: 'sdcc', changed: false, findings: [], diagnostics: [], rawOutput: '', durationMs: 0 };
  },
  startFlashImpl: () => {
    flashCalls += 1;
    return fakeJob('job-1');
  },
  getJobImpl: (id) => (id === 'job-1' ? fakeJob(id) : null),
  listJobsImpl: () => [fakeJob('job-1')],
  cancelFlashImpl: () => {
    cancelCalls += 1;
    return true;
  },
  listPortsImpl: async () => ({ ports: [] }),
  getSceneryImpl: async () => ({ date: '2026-12-16', title: '测试风景', url: '/scenery/bing-1999-09-09.jpg', color: '', source: 'picsum', fresh: false }),
  getPlaylistImpl: () => ({ ok: true, tracks: [], hint: '测试曲单' }),
  getNewsImpl: async () => ({ ok: true, category: 'tech', items: [], fetchedAt: 0, stale: false }),
  healthImpl: () => ({ app: 'sncc', version: 'test', sdcc: { found: true, version: '4.4.0' }, stcgal: { found: true, version: '1.10' } }),
  shutdownImpl: () => {
    shutdownCalls += 1;
  },
  appDist: staticDir,
  sceneryPackDir: packDir,
  logImpl: (line) => {
    logLines.push(line);
  },
};

let server: http.Server;
let port = 0;
/** 只为真编译开的第二个实例（不替换 compile） */
let realServer: http.Server;
let realPort = 0;
/** 风景包目录为空的实例（index.json 不存在时的降级） */
let packEmptyServer: http.Server;
let packEmptyPort = 0;

interface TestRes {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  /** 原始字节（图片等二进制响应用字节比，别走 UTF-8 解码） */
  buf: Buffer;
  json: () => unknown;
}

function request(srv: http.Server, opts: { method?: string; url: string; headers?: Record<string, string>; body?: string; host?: string }): Promise<TestRes> {
  const addr = srv.address() as net.AddressInfo;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.host) headers['host'] = opts.host;
    if (opts.body !== undefined && headers['content-length'] === undefined) {
      headers['content-length'] = String(Buffer.byteLength(opts.body));
    }
    const r = http.request({ host: '127.0.0.1', port: addr.port, method: opts.method ?? 'GET', path: opts.url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        // 全局铁律：任何一个响应都不能带 CORS 头——带上跨站脚本就能读到内容了
        const corsKey = Object.keys(res.headers).find((k) => k.toLowerCase().startsWith('access-control'));
        if (corsKey) {
          reject(new Error(`响应带了 CORS 头 ${corsKey}`));
          return;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, buf, json: () => JSON.parse(text) });
      });
    });
    r.on('error', reject);
    if (opts.body !== undefined) r.write(opts.body);
    r.end();
  });
}

beforeAll(async () => {
  fs.rmSync(testRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'index.html'), INDEX_HTML);
  fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log("sncc");');
  // 放在静态目录上一层的“机密”文件，用来证明路径越界读不到它
  fs.writeFileSync(path.join(testRoot, 'secret.txt'), SECRET);
  // 内置风景包的测试目录
  fs.mkdirSync(packEmptyDir, { recursive: true });
  fs.mkdirSync(packDir, { recursive: true });
  fs.writeFileSync(path.join(packDir, '00.jpg'), JPG_00);
  fs.writeFileSync(path.join(packDir, '42.jpg'), 'JPG-DATA-42');
  fs.writeFileSync(path.join(packDir, 'index.json'), JSON.stringify({ items: [{ file: '00.jpg', title: '测试风景', author: '张三' }] }));

  server = http.createServer(createApp(stubDeps));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  port = (server.address() as net.AddressInfo).port;

  realServer = http.createServer(createApp({ ...stubDeps, compileImpl: undefined, logImpl: (l) => realLog.push(l) }));
  await new Promise<void>((done) => realServer.listen(0, '127.0.0.1', () => done()));
  realPort = (realServer.address() as net.AddressInfo).port;

  packEmptyServer = http.createServer(createApp({ ...stubDeps, sceneryPackDir: packEmptyDir }));
  await new Promise<void>((done) => packEmptyServer.listen(0, '127.0.0.1', () => done()));
});

afterAll(() => {
  server.close();
  realServer.close();
  packEmptyServer.close();
  fs.rmSync(testRoot, { recursive: true, force: true });
});

describe('Host 头闸（防 DNS 重绑定）', () => {
  it('坏域名的 Host → 403', async () => {
    const r = await request(server, { url: '/api/health', host: 'evil.example.com' });
    expect(r.status).toBe(403);
    expect(r.text).toContain('只允许本机');
  });
  it('长得像本机的域名也过不去', async () => {
    for (const h of ['127.0.0.1.evil.example.com', 'localhost.evil.example.com:47851', 'example.com']) {
      expect((await request(server, { url: '/api/health', host: h })).status).toBe(403);
    }
  });
  it('本机的三种写法都能过（127.0.0.1 / localhost / [::1]）', async () => {
    expect((await request(server, { url: '/api/health', host: '127.0.0.1:47851' })).status).toBe(200);
    expect((await request(server, { url: '/api/health', host: 'localhost' })).status).toBe(200);
    expect((await request(server, { url: '/api/health', host: '[::1]:47851' })).status).toBe(200);
  });
});

describe('写接口的内容类型闸（HTML 表单偷偷提交过不来）', () => {
  it.each([
    ['/api/compile', 'application/x-www-form-urlencoded'],
    ['/api/flash', 'application/x-www-form-urlencoded'],
    ['/api/flash/cancel', 'text/plain'],
    ['/api/shutdown', 'text/plain'],
  ])('%s 用表单内容类型 → 415，且业务实现不被调用', async (url, ct) => {
    const before = { c: compileCalls, f: flashCalls, s: shutdownCalls };
    const r = await request(server, { method: 'POST', url, headers: { 'content-type': ct }, body: 'source=x' });
    expect(r.status).toBe(415);
    expect(compileCalls).toBe(before.c);
    expect(flashCalls).toBe(before.f);
    expect(shutdownCalls).toBe(before.s);
  });
  it('/api/shutdown 不带内容类型 → 415', async () => {
    const before = shutdownCalls;
    const r = await request(server, { method: 'POST', url: '/api/shutdown', body: '{}' });
    expect(r.status).toBe(415);
    expect(shutdownCalls).toBe(before);
  });
});

describe('Origin / Sec-Fetch-Site 闸（跨站脚本的 fetch 挡下）', () => {
  const post = (extra: Record<string, string>) =>
    request(server, {
      method: 'POST',
      url: '/api/compile',
      headers: { 'content-type': 'application/json', ...extra },
      body: JSON.stringify({ source: 'void main(){}' }),
    });

  it('跨站 Origin → 403，编译不被调用', async () => {
    const before = compileCalls;
    const r = await post({ origin: 'http://evil.example.com' });
    expect(r.status).toBe(403);
    expect(compileCalls).toBe(before);
  });
  it('Origin: null（沙箱页面、跳转）→ 403', async () => {
    expect((await post({ origin: 'null' })).status).toBe(403);
  });
  it('https 的本机 Origin（协议不对）→ 403', async () => {
    expect((await post({ origin: `https://127.0.0.1:${port}` })).status).toBe(403);
  });
  it('本机但端口不对的 Origin → 403', async () => {
    expect((await post({ origin: 'http://127.0.0.1:9999' })).status).toBe(403);
  });
  it('Sec-Fetch-Site 是跨站 → 403（哪怕没带 Origin）', async () => {
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-site' })).status).toBe(403);
  });
  it('同源 Origin 放行（127.0.0.1 / localhost 写法都认）', async () => {
    const before = compileCalls;
    expect((await post({ origin: `http://127.0.0.1:${port}` })).status).toBe(200);
    expect((await post({ origin: `http://localhost:${port}` })).status).toBe(200);
    expect(compileCalls).toBe(before + 2);
  });
  it('没有这些头（curl、脚本直连）也放行，不误伤', async () => {
    const before = compileCalls;
    expect((await post({})).status).toBe(200);
    expect(compileCalls).toBe(before + 1);
  });
});

describe('JSON 解析与请求体健壮性', () => {
  it('坏 JSON → 400（不是 500），四个写接口都一样', async () => {
    for (const url of ['/api/compile', '/api/flash', '/api/flash/cancel', '/api/shutdown']) {
      const r = await request(server, { method: 'POST', url, headers: { 'content-type': 'application/json' }, body: '{bad json' });
      expect(r.status, url).toBe(400);
    }
  });
  it('空请求体 → 400', async () => {
    const r = await request(server, { method: 'POST', url: '/api/compile', headers: { 'content-type': 'application/json' }, body: '' });
    expect(r.status).toBe(400);
  });
  it('超过 4MB 的请求体 → 413，编译不被调用', async () => {
    const before = compileCalls;
    const r = await request(server, {
      method: 'POST',
      url: '/api/compile',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'x'.repeat(5 * 1024 * 1024) }),
    });
    expect(r.status).toBe(413);
    expect(compileCalls).toBe(before);
  });
  it('缺 source → 400 带中文提示', async () => {
    const r = await request(server, { method: 'POST', url: '/api/compile', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(400);
    expect(r.text).toContain('请求里没有源码');
  });
  it('正常 JSON → 200，源码交给了编译器', async () => {
    const before = compileCalls;
    const r = await request(server, {
      method: 'POST',
      url: '/api/compile',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ source: 'void main(){}' }),
    });
    expect(r.status).toBe(200);
    expect(compileCalls).toBe(before + 1);
  });
});

describe('烧录接口（假身，不碰串口）', () => {
  it('POST /api/flash → 200，任务交给了烧录器', async () => {
    // 这条验的是「平时」：外面环境里带着 SNCC_SAFE_MODE=1 时也不该红（12-20 出包流水线带着这个变量跑，它红了）
    const outer = process.env.SNCC_SAFE_MODE;
    delete process.env.SNCC_SAFE_MODE;
    const before = flashCalls;
    try {
      const r = await request(server, {
        method: 'POST',
        url: '/api/flash',
        headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
        body: JSON.stringify({ hex: ':00000001FF', port: 'COM5' }),
      });
      expect(r.status).toBe(200);
      expect(flashCalls).toBe(before + 1);
    } finally {
      if (outer !== undefined) process.env.SNCC_SAFE_MODE = outer;
    }
  });
  it('SNCC_SAFE_MODE=1（开发 / 冒烟实例）→ 不交给烧录器，回一个被拒绝的任务（12-19：一路复核真点了烧录）', async () => {
    const before = flashCalls;
    process.env.SNCC_SAFE_MODE = '1';
    try {
      const r = await request(server, {
        method: 'POST',
        url: '/api/flash',
        headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
        body: JSON.stringify({ hex: ':00000001FF', port: 'COM5' }),
      });
      expect(r.status).toBe(200);
      expect(flashCalls).toBe(before);
      const job = r.json() as { ok: boolean; running: boolean; log: string };
      expect(job.ok).toBe(false);
      expect(job.running).toBe(false);
      expect(job.log).toContain('不烧录');
    } finally {
      delete process.env.SNCC_SAFE_MODE;
    }
  });
  it('GET /api/flash 列任务', async () => {
    const r = await request(server, { url: '/api/flash' });
    expect(r.status).toBe(200);
    expect((r.json() as { jobs: unknown[] }).jobs).toHaveLength(1);
  });
  it('GET /api/flash/job-1 → 200；别的 id → 404', async () => {
    expect((await request(server, { url: '/api/flash/job-1' })).status).toBe(200);
    expect((await request(server, { url: '/api/flash/nope' })).status).toBe(404);
  });
  it('POST /api/flash/cancel 空体也认（老界面的兼容）', async () => {
    const before = cancelCalls;
    const r = await request(server, { method: 'POST', url: '/api/flash/cancel', headers: { 'content-type': 'application/json' }, body: '' });
    expect(r.status).toBe(200);
    expect((r.json() as { cancelled: boolean }).cancelled).toBe(true);
    expect(cancelCalls).toBe(before + 1);
  });
});

describe('路径安全（静态文件 / 风景 / 音乐 / 风景包）', () => {
  it('静态：双点 + 反斜杠越界 → 403，读不到上一层的东西', async () => {
    const r = await request(server, { url: '/..%5csecret.txt' });
    expect(r.status).toBe(403);
    expect(r.text).not.toContain(SECRET);
  });
  it('静态：多层反斜杠越界 → 403', async () => {
    const r = await request(server, { url: '/..%5c..%5c..%5cWindows/win.ini' });
    expect(r.status).toBe(403);
  });
  it('静态：%2e%2e 被 URL 解析器还原成 ..，还是出不去（落回首页）', async () => {
    const r = await request(server, { url: '/%2e%2e/' });
    expect(r.status).toBe(200);
    expect(r.text).toBe(INDEX_HTML);
  });
  it('静态：二次编码 %252e → 字面目录名，不越界（落回首页）', async () => {
    const r = await request(server, { url: '/%252e%252e/x' });
    expect(r.status).toBe(200);
    expect(r.text).toBe(INDEX_HTML);
  });
  it('畸形百分号 %FF → 400（不是 500）', async () => {
    expect((await request(server, { url: '/%FF' })).status).toBe(400);
    expect((await request(server, { url: '/scenery/%FF' })).status).toBe(400);
    expect((await request(server, { url: '/music/%FF' })).status).toBe(400);
    expect((await request(server, { url: '/scenery/pack/%FF' })).status).toBe(400);
  });
  it('静态：ADS 写法（index.html:stream）读不到别的流，落回首页', async () => {
    const r = await request(server, { url: '/index.html:stream' });
    expect(r.status).toBe(200);
    expect(r.text).toBe(INDEX_HTML);
  });
  it('音乐：越界写法一律 404', async () => {
    expect((await request(server, { url: '/music/..%5c..%5cx.mp3' })).status).toBe(404);
    expect((await request(server, { url: '/music/sncc-..%2f..%2fx.mp3' })).status).toBe(404);
    expect((await request(server, { url: '/music/sncc-x.mp3:stream' })).status).toBe(404);
  });
  it('风景：文件名正则只放行日期图，越界和 ADS 一律 404', async () => {
    expect((await request(server, { url: '/scenery/..%5c..%5cx.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/bing-2026-1-1.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/bing-1999-09-09.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/bing-2026-12-16.jpg:stream' })).status).toBe(404);
  });
  it('风景包：两位数字.jpg 且存在 → 200 image/jpeg', async () => {
    const r = await request(server, { url: '/scenery/pack/00.jpg' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.headers['cache-control']).toBe('max-age=86400');
    expect(r.buf.equals(JPG_00)).toBe(true);
    expect((await request(server, { url: '/scenery/pack/42.jpg' })).status).toBe(200);
  });
  it('风景包：非法文件名一律 404（一位数字 / 三位数字 / 字母 / 别的扩展名）', async () => {
    expect((await request(server, { url: '/scenery/pack/1.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/123.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/a.jpg' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/00.png' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/00.jpg:stream' })).status).toBe(404);
  });
  it('风景包：越界写法出不去', async () => {
    expect((await request(server, { url: '/scenery/pack/../x' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/..%5c..%5csecret.txt' })).status).toBe(404);
    expect((await request(server, { url: '/scenery/pack/%2e%2e%2fx' })).status).toBe(404);
  });
  it('风景包：index.json 原样给界面；目录为空 → { items: [] }', async () => {
    const r = await request(server, { url: '/api/scenery/pack' });
    expect(r.status).toBe(200);
    const body = r.json() as { items: Array<{ file: string; title: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0].file).toBe('00.jpg');
    expect(body.items[0].title).toBe('测试风景');

    const empty = await request(packEmptyServer, { url: '/api/scenery/pack' });
    expect(empty.status).toBe(200);
    expect((empty.json() as { items: unknown[] }).items).toEqual([]);
  });
  it('api 里的 %2e%2e 被 URL 解析器还原 → 落回首页，到不了编译', async () => {
    const r = await request(server, { url: '/api/%2e%2e/compile' });
    expect(r.status).toBe(200);
    expect(r.text).toBe(INDEX_HTML);
  });
});

describe('静态文件与只读接口基线', () => {
  it('/ 回首页', async () => {
    const r = await request(server, { url: '/' });
    expect(r.status).toBe(200);
    expect(r.text).toBe(INDEX_HTML);
    expect(r.headers['content-type']).toContain('text/html');
  });
  it('子目录文件 + MIME', async () => {
    const r = await request(server, { url: '/assets/app.js' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/javascript');
  });
  it('未知路径回首页（单页应用的路由）', async () => {
    expect((await request(server, { url: '/some/route' })).text).toBe(INDEX_HTML);
  });
  it('HEAD / → 200；DELETE / → 405；未知 API → 404', async () => {
    expect((await request(server, { method: 'HEAD', url: '/' })).status).toBe(200);
    expect((await request(server, { method: 'DELETE', url: '/' })).status).toBe(405);
    expect((await request(server, { url: '/api/nope' })).status).toBe(404);
  });
  it('只读接口全部 200（假身：不出网、不碰串口）', async () => {
    expect((await request(server, { url: '/api/health' })).status).toBe(200);
    expect((await request(server, { url: '/api/ports' })).status).toBe(200);
    expect((await request(server, { url: '/api/music' })).status).toBe(200);
    expect((await request(server, { url: '/api/scenery' })).status).toBe(200);
    expect((await request(server, { url: '/api/news' })).status).toBe(200);
    const health = (await request(server, { url: '/api/health' })).json() as { app: string };
    expect(health.app).toBe('sncc');
  });
});

describe('并发编译请求', () => {
  it('10 个并发编译请求都能拿到响应', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(server, { method: 'POST', url: '/api/compile', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'x' }) }),
      ),
    );
    for (const r of results) expect(r.status).toBe(200);
  });
});

describe('退出接口', () => {
  it('带 JSON 的 /api/shutdown → 200，收尾用注入的假身，进程不退', async () => {
    const before = shutdownCalls;
    const r = await request(server, {
      method: 'POST',
      url: '/api/shutdown',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
      body: '{}',
    });
    expect(r.status).toBe(200);
    expect((r.json() as { ok: boolean }).ok).toBe(true);
    expect(shutdownCalls).toBe(before + 1);
  });
});

describe('日志（注入的收集器）', () => {
  it('记了请求行和拒绝记录；没记源码、没记机密文件内容', async () => {
    const joined = logLines.join('\n');
    expect(joined).toContain('POST /api/compile');
    expect(joined).toContain('拒绝非本机请求');
    expect(joined).toContain('403');
    expect(joined).not.toContain('void main');
    expect(joined).not.toContain(SECRET);
  });
});

describe.skipIf(!hasSdcc)('真编译（本机 SDCC）', () => {
  it('POST /api/compile 编一段合法源码 → ok:true 且有 HEX', async () => {
    const src = 'void main(void) { }\n';
    const r = await request(realServer, {
      method: 'POST',
      url: '/api/compile',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${realPort}` },
      body: JSON.stringify({ source: src }),
    });
    expect(r.status).toBe(200);
    const body = r.json() as { ok: boolean; hex?: string; codeBytes: number };
    expect(body.ok).toBe(true);
    expect((body.hex ?? '').startsWith(':')).toBe(true);
    expect(body.codeBytes).toBeGreaterThan(0);
  });
  it('真编译走的也是三道闸 + 日志不记源码', async () => {
    expect((await request(realServer, { url: '/api/compile', host: 'evil.example.com' })).status).toBe(403);
    expect(realLog.join('\n')).not.toContain('void main');
  });
});
