/**
 * 音乐两层（music 可随包发 / music-local 本机私有）的合并测试。
 * 全部用临时目录，不碰工程里真实的 music\。覆盖：
 * 只有 music\；只有 music-local\；两层都有（顺序、同 id 以 music\ 为准）；
 * 音频文件在另一层找得到；music-local 里不合规的文件名 / 后缀被拒；Range 照常；
 * music-local 不存在 / 两层全空时兜底行为和原来完全一样。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getPlaylist, sendMusic, type MusicDirs } from '../src/music';

// ---------- 临时目录与假数据 ----------

const tmpRoots: string[] = [];
const newTmpDir = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-music-'));
  tmpRoots.push(d);
  return d;
};
afterAll(() => {
  for (const d of tmpRoots) fs.rmSync(d, { recursive: true, force: true });
});

/** 64 个能认位置的字节（第 i 个字节是 i），Range 切段后好对答案 */
const MP3_BYTES = Buffer.from(Array.from({ length: 64 }, (_, i) => i % 256));

/** 造一层：playlist.json + 一批音频文件（文件内容无所谓，扩展名对了就行） */
function makeLayer(dir: string, tracks: unknown[], files: string[]): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'playlist.json'), JSON.stringify({ tracks }), 'utf8');
  for (const f of files) fs.writeFileSync(path.join(dir, f), MP3_BYTES);
  return dir;
}

const track = (id: string, title: string, file = `${id}.mp3`): { id: string; title: string; src: string } => ({
  id,
  title,
  src: `/music/${file}`,
});

// ---------- /music/<文件名> 的测试台：起一个真 HTTP 服务，目录注入 ----------

let server: http.Server;
let port = 0;
const current: { dirs: MusicDirs } = { dirs: {} };

const request = (url: string, headers: Record<string, string> = {}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  buf: Buffer;
}> =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, path: url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, buf: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.end();
  });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    sendMusic(req, res, decodeURIComponent(url.pathname.slice('/music/'.length)), current.dirs);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as net.AddressInfo).port;
  void port;
});
afterAll(() => {
  server?.close();
});

// ---------- 用例 ----------

describe('曲单两层合并（getPlaylist）', () => {
  it('只有 music\\：曲单原样，和没有 music-local 时完全一样', () => {
    const music = makeLayer(newTmpDir(), [track('sncc-02', '甲'), track('sncc-06', '乙')], ['sncc-02.mp3', 'sncc-06.mp3']);
    const got = getPlaylist({ music, local: path.join(newTmpDir(), '不存在') });
    expect(got).toEqual({ ok: true, tracks: [track('sncc-02', '甲'), track('sncc-06', '乙')] });
  });

  it('只有 music-local\\（music\\ 目录整个不在）：私有的曲单照常给出', () => {
    const local = makeLayer(newTmpDir(), [track('sncc-36', '私有曲')], ['sncc-36.mp3']);
    const got = getPlaylist({ music: path.join(newTmpDir(), '不存在'), local });
    expect(got).toEqual({ ok: true, tracks: [track('sncc-36', '私有曲')] });
  });

  it('两层都有：music\\ 在前、music-local\\ 接后；同一个 id 以 music\\ 的为准', () => {
    const music = makeLayer(newTmpDir(), [track('sncc-02', '正式版'), track('sncc-06', '乙')], ['sncc-02.mp3', 'sncc-06.mp3']);
    const local = makeLayer(newTmpDir(), [track('sncc-02', '私有重名'), track('sncc-90', '私有曲')], ['sncc-02.mp3', 'sncc-90.mp3']);
    const got = getPlaylist({ music, local });
    expect(got.ok).toBe(true);
    expect(got.tracks.map((t) => t.id)).toEqual(['sncc-02', 'sncc-06', 'sncc-90']);
    expect(got.tracks[0].title).toBe('正式版'); // 重名的以 music\ 为准
    expect(got.hint).toBeUndefined();
  });

  it('两层全空时兜底提示和原来一样（界面靠它换内置轻音乐）', () => {
    // 连目录都没有
    const empty1 = getPlaylist({ music: path.join(newTmpDir(), 'a'), local: path.join(newTmpDir(), 'b') });
    expect(empty1).toEqual({ ok: true, tracks: [], hint: '还没有放进音乐文件。' });
    // music\playlist.json 在但表是空的；music-local 不存在
    const music2 = makeLayer(newTmpDir(), [], []);
    expect(getPlaylist({ music: music2, local: path.join(newTmpDir(), '不存在') })).toEqual({ ok: true, tracks: [], hint: '曲单是空的。' });
    // music-local 存在但 playlist.json 坏了 → 当没有这一层
    const local3 = newTmpDir();
    fs.mkdirSync(local3, { recursive: true });
    fs.writeFileSync(path.join(local3, 'playlist.json'), '{ 坏的', 'utf8');
    expect(getPlaylist({ music: music2, local: local3 })).toEqual({ ok: true, tracks: [], hint: '曲单是空的。' });
  });

  it('条目缺 id / title / src 的照旧被过滤掉（两层都一样）', () => {
    const music = makeLayer(newTmpDir(), [track('sncc-02', '甲'), { id: 'sncc-09', title: '没有 src' }], ['sncc-02.mp3']);
    const local = makeLayer(newTmpDir(), [{ title: '没有 id', src: '/music/x.mp3' }, track('sncc-91', '私有')], ['sncc-91.mp3']);
    const got = getPlaylist({ music, local });
    expect(got.tracks.map((t) => t.id)).toEqual(['sncc-02', 'sncc-91']);
  });
});

