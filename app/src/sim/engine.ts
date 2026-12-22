/**
 * 仿真的“发动机”：8051 内核 + 电路引擎的对接和推进。不管定时器、不发消息。
 * 工作线程（worker.ts）按真实时间的节奏一遍遍调 tick()；
 * 自测工具可以直接调 runToCycle()，不限速地跑到某个时刻并定时取样（两边跑的是同一份代码）。
 *
 * 时间约定：内核和电路都用“机器周期”计时（1 个机器周期 = 12 个时钟）。
 * 电路里有定时行为的外设（LCD 指令执行、串口模块发位……）会登记“下一个事件在哪个周期”，
 * 所以跑的每一刀都跑到 min(时间预算, 下一个事件)，再让电路推进到那个周期。
 */
import { MCS51, type McuIo, type McuSnapshot, type McuWarning } from '@sncc/mcs51';
import { CircuitSim, sameWiring, type CircuitDoc } from '@sncc/circuit';
import { ScopeHub } from '../scope/sampler';
import type { LoadRequest, SimFrame, StoppedReason } from './protocol';

const MCU_TYPE = 'stc89c52rc';
/** 限速时最多隔这么久发一帧运行态 */
const FRAME_INTERVAL_MS = 50;
/** 单步“走到下一行”最多执行的指令数，超过认为这一行里在循环 */
const LOOP_BOUND = 20000;
/** 不限速时每一刀跑的机器周期数 */
const FREE_SLICE_CYCLES = 400000;
/** 限速时每一刀最多跑的机器周期数（约 65ms；留出空档，鼠标点按键这类操作才插得进来） */
const MAX_SLICE_CYCLES = 60000;
/**
 * 串口连续多长时间没有新电平才算“发完了”（单位：一个位的宽度），这时候才把 TXD 交还口线。
 * 必须大于一帧里最长的不变段：连续发送时一帧里最长 9 位不变（起始位 + 8 个 1，或者起始位 + 8 个 0），所以取 10.5。
 * ★12-17 以前是“2.5 个估计位宽”：连续 4 个相同的位（回车、换行、字母高位的 0……）就被当成发完了，
 *   在一帧中间把线交还口线（锁存器是 1）→ 线被拉高，后面的 0 被电脑那头读成 1。
 *   界面冒烟抓到：单片机发 "AB\r\nCD\r\n"，串口面板收到 41 42 0A 20 20…（app/tests/uartTxText.test.ts）
 */
const TX_IDLE_BITS = 10.5;
/**
 * 按下的最短保持（仿真时间的毫秒数）。按下以后仿真时间里还没按满这么久就松开的（手很快；或者界面卡了一下，
 * 按下和松开挤在一起送到工作线程——12-18 冒烟里「瞬间点一下」在机器忙时漏过一次），松开推迟到按满这么久：
 * 按键在电路里是「按下才通」的一段路，没人读它就等于没按。真按键按一下也至少十几毫秒。
 * ★12-19 改成看「按了多久」，不再看「中间跑没跑过刀」：挤在一起的按下和松开之间偶尔正好插进一刀
 *   （工作线程限速时约 4 毫秒一刀），那一刀只让按键通了约 4 毫秒，带消抖的例程把它当抖动扔了
 *   （整套冒烟 13 遍红 3 遍；app/tests/quick-click.test.ts）。
 */
export const MIN_PRESS_MS = 20;

export interface EngineEvents {
  onFrame?(frame: SimFrame): void;
  onSerial?(text: string): void;
  onWarning?(text: string): void;
  onNotice?(text: string): void;
  onStopped?(reason: StoppedReason, line: number | null, pc: number): void;
}

