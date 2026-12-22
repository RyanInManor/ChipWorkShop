/**
 * 8051/8052 内核实现：指令（全部 256 个操作码）、定时器 T0/T1/T2、串口方式 0~3、
 * 6 源 2 级优先级中断、空闲/掉电、STC89C52RC 看门狗（WDT_CONTR）、调试支持。
 *
 * 时序模型：一个机器周期 = 12 个时钟。每条指令先把它占用的机器周期逐拍走完
 * （每拍：采样引脚 → 走定时器 → 走串口 → 轮询中断），然后应用指令效果
 * （写端口锁存器时在最后一个机器周期回调 io.writePort），最后在指令边界响应中断。
 * 标志在机器周期内被定时器置位时，同一拍末尾的轮询就能看到它 —— 这对应真硬件
 * 「定时器在 S3P1 加 1、S5P2 采样」的最快 3 周期响应路径。
 */
import { disassembleOne } from './disasm';
import { loadIntelHex } from './hex';
import { OPCODE_CYCLES, OPCODE_LEN, PARITY, PORT_ADDRS, SFR_EXIST, SFR_RESET } from './tables';
import type {
  DisasmLine,
  McuConfig,
  McuIo,
  McuSnapshot,
  McuWarningType,
  PortIndex,
  PortSnapshot,
  RunStopReason,
  StepInfo,
} from './types';

// SFR 地址
const SP = 0x81;
const PCON = 0x87;
const TCON = 0x88;
const TMOD = 0x89;
const SCON = 0x98;
const SBUF = 0x99;
const IE = 0xa8;
const IP = 0xb8;
const T2CON = 0xc8;
const PSW = 0xd0;
const ACC = 0xe0;
const B = 0xf0;
const WDT_CONTR = 0xe1; // STC89C52RC 看门狗控制寄存器。官方手册（STC89C51RC 系列指南 §2.2.4）给的是 E1h；0xC1 是 STC15 系列的地址

/** 看门狗预分频档位（PS2..PS0 → Pre-scale），溢出时间 = 32768 × Pre-scale 个机器周期 */
const WDT_PRESCALE = [2, 4, 8, 16, 32, 64, 128, 256];

/** 复位原因：power = 上电 / 重新装载（冷启动），manual = 复位键 / 外部 RST，wdt = 看门狗溢出 */
export type ResetCause = 'power' | 'manual' | 'wdt';

// 中断源：自然优先级从高到低（向量、IE 位、IP 位都是同一个下标）
const INT_VECTORS = [0x03, 0x0b, 0x13, 0x1b, 0x23, 0x2b];

const WARN_MESSAGES: Record<McuWarningType, string> = {
  'undefined-opcode': '操作码 0xA5h 未定义（按 NOP 处理）',
  'unknown-sfr': '访问了未建模的特殊功能寄存器（读回 0 / 写入丢弃）',
  'no-xram': '没有片外 RAM（xramSize=0）：MOVX 读回 FF / 写入丢弃',
  idle: '进入空闲模式（PCON.IDL）：CPU 停住，定时器和串口继续走',
  'power-down': '进入掉电模式（PCON.PD）：仿真停机',
};

export class MCS51 {
  /** 片内 RAM（256 字节；iramSize=128 时高 128 只对间接寻址可见，见 readInd/writeInd） */
  readonly iram = new Uint8Array(256);
  /** 特殊功能寄存器（P0~P3 存锁存器；引脚电平走 io.readPort） */
  readonly sfr = new Uint8Array(256);
  /** 片外 RAM（xramSize=0 时长度 0） */
  readonly xram: Uint8Array;
  /** 程序存储器 64KB */
  readonly code = new Uint8Array(65536);
  /** 断点（指令地址）。run() 执行到这些地址之前停下 */
  readonly breakpoints = new Set<number>();
  /** 单指令跟踪钩子：每执行完一条指令（中断的内部 LCALL 不算）调用一次；置 null 关闭 */
  onInstruction?: (info: StepInfo) => void;

  private readonly io: McuIo;
  private readonly iramSize: number;
  private readonly xramSize: number;
  private _cycles = 0;
  private _pc = 0;
  private _halted = false;
  private _idle = false;
  private stopFlag = false;
  private readonly warned = new Set<string>();

  // ---- 中断状态 ----
  /** 正在服务的 ISR 优先级栈（最多 2 层）：决定当前屏蔽级别 */
  private isrPrios: number[] = [];
  /** 该机器周期（含）之前轮询不识别新标志：RETI / 写 IE / 写 IP / 空闲唤醒之后的一拍 */
  private pollBlockUntil = -1;
  private lastPollCycle = -1;
  private lastPollSrc = -1;

  // ---- 引脚采样状态（计数器模式的 1→0 跳变识别）----
  private int0Prev = 1;
  private int1Prev = 1;
  private t0PinPrev = 1;
  private t1PinPrev = 1;
  private t2PinPrev = 1;
  private t2exPrev = 1;
  private t0Pend = false;
  private t1Pend = false;
  private t2Pend = false;

  // ---- 串口状态 ----
  private txBusy = false;
  private txMode = 0;
  private txNineBit = false;
  private txStage = 0;
  private txShift = 0;
  private txLevel: 0 | 1 = 1;
  private txOvfPhase = 0; // 方式1/3：波特率节拍 = 波特率源溢出计数
  private txPhase = 0; // 方式2：以 1/12 机器周期为步进的相位累加
  private rxBusy = false;
  private rxMode = 0;
  private rxStage = 0;
  private rxShift = 0;
  private rxRb8 = 0;
  private rxWait = 0;
  private rxWaitPer = 1; // 倒计时步长：方式2 是 12（相位累加），其余是 1
  private rxPrev: 0 | 1 = 1;

  // ---- 看门狗（STC89C52RC 的 WDT_CONTR，官方手册 §2.2.4）----
  /** 看门狗已启动。启动后关不掉（EN_WDT 写 0、手动复位、看门狗复位都关不掉），只有冷启动才关 */
  private wdtOn = false;
  /** 已计的机器周期数 */
  private wdtCounter = 0;
  /** 溢出所需的机器周期数 = 32768 × Pre-scale */
  private wdtLimit = 0;
  /** 分频档（PS2..PS0 的锁存值）与空闲位（IDLE_WDT）——复位后重建 WDT_CONTR 用 */
  private wdtPs = 0;
  private wdtIdle = false;
  /** 本条指令边界要做的看门狗复位（计数到点先挂着，别在指令中间把机器状态掀了） */
  private wdtFirePend = false;
  /** 最近一次复位的原因 */
  private _resetCause: ResetCause = 'power';
  /** 装载程序以来看门狗复位了几次 */
  private _wdtResets = 0;

  constructor(io: McuIo, config?: McuConfig) {
    this.io = io;
    this.xramSize = config?.xramSize ?? 0;
    this.iramSize = config?.iramSize ?? 256;
    this.xram = new Uint8Array(this.xramSize);
    this.reset();
  }

  /** 装入 Intel HEX（文本）。装入的字节之外的 code 区清 0；PC 归 0；cycles 不变 */
  loadHex(text: string): number {
    const n = loadIntelHex(text, this.code);
    this._pc = 0;
    return n;
  }

  /**
   * 复位。cause = 'power'（上电 / 重新装载，冷启动：看门狗关掉）或 'manual'（复位键 / 外部 RST：
   * 热启动，看门狗开着的话继续跑——手册 §2.2.5「带电工作时，外部复位无法关看门狗」）。
   * RAM 清零、周期归 0 维持原有行为。
   */
  reset(cause: ResetCause = 'power'): void {
    this.restoreRegisters();
    this.iram.fill(0);
    this._cycles = 0;
    this._pc = 0;
    this.wdtFirePend = false;
    if (cause === 'manual' && this.wdtOn) {
      // 外部复位关不掉看门狗：保留使能与分频档，计数从头再来；溢出标志清 0
      this.wdtCounter = 0;
      this.sfr[WDT_CONTR] = 0x20 | (this.wdtIdle ? 0x08 : 0) | this.wdtPs;
    } else {
      // 冷启动才关得掉（真板是断电；仿真里「重新装载 / 点复位前的冷启动」对应它）
      this.wdtOn = false;
      this.wdtCounter = 0;
      this.wdtLimit = 0;
      this.sfr[WDT_CONTR] = 0;
    }
    this._resetCause = cause;
  }

