/**
 * SNCC · 8051 内核对外的接口约定。
 * 电路引擎（@sncc/circuit）和仿真工作线程（app）只通过这里的东西和内核对话。
 * 这个文件是三方约定：改它之前先和主会话说。
 */

export type PortIndex = 0 | 1 | 2 | 3;

export interface McuConfig {
  /** 晶振频率（Hz），默认 11059200（STC89C52RC 板上最常用的 11.0592MHz） */
  clockHz?: number;
  /** 片外 RAM 字节数，默认 0（STC89C52RC 没有 XRAM） */
  xramSize?: number;
  /** 片内 RAM：128（8051）或 256（8052 / STC89C52RC），默认 256 */
  iramSize?: number;
}

export type McuWarningType =
  /** 执行了 8051 没有定义的操作码（按 NOP 处理，1 个机器周期） */
  | 'undefined-opcode'
  /** 访问了不存在 / 没建模的特殊功能寄存器（读回 0，写入丢弃） */
  | 'unknown-sfr'
  /** 没有 XRAM 却用 MOVX 访问片外 RAM（读回 0xFF，写入丢弃） */
  | 'no-xram'
  /** 进入了空闲模式（PCON.IDL）：CPU 停住，定时器和串口继续走 */
  | 'idle'
  /** 进入了掉电模式（PCON.PD）：整个仿真停住 */
  | 'power-down';

export interface McuWarning {
  type: McuWarningType;
  /** 给人看的中文说明 */
  message: string;
  /** 出事时的 PC */
  pc: number;
}

/**
 * 内核与外界（电路）之间的桥。
 * readPort 会被频繁调用（紧轮询时每秒几十万次），实现方必须缓存结果，不能每次都去解电路。
 */
export interface McuIo {
  /**
   * 读某个端口 8 个引脚的实际电平，bit=1 表示高电平。
   * 内核在这些时候调用：执行“读引脚”类指令（MOV A,Px / JB / JNB / CPL C,Px.y …）；
   * 以及每个机器周期采样 INT0 / INT1 / T0 / T1 / T2 / T2EX 这几个有特殊功能的引脚。
   * @param cycle 当前机器周期序号（从复位算起，1 个机器周期 = 12 个时钟）
   */
  readPort(port: PortIndex, cycle: number): number;
  /**
   * 端口锁存器被指令改写。
   * @param latch 改写后的整字节
   * @param cycle 生效的机器周期序号（这条指令的最后一个周期）
   */
  writePort?(port: PortIndex, latch: number, cycle: number): void;
  /** TXD（P3.1 用作串口发送时）电平变化 */
  serialTx?(level: 0 | 1, cycle: number): void;
  /** 查询 RXD（P3.0 用作串口接收时）在某个机器周期的电平 */
  serialRx?(cycle: number): 0 | 1;
  /** 内核遇到了值得告诉用户的事（同一种警告不要每条指令刷一次，做去重） */
  onWarning?(warning: McuWarning): void;
}

export interface StepInfo {
  /** 这条指令存放的地址 */
  pc: number;
  /** 操作码 */
  op: number;
  /** 用掉的机器周期 */
  cycles: number;
}

/** run() 为什么停了 */
export type RunStopReason =
  /** 给的机器周期预算用完了 */
  | 'budget'
  /** 停在断点前（还没有执行断点处那条指令） */
  | 'breakpoint'
  /** 调用了 stop() */
  | 'stop'
  /** 掉电停机 */
  | 'halted';

export interface McuFlags {
  cy: boolean;
  ac: boolean;
  ov: boolean;
  p: boolean;
}

export interface PortSnapshot {
  /** 锁存器里写的值 */
  latch: number;
  /** 引脚上实际的电平（经 io.readPort） */
  pin: number;
}

/** 给调试面板用的一次性快照 */
export interface McuSnapshot {
  cycles: number;
  pc: number;
  acc: number;
  b: number;
  psw: number;
  sp: number;
  dptr: number;
  flags: McuFlags;
  ie: number;
  ip: number;
  tcon: number;
  tmod: number;
  th0: number;
  tl0: number;
  th1: number;
  tl1: number;
  t2con: number;
  rcap2h: number;
  rcap2l: number;
  th2: number;
  tl2: number;
  scon: number;
  sbuf: number;
  pcon: number;
  ports: [PortSnapshot, PortSnapshot, PortSnapshot, PortSnapshot];
  halted: boolean;
  idle: boolean;
}

export interface DisasmLine {
  /** 指令字节数 */
  length: number;
  /** 形如 "MOV A,#0FEh" / "LJMP 0030h" / "SJMP 0023h"（跳转类给绝对目标地址） */
  text: string;
}

/**
 * 每个操作码的参考机器周期数（8051：1 / 2 / 4；MUL、DIV 是 4）。
 * 由内核导出，测试用它核对，反汇编 / 调试器也可能用。
 */
export declare const OPCODE_CYCLES: Uint8Array;
