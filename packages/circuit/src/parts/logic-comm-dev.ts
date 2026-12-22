/**
 * 74HC595 移位寄存器 和 USB 转串口（串口终端）模块。
 */
import { BaseDevice, EdgeTracker, type StampSink } from '../internal/device';

// ───────────────────────── 74HC595 ─────────────────────────

export class Hc595Device extends BaseDevice {
  override readonly isSequential = true; // 移位/锁存按时钟沿走：同一种电平脉冲重复出现是新的沿，不走签名去重
  private shift = 0; // 移位寄存器（bit0 先进）
  private latch = 0; // 输出锁存
  private q7s = 0; // 串行输出（最后一级）
  private readonly et = new EdgeTracker(this, ['ds', 'shcp', 'stcp', 'oe', 'mr']);

  override reset(): void {
    this.shift = 0;
    this.latch = 0;
    this.q7s = 0;
    this.lastOut = 0;
  }

  private oeLow(): boolean {
    return this.et.level01('oe', 1) === 0; // /OE 低电平有效
  }

  /** 当前往 q0~q7 输出的位图（/OE 无效时全 0 = 高阻） */
  private outBits(): number {
    return this.oeLow() ? this.latch : 0;
  }

  override sync(): boolean {
    this.et.begin();
    let changed = false;
    const mrLow = this.et.level01('mr', 1) === 0;
    if (mrLow && this.shift !== 0) {
      this.shift = 0;
      this.q7s = 0;
      changed = true;
    }
    if (!mrLow && this.et.rose('shcp')) {
      this.shift = ((this.shift << 1) | this.et.level01('ds', 0)) & 0xff;
      this.q7s = (this.shift >> 7) & 1;
      changed = true;
    }
    if (this.et.rose('stcp')) {
      const nb = this.shift;
      if (nb !== this.latch) {
        this.latch = nb;
        changed = true;
      }
    }
    // /OE 变化也会让输出变
    const before = this.lastOut;
    const now = this.outBits();
    if (before !== now) changed = true;
    this.lastOut = now;
    this.et.end();
    return changed;
  }
  private lastOut = 0;

  override stamp(s: StampSink): void {
    const g = 1 / 50; // 推挽 ≈50Ω
    const drive = this.oeLow();
    for (let i = 0; i < 8; i++) {
      const n = this.host.node(`q${i}`);
      if (!drive) {
        // /OE 无效：Q0~Q7 高阻（真芯片此时不驱动。原来误打成 50Ω 对地下拉，
        // 会让「VCC—电阻—LED—Q0」这种上拉接法在 /OE 高时假亮）
        s.g(n, 0, 1e-9);
        continue;
      }
      s.g(n, 0, g);
      if ((this.outBits() >> i) & 1) s.i(0, n, this.host.vcc * g);
    }
    const n7 = this.host.node('q7s');
    s.g(n7, 0, g);
    if (this.q7s) s.i(0, n7, this.host.vcc * g);
    // 控制脚本身是高阻输入
    for (const p of ['ds', 'shcp', 'stcp', 'oe', 'mr']) s.g(this.host.node(p), 0, 1e-7);
  }

  override pinCurrent(pin: string): number {
    const v = this.host.v(pin);
    if (!Number.isFinite(v)) return 0;
    if (pin === 'q7s') return (this.q7s ? this.host.vcc - v : -v) * 0.02 * 1000;
    if (pin.startsWith('q')) {
      if (!this.oeLow()) return 0; // 高阻：不吸不放
      const i = Number(pin.slice(1));
      const bit = (this.outBits() >> i) & 1;
      return (bit ? this.host.vcc - v : -v) * 0.02 * 1000;
    }
    return 0;
  }

  override view(): unknown {
    const out = [];
    for (let i = 0; i < 8; i++) out.push(((this.outBits() >> i) & 1) === 1);
    return { outputs: out };
  }
}

// ───────────────────────── USB 转串口（串口终端） ─────────────────────────

export class UartDevice extends BaseDevice {
  readonly brand = 'uart';
  override readonly isSequential = true; // 收发状态机按位前进：不走签名去重

