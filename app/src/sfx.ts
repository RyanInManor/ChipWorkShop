/**
 * 操作音效（S1）：编译、烧录、放元件、答对题……这些动作的短提示音。
 * 全部用 WebAudio 现场合成（振荡器 + 包络），不下载、不放音频文件：断网可用、体积为零、没有版权问题。
 *
 * ─── 和音乐的关系（重要）───
 * 音效走自己的一条道：自己 new 的 AudioContext → 自己的总音量（masterGain）→ destination。
 * 音乐（player 的 <audio> 元件、audio.ts 的 focusMusic）和蜂鸣器（buzzerSynth）各有各的通道，
 * 这里不暂停、不压低、不改 src、不改它们的音量，也 import 不到它们——两边互不影响。
 *
 * ─── 音效清单（名字 · 用在哪 · 听感 · 波形/音高 · 时长）───
 * success 成功   编译通过、烧录完成、保存成功、打开实验/载入例程  三个音轻轻上行（C5→E5→G5，正弦）      0.50s
 * error  失败    编译没通过、烧录失败、保存/打开失败、程序跑飞    两个音下行（E4→C4，三角波，低而软）    0.46s
 * warn   提醒    黄色提醒（没代码就编译、没选串口、仿真告警）      一个音往上轻轻弯一下（A4→B4，正弦）    0.30s
 * power-cycle 等待上电  烧录面板出现「请给板子断电再上电」        两声轻叮（C6，正弦，隔 0.4s）          0.82s
 * add    放元件  元件拖进画布 / 复制元件 / 撤销了一个删除          短「pop」往上（520→700Hz，正弦）       0.10s
 * remove 删元件  删除元件 / 撤销了一个添加                         短音往下（600→420Hz，正弦）            0.11s
 * wire-add   连线  引脚拖到引脚连上 / 撤销了一个删线              比 add 略高的上扬（740→920Hz，正弦）  0.09s
 * wire-remove 删线 删除导线 / 撤销了一根线                        下行（660→480Hz，正弦）                0.09s
 * run    开始运行  点运行 / F5，程序开始跑                        两声小上行（A4→E5，正弦）              0.23s
 * pause  暂停/停  点暂停、程序正常跑完停下                        一个较低的音往下弯一点（G4→F#4，正弦） 0.18s
 * break  断点     程序停在断点上                                  清脆的「叮」（E6 + 一点倍音，正弦）    0.40s
 * quiz-ok    答对  每日一题答对                                    三音小琶音上行（E5→G5→C6，正弦）       0.40s
 * quiz-no    答错  每日一题答错                                    两声很低的软音（三角波，≈220Hz）       0.34s
 * quiz-next  换一题 每日一题「换一题」                             极短的 tick（880Hz，正弦）             0.08s
 * enter  进工作台 启动页点「进入仿真平台」                         很轻的一声暖音（C4+G4，正弦）           0.50s
 * tidy   整理完成 「帮我整理」做完                         两个音轻轻落下（G5→C5，正弦）          0.25s
 * step   单步      调试时走一步                            一声很小的嗒（520→380Hz，三角波）      0.06s
 * reset  复位      点复位                                  和开始运行相反的两个音（E5→A4，正弦）  0.21s
 * flash-start 开始烧录 点了烧录、还没出结果                 一声缓缓上扬（300→900Hz，正弦）        0.40s
 * update 发现新版本 检查到有更新                           两声门铃（D6→A5，正弦）                0.33s
 * sent   作业发出  发出任务卡 / 交作业                       三个很快的上行音（G5→B5→D6，正弦）     0.26s
 * skin   换皮肤    切换皮肤或主题                          一个平音接一个上扬（C5、G5→A5，正弦）  0.19s
 * quiz-streak 连对 每日一题连对 3 题起，答对后多响一声      一声更大的上行（E5→E6 上滑，正弦）     0.44s
 * 听感规矩：最长 0.82s（≤1.5s）、从静音起、收在静音、峰值在音量开满时也不削波（≤ -3 dBFS，实测见 work/S1/sfx）。
 *
 * ─── 触发的三条路 ───
 * 1) notify() 带 cue 名，或按 kind 默认（error→error、warn→warn；info 不响，除非文本前缀命中——
 *    只有三条：'已保存到'→success、'打开了实验'→success、'停在断点'→break，都是 S1 改不到的文件里的提示）。
 *    0.4.5 加的：整理完成（tidy/ui.ts）、发现新版本（update/updateStore.ts）、作业发出（tasks/actions.ts）走这条。
 * 2) 订阅 appStore 自己推：电路元件/导线增减（撤销重做也走这条）、runState 变化（开始运行/暂停）、进工作台。
 * 3) 组件直接调 play()：烧录面板的失败卡 / 等待上电卡（BottomPanel.tsx）、每日一题（DailyPanel.tsx）。
 *    0.4.5 加的：复位/单步/开始烧录（actions.ts）、换皮肤（TopBar.tsx 的主题、skins/SkinPicker.tsx）、连对（DailyPanel.tsx）。
 *
 * ─── 限制 ───
 * 同一个音 120ms 内不重复触发；同时最多 6 个声音；「操作音效」开关关掉后 play() 什么都不建；
 * 自动播放限制：首次 pointerdown/keydown 时才建 AudioContext 并 resume，没解锁时静默跳过，不弹任何提示。
 */
