/**
 * 蜂鸣器作曲（buzzer-song）的核心：乐理、定时器重装值、曲子→C 代码、无源蜂鸣器电路、文件导入导出。
 * 纯逻辑不碰界面和本地存储，测试直接测。
 *
 * 「贴近现实」的依据：
 * - 生成的代码和例程「蜂鸣器（滴 — 滴 —）」（app/src/examples/basic.ts 的 buzzer）同一套写法：
 *   reg52.h + sbit BEEP = P3^5 + 定时器 T0 中断 + 循环延时，Keil 课本写法，编译时自动转 SDCC。
 * - 接法同例程（木西 MX-MCS51-JCB 教学板，见 app/src/examples/muxi-io.ts）：P3.5 → R401（1kΩ）→
 *   Q401（PNP）→ BZ401（无源蜂鸣器）→ GND——差别只在例程是「滴 — 滴 —」，这里把方波频率照曲谱来。
 *   无源蜂鸣器要程序不停翻转引脚才响，响的频率就是方波频率（见 packages/circuit 的 BuzzerPassiveDevice）。
 * - 音高：晶振 11059200Hz、12T（1 机器周期 = 12 时钟），半周期机器周期数 = 11059200/(24×f)。
 *   定时器 T0 方式 1 每次溢出进中断翻转一次引脚；中断响应 + SDCC 序言的固定开销用 ISR_COMP 补偿
 *   （按仿真内核实测校准，见 app/tests/buzzer-song.test.ts 的量法）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import { CircuitBuilder } from '../../examples/build';
import { CLOCK } from '../../examples/shared';
import { muxiMcu } from '../../examples/muxi';
import { muxiBuzzer } from '../../examples/muxi-io';

// ───────────── 乐理 ─────────────

/** 编辑器能放的最低/最高音：C4 ~ C6（MIDI 60 ~ 84，两个八度） */
export const PITCH_MIN = 60;
export const PITCH_MAX = 84;

export const BPM_MIN = 40;
export const BPM_MAX = 240;