  /** 寄存器与外设状态回复位值（RAM、周期计数、PC 不在这里管；reset() 和看门狗复位共用） */
  private restoreRegisters(): void {
    this.sfr.fill(0);
    for (const [addr, v] of SFR_RESET) this.sfr[addr] = v;
    this._halted = false;
    this._idle = false;
    this.stopFlag = false;
    this.warned.clear();
    this.isrPrios = [];
    this.pollBlockUntil = -1;
    this.lastPollCycle = -1;
    this.lastPollSrc = -1;
    this.int0Prev = 1;
    this.int1Prev = 1;
    this.t0PinPrev = 1;
    this.t1PinPrev = 1;
    this.t2PinPrev = 1;
    this.t2exPrev = 1;
    this.t0Pend = false;
    this.t1Pend = false;
    this.t2Pend = false;
    this.txBusy = false;
    this.txMode = 0;
    this.txNineBit = false;
    this.txStage = 0;
    this.txShift = 0;
    this.txLevel = 1;
    this.txOvfPhase = 0;
    this.txPhase = 0;
    this.rxBusy = false;
    this.rxMode = 0;
    this.rxStage = 0;
    this.rxShift = 0;
    this.rxRb8 = 0;
    this.rxWait = 0;
    this.rxWaitPer = 1;
    this.rxPrev = 1;
  }

  /**
   * 看门狗溢出复位（热启动）：寄存器回复位值、PC=0000H，RAM 保持（手册：RAM 单元内容不变），
   * 周期计数继续走（它是仿真时间轴，电路引擎靠它单调推进，不能倒）。
   */
  private doWdtReset(): void {
    this.wdtFirePend = false;
    this._wdtResets += 1;
    this._resetCause = 'wdt';
    this.restoreRegisters();
    this._pc = 0;
    // 看门狗继续跑（复位关不掉）；溢出标志置 1 给程序看（手册演示程序靠 WDT_CONTR.7=1 认看门狗复位）
    this.wdtCounter = 0;
    this.sfr[WDT_CONTR] = 0x20 | (this.wdtIdle ? 0x08 : 0) | this.wdtPs | 0x80;
  }

  /** 复位以来的机器周期数 */
  get cycles(): number {
    return this._cycles;
  }

  /** 最近一次复位的原因（power = 上电/重新装载，manual = 复位键/外部 RST，wdt = 看门狗溢出） */
  get resetCause(): ResetCause {
    return this._resetCause;
  }

  /** 装载程序以来看门狗复位了几次 */
  get wdtResets(): number {
    return this._wdtResets;
  }

  /** 看门狗当前是否开着（启动后只有冷启动才关得掉） */
  get wdtEnabled(): boolean {
    return this.wdtOn;
  }

  get pc(): number {
    return this._pc;
  }

  /** 手动改 PC（调试器“跳到这里”） */
  set pc(v: number) {
    this._pc = v & 0xffff;
  }

  /** 是否掉电停住了 */
  get halted(): boolean {
    return this._halted;
  }

  /** 执行一条指令（哪怕停在断点上也会执行；掉电时不执行；空闲时走一个机器周期） */
  step(): StepInfo {
    if (this._halted) return { pc: this._pc, op: this.code[this._pc], cycles: 0 };
      if (this._idle) {
        // 空闲模式下 CPU 不取指，step() 推进一个机器周期（外设继续跑），可能被中断唤醒
        this.tickCycle();
        if (this.wdtFirePend) {
          this.doWdtReset(); // 空闲里数满的看门狗：复位把空闲也清了
        }
        return { pc: this._pc, op: this.code[this._pc], cycles: 1 };
      }
    return this.execInstruction();
  }

  /**
   * 连续执行，直到：用完 maxCycles 个机器周期 / 到断点 / 掉电 / 被 stop() 叫停。
   * 返回停下的原因。绝不抛异常（指令级问题按硬件行为处理 + 警告）。
   */
  run(maxCycles: number): RunStopReason {
    this.stopFlag = false;
    const end = this._cycles + maxCycles;
    for (;;) {
      if (this.stopFlag) return 'stop';
      if (this._halted) return 'halted';
      if (this.breakpoints.has(this._pc)) return 'breakpoint';
      if (this._cycles >= end) return 'budget';
      if (this._idle) {
        this.tickCycle(); // 空闲：外设继续走，等中断唤醒
        if (this.wdtFirePend) this.doWdtReset(); // 看门狗在空闲里数满：复位
        continue;
      }
      this.execInstruction();
    }
  }

  /** 请求正在 run() 的循环在当前指令结束后停下 */
  stop(): void {
    this.stopFlag = true;
  }

  get acc(): number {
    return this.sfr[ACC];
  }

  set acc(v: number) {
    this.setAcc(v & 0xff);
  }

  /** 写 ACC 并同步 PSW.P（真硬件里 P 随 ACC 变化；直写 PSW 不更新 P——ucsim 实测对齐） */
  private setAcc(v: number): void {
    this.sfr[ACC] = v & 0xff;
    this.sfr[PSW] = (this.sfr[PSW] & 0xfe) | PARITY[this.sfr[ACC]];
  }

  get b(): number {
    return this.sfr[B];
  }

  set b(v: number) {
    this.sfr[B] = v & 0xff;
  }

  get psw(): number {
    return this.sfr[PSW];
  }

  set psw(v: number) {
    this.sfr[PSW] = v & 0xff;
  }

  get sp(): number {
    return this.sfr[SP];
  }

  set sp(v: number) {
    this.sfr[SP] = v & 0xff;
  }

  /** 便捷读取：定时器/控制寄存器（调试面板用；正式快照走 snapshot()） */
  get th0(): number {
    return this.sfr[0x8c];
  }
  get tl0(): number {
    return this.sfr[0x8a];
  }
  get th1(): number {
    return this.sfr[0x8d];
  }
  get tl1(): number {
    return this.sfr[0x8b];
  }
  get tcon(): number {
    return this.sfr[TCON];
  }

  get dptr(): number {
    return (this.sfr[0x83] << 8) | this.sfr[0x82];
  }

  set dptr(v: number) {
    this.sfr[0x82] = v & 0xff;
    this.sfr[0x83] = (v >> 8) & 0xff;
  }

  /** 反汇编 code 里的一条指令 */
  disassemble(addr: number): DisasmLine {
    return disassembleOne(this.code, addr);
  }

  /** 调试面板快照（cycle 参数用于读引脚电平的时刻，缺省用当前周期） */
  snapshot(cycle?: number): McuSnapshot {
    const c = cycle ?? this._cycles;
    const port = (i: PortIndex): PortSnapshot => {
      const latch = this.sfr[PORT_ADDRS[i]];
      return { latch, pin: this.io.readPort(i, c) };
    };
    return {
      cycles: this._cycles,
      pc: this._pc,
      acc: this.sfr[ACC],
      b: this.sfr[B],
      psw: this.sfr[PSW],
      sp: this.sfr[SP],
      dptr: this.dptr,
      flags: {
        cy: (this.sfr[PSW] & 0x80) !== 0,
        ac: (this.sfr[PSW] & 0x40) !== 0,
        ov: (this.sfr[PSW] & 0x04) !== 0,
        p: (this.sfr[PSW] & 0x01) !== 0,
      },
      ie: this.sfr[IE],
      ip: this.sfr[IP],
      tcon: this.sfr[TCON],
      tmod: this.sfr[TMOD],
      th0: this.sfr[0x8c],
      tl0: this.sfr[0x8a],
      th1: this.sfr[0x8d],
      tl1: this.sfr[0x8b],
      t2con: this.sfr[T2CON],
      rcap2h: this.sfr[0xcb],
      rcap2l: this.sfr[0xca],
      th2: this.sfr[0xcd],
      tl2: this.sfr[0xcc],
      scon: this.sfr[SCON],
      sbuf: this.sfr[SBUF],
      pcon: this.sfr[PCON],
      ports: [port(0), port(1), port(2), port(3)],
      halted: this._halted,
      idle: this._idle,
    };
  }

  // ================= 内部：警告 =================

  private warn(type: McuWarningType, pc: number): void {
    if (this.warned.has(type)) return; // 同一种警告只报一次
    this.warned.add(type);
    this.io.onWarning?.({ type, message: WARN_MESSAGES[type], pc });
  }

  // ================= 内部：每机器周期推进 =================

