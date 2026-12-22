/**
 * 蜂鸣器作曲（buzzer-song）：钢琴卷帘上写曲子 → 试听（WebAudio 方波，同仿真的无源蜂鸣器音色）→
 * 一键生成 STC89C52 的 C 代码放进程序（同一套写法、同一个引脚 P3.5）。
 * 面板骨架（玻璃大窗、标题、Esc 关闭）由 HomePanelHost 管，这里只管里面的内容。
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type DragEvent as RDragEvent, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { buzzerSynth, getAudioContext, unlockAudio } from '../../audio';
import { setSource, triggerDownload } from '../../actions';
import { appStore, askConfirm, notify } from '../../store';
import { pushCircuitHistory } from '../../circuitHistory';
import { sim } from '../../sim/client';
import { recordLearn } from '../../home/learnEvents';
import { holdIdle, releaseIdle } from '../../home/shared';
import type { HomePanelProps } from '../../home/panels';
import {
  BPM_MAX,
  BPM_MIN,
  GRID_LEN_OPTIONS,
  PITCH_MAX,
  PITCH_MIN,
  buildBuzzerCircuit,
  cellMs,
  generateCode,
  hasPassiveBuzzer,
  noteCount,
  noteFreq,
  noteName,
  normalizeNotes,
  parseSongFile,
  songToFile,
  songToTable,
  type Song,
  type SongNote,
} from './core';
import { EXAMPLE_SONGS } from './examples';
import { loadShelf, saveShelf, seedShelf, uniqueNewSong, type SongShelf } from './storage';
import './buzzer-song.css';

/** 试听时喂给 buzzerSynth 的声音编号（跟仿真蜂鸣器同一个合成器、同一种方波音色） */
const VOICE_ID = 'buzzer-song';

interface PreviewEvent {
  /** 距开唱的秒数 */
  at: number;
  /** 这段唱几秒 */
  dur: number;
  midi: number; // -1 = 休止
}

/** 格子行（C6 在最上、C4 在最下） */
const ROW_MIDIS: number[] = [];
for (let m = PITCH_MAX; m >= PITCH_MIN; m -= 1) ROW_MIDIS.push(m);
const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

