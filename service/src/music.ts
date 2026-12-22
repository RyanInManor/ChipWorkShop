/**
 * 内置音乐，两层：
 *   music\        随包发的曲子（Suno 原创之类），music/playlist.json 列出曲目（仍然只认 sncc- 开头的文件）；
 *   music-local\  本机私有的曲子（自己买的原声带、学生自己的歌），任何包都不带。
 * 两层在同一台机器上合并成一个曲单：顺序 music\ 在前、music-local\ 接后，同一个 id 以 music\ 的为准。
 * music-local\ 里直接放着的音频文件不用写 playlist.json，自动进曲单（Q40，2026-12-18 定：把 mp3 丢进文件夹就能听）；
 *   曲名 = 文件名去扩展名，时长不知道就不填（界面拿 0 显示 --:--，不会崩）；
 *   和两层 playlist.json 按文件名去重，点名的以 playlist.json 为准。
 * 只做两件事：把曲目表给界面、按 Range 请求把音频流出去（拖动进度条要靠它）。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { MusicPlaylist, MusicTrack } from '@sncc/protocol';
import { projectRoot } from './toolchain';

// 界面冒烟用（2026-12-20）：包里不带曲子以后，工程里真实的 music\ 是空表，可整套界面冒烟里有一批剧本要「软件里有曲子」
// 才跑得动、另一批要在「没有曲子」的实例上跑。环境变量 SNCC_MUSIC_DIR / SNCC_MUSIC_LOCAL_DIR 把两层指到测试文件夹；
// 平时的软件不设这两个变量，两层就是工程里真实的
export const musicDir = process.env.SNCC_MUSIC_DIR ? path.resolve(process.env.SNCC_MUSIC_DIR) : path.join(projectRoot, 'music');
export const musicLocalDir = process.env.SNCC_MUSIC_LOCAL_DIR ? path.resolve(process.env.SNCC_MUSIC_LOCAL_DIR) : path.join(projectRoot, 'music-local');

/** 测试注入临时目录用；不传就用工程里真实的两层 */
export interface MusicDirs {
  music?: string;
  local?: string;
}

const resolveDirs = (dirs?: MusicDirs): { music: string; local: string } => ({
  music: dirs?.music ?? musicDir,
  local: dirs?.local ?? musicLocalDir,
});

const AUDIO_TYPE: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
};

/** music-local\ 文件夹里那份说明的文件名（完整包带一份；老用户靠更新包升级时没有这个文件夹，服务启动时补建） */
export const MUSIC_LOCAL_TXT = '把音乐放这里.txt';

/** 说明的正文。完整包里那一份由 scripts/release.mjs 写，文字要和这里保持一致 */
export const MUSIC_LOCAL_README = [
  '把音乐放这里',
  '把 mp3、m4a、ogg、flac、wav 音乐文件直接放进这个文件夹（不用改名字，中文名也行）。',
  '放好以后重新打开芯工坊，曲单里就有它们了。',
  '更新软件时不会动这个文件夹，你的音乐一直都在。',
].join('\n');

/**
 * 服务启动时叫一次（R6 复核）：music-local\ 不在就建出来，里面没有说明就放一份；已经有的文件一律不动（那是学生自己的东西）。
 * 建不出来（只读目录、U 盘写保护）也不算错：播放条上照样会告诉学生往哪儿放歌。
 */
export function ensureMusicLocalHint(dir: string = musicLocalDir): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const txt = path.join(dir, MUSIC_LOCAL_TXT);
    if (!fs.existsSync(txt)) fs.writeFileSync(txt, MUSIC_LOCAL_README.replace(/\r?\n/g, '\r\n'), 'utf8');
  } catch {
    /* 见上 */
  }
}

/**
 * 读一层的播放表。playlist.json 读不了 / 不存在 → null（当「没有这一层」）；
 * tracks 不是数组 → 空数组；条目缺 id / title / src 的跳过（和原来的过滤一样）。
 */