describe('音频文件两层查找与 Range（sendMusic）', () => {
  it('曲单在 music\\、文件只在 music-local\\：照样找得到（合并播放的关键场景）', async () => {
    const music = makeLayer(newTmpDir(), [track('sncc-02', '甲', 'sncc-02.mp3')], []); // 表里有，文件没拷
    const local = makeLayer(newTmpDir(), [], ['sncc-02.mp3']); // 文件在另一层
    current.dirs = { music, local };
    const r = await request('/music/sncc-02.mp3');
    expect(r.status).toBe(200);
    expect(r.buf).toEqual(MP3_BYTES);
    expect(r.headers['content-type']).toBe('audio/mpeg');
  });

  it('先查 music\\ 再查 music-local\\：两 层都有同名文件时用 music\\ 的', async () => {
    const music = makeLayer(newTmpDir(), [], ['sncc-02.mp3']);
    fs.writeFileSync(path.join(music, 'sncc-02.mp3'), Buffer.from([1, 2, 3])); // 和 MP3_BYTES 不同，认得出用的是哪层
    const local = makeLayer(newTmpDir(), [], ['sncc-02.mp3']);
    current.dirs = { music, local };
    const r = await request('/music/sncc-02.mp3');
    expect(r.status).toBe(200);
    expect(r.buf).toEqual(Buffer.from([1, 2, 3]));
  });

  it('music-local 里白名单外的后缀、带路径的照样拒；非 sncc- 开头的裸文件 Q40 起照常发', async () => {
    const local = makeLayer(newTmpDir(), [], ['notsncc.mp3', 'sncc-90.flac.txt']);
    fs.writeFileSync(path.join(local, 'sncc-90.txt'), MP3_BYTES);
    fs.mkdirSync(path.join(local, '子目录'), { recursive: true });
    fs.writeFileSync(path.join(local, '子目录', 'sncc-91.mp3'), MP3_BYTES);
    current.dirs = { music: path.join(newTmpDir(), '不存在'), local };
    // Q40 改了规矩：music-local 里的文件不再要求 sncc- 前缀（学生的歌随便起名），这里从 404 改成 200
    expect((await request('/music/notsncc.mp3')).status).toBe(200);
    expect((await request('/music/sncc-90.txt')).status).toBe(404); // 后缀不在白名单
    expect((await request('/music/sncc-90.flac.txt')).status).toBe(404);
    expect((await request('/music/%E5%AD%90%E7%9B%AE%E5%BD%95/sncc-91.mp3')).status).toBe(404); // 带目录的到不了文件
    expect((await request('/music/sncc-..%2f..%2fx.mp3')).status).toBe(404); // ..
  });

  it('Range 照常（对 music-local 的文件也生效）', async () => {
    const local = makeLayer(newTmpDir(), [], ['sncc-90.mp3']);
    current.dirs = { music: path.join(newTmpDir(), '不存在'), local };
    // 头 10 字节
    const r1 = await request('/music/sncc-90.mp3', { range: 'bytes=0-9' });
    expect(r1.status).toBe(206);
    expect(r1.buf).toEqual(MP3_BYTES.subarray(0, 10));
    expect(r1.headers['content-range']).toBe(`bytes 0-9/${MP3_BYTES.length}`);
    expect(r1.headers['accept-ranges']).toBe('bytes');
    // 「只要末尾 N 字节」的写法：原实现就是 416（end 先算成 5、start 算成 59，start > end），
    // 这次改两层只是换文件从哪找，Range 的老行为原样保留，这里照现状断言
    const r2 = await request('/music/sncc-90.mp3', { range: 'bytes=-5' });
    expect(r2.status).toBe(416);
    // 起点越界 → 416
    const r3 = await request('/music/sncc-90.mp3', { range: `bytes=${MP3_BYTES.length}-` });
    expect(r3.status).toBe(416);
    expect(r3.headers['content-range']).toBe(`bytes */${MP3_BYTES.length}`);
    // 整段范围照常给 200 之外，不带 Range 还是 200 全量
    const r4 = await request('/music/sncc-90.mp3');
    expect(r4.status).toBe(200);
    expect(r4.buf).toEqual(MP3_BYTES);
  });

  it('两层都没有这个文件 → 404（原来是 404，现在还是）', async () => {
    current.dirs = { music: makeLayer(newTmpDir(), [], []), local: makeLayer(newTmpDir(), [], []) };
    expect((await request('/music/sncc-99.mp3')).status).toBe(404);
  });
});