/** PC 对应哪一行源码（二分找“不大于 PC 的最后一个地址”） */
function lineAt(addrLines: Array<[number, number]>, addr: number): number | null {
  let lo = 0;
  let hi = addrLines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (addrLines[mid][0] <= addr) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  // 地址表只记“每行第一条指令”的地址：行与行之间、以及最后一个映射行之后的普通代码都不会入表。
  // 以前只认最后一条映射后 64 字节以内的 PC，程序停在延时函数里时「所在行」一直显示 —（R06 #8，
  // 实测流水灯大部分时间都落在延时循环 0x26b~0x26d 上）。放宽到 512 字节：够盖住常见的延时/库函数，
  // 跑飞（一路执行到没写过的程序区）仍然超出、不给行号
  if (ans < 0) return null;
  if (ans === addrLines.length - 1 && addr - addrLines[ans][0] > 512) return null;
  return addrLines[ans][1];
}

export class SimEngine {
  private mcu: MCS51 | null = null;
  private circuit: CircuitSim | null = null;
  private mcuId: string | null = null;
  private clockHz = 11_059_200;
  private addrLines: Array<[number, number]> = [];
  private _running = false;
  private _speed = 1;
  private t0 = 0;
  private cycles0 = 0;
  private seq = 0;
  private lastFrameAt = 0;
  private warnBurst: Record<string, number> = {};
  /** 运行中按下、还没松开的开关量操作：`元件\u0000操作名` → 按下时的机器周期 */
  private pressedAt = new Map<string, { cycle: number }>();
  /** 推迟的松开：仿真时间走到 until（机器周期）再松（见 MIN_PRESS_MS） */
  private deferredRelease: Array<{ partId: string; control: string; until: number }> = [];

  // 串口发送时 TXD（P3.1）被串口外设接管，结束后交还给口线锁存器
  private txActive = false;
  private lastTxCycle = -1;
  /** 这一轮发送里，相邻两次电平变化最短隔了几个周期（= 一个位的宽度；0 = 还量不出来） */
  private txBitGap = 0;

  private readonly io: McuIo;
  /** 正在取调试快照：这时候读端口只是“看一眼”，不该算成程序读了悬空脚 */
  private peeking = false;
  /** 示波器探头中枢（Q25）：采样钩子的落点都调它；没加探头时每个钩子都是一条分支直接返回 */
  readonly scope = new ScopeHub();
  /** 已经弹过提示的看门狗复位次数（Q23）：同一次复位只提示一遍 */
  private wdtNoticed = 0;

  constructor(private readonly ev: EngineEvents = {}) {
    this.io = {
      readPort: (port, cycle) => {
        this.scope.onCycle(cycle); // Q25 采样节拍：内核每个机器周期都从这里过一次（空闲模式也在走）
        const circuit = this.circuit;
        if (!circuit || !this.mcuId) return 0xff;
        return this.peeking && circuit.peekMcuPort ? circuit.peekMcuPort(this.mcuId, port, cycle) : circuit.readMcuPort(this.mcuId, port, cycle);
      },
      writePort: (port, latch, cycle) => {
        if (this.circuit && this.mcuId) this.circuit.onMcuPortWrite(this.mcuId, port, latch, cycle);
        this.scope.onSettleHint(cycle); // Q25：写口重新解算了电路，探头口线的电平在这里落准
      },
      serialTx: (level, cycle) => {
        if (!this.txActive && level === 0) {
          this.txActive = true;
          this.txBitGap = 0;
        }
        if (this.txActive && this.circuit && this.mcuId) this.circuit.setMcuPinDrive(this.mcuId, 'P31', level, cycle);
        if (this.lastTxCycle >= 0) {
          // 电平变化只发生在位的边界上，所以“最短的一次间隔”正好是一个位的宽度（只会等于或大于它，不会偏小）
          const d = cycle - this.lastTxCycle;
          if (d > 0 && d < 100000 && (this.txBitGap === 0 || d < this.txBitGap)) this.txBitGap = d;
        }
        this.lastTxCycle = cycle;
        this.scope.onSettleHint(cycle); // Q25：TXD 被接管 / 交还，探头在这里读准
      },
      serialRx: (cycle) => {
        const level = this.circuit && this.mcuId ? this.circuit.readMcuPort(this.mcuId, 3, cycle) : 0xff;
        return (level & 1) as 0 | 1;
      },
      onWarning: (w: McuWarning) => {
        // 同一种警告 2 秒内只报一次
        const now = Date.now();
        if (this.warnBurst[w.type] && now - this.warnBurst[w.type] < 2000) return;
        this.warnBurst[w.type] = now;
        this.ev.onWarning?.(w.message);
      },
    };
  }

