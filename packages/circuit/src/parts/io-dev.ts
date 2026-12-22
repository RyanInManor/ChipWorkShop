/**
 * 输入类（按键、拨动/拨码开关、矩阵键盘）和声动类（蜂鸣器、直流电机、舵机、步进电机）。
 * 模块类输入脚统一按 100kΩ 高阻输入建模，这样接在 10kΩ 上拉后面也能读到接近 5V 的电平。
 */
import { BaseDevice, EdgeTracker, type StampSink } from '../internal/device';
import { realism } from '../realism';

const INPUT_LEAK = 1 / 100000; // 100kΩ 输入阻抗

/** 毫秒 → 机器周期 */
function msToCycles(ms: number, clockHz: number): number {
  return Math.round((ms * 1e-3 * clockHz) / 12);
}

/** 种子伪随机（mulberry32）：同一个种子永远给出同一串数，抖动才可复现（测试、回放都稳） */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 元件 id → 数字种子 */
function idSeed(id: string): number {
  let h = 5381;
  for (let i = 0; i < id.length; i++) h = ((h << 5) + h + id.charCodeAt(i)) | 0;
  return h >>> 0;
}

// ───────────────────────── 轻触按键 ─────────────────────────

/** 触点抖动的一站：at 时刻（机器周期）触点变成 closed 这个状态 */
interface BounceStop {
  at: number;
  closed: boolean;
}

export class ButtonDevice extends BaseDevice {
  /** 用户要的逻辑状态（界面/测试看到的「按下」跟它走，抖动期间也不变） */
  private pressed = false;
  /** 触点现在的实际通断（电气打票跟它走；关抖动开关时 = pressed） */
  private contact = false;
  /** 这次按下/松开的抖动时间表（开着 keyBounce 才有内容） */
  private bounce: BounceStop[] = [];
  private bounceIdx = 0;
  /** 第几次按下/松开——抖动种子的一部分（同元件同操作序号 → 抖得一模一样） */
  private ops = 0;
  private nodes = [0, 0, 0, 0];

  override reset(): void {
    this.pressed = false;
    this.contact = false;
    this.bounce = [];
    this.bounceIdx = 0;
    this.ops = 0;
  }

  /**
   * 排一份触点抖动时间表：按下/松开的第一下立即生效（第一下接触/断开是真的），
   * 之后触点在 1~10ms 内再来回通断 2~4 次，最后稳定在目标状态。
   * 种子 = 元件编号 + 第几次操作：同一个电路同样的操作每次抖得一模一样。
   */
  private scheduleBounce(target: boolean): void {
    this.bounce = [];
    this.bounceIdx = 0;
    this.ops++;
    const rand = seededRandom((idSeed(this.part.id) ^ Math.imul(this.ops, 0x9e3779b9)) >>> 0);
    const toggles = 2 + Math.floor(rand() * 3); // 2~4 次来回通断
    const windowMs = 1 + rand() * 9; // 抖动总窗长 1~10ms
    const start = this.host.now;
    let closed = target; // 第一站之后的状态从目标状态开始轮流翻
    let last = start;
    for (let i = 1; i <= toggles; i++) {
      const base = (windowMs * i) / (toggles + 1);
      const jit = (rand() - 0.5) * (windowMs / (toggles + 1)) * 0.6;
      last = Math.max(last + 1, start + msToCycles(base + jit, this.host.clockHz));
      closed = !closed;
      this.bounce.push({ at: last, closed });
    }
    if (closed !== target) {
      // 翻的次数是奇数时收尾停在错的状态：窗长结束时稳定到目标状态
      this.bounce.push({ at: Math.max(last + 1, start + msToCycles(windowMs, this.host.clockHz)), closed: target });
    }
  }

