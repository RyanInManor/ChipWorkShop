/**
 * 示波器的按位打包环形缓冲（Q25）。
 *
 * 每个机器周期存一个电平状态，一个状态 2 个二进制位（一位存不下三种状态）：
 *   0 = 低电平  1 = 高电平  2 = 不定（浮空 / 电压在中间）  3 没用到
 * 内存布局：Uint8Array，一个字节装 4 个样本，低位在前的顺序（第 n 个样本在第 n>>2 字节的 (n&3)*2 位）。
 * 容量是 2 的幂，绝对周期号直接按位与取槽位；写满回绕，最老的样本被覆盖。
 *
 * 只支持「按时间顺序往后追加 + 修正刚写过的尾巴」两件事，都是仿真采样的实际用法；
 * 随机位置回写不允许（会破坏“环里是连续一段历史”的约定）。
 */

export const S_LOW = 0;
export const S_HIGH = 1;
export const S_Z = 2;

/** 一个字节里 4 个样本都填同一个状态时的字节值 */
function bytePattern(state: number): number {
  return (state & 3) * 0b01010101;
}

export class BitRing {
  /** 按位打包的样本，长度 = 容量 / 4 字节 */
  readonly data: Uint8Array;
  /** 样本容量（2 的幂） */
  readonly cap: number;
  private readonly mask: number;
  /** 环里最老样本的绝对周期号。空环时 = 写入位置（下一号） */
  private oldest = 0;
  /** 下一个要写的绝对周期号 */
  private next = 0;

  constructor(capSamples: number) {
    // 归整到 2 的幂，最小 256 个样本，避免调用方算出的数难看
    let cap = 256;
    while (cap < capSamples) cap <<= 1;
    this.cap = cap;
    this.mask = cap - 1;
    this.data = new Uint8Array(cap >> 2);
  }

  /** 清空（复位 / 换程序 / 换探头之后：周期号从头算，旧样本全部作废） */
  reset(): void {
    this.oldest = 0;
    this.next = 0;
    this.data.fill(0);
  }

  /** 环里最老样本的绝对周期号（空环 = 下一个写入位置） */
  get startCycle(): number {
    return this.oldest;
  }

  /** 下一个写入位置（绝对周期号；不包含它） */
  get endCycle(): number {
    return this.next;
  }

  /** 环里现在存了几个样本 */
  get count(): number {
    return this.next - this.oldest;
  }

  /** 环是不是空的 */
  get empty(): boolean {
    return this.next === this.oldest;
  }

  /**
   * 追加：把 [from, to) 这些周期都填成 state。要求 from === endCycle（连续追加）。
   * 一次跨过整圈以上时只留最后 cap 个（更早的本来就会回绕掉）。
   * 返回实际写入的起点（因为回绕可能截掉前面一段）。
   */
  append(from: number, to: number, state: number): number {
    if (to <= from) return from;
    const empty = this.next === this.oldest;
    if (!empty && from !== this.next) throw new Error(`BitRing 要连续追加：from=${from} 但写入位置是 ${this.next}`);
    const pat = bytePattern(state);
    // 一次写超过一整圈：前面的反正要被盖掉，起点直接跳到最后 cap 个
    if (to - from > this.cap) {
      from = to - this.cap;
    }
    // 空环的第一笔：起点就是最老样本（周期号不一定从 0 开始，比如改电路后接着跑）
    if (empty) this.oldest = from;
    let pos = from;
    while (pos < to) {
      // 这一字节里第几位开始写（回绕对齐后 pos 低 2 位就是字节内样本序号）
      const byteIdx = (pos & this.mask) >> 2;
      const shift = (pos & 3) * 2;
      // 这个字节还能装几个样本
      const room = 4 - (pos & 3);
      const n = Math.min(room, to - pos);
      const mask = ((1 << (n * 2)) - 1) << shift;
      this.data[byteIdx] = (this.data[byteIdx] & ~mask) | (pat << shift & mask);
      pos += n;
    }
    this.next = to;
    if (this.count > this.cap) this.oldest = this.next - this.cap;
    return from;
  }

  /**
   * 修正尾巴：把 [from, endCycle) 重写成 state（采样电平在写了之后才更新时的补笔）。
   * from 必须 ≥ startCycle。
   */
  overwrite(from: number, state: number): void {
    if (from < this.oldest) throw new Error(`BitRing.overwrite 只能改尾巴：from=${from} 早于最老样本 ${this.oldest}`);
    const pat = bytePattern(state);
    let pos = from;
    const to = this.next;
    while (pos < to) {
      const byteIdx = (pos & this.mask) >> 2;
      const shift = (pos & 3) * 2;
      const n = Math.min(4 - (pos & 3), to - pos);
      const mask = ((1 << (n * 2)) - 1) << shift;
      this.data[byteIdx] = (this.data[byteIdx] & ~mask) | (pat << shift & mask);
      pos += n;
    }
  }

  /** 读某个周期的状态；不在环里回 null */
  sampleAt(cycle: number): number | null {
    if (cycle < this.oldest || cycle >= this.next) return null;
    const byteIdx = (cycle & this.mask) >> 2;
    const shift = (cycle & 3) * 2;
    return (this.data[byteIdx] >> shift) & 3;
  }

  /** 读一整段 [from, to)（to-from ≤ cap），写进 out（out 长度 = to-from）；越界部分抛错 */
  readWindow(from: number, to: number, out: Int8Array | number[]): void {
    if (from < this.oldest || to > this.next) throw new Error(`readWindow 越界：[${from},${to}) 环里只有 [${this.oldest},${this.next})`);
    for (let c = from; c < to; c++) out[c - from] = this.sampleAt(c) as number;
  }
}
