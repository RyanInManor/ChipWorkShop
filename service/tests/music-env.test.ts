/**
 * SNCC_MUSIC_DIR / SNCC_MUSIC_LOCAL_DIR（2026-12-20 加，界面冒烟用）：把两层曲库指到别的文件夹。
 * 背景：包里不带曲子以后，工程里真实的 music\ 是空表，可整套界面冒烟里有一批剧本要「软件里有曲子」才跑得动，
 * 另一批要在「没有曲子」的实例上跑。冒烟框架用这两个变量给两遍各指一个测试文件夹，人家的 music-local\ 一个字节不碰。
 * 平时的软件不设这两个变量，两层还是工程里真实的。
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('SNCC_MUSIC_DIR / SNCC_MUSIC_LOCAL_DIR', () => {
  it('设了：两层都指到给的文件夹（读曲单、发音频都跟着走）', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-music-env-'));
    const a = path.join(tmp, 'music-a');
    const b = path.join(tmp, 'local-b');
    fs.mkdirSync(a);
    fs.mkdirSync(b);
    fs.writeFileSync(path.join(b, '我的 歌.wav'), Buffer.alloc(100, 1)); // 直接放着的音频自动进曲单
    const savedM = process.env.SNCC_MUSIC_DIR;
    const savedL = process.env.SNCC_MUSIC_LOCAL_DIR;
    process.env.SNCC_MUSIC_DIR = a;
    process.env.SNCC_MUSIC_LOCAL_DIR = b;
    vi.resetModules(); // 两个文件夹是模块一加载就定的，重新加载一份才认新变量
    try {
      const m = await import('../src/music');
      expect(m.musicDir).toBe(a);
      expect(m.musicLocalDir).toBe(b);
      const pl = m.getPlaylist();
      expect(pl.tracks.map((t) => t.title)).toEqual(['我的 歌']);
      expect(pl.tracks[0].src).toBe(`/music/${encodeURIComponent('我的 歌.wav')}`);
    } finally {
      if (savedM === undefined) delete process.env.SNCC_MUSIC_DIR;
      else process.env.SNCC_MUSIC_DIR = savedM;
      if (savedL === undefined) delete process.env.SNCC_MUSIC_LOCAL_DIR;
      else process.env.SNCC_MUSIC_LOCAL_DIR = savedL;
      vi.resetModules();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('不设：还是工程里真实的两层', async () => {
    const savedM = process.env.SNCC_MUSIC_DIR;
    const savedL = process.env.SNCC_MUSIC_LOCAL_DIR;
    delete process.env.SNCC_MUSIC_DIR;
    delete process.env.SNCC_MUSIC_LOCAL_DIR;
    vi.resetModules();
    try {
      const m = await import('../src/music');
      const { projectRoot } = await import('../src/toolchain');
      expect(m.musicDir).toBe(path.join(projectRoot, 'music'));
      expect(m.musicLocalDir).toBe(path.join(projectRoot, 'music-local'));
    } finally {
      if (savedM !== undefined) process.env.SNCC_MUSIC_DIR = savedM;
      if (savedL !== undefined) process.env.SNCC_MUSIC_LOCAL_DIR = savedL;
      vi.resetModules();
    }
  });
});
