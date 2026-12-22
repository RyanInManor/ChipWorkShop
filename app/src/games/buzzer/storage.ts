/**
 * 曲库的本地存取：学生的曲子存 localStorage（键 sncc.buzzersong.v1），多首、有名字。
 * 读回来的数据过一遍校验：坏掉的曲子丢掉、坏音符丢掉，绝不让界面画不出来。
 */
import { GRID_LEN_DEFAULT, GRID_LEN_OPTIONS, BPM_MAX, BPM_MIN, normalizeNotes, newSong, type Song, type SongNote } from './core';

export const SHELF_KEY = 'sncc.buzzersong.v1';
/** 曲库最多存多少首（超了丢最旧的） */
export const SHELF_MAX = 50;

export interface SongShelf {
  songs: Song[];
  currentId: string | null;
}

export const emptyShelf = (): SongShelf => ({ songs: [], currentId: null });

function sanitizeSong(raw: unknown): Song | null {
  const o = raw as Partial<Song> | null;
  if (!o || typeof o !== 'object') return null;
  if (typeof o.id !== 'string' || !o.id) return null;
  if (typeof o.name !== 'string') return null;
  const len = GRID_LEN_OPTIONS.includes(o.len as number) ? (o.len as number) : GRID_LEN_DEFAULT;
  const bpm = typeof o.bpm === 'number' && Number.isFinite(o.bpm) ? Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(o.bpm))) : 120;
  const notes = Array.isArray(o.notes) ? normalizeNotes(o.notes as SongNote[], len) : [];
  return { id: o.id, name: o.name.slice(0, 30), bpm, len, notes };
}

/** 读曲库（没有 / 坏了回空曲库） */
export function loadShelf(): SongShelf {
  try {
    const raw = localStorage.getItem(SHELF_KEY);
    if (!raw) return emptyShelf();
    const parsed = JSON.parse(raw) as { songs?: unknown; currentId?: unknown };
    if (!Array.isArray(parsed.songs)) return emptyShelf();
    const songs = parsed.songs.map(sanitizeSong).filter((s): s is Song => s !== null).slice(0, SHELF_MAX);
    const currentId = typeof parsed.currentId === 'string' && songs.some((s) => s.id === parsed.currentId) ? (parsed.currentId as string) : (songs[0]?.id ?? null);
    return { songs, currentId };
  } catch {
    return emptyShelf();
  }
}

/** 写曲库（写不下就算了，不影响当前编辑） */
export function saveShelf(shelf: SongShelf): void {
  try {
    localStorage.setItem(SHELF_KEY, JSON.stringify({ songs: shelf.songs.slice(0, SHELF_MAX), currentId: shelf.currentId }));
  } catch {
    // 存不下就只留在内存里
  }
}

/**
 * 曲库为空时的开场：没有曲子就送一首例曲当起点（学生一进来就有东西听、有格子看）。
 * 返回 shelf 和被送进来的曲子 id。
 */
export function seedShelf(shelf: SongShelf, make: () => Song): { shelf: SongShelf; song: Song } {
  const song = make();
  const next: SongShelf = { songs: [song, ...shelf.songs].slice(0, SHELF_MAX), currentId: song.id };
  saveShelf(next);
  return { shelf: next, song };
}

/** 造一首空白曲（名字不重复：已有「我的曲子」就叫「我的曲子2」…） */
export function uniqueNewSong(songs: Song[]): Song {
  const base = '我的曲子';
  let name = base;
  let i = 2;
  while (songs.some((s) => s.name === name)) {
    name = `${base}${i}`;
    i += 1;
  }
  return { ...newSong(name), len: GRID_LEN_DEFAULT };
}