  override stamp(s: StampSink): void {
    for (let i = 0; i < 4; i++) this.nodes[i] = this.host.node(String(i + 1));
    s.g(this.nodes[0], this.nodes[1], 2); // 1-2 内部直通
    s.g(this.nodes[2], this.nodes[3], 2); // 3-4 内部直通
    if (this.contact) s.g(this.nodes[0], this.nodes[2], 2); // 触点通：四脚全通
  }
  override control(name: string, value: unknown): boolean {
    if (name !== 'press') return false;
    const p = value === true || value === 1;
    if (p === this.pressed) return false;
    this.pressed = p;
    this.contact = p; // 第一下立即接触/断开（电气变化，马上重解）
    if (realism.keyBounce) this.scheduleBounce(p);
    else {
      this.bounce = [];
      this.bounceIdx = 0;
      this.ops++;
    }
    return true;
  }
  override tick(): boolean {
    if (this.bounceIdx >= this.bounce.length) return false;
    const stop = this.bounce[this.bounceIdx++];
    if (this.contact === stop.closed) return false;
    this.contact = stop.closed;
    return true; // 触点通断变了 → 重解
  }
  override nextEvent(): number {
    return this.bounceIdx < this.bounce.length ? this.bounce[this.bounceIdx].at : Number.POSITIVE_INFINITY;
  }
  override pinCurrent(pin: string): number {
    const n = Number(pin);
    const va = this.host.v(pin);
    if (!Number.isFinite(va)) return 0;
    // 1-2、3-4 直通：电流按对算
    const other = n <= 2 ? (n === 1 ? 2 : 1) : n === 3 ? 4 : 3;
    const vb = this.host.v(String(other));
    if (!Number.isFinite(vb)) return 0;
    const i = ((va - vb) / 2) * 1000;
    return n === 1 || n === 3 ? -i : i;
  }
  override view(): unknown {
    return {
      closed: this.pressed, // 逻辑状态：按下去界面就显示按下，不跟着触点抖
      contact: this.contact, // 触点实际通断（抖动期间会和 closed 不一样）
      bouncing: this.bounceIdx < this.bounce.length,
    };
  }
}

// ───────────────────────── 拨动开关（SPDT） ─────────────────────────

export class Sw3Device extends BaseDevice {
  /** 0 = 1-2 通，1 = 2-3 通 */
  private pos = 0;
  private n1 = 0;
  private n2 = 0;
  private n3 = 0;

  override stamp(s: StampSink): void {
    this.n1 = this.host.node('1');
    this.n2 = this.host.node('2');
    this.n3 = this.host.node('3');
    if (this.pos === 0) s.g(this.n1, this.n2, 2);
    else s.g(this.n2, this.n3, 2);
  }
  override control(name: string): boolean {
    if (name !== 'toggle') return false;
    this.pos = this.pos === 0 ? 1 : 0;
    return true;
  }
  override pinCurrent(pin: string): number {
    const v2 = this.host.v('2');
    if (!Number.isFinite(v2)) return 0;
    const i12 = this.pos === 0 && Number.isFinite(this.host.v('1')) ? ((this.host.v('1') - v2) / 2) * 1000 : 0;
    const i23 = this.pos === 1 && Number.isFinite(this.host.v('3')) ? ((this.host.v('3') - v2) / 2) * 1000 : 0;
    if (pin === '1') return -i12;
    if (pin === '3') return -i23;
    return i12 + i23;
  }
  override view(): unknown {
    return { closed: true, pos: this.pos };
  }
}

// ───────────────────────── 4 位拨码开关 ─────────────────────────

export class Dip4Device extends BaseDevice {
  private bits = [false, false, false, false];
  private nodes = new Array<number>(8).fill(0);

  /** 文档里可以写上电时哪几位是合上的：老写法 props.on = '1' 或 '1,3'（内置例程在用），
   *  或者面板上的四个勾选 on1~on4（Q38 加的，学生自己放的拨码也能设）。
   *  每次「开始」都回到这个状态（和按键松开、键盘清空一个道理）；没写就是全断开。
   *  教材板的灯回路总开关 SW1 靠它默认合上，不然例程一跑灯全灭。 */
  override reset(): void {
    const on = String(this.host.prop('on') ?? '');
    const closed = on.split(',').map((s) => s.trim());
    this.bits = [1, 2, 3, 4].map((i) => {
      const v = this.host.prop(`on${i}`);
      return closed.includes(String(i)) || v === true || v === 'true' || v === 1;
    });
  }

