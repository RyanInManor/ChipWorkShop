/**
 * 主线程 ↔ 仿真工作线程之间收发的消息。
 */
import type { CircuitDoc, CircuitIssue, PartStateMap } from '@sncc/circuit';
import type { McuSnapshot } from '@sncc/mcs51';
import type { ScopeConfig, ScopeSnapshot } from '../scope/sampler';

export type ToWorker =
  /** 装入新程序（会复位一切） */
  | ({ type: 'load' } & LoadRequest)
  /** 改了电路（随时可以，元件的运行态会从头来） */
  | { type: 'setCircuit'; circuit: CircuitDoc; clockHz: number }
  | { type: 'run' }
  | { type: 'pause' }
  | { type: 'reset' }
  /** 单步：一条指令，或走到下一行源码 */
  | { type: 'step'; mode: 'instruction' | 'line' }
  | { type: 'setBreakpoints'; addrs: number[] }
  | { type: 'control'; partId: string; control: string; value: unknown }
  | { type: 'serialSend'; partId: string; text: string }
  /** speed：倍率；0 = 不限速 */
  | { type: 'setSpeed'; speed: number }
  /** 要一份片内 RAM（调试面板看内存用） */
  | { type: 'dump' }
  /** 波形页（Q25）：探头 / 触发 / 时基配置，viewing=false 表示页关了别再送 */
  | { type: 'scopeSet'; config: ScopeConfig }
  /** 波形页（Q25）：「单次」重新等下一个触发沿 */
  | { type: 'scopeSingle' };

export type StoppedReason = 'breakpoint' | 'pause' | 'step' | 'halted' | 'error' | 'loop';

/** 装入一个程序：机器码 + 电路 + 晶振，addrLines 是 [地址, 源码行] 表（按地址升序） */
export interface LoadRequest {
  hex: string;
  circuit: CircuitDoc;
  clockHz: number;
  /** 片外 RAM 字节数（STC89C52RC 是 0） */
  xramSize: number;
  addrLines: Array<[number, number]>;
}

/** 一帧运行态：调试面板和画布的运行态叠加层都看它 */
export interface SimFrame {
  snapshot: McuSnapshot | null;
  parts: PartStateMap;
  issues: CircuitIssue[];
  /** PC 对应的源码行；没有对应（启动代码、库函数）为 null */
  line: number | null;
  seq: number;
}

export type FromWorker =
  | { type: 'state'; snapshot: McuSnapshot | null; parts: PartStateMap; issues: CircuitIssue[]; line: number | null; seq: number }
  | { type: 'memory'; iram: Uint8Array }
  /** 单片机经串口发来的文字 */
  | { type: 'serial'; text: string }
  | { type: 'stopped'; reason: StoppedReason; line: number | null; pc: number }
  | { type: 'warning'; text: string }
  | { type: 'notice'; text: string }
  /** 波形页（Q25）的一份快照：edges 是按位采样的边沿表（可转移的 Int32Array） */
  | ({ type: 'scope' } & ScopeSnapshot);