function readLayerTracks(dir: string): MusicTrack[] | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'playlist.json'), 'utf8')) as { tracks?: unknown };
    const all = Array.isArray(parsed.tracks) ? (parsed.tracks as MusicTrack[]) : [];
    return all.filter((t) => t && typeof t.id === 'string' && typeof t.title === 'string' && typeof t.src === 'string');
  } catch {
    return null;
  }
}

/** music-local\ 里直接放着的音频文件（不递归子文件夹），按文件名排序；目录读不了就当没有 */
function scanLocalAudioFiles(dir: string): string[] {
  let names: string[] = [];
  try {
    names = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && AUDIO_TYPE[path.extname(e.name).toLowerCase()])
      .map((e) => e.name)
      .sort();
  } catch {
    names = [];
  }
  return names;
}

export function getPlaylist(dirs?: MusicDirs): MusicPlaylist {
  const { music, local } = resolveDirs(dirs);
  const main = readLayerTracks(music);
  // music-local 整个目录不存在时连文件都不看：行为和只有一层时完全一样
  const localExists = fs.existsSync(local);
  const privateTracks = localExists ? readLayerTracks(local) : null;
  const merged: MusicTrack[] = [];
  const seen = new Set<string>();
  for (const t of [...(main ?? []), ...(privateTracks ?? [])]) {
    if (seen.has(t.id)) continue; // 同一个 id 两层都有时以 music\ 的为准
    seen.add(t.id);
    merged.push(t);
  }
  // music-local\ 里直接放着的音频文件自动进曲单（Q40）：播放表（两层都算）点过名的文件不再重复列，
  // 没点名的排在最后；src 按文件名百分号编码，中文名、带空格、带 # % 的名字都能原样发到 /music/ 那条路上
  if (localExists) {
    const listed = new Set(merged.map((t) => path.basename(t.src)));
    for (const name of scanLocalAudioFiles(local)) {
      if (listed.has(name)) continue;
      listed.add(name); // 自动进来的互相也不重（同目录同名本来就不可能，这里只是顺手）
      const title = name.replace(/\.[^.]+$/, '');
      merged.push({ id: name, title, src: `/music/${encodeURIComponent(name)}` });
    }
  }
  if (merged.length) return { ok: true, tracks: merged };
  // 一首都没有：两层连 playlist.json 都没有 → 「还没有放进音乐文件。」；有表但表是空的 → 「曲单是空的。」
  if (main === null && privateTracks === null) return { ok: true, tracks: [], hint: '还没有放进音乐文件。' };
  return { ok: true, tracks: [], hint: '曲单是空的。' };
}

/** 把一个音频文件发给界面：sncc- 开头的先在 music\ 找、再到 music-local\ 找；
 *  不带 sncc- 前缀的（学生放进 music-local\ 自己的文件，Q40）只在 music-local\ 找——music\ 那层仍然只认 sncc-；
 *  带 Range 头就只发那一段 */
export function sendMusic(req: http.IncomingMessage, res: http.ServerResponse, name: string, dirs?: MusicDirs): void {
  // 只认文件名本身：目录分隔符、.. 一律到不了这里
  const safe = path.basename(name);
  const type = AUDIO_TYPE[path.extname(safe).toLowerCase()];
  if (!type) {
    res.writeHead(404);
    res.end();
    return;
  }
  const { music, local } = resolveDirs(dirs);
  // 必须是文件：同名的是个文件夹时 existsSync 也放行，接着 createReadStream 读目录出错，响应就挂住了（R6 复核）
  const isFile = (p: string): boolean => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  let file = safe.startsWith('sncc-') ? path.join(music, safe) : path.join(local, safe);
  if (!isFile(file) && safe.startsWith('sncc-')) file = path.join(local, safe);
  if (!isFile(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const size = fs.statSync(file).size;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-cache');
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : NaN;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    // “只要末尾 N 字节”的写法
    if (!range[1] && range[2]) start = Math.max(size - Number(range[2]), 0);
    if (!Number.isFinite(start) || start < 0 || start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size });
  fs.createReadStream(file).pipe(res);
}