  private tickCycle(): void {
    const cyc = ++this._cycles;
    const sfr = this.sfr;

    // 1) 引脚采样（io 实现方负责缓存）
    const p1 = this.io.readPort(1, cyc);
    const p3 = this.io.readPort(3, cyc);
    const int0 = (p3 >> 2) & 1;
    const int1 = (p3 >> 3) & 1;
    const t0pin = (p3 >> 4) & 1;
    const t1pin = (p3 >> 5) & 1;
    const t2pin = p1 & 1;
    const t2expin = (p1 >> 1) & 1;

    // 2) INT0/INT1：电平触发时 IE0/IE1 跟随引脚（低电平有效），边沿触发时 1→0 置位
    let tcon = sfr[TCON];
    if ((tcon & 1) === 0) tcon = int0 === 0 ? tcon | 2 : tcon & ~2;
    else if (this.int0Prev === 1 && int0 === 0) tcon |= 2;
    this.int0Prev = int0;
    if ((tcon & 4) === 0) tcon = int1 === 0 ? tcon | 8 : tcon & ~8;
    else if (this.int1Prev === 1 && int1 === 0) tcon |= 8;
    this.int1Prev = int1;
    sfr[TCON] = tcon;

    // 3) 定时器 T0（计数发生在机器周期内，TF 置位后本周期末的轮询就能看到）
    const tmod = sfr[TMOD];
    const t0mode = tmod & 3;
    const t0run = (tcon & 0x10) !== 0 && ((tmod & 8) === 0 || int0 === 1); // TR0 + GATE(INT0)
    if ((tmod & 4) !== 0) {
      // 计数器模式：先应用上一拍识别到的跳变（本拍加 1），再采样本拍引脚识别新跳变（下一拍加 1）
      if (this.t0Pend && t0run) {
        this.t0Pend = false;
        this.incT0();
      }
      if (this.t0PinPrev === 1 && t0pin === 0) this.t0Pend = true;
      this.t0PinPrev = t0pin;
    } else if (t0run) {
      this.incT0();
    }
    if (t0mode === 3 && (tcon & 0x40) !== 0) this.incTH0(); // 方式3：TH0 由 TR1 控制

    // 定时器 T1（方式3 = 保持；T0 在方式3 时 T1 溢出只进串口、不置 TF1）
    let t1Ovf = false;
    const t1mode = (tmod >> 4) & 3;
    if (t1mode !== 3) {
      const t1run = (tcon & 0x40) !== 0 && ((tmod & 0x80) === 0 || int1 === 1); // TR1 + GATE(INT1)
      if ((tmod & 0x40) !== 0) {
        // 先应用上一拍的挂起加 1，再采本拍边沿（同 T0）
        if (this.t1Pend && t1run) {
          this.t1Pend = false;
          t1Ovf = this.incT1();
        }
        if (this.t1PinPrev === 1 && t1pin === 0) this.t1Pend = true;
        this.t1PinPrev = t1pin;
      } else if (t1run) {
        t1Ovf = this.incT1();
      }
      if (t1Ovf && t0mode !== 3) sfr[TCON] |= 0x80; // TF1
    }

    // 定时器 T2（8052）
    let t2Ovf = false;
    let t2con = sfr[T2CON];
    if ((t2con & 0x04) !== 0) {
      // TR2
      if ((t2con & 0x02) !== 0) {
        // C/T2=1：T2 引脚（P1.0）计数（先应用挂起加 1，再采本拍边沿，同 T0）
        if (this.t2Pend) {
          this.t2Pend = false;
          t2Ovf = this.incT2();
        }
        if (this.t2PinPrev === 1 && t2pin === 0) this.t2Pend = true;
        this.t2PinPrev = t2pin;
      } else {
        t2Ovf = this.incT2();
      }
    }
    // T2EX（P1.1）下降沿：捕获 / 重装 / 只置 EXF2（波特率模式下不重装——推断，见 NOTES）
    if ((t2con & 0x08) !== 0 && this.t2exPrev === 1 && t2expin === 0) {
      t2con = sfr[T2CON];
      if ((t2con & 0x30) !== 0) {
        sfr[T2CON] = t2con | 0x40; // EXF2
      } else if ((t2con & 1) !== 0) {
        // 捕获：TH2/TL2 → RCAP2H/RCAP2L
        sfr[0xca] = sfr[0xcc];
        sfr[0xcb] = sfr[0xcd];
        sfr[T2CON] = t2con | 0x40;
      } else {
        // 自动重装：立即重装
        sfr[0xcc] = sfr[0xca];
        sfr[0xcd] = sfr[0xcb];
        sfr[T2CON] = t2con | 0x40;
      }
    }
    this.t2exPrev = t2expin;
    // T2 溢出的收尾（incT2 里已区分模式处理 TF2/重装，这里只透传溢出给串口）

    // 3.5) 看门狗计数（STC89C52RC）：使能后每个机器周期 +1；空闲模式下 IDLE_WDT=0 暂停
    //（掉电停表——halted 时 tickCycle 根本不会被调）。数满了先挂 wdtFirePend，等指令边界再做复位，
    // 不在指令中间掀机器状态
    if (this.wdtOn && (!this._idle || this.wdtIdle)) {
      this.wdtCounter++;
      if (this.wdtCounter >= this.wdtLimit) {
        this.wdtCounter = this.wdtLimit;
        this.wdtFirePend = true;
      }
    }

    // 4) 串口
    this.tickSerial(cyc, t1Ovf, t2Ovf);

    // 5) 空闲唤醒：任何已使能（单独使能位打开）的中断标志都会唤醒，且这一拍不响应
    if (this._idle) {
      const ie = sfr[IE];
      const scon = sfr[SCON];
      const t2c = sfr[T2CON];
      const wake =
        (((ie & 0x01) !== 0 && (sfr[TCON] & 0x02) !== 0) ||
          ((ie & 0x02) !== 0 && (sfr[TCON] & 0x20) !== 0) ||
          ((ie & 0x04) !== 0 && (sfr[TCON] & 0x08) !== 0) ||
          ((ie & 0x08) !== 0 && (sfr[TCON] & 0x80) !== 0) ||
          ((ie & 0x10) !== 0 && (scon & 0x03) !== 0) ||
          ((ie & 0x20) !== 0 && (t2c & 0xc0) !== 0));
      if (wake) {
        this._idle = false;
        this.pollBlockUntil = cyc + 1;
      }
    }

    // 6) 轮询中断（标志被采样识别）
    this.pollNow(cyc);
  }

  private incT0(): void {
    const sfr = this.sfr;
    switch (sfr[TMOD] & 3) {
      case 0: {
        // 13 位（TL0 低 5 位 + TH0 8 位）
        const v = (((sfr[0x8c] << 5) | (sfr[0x8a] & 0x1f)) + 1) & 0x1fff;
        sfr[0x8a] = v & 0x1f;
        sfr[0x8c] = v >> 5;
        if (v === 0) sfr[TCON] |= 0x20; // TF0
        break;
      }
      case 1: {
        const v = (((sfr[0x8c] << 8) | sfr[0x8a]) + 1) & 0xffff;
        sfr[0x8a] = v & 0xff;
        sfr[0x8c] = v >> 8;
        if (v === 0) sfr[TCON] |= 0x20;
        break;
      }
      case 2: {
        // 8 位自动重装
        sfr[0x8a] = (sfr[0x8a] + 1) & 0xff;
        if (sfr[0x8a] === 0) {
          sfr[0x8a] = sfr[0x8c];
          sfr[TCON] |= 0x20;
        }
        break;
      }
      default: {
        // 方式3：TL0 独立 8 位（TF0 归 TL0）
        sfr[0x8a] = (sfr[0x8a] + 1) & 0xff;
        if (sfr[0x8a] === 0) sfr[TCON] |= 0x20;
        break;
      }
    }
  }

  private incTH0(): void {
    // 方式3 的 TH0：只受 TR1 控制，溢出置 TF1
    const sfr = this.sfr;
    sfr[0x8c] = (sfr[0x8c] + 1) & 0xff;
    if (sfr[0x8c] === 0) sfr[TCON] |= 0x80;
  }

  /** @returns 是否溢出（溢出脉冲进串口波特率发生器） */
  private incT1(): boolean {
    const sfr = this.sfr;
    switch ((sfr[TMOD] >> 4) & 3) {
      case 0: {
        const v = (((sfr[0x8d] << 5) | (sfr[0x8b] & 0x1f)) + 1) & 0x1fff;
        sfr[0x8b] = v & 0x1f;
        sfr[0x8d] = v >> 5;
        return v === 0;
      }
      case 1: {
        const v = (((sfr[0x8d] << 8) | sfr[0x8b]) + 1) & 0xffff;
        sfr[0x8b] = v & 0xff;
        sfr[0x8d] = v >> 8;
        return v === 0;
      }
      default: {
        // 方式2 自动重装（方式3 不会走到这里）
        sfr[0x8b] = (sfr[0x8b] + 1) & 0xff;
        if (sfr[0x8b] === 0) {
          sfr[0x8b] = sfr[0x8d];
          return true;
        }
        return false;
      }
    }
  }