import { appStore, type Notice, type Project, type RunState, type SfxCue, type View } from './store';

/* ───────────────── 音效定义 ───────────────── */

/** 一个声音=一个振荡器：波形、起始/结束频率（f0=f1 就不变调）、进入时刻、时长、峰值音量（0~1） */
export interface VoiceSpec {
  wave: 'sine' | 'triangle';
  f0: number;
  f1: number;
  at: number;
  dur: number;
  peak: number;
}

export interface CueSpec {
  voices: VoiceSpec[];
  /** 整个音效的长度（秒），= 最晚的 at+dur */
  end: number;
}

const v = (wave: VoiceSpec['wave'], f0: number, f1: number, at: number, dur: number, peak: number): VoiceSpec => ({
  wave,
  f0,
  f1,
  at,
  dur,
  peak,
});

const CUES: Record<SfxCue, CueSpec> = {
  // 成功：C5 → E5 → G5 三个正弦轻轻上行
  success: {
    voices: [v('sine', 523.25, 523.25, 0, 0.3, 0.26), v('sine', 659.25, 659.25, 0.1, 0.28, 0.26), v('sine', 783.99, 783.99, 0.2, 0.3, 0.28)],
    end: 0.5,
  },
  // 失败：E4 → C4 两个三角波下行，低而软
  error: { voices: [v('triangle', 329.63, 329.63, 0, 0.2, 0.3), v('triangle', 261.63, 261.63, 0.16, 0.3, 0.3)], end: 0.46 },
  // 提醒：A4 往上弯到 B4
  warn: { voices: [v('sine', 440, 493.88, 0, 0.3, 0.32)], end: 0.3 },
  // 等待上电：C6 两声轻叮
  'power-cycle': { voices: [v('sine', 1046.5, 1046.5, 0, 0.38, 0.26), v('sine', 1046.5, 1046.5, 0.4, 0.42, 0.26)], end: 0.82 },
  add: { voices: [v('sine', 520, 700, 0, 0.1, 0.3)], end: 0.1 },
  remove: { voices: [v('sine', 600, 420, 0, 0.11, 0.26)], end: 0.11 },
  'wire-add': { voices: [v('sine', 740, 920, 0, 0.09, 0.26)], end: 0.09 },
  'wire-remove': { voices: [v('sine', 660, 480, 0, 0.09, 0.22)], end: 0.09 },
  run: { voices: [v('sine', 440, 440, 0, 0.1, 0.24), v('sine', 659.25, 659.25, 0.07, 0.16, 0.28)], end: 0.23 },
  pause: { voices: [v('sine', 392, 369.99, 0, 0.18, 0.26)], end: 0.18 },
  // 断点：E6 为主音 + 八度倍音一点，「叮」
  break: { voices: [v('sine', 1318.51, 1318.51, 0, 0.4, 0.3), v('sine', 2637.02, 2637.02, 0, 0.18, 0.08)], end: 0.4 },
  'quiz-ok': {
    voices: [v('sine', 659.25, 659.25, 0, 0.14, 0.26), v('sine', 783.99, 783.99, 0.09, 0.16, 0.26), v('sine', 1046.5, 1046.5, 0.18, 0.22, 0.28)],
    end: 0.4,
  },
  'quiz-no': { voices: [v('triangle', 240, 210, 0, 0.12, 0.26), v('triangle', 220, 190, 0.16, 0.18, 0.26)], end: 0.34 },
  'quiz-next': { voices: [v('sine', 880, 880, 0, 0.08, 0.2)], end: 0.08 },
  enter: { voices: [v('sine', 261.63, 261.63, 0, 0.5, 0.2), v('sine', 392, 392, 0.02, 0.44, 0.14)], end: 0.5 },
  // ── 0.4.5 新增（Q61）。现有 15 个的音色一个都没动 ──
  // 整理完成：G5 → C5 两个音轻轻落下，东西归位的感觉
  tidy: { voices: [v('sine', 783.99, 783.99, 0, 0.1, 0.24), v('sine', 523.25, 523.25, 0.09, 0.16, 0.26)], end: 0.25 },
  // 单步：一声很小的嗒（三角波往下小滑），像秒针走一格
  step: { voices: [v('triangle', 520, 380, 0, 0.06, 0.22)], end: 0.06 },
  // 复位：和「开始运行」相反的两个音（E5 → A4），回到开头
  reset: { voices: [v('sine', 659.25, 659.25, 0, 0.08, 0.22), v('sine', 440, 440, 0.07, 0.14, 0.24)], end: 0.21 },
  // 开始烧录：一声缓缓上扬（300 → 900Hz），像点火。响了以后成功/失败各响各的，不挡
  'flash-start': { voices: [v('sine', 300, 900, 0, 0.4, 0.26)], end: 0.4 },
  // 发现新版本：门铃一样的两声（D6 → A5）
  update: { voices: [v('sine', 1174.66, 1174.66, 0, 0.14, 0.24), v('sine', 880, 880, 0.13, 0.2, 0.24)], end: 0.33 },
  // 作业发出：三个很快的上行音（G5 → B5 → D6），寄出去的感觉
  sent: {
    voices: [v('sine', 783.99, 783.99, 0, 0.08, 0.22), v('sine', 987.77, 987.77, 0.07, 0.08, 0.22), v('sine', 1174.66, 1174.66, 0.14, 0.12, 0.24)],
    end: 0.26,
  },
  // 换皮肤：一个平音接一个上扬（C5、G5 → A5），轻快的一翻
  skin: { voices: [v('sine', 523.25, 523.25, 0, 0.07, 0.22), v('sine', 783.99, 880, 0.06, 0.13, 0.24)], end: 0.19 },
  // 连对：比「答对」更大的一声（E5 → E6 上滑，底下垫一个 C5 三角波）。
  // 声音本体从 0.18s 才进，让「答对」先响完前两个音——连对是在答对之后多响的一个
  'quiz-streak': { voices: [v('sine', 659.25, 1318.51, 0.18, 0.26, 0.3), v('triangle', 523.25, 523.25, 0.18, 0.24, 0.14)], end: 0.44 },
};