  // 发送（模块 → 单片机 RXD）
  private txQueue: number[] = [];
  private txFrame: number[] | null = null; // 10 位：起始 + 8 数据(低位先) + 停止
  private txIdx = 0;
  private txLevel = 1;
  private nextTxAt = 0;

  // 接收（单片机 TXD → 模块）
  private rxState: 'idle' | 'rx' = 'idle';
  private rxStart = 0;
  private rxBitIdx = 0; // 0..7 数据，8 = 停止位
  private rxShifter = 0;
  private rxBaudCyc = 0;
  private nextRxAt = 0;
  private lastFall = -1;

  /** 自动测到的波特率（0 = 还没测到） */
  private measuredBaud = 0;
  private lastBaud = 0;
  /** 连续停位校验失败的帧数（自动波特率据此判断当前波特率错了，放宽窗口重测） */
  private rxFailStreak = 0;

  private readonly et = new EdgeTracker(this, ['rxd']);

  override reset(): void {
    this.txQueue = [];
    this.txFrame = null;
    this.txIdx = 0;
    this.txLevel = 1;
    this.nextTxAt = 0;
    this.rxState = 'idle';
    this.rxStart = 0;
    this.rxBitIdx = 0;
    this.rxShifter = 0;
    this.rxBaudCyc = 0;
    this.nextRxAt = 0;
    this.lastFall = -1;
    this.measuredBaud = 0;
    this.lastBaud = 0;
    this.rxFailStreak = 0;
  }

  private bitCycles(baud: number): number {
    return Math.max(1, Math.round(this.host.clockHz / 12 / baud));
  }
  private txBaud(): number {
    return this.measuredBaud > 0 ? this.measuredBaud : this.host.num('defaultBaud', 9600, 50, 115200);
  }