  /** @returns 是否溢出（溢出脉冲进串口波特率发生器；TF2/重装在此处理） */
  private incT2(): boolean {
    const sfr = this.sfr;
    const v = (((sfr[0xcd] << 8) | sfr[0xcc]) + 1) & 0xffff;
    sfr[0xcc] = v & 0xff;
    sfr[0xcd] = v >> 8;
    if (v !== 0) return false;
    const t2c = sfr[T2CON];
    if ((t2c & 0x30) !== 0) {
      // 波特率发生器：重装，不置 TF2
      sfr[0xcc] = sfr[0xca];
      sfr[0xcd] = sfr[0xcb];
    } else if ((t2c & 1) === 0) {
      // 自动重装
      sfr[0xcc] = sfr[0xca];
      sfr[0xcd] = sfr[0xcb];
      sfr[T2CON] = t2c | 0x80; // TF2
    } else {
      // 捕获模式：自由计数，只置 TF2
      sfr[T2CON] = t2c | 0x80;
    }
    return true;
  }

  // ================= 内部：串口 =================

  /** T1 溢出周期（机器周期）；方式3 = 0（不溢出） */
  private t1OverflowPeriod(): number {
    switch ((this.sfr[TMOD] >> 4) & 3) {
      case 0:
        return 8192;
      case 1:
        return 65536;
      case 2:
        return 256 - this.sfr[0x8d];
      default:
        return 0;
    }
  }

  /** 方式1/3 一个位时段的机器周期数（接收/发送共用）；@returns 0 表示波特率源没在跑 */
  private uartBitCycles(rx: boolean): number {
    const t2con = this.sfr[T2CON];
    const useT2 = rx ? (t2con & 0x20) !== 0 : (t2con & 0x10) !== 0; // RCLK / TCLK（在 T2CON 里）
    if (useT2) return (0x10000 - ((this.sfr[0xcb] << 8) | this.sfr[0xca])) * 16;
    const p = this.t1OverflowPeriod();
    if (p === 0) return 0;
    return p * ((this.sfr[PCON] & 0x80) !== 0 ? 16 : 32);
  }

  private serialTxStart(): void {
    if (this.txBusy) return; // 发送中再写 SBUF：只更新寄存器、不启动新帧（简化，见 NOTES）
    const scon = this.sfr[SCON];
    const mode = (((scon >> 7) & 1) << 1) | ((scon >> 6) & 1);
    this.txMode = mode;
    this.txNineBit = mode >= 2;
    this.txStage = 0;
    this.txOvfPhase = 0;
    this.txPhase = 0;
    this.txShift = this.sfr[SBUF] | (this.txNineBit ? (scon & 4) << 6 : 0); // TB8 放 bit8
    this.txBusy = true;
  }

  private tickSerial(cyc: number, t1Ovf: boolean, t2Ovf: boolean): void {
    const sfr = this.sfr;
    const scon = sfr[SCON];
    const mode = (((scon >> 7) & 1) << 1) | ((scon >> 6) & 1);
    const smod = (sfr[PCON] & 0x80) !== 0;

    // ---- 发送 ----
    if (this.txBusy) {
      if (this.txMode === 0) {
        // 方式0：TXD 输出移位时钟，每机器周期翻转一次，16 个边沿后置 TI（近似建模）
        this.txLevel = this.txLevel === 1 ? 0 : 1;
        this.io.serialTx?.(this.txLevel, cyc);
        if (++this.txStage >= 16) {
          this.txBusy = false;
          this.txStage = 0;
          sfr[SCON] |= 2; // TI
        }
      } else if (this.txMode === 2) {
        // 方式2：固定波特率 fosc/64（SMOD=1 时 /32）；位时长 = 64/12 或 32/12 机器周期，相位累加
        this.txPhase += 12;
        const thr = smod ? 32 : 64;
        if (this.txPhase >= thr) {
          this.txPhase -= thr;
          this.txSlotAdvance(cyc);
        }
      } else {
        // 方式1/3：波特率节拍由 T1（或 T2）溢出驱动（TCLK 在 T2CON 里）
        const useT2 = (sfr[T2CON] & 0x10) !== 0; // TCLK
        if (useT2 ? t2Ovf : t1Ovf) {
          const slots = useT2 ? 16 : smod ? 16 : 32;
          if (++this.txOvfPhase >= slots) {
            this.txOvfPhase = 0;
            this.txSlotAdvance(cyc);
          }
        }
      }
    }

    // ---- 接收 ----
    const level: 0 | 1 = this.io.serialRx ? this.io.serialRx(cyc) : 1;
    if (mode === 0) {
      // 方式0：REN=1 且 RI=0 开始收，每机器周期采一位（简化建模）
      if ((scon & 0x10) !== 0 && (scon & 1) === 0 && !this.rxBusy) {
        this.rxBusy = true;
        this.rxMode = 0;
        this.rxStage = 0;
        this.rxShift = 0;
      }
      if (this.rxBusy && this.rxMode === 0) {
        this.rxShift |= (level & 1) << this.rxStage;
        this.rxStage++;
        if (this.rxStage >= 8) {
          this.rxBusy = false;
          if ((this.sfr[SCON] & 1) === 0) {
            this.sfr[SBUF] = this.rxShift;
            this.sfr[SCON] |= 1; // RI
          }
        }
      }
    } else {
      if (!this.rxBusy) {
        // 起始位下降沿检测
        if ((scon & 0x10) !== 0 && this.rxPrev === 1 && level === 0) {
          const bc = this.uartBitCycles(true);
          if (bc > 0) {
            this.rxBusy = true;
            this.rxMode = mode;
            this.rxStage = 0;
            this.rxShift = 0;
            this.rxRb8 = 0;
            if (mode === 2) {
              this.rxWait = smod ? 32 : 64; // 相位累加（单位 1/12 机器周期）
              this.rxWaitPer = 12;
            } else {
              this.rxWait = bc >> 1; // 起始位中心
              this.rxWaitPer = 1;
            }
          }
        }
        this.rxPrev = level;
      } else {
        this.rxPrev = level;
        this.rxWait -= this.rxWaitPer;
        if (this.rxWait <= 0) this.rxStageEvent(level);
      }
    }
  }

  /** 接收状态机：到采样点（起始位中心 / 各位中心）事件 */
  private rxStageEvent(level: number): void {
    const sfr = this.sfr;
    if (this.rxStage === 0) {
      // 起始位中心：确认还是 0，否则当作假起始放弃
      if (level !== 0) {
        this.rxBusy = false;
        return;
      }
      this.rxStage = 1;
    } else if (this.rxStage <= 8) {
      // 数据位（低位先发）
      this.rxShift |= (level & 1) << (this.rxStage - 1);
      this.rxStage++;
      if (this.rxStage === 9 && this.rxMode < 2) this.rxStage = 10; // 方式1 没有 RB8
    } else if (this.rxStage === 9) {
      // 方式2/3 的第 9 位
      this.rxRb8 = level & 1;
      this.rxStage = 10;
    } else {
      // 停止位中心：提交或丢弃
      this.rxBusy = false;
      const scon = sfr[SCON];
      const sm2 = (scon & 0x20) !== 0;
      let valid = true;
      if (this.rxMode === 1 && sm2 && level !== 1) valid = false;
      if (this.rxMode >= 2 && sm2 && this.rxRb8 !== 1) valid = false;
      if (valid && (scon & 1) === 0) {
        sfr[SBUF] = this.rxShift;
        let sc = scon | 1; // RI
        if (this.rxMode >= 2) sc = (sc & ~4) | (this.rxRb8 << 2); // RB8
        sfr[SCON] = sc;
      }
      return;
    }
    // 下一个采样点
    if (this.rxMode === 2) {
      this.rxWait = ((this.sfr[PCON] & 0x80) !== 0 ? 32 : 64);
      this.rxWaitPer = 12;
    } else {
      const bc = this.uartBitCycles(true);
      this.rxWait = bc > 0 ? bc : 0x7fffffff; // 波特率源停了就不再推进
      this.rxWaitPer = 1;
    }
  }