/** 试听按钮和帮助用的清单：名字 + 给学生的一句话 */
export const CUE_INFO: Array<{ id: SfxCue; name: string; desc: string }> = [
  { id: 'success', name: '成功', desc: '编译通过、烧录完成、保存成功' },
  { id: 'error', name: '失败', desc: '编译没通过、烧录没成功、保存失败' },
  { id: 'warn', name: '提醒', desc: '黄色提醒，比如还没写代码就点编译' },
  { id: 'add', name: '放元件', desc: '元件放进电路、复制元件' },
  { id: 'remove', name: '删元件', desc: '删除元件' },
  { id: 'wire-add', name: '连线', desc: '引脚连上一根导线' },
  { id: 'wire-remove', name: '删线', desc: '删除导线' },
  { id: 'tidy', name: '整理完成', desc: '「帮我整理」把电路理整齐了' },
  { id: 'run', name: '开始运行', desc: '程序开始跑' },
  { id: 'step', name: '单步', desc: '调试时走一步' },
  { id: 'pause', name: '暂停', desc: '暂停，或程序跑完停下' },
  { id: 'reset', name: '复位', desc: '程序回到开头' },
  { id: 'break', name: '断点', desc: '程序停在断点上' },
  { id: 'flash-start', name: '开始烧录', desc: '点了烧录，正在给板子写程序' },
  { id: 'power-cycle', name: '等待上电', desc: '该给板子断电再上电了' },
  { id: 'quiz-ok', name: '答对', desc: '每日一题答对了' },
  { id: 'quiz-streak', name: '连对', desc: '每日一题连对 3 题，答对之后多响一声' },
  { id: 'quiz-no', name: '答错', desc: '每日一题答错了' },
  { id: 'quiz-next', name: '换一题', desc: '每日一题换一题' },
  { id: 'update', name: '发现新版本', desc: '软件有新版本了' },
  { id: 'sent', name: '作业发出', desc: '任务卡发出去了，或者作业交上去了' },
  { id: 'skin', name: '换皮肤', desc: '换了皮肤或者主题' },
  { id: 'enter', name: '进工作台', desc: '从启动页进入仿真平台' },
];

