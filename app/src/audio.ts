/**
 * 声音，三样东西共用一个 AudioContext：
 *  1) 内置的生成式“专注音乐”：柔和的和弦铺底 + 零星的铃音，可叠雨声 / 溪流。不用下载、离线可用、不涉版权。
 *  2) 本地歌单：选电脑里的音乐文件夹，用 <audio> 放自己的歌。
 *  3) 仿真里蜂鸣器的声音。
 * 浏览器规定要用户先点过页面才出声，所以第一次点击时调一下 unlockAudio()。
 */

export type Preset = 'calm' | 'focus' | 'rainy' | 'stream';

export const PRESETS: Array<{ id: Preset; name: string; desc: string }> = [
  { id: 'calm', name: '静心', desc: '只有和弦铺底，最安静' },
  { id: 'focus', name: '思考', desc: '和弦 + 零星铃音' },
  { id: 'rainy', name: '雨夜', desc: '雨声 + 和弦' },
  { id: 'stream', name: '溪边', desc: '溪流 + 铃音' },
];

const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

// 和弦进行：C 大调的七和弦，铺在低音区
const CHORDS: number[][] = [
  [48, 55, 59, 64], // Cmaj7
  [45, 52, 57, 60], // Am7
  [41, 48, 53, 57], // Fmaj7
  [43, 50, 55, 59], // G
  [45, 52, 57, 64], // Am7（换个排列）
  [48, 55, 60, 64], // C
];
// C 大调五声音阶，铃音从这里挑（怎么挑都不难听）
const SCALE = [72, 74, 76, 79, 81, 84, 86, 88];

let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** 第一次点击页面时调一下，之后才能出声 */
export function unlockAudio(): void {
  const c = getAudioContext();
  if (c && c.state === 'suspended') void c.resume();
}