  get running(): boolean {
    return this._running;
  }

  get speed(): number {
    return this._speed;
  }

  /** 复位以来走过的机器周期数（没装程序时是 0） */
  get cycles(): number {
    return this.mcu ? this.mcu.cycles : 0;
  }

  /** 最近一次复位的原因：power = 上电/重新装载，manual = 复位键（外部复位），wdt = 看门狗溢出（Q23） */
  get resetCause(): 'power' | 'manual' | 'wdt' {
    return this.mcu ? this.mcu.resetCause : 'power';
  }

  /** 装载程序以来看门狗复位了几次（Q23） */
  get wdtResets(): number {
    return this.mcu ? this.mcu.wdtResets : 0;
  }

  /** 一份片内 RAM 的拷贝（调试面板看内存用） */
  iram(): Uint8Array | null {
    return this.mcu ? this.mcu.iram.slice() : null;
  }

  /** 现在的这一帧运行态 */
  frame(): SimFrame {
    this.seq += 1;
    const mcu = this.mcu;
    const circuit = this.circuit;
    this.peeking = true;
    let snapshot: McuSnapshot | null = null;
    try {
      snapshot = mcu ? mcu.snapshot() : null;
    } finally {
      this.peeking = false;
    }
    return {
      snapshot,
      parts: circuit ? circuit.getStates() : {},
      issues: circuit ? circuit.getIssues() : [],
      line: mcu ? lineAt(this.addrLines, mcu.pc) : null,
      seq: this.seq,
    };
  }

  private postFrame(): void {
    this.lastFrameAt = performance.now();
    this.ev.onFrame?.(this.frame());
  }

  private stopped(reason: StoppedReason): void {
    this._running = false;
    this.flushReleases();
    this.postFrame();
    this.ev.onStopped?.(reason, this.mcu ? lineAt(this.addrLines, this.mcu.pc) : null, this.mcu ? this.mcu.pc : 0);
  }

  private resetTiming(): void {
    this.t0 = performance.now();
    this.cycles0 = this.mcu ? this.mcu.cycles : 0;
  }

  /** 换了程序 / 电路 / 复位：按下的记录和推迟的松开都作废（元件的运行态从头来） */
  private forgetPresses(): void {
    this.pressedAt.clear();
    this.deferredRelease = [];
  }

  /** 到点的推迟松开现在松（每一刀跑完调一次） */
  private releaseDue(): void {
    if (!this.deferredRelease.length || !this.circuit || !this.mcu) return;
    const now = this.mcu.cycles;
    if (!this.deferredRelease.some((r) => r.until <= now)) return;
    const rest: typeof this.deferredRelease = [];
    for (const r of this.deferredRelease) {
      if (r.until <= now) this.circuit.setControl(r.partId, r.control, false);
      else rest.push(r);
    }
    this.deferredRelease = rest;
    this.postFrame();
  }

  /** 不跑了（暂停 / 停在断点）：推迟的松开不等了，立刻松 */
  private flushReleases(): void {
    if (!this.deferredRelease.length) return;
    for (const r of this.deferredRelease) this.circuit?.setControl(r.partId, r.control, false);
    this.deferredRelease = [];
  }

  private releaseTx(cycle: number): void {
    if (!this.txActive) return;
    this.txActive = false;
    if (this.circuit && this.mcuId) this.circuit.setMcuPinDrive(this.mcuId, 'P31', null, cycle);
  }

