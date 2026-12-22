/**
 * Q40（2026-12-18 晚定的）：学生的歌放进 music-local\ 就能听。
 * - music-local\ 里直接放着的音频文件自动进曲单（不用写 playlist.json）：曲名 = 文件名去扩展名，
 *   时长不知道就不填（界面拿 0 显示 --:--，不崩不出 NaN）；中文名、带空格的名字都行；
 *   和 playlist.json 按文件名去重，点名的以 playlist.json 为准；exe / 子文件夹里的 / 隐藏文件不列。
 * - /music/<文件名> 对 music-local\ 里的裸文件放行（只认文件名本身、后缀白名单、Range 照旧）；
 *   music\ 那一层仍然只认 sncc- 开头。
 * - music-local 不存在时行为和原来完全一样。
 * 全部用临时目录 + 目录注入，不碰工程里真实的 music\ / music-local\。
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
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-q40-'));
  tmpRoots.push(d);
  return d;
};
afterAll(() => {
  for (const d of tmpRoots) fs.rmSync(d, { recursive: true, force: true });
});

/** 64 个能认位置的字节（第 i 个字节是 i），Range 切段后好对答案 */
const MP3_BYTES = Buffer.from(Array.from({ length: 64 }, (_, i) => i % 256));

/** 造一层目录，放一批文件（不写 playlist.json 的场合传 null） */
function makeLayer(dir: string, tracks: unknown[] | null, files: string[]): string {
  fs.mkdirSync(dir, { recursive: true });
  if (tracks !== null) fs.writeFileSync(path.join(dir, 'playlist.json'), JSON.stringify({ tracks }), 'utf8');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), MP3_BYTES);
  }
  return dir;
}

const track = (id: string, title: string, file = `${id}.mp3`): { id: string; title: string; src: string } => ({
  id,
  title,
  src: `/music/${file}`,
});

// ---------- /music/<文件名> 的测试台：起一个真 HTTP 服务，目录注入 ----------

let server: http.Server;
const current: { dirs: MusicDirs } = { dirs: {} };

const request = (url: string, headers: Record<string, string> = {}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  buf: Buffer;
}> =>
  new Promise((resolve, reject) => {
    const r = http.request(
      { host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, path: url, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, buf: Buffer.concat(chunks) }));
      },
    );
    r.on('error', reject);
    r.end();
  });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    sendMusic(req, res, decodeURIComponent(url.pathname.slice('/music/'.length)), current.dirs);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server?.close();
});

// ---------- 自动进曲单（getPlaylist） ----------

