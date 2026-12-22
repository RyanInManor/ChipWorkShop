/**
 * 例程端到端测试骨架（E1）：把“例程编译 → 跑仿真 → 检查现象”做成一次调用。
 *
 * runExample('flow-led', { ms: 3000, sampleMs: 50 })
 *   → 先用本机 SDCC 编译（和界面走的是同一份 service/src/compile.ts），
 *   → 再装进 app/src/sim/engine.ts 的 SimEngine，用 runToCycle() 不限速跑到指定时刻，
 *     中途每隔 sampleMs 取一帧（帧里带各元件运行态和单片机快照）。
 *   → 按仿真时间（atMs）插入按键 / 拨码操作和串口输入。
 *
 * 时间约定：1 机器周期 = 12 个时钟。帧的真实时刻用 frame.snapshot.cycles 换算，
 * 不看墙钟（不限速跑时墙钟和仿真时间对不上）。
 */
import { EXAMPLES } from '../src/examples';
import { SimEngine } from '../src/sim/engine';
import type { SimFrame, StoppedReason } from '../src/sim/protocol';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';
import type { CompileResponse } from '@sncc/protocol';
import type { CircuitDoc } from '@sncc/circuit';

/** 跑一个例程需要的工程信息（内置例程的 project 就是这个形状的超集） */
export interface ExampleProject {
  source: string;
  circuit: CircuitDoc;
  clockHz: number;
  model: 'small' | 'large';
}

/** 在指定仿真时刻操作一个元件（例如按键 { atMs: 300, partLabel: 'KEY1', control: 'press', value: true }） */
export interface StepSpec {
  atMs: number;
  partLabel: string;
  control: string;
  value: unknown;
}

/** 在指定仿真时刻往串口元件里塞一段文字（模拟学生在串口终端里打字） */
export interface SerialSpec {
  atMs: number;
  partLabel: string;
  text: string;
}

export interface RunOptions {
  /** 跑到多少毫秒（仿真时间），默认 1000 */
  ms?: number;
  /** 每隔多少毫秒取一帧；不填就不定时取样（只在结尾取一帧） */
  sampleMs?: number;
  /** 定时元件操作 */
  steps?: StepSpec[];
  /** 定时串口输入 */
  serial?: SerialSpec[];
}

export interface StopRecord {
  reason: StoppedReason;
  line: number | null;
  pc: number;
}

export interface RunResult {
  /** 编译结果（ok=false 时后面都是空的） */
  compile: CompileResponse;
  /** 取到的帧（含 load 后的第 0 帧），按时间升序 */
  frames: SimFrame[];
  /** 单片机经串口发出来的全部文字 */
  serial: string;
  warnings: string[];
  notices: string[];
  /** 程序停住（断点 / 掉电 / 出错）的记录 */
  stops: StopRecord[];
  /** 元件 label（如 'KEY1'、'USB1'）→ partId，取帧里的元件状态用 */
  partsByLabel: Record<string, string>;
}

/** 本机有没有 SDCC。没有就编译不了，测试用 describe.skipIf(!hasSdcc()) 整体跳过 */
export function hasSdcc(): boolean {
  return findSdcc().status.found;
}

/** 机器周期 → 毫秒（1 机器周期 = 12 个时钟） */
export function cyclesToMs(cycles: number, clockHz: number): number {
  return (cycles * 12000) / clockHz;
}

/** 毫秒 → 机器周期 */
export function msToCycles(ms: number, clockHz: number): number {
  return (ms * clockHz) / 12000;
}

/** 编译结果按“源码+存储模式”缓存：同一段代码在一个测试文件里编译一次就够 */
const compileCache = new Map<string, CompileResponse>();

async function compileOnce(project: ExampleProject): Promise<CompileResponse> {
  const key = `${project.model}\u0000${project.source}`;
  const hit = compileCache.get(key);
  if (hit) return hit;
  const res = compile({ source: project.source, model: project.model });
  compileCache.set(key, res);
  return res;
}

/** 按元件的 label 找 partId；找不到就把现有 label 都列出来，别让测试傻等 */
function requirePartId(doc: CircuitDoc, label: string): string {
  const hits = doc.parts.filter((p) => p.label === label);
  if (hits.length === 1) return hits[0].id;
  const known = doc.parts.filter((p) => p.label).map((p) => p.label as string);
  throw new Error(
    hits.length === 0
      ? `电路里找不到 label 为「${label}」的元件（现有的：${known.join('、') || '没有带 label 的元件'}）`
      : `电路里有 ${hits.length} 个元件都叫「${label}」，测试没法定位`,
  );
}

