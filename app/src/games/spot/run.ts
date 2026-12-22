/**
 * 电路找茬：把一张电路（或一段程序 + 一张电路）真的跑一遍，拿回看得见的结果。
 * 面板上画“灯亮不亮 / 蜂鸣器响不响”用的是这里的输出，不糊弄人；
 * 测试（app/tests/spot-fault.test.ts）也用它证明每道题「有毛病时目标不成立 / 修好就成立」。
 *
 * 两类跑法：
 *  - runPureCircuit：纯电路题（电源直驱、或口线状态已知的单片机电路），电路引擎同步跑，毫秒级；
 *  - runWithCode：代码题，先编译再用完整仿真引擎（app/src/sim/engine）不限速跑到指定时刻。
 *    编译函数由调用方注入：面板走本机服务（api.compileSource），测试直接调 service/src/compile。
 */
import { CircuitSim, type CircuitDoc, type CircuitIssue, type PartStateMap } from '@sncc/circuit';

export const DEFAULT_CLOCK = 11_059_200;

export function msToCycles(ms: number, clockHz = DEFAULT_CLOCK): number {
  return (ms * clockHz) / 12000;
}

/** 一局开始前按下的按键 / 拨的开关 */
export interface ControlSpec {
  part: string;
  control: string;
  value: unknown;
}

export interface PureRunResult {
  states: PartStateMap;
  issues: CircuitIssue[];
  /** 串口模块收到的文字（纯电路题用不到，留着让两处跑法同型） */
  serial: string;
}

/**
 * 真跑一张电路：load → start → 按 0.5ms 一刀推进（让定时类外设的 sync/tick 都走到位）→ 取运行态。
 */
export function runPureCircuit(
  doc: CircuitDoc,
  opts: { ms?: number; controls?: ControlSpec[]; clockHz?: number } = {},
): PureRunResult {
  const clock = opts.clockHz ?? DEFAULT_CLOCK;
  const sim = new CircuitSim();
  const serial: string[] = [];
  sim.subscribe((e) => {
    if (e.type === 'serial-tx') serial.push(e.text);
  });
  sim.load(doc);
  sim.start(clock);
  for (const c of opts.controls ?? []) sim.setControl(c.part, c.control, c.value);
  const total = Math.max(1, Math.round(msToCycles(opts.ms ?? 200, clock)));
  const step = Math.max(1, Math.round(msToCycles(0.5, clock)));
  let cur = 0;
  while (cur < total) {
    const nxt = Math.min(sim.nextEventCycle(), cur + step, total);
    const target = Number.isFinite(nxt) ? nxt : total;
    sim.advance(target);
    cur = target;
  }
  return { states: sim.getStates(), issues: sim.getIssues(), serial: serial.join('') };
}

/** 编译结果里仿真要用的那几个字段（和 @sncc/protocol 的 CompileResponse 结构对得上） */
export interface CompileResultLike {
  ok: boolean;
  hex?: string;
  addrLines?: Array<[number, number]>;
  diagnostics?: Array<{ severity: string; message: string; line?: number | null }>;
  rawOutput?: string;
}

/** 面板传本机服务的编译（api.compileSource）；测试传 service/src/compile 的 compile 包一层 */
export type CompileFn = (source: string, model: 'small' | 'large') => Promise<CompileResultLike>;

export interface CodeRunResult {
  /** 编译 + 仿真有没有跑成（false 时 error 里说了为什么，states 等为空） */
  ok: boolean;
  error?: string;
  states: PartStateMap;
  issues: CircuitIssue[];
  /** 单片机经串口模块发出来、模块真收到的文字 */
  serial: string;
  /** 目标元件“亮没亮”的采样轨迹（判断“灯在闪”用） */
  goalSamples: Array<{ ms: number; on: boolean }>;
  /** 轨迹里亮灭变化的次数 */
  transitions: number;
}

const emptyCodeRun: Omit<CodeRunResult, 'ok' | 'error'> = {
  states: {},
  issues: [],
  serial: '',
  goalSamples: [],
  transitions: 0,
};

/**
 * 编译一段程序并装进电路里跑：hex 是真编译出来的，串口是电路里串口模块真收到的。
 * goalPart 给“看现象”的那个元件（比如 LED），跑的过程中每隔 sampleMs 采一次它的亮灭。
 */
export async function runWithCode(
  doc: CircuitDoc,
  source: string,
  opts: { goalPart: string; ms?: number; sampleMs?: number; clockHz?: number; controls?: ControlSpec[] },
  compile: CompileFn,
): Promise<CodeRunResult> {
  const clock = opts.clockHz ?? DEFAULT_CLOCK;
  let res: CompileResultLike;
  try {
    res = await compile(source, 'small');
  } catch (err) {
    return { ok: false, error: `编译没跑起来：${(err as Error).message}`, ...emptyCodeRun };
  }
  if (!res.ok || !res.hex) {
    const errs = (res.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `第 ${d.line ?? '?'} 行：${d.message}`);
    return { ok: false, error: errs.join('；') || res.rawOutput?.slice(0, 200) || '编译没通过', ...emptyCodeRun };
  }
  // 懒加载完整仿真引擎：只有玩到代码题才把内核拉进浏览器
  const { SimEngine } = await import('../../sim/engine');
  const serial: string[] = [];
  const frames: Array<{ ms: number; parts: PartStateMap }> = [];
  const engine = new SimEngine({
    onSerial: (t) => serial.push(t),
    onFrame: (f) => frames.push({ ms: ((f.snapshot?.cycles ?? 0) * 12000) / clock, parts: f.parts }),
  });
  engine.load({ hex: res.hex, circuit: doc, clockHz: clock, xramSize: 0, addrLines: res.addrLines ?? [] });
  // 题面里「已按住的按键 / 拨好的开关」：跑之前逐条按下去，现象卡才会如实反映（跟 runPureCircuit 的 controls 同一套）
  for (const c of opts.controls ?? []) engine.setControl(c.part, c.control, c.value);
  engine.run();
  engine.runToCycle(msToCycles(opts.ms ?? 300, clock), opts.sampleMs ? msToCycles(opts.sampleMs, clock) : 0);
  const last = engine.frame();
  const goalOn = (parts: PartStateMap): boolean => ((parts[opts.goalPart]?.view ?? {}) as { on?: unknown }).on === true;
  const goalSamples = frames.map((f) => ({ ms: f.ms, on: goalOn(f.parts) }));
  let transitions = 0;
  for (let i = 1; i < goalSamples.length; i++) {
    if (goalSamples[i].on !== goalSamples[i - 1].on) transitions += 1;
  }
  return { ok: true, states: last.parts, issues: last.issues, serial: serial.join(''), goalSamples, transitions };
}
