/**
 * 操作音效的纯逻辑测试（S1）。WebAudio 在 Node 测试环境里不存在，所以：
 * - 决策部分（电路差异→音效、限流、提示条→音效）是纯函数，直接测；
 * - 波形部分用 renderCue（和 WebAudio 路径同一套包络公式）离线渲染，量时长/峰值/静音起收；
 * - play() 只验证“关掉开关/没有 AudioContext 时什么都不建、不抛错”；
 * - 隔离：读源码确认音效模块没有引用音乐播放器（player）/ audio 元素 / audio.ts。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CUE_INFO, __test, circuitDiffCue, gateCue, gateState, noticeCue, play, renderCue, streakCue } from '../src/sfx';
import type { GateState } from '../src/sfx';
import type { Notice, SfxCue } from '../src/store';
import { DEFAULT_SETTINGS, appStore, setSettings } from '../src/store';

// -3 dBFS 的峰值上限（任务要求：开满音量也不许削波）
const PEAK_LIMIT = 0.7079;
const SAMPLE_RATE = 48000;

const notice = (kind: Notice['kind'], text: string, cue?: SfxCue): Notice => ({ kind, text, n: 1, cue });

// 自己造一份限流状态（gateCue 是纯函数：状态由调用方记，play() 里才写）
const mk = (): GateState => ({ last: new Map(), active: 0 });

/** 去掉块注释和行注释（测试里的隔离检查只看代码，不看说明文字） */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

describe('电路差异 → 该放哪个音', () => {
  it('元件多了 = add，少了 = remove', () => {
    expect(circuitDiffCue({ parts: 1, wires: 0 }, { parts: 2, wires: 0 })).toBe('add');
    expect(circuitDiffCue({ parts: 2, wires: 0 }, { parts: 1, wires: 0 })).toBe('remove');
  });
  it('导线多了 = wire-add，少了 = wire-remove', () => {
    expect(circuitDiffCue({ parts: 1, wires: 1 }, { parts: 1, wires: 2 })).toBe('wire-add');
    expect(circuitDiffCue({ parts: 1, wires: 2 }, { parts: 1, wires: 1 })).toBe('wire-remove');
  });
  it('删元件连带删导线：只响一声 remove（元件差异优先）', () => {
    expect(circuitDiffCue({ parts: 3, wires: 2 }, { parts: 2, wires: 0 })).toBe('remove');
    expect(circuitDiffCue({ parts: 1, wires: 1 }, { parts: 2, wires: 0 })).toBe('add');
  });
  it('数量没变（移动、改参数、拖动过程）不响', () => {
    expect(circuitDiffCue({ parts: 2, wires: 1 }, { parts: 2, wires: 1 })).toBeNull();
  });
});

describe('限流 gateCue（同一个音 120ms 内只出一次；同时最多 6 个）', () => {
  it('开关关掉 → off；试听按钮（preview）可以绕过开关', () => {
    expect(gateCue('run', 1000, false, mk())).toBe('off');
    expect(gateCue('run', 1000, false, mk(), { preview: true })).toBe('ok');
  });
  it('同一个音 120ms 内第二次 → throttled，满 120ms 后恢复（时间由 play() 记，这里手工记）', () => {
    const g = mk();
    g.last.set('add', 1000);
    expect(gateCue('add', 1000 + 119, true, g)).toBe('throttled');
    expect(gateCue('add', 1000 + 120, true, g)).toBe('ok');
  });
  it('不同的音不受别的音的限流影响', () => {
    const g = mk();
    g.last.set('add', 1000);
    expect(gateCue('wire-add', 1005, true, g)).toBe('ok');
  });
  it('同时 6 个声音已满 → busy（试听也一样排队）', () => {
    const g = mk();
    g.active = 6;
    expect(gateCue('run', 0, true, g)).toBe('busy');
    expect(gateCue('run', 0, true, g, { preview: true })).toBe('busy');
  });
});