  override stamp(s: StampSink): void {
    for (let i = 0; i < 8; i++) this.nodes[i] = this.host.node(String(i + 1));
    for (let i = 0; i < 4; i++) {
      if (this.bits[i]) s.g(this.nodes[i], this.nodes[i + 4], 2);
    }
  }
  override control(name: string): boolean {
    if (!name.startsWith('bit:')) return false;
    const i = Number(name.slice(4));
    if (!(i >= 0 && i < 4)) return false;
    this.bits[i] = !this.bits[i];
    return true;
  }
  override pinCurrent(pin: string): number {
    const n = Number(pin) - 1;
    const bit = n % 4;
    if (!this.bits[bit]) return 0;
    const mate = n < 4 ? n + 4 : n - 4;
    const va = this.host.v(pin);
    const vb = this.host.v(String(mate + 1));
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    const i = ((va - vb) / 2) * 1000;
    return n < 4 ? -i : i;
  }
  override view(): unknown {
    return { positions: [...this.bits] };
  }
}

// ───────────────────────── 4×4 矩阵键盘 ─────────────────────────

export const KEY_NAMES: string[][] = [
  ['1', '2', '3', 'A'],
  ['4', '5', '6', 'B'],
  ['7', '8', '9', 'C'],
  ['*', '0', '#', 'D'],
];

export class Keypad4x4Device extends BaseDevice {
  private pressed = new Set<string>();
  private rowNodes = [0, 0, 0, 0];
  private colNodes = [0, 0, 0, 0];

  override stamp(s: StampSink): void {
    for (let r = 0; r < 4; r++) {
      this.rowNodes[r] = this.host.node(`r${r + 1}`);
      this.colNodes[r] = this.host.node(`c${r + 1}`);
    }
    for (const key of this.pressed) {
      const rc = this.findKey(key);
      if (rc) s.g(this.rowNodes[rc[0]], this.colNodes[rc[1]], 1);
    }
  }
  private findKey(name: string): [number, number] | null {
    for (let r = 0; r < 4; r++) {
      const c = KEY_NAMES[r].indexOf(name);
      if (c >= 0) return [r, c];
    }
    return null;
  }
  override control(name: string, value: unknown): boolean {
    if (!name.startsWith('key:')) return false;
    const key = name.slice(4);
    if (!this.findKey(key)) return false;
    const on = value === true || value === 1;
    if (on) this.pressed.add(key);
    else this.pressed.delete(key);
    return true;
  }
  override pinCurrent(): number {
    return 0; // 键盘本身不耗电流，电流走行/列对应的键盘内部触点（对教学够用）
  }
  override view(): unknown {
    return { pressed: [...this.pressed] };
  }
}

// ───────────────────────── 有源蜂鸣器 ─────────────────────────

export class BuzzerActiveDevice extends BaseDevice {
  private minV = 3;
  override stamp(s: StampSink): void {
    this.minV = this.host.num('minVoltage', 3, 0.5, 12);
    s.g(this.host.node('+'), this.host.node('-'), INPUT_LEAK);
  }
  private vd(): number {
    return this.host.vRef('+', '-');
  }
  override view(): unknown {
    const v = this.vd();
    const on = Number.isFinite(v) && Math.abs(v) >= this.minV;
    const f = this.host.num('frequency', 2700, 20, 20000);
    return { on, frequency: on ? f : 0 };
  }
}

// ───────────────────────── 无源蜂鸣器 ─────────────────────────