/* ───────────────── 纯决策部分（不碰 WebAudio，测试直接测这里） ───────────────── */

const THROTTLE_MS = 120;
const MAX_CONCURRENT = 6;

/** 限流和并发计数的状态（play 里写，测试里可以自己造一份传给 gateCue） */
export interface GateState {
  last: Map<SfxCue, number>;
  active: number;
}

export const gateState: GateState = { last: new Map(), active: 0 };

/** 该不该出声：开关（preview=试听按钮，绕过开关但不绕过限流）、同一个音 120ms、同时最多 6 个 */
export function gateCue(cue: SfxCue, now: number, enabled: boolean, gate: GateState, opts?: { preview?: boolean }): 'ok' | 'off' | 'throttled' | 'busy' {
  if (!enabled && !opts?.preview) return 'off';
  const last = gate.last.get(cue);
  if (last !== undefined && now - last < THROTTLE_MS) return 'throttled';
  if (gate.active >= MAX_CONCURRENT) return 'busy';
  return 'ok';
}

/** 从电路前后的数量差推出该放哪个音。元件增减优先（删元件会连带删掉它的导线，一次删除只响一声） */
export function circuitDiffCue(before: { parts: number; wires: number }, after: { parts: number; wires: number }): SfxCue | null {
  const dp = after.parts - before.parts;
  const dw = after.wires - before.wires;
  if (dp > 0) return 'add';
  if (dp < 0) return 'remove';
  if (dw > 0) return 'wire-add';
  if (dw < 0) return 'wire-remove';
  return null;
}

/**
 * 每日一题连到第几题该不该多响一声「连对」：连对 3 题起，之后每多对一题都响。
 * 连着数是每日一题面板自己记的（答错清零，关面板重开重新数），这里只管判断。
 */
export function streakCue(streak: number): SfxCue | null {
  return streak >= 3 ? 'quiz-streak' : null;
}

/**
 * 提示条该配什么音：显式 cue > 按 kind > info 里的文本前缀（只认 S1 改不到的文件里的三条提示，
 * 改了措辞就静音，不会误响别的内容）。
 */
export function noticeCue(n: Notice): SfxCue | null {
  if (n.cue) return n.cue;
  if (n.kind === 'error') return 'error';
  if (n.kind === 'warn') return 'warn';
  if (n.text.startsWith('已保存到') || n.text.startsWith('打开了实验')) return 'success';
  if (n.text.startsWith('停在断点')) return 'break';
  return null;
}