describe('提示条 → 该配什么音', () => {
  it('显式 cue 优先', () => {
    expect(noticeCue(notice('info', '随便什么', 'success'))).toBe('success');
  });
  it('error/warn 按 kind 给默认音', () => {
    expect(noticeCue(notice('error', '编译没通过'))).toBe('error');
    expect(noticeCue(notice('warn', '还没有代码'))).toBe('warn');
  });
  it('info 默认不响；只有 S1 改不到的文件里的三条提示按文本映射', () => {
    expect(noticeCue(notice('info', '电路没有可以撤销的改动了'))).toBeNull();
    expect(noticeCue(notice('info', '已保存到「文档\\SNCC\\实验\\a.sncc.json」'))).toBe('success');
    expect(noticeCue(notice('info', '打开了实验「流水灯」'))).toBe('success');
    expect(noticeCue(notice('info', '停在断点：第 12 行'))).toBe('break');
    expect(noticeCue(notice('info', '换成了大模式：变量放片外 RAM'))).toBeNull();
  });
  it('0.4.5 的新提示走显式 cue：整理好 / 发现新版本 / 作业发出（Q61）', () => {
    expect(noticeCue(notice('info', '整理好了：挪了 3 个元件。按 Ctrl+Z 可以撤销。', 'tidy'))).toBe('tidy');
    expect(noticeCue(notice('info', '有新版本 0.4.6', 'update'))).toBe('update');
    expect(noticeCue(notice('info', '作业已交：…', 'sent'))).toBe('sent');
  });
});

describe('连对（Q61）：每日一题连对 3 题起，答对之后多响一声', () => {
  it('连对不到 3 题不响', () => {
    expect(streakCue(0)).toBeNull();
    expect(streakCue(1)).toBeNull();
    expect(streakCue(2)).toBeNull();
  });
  it('第 3 题起每题都响，名字是 quiz-streak（跟 quiz-ok 两个名字，限流互不挡）', () => {
    expect(streakCue(3)).toBe('quiz-streak');
    expect(streakCue(4)).toBe('quiz-streak');
    expect(streakCue(100)).toBe('quiz-streak');
    const g = mk();
    g.last.set('quiz-ok', 1000);
    expect(gateCue('quiz-streak', 1005, true, g)).toBe('ok');
  });
});

describe('波形（离线渲染，和 WebAudio 用同一套包络公式）', () => {
  const ALL = CUE_INFO.map((c) => c.id);

  it('试听清单和音效定义一一对应（15 个老的 + Q61 的 8 个新的）', () => {
    expect(ALL.length).toBe(23);
    expect(new Set(ALL).size).toBe(ALL.length);
    for (const id of ALL) expect(renderCue(id).length).toBeGreaterThan(0);
    // 8 个新的都在
    for (const id of ['tidy', 'step', 'reset', 'flash-start', 'update', 'sent', 'skin', 'quiz-streak'] as const) {
      expect(ALL, `${id} 不在试听清单里`).toContain(id);
    }
    // 现有 15 个一个不少（那是用户挑过的）
    for (const id of ['success', 'error', 'warn', 'power-cycle', 'add', 'remove', 'wire-add', 'wire-remove', 'run', 'pause', 'break', 'quiz-ok', 'quiz-no', 'quiz-next', 'enter'] as const) {
      expect(ALL, `${id} 不在试听清单里`).toContain(id);
    }
  });

  it('每个音 ≤ 1.5 秒（最长的“等待上电”0.82 秒）', () => {
    for (const id of ALL) {
      const dur = renderCue(id).length / SAMPLE_RATE;
      expect(dur, id).toBeLessThanOrEqual(1.5);
      expect(dur, id).toBeGreaterThan(0);
    }
  });

  it('峰值 ≤ -3 dBFS（音量开满也不削波）', () => {
    for (const id of ALL) {
      const data = renderCue(id);
      let peak = 0;
      for (const x of data) peak = Math.max(peak, Math.abs(x));
      expect(peak, `${id} 峰值 ${peak.toFixed(3)}`).toBeLessThanOrEqual(PEAK_LIMIT);
    }
  });

  it('从静音起、收在静音（首样本≈0，结尾 10ms 接近 0）', () => {
    for (const id of ALL) {
      const data = renderCue(id);
      const tailN = Math.floor(0.01 * SAMPLE_RATE);
      let tailMax = 0;
      for (let i = data.length - tailN; i < data.length; i++) tailMax = Math.max(tailMax, Math.abs(data[i]));
      expect(Math.abs(data[0]), `${id} 起音`).toBeLessThan(0.001);
      expect(tailMax, `${id} 收音`).toBeLessThan(0.002);
    }
  });

  it('限流状态和时间戳分开：gateCue 是纯函数，不自己写状态', () => {
    const g = mk();
    gateCue('add', 1000, true, g);
    expect(g.last.size).toBe(0);
    expect(g.active).toBe(0);
  });
});