function noiseBuffer(c: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function reverbImpulse(c: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

// ───────────────── 生成式专注音乐 ─────────────────

class FocusMusic {
  private master: GainNode | null = null;
  private dry: GainNode | null = null;
  private wet: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private ambBus: GainNode | null = null;
  private ambNodes: AudioNode[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private chordIndex = 0;
  private nextChordAt = 0;
  private nextBellAt = 0;
  private nextDropAt = 0;
  private preset: Preset = 'focus';
  private volume = 0.5;
  playing = false;

  private build(c: AudioContext): void {
    const master = c.createGain();
    master.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    master.connect(comp).connect(c.destination);

    const dry = c.createGain();
    dry.gain.value = 0.55;
    dry.connect(master);
    const conv = c.createConvolver();
    conv.buffer = reverbImpulse(c, 4.5, 2.6);
    const wet = c.createGain();
    wet.gain.value = 0.5;
    wet.connect(conv).connect(master);

    const padFilter = c.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 900;
    padFilter.Q.value = 0.4;
    padFilter.connect(dry);
    padFilter.connect(wet);
    // 截止频率慢慢呼吸
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 220;
    lfo.connect(lfoGain).connect(padFilter.frequency);
    lfo.start();

    const ambBus = c.createGain();
    ambBus.gain.value = 0;
    ambBus.connect(dry);
    ambBus.connect(wet);

    this.master = master;
    this.dry = dry;
    this.wet = wet;
    this.padFilter = padFilter;
    this.ambBus = ambBus;
  }

  private padVoice(freq: number, at: number, dur: number, level: number): void {
    const c = ctx!;
    const g = c.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + 3.5);
    g.gain.setValueAtTime(level, at + dur - 4);
    g.gain.linearRampToValueAtTime(0, at + dur);
    const o1 = c.createOscillator();
    o1.type = 'sine';
    o1.frequency.value = freq;
    o1.detune.value = -5;
    const o2 = c.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * 2;
    o2.detune.value = 7;
    const g2 = c.createGain();
    g2.gain.value = 0.12;
    o1.connect(g);
    o2.connect(g2).connect(g);
    g.connect(this.padFilter!);
    o1.start(at);
    o2.start(at);
    o1.stop(at + dur + 0.2);
    o2.stop(at + dur + 0.2);
  }

  private bell(freq: number, at: number, level: number): void {
    const c = ctx!;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 3.2);
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const o2 = c.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq * 2.01;
    const g2 = c.createGain();
    g2.gain.value = 0.22;
    const pan = c.createStereoPanner();
    pan.pan.value = Math.random() * 1.4 - 0.7;
    const dryTap = c.createGain();
    dryTap.gain.value = 0.35;
    o.connect(g);
    o2.connect(g2).connect(g);
    g.connect(pan);
    pan.connect(this.wet!);
    pan.connect(dryTap).connect(this.dry!);
    o.start(at);
    o2.start(at);
    o.stop(at + 3.4);
    o2.stop(at + 3.4);
  }

  private chordDuration(): number {
    return this.preset === 'calm' ? 14 : 11;
  }

  private bellEvery(): [number, number] | null {
    if (this.preset === 'calm' || this.preset === 'rainy') return null;
    if (this.preset === 'stream') return [2, 5];
    return [3.5, 8];
  }

  private scheduleChord(at: number): void {
    const chord = CHORDS[this.chordIndex % CHORDS.length];
    this.chordIndex += 1;
    chord.forEach((m, i) => this.padVoice(midi(m), at, this.chordDuration() + 2, i === 0 ? 0.11 : 0.085));
  }

  private startAmbience(): void {
    this.stopAmbience();
    if (!this.ambBus || !ctx) return;
    const c = ctx;
    if (this.preset === 'rainy') {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer(c, 3);
      src.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 0.5;
      const g = c.createGain();
      g.gain.value = 0.16;
      src.connect(bp).connect(g).connect(this.ambBus);
      src.start();
      this.ambNodes = [src, bp, g];
      this.nextDropAt = c.currentTime + 0.3;
    } else if (this.preset === 'stream') {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer(c, 3);
      src.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 720;
      bp.Q.value = 0.9;
      const g = c.createGain();
      g.gain.value = 0.2;
      const lfo = c.createOscillator();
      lfo.frequency.value = 0.27;
      const lg = c.createGain();
      lg.gain.value = 0.06;
      lfo.connect(lg).connect(g.gain);
      src.connect(bp).connect(g).connect(this.ambBus);
      src.start();
      lfo.start();
      this.ambNodes = [src, bp, g, lfo];
    }
    this.ambBus.gain.setTargetAtTime(this.ambNodes.length ? 1 : 0, c.currentTime, 1.5);
  }

  private stopAmbience(): void {
    for (const n of this.ambNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        // 不是声源节点
      }
      n.disconnect();
    }
    this.ambNodes = [];
  }

  /** 雨滴：一小段带通噪声 */
  private drop(at: number): void {
    const c = ctx!;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer(c, 0.08);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2200 + Math.random() * 4500;
    bp.Q.value = 6;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.05 + Math.random() * 0.05, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
    src.connect(bp).connect(g).connect(this.ambBus!);
    src.start(at);
    src.stop(at + 0.1);
  }

  private tick = (): void => {
    if (!this.playing || !ctx) return;
    const t = ctx.currentTime;
    if (t + 0.6 >= this.nextChordAt) {
      this.scheduleChord(this.nextChordAt);
      this.nextChordAt += this.chordDuration();
    }
    const range = this.bellEvery();
    if (range) {
      while (this.nextBellAt < t + 0.6) {
        if (this.nextBellAt >= t - 0.05) this.bell(midi(SCALE[Math.floor(Math.random() * SCALE.length)]), this.nextBellAt, 0.07);
        this.nextBellAt += range[0] + Math.random() * (range[1] - range[0]);
      }
    }
    if (this.preset === 'rainy') {
      while (this.nextDropAt < t + 0.3) {
        this.drop(this.nextDropAt);
        this.nextDropAt += 0.12 + Math.random() * 0.5;
      }
    }
  };

  start(preset: Preset, volume: number): void {
    const c = getAudioContext();
    if (!c) return;
    const changed = !this.playing || preset !== this.preset;
    this.preset = preset;
    this.volume = volume;
    if (!this.master) this.build(c);
    if (changed) {
      const t = c.currentTime;
      this.nextChordAt = t + 0.05;
      this.nextBellAt = t + 2;
      this.startAmbience();
    }
    this.playing = true;
    this.master!.gain.cancelScheduledValues(c.currentTime);
    this.master!.gain.setTargetAtTime(volume * 0.9, c.currentTime, 0.6);
    if (!this.timer) this.timer = setInterval(this.tick, 250);
    this.tick();
  }

  stop(): void {
    if (!this.playing || !ctx || !this.master) return;
    this.playing = false;
    this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.5);
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // 声音淡出之后再把环境声停掉
    setTimeout(() => {
      if (!this.playing) this.stopAmbience();
    }, 2500);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.playing && ctx && this.master) this.master.gain.setTargetAtTime(volume * 0.9, ctx.currentTime, 0.15);
  }

  /** 换风格：环境声和铃音节奏跟着变 */
  setPreset(preset: Preset): void {
    if (preset === this.preset) return;
    this.preset = preset;
    if (this.playing) this.startAmbience();
  }
}

