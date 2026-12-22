/**
 * 蜂鸣器作曲（buzzer-song）测试：
 * 1) 纯逻辑：乐理、音表展开、.snccsong.json 导入导出、曲库存取；
 * 2) 生成代码 → 本机 SDCC 真编译 → 断言通过；
 * 3) 生成的代码装进引擎（@sncc/mcs51 + @sncc/circuit，接法和 app/src/sim/engine.ts 一致），
 *    用 io.writePort 回调拿 P3.5 锁存器每一次改写的精确周期，量引脚翻转频率 ≈ 目标频率（误差 5% 以内）。
 * 时间换算：1 机器周期 = 12 时钟（12T），1ms = clockHz/12000 个机器周期。
 */
import { describe, expect, test } from 'vitest';
import { MCS51 } from '@sncc/mcs51';
import { CircuitSim, type CircuitDoc } from '@sncc/circuit';
import { compile } from '../../service/src/compile';
import { hasSdcc } from './harness';
import {
  BPM_MAX,
  BPM_MIN,
  GRID_LEN_DEFAULT,
  ISR_COMP,
  PITCH_MAX,
  PITCH_MIN,
  buildBuzzerCircuit,
  cellMs,
  generateCode,
  newSong,
  noteFreq,
  noteName,
  normalizeNotes,
  parseSongFile,
  reloadBytes,
  songToFile,
  songToTable,
  SONG_CLOCK_HZ,
  type Song,
  type SongNote,
} from '../src/games/buzzer/core';
import { EXAMPLE_SONGS } from '../src/games/buzzer/examples';
import { emptyShelf, loadShelf, saveShelf, seedShelf, SHELF_KEY, uniqueNewSong } from '../src/games/buzzer/storage';

const CLOCK = SONG_CLOCK_HZ;
const cyclesPerMs = CLOCK / 12000;

// ───────────── 量频率的简易连线和记录（照 app/src/sim/engine.ts 的接法） ─────────────

interface Edge {
  cycle: number;
  level: number;
}

function runWithEdges(hex: string, circuitDoc: CircuitDoc, untilCycle: number): { edges: Edge[]; warnings: string[] } {
  const cs = new CircuitSim();
  cs.load(circuitDoc);
  cs.start(CLOCK);
  const mcuId = circuitDoc.parts.find((p) => p.type === 'stc89c52rc')!.id;
  const edges: Edge[] = [];
  const warnings: string[] = [];
  let last = -1;
  const mcu = new MCS51(
    {
      readPort: (port, cycle) => cs.readMcuPort(mcuId, port, cycle),
      writePort: (port, latch, cycle) => {
        cs.onMcuPortWrite(mcuId, port, latch, cycle);
        if (port === 3) {
          const level = (latch >> 5) & 1;
          if (level !== last) {
            last = level;
            edges.push({ cycle, level });
          }
        }
      },
      onWarning: (w) => warnings.push(w.message),
    },
    { clockHz: CLOCK, xramSize: 0, iramSize: 256 },
  );
  mcu.loadHex(hex);
  mcu.reset();
  while (mcu.cycles < untilCycle) mcu.step();
  return { edges, warnings };
}

/** 窗口里相邻翻转的间隔 = 半个周期 → 平均频率（Hz）。周期 = 2×翻转间隔 */
function freqInWindow(edges: Edge[], c0: number, c1: number): { freq: number; count: number; meanHalfCycles: number } {
  const inWin = edges.filter((e) => e.cycle >= c0 && e.cycle < c1);
  if (inWin.length < 3) return { freq: 0, count: inWin.length, meanHalfCycles: 0 };
  let sum = 0;
  for (let i = 1; i < inWin.length; i++) sum += inWin[i].cycle - inWin[i - 1].cycle;
  const meanHalfCycles = sum / (inWin.length - 1);
  return { freq: CLOCK / (24 * meanHalfCycles), count: inWin.length, meanHalfCycles };
}

/** 量频用的曲子：C4 / C5 / C6 各唱 1 秒（BPM 240，每格 250ms），最后一秒休止 */
const MEASURE_SONG: Song = {
  id: 'measure',
  name: '量频',
  bpm: 240,
  len: 16,
  notes: [
    { step: 0, midi: 60, len: 4 },
    { step: 4, midi: 72, len: 4 },
    { step: 8, midi: 84, len: 4 },
  ],
};

// ───────────── 纯逻辑 ─────────────