  /** 现在装在仿真里的那份电路：setCircuit 拿它判断「是不是只是挪了挪」 */
  private loadedDoc: CircuitDoc | null = null;

  private findMcu(doc: CircuitDoc): string | null {
    const p = doc.parts.find((x) => x.type === MCU_TYPE);
    return p ? p.id : null;
  }

  private ensureCircuit(): CircuitSim {
    if (!this.circuit) {
      this.circuit = new CircuitSim();
      this.circuit.subscribe((e) => {
        if (e.type === 'serial-tx') this.ev.onSerial?.(e.text);
      });
    }
    return this.circuit;
  }

  /** 装入新程序（会复位一切） */
  load(req: LoadRequest): void {
    this._running = false;
    this.clockHz = req.clockHz;
    this.addrLines = req.addrLines ?? [];
    const circuit = this.ensureCircuit();
    this.mcuId = this.findMcu(req.circuit);
    this.loadedDoc = req.circuit;
    this.loadedDoc = req.circuit;
    this.loadedDoc = req.circuit;
    this.loadedDoc = req.circuit;
    this.loadedDoc = req.circuit;
    this.loadedDoc = req.circuit;
    circuit.load(req.circuit);
    circuit.start(this.clockHz);
    this.scope.attach(circuit, this.mcuId, this.clockHz); // Q25：探头换电路了，采样从头记
    this.txActive = false;
    this.lastTxCycle = -1;
    this.txBitGap = 0;
    this.forgetPresses();
    this.mcu = new MCS51(this.io, { clockHz: this.clockHz, xramSize: req.xramSize ?? 0, iramSize: 256 });
    this.mcu.loadHex(req.hex);
    this.mcu.reset();
    this.wdtNoticed = 0; // Q23：换了程序，看门狗复位提示从头算
    this.postFrame();
  }

  /** 改了电路（随时可以，元件的运行态会从头来）；原来在跑就接着跑 */
  setCircuit(doc: CircuitDoc, clockHz: number): void {
    if (!this.circuit) return;
    // 只是挪了位置 / 转了向 / 翻了面 / 改了标号：元件、属性、接线都没变 → 不重建，外围元件的运行态原样保住
    // （液晶上的字、电位器的位置、存储器里的数据），仿真时间接着走。以前任何改动都重建，挪一下液晶就清空。
    if (this.loadedDoc && this.clockHz === clockHz && sameWiring(this.loadedDoc, doc)) {
      this.circuit.retarget(doc);
      this.loadedDoc = doc;
      return;
    }
    const wasRunning = this._running;
    this._running = false;
    this.clockHz = clockHz;
    this.mcuId = this.findMcu(doc);
    this.forgetPresses();
    this.circuit.load(doc);
    this.circuit.start(this.clockHz);
    this.scope.attach(this.circuit, this.mcuId, this.clockHz); // Q25：探头换电路了，采样从头记
    this.txActive = false;
    this.loadedDoc = doc;
    this.postFrame();
    if (wasRunning && this.mcu) {
      this._running = true;
      this.resetTiming();
    }
  }

  run(): void {
    if (!this.mcu || this._running) return;
    // 现在正停在断点上：先迈过这一条，否则一跑又停
    if (this.mcu.breakpoints.size && this.mcu.breakpoints.has(this.mcu.pc)) this.mcu.step();
    this._running = true;
    this.resetTiming();
  }

  pause(): void {
    if (!this._running) return;
    this.mcu?.stop();
    this._running = false;
    this.flushReleases();
    this.postFrame();
    this.ev.onStopped?.('pause', this.mcu ? lineAt(this.addrLines, this.mcu.pc) : null, this.mcu ? this.mcu.pc : 0);
  }