  /** 发送状态机：前进一个位时段（方式1/2/3） */
  private txSlotAdvance(cyc: number): void {
    const st = this.txStage;
    if (st === 0) {
      // 起始位
      this.txLevel = 0;
      this.io.serialTx?.(0, cyc);
      this.txStage = 1;
      return;
    }
    if (st <= 8) {
      // 数据位，低位先发
      const bit = ((this.txShift >> (st - 1)) & 1) as 0 | 1;
      if (bit !== this.txLevel) {
        this.txLevel = bit;
        this.io.serialTx?.(bit, cyc);
      }
      this.txStage = st + 1;
      return;
    }
    if (this.txNineBit && st === 9) {
      // 第 9 位（TB8）
      const bit = ((this.txShift >> 8) & 1) as 0 | 1;
      if (bit !== this.txLevel) {
        this.txLevel = bit;
        this.io.serialTx?.(bit, cyc);
      }
      this.txStage = 10;
      return;
    }
    if (st <= 10) {
      // 停止位
      if (this.txLevel !== 1) {
        this.txLevel = 1;
        this.io.serialTx?.(1, cyc);
      }
      this.txStage = 11;
      return;
    }
    // 停止位时段结束 → TI
    this.txBusy = false;
    this.txStage = 0;
    this.sfr[SCON] |= 2;
  }

  // ================= 内部：中断 =================

  /** 各中断源当前的请求状态（自然优先级顺序） */
  private sourceRequests(): [boolean, boolean, boolean, boolean, boolean, boolean] {
    const sfr = this.sfr;
    const tcon = sfr[TCON];
    const scon = sfr[SCON];
    return [
      (tcon & 0x02) !== 0, // IE0
      (tcon & 0x20) !== 0, // TF0
      (tcon & 0x08) !== 0, // IE1
      (tcon & 0x80) !== 0, // TF1
      (scon & 0x03) !== 0, // RI | TI
      (sfr[T2CON] & 0xc0) !== 0, // TF2 | EXF2
    ];
  }

  /** 当前屏蔽级别（正在服务的最高优先级；没有任何 ISR 在跑时是 -1，基础优先级 0 也能响应） */
  private currentLevel(): number {
    let l = -1;
    for (const p of this.isrPrios) if (p > l) l = p;
    return l;
  }

  /** 每个机器周期末轮询：选出可响应的最高自然优先级中断源 */
  private pollNow(cyc: number): void {
    this.lastPollCycle = cyc;
    this.lastPollSrc = -1;
    if (cyc <= this.pollBlockUntil) return;
    const sfr = this.sfr;
    if ((sfr[IE] & 0x80) === 0) return; // EA=0
    const req = this.sourceRequests();
    const ie = sfr[IE];
    const ip = sfr[IP];
    const level = this.currentLevel();
    for (let i = 0; i < 6; i++) {
      if (!req[i] || (ie & (1 << i)) === 0) continue;
      const prio = (ip >> i) & 1;
      if (prio <= level) continue;
      this.lastPollSrc = i;
      return;
    }
  }

  /** 指令边界：响应被识别的中断（2 个机器周期的内部 LCALL），支持高优先级嵌套 */
  private tryServiceInterrupt(): void {
    if (this._halted || this._idle) return;
    if (this.lastPollCycle !== this._cycles) return; // 最近一拍没有轮询过（被屏蔽）
    const src = this.lastPollSrc;
    if (src < 0) return;
    const req = this.sourceRequests();
    if (!req[src]) return; // 标志刚被本条指令清掉
    const prio = (this.sfr[IP] >> src) & 1;
    if (prio <= this.currentLevel()) return;
    // 硬件 LCALL：2 个机器周期
    this.tickCycle();
    this.tickCycle();
    this.pushByte(this._pc & 0xff);
    this.pushByte((this._pc >> 8) & 0xff);
    this._pc = INT_VECTORS[src];
    // 硬件清标志：TF0/TF1 必清；边沿触发的 IE0/IE1 必清；RI/TI、TF2/EXF2 由软件清
    const sfr = this.sfr;
    if (src === 1) sfr[TCON] &= ~0x20;
    else if (src === 3) sfr[TCON] &= ~0x80;
    else if (src === 0 && (sfr[TCON] & 1) !== 0) sfr[TCON] &= ~0x02;
    else if (src === 2 && (sfr[TCON] & 4) !== 0) sfr[TCON] &= ~0x08;
    this.isrPrios.push(prio);
    this.tryServiceInterrupt(); // LCALL 期间可能出现更高优先级请求 → 立即嵌套
  }

  // ================= 内部：存储器 =================

  /** 直接寻址读（端口读引脚 —— 非“读-改-写”类指令一律读引脚） */
  private readDir(addr: number): number {
    if (addr < 0x80) return this.iram[addr];
    const pIdx = PORT_ADDRS.indexOf(addr);
    if (pIdx >= 0) return this.io.readPort(pIdx as PortIndex, this._cycles);
    if (!SFR_EXIST.has(addr)) {
      this.warn('unknown-sfr', addr);
      return 0;
    }
    return this.sfr[addr];
  }

  /** 读-改-写类指令的读：端口读锁存器 */
  private readLatchDir(addr: number): number {
    if (addr < 0x80) return this.iram[addr];
    if (!SFR_EXIST.has(addr)) {
      this.warn('unknown-sfr', addr);
      return 0;
    }
    return this.sfr[addr];
  }

  /** 直接寻址写（端口写锁存器 + 回调 io.writePort） */
  private writeDir(addr: number, v: number): void {
    if (addr < 0x80) {
      this.iram[addr] = v;
      return;
    }
    this.writeSfrVal(addr, v);
  }

  private writeSfrVal(addr: number, v: number): void {
    const pIdx = PORT_ADDRS.indexOf(addr);
    if (pIdx >= 0) {
      this.sfr[addr] = v;
      this.io.writePort?.(pIdx as PortIndex, v, this._cycles); // 指令最后一个机器周期生效
      return;
    }
    if (!SFR_EXIST.has(addr)) {
      this.warn('unknown-sfr', addr);
      return; // 写入丢弃
    }
    this.sfr[addr] = v;
    if (addr === ACC) {
      this.sfr[PSW] = (this.sfr[PSW] & 0xfe) | PARITY[v];
    }
    if (addr === IE || addr === IP) {
      // 改写 IE/IP 的指令结束的那一轮不马上响应新标志
      this.pollBlockUntil = this._cycles + 1;
    } else if (addr === SBUF) {
      this.serialTxStart();
    } else if (addr === PCON) {
      if (v & 0x02) {
        this._halted = true;
        this.warn('power-down', this._pc);
      } else if (v & 0x01) {
        this._idle = true;
        this.warn('idle', this._pc);
      }
    } else if (addr === WDT_CONTR) {
      this.applyWdtContr(v);
    }
  }

  /**
   * 写 WDT_CONTR 的落盘（写 0xE1）。手册 §2.2.4：
   *  - EN_WDT（bit5）写 1 启动；启动后再写 0 关不掉（只能冷启动）；
   *  - CLR_WDT（bit4）写 1 清计数（喂狗），该位硬件自动清 0；
   *  - IDLE_WDT（bit3）空闲模式计数开关；PS2..PS0（bit2..0）预分频档。
   * 简化（手册没细说、按最自然的理解）：已启动后重写 PS/IDLE 档照改（手册的喂狗写法就是写整个字节）；
   * 溢出标志 bit7 软件可写 0 清掉（手册没写 STC89 的标志怎么清，参照 STC15 同款标志的说明）。
   */
  private applyWdtContr(v: number): void {
    this.wdtPs = v & 7;
    this.wdtIdle = (v & 0x08) !== 0;
    if ((v & 0x20) !== 0) {
      if (!this.wdtOn) {
        // 首次启动：按这次写的分频档开始计数
        this.wdtOn = true;
        this.wdtCounter = 0;
      }
      this.wdtLimit = 32768 * WDT_PRESCALE[v & 7];
      if ((v & 0x10) !== 0) this.wdtCounter = 0; // 喂狗：清计数
    }
    // 有效值：CLR_WDT 位硬件自动清 0；EN 位以「是否已启动」为准（写 0 关不掉）
    this.sfr[WDT_CONTR] = (v & 0x8f) | (this.wdtOn ? 0x20 : 0);
  }

  /** 间接寻址读：iramSize 以内读 RAM，之外读回 FF */
  private readInd(addr: number): number {
    return addr < this.iramSize ? this.iram[addr] : 0xff;
  }

  private writeInd(addr: number, v: number): void {
    if (addr < this.iramSize) this.iram[addr] = v;
  }

  /** 栈读写（按间接寻址方式访问片内 RAM，8052 可以把栈放在高 128 字节） */
  private pushByte(v: number): void {
    const sp = (this.sfr[SP] + 1) & 0xff;
    this.sfr[SP] = sp;
    if (sp < this.iramSize) this.iram[sp] = v;
  }