describe('蜂鸣器作曲：乐理与音表', () => {
  test('音名和频率：C4/C4#…C6，A4 = 440Hz', () => {
    expect(noteName(60)).toBe('C4');
    expect(noteName(61)).toBe('C#4');
    expect(noteName(84)).toBe('C6');
    expect(noteName(59)).toBeNull();
    expect(noteName(85)).toBeNull();
    expect(noteFreq(69)).toBeCloseTo(440, 6);
    expect(noteFreq(60)).toBeCloseTo(261.63, 2);
    expect(noteFreq(84)).toBeCloseTo(1046.5, 1);
  });

  test('重装值：半周期 = 11059200/24/频率，补偿了中断开销', () => {
    for (const midi of [60, 64, 67, 72, 84]) {
      const bytes = reloadBytes(midi)!;
      const count = Math.round((CLOCK / 24 / noteFreq(midi)));
      const store = (bytes[0] << 8) | bytes[1];
      expect(65536 - store).toBe(count - ISR_COMP);
      expect(count).toBeGreaterThanOrEqual(400); // 本音域最短的半周期（C6≈440 个机器周期）
    }
  });

  test('一格的毫秒数随拍速走（BPM 40~240 → 1500~250ms）', () => {
    expect(cellMs(120)).toBe(500);
    expect(cellMs(BPM_MIN)).toBe(1500);
    expect(cellMs(BPM_MAX)).toBe(250);
  });

  test('音表：连音合成一段、休止合并、相邻同音不合', () => {
    const song: Song = {
      ...newSong('t'),
      len: 16,
      notes: [
        { step: 0, midi: 60, len: 3 }, // 连音 0~2
        { step: 4, midi: 64, len: 1 },
        { step: 5, midi: 64, len: 1 }, // 紧挨着的同音：不合并（没拖连音就是两声）
      ],
    };
    const t = songToTable(song);
    expect(t.map((n) => [n.midi, n.beat])).toEqual([
      [60, 3],
      [-1, 1], // 第 3 格休止
      [64, 1],
      [64, 1],
      [-1, 10], // 6~15 全休止
    ]);
  });

  test('同一格放两颗音：后一颗盖前一颗；越界的丢掉', () => {
    const notes = normalizeNotes(
      [
        { step: 2, midi: 60, len: 2 },
        { step: 2, midi: 72, len: 1 },
        { step: 99, midi: 60, len: 1 },
        { step: 3, midi: 200, len: 1 },
      ],
      16,
    );
    expect(notes).toEqual([{ step: 2, midi: 72, len: 1 }]);
  });

  test('例曲：名字、范围、步数都对，音都在 C4~C6 里', () => {
    expect(EXAMPLE_SONGS.map((e) => e.name)).toEqual(['小星星', '欢乐颂', '两只老虎', '茉莉花', '送别', '铃儿响叮当', '新年好', '友谊地久天长']);
    for (const ex of EXAMPLE_SONGS) {
      const s = ex.make();
      expect(s.len).toBe(16);
      expect(s.bpm).toBeGreaterThanOrEqual(BPM_MIN);
      for (const n of s.notes) {
        expect(n.midi).toBeGreaterThanOrEqual(PITCH_MIN);
        expect(n.midi).toBeLessThanOrEqual(PITCH_MAX);
        expect(n.step).toBeLessThan(s.len);
        expect(n.len).toBeGreaterThanOrEqual(1);
      }
    }
  });

  test('例曲不重叠、不超过格子（Q61 新增 5 首也一样）', () => {
    for (const ex of EXAMPLE_SONGS) {
      const s = ex.make();
      const seen = new Set<number>();
      for (const n of s.notes) {
        for (let i = 0; i < n.len; i++) {
          const cell = n.step + i;
          expect(cell, `${ex.name} 第 ${n.step} 格的音长 ${n.len} 越界`).toBeLessThan(s.len);
          expect(seen.has(cell), `${ex.name} 第 ${cell} 格被两个音占住`).toBe(false);
          seen.add(cell);
        }
      }
    }
  });

  test('生成的代码和蜂鸣器例程同一套写法、同一个引脚', () => {
    const code = generateCode(EXAMPLE_SONGS[0].make());
    expect(code).toContain('#include <reg52.h>');
    expect(code).toContain('sbit BEEP = P3^5;');
    expect(code).toContain('interrupt 1');
    expect(code).toContain('unsigned char code NOTE_HI[]');
    expect(code).toContain('unsigned char code NOTE_BEAT[]');
    expect(code).toContain('for (j = 0; j < 130; j++)'); // 例程同款延时循环（实测校准的 130）
    expect(code).toContain(`#define CELL_MS ${cellMs(108)}`);
    expect(code).not.toMatch(/["”]/); // 代码里不出现字符串字面量和弯引号
  });
});

describe('蜂鸣器作曲：.snccsong.json 导入导出', () => {
  test('导出再导入，原样回来（id 换新防撞）', () => {
    const song = EXAMPLE_SONGS[1].make();
    const text = songToFile(song);
    const r = parseSongFile(text);
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.song.name).toBe(song.name);
    expect(r.song.bpm).toBe(song.bpm);
    expect(r.song.len).toBe(song.len);
    expect(r.song.notes).toEqual(song.notes);
    expect(r.song.id).not.toBe(song.id);
  });

  test('不是曲子文件、坏 JSON、缺内容：都说人话', () => {
    expect(parseSongFile('{"kind":"sncc-task"}').error).toContain('芯工坊');
    expect(parseSongFile('不是json').error).toContain('打不开');
    expect(parseSongFile(JSON.stringify({ kind: 'sncc-song', version: 1 })).error).toContain('不完整');
    expect(parseSongFile(JSON.stringify({ kind: 'sncc-song', version: 9, bpm: 120, notes: [] })).error).toContain('别的版本');
  });

  test('数值出界当场修：拍速夹回 40~240、格数归档、坏音符丢掉', () => {
    const r = parseSongFile(
      JSON.stringify({
        kind: 'sncc-song',
        version: 1,
        name: '  ',
        bpm: 999,
        len: 20,
        notes: [
          { step: 0, midi: 60, len: 1 },
          { step: 1, midi: 99, len: 1 },
          { step: 'x', midi: 60, len: 1 },
          { step: 2, midi: 72, len: 1 },
          { step: 2, midi: 67, len: 1 },
        ],
      }),
    );
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.song.name).toBe('同学的曲子');
    expect(r.song.bpm).toBe(BPM_MAX);
    expect(r.song.len).toBe(GRID_LEN_DEFAULT); // 20 不在 16/24/32 档位里 → 回默认 32
    expect(r.song.notes).toEqual([
      { step: 0, midi: 60, len: 1 },
      { step: 2, midi: 67, len: 1 }, // 同格留后一颗；midi 99 和 step 'x' 的丢掉
    ]);
  });
});