  reset(): void {
    if (!this.mcu || !this.circuit) return;
    this.forgetPresses();
    this.mcu.reset('manual'); // Q23：复位键 = 外部复位，看门狗开着的话关不掉（真板同款）
    this.circuit.start(this.clockHz);
    this.scope.onCircuitReset(); // Q25：周期号从头算，采样清空
    this.txActive = false;
    this.lastTxCycle = -1;
    this.txBitGap = 0;
    if (!this._running) this.postFrame();
    else {
      this.t0 = performance.now();
      this.cycles0 = 0;
    }
  }

  /** 单步：一条指令，或走到下一行源码 */
  step(mode: 'instruction' | 'line'): void {
    if (!this.mcu || !this.circuit) return;
    this._running = false;
    if (mode === 'instruction') {
      this.mcu.step();
      this.circuit.advance(this.mcu.cycles);
      this.stopped('step');
      return;
    }
    const from = lineAt(this.addrLines, this.mcu.pc);
    let n = 0;
    do {
      this.mcu.step();
      this.circuit.advance(this.mcu.cycles);
      n += 1;
    } while (n < LOOP_BOUND && (lineAt(this.addrLines, this.mcu.pc) === from || lineAt(this.addrLines, this.mcu.pc) === null) && !this.mcu.halted);
    if (this.mcu.halted) {
      this.stopped('halted');
      return;
    }
    if (n >= LOOP_BOUND) {
      this.ev.onNotice?.('这一行执行了很久还没走完（可能在这一行里循环）。已停下，可以继续单步或点运行。');
      this.stopped('loop');
      return;
    }
    this.stopped('step');
  }

  setBreakpoints(addrs: number[]): void {
    if (!this.mcu) return;
    this.mcu.breakpoints.clear();
    for (const a of addrs) this.mcu.breakpoints.add(a);
  }

  setControl(partId: string, control: string, value: unknown): void {
    if (!this.circuit) return;
    // 运行中的开关量：仿真时间里还没按满 MIN_PRESS_MS 就松开的，松开推迟到按满（见那里的说明）。
    // 按满了的照原样松，不多按
    if (this._running && this.mcu && (value === true || value === false)) {
      const key = `${partId}\u0000${control}`;
      const perMs = this.clockHz / 12 / 1000;
      if (value) {
        // 又按下了：之前替它推迟的那次松开作废（真人 20 毫秒内点不了两下，碰上只能是挤在一起的重复事件）
        this.deferredRelease = this.deferredRelease.filter((r) => !(r.partId === partId && r.control === control));
        this.pressedAt.set(key, { cycle: this.mcu.cycles });
      } else {
        const at = this.pressedAt.get(key);
        this.pressedAt.delete(key);
        if (at && this.mcu.cycles - at.cycle < perMs * MIN_PRESS_MS) {
          this.deferredRelease.push({ partId, control, until: at.cycle + perMs * MIN_PRESS_MS });
          return;
        }
      }
    }
    this.setContact(partId, control, value);
  }

  /**
   * 照原样给电路，不做「最短按 MIN_PRESS_MS」的保险。给例程测试模拟真板触点抖动用（几毫秒的通、断）——
   * 消抖例程要靠这种短脉冲才验得出来；界面的按键操作不走这里，走 setControl（工作线程的 control 消息）
   */
  setContact(partId: string, control: string, value: unknown): void {
    if (!this.circuit) return;
    this.circuit.setControl(partId, control, value);
    this.scope.onSettleHint(this.cycles); // Q25：按键 / 拨杆也可能改探头看着的引脚
    if (!this._running) this.postFrame();
  }

  serialSend(partId: string, text: string): void {
    this.circuit?.serialSend(partId, text);
  }

  setSpeed(speed: number): void {
    // 改速度要以“现在”为基准重新起算，免得时间账对不上
    if (this.mcu) this.resetTiming();
    this._speed = speed;
  }