export const focusMusic = new FocusMusic();

// ───────────────── 本地歌单 ─────────────────

export interface TrackInfo {
  name: string;
}

class LocalPlaylist {
  private audio = new Audio();
  private urls: string[] = [];
  tracks: TrackInfo[] = [];
  index = 0;
  shuffle = false;
  playing = false;
  private listeners = new Set<() => void>();

  constructor() {
    this.audio.addEventListener('ended', () => this.next(true));
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }

  private emit(): void {
    this.listeners.forEach((l) => l());
  }

  get current(): TrackInfo | null {
    return this.tracks[this.index] ?? null;
  }

  setFiles(files: File[]): void {
    for (const u of this.urls) URL.revokeObjectURL(u);
    const audio = files.filter((f) => /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i.test(f.name));
    this.urls = audio.map((f) => URL.createObjectURL(f));
    this.tracks = audio.map((f) => ({ name: f.name.replace(/\.[^.]+$/, '') }));
    this.index = 0;
    this.emit();
    if (this.tracks.length) this.playIndex(0);
  }

  private playIndex(i: number): void {
    if (!this.tracks.length) return;
    this.index = ((i % this.tracks.length) + this.tracks.length) % this.tracks.length;
    this.audio.src = this.urls[this.index];
    void this.audio.play().then(() => {
      this.playing = true;
      this.emit();
    }).catch(() => {
      this.playing = false;
      this.emit();
    });
  }

  play(): void {
    if (!this.tracks.length) return;
    if (this.audio.src) {
      void this.audio.play().then(() => {
        this.playing = true;
        this.emit();
      });
    } else this.playIndex(this.index);
  }

  pause(): void {
    this.audio.pause();
    this.playing = false;
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  next(auto = false): void {
    if (!this.tracks.length) return;
    if (auto && !this.shuffle && this.index === this.tracks.length - 1) {
      this.playIndex(0);
      return;
    }
    this.playIndex(this.shuffle ? Math.floor(Math.random() * this.tracks.length) : this.index + 1);
  }

  prev(): void {
    this.playIndex(this.index - 1);
  }

  setVolume(v: number): void {
    this.audio.volume = Math.max(0, Math.min(1, v));
  }
}

export const localPlaylist = new LocalPlaylist();

// ───────────────── 仿真蜂鸣器 ─────────────────

interface BuzzVoice {
  osc: OscillatorNode;
  gain: GainNode;
}

class BuzzerSynth {
  private voices = new Map<string, BuzzVoice>();

  /** 每帧调一次：把当前响着的蜂鸣器报进来（id → 频率；不响就不传） */
  update(active: Map<string, { freq: number; passive: boolean }>, volume: number): void {
    if (!active.size && !this.voices.size) return;
    const c = getAudioContext();
    if (!c) return;
    for (const [id, v] of this.voices) {
      if (!active.has(id)) {
        v.gain.gain.setTargetAtTime(0, c.currentTime, 0.01);
        v.osc.stop(c.currentTime + 0.05);
        this.voices.delete(id);
      } else {
        const a = active.get(id)!;
        v.osc.frequency.setTargetAtTime(a.freq, c.currentTime, 0.005);
        v.osc.type = a.passive ? 'square' : 'triangle';
      }
    }
    for (const [id, a] of active) {
      if (this.voices.has(id)) continue;
      const osc = c.createOscillator();
      osc.type = a.passive ? 'square' : 'triangle';
      osc.frequency.value = Math.max(20, Math.min(8000, a.freq));
      const gain = c.createGain();
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(0.035 * volume, c.currentTime, 0.01);
      osc.connect(gain).connect(c.destination);
      osc.start();
      this.voices.set(id, { osc, gain });
    }
  }

  silence(): void {
    const empty = new Map<string, { freq: number; passive: boolean }>();
    this.update(empty, 0);
  }
}

export const buzzerSynth = new BuzzerSynth();