/** 编辑器的格数档位（16~32 格） */
export const GRID_LEN_OPTIONS = [16, 24, 32];
export const GRID_LEN_DEFAULT = 32;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** 音名（如 C4、G4、A#5），超出范围回 null */
export function noteName(midi: number): string | null {
  if (!Number.isInteger(midi) || midi < PITCH_MIN || midi > PITCH_MAX) return null;
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/** 十二平均律频率（Hz），A4 = 440 */
export function noteFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ───────────── 曲子 ─────────────

/** 一个音符：从第 step 格开始、音高 midi，拖出来的连音长 len 格（1 = 单格） */
export interface SongNote {
  step: number;
  midi: number;
  len: number;
}

export interface Song {
  id: string;
  name: string;
  /** 拍/分：每一格 = 一拍 */
  bpm: number;
  /** 总格数（16 / 24 / 32） */
  len: number;
  notes: SongNote[];
}

export function newId(): string {
  return `song-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function newSong(name = '我的曲子'): Song {
  return { id: newId(), name, bpm: 120, len: GRID_LEN_DEFAULT, notes: [] };
}

/** 一格多长（毫秒）。BPM 40~240 → 1500~250ms，取整到毫秒 */
export function cellMs(bpm: number): number {
  return Math.max(1, Math.round(60000 / bpm));
}

/**
 * 按起点整理音符：同一格只留最后一颗（后放的盖掉先放的），越界/坏数据丢掉。
 * 编辑器和导入都先过这道，之后「连音=一颗音符占几格」就是曲子的全部事实。
 */
export function normalizeNotes(notes: SongNote[], len: number): SongNote[] {
  const byStart = new Map<number, SongNote>();
  for (const n of notes) {
    if (!Number.isInteger(n.step) || !Number.isInteger(n.midi) || !Number.isInteger(n.len)) continue;
    if (n.step < 0 || n.step >= len) continue;
    if (n.midi < PITCH_MIN || n.midi > PITCH_MAX) continue;
    byStart.set(n.step, { step: n.step, midi: n.midi, len: Math.max(1, Math.min(n.len, len - n.step)) });
  }
  return [...byStart.values()].sort((a, b) => a.step - b.step);
}

/** 曲子里的音的个数（连音算一个） */
export function noteCount(song: Song): number {
  return song.notes.length;
}

// ───────────── 定时器重装值 ─────────────

/** 晶振频率（和例程一致：11.0592MHz） */
export const SONG_CLOCK_HZ = CLOCK;
/** 半周期机器周期数 = SONG_CLOCK_HZ / 24 / f（12T：1 机器周期 = 12 时钟，翻转两次 = 一个周期） */
export const CYCLES_PER_HALF = SONG_CLOCK_HZ / 24;

/**
 * 中断开销补偿（机器周期）：溢出 → 中断响应 → SDCC 序言 → 写完 TH0/TL0，
 * 这段固定开销会让半周期变长，所以重装值按「理想周期数 − 开销」来算。
 * 实测约 10 个周期（仿真内核；测试的 [校准] 输出可复核），换了 ISR 写法要重新量。
 */
export const ISR_COMP = 10;

/**
 * 一颗音的 T0 重装值（写进 code 表的两个字节）。休止符在音表里直接用 0 0，不走这里。
 * 重装值 = 65536 − 理想周期数 + ISR_COMP；理想周期数 = 460800 / 频率。
 */
export function reloadBytes(midi: number): [number, number] | null {
  const count = Math.round(CYCLES_PER_HALF / noteFreq(midi));
  if (count < 64 || count > 65000) return null; // 超出 16 位定时器能准的范围就不给值（本音域到不了）
  const store = 65536 - count + ISR_COMP;
  return [store >> 8, store & 0xff];
}

/** 生成代码里的表格（喂给 generateCode；试听排时间表、测试断言都用它） */
export interface CodeNote {
  /** T0 重装值高/低字节；0 0 = 休止 */
  hi: number;
  lo: number;
  /** 这个音（或这段休止）唱几格 */
  beat: number;
  /** 音高（休止 -1） */
  midi: number;
}

/**
 * 曲子 → 顺序音表：跳过连音盖住的格；连续的空格合并成一段休止。
 * 表里不合并相邻的同音——学生没有拖连音就是想唱两声，真板上蜂鸣器听不出分句，
 * 这是蜂鸣器本身的脾气（想连成一句就拖连音）。
 */
export function songToTable(song: Song): CodeNote[] {
  const byStart = new Map<number, SongNote>();
  for (const n of normalizeNotes(song.notes, song.len)) byStart.set(n.step, n);
  const out: CodeNote[] = [];
  let i = 0;
  while (i < song.len) {
    const note = byStart.get(i);
    if (!note) {
      let j = i + 1;
      while (j < song.len && !byStart.has(j)) j += 1;
      out.push({ hi: 0, lo: 0, beat: j - i, midi: -1 });
      i = j;
      continue;
    }
    const bytes = reloadBytes(note.midi) ?? [0, 0];
    out.push({ hi: bytes[0], lo: bytes[1], beat: note.len, midi: note.midi });
    i += note.len;
  }
  return out;
}

// ───────────── C 代码生成 ─────────────

/**
 * 生成 STC89C52 的 C 代码（SDCC 能编；界面里是 Keil 课本写法，编译时自动转换）。
 * 结构：T0 方式 1 中断翻转 P3.5 出音高，主循环按音表换音、用例程同款的延时循环按时值唱。
 */
export function generateCode(song: Song): string {
  const table = songToTable(song);
  const fmt = (v: number): string => `0x${v.toString(16).toUpperCase().padStart(2, '0')}`;
  const names = table.map((n) => (n.midi < 0 ? '休止' : noteName(n.midi) ?? '?'));
  const rows = table.length;
  const perLine = 8;
  const chunk = (list: string[]): string => {
    const lines: string[] = [];
    for (let i = 0; i < list.length; i += perLine) lines.push(`    ${list.slice(i, i + perLine).join(', ')},`);
    return lines.join('\n');
  };
  const name = song.name.replace(/\*\//g, '');
  return `#include <reg52.h>

// 「${name}」——蜂鸣器作曲生成的程序（${song.bpm} 拍/分，共 ${rows} 个音，${song.len} 格）
// 和例程「蜂鸣器（滴 — 滴 —）」同一套接法：无源蜂鸣器经 R401、Q401 接在 P3.5
// （真板上 P3.5 到 R401 之间还有跳线帽 J2，要插着才有声）。
// 无源蜂鸣器要不停地翻转引脚才响：T0 每溢出一次翻一次，翻两次正好一个周期。

sbit BEEP = P3^5;

// 音高表：T0 重装值。半周期机器周期数 = 11059200/24/频率（已按中断开销补了 ${ISR_COMP} 个周期）
unsigned char code NOTE_HI[] = {
${chunk(table.map((n) => fmt(n.hi)))}
};
unsigned char code NOTE_LO[] = {
${chunk(table.map((n) => fmt(n.lo)))}
};
// 时值表：每个音唱几格（一格 = ${cellMs(song.bpm)} 毫秒）；休止也是一段
unsigned char code NOTE_BEAT[] = {
${chunk(table.map((n) => String(n.beat)))}
};
// 对着看的音名
// ${names.join(', ')}
#define NOTE_N ${rows}
#define CELL_MS ${cellMs(song.bpm)}

unsigned char toneH = 0;   // 现在这个音的重装值（0 0 = 休止）
unsigned char toneL = 0;

// T0 中断：装好这个音的重装值，翻转一次蜂鸣器
void timer0_isr(void) interrupt 1
{
    TH0 = toneH;          // 先装重装值再翻，音才准
    TL0 = toneL;
    if (toneH == 0 && toneL == 0)
        BEEP = 1;         // 休止符：不响
    else
        BEEP = ~BEEP;     // 翻一次 = 半个周期
}

// 延时大约 t 毫秒（晶振 11.0592MHz；里面的数字是按仿真器实测校准的）
void delay_ms(unsigned int t)
{
    unsigned int i, j;
    for (i = 0; i < t; i++)
        for (j = 0; j < 130; j++);
}

void main(void)
{
    unsigned char i;
    TMOD = 0x01;          // T0 方式 1：16 位定时器
    TH0 = 0;
    TL0 = 0;
    ET0 = 1;              // 允许 T0 中断
    EA = 1;               // 打开中断总开关
    TR0 = 1;              // 启动定时器
    while (1)             // 唱完一遍从头再来
    {
        for (i = 0; i < NOTE_N; i++)
        {
            toneH = NOTE_HI[i];
            toneL = NOTE_LO[i];
            delay_ms(NOTE_BEAT[i] * CELL_MS);   // 这个音唱自己的时值
        }
    }
}
`;
}

// ───────────── 无源蜂鸣器电路 ─────────────

/**
 * 照例程 buzzer 的电路搭一张「无源蜂鸣器」的板子（木西教学板：P3.5 → R401 → Q401 → BZ401 → GND，
 * 用 examples/muxi-io.ts 的 muxiBuzzer，和例程同一张图）。
 */
export function buildBuzzerCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  muxiBuzzer(b, u);
  return b.doc();
}

/** 当前电路里有没有无源蜂鸣器（有源的不行：它只会一个调） */
export function hasPassiveBuzzer(circuit: CircuitDoc): boolean {
  return circuit.parts.some((p) => p.type === 'buzzer_passive');
}

// ───────────── .snccsong.json 导入导出 ─────────────

export const SONG_FILE_KIND = 'sncc-song';
export const SONG_FILE_VERSION = 1;

/**
 * 导出成文件内容（UTF-8 JSON）：
 * { kind:'sncc-song', version:1, name, bpm, len, notes:[{step,midi,len}] }
 * notes：step 起点（0 起）、midi 60~84、len 连音格数（1 起）。
 */
export function songToFile(song: Song): string {
  return JSON.stringify(
    {
      kind: SONG_FILE_KIND,
      version: SONG_FILE_VERSION,
      name: song.name,
      bpm: song.bpm,
      len: song.len,
      notes: normalizeNotes(song.notes, song.len),
    },
    null,
    2,
  );
}

/**
 * 读同学发来的 .snccsong.json。格式不对回一句能看懂的中文错误；
 * 个别坏掉的音符（越界、缺数字）只丢那几颗，不影响别的。
 */
export function parseSongFile(text: string): { song: Song } | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: '这个文件打不开，它不是文本格式的曲子文件' };
  }
  const o = data as { kind?: unknown; version?: unknown; name?: unknown; bpm?: unknown; len?: unknown; notes?: unknown };
  if (o.kind !== SONG_FILE_KIND) {
    return { error: '这不是芯工坊的曲子文件，要「蜂鸣器作曲」导出的 .snccsong.json 才行' };
  }
  if (o.version !== SONG_FILE_VERSION) {
    return { error: '这份曲子文件是别的版本存的，现在打不开' };
  }
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 30) : '同学的曲子';
  if (typeof o.bpm !== 'number' || !Number.isFinite(o.bpm) || !Array.isArray(o.notes)) {
    return { error: '这份曲子文件内容不完整，拍速或音符缺了' };
  }
  const lenGiven = typeof o.len === 'number' && Number.isFinite(o.len) ? Math.round(o.len) : 0;
  const len = GRID_LEN_OPTIONS.includes(lenGiven) ? lenGiven : GRID_LEN_DEFAULT;
  const bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(o.bpm)));
  const notes = normalizeNotes(
    o.notes
      .map((raw) => raw as Partial<SongNote>)
      .filter((n) => Number.isInteger(n.step) && Number.isInteger(n.midi))
      .map((n) => ({ step: n.step as number, midi: n.midi as number, len: Number.isInteger(n.len) ? (n.len as number) : 1 })),
    len,
  );
  return { song: { id: newId(), name, bpm, len, notes } };
}