describe('蜂鸣器作曲：曲库存取（localStorage 桩）', () => {
  class LSStub {
    store = new Map<string, string>();
    getItem(k: string): string | null {
      return this.store.get(k) ?? null;
    }
    setItem(k: string, v: string): void {
      this.store.set(k, v);
    }
    removeItem(k: string): void {
      this.store.delete(k);
    }
  }

  test('存进去再读出来一致；坏的存档当空', () => {
    const stub = new LSStub();
    (globalThis as { localStorage?: unknown }).localStorage = stub;
    try {
      const song = EXAMPLE_SONGS[2].make();
      const seeded = seedShelf(emptyShelf(), () => song);
      expect(seeded.shelf.songs).toHaveLength(1);
      expect(seeded.shelf.currentId).toBe(song.id);
      const another = uniqueNewSong(seeded.shelf.songs);
      const shelf = { songs: [...seeded.shelf.songs, another], currentId: another.id };
      saveShelf(shelf);
      const back = loadShelf();
      expect(back.songs.map((s) => s.id)).toEqual([song.id, another.id]);
      expect(back.currentId).toBe(another.id);
      // 坏存档：整个当空
      stub.store.set(SHELF_KEY, '{{{');
      expect(loadShelf().songs).toEqual([]);
      stub.store.set(SHELF_KEY, JSON.stringify({ songs: [{ id: 'x' }, 5, { id: 'y', name: 'n', bpm: 120, len: 16, notes: [{ step: 0, midi: 60, len: 1 }] }] }));
      const partial = loadShelf();
      expect(partial.songs.map((s) => s.id)).toEqual(['y']);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

// ───────────── SDCC 真编译 ─────────────

describe('蜂鸣器作曲：生成的代码在 SDCC 上真编译', () => {
  const compileOk = (song: Song) => {
    const res = compile({ source: generateCode(song), model: 'small' });
    const errs = (res.diagnostics ?? []).filter((d) => d.severity === 'error');
    if (!res.ok) {
      const lines = errs.map((d) => `行${d.line}: ${d.message}`).join('；');
      throw new Error(`编译没过：${lines}\n${res.rawOutput?.slice(0, 600) ?? ''}`);
    }
    expect(errs).toEqual([]);
    expect(res.hex).toMatch(/^:/m);
    expect(res.codeBytes).toBeGreaterThan(0);
    expect(res.codeBytes).toBeLessThanOrEqual(res.codeLimit);
    return res;
  };

  test.skipIf(!hasSdcc())('三首例曲 + 量频曲都能编过', () => {
    for (const ex of EXAMPLE_SONGS) compileOk(ex.make());
    compileOk(MEASURE_SONG);
  }, 120000);

  test.skipIf(!hasSdcc())('带升音、连音、休止的曲子也能编过', () => {
    const song: Song = {
      ...newSong('升音连音'),
      bpm: 90,
      len: 24,
      notes: [
        { step: 0, midi: 61, len: 2 }, // C#4
        { step: 3, midi: 66, len: 4 }, // F#4 连音
        { step: 8, midi: 84, len: 1 }, // C6
        { step: 10, midi: 60, len: 1 },
        { step: 11, midi: 60, len: 1 }, // 相邻同音
      ],
    };
    compileOk(song);
  }, 120000);
});

// ───────────── 引擎里量引脚翻转频率 ─────────────

describe('蜂鸣器作曲：引擎跑几拍，量 P3.5 翻转的周期 ≈ 目标频率（5% 以内）', () => {
  test.skipIf(!hasSdcc())('C4≈261.6 / C5≈523.3 / C6≈1046.5；休止不翻；蜂鸣器元件自己报“在响”', async () => {
    const res = compile({ source: generateCode(MEASURE_SONG), model: 'small' });
    expect(res.ok, '编译必须过才谈得上量频率').toBe(true);
    const circuit = buildBuzzerCircuit();
    const bz = circuit.parts.find((p) => p.type === 'buzzer_passive')!;
    // BPM 240 → 每格 250ms：三颗音各占 4 格 = 1 秒；C4 0~1s、C5 1~2s、C6 2~3s、3~4s 休止
    const totalMs = 4200;
    const { edges, warnings } = runWithEdges(res.hex!, circuit, Math.round(totalMs * cyclesPerMs));
    expect(warnings, '内核不该有警告').toEqual([]);

    const expectNote = (midi: number, fromMs: number, toMs: number) => {
      const w = freqInWindow(edges, Math.round(fromMs * cyclesPerMs), Math.round(toMs * cyclesPerMs));
      const target = noteFreq(midi);
      const off = Math.abs(w.freq - target) / target;
      // 量到的开销打印出来：重装值里的 ISR_COMP 就是按这个校的（换 ISR 写法要重新对）
      console.log(
        `[校准] ${noteName(midi)}: 目标 ${target.toFixed(2)}Hz，实测 ${w.freq.toFixed(2)}Hz，偏差 ${(off * 100).toFixed(2)}%，` +
          `半周期 ${w.meanHalfCycles.toFixed(1)} 周期（理想 ${Math.round(CLOCK / 24 / target)}）`,
      );
      expect(w.count, `${noteName(midi)} 窗口里该有一串翻转`).toBeGreaterThanOrEqual(10);
      expect(off, `${noteName(midi)} 频率偏差要在 5% 以内`).toBeLessThan(0.05);
    };

    expectNote(60, 300, 900);
    expectNote(72, 1300, 1900);
    expectNote(84, 2300, 2900);

    // 休止段（3.2~3.8s）：不翻转
    const restWin = edges.filter((e) => e.cycle >= Math.round(3200 * cyclesPerMs) && e.cycle < Math.round(3800 * cyclesPerMs));
    expect(restWin.length, '休止段不该有翻转').toBeLessThan(2);

    // 无源蜂鸣器元件自己的估计：唱到 C6 的时候它该报“在响”
    const cs = new CircuitSim();
    cs.load(circuit);
    cs.start(CLOCK);
    const mcuId = circuit.parts.find((p) => p.type === 'stc89c52rc')!.id;
    const mcu = new MCS51(
      {
        readPort: (port, cycle) => cs.readMcuPort(mcuId, port, cycle),
        writePort: (port, latch, cycle) => cs.onMcuPortWrite(mcuId, port, latch, cycle),
      },
      { clockHz: CLOCK, xramSize: 0, iramSize: 256 },
    );
    mcu.loadHex(res.hex!);
    mcu.reset();
    mcu.step();
    const midC6 = Math.round(2500 * cyclesPerMs);
    while (mcu.cycles < midC6) mcu.step();
    const view = cs.getStates()[bz.id]?.view as { on?: boolean; frequency?: number } | undefined;
    expect(view?.on, '唱到 C6 时无源蜂鸣器该报“在响”').toBe(true);
    if (typeof view?.frequency === 'number') {
      const off = Math.abs(view.frequency - noteFreq(84)) / noteFreq(84);
      console.log(`[校准] 蜂鸣器元件自估频率 ${view.frequency}Hz（目标 1046.50Hz，偏差 ${(off * 100).toFixed(1)}%）`);
      expect(off, '元件自估频率也在 8% 内（40ms 窗估计本身的分辨率）').toBeLessThan(0.08);
    }
  }, 180000);
});