  private popByte(): number {
    const sp = this.sfr[SP];
    const v = sp < this.iramSize ? this.iram[sp] : 0xff;
    this.sfr[SP] = (sp - 1) & 0xff;
    return v;
  }

  /** 位读。latch=true 读锁存器（读-改-写类），false 读引脚（端口）/寄存器（其它 SFR） */
  private readBit(addr: number, latch: boolean): number {
    if (addr & 0x80) {
      const byte = addr & 0xf8;
      const mask = 1 << (addr & 7);
      const pIdx = PORT_ADDRS.indexOf(byte);
      let v: number;
      if (pIdx >= 0) v = latch ? this.sfr[byte] : this.io.readPort(pIdx as PortIndex, this._cycles);
      else if (!SFR_EXIST.has(byte)) {
        this.warn('unknown-sfr', byte);
        return 0;
      } else v = this.sfr[byte];
      return (v & mask) !== 0 ? 1 : 0;
    }
    return (this.iram[0x20 + (addr >> 3)] & (1 << (addr & 7))) !== 0 ? 1 : 0;
  }

  /** 位写（RAM 位直接改；SFR 位读-改-写；端口位写锁存器并回调） */
  private writeBit(addr: number, bit: number): void {
    if (addr & 0x80) {
      const byte = addr & 0xf8;
      const mask = 1 << (addr & 7);
      if (PORT_ADDRS.indexOf(byte) >= 0) {
        this.writeSfrVal(byte, (this.sfr[byte] & ~mask) | (bit !== 0 ? mask : 0));
        return;
      }
      if (!SFR_EXIST.has(byte)) {
        this.warn('unknown-sfr', byte);
        return;
      }
      this.sfr[byte] = (this.sfr[byte] & ~mask) | (bit !== 0 ? mask : 0);
      return;
    }
    const byte = 0x20 + (addr >> 3);
    const mask = 1 << (addr & 7);
    this.iram[byte] = (this.iram[byte] & ~mask) | (bit !== 0 ? mask : 0);
  }

  // ================= 内部：ALU =================

  private aluAdd(a: number, b: number, c: number): void {
    const sfr = this.sfr;
    const r = a + b + c;
    const res = r & 0xff;
    let p = sfr[PSW] & ~0xc4; // 清 CY(80h) AC(40h) OV(04h)
    if (r > 0xff) p |= 0x80;
    if ((a & 0x0f) + (b & 0x0f) + c > 0x0f) p |= 0x40;
    if ((~(a ^ b) & (a ^ res) & 0x80) !== 0) p |= 0x04;
    sfr[PSW] = p;
    this.setAcc(res);
  }

  private aluSub(a: number, b: number, c: number): void {
    const sfr = this.sfr;
    const r = a - b - c;
    const res = r & 0xff;
    let p = sfr[PSW] & ~0xc4;
    if (r < 0) p |= 0x80;
    if ((a & 0x0f) - (b & 0x0f) - c < 0) p |= 0x40;
    if (((a ^ b) & (a ^ res) & 0x80) !== 0) p |= 0x04;
    sfr[PSW] = p;
    this.setAcc(res);
  }

  // ================= 内部：指令执行 =================