describe('Q40 music-local 里直接放着的音频文件自动进曲单（getPlaylist）', () => {
  it('只有裸 mp3、没有 playlist.json：自动进曲单，曲名 = 文件名去扩展名，按文件名排序', () => {
    const local = makeLayer(newTmpDir(), null, ['我的歌.mp3', 'song b.mp3']);
    const got = getPlaylist({ music: path.join(newTmpDir(), '不存在'), local });
    expect(got.ok).toBe(true);
    // 纯代码元排序：小写英文排在中文名前面（确定性，不依赖系统区域设置）
    expect(got.tracks.map((t) => t.id)).toEqual(['song b.mp3', '我的歌.mp3']);
    expect(got.tracks[0]).toEqual({ id: 'song b.mp3', title: 'song b', src: '/music/song%20b.mp3' });
    expect(got.tracks[1]).toEqual({ id: '我的歌.mp3', title: '我的歌', src: '/music/%E6%88%91%E7%9A%84%E6%AD%8C.mp3' });
    // 时长不知道就不填（协议：不知道就不填；界面拿 0 显示 --:--）
    expect('seconds' in got.tracks[0]).toBe(false);
    expect('seconds' in got.tracks[1]).toBe(false);
  });

  it('不合规的不列：exe、子文件夹里的、playlist.json 自己、没有扩展名的隐藏文件', () => {
    const local = makeLayer(newTmpDir(), null, ['病毒.exe', '里面/藏着.mp3', '真的歌.wav']);
    fs.writeFileSync(path.join(local, '.mp3'), MP3_BYTES); // 只有开头一个点：path.extname 当没有扩展名
    const got = getPlaylist({ music: path.join(newTmpDir(), '不存在'), local });
    expect(got.tracks.map((t) => t.title)).toEqual(['真的歌']);
  });

  it('m4a / ogg / flac / wav 都自动进；后缀大小写不分', () => {
    const local = makeLayer(newTmpDir(), null, ['A.M4A', 'b.ogg', 'c.flac', 'd.WAV']);
    const got = getPlaylist({ music: path.join(newTmpDir(), '不存在'), local });
    expect(got.tracks.map((t) => t.title).sort()).toEqual(['A', 'b', 'c', 'd']);
  });

  it('和 playlist.json 去重：两层点名的文件不再重复列，没点名的照旧自动进来；playlist 的在前', () => {
    const music = makeLayer(
      newTmpDir(),
      [track('sncc-02', '甲'), { id: 'extra', title: '正式点的名字', src: '/music/extra.mp3' }],
      ['sncc-02.mp3'],
    );
    const local = makeLayer(newTmpDir(), [track('sncc-36', '私有')], ['sncc-36.mp3', 'extra.mp3', '新歌.mp3']);
    const got = getPlaylist({ music, local });
    // sncc-02（music 表）→ extra（music 表点名，local 里那份裸文件不重复）→ sncc-36（local 表）→ 新歌（自动）
    expect(got.tracks.map((t) => t.id)).toEqual(['sncc-02', 'extra', 'sncc-36', '新歌.mp3']);
    expect(got.tracks[1].title).toBe('正式点的名字'); // 以 playlist.json 为准
    expect(got.tracks[3]).toEqual({ id: '新歌.mp3', title: '新歌', src: '/music/%E6%96%B0%E6%AD%8C.mp3' });
  });

  it('music-local 不存在：曲单和原来完全一样（老兜底提示原样）', () => {
    // 两层都没有
    expect(getPlaylist({ music: path.join(newTmpDir(), 'a'), local: path.join(newTmpDir(), 'b') })).toEqual({
      ok: true,
      tracks: [],
      hint: '还没有放进音乐文件。',
    });
    // 只有 music\playlist.json（空表）
    const music = makeLayer(newTmpDir(), [], []);
    expect(getPlaylist({ music, local: path.join(newTmpDir(), '不存在') })).toEqual({
      ok: true,
      tracks: [],
      hint: '曲单是空的。',
    });
    // 有 music\ 曲单：原样给出，末尾不多东西
    const music2 = makeLayer(newTmpDir(), [track('sncc-02', '甲')], ['sncc-02.mp3']);
    expect(getPlaylist({ music: music2, local: path.join(newTmpDir(), '不存在') })).toEqual({
      ok: true,
      tracks: [track('sncc-02', '甲')],
    });
  });

  it('music-local 存在但只有 playlist.json（没有裸文件）：曲单照旧，自动层不加东西', () => {
    const music = makeLayer(newTmpDir(), [], []);
    const local = makeLayer(newTmpDir(), [track('sncc-90', '私有')], []);
    expect(getPlaylist({ music, local })).toEqual({ ok: true, tracks: [track('sncc-90', '私有')] });
  });
});

// ---------- /music/<文件名> 放行裸文件（sendMusic） ----------

describe('Q40 sendMusic：music-local 的裸文件能发，music\\ 仍只认 sncc-', () => {
  it('非 sncc 名字：music-local 里的发（内容对）；只在 music\\ 里的不发（404）', async () => {
    const music = makeLayer(newTmpDir(), [], ['别人的歌.mp3']);
    const local = makeLayer(newTmpDir(), [], ['local 版.mp3']);
    current.dirs = { music, local };
    const okR = await request('/music/local%20%E7%89%88.mp3');
    expect(okR.status).toBe(200);
    expect(okR.buf).toEqual(MP3_BYTES);
    expect(okR.headers['content-type']).toBe('audio/mpeg');
    // 同一个名字落在 music\（不带 sncc- 前缀）：不发——music 层的老规矩不动
    expect((await request('/music/%E5%88%AB%E4%BA%BA%E7%9A%84%E6%AD%8C.mp3')).status).toBe(404);
  });

  it('sncc- 名字照旧：先 music\\ 再 music-local\\，Range 对裸文件照常', async () => {
    const music = makeLayer(newTmpDir(), [], []);
    const local = makeLayer(newTmpDir(), [], ['sncc-77.mp3']);
    current.dirs = { music, local };
    const whole = await request('/music/sncc-77.mp3');
    expect(whole.status).toBe(200);
    expect(whole.buf).toEqual(MP3_BYTES);
    const head = await request('/music/sncc-77.mp3', { range: 'bytes=0-9' });
    expect(head.status).toBe(206);
    expect(head.buf).toEqual(MP3_BYTES.subarray(0, 10));
    expect(head.headers['content-range']).toBe(`bytes 0-9/${MP3_BYTES.length}`);
    // 白名单外的后缀照旧拒
    const local2 = makeLayer(newTmpDir(), [], ['歌.txt']);
    current.dirs = { music: path.join(newTmpDir(), '不存在'), local: local2 };
    expect((await request('/music/%E6%AD%8C.txt')).status).toBe(404);
  });
});