export default function BuzzerSongPanel({ onClose }: HomePanelProps) {
  // ── 曲库 ──
  const [shelf, setShelf] = useState<SongShelf>(() => loadShelf());
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    setShelf((prev) => {
      if (prev.songs.length > 0) return prev;
      return seedShelf(prev, EXAMPLE_SONGS[0].make).shelf; // 空曲库送一首例曲当起点
    });
  }, []);
  const song = shelf.songs.find((s) => s.id === shelf.currentId) ?? shelf.songs[0] ?? null;

  // ── 界面状态 ──
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playStep, setPlayStep] = useState<number | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const buzzerVolume = useBuzzerVolume();
  const circuit = useAppCircuit();
  const circuitOk = hasPassiveBuzzer(circuit);

  // ── 试听（refs：定时器回调里要读到的最新值） ──
  const playRef = useRef<{ events: PreviewEvent[]; total: number; t0: number; cellSec: number; len: number; applied: number | null } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const volRef = useRef(buzzerVolume);
  volRef.current = buzzerVolume;
  const stepRef = useRef<number | null>(null);

  // ── 编辑拖拽 ──
  const cellsRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ mode: 'place' | 'edit'; step: number; midi: number; lastLen: number } | null>(null);

  // 关面板：停试听、松开待机、编过 ≥8 个音记一笔学习事件
  const maxNotesRef = useRef(0);
  maxNotesRef.current = Math.max(maxNotesRef.current, song ? noteCount(song) : 0);
  useEffect(
    () => () => {
      stopPlayback(timerRef, playRef, stepRef, setPlaying, setPlayStep);
      releaseIdle(VOICE_ID);
      if (maxNotesRef.current >= 8) {
        recordLearn({ t: 'game', id: 'buzzer-song', result: 'done', score: maxNotesRef.current });
      }
    },
    [],
  );

  // ── 改曲子的统一入口：改完就存 ──
  const patchSong = (fn: (s: Song) => Song) => {
    setShelf((prev) => {
      const songs = prev.songs.map((s) => (s.id === prev.currentId ? fn(s) : s));
      const next: SongShelf = { songs, currentId: prev.currentId };
      saveShelf(next);
      return next;
    });
  };

  const table = useMemo(() => (song ? songToTable(song) : []), [song]);

  // ── 编辑器：放音 / 取消 / 拖连音 ──
  const noteAtStart = (s: Song, step: number, midi: number): SongNote | undefined =>
    s.notes.find((n) => n.step === step && n.midi === midi);
  const noteCovering = (s: Song, step: number, midi: number): SongNote | undefined =>
    s.notes.find((n) => n.midi === midi && n.step <= step && step < n.step + n.len);

  const onCellDown = (e: RPointerEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const step = Number(target.dataset.step);
    const midi = Number(target.dataset.midi);
    if (!song || !Number.isInteger(step) || !Number.isInteger(midi)) return;
    unlockAudio();
    const covering = noteCovering(song, step, midi);
    if (covering && covering.step !== step) {
      // 点在连音的中段：整颗取消（点开头那格才是「拖连音」的把手）
      patchSong((s) => ({ ...s, notes: s.notes.filter((n) => !(n.step === covering.step && n.midi === covering.midi)) }));
      return;
    }
    if (covering) {
      dragRef.current = { mode: 'edit', step, midi, lastLen: covering.len };
    } else {
      // 放一颗新音：先挪走时间上重叠的（蜂鸣器一次只能唱一个音）
      dragRef.current = { mode: 'place', step, midi, lastLen: 1 };
      patchSong((s) => ({ ...s, notes: normalizeNotes([{ step, midi, len: 1 }, ...s.notes.filter((n) => !overlaps(n, step, 1))], s.len) }));
    }
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragUp);
    window.addEventListener('pointercancel', onDragUp);
  };

  const stepFromEvent = (e: { clientX: number }): number | null => {
    // cellsRef 挂在第一颗格子上：宽度就是一格，往左是卷帘的起点
    const cell = cellsRef.current;
    if (!cell || !song) return null;
    const rect = cell.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(song.len - 1, Math.floor((e.clientX - rect.left) / rect.width)));
  };

  const onDragMove = (e: PointerEvent): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const step = stepFromEvent(e);
    if (step === null) return;
    const newLen = Math.max(1, step - drag.step + 1);
    if (newLen === drag.lastLen) return;
    drag.lastLen = newLen;
    patchSong((s) => ({
      ...s,
      notes: normalizeNotes(
        s.notes.map((n) => (n.step === drag.step && n.midi === drag.midi ? { ...n, len: newLen } : n)),
        s.len,
      ),
    }));
  };

  const onDragUp = (e: PointerEvent): void => {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragUp);
    window.removeEventListener('pointercancel', onDragUp);
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.mode !== 'edit') return;
    const step = stepFromEvent(e);
    if (step === drag.step) {
      // 原地松手 = 取消这颗音
      patchSong((s) => ({ ...s, notes: s.notes.filter((n) => !(n.step === drag.step && n.midi === drag.midi)) }));
    } else if (step !== null) {
      const newLen = Math.max(1, step - drag.step + 1);
      patchSong((s) => ({
        ...s,
        notes: normalizeNotes(
          s.notes.map((n) => (n.step === drag.step && n.midi === drag.midi ? { ...n, len: newLen } : n)).filter((n) => n.step === drag.step || !overlaps(n, drag.step, newLen)),
          s.len,
        ),
      }));
    }
  };

  // ── 试听 ──
  const startPlay = () => {
    if (!song || playing) return;
    unlockAudio();
    const ctx = getAudioContext();
    if (!ctx) {
      notify('warn', '这台设备开不出声音，试听只能看不能听。');
      return;
    }
    const cellSec = song.bpm / 60;
    const events: PreviewEvent[] = [];
    let beat = 0;
    for (const n of table) {
      events.push({ at: beat * cellSec, dur: n.beat * cellSec, midi: n.midi });
      beat += n.beat;
    }
    const total = beat * cellSec;
    holdIdle(VOICE_ID);
    setPlaying(true);
    playRef.current = { events, total, t0: ctx.currentTime + 0.12, cellSec, len: song.len, applied: null };
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(previewTick, 30);
    previewTick();
  };

  const previewTick = (): void => {
    // 定时器抓的是开唱那一刻的闭包：这里只读 ref 和 setState，不读会过期的界面状态
    const p = playRef.current;
    const ctx = getAudioContext();
    if (!p || !ctx) return;
    const t = ctx.currentTime - p.t0;
    if (t >= p.total) {
      stopPlayback(timerRef, playRef, stepRef, setPlaying, setPlayStep);
      return;
    }
    // 现在唱到哪一段（表里的第几个音）
    let idx = -1;
    for (let i = 0; i < p.events.length; i++) {
      if (t >= p.events[i].at) idx = i;
      else break;
    }
    const ev = idx >= 0 ? p.events[idx] : null;
    const want: number | null = !mutedRef.current && ev && ev.midi >= 0 ? ev.midi : null;
    if (want !== p.applied) {
      p.applied = want;
      if (want === null) buzzerSynth.silence();
      else buzzerSynth.update(new Map([[VOICE_ID, { freq: noteFreq(want), passive: true }]]), volRef.current);
    }
    const step = Math.max(0, Math.min(p.len - 1, Math.floor(t / p.cellSec)));
    if (step !== stepRef.current) {
      stepRef.current = step;
      setPlayStep(step);
    }
  };

  const stopPlay = (): void => {
    stopPlayback(timerRef, playRef, stepRef, setPlaying, setPlayStep);
  };

  // ── 放进我的程序 ──
  const putIntoProgram = () => {
    if (!song) return;
    const st = appStore.get();
    if (!hasPassiveBuzzer(st.project.circuit)) {
      notify('warn', '这段程序要有无源蜂鸣器（接在 P3.5）才会唱。点「连无源蜂鸣器的电路一起载入」把电路摆好。');
      return;
    }
    setSource(generateCode(song));
    appStore.set({ view: 'work' });
    notify('info', `「${song.name}」的程序已经放进代码编辑器了。点「编译并运行」就能听到。`, 'success');
    onClose();
  };

  const loadCircuit = () => {
    const doc = buildBuzzerCircuit();
    const s = appStore.get();
    pushCircuitHistory(s.project.circuit);
    appStore.set({ project: { ...s.project, circuit: doc } });
    if (s.runState !== 'empty') sim.post({ type: 'setCircuit', circuit: doc, clockHz: s.project.clockHz });
    notify('info', '电路摆好了。无源蜂鸣器正极接 VCC、负极接 P3.5，和蜂鸣器例程同一套接法。', 'success');
  };

  const copyCode = () => {
    if (!song) return;
    navigator.clipboard
      .writeText(generateCode(song))
      .then(() => notify('info', '代码已经复制，可以贴到别的实验里。', 'success'))
      .catch(() => notify('warn', '复制没成功。可以用「放进我的程序」把代码放进编辑器再全选复制。'));
  };

  // ── 曲库操作 ──
  const selectSong = (id: string) => {
    setShelf((prev) => {
      const next = { ...prev, currentId: id };
      saveShelf(next);
      return next;
    });
  };

  const addSong = (s: Song) => {
    setShelf((prev) => {
      const next: SongShelf = { songs: [...prev.songs, s].slice(-50), currentId: s.id };
      saveShelf(next);
      return next;
    });
  };

  const newBlank = () => addSong(uniqueNewSong(shelf.songs));
  const addExample = (name: string) => {
    const ex = EXAMPLE_SONGS.find((e) => e.name === name);
    if (ex) addSong(ex.make());
  };

  const deleteSong = () => {
    if (!song) return;
    void askConfirm({
      title: `删除「${song.name}」？`,
      body: '删掉以后这首曲子就找不回来了。',
      okText: '删除',
      cancelText: '先不删',
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      setShelf((prev) => {
        const songs = prev.songs.filter((s) => s.id !== prev.currentId);
        const next: SongShelf =
          songs.length > 0 ? { songs, currentId: songs[0].id } : (() => { const fresh = uniqueNewSong(songs); return { songs: [fresh], currentId: fresh.id }; })();
        saveShelf(next);
        return next;
      });
    });
  };

  // ── 导出 / 导入 ──
  const doExport = () => {
    if (!song) return;
    const safe = song.name.replace(/[\\/:*?"<>|]/g, '_') || '曲子';
    triggerDownload(`${safe}.snccsong.json`, new Blob([songToFile(song)], { type: 'application/json' }));
    setExportOpen(false);
    notify('info', `「${song.name}」已经导出，把文件发给同学就行。`, 'success');
  };

  const importText = (text: string, from: string) => {
    const r = parseSongFile(text);
    if ('error' in r) {
      notify('error', `${from}：${r.error}`);
      return;
    }
    addSong(r.song);
    notify('info', `已经导入「${r.song.name}」（${noteCount(r.song)} 个音）。`, 'success');
  };

  const onImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 同一个文件再选一次也能触发 onChange
    if (!file) return;
    void file.text().then((t) => importText(t, `打开「${file.name}」`));
  };

  const onDrop = (e: RDragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) void file.text().then((t) => importText(t, `打开「${file.name}」`));
  };

  // ── 画格子 ──
  const cells = useMemo(() => {
    if (!song) return null;
    // byStart 和 covered 必须用同一批对象（normalizeNotes 会克隆音符）：
    // 不然「下一格还是不是这颗音」的恒等比较永远不相等，连音的开头会被当成结尾
    const normalized = normalizeNotes(song.notes, song.len);
    const byStart = new Map(normalized.map((n) => [`${n.step}:${n.midi}`, n] as const));
    const covered = new Map<number, SongNote>();
    for (const n of normalized) {
      for (let i = 0; i < n.len; i++) covered.set(n.step + i, n);
    }
    return { byStart, covered };
  }, [song]);

  if (!song || !cells) {
    return (
      <div className="bz-root" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <div className="bz-empty">
          <p>还没有曲子，点一个例曲开始，或新建一首。</p>
          <div className="bz-examples">
            {EXAMPLE_SONGS.map((ex) => (
              <button key={ex.name} type="button" className="btn" onClick={() => addExample(ex.name)}>
                {ex.name}
              </button>
            ))}
            <button type="button" className="btn primary" onClick={newBlank}>
              新建空白曲子
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="bz-root"
      style={{ '--bz-len': song.len, '--bz-cell-w': '44px' } as CSSProperties}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={onDrop}
    >
      <div className="bz-toolbar">
        <div className="bz-trow">
          <select
            className="bz-select"
            value={song.id}
            onChange={(e) => selectSong(e.target.value)}
            aria-label="选一首曲子"
          >
            {shelf.songs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <input
            className="bz-name"
            value={song.name}
            maxLength={30}
            title="改曲子名"
            onChange={(e) => patchSong((s) => ({ ...s, name: e.target.value.slice(0, 30) }))}
            aria-label="曲子名"
          />
          <button type="button" className="btn sm" onClick={newBlank}>
            新建
          </button>
          <button type="button" className="btn sm" onClick={deleteSong}>
            删除
          </button>
          <span className="bz-sep" />
          <span className="bz-dim">例曲：</span>
          {EXAMPLE_SONGS.map((ex) => (
            <button key={ex.name} type="button" className="btn sm" title={`把「${ex.name}」加进我的曲库`} onClick={() => addExample(ex.name)}>
              {ex.name}
            </button>
          ))}
        </div>
        <div className="bz-trow">
          {playing ? (
            <button type="button" className="btn primary bz-playbtn" onClick={stopPlay}>
              停止
            </button>
          ) : (
            <button type="button" className="btn primary bz-playbtn" onClick={startPlay}>
              试听
            </button>
          )}
          <label className="bz-check">
            <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} />
            静音
          </label>
          <label className="bz-speed">
            <span className="bz-dim">速度</span>
            <input
              type="range"
              min={BPM_MIN}
              max={BPM_MAX}
              step={2}
              value={song.bpm}
              onChange={(e) => patchSong((s) => ({ ...s, bpm: Number(e.target.value) }))}
              aria-label={`速度：${song.bpm} 拍每分`}
            />
            <b>{song.bpm}</b>
            <span className="bz-dim">拍/分（一格 {cellMs(song.bpm)} 毫秒）</span>
          </label>
          <label className="bz-len">
            <span className="bz-dim">格数</span>
            <select
              value={song.len}
              onChange={(e) => patchSong((s) => ({ ...s, len: Number(e.target.value), notes: normalizeNotes(s.notes, Number(e.target.value)) }))}
              aria-label="总格数"
            >
              {GRID_LEN_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="bz-sep" />
          <button type="button" className="btn sm bz-exportbtn" onClick={() => setExportOpen(true)}>
            导出
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => document.getElementById('bz-import-input')?.click()}
          >
            导入
          </button>
          <input id="bz-import-input" type="file" accept=".json,.snccsong.json" onChange={onImportFile} hidden />
        </div>
      </div>

      <div className="bz-roll">
        <div className="bz-keys">
          {ROW_MIDIS.map((m) => (
            <div key={m} className={`bz-key${BLACK_SEMITONES.has(m % 12) ? ' bz-black' : ''}`}>
              <span className="bz-key-name">{noteName(m)}</span>
              <span className="bz-key-freq">{noteFreq(m).toFixed(1)}</span>
            </div>
          ))}
        </div>
        <div className="bz-scroll">
          <div className="bz-head">
            {Array.from({ length: song.len }, (_, i) => (
              <div key={i} className={`bz-head-cell${playStep === i ? ' bz-play' : ''}${i % 4 === 0 ? ' bz-tick' : ''}`}>
                {i % 4 === 0 ? i + 1 : ''}
              </div>
            ))}
          </div>
          <div className="bz-body">
            {ROW_MIDIS.map((m, ri) => (
              <div key={m} className={`bz-row${BLACK_SEMITONES.has(m % 12) ? ' bz-black' : ''}`}>
                {Array.from({ length: song.len }, (_, i) => {
                  const startNote = cells.byStart.get(`${i}:${m}`);
                  const covering = startNote ?? (cells.covered.get(i)?.midi === m ? cells.covered.get(i) : undefined);
                  const isEnd = covering ? cells.covered.get(i + 1) !== covering : false;
                  const isPlay = playStep === i;
                  return (
                    <div
                      key={i}
                      // 拖拽换算格子位置用第一颗格子的几何（宽度正好一格；行本身会被容器拉宽，不能用）
                      ref={ri === 0 && i === 0 ? cellsRef : undefined}
                      data-step={i}
                      data-midi={m}
                      className={`bz-cell${covering ? ' bz-on' : ''}${startNote ? ' bz-start' : ''}${isEnd ? ' bz-end' : ''}${isPlay ? ' bz-play' : ''}${i % 4 === 0 ? ' bz-tick' : ''}`}
                      title={noteName(m) ?? ''}
                      onPointerDown={onCellDown}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bz-foot">
        <div className="bz-actions">
          <button type="button" className="btn primary" onClick={putIntoProgram} title={circuitOk ? '生成 C 代码写进编辑器，并切到工作台' : '现在的电路里没有无源蜂鸣器，先载入电路'}>
            放进我的程序
          </button>
          <button type="button" className="btn" onClick={copyCode}>
            复制代码
          </button>
        </div>
        <div className={`bz-circuit-hint${circuitOk ? '' : ' bz-warn'}`}>
          {circuitOk ? (
            <span>电路里有无源蜂鸣器（接 P3.5），程序放进去就能唱。</span>
          ) : (
            <>
              <span>这段程序要有无源蜂鸣器（接在 P3.5）才唱得出来，现在的电路里没有。</span>
              <button type="button" className="btn sm" onClick={loadCircuit}>
                连无源蜂鸣器的电路一起载入
              </button>
            </>
          )}
        </div>
        <div className="bz-dim bz-tips">点格子放音，再点一下取消。按住往右拖出连音。同学发来的 .snccsong.json 拖进面板也能导入。</div>
      </div>

      {exportOpen &&
        createPortal(
          <div className="bz-modal-layer" onClick={() => setExportOpen(false)}>
            <div className="bz-modal" onClick={(e) => e.stopPropagation()}>
              <h3>导出曲子</h3>
              <p className="bz-modal-line">
                「{song.name}」· {song.bpm} 拍/分 · {noteCount(song)} 个音 · {song.len} 格
              </p>
              <p className="bz-dim">导出成 .snccsong.json 文件发给同学。同学在「蜂鸣器作曲」里点导入，或把文件拖进面板，就能打开。</p>
              <div className="bz-modal-btns">
                <button type="button" className="btn primary" onClick={doExport}>
                  导出文件
                </button>
                <button type="button" className="btn" onClick={() => setExportOpen(false)}>
                  取消
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

// ───────────── 小工具 ─────────────

/** 两颗音在时间上叠不叠（蜂鸣器一次只能唱一个音，叠了的先挪走） */
function overlaps(n: SongNote, step: number, len: number): boolean {
  return n.step < step + len && step < n.step + n.len;
}

function stopPlayback(
  timerRef: { current: ReturnType<typeof setInterval> | null },
  playRef: { current: { applied: number | null } | null },
  stepRef: { current: number | null },
  setPlaying: (v: boolean) => void,
  setPlayStep: (v: number | null) => void,
): void {
  if (timerRef.current) {
    clearInterval(timerRef.current);
    timerRef.current = null;
  }
  if (playRef.current) {
    playRef.current = null;
    buzzerSynth.silence();
  }
  stepRef.current = null;
  setPlaying(false);
  setPlayStep(null);
}

/** 蜂鸣器音量设置（试听的音量跟它走） */
function useBuzzerVolume(): number {
  const [v, setV] = useState(() => appStore.get().settings.buzzerVolume);
  useEffect(() => appStore.subscribe(() => setV(appStore.get().settings.buzzerVolume)), []);
  return v;
}

function useAppCircuit(): ReturnType<typeof appStore.get>['project']['circuit'] {
  const [c, setC] = useState(() => appStore.get().project.circuit);
  useEffect(() => appStore.subscribe(() => setC(appStore.get().project.circuit)), []);
  return c;
}