export class BuzzerPassiveDevice extends BaseDevice {
  override readonly isSequential = true; // 频率按电平翻转数估：不走签名去重
  /** 电平翻转的时间点（机器周期），最多留 64 个 */
  private edges: number[] = [];
  private lastLevel = false;
  override sync(): boolean {
    const v = this.host.vRef('+', '-');
    const level = Number.isFinite(v) && v >= 1.5;
    if (level !== this.lastLevel) {
      this.lastLevel = level;
      this.edges.push(this.host.now);
      if (this.edges.length > 64) this.edges.shift();
    }
    return false; // 只影响外观，不改变电气
  }
  /** 估算频率 Hz（0 = 没在响） */
  private freq(): number {
    if (this.edges.length < 4) return 0;
    const span = (0.04 * this.host.clockHz) / 12; // 40ms 窗口
    const minT = this.host.now - span;
    const es = this.edges.filter((t) => t >= minT);
    if (es.length < 4) return 0;
    const dt = (es[es.length - 1] - es[0]) * (12 / this.host.clockHz);
    if (dt <= 0) return 0;
    return (es.length - 1) / 2 / dt;
  }
  override view(): unknown {
    const stale = this.edges.length === 0 || this.host.now - this.edges[this.edges.length - 1] > (0.05 * this.host.clockHz) / 12;
    const f = stale ? 0 : this.freq();
    const on = f >= 20 && f <= 20000;
    return { on, frequency: on ? Math.round(f) : 0 };
  }
}

// ───────────────────────── 直流电机 ─────────────────────────

/**
 * 转速惯性的一阶时间常数（秒），取 0.012（12ms）。
 * 依据：小直流电机（玩具/教学用的 130 类）机电时间常数量级 10~30ms；从通电到稳速
 * 约 3τ ≈ 36ms，落在「几十毫秒」一档（Q05 仿真保真度审计「直流电机」一行：真板起步
 * 50~200ms 是肉眼观感，含静摩擦；这里取的是加减速的时间常数）。
 * 以前是「每 0.5ms 一拍、每拍看一眼电压、每拍走 1/4」→ 等效时间常数 ≈1.7ms，
 * 比 PWM 周期（约 1.1ms）还短，转速读数跟着 PWM 节拍拍频乱晃（例程审计实测慢档
 * 16%~51%）。两层修法：①目标电压不再按拍「采样」，改成按解算时间加权平均
 * （sync 里 ∫v·dt，见下）；②惯性按真实时间常数算。稳态读数只反映占空比平均值。
 */
const MOTOR_TAU_S = 0.012;

export class DcMotorDevice extends BaseDevice {
  private speed = 0; // -1~1
  private angle = 0;
  private nextAt = 0;
  private interval = 1;
  /** 一拍的实际时长（秒），tick 的指数惯性用 */
  private dtS = 0.0005;
  /** 当前生效的绕组电阻（Ω），诊断报电流用 */
  private windingR = 10;
  /** 两端电压的时间积分（∫v·dt，dt 用机器周期）和积分时长：sync 里累计，tick 里用平均值 */
  private voltSum = 0;
  private voltT = 0;
  private lastSyncAt = 0;
  /** 上一次解算时的两端电压：sync 把 [上次同步..本次] 这段窗口按「窗口里一直待着的电压」记账 */
  private prevV: number | null = null;