/** 按和 WebAudio 完全相同的包络公式离线渲染一个音效（测试量峰值/时长用；不需要 AudioContext） */
export function renderCue(cue: SfxCue, sampleRate = 48000): Float32Array {
  const spec = CUES[cue];
  const n = Math.max(1, Math.ceil(spec.end * sampleRate));
  const out = new Float32Array(n);
  for (const voice of spec.voices) {
    const start = Math.floor(voice.at * sampleRate);
    const total = Math.max(1, Math.floor(voice.dur * sampleRate));
    // 起音：线性从 0 拉到峰值（≤12ms）；收音：指数收到 0.0001——和下面 WebAudio 那段的 ramp 一一对应
    const attN = Math.max(1, Math.min(Math.floor(0.012 * sampleRate), Math.floor(voice.dur * 0.3 * sampleRate)));
    let phase = 0;
    for (let i = 0; i < total; i++) {
      const idx = start + i;
      if (idx >= n) break;
      let env: number;
      if (i < attN) env = (voice.peak * i) / attN;
      else env = voice.peak * Math.pow(0.0001 / voice.peak, (i - attN) / Math.max(1, total - attN));
      phase += (voice.f0 + (voice.f1 - voice.f0) * (i / total)) / sampleRate;
      const wave = voice.wave === 'sine' ? Math.sin(2 * Math.PI * phase) : Math.asin(Math.sin(2 * Math.PI * phase)) * (2 / Math.PI);
      out[idx] += env * wave;
    }
  }
  return out;
}

/* ───────────────── 出声部分（自己的 AudioContext，和音乐完全分开） ───────────────── */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let appliedVolume = -1;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

function currentVolume(): number {
  return clamp01(appStore.get().settings.sfxVolume);
}

function ensureCtx(): AudioContext | null {
  if (ctx) return ctx;
  const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!AC) return null; // Node 下的测试环境没有 WebAudio：什么都不建，静默返回
  try {
    ctx = new AC();
    master = ctx.createGain();
    appliedVolume = currentVolume();
    master.gain.value = appliedVolume;
    master.connect(ctx.destination);
    return ctx;
  } catch {
    ctx = null;
    master = null;
    return null;
  }
}

/** 把一个音效排进自己的 context；context 不在/没解锁就静默跳过（不许报错、不许弹提示） */
export function play(cue: SfxCue, opts?: { preview?: boolean }): void {
  const verdict = gateCue(cue, Date.now(), appStore.get().settings.sfxOn !== false, gateState, opts);
  if (verdict !== 'ok') return;
  const c = ensureCtx();
  if (!c || c.state !== 'running') {
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
    return;
  }
  const spec = CUES[cue];
  const t0 = c.currentTime + 0.01;
  let end = 0;
  try {
    for (const voice of spec.voices) {
      const osc = c.createOscillator();
      osc.type = voice.wave;
      osc.frequency.setValueAtTime(voice.f0, t0 + voice.at);
      if (voice.f1 !== voice.f0) osc.frequency.linearRampToValueAtTime(voice.f1, t0 + voice.at + voice.dur);
      const g = c.createGain();
      const att = Math.min(0.012, voice.dur * 0.3);
      g.gain.setValueAtTime(0, t0 + voice.at);
      g.gain.linearRampToValueAtTime(voice.peak, t0 + voice.at + att);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + voice.at + voice.dur);
      osc.connect(g).connect(master!);
      osc.start(t0 + voice.at);
      osc.stop(t0 + voice.at + voice.dur + 0.02);
      end = Math.max(end, voice.at + voice.dur);
    }
  } catch {
    return; // 这个音不出就算了。音效出任何错都不许往外冒：这个函数是在状态仓库通知订阅者时调的，冒出去界面就卡住不更新了
  }
  gateState.last.set(cue, Date.now());
  gateState.active += 1;
  setTimeout(() => {
    gateState.active = Math.max(0, gateState.active - 1);
  }, Math.round((end + 0.15) * 1000));
}