  /**
   * 跑一刀（限速时按真实时间的节奏，不限速时固定跑一整刀）。工作线程每隔几毫秒调一次。
   * 返回 false = 程序已经停住（断点 / 掉电 / 出错），调用方不用再排下一刀。
   */
  tick(): boolean {
    if (!this._running || !this.mcu || !this.circuit) return false;
    try {
      let limit: number;
      if (this._speed > 0) {
        const target = this.cycles0 + ((performance.now() - this.t0) * this.clockHz * this._speed) / 12 / 1000;
        const budget = Math.min(target - this.mcu.cycles, MAX_SLICE_CYCLES);
        if (budget < 1) return true;
        limit = this.mcu.cycles + budget;
      } else {
        limit = this.mcu.cycles + FREE_SLICE_CYCLES;
      }
      if (!this.slice(limit)) return false;
      this.releaseDue();
      if (performance.now() - this.lastFrameAt >= FRAME_INTERVAL_MS) this.postFrame();
      return true;
    } catch (err) {
      this.fail(err);
      return false;
    }
  }

  /**
   * 不限速地跑到 targetCycle（机器周期）为止，中途停住就提前结束。
   * sampleCycles > 0 时每隔这么多周期发一帧运行态。返回 true = 跑到了目标时刻。
   */
  runToCycle(targetCycle: number, sampleCycles = 0): boolean {
    if (!this._running || !this.mcu) return false;
    let nextSample = sampleCycles > 0 ? this.mcu.cycles + sampleCycles : Infinity;
    try {
      while (this._running) {
        if (this.mcu.cycles >= targetCycle) return true;
        const limit = Math.min(targetCycle, nextSample);
        if (!this.slice(limit)) return false;
        this.releaseDue();
        if (sampleCycles > 0 && this.mcu.cycles >= nextSample) {
          this.postFrame();
          nextSample = this.mcu.cycles + sampleCycles;
        }
      }
    } catch (err) {
      this.fail(err);
    }
    return false;
  }

  /** 跑一刀：跑到 limit（机器周期）或下一个电路事件，谁先到算谁。返回 false = 程序停住了 */
  private slice(limit: number): boolean {
    const mcu = this.mcu;
    const circuit = this.circuit;
    if (!mcu || !circuit) return false;
    circuit.advance(mcu.cycles);
    const ev = circuit.nextEventCycle();
    if (ev >= mcu.cycles && ev < limit) limit = ev;
    const reason = mcu.run(limit - mcu.cycles);
    circuit.advance(mcu.cycles);
    this.scope.onSettleHint(mcu.cycles); // Q25：这一刀里电路的定时事件可能改了引脚电平
    // 串口发完了（整整一帧的时间里没有新电平，见 TX_IDLE_BITS）就把 TXD 交还口线
    if (this.txActive && this.txBitGap > 0 && mcu.cycles - this.lastTxCycle > TX_IDLE_BITS * this.txBitGap) this.releaseTx(mcu.cycles);

    // Q23：这一刀里看门狗咬了人（程序从头开始跑，仿真继续，跟真板一样）。同一次复位只提示一遍
    if (mcu.resetCause === 'wdt' && this.wdtNoticed < mcu.wdtResets) {
      this.wdtNoticed = mcu.wdtResets;
      this.ev.onNotice?.('看门狗没喂，单片机自己复位了（程序从头开始跑）。喂狗的办法见「帮助」里的看门狗一节。');
    }

    if (reason === 'breakpoint') {
      this.stopped('breakpoint');
      return false;
    }
    if (reason === 'halted') {
      this.ev.onNotice?.('单片机进入了掉电模式（PCON.PD），程序停住了。点“复位”重新开始。');
      this.stopped('halted');
      return false;
    }
    return true;
  }

  /** 仿真途中出错：停住并告诉外界，别让异常把整个线程带死 */
  private fail(err: unknown): void {
    this._running = false;
    this.ev.onWarning?.(`仿真出了点问题：${(err as Error).message}`);
    this.ev.onStopped?.('error', this.mcu ? lineAt(this.addrLines, this.mcu.pc) : null, this.mcu ? this.mcu.pc : 0);
  }
}
