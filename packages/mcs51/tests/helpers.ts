/**
 * 测试公共工具。
 */
import { MCS51 } from '../src/index';
import type { McuIo, McuSnapshot, PortIndex } from '../src/types';

/** Intel HEX 编码（多段：[起始地址, 字节]） */
export function makeHexSegments(segments: [number, number[]][]): string {
  const out: string[] = [];
  for (const [base, bytes] of segments) {
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = bytes.slice(i, i + 16);
      const addr = base + i;
      const rec = [chunk.length, (addr >> 8) & 0xff, addr & 0xff, 0x00, ...chunk];
      const sum = rec.reduce((a, b) => a + b, 0) & 0xff;
      const chk = (0x100 - sum) & 0xff;
      out.push(
        ':' +
          rec.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('') +
          chk.toString(16).padStart(2, '0').toUpperCase(),
      );
    }
  }
  out.push(':00000001FF');
  return out.join('\r\n') + '\r\n';
}

/** Intel HEX 编码（从 0x0000 开始写一段机器码） */
export function makeHex(bytes: number[]): string {
  return makeHexSegments([[0, bytes]]);
}

export interface TestIoOptions {
  /** 引脚电平（每拍查询）：返回整字节电平；不设则引脚=锁存器 */
  pinOverride?: (port: PortIndex, cycle: number) => number;
  /** RXD 电平 */
  serialRx?: (cycle: number) => 0 | 1;
}

/**
 * 测试用 io：默认“引脚=锁存器”（与没接外部电路的 ucsim 一致）。
 * 记录 writePort 和 serialTx 的 (值, 周期)，供定点测试断言。
 */
export class TestIo implements McuIo {
  readonly latch: [number, number, number, number] = [0xff, 0xff, 0xff, 0xff];
  readonly writes: { port: PortIndex; value: number; cycle: number }[] = [];
  readonly tx: { level: 0 | 1; cycle: number }[] = [];
  readonly warnings: { type: string; message: string; pc: number }[] = [];
  private readonly opts: TestIoOptions;

  constructor(opts: TestIoOptions = {}) {
    this.opts = opts;
  }

  readPort(port: PortIndex, cycle: number): number {
    if (this.opts.pinOverride) return this.opts.pinOverride(port, cycle) & 0xff;
    return this.latch[port];
  }

  writePort(port: PortIndex, value: number, cycle: number): void {
    this.latch[port] = value;
    this.writes.push({ port, value, cycle });
  }

  serialTx(level: 0 | 1, cycle: number): void {
    this.tx.push({ level, cycle });
  }

  serialRx(cycle: number): 0 | 1 {
    return this.opts.serialRx ? this.opts.serialRx(cycle) : 1;
  }

  onWarning(warning: { type: string; message: string; pc: number }): void {
    this.warnings.push(warning);
  }
}

/** 装入一段机器码并复位 */
export function makeMcu(io: McuIo, bytes: number[], config?: ConstructorParameters<typeof MCS51>[1]): MCS51 {
  const mcu = new MCS51(io, config);
  mcu.loadHex(makeHex(bytes));
  mcu.reset();
  return mcu;
}

export type Mcu = MCS51;

/** 跑到条件满足或超预算（返回是否满足） */
export function runUntil(mcu: Mcu, cond: () => boolean, maxCycles = 10_000_000): boolean {
  const budget = 10_000;
  while (!cond()) {
    if (mcu.cycles > maxCycles) return false;
    mcu.step();
    void budget;
  }
  return true;
}

export function snap(mcu: Mcu): McuSnapshot {
  return mcu.snapshot();
}