/**
 * 编译 + 仿真一个例程，把看得见的现象都收回来。
 * 抛错的情况：例程 id 不存在、元件 label 找不到。编译失败不抛，看返回值里的 compile.ok。
 */
export async function runExample(
  example: string | ExampleProject,
  opts: RunOptions = {},
): Promise<RunResult> {
  let project: ExampleProject;
  if (typeof example === 'string') {
    const found = EXAMPLES.find((e) => e.id === example);
    if (!found) throw new Error(`没有 id 为「${example}」的内置例程（现有的：${EXAMPLES.map((e) => e.id).join('、')}）`);
    project = found.project;
  } else {
    project = example;
  }

  const compileRes = await compileOnce(project);
  const empty: Omit<RunResult, 'compile'> = {
    frames: [],
    serial: '',
    warnings: [],
    notices: [],
    stops: [],
    partsByLabel: {},
  };
  if (!compileRes.ok || !compileRes.hex) {
    return { compile: compileRes, ...empty };
  }

  const partsByLabel: Record<string, string> = {};
  for (const p of project.circuit.parts) {
    if (p.label) partsByLabel[p.label] = p.id;
  }
  const partId = (label: string): string => {
    if (partsByLabel[label]) return partsByLabel[label];
    // 没登记过的 label 走一遍严格查找（顺便把清楚的错误抛出来）
    const id = requirePartId(project.circuit, label);
    partsByLabel[label] = id;
    return id;
  };

  const frames: SimFrame[] = [];
  const serialParts: string[] = [];
  const warnings: string[] = [];
  const notices: string[] = [];
  const stops: StopRecord[] = [];
  let stopped = false;
  const engine = new SimEngine({
    onFrame: (f) => frames.push(f),
    onSerial: (t) => serialParts.push(t),
    onWarning: (t) => warnings.push(t),
    onNotice: (t) => notices.push(t),
    onStopped: (reason, line, pc) => {
      stops.push({ reason, line, pc });
      stopped = true;
    },
  });

  engine.load({
    hex: compileRes.hex,
    circuit: project.circuit,
    clockHz: project.clockHz,
    xramSize: 0,
    addrLines: compileRes.addrLines ?? [],
  });
  engine.run();

  const cyclesPerMs = msToCycles(1, project.clockHz);
  const sampleCycles = opts.sampleMs && opts.sampleMs > 0 ? Math.max(1, Math.round(opts.sampleMs * cyclesPerMs)) : 0;
  const targetMs = opts.ms ?? 1000;

  // 操作和串口输入按仿真时间排好，一段一段跑：跑到 atMs → 操作 → 接着跑
  type Ev = { atMs: number; order: number } & ({ kind: 'control'; spec: StepSpec } | { kind: 'serial'; spec: SerialSpec });
  const events: Ev[] = [
    ...(opts.steps ?? []).map((spec, order) => ({ atMs: spec.atMs, order, kind: 'control' as const, spec })),
    ...(opts.serial ?? []).map((spec, order) => ({ atMs: spec.atMs, order, kind: 'serial' as const, spec })),
  ].sort((a, b) => a.atMs - b.atMs || a.order - b.order);

  let doneMs = 0;
  for (const ev of events) {
    if (stopped) break;
    if (ev.atMs > doneMs) {
      const ok = engine.runToCycle(msToCycles(ev.atMs, project.clockHz), sampleCycles);
      doneMs = ev.atMs;
      if (!ok) break; // 程序在中途停住了（onStopped 已经记下原因）
    }
    // 按键操作照真板触点的样子给（例程测试里有 3 毫秒的抖动脉冲），走不做「最短按 20 毫秒」保险的那条路；
    // 界面点按键是另一条路（engine.setControl），它的保险在 quick-click.test.ts 里验
    if (ev.kind === 'control') engine.setContact(partId(ev.spec.partLabel), ev.spec.control, ev.spec.value);
    else engine.serialSend(partId(ev.spec.partLabel), ev.spec.text);
  }
  if (!stopped && targetMs > doneMs) {
    engine.runToCycle(msToCycles(targetMs, project.clockHz), sampleCycles);
  }
  // 结尾补一帧：就算中途停了，也能看到停住那一刻的电路状态
  frames.push(engine.frame());

  return { compile: compileRes, frames, serial: serialParts.join(''), warnings, notices, stops, partsByLabel };
}