/** 测试用：清掉限流状态、看 AudioContext 建没建过（Node 环境下永远没建） */
export const __test = {
  reset(): void {
    gateState.last.clear();
    gateState.active = 0;
  },
  ctxCreated(): boolean {
    return ctx !== null;
  },
};

/* ───────────────── 订阅界面状态，自动出声 ───────────────── */

interface Snap {
  parts: number;
  wires: number;
  loads: number;
  run: RunState;
  view: View;
  noticeN: number;
}

function snap(): Snap {
  const s = appStore.get();
  const p: Project = s.project;
  return { parts: p.circuit.parts.length, wires: p.circuit.wires.length, loads: s.projectLoads, run: s.runState, view: s.view, noticeN: s.notice?.n ?? 0 };
}

const prev = snap();

/** 开始运行这声让位给刚响过的成功音（F5 = 编译并运行：只听一声 success，别再叠一声 run） */
const RUN_AFTER_SUCCESS_MS = 400;
/** 暂停音等这一会儿再决定：断点/出错和暂停是同一瞬间发生的，别两声叠一起 */
const PAUSE_DECIDE_DELAY_MS = 120;
/** 这段时间内出过 break/error 音，暂停音就不出了 */
const STOP_SOUND_WINDOW_MS = 400;

if (typeof document !== 'undefined') {
  // 自动播放限制：用户第一次点/按之后才有声。只 unlock 自己这条道，不碰音乐那边
  const unlock = (): void => {
    const c = ensureCtx();
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
  };
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);
}

function onStateChange(): void {
  const s = appStore.get();

  // 音量滑块拖动：只动自己的总音量
  const vol = currentVolume();
  if (master && ctx && vol !== appliedVolume) {
    appliedVolume = vol;
    master.gain.setTargetAtTime(vol, ctx.currentTime, 0.03);
  }

  // 提示条：新的一条才响（提示条 7 秒后被清空，那是消失不是新提示）
  if (s.notice && s.notice.n !== prev.noticeN) {
    prev.noticeN = s.notice.n;
    const cue = noticeCue(s.notice);
    if (cue) play(cue);
  }

  // 电路：元件/导线数量变了 → 放/删/连/删线（撤销重做走同一条路）。
  // 装载新实验（projectLoads 变了）不算编辑：一整套例程进来不该连响一串
  const parts = s.project.circuit.parts.length;
  const wires = s.project.circuit.wires.length;
  if (s.projectLoads !== prev.loads) {
    prev.loads = s.projectLoads;
    prev.parts = parts;
    prev.wires = wires;
  } else if (parts !== prev.parts || wires !== prev.wires) {
    const cue = circuitDiffCue({ parts: prev.parts, wires: prev.wires }, { parts, wires });
    prev.parts = parts;
    prev.wires = wires;
    if (cue) play(cue);
  }

  // 运行状态：开始运行 / 暂停（单步在暂停态下进行，没有状态迁移，天然不响）
  if (s.runState !== prev.run) {
    const from = prev.run;
    prev.run = s.runState;
    if (s.runState === 'running' && Date.now() - (gateState.last.get('success') ?? -1e9) > RUN_AFTER_SUCCESS_MS) {
      play('run');
    } else if (s.runState === 'paused' && from === 'running') {
      setTimeout(() => {
        const lastStop = Math.max(gateState.last.get('break') ?? -1e9, gateState.last.get('error') ?? -1e9);
        if (Date.now() - lastStop < STOP_SOUND_WINDOW_MS) return;
        play('pause');
      }, PAUSE_DECIDE_DELAY_MS);
    }
  }

  // 进工作台：启动页 → 工作台，很轻的一声
  if (s.view !== prev.view) {
    const from = prev.view;
    prev.view = s.view;
    if (from === 'launch' && s.view === 'work') play('enter');
  }
}

// 整段包起来：音效这边出任何错都不许往外冒（冒出去会打断状态仓库对后面订阅者的通知，界面就停在原地不更新了）
appStore.subscribe(() => {
  try {
    onStateChange();
  } catch {
    // 这次没出声就算了
  }
});