  override reset(): void {
    this.speed = 0;
    this.angle = 0;
    this.interval = Math.max(1, Math.round((0.0005 * this.host.clockHz) / 12)); // 0.5ms 一拍
    this.dtS = (this.interval * 12) / this.host.clockHz;
    this.nextAt = this.host.now + this.interval;
    this.voltSum = 0;
    this.voltT = 0;
    this.lastSyncAt = this.host.now;
    this.prevV = null;
  }
  override stamp(s: StampSink): void {
    if (realism.motorLoad) {
      // 真实负载：按绕组电阻（属性 resistance）打票，电机真的耗电流——
      // 直接接在单片机口线上时，口线（10kΩ 上拉只有零点几 mA）推不动它
      this.windingR = this.host.num('resistance', 10, 0.5, 5000);
      s.g(this.host.node('+'), this.host.node('-'), 1 / this.windingR);
    } else {
      this.windingR = 0;
      s.g(this.host.node('+'), this.host.node('-'), INPUT_LEAK);
    }
  }
  override sync(): boolean {
    // 累计 ∫v·dt：这段窗口（上次同步到这次解算之间）电机一直待在上次解出的电压上，
    // 所以按 prevV 记账；记完再把 prevV 更新成这次解出的值。
    // 真电机的转子对 PWM 是「吃平均值」的，不是每 0.5ms 瞪一眼——按拍采样会跟
    // PWM 节拍产生拍频，慢档读数乱晃（老模型就是这么坏的）。
    const now = this.host.now;
    if (now > this.lastSyncAt) {
      const dt = now - this.lastSyncAt;
      if (this.prevV !== null) {
        this.voltSum += this.prevV * dt;
        this.voltT += dt;
      }
      this.lastSyncAt = now;
    }
    const v = this.host.vRef('+', '-');
    this.prevV = Number.isFinite(v) ? v : 0;
    return false; // 只影响外观，不改电气
  }
  override tick(): boolean {
    // 先把这拍尾巴上还没记账的时间补上（尾巴里电路一直待在上次解出的电压上），
    // 然后目标 = 这一拍里两端电压的加权平均。注意：账在这里合（lastSyncAt 推进到本拍），
    // sync 里只管 settle 之间的段落——两边各记各的，一段时间只记一次。
    const now = this.host.now;
    if (now > this.lastSyncAt && this.prevV !== null) {
      this.voltSum += this.prevV * (now - this.lastSyncAt);
      this.voltT += now - this.lastSyncAt;
      this.lastSyncAt = now;
    }
    const rated = this.host.num('ratedVoltage', 5, 1, 24);
    let v = this.voltT > 0 ? this.voltSum / this.voltT : this.host.vRef('+', '-');
    if (!Number.isFinite(v)) v = 0;
    const target = Math.max(-1, Math.min(1, v / rated));
    // 一阶惯性：speed ← target + (speed − target)·e^(−dt/τ)，τ = 12ms
    const k = 1 - Math.exp(-this.dtS / MOTOR_TAU_S);
    this.speed += (target - this.speed) * k;
    this.angle += this.speed * 18; // 全速 36000°/s → 每拍 18°
    this.nextAt += this.interval;
    this.voltSum = 0;
    this.voltT = 0;
    return false; // 电机不往电路里灌东西，只影响外观
  }
  override nextEvent(): number {
    return this.nextAt;
  }
  override view(): unknown {
    return { speed: Math.round(this.speed * 1000) / 1000, angle: Math.round(this.angle * 10) / 10 };
  }
  override collectIssues(out: import('../types').CircuitIssue[]): void {
    if (!realism.motorLoad) return;
    if (!this.host.wired('+') || !this.host.wired('-')) return;
    const va = this.host.v('+');
    const vb = this.host.v('-');
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return;
    const v = Math.abs(va - vb);
    const ma = this.windingR > 0 ? (v / this.windingR) * 1000 : 0;
    if (v >= 1e-4 && ma <= 5) {
      // 有电压但电流是零点几 mA：接在口线上了，口线推不动
      out.push({
        partId: this.part.id,
        pin: '+',
        severity: 'warning',
        message: `电机（${this.part.label ?? this.part.id}）两端只有约 ${v.toFixed(3)}V、电流 ${ma.toFixed(2)}mA——单片机口线的电流带不动电机，真板上也转不起来。要用三极管驱动：口线经电阻接 NPN 基极，电机接在电源和集电极之间（参考 dcmotor 例程的接法）`,
      });
    }
  }
}

// ───────────────────────── 舵机 SG90 ─────────────────────────

export class ServoDevice extends BaseDevice {
  override readonly isSequential = true; // 脉宽测量按沿走：不走签名去重
  private riseAt: number | null = null;
  private target = 0;
  private angle = 0;
  private nextAt = 0;
  private interval = 1;
  private readonly et = new EdgeTracker(this, ['signal']);