describe('隔离与安全', () => {
  it('音效模块不引用音乐播放器 / audio 元素 / audio.ts（音乐走音乐自己的通道）', () => {
    // 去掉注释再查标识符：文件头那段「和音乐的关系」的说明里会提到它们，那不是引用
    const sfxSrc = stripComments(readFileSync(new URL('../src/sfx.ts', import.meta.url), 'utf8'));
    expect(sfxSrc.includes('from \'./player')).toBe(false);
    expect(sfxSrc.includes('from \'../player')).toBe(false);
    expect(sfxSrc.includes('from \'./audio\'')).toBe(false);
    expect(sfxSrc.includes('new Audio(')).toBe(false);
    expect(sfxSrc.includes('focusMusic')).toBe(false);
    expect(sfxSrc.includes('buzzerSynth')).toBe(false);
    expect(sfxSrc.includes('HTMLAudioElement')).toBe(false);
    // store.ts 也不该反过来摸音频（音乐/音效都只订阅它）
    const storeSrc = stripComments(readFileSync(new URL('../src/store.ts', import.meta.url), 'utf8'));
    expect(storeSrc.includes('from \'./audio')).toBe(false);
    expect(storeSrc.includes('from \'./player')).toBe(false);
    expect(storeSrc.includes('from \'../audio')).toBe(false);
    expect(storeSrc.includes('from \'../player')).toBe(false);
  });

  it('关掉开关后 play() 什么都不建；没有 AudioContext 的环境（Node）也不抛错', () => {
    __test.reset();
    setSettings({ sfxOn: false });
    expect(() => play('success')).not.toThrow();
    expect(__test.ctxCreated()).toBe(false);
    setSettings({ sfxOn: true });
    // Node 下没有 AudioContext：play 应静默跳过，不建任何东西、不抛错
    expect(() => play('success')).not.toThrow();
    expect(__test.ctxCreated()).toBe(false);
    // 环境里真的没有 WebAudio，gateState 不该记上“播过了”
    expect(gateState.last.has('success')).toBe(false);
    setSettings(DEFAULT_SETTINGS);
  });
});

describe('出错了也不许把界面带停（12-16 实测：音效里抛一个错，点“进入仿真平台”界面就停在启动页不动）', () => {
  // 假的 WebAudio：振荡器的 stop() 一调就抛（真 Chrome 在没 start 过的节点上调 stop 也是这么抛的）
  class FakeParam {
    value = 0;
    setValueAtTime(): void {}
    linearRampToValueAtTime(): void {}
    exponentialRampToValueAtTime(): void {}
    setTargetAtTime(): void {}
  }
  class FakeGain {
    gain = new FakeParam();
    connect(): FakeGain {
      return this;
    }
  }
  class FakeOsc {
    type: OscillatorType = 'sine';
    frequency = new FakeParam();
    connect(): FakeGain {
      return new FakeGain();
    }
    start(): void {}
    stop(): never {
      throw new Error('还没 start 就 stop');
    }
  }
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = new FakeGain();
    createGain(): FakeGain {
      return new FakeGain();
    }
    createOscillator(): FakeOsc {
      return new FakeOsc();
    }
    resume(): Promise<void> {
      return Promise.resolve();
    }
  }

  it('play() 不往外冒错；模块自己的订阅回调出错也不打断界面更新', () => {
    const g = globalThis as { AudioContext?: unknown };
    const saved = g.AudioContext;
    g.AudioContext = FakeAudioContext;
    try {
      __test.reset();
      expect(() => play('enter', { preview: true })).not.toThrow();
      // 这个音没排上：不该记成“响过了”
      expect(gateState.last.has('enter')).toBe(false);
      // 界面状态一变，音效模块的订阅回调会被状态仓库调用（排在界面自己的订阅前面）：它出错时后面的界面更新必须照常
      expect(() => appStore.set({ notice: notice('info', '随便什么', 'success') })).not.toThrow();
      expect(() => appStore.set((s) => ({ view: s.view === 'launch' ? 'work' : 'launch' }))).not.toThrow();
    } finally {
      g.AudioContext = saved;
    }
  });
});
