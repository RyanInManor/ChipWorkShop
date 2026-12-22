/**
 * R6 复核的两条（2026-12-19 主会话修）：
 * - 「x.mp3」是个文件夹时 /music/x.mp3 要回 404，不能把头发出去了内容却挂着（以前 existsSync 放行、createReadStream 读目录出错）。
 * - music-local\ 不存在时服务启动要把它建出来并放一份「把音乐放这里.txt」（老用户靠更新包升级，包里不带这个文件夹）。
 * 全部用临时目录 + 目录注入，不碰工程里真实的 music\ / music-local\。
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MUSIC_LOCAL_README, MUSIC_LOCAL_TXT, ensureMusicLocalHint, sendMusic, type MusicDirs } from '../src/music';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-r6-music-'));
const dirs: MusicDirs = { music: path.join(tmp, 'music'), local: path.join(tmp, 'music-local') };
for (const d of [dirs.music!, dirs.local!]) fs.mkdirSync(d, { recursive: true });

const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.slice('/music/'.length));
  sendMusic(req, res, name, dirs);
});
server.listen(0, '127.0.0.1');
afterAll(() => new Promise<void>((r) => server.close(() => r())));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const get = (p: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const port = (server.address() as { port: number }).port;
    const req = http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    // 以前的表现是「挂起」：3 秒还没完就当挂了
    req.setTimeout(3000, () => req.destroy(new Error('请求挂起了（3 秒没有响应完）')));
  });

describe('R6：目标是个文件夹时 /music/<名字> 回 404，不挂起', () => {
  it('music-local\\x.mp3 是个文件夹 → 404', async () => {
    fs.mkdirSync(path.join(dirs.local!, 'x.mp3'), { recursive: true });
    const r = await get('/music/x.mp3');
    expect(r.status).toBe(404);
    expect(r.body).toBe('');
  });

  it('music\\sncc-1.mp3 是个文件夹、music-local\\ 里也没有 → 404', async () => {
    fs.mkdirSync(path.join(dirs.music!, 'sncc-1.mp3'), { recursive: true });
    const r = await get('/music/sncc-1.mp3');
    expect(r.status).toBe(404);
  });

  it('真文件照常发（200，内容对得上）', async () => {
    fs.writeFileSync(path.join(dirs.local!, '我的歌.mp3'), Buffer.from([1, 2, 3, 4, 5]));
    const r = await get(`/music/${encodeURIComponent('我的歌.mp3')}`);
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(5);
  });
});

describe('R6：music-local\\ 不存在时，启动把它建出来并放说明', () => {
  it('目录不存在 → 建目录 + 写说明；再跑一遍不改已有说明', () => {
    const fresh = path.join(tmp, 'fresh-local');
    expect(fs.existsSync(fresh)).toBe(false);
    ensureMusicLocalHint(fresh);
    const txt = path.join(fresh, MUSIC_LOCAL_TXT);
    expect(fs.existsSync(txt)).toBe(true);
    expect(fs.readFileSync(txt, 'utf8').replace(/\r?\n/g, '\n')).toBe(MUSIC_LOCAL_README);
    fs.writeFileSync(txt, '学生自己改过的说明', 'utf8');
    ensureMusicLocalHint(fresh);
    expect(fs.readFileSync(txt, 'utf8')).toBe('学生自己改过的说明');
  });
});