  override reset(): void {
    this.riseAt = null;
    this.target = 0;
    this.angle = 0;
    this.interval = Math.max(1, Math.round((0.0005 * this.host.clockHz) / 12));
    this.nextAt = this.host.now + this.interval;
  }
  override sync(): boolean {
    this.et.begin();
    const l = this.et.level01('signal', 0);
    if (this.et.rose('signal')) this.riseAt = this.host.now;
    if (this.et.fell('signal') && this.riseAt !== null) {
      const widthCyc = this.host.now - this.riseAt;
      this.riseAt = null;
      const us = (widthCyc * 12 * 1e6) / this.host.clockHz;
      if (us >= 100 && us <= 3500 && l === 0) {
        const min = this.host.num('minPulseUs', 500, 100, 2000);
        const max = this.host.num('maxPulseUs', 2500, min + 100, 3000);
        const clamped = Math.min(max, Math.max(min, us));
        this.target = ((clamped - min) / (max - min)) * 180;
      }
    }
    this.et.end();
    return false;
  }
  override tick(): boolean {
    const d = this.target - this.angle;
    const step = 0.3; // 600°/s → 每拍（0.5ms）0.3°
    if (Math.abs(d) <= step) this.angle = this.target;
    else this.angle += Math.sign(d) * step;
    this.nextAt += this.interval;
    return false;
  }
  override nextEvent(): number {
    return this.nextAt;
  }
  override view(): unknown {
    return { angle: Math.round(this.angle * 10) / 10, targetAngle: Math.round(this.target * 10) / 10 };
  }
}

// ───────────────────────── 步进电机 28BYJ-48（带 ULN2003） ─────────────────────────

/** 八拍时序（IN1~IN4），从任意位置正反都能走 */
const HALF_SEQ = [
  [1, 0, 0, 0],
  [1, 1, 0, 0],
  [0, 1, 0, 0],
  [0, 1, 1, 0],
  [0, 0, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 0, 1],
  [1, 0, 0, 1],
];

export class StepperDevice extends BaseDevice {
  override readonly isSequential = true; // 时序按电平图案逐拍前进：不走签名去重
  private idx = -1; // 当前在时序表里的位置（-1 = 还没见过有效时序）
  private angle = 0;
  private readonly et = new EdgeTracker(this, ['in1', 'in2', 'in3', 'in4']);

  override reset(): void {
    this.idx = -1;
    this.angle = 0;
  }
  override sync(): boolean {
    this.et.begin();
    let changed = false;
    let anyChanged = false;
    for (const p of ['in1', 'in2', 'in3', 'in4']) {
      if (this.et.changed(p)) anyChanged = true;
    }
    if (anyChanged) {
      const pat = [1, 2, 3, 4].map((i) => this.et.level01(`in${i}`, 0));
      const found = HALF_SEQ.findIndex((q) => q[0] === pat[0] && q[1] === pat[1] && q[2] === pat[2] && q[3] === pat[3]);
      if (found >= 0) {
        if (this.idx < 0) {
          this.idx = found; // 第一步只对齐，不算步
        } else {
          let delta = (found - this.idx + 8) % 8;
          if (delta !== 0) {
            if (delta > 4) delta -= 8; // 往回走
            this.idx = found;
            // 半步 = 5.625°/64（减速比 1:64 后），转 4096 半步一圈
            this.angle += delta * (360 / 4096);
            changed = true;
          }
        }
      }
    }
    this.et.end();
    return changed;
  }
  override view(): unknown {
    return {
      angle: Math.round(this.angle * 100) / 100,
      // IN1~IN4 现在的电平：驱动板上的 4 颗指示灯跟着亮（Q38 以前 view 只有 angle，灯从不变化）
      levels: [1, 2, 3, 4].map((i) => this.host.logic(`in${i}`) === 1),
    };
  }
}