  /** 界面往发送缓冲里塞文本。返回 true = 立刻有电气变化（要重解） */
  enqueue(text: string): boolean {
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0x3f;
      if (code > 0xff) {
        this.txQueue.push(0x3f); // 非 Latin-1 用 ? 代替
      } else {
        this.txQueue.push(code);
      }
    }
    if (this.txFrame === null && this.txQueue.length > 0) {
      this.startTx();
      return true;
    }
    return false;
  }

  private startTx(): void {
    const byte = this.txQueue.shift() ?? 0;
    const frame = [0]; // 起始位
    for (let i = 0; i < 8; i++) frame.push((byte >> i) & 1); // 低位先发
    frame.push(1); // 停止位
    this.txFrame = frame;
    this.txIdx = 0;
    this.txLevel = 0;
    this.nextTxAt = this.host.now + this.bitCycles(this.txBaud());
    this.lastBaud = this.txBaud();
  }

  private txStep(): boolean {
    if (this.txFrame === null) return false;
    this.txIdx++;
    if (this.txIdx >= 10) {
      // 一个字节发完
      if (this.txQueue.length > 0) {
        this.startTx();
        return true;
      }
      this.txFrame = null;
      if (this.txLevel !== 1) {
        this.txLevel = 1;
        return true;
      }
      return false;
    }
    const lv = this.txFrame[this.txIdx];
    this.nextTxAt += this.bitCycles(this.txBaud());
    if (lv !== this.txLevel) {
      this.txLevel = lv;
      return true;
    }
    return false;
  }

  private rxSample(): boolean {
    const l = this.host.logic('rxd');
    const bit = l === 'Z' ? 1 : l;
    if (this.rxBitIdx < 8) {
      this.rxShifter |= bit << this.rxBitIdx;
      this.rxBitIdx++;
      this.nextRxAt += this.rxBaudCyc;
      return false;
    }
    // 停止位
    this.rxState = 'idle';
    if (bit === 1) {
      const byte = this.rxShifter;
      this.lastBaud = Math.round(this.host.clockHz / 12 / this.rxBaudCyc);
      this.rxFailStreak = 0;
      this.host.emit({ type: 'serial-tx', text: String.fromCharCode(byte) });
    } else {
      // 停止位不是 1：波特率没对上，这个字节直接丢掉；连着丢说明当前波特率错了
      this.rxFailStreak++;
    }
    return false;
  }

  override sync(): boolean {
    this.et.begin();
    const l = this.et.level01('rxd', 1);
    const autoBaud = this.host.bool('autoBaud', true);
    if (this.et.fell('rxd')) {
      this.lastFall = this.host.now;
      if (this.rxState === 'idle') {
        // 起始位：按当前波特率安排采样点
        this.rxState = 'rx';
        this.rxStart = this.host.now;
        this.rxBitIdx = 0;
        this.rxShifter = 0;
        this.rxBaudCyc = this.bitCycles(this.txBaud());
        this.nextRxAt = this.rxStart + Math.round(this.rxBaudCyc * 1.5);
      }
    }
    if (this.et.rose('rxd') && autoBaud) {
      // 起始位宽度估波特率：起始位后面紧跟 1 的话，低电平宽度正好 1 位。
      // 平时只接受「0.6~1.7 × 当前波特率」的脉冲（防毛刺）；连着 ≥2 帧停位校验失败
      // 说明当前波特率真的错了（实测：defaultBaud=9600、实际 19200 时，1 位宽的脉冲
      // 只有期望值的一半，永远进不了窗口 → 波特率被锁死在错值上，一个字节都收不到），
      // 这时放宽窗口按脉冲宽度直接测，两三帧就能锁上正确值。
      const from = this.rxState === 'rx' && this.rxBitIdx === 0 ? this.rxStart : this.lastFall;
      if (from >= 0) {
        const width = this.host.now - from;
        if (width > 0) {
          const expect = this.bitCycles(this.txBaud());
          const near = width >= expect * 0.6 && width <= expect * 1.7;
          const baud = Math.round(this.host.clockHz / 12 / width);
          // 只接受合理范围内的数（600 ~ 115200）。
          // near   ：脉冲宽度和当前波特率相当（±60%）→ 正常校正；
          // streak ：连着 ≥2 帧停位失败 → 当前波特率错了，放宽下限按脉冲直测
          //          （defaultBaud=9600、实际 19200 时，1 位宽脉冲只有期望值一半，
          //           永远进不了 ±60% 窗口，旧代码会锁死在错值上一个字节都收不到）；
          // 没测到过（measuredBaud===0）：接受 ≤1.7× 期望位宽的窄脉冲（0xFF 这类
          // "起始位紧跟一串 1"的首帧当场测出），宽脉冲不收——不然 'H'（0x48）首帧
          // 的 4 位宽低脉冲会被误判成 2400，把本来对的 defaultBaud 带偏。
          const upper = width <= expect * 1.7 && width >= 4;
          if (baud >= 600 && baud <= 115200 && upper && (near || this.rxFailStreak >= 2 || this.measuredBaud === 0)) {
            this.measuredBaud = baud;
          }
        }
      }
    }
    this.et.end();
    return false;
  }

  override tick(): boolean {
    let changed = false;
    if (this.txFrame !== null && this.host.now >= this.nextTxAt) changed = this.txStep() || changed;
    if (this.rxState === 'rx' && this.host.now >= this.nextRxAt) {
      this.rxSample();
    }
    return changed;
  }

  override nextEvent(): number {
    let t = Number.POSITIVE_INFINITY;
    if (this.txFrame !== null) t = this.nextTxAt;
    if (this.rxState === 'rx' && this.nextRxAt < t) t = this.nextRxAt;
    return t;
  }

  override stamp(s: StampSink): void {
    // TXD 推挽输出（≈50Ω）
    const n = this.host.node('txd');
    s.g(n, 0, 0.02);
    if (this.txLevel === 1) s.i(0, n, this.host.vcc * 0.02);
    // RXD 高阻输入
    s.g(this.host.node('rxd'), 0, 1e-7);
  }

  override pinCurrent(pin: string): number {
    const v = this.host.v(pin);
    if (!Number.isFinite(v)) return 0;
    if (pin === 'txd') return (this.txLevel === 1 ? this.host.vcc - v : -v) * 0.02 * 1000;
    return 0;
  }

  override view(): unknown {
    return { baud: this.lastBaud, txd: this.txLevel };
  }

  baudView(): number {
    return this.lastBaud;
  }
}