  private execInstruction(): StepInfo {
    const pc = this._pc;
    const code = this.code;
    const op = code[pc];
    const nCycles = OPCODE_CYCLES[op];
    for (let i = 0; i < nCycles; i++) this.tickCycle();

    const sfr = this.sfr;
    const iram = this.iram;
    const b1 = code[(pc + 1) & 0xffff];
    const b2 = code[(pc + 2) & 0xffff];
    const rb = ((sfr[PSW] >> 3) & 3) << 3; // 当前寄存器组基地址（0/8/10h/18h）
    let next = (pc + OPCODE_LEN[op]) & 0xffff;

    // AJMP / ACALL 两族（低 5 位 = 00101 / 10001，页号在操作码高位）
    if ((op & 0x1f) === 0x01) {
      next = ((pc + 2) & 0xf800) | ((op & 0xe0) << 3) | b1;
    } else if ((op & 0x1f) === 0x11) {
      next = ((pc + 2) & 0xf800) | ((op & 0xe0) << 3) | b1;
      this.pushByte((pc + 2) & 0xff);
      this.pushByte(((pc + 2) >> 8) & 0xff);
    } else {
      switch (op) {
        case 0x00:
        case 0xa5: // 未定义操作码按 NOP 处理
          if (op === 0xa5) this.warn('undefined-opcode', pc);
          break;

        // ---- 转移 ----
        case 0x02: // LJMP
          next = (b1 << 8) | b2;
          break;
        case 0x12: { // LCALL
          this.pushByte((pc + 3) & 0xff);
          this.pushByte(((pc + 3) >> 8) & 0xff);
          next = (b1 << 8) | b2;
          break;
        }
        case 0x22: { // RET
          // 压栈顺序是低字节在前、高字节在后（栈顶是高字节），弹出时先高后低
          const hi = this.popByte();
          const lo = this.popByte();
          next = (hi << 8) | lo;
          break;
        }
        case 0x32: { // RETI：结束的那一轮不马上响应新标志
          const hi = this.popByte();
          const lo = this.popByte();
          next = (hi << 8) | lo;
          this.isrPrios.pop();
          this.pollBlockUntil = this._cycles + 1;
          break;
        }
        case 0x80: // SJMP
          next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;
        case 0x73: // JMP @A+DPTR
          next = (this.dptr + sfr[ACC]) & 0xffff;
          break;

        // ---- 条件跳转 ----
        case 0x10: { // JBC bit,rel：读锁存器、测试后清位
          const was = this.readBit(b1, true);
          if (was !== 0) this.writeBit(b1, 0);
          if (was !== 0) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }
        case 0x20: // JB
          if (this.readBit(b1, false) !== 0) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        case 0x30: // JNB
          if (this.readBit(b1, false) === 0) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        case 0x40: // JC
          if ((sfr[PSW] & 0x80) !== 0) next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;
        case 0x50: // JNC
          if ((sfr[PSW] & 0x80) === 0) next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;
        case 0x60: // JZ
          if (sfr[ACC] === 0) next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;
        case 0x70: // JNZ
          if (sfr[ACC] !== 0) next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;

        // ---- CJNE ----
        case 0xb4: { // CJNE A,#imm,rel
          const v1 = sfr[ACC];
          const v2 = b1;
          sfr[PSW] = (sfr[PSW] & ~0x80) | (v1 < v2 ? 0x80 : 0);
          if (v1 !== v2) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }
        case 0xb5: { // CJNE A,direct,rel
          const v1 = sfr[ACC];
          const v2 = this.readDir(b1);
          sfr[PSW] = (sfr[PSW] & ~0x80) | (v1 < v2 ? 0x80 : 0);
          if (v1 !== v2) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }
        case 0xb6:
        case 0xb7: { // CJNE @Ri,#imm,rel
          const v1 = this.readInd(iram[rb + (op & 1)]);
          const v2 = b1;
          sfr[PSW] = (sfr[PSW] & ~0x80) | (v1 < v2 ? 0x80 : 0);
          if (v1 !== v2) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }
        case 0xb8:
        case 0xb9:
        case 0xba:
        case 0xbb:
        case 0xbc:
        case 0xbd:
        case 0xbe:
        case 0xbf: { // CJNE Rn,#imm,rel
          const v1 = iram[rb + (op & 7)];
          const v2 = b1;
          sfr[PSW] = (sfr[PSW] & ~0x80) | (v1 < v2 ? 0x80 : 0);
          if (v1 !== v2) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }

        // ---- DJNZ ----
        case 0xd5: { // DJNZ direct,rel（读锁存器）
          const v = this.readLatchDir(b1) - 1;
          this.writeDir(b1, v & 0xff);
          if (v !== 0) next = (pc + 3 + ((b2 << 24) >> 24)) & 0xffff;
          break;
        }
        case 0xd8:
        case 0xd9:
        case 0xda:
        case 0xdb:
        case 0xdc:
        case 0xdd:
        case 0xde:
        case 0xdf: { // DJNZ Rn,rel
          const r = rb + (op & 7);
          const v = (iram[r] - 1) & 0xff;
          iram[r] = v;
          if (v !== 0) next = (pc + 2 + ((b1 << 24) >> 24)) & 0xffff;
          break;
        }

        // ---- 算术 ----
        case 0x04: // INC A
          this.setAcc(sfr[ACC] + 1);
          break;
        case 0x05: // INC direct（读锁存器）
          this.writeDir(b1, (this.readLatchDir(b1) + 1) & 0xff);
          break;
        case 0x06:
        case 0x07: { // INC @Ri
          const ad = iram[rb + (op & 1)];
          this.writeInd(ad, (this.readInd(ad) + 1) & 0xff);
          break;
        }
        case 0x08:
        case 0x09:
        case 0x0a:
        case 0x0b:
        case 0x0c:
        case 0x0d:
        case 0x0e:
        case 0x0f: { // INC Rn
          const r = rb + (op & 7);
          iram[r] = (iram[r] + 1) & 0xff;
          break;
        }
        case 0x14: // DEC A
          this.setAcc(sfr[ACC] - 1);
          break;
        case 0x15: // DEC direct（读锁存器）
          this.writeDir(b1, (this.readLatchDir(b1) - 1) & 0xff);
          break;
        case 0x16:
        case 0x17: { // DEC @Ri
          const ad = iram[rb + (op & 1)];
          this.writeInd(ad, (this.readInd(ad) - 1) & 0xff);
          break;
        }
        case 0x18:
        case 0x19:
        case 0x1a:
        case 0x1b:
        case 0x1c:
        case 0x1d:
        case 0x1e:
        case 0x1f: { // DEC Rn
          const r = rb + (op & 7);
          iram[r] = (iram[r] - 1) & 0xff;
          break;
        }
        case 0x24: // ADD A,#imm
          this.aluAdd(sfr[ACC], b1, 0);
          break;
        case 0x25: // ADD A,direct
          this.aluAdd(sfr[ACC], this.readDir(b1), 0);
          break;
        case 0x26:
        case 0x27: // ADD A,@Ri
          this.aluAdd(sfr[ACC], this.readInd(iram[rb + (op & 1)]), 0);
          break;
        case 0x28:
        case 0x29:
        case 0x2a:
        case 0x2b:
        case 0x2c:
        case 0x2d:
        case 0x2e:
        case 0x2f: // ADD A,Rn
          this.aluAdd(sfr[ACC], iram[rb + (op & 7)], 0);
          break;
        case 0x34: // ADDC A,#imm
          this.aluAdd(sfr[ACC], b1, sfr[PSW] >> 7);
          break;
        case 0x35: // ADDC A,direct
          this.aluAdd(sfr[ACC], this.readDir(b1), sfr[PSW] >> 7);
          break;
        case 0x36:
        case 0x37: // ADDC A,@Ri
          this.aluAdd(sfr[ACC], this.readInd(iram[rb + (op & 1)]), sfr[PSW] >> 7);
          break;
        case 0x38:
        case 0x39:
        case 0x3a:
        case 0x3b:
        case 0x3c:
        case 0x3d:
        case 0x3e:
        case 0x3f: // ADDC A,Rn
          this.aluAdd(sfr[ACC], iram[rb + (op & 7)], sfr[PSW] >> 7);
          break;
        case 0x94: // SUBB A,#imm
          this.aluSub(sfr[ACC], b1, sfr[PSW] >> 7);
          break;
        case 0x95: // SUBB A,direct
          this.aluSub(sfr[ACC], this.readDir(b1), sfr[PSW] >> 7);
          break;
        case 0x96:
        case 0x97: // SUBB A,@Ri
          this.aluSub(sfr[ACC], this.readInd(iram[rb + (op & 1)]), sfr[PSW] >> 7);
          break;
        case 0x98:
        case 0x99:
        case 0x9a:
        case 0x9b:
        case 0x9c:
        case 0x9d:
        case 0x9e:
        case 0x9f: // SUBB A,Rn
          this.aluSub(sfr[ACC], iram[rb + (op & 7)], sfr[PSW] >> 7);
          break;
        case 0x84: { // DIV AB（除零：CY=0、OV=1、A/B 保持原值，按 ucsim 0.8.2 实测建模）
          const a = sfr[ACC];
          const b = sfr[B];
          if (b !== 0) {
            this.setAcc((a / b) | 0);
            sfr[B] = a % b;
            sfr[PSW] &= ~0x84;
          } else {
            sfr[PSW] = (sfr[PSW] & ~0x80) | 0x04;
          }
          break;
        }
        case 0xa4: { // MUL AB
          const prod = sfr[ACC] * sfr[B];
          this.setAcc(prod & 0xff);
          sfr[B] = (prod >> 8) & 0xff;
          sfr[PSW] = (sfr[PSW] & ~0x84) | (prod > 0xff ? 0x04 : 0);
          break;
        }
        case 0xa3: { // INC DPTR
          const v = (this.dptr + 1) & 0xffff;
          sfr[0x82] = v & 0xff;
          sfr[0x83] = v >> 8;
          break;
        }
        case 0xd4: {
          // DA A（十进制调整；AC 不变；第一次 +6 的位 7 进位 → CY，按真芯片/ucsim 实测）
          let r = sfr[ACC];
          const psw = sfr[PSW];
          let cy = psw & 0x80;
          if ((psw & 0x40) !== 0 || (r & 0x0f) > 9) {
            const t = r + 6;
            if (t > 0xff) cy = 0x80;
            r = t & 0xff;
          }
          if (cy !== 0 || (r & 0xf0) > 0x90) {
            r = (r + 0x60) & 0xff;
            cy = 0x80;
          }
          sfr[PSW] = (sfr[PSW] & ~0x80) | cy;
          this.setAcc(r);
          break;
        }

        // ---- 逻辑 ----
        case 0x42: // ORL direct,A（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) | sfr[ACC]);
          break;
        case 0x43: // ORL direct,#imm（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) | b2);
          break;
        case 0x52: // ANL direct,A（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) & sfr[ACC]);
          break;
        case 0x53: // ANL direct,#imm（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) & b2);
          break;
        case 0x62: // XRL direct,A（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) ^ sfr[ACC]);
          break;
        case 0x63: // XRL direct,#imm（读锁存器）
          this.writeDir(b1, this.readLatchDir(b1) ^ b2);
          break;
        case 0x44: // ORL A,#imm
          this.setAcc(sfr[ACC] | b1);
          break;
        case 0x45: // ORL A,direct
          this.setAcc(sfr[ACC] | this.readDir(b1));
          break;
        case 0x46:
        case 0x47: // ORL A,@Ri
          this.setAcc(sfr[ACC] | this.readInd(iram[rb + (op & 1)]));
          break;
        case 0x48:
        case 0x49:
        case 0x4a:
        case 0x4b:
        case 0x4c:
        case 0x4d:
        case 0x4e:
        case 0x4f: // ORL A,Rn
          this.setAcc(sfr[ACC] | iram[rb + (op & 7)]);
          break;
        case 0x54: // ANL A,#imm
          this.setAcc(sfr[ACC] & b1);
          break;
        case 0x55: // ANL A,direct
          this.setAcc(sfr[ACC] & this.readDir(b1));
          break;
        case 0x56:
        case 0x57: // ANL A,@Ri
          this.setAcc(sfr[ACC] & this.readInd(iram[rb + (op & 1)]));
          break;
        case 0x58:
        case 0x59:
        case 0x5a:
        case 0x5b:
        case 0x5c:
        case 0x5d:
        case 0x5e:
        case 0x5f: // ANL A,Rn
          this.setAcc(sfr[ACC] & iram[rb + (op & 7)]);
          break;
        case 0x64: // XRL A,#imm
          this.setAcc(sfr[ACC] ^ b1);
          break;
        case 0x65: // XRL A,direct
          this.setAcc(sfr[ACC] ^ this.readDir(b1));
          break;
        case 0x66:
        case 0x67: // XRL A,@Ri
          this.setAcc(sfr[ACC] ^ this.readInd(iram[rb + (op & 1)]));
          break;
        case 0x68:
        case 0x69:
        case 0x6a:
        case 0x6b:
        case 0x6c:
        case 0x6d:
        case 0x6e:
        case 0x6f: // XRL A,Rn
          this.setAcc(sfr[ACC] ^ iram[rb + (op & 7)]);
          break;
        case 0x72: // ORL C,bit（端口读引脚）
          if (this.readBit(b1, false) !== 0) sfr[PSW] |= 0x80;
          break;
        case 0x82: // ANL C,bit（端口读引脚）
          if (this.readBit(b1, false) === 0) sfr[PSW] &= ~0x80;
          break;
        case 0xa0: // ORL C,/bit
          if (this.readBit(b1, false) === 0) sfr[PSW] |= 0x80;
          break;
        case 0xb0: // ANL C,/bit
          if (this.readBit(b1, false) !== 0) sfr[PSW] &= ~0x80;
          break;
        case 0xb2: // CPL bit（读锁存器）
          this.writeBit(b1, this.readBit(b1, true) === 0 ? 1 : 0);
          break;
        case 0xb3: // CPL C
          sfr[PSW] ^= 0x80;
          break;
        case 0xc2: // CLR bit（读锁存器）
          this.writeBit(b1, 0);
          break;
        case 0xd2: // SETB bit（读锁存器）
          this.writeBit(b1, 1);
          break;
        case 0xc3: // CLR C
          sfr[PSW] &= ~0x80;
          break;
        case 0xd3: // SETB C
          sfr[PSW] |= 0x80;
          break;
        case 0x92: // MOV bit,C（读锁存器）
          this.writeBit(b1, sfr[PSW] >> 7);
          break;
        case 0xa2: // MOV C,bit（端口读引脚）
          if (this.readBit(b1, false) !== 0) sfr[PSW] |= 0x80;
          else sfr[PSW] &= ~0x80;
          break;

        // ---- 移位 / 累加器 ----
        case 0x03: // RR A
          this.setAcc((sfr[ACC] >> 1) | (sfr[ACC] << 7));
          break;
        case 0x13: { // RRC A
          const c = sfr[PSW] & 0x80;
          sfr[PSW] = (sfr[PSW] & ~0x80) | ((sfr[ACC] & 1) !== 0 ? 0x80 : 0);
          this.setAcc((sfr[ACC] >> 1) | c);
          break;
        }
        case 0x23: // RL A
          this.setAcc((sfr[ACC] << 1) | (sfr[ACC] >> 7));
          break;
        case 0x33: { // RLC A
          const c = sfr[PSW] & 0x80;
          sfr[PSW] = (sfr[PSW] & ~0x80) | ((sfr[ACC] & 0x80) !== 0 ? 0x80 : 0);
          this.setAcc((sfr[ACC] << 1) | (c >> 7));
          break;
        }
        case 0xc4: // SWAP A
          this.setAcc((sfr[ACC] << 4) | (sfr[ACC] >> 4));
          break;
        case 0xe4: // CLR A
          this.setAcc(0);
          break;
        case 0xf4: // CPL A
          this.setAcc(~sfr[ACC]);
          break;

        // ---- MOV ----
        case 0x74: // MOV A,#imm
          this.setAcc(b1);
          break;
        case 0x75: // MOV direct,#imm
          this.writeDir(b1, b2);
          break;
        case 0x76:
        case 0x77: // MOV @Ri,#imm
          this.writeInd(iram[rb + (op & 1)], b1);
          break;
        case 0x78:
        case 0x79:
        case 0x7a:
        case 0x7b:
        case 0x7c:
        case 0x7d:
        case 0x7e:
        case 0x7f: // MOV Rn,#imm
          iram[rb + (op & 7)] = b1;
          break;
        case 0x85: // MOV direct,direct（85 = 源在前、目的在后）
          this.writeDir(b2, this.readDir(b1));
          break;
        case 0x86:
        case 0x87: // MOV direct,@Ri
          this.writeDir(b1, this.readInd(iram[rb + (op & 1)]));
          break;
        case 0x88:
        case 0x89:
        case 0x8a:
        case 0x8b:
        case 0x8c:
        case 0x8d:
        case 0x8e:
        case 0x8f: // MOV direct,Rn
          this.writeDir(b1, iram[rb + (op & 7)]);
          break;
        case 0x90: // MOV DPTR,#imm16（高字节在前）
          sfr[0x82] = b2;
          sfr[0x83] = b1;
          break;
        case 0xa6:
        case 0xa7: // MOV @Ri,direct（第二组）
          this.writeInd(iram[rb + (op & 1)], this.readDir(b1));
          break;
        case 0xa8:
        case 0xa9:
        case 0xaa:
        case 0xab:
        case 0xac:
        case 0xad:
        case 0xae:
        case 0xaf: // MOV Rn,direct（第二组）
          iram[rb + (op & 7)] = this.readDir(b1);
          break;
        case 0xe5: // MOV A,direct（端口读引脚）
          this.setAcc(this.readDir(b1));
          break;
        case 0xe6:
        case 0xe7: // MOV A,@Ri
          this.setAcc(this.readInd(iram[rb + (op & 1)]));
          break;
        case 0xe8:
        case 0xe9:
        case 0xea:
        case 0xeb:
        case 0xec:
        case 0xed:
        case 0xee:
        case 0xef: // MOV A,Rn
          this.setAcc(iram[rb + (op & 7)]);
          break;
        case 0xf5: // MOV direct,A
          this.writeDir(b1, sfr[ACC]);
          break;
        case 0xf6:
        case 0xf7: // MOV @Ri,A
          this.writeInd(iram[rb + (op & 1)], sfr[ACC]);
          break;
        case 0xf8:
        case 0xf9:
        case 0xfa:
        case 0xfb:
        case 0xfc:
        case 0xfd:
        case 0xfe:
        case 0xff: // MOV Rn,A
          iram[rb + (op & 7)] = sfr[ACC];
          break;
        case 0x83: // MOVC A,@A+PC
          this.setAcc(code[(pc + 1 + sfr[ACC]) & 0xffff]);
          break;
        case 0x93: // MOVC A,@A+DPTR
          this.setAcc(code[(this.dptr + sfr[ACC]) & 0xffff]);
          break;

        // ---- XCH / PUSH / POP ----
        case 0xc5: { // XCH A,direct
          const v = this.readDir(b1);
          this.writeDir(b1, sfr[ACC]);
          this.setAcc(v);
          break;
        }
        case 0xc6:
        case 0xc7: { // XCH A,@Ri
          const ad = iram[rb + (op & 1)];
          const v = this.readInd(ad);
          this.writeInd(ad, sfr[ACC]);
          this.setAcc(v);
          break;
        }
        case 0xc8:
        case 0xc9:
        case 0xca:
        case 0xcb:
        case 0xcc:
        case 0xcd:
        case 0xce:
        case 0xcf: { // XCH A,Rn
          const r = rb + (op & 7);
          const v = iram[r];
          iram[r] = sfr[ACC];
          this.setAcc(v);
          break;
        }
        case 0xd6:
        case 0xd7: { // XCHD A,@Ri（低 4 位交换）
          const ad = iram[rb + (op & 1)];
          const v = this.readInd(ad);
          this.writeInd(ad, (v & 0xf0) | (sfr[ACC] & 0x0f));
          this.setAcc((sfr[ACC] & 0xf0) | (v & 0x0f));
          break;
        }
        case 0xc0: // PUSH direct
          this.pushByte(this.readDir(b1));
          break;
        case 0xd0: { // POP direct
          const v = this.popByte();
          this.writeDir(b1, v);
          break;
        }

        // ---- MOVX ----
        case 0xe0: { // MOVX A,@DPTR
          this.setAcc(this.readXram(this.dptr));
          break;
        }
        case 0xf0: // MOVX @DPTR,A
          this.writeXram(this.dptr, sfr[ACC]);
          break;
        case 0xe2:
        case 0xe3: { // MOVX A,@Ri（高 8 位取 P2 锁存器）
          const ad = (sfr[0xa0] << 8) | iram[rb + (op & 1)];
          this.setAcc(this.readXram(ad));
          break;
        }
        case 0xf2:
        case 0xf3: { // MOVX @Ri,A
          const ad = (sfr[0xa0] << 8) | iram[rb + (op & 1)];
          this.writeXram(ad, sfr[ACC]);
          break;
        }

        default:
          // 剩下的操作码全部是 AJMP/ACALL（前面已处理），理论上到不了这里
          break;
      }
    }

    this._pc = next;
    const info: StepInfo = { pc, op, cycles: nCycles };
    if (this.onInstruction !== undefined) this.onInstruction(info);
    if (this.wdtFirePend) {
      // 看门狗在这条指令的机器周期里数满了：指令边界上做复位（PC 归 0、寄存器复位、RAM 保持），
      // 旧上下文里挂起的中断不再响应
      this.doWdtReset();
      return info;
    }
    this.tryServiceInterrupt();
    return info;
  }

  private readXram(addr: number): number {
    if (this.xramSize === 0) {
      this.warn('no-xram', this._pc);
      return 0xff;
    }
    return addr < this.xramSize ? this.xram[addr] : 0xff;
  }

  private writeXram(addr: number, v: number): void {
    if (this.xramSize === 0) {
      this.warn('no-xram', this._pc);
      return;
    }
    if (addr < this.xramSize) this.xram[addr] = v;
  }
}
