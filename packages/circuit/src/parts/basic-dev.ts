/**
 * 基础元件的运行模型：电源、地、电阻、电位器、LED、三极管、STC89C52RC。
 */
import { BaseDevice, strProp, type StampSink } from '../internal/device';
import type { CircuitIssue, PartInst } from '../types';

/** LED 按颜色给的默认正向压降（V） */
export const LED_VF: Record<string, number> = {
  red: 2.0,
  yellow: 2.0,
  green: 2.2,
  blue: 3.0,
  white: 3.0,
};

/** LED / 数码管段 / 点阵像素这种二极管的导通内阻（Ω）。以前写 8Ω：那是 5~10mA 时的动态电阻，用在 0.2mA 的回路上
 *  差了两个数量级——两只一样的灯并在一起（教材板：灯和段同节点），只要阴极电位差 2mV，8Ω 上就是 0.25mA 的差，
 *  电流全被阴极低的那只抢走，另一只判成灭。25Ω 是两种电流下的折中：470Ω 限流时电流只差 3%，0.2mA 时两只分得匀
 *  （各 0.07 / 0.14mA）；再大（试过 50Ω）红灯并联绿灯时绿灯也会分到近 1mA，「红灯把绿灯短路」这条课本结论就没了。 */
export const LED_RON = 25;
/** LED 点亮的电流门限（mA）。低于它算“很暗/看不见”。现代 LED 0.1mA 已肉眼可见（教学板 10kΩ 回路 ≈0.2mA）；
 *  教材板上灯和数码管的段接在同一个节点上，驱动出来的那 0.2mA 要两只分，各拿 0.07~0.14mA——门限再高一只，
 *  跑数码管例程时灯和段就总有一只判成灭。 */
export const LED_ON_MA = 0.05;
/** LED 烧毁电流（mA） */
export const LED_BURN_MA = 30;
/** 数码管/点阵的段点亮门限（mA）。和 LED_ON_MA 同一个道理：教材板上它和灯分那 0.2mA */
export const SEG_ON_MA = 0.05;

// ───────────────────────── 电源 / 地 ─────────────────────────

export class VccDevice extends BaseDevice {
  private node = 0;
  override stamp(s: StampSink): void {
    this.node = this.host.node('vcc');
    // 5V 源按“0.1Ω 内阻 + 诺顿电流源”建模：短路时电流 50A，方便诊断
    s.g(this.node, 0, 10);
    s.i(0, this.node, this.host.vcc * 10);
  }
  override pinCurrent(): number {
    const v = this.host.v('vcc');
    return Number.isNaN(v) ? 0 : ((this.host.vcc - v) / 0.1) * 1000; // mA，流出
  }
  override view(): unknown {
    return { voltage: this.host.v('vcc'), currentMa: this.pinCurrent() };
  }
  override collectIssues(out: CircuitIssue[]): void {
    const ma = this.pinCurrent();
    if (ma > 200) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `电源对地短路了！这条 VCC（${this.part.id}）往外灌 ${Math.round(ma)}mA。检查 VCC 是不是直接连到了 GND`,
      });
    }
  }
}

export class GndDevice extends BaseDevice {
  override stamp(): void {
    /* 地就是节点 0，不用打票 */
  }
  override view(): unknown {
    return null;
  }
}

// ───────────────────────── 电阻 / 电位器 ─────────────────────────

export class ResistorDevice extends BaseDevice {
  private a = 0;
  private b = 0;
  private r = 470;
  override stamp(s: StampSink): void {
    this.a = this.host.node('a');
    this.b = this.host.node('b');
    this.r = this.host.num('resistance', 470, 0.1, 1e8);
    s.g(this.a, this.b, 1 / this.r);
  }
  override pinCurrent(pin: string): number {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    if (Number.isNaN(va) || Number.isNaN(vb)) return 0;
    const i = ((va - vb) / this.r) * 1000; // mA，a→b 方向
    return pin === 'a' ? -i : i;
  }
  override view(): unknown {
    const va = this.host.v('a');
    const vb = this.host.v('b');
    const ma = Math.abs(this.pinCurrent('a'));
    return { resistance: this.r, currentMa: ma, volts: Number.isNaN(va) || Number.isNaN(vb) ? NaN : va - vb };
  }
}

export class PotDevice extends BaseDevice {
  private a = 0;
  private w = 0;
  private b = 0;
  private r = 10000;
  /** 0 = 滑到 a 端，1 = 滑到 b 端 */
  private ratio = 0.5;

  override stamp(s: StampSink): void {
    this.a = this.host.node('a');
    this.w = this.host.node('w');
    this.b = this.host.node('b');
    this.r = this.host.num('resistance', 10000, 100, 1e6);
    const ra = Math.max(this.ratio * this.r, 0.5); // a→w
    const rb = Math.max((1 - this.ratio) * this.r, 0.5); // w→b
    s.g(this.a, this.w, 1 / ra);
    s.g(this.w, this.b, 1 / rb);
  }
  override control(name: string, value: unknown): boolean {
    if (name !== 'drag') return false;
    if (value === null || value === undefined) return false; // null 不能当 0 用（0 是滑到 a 端）
    const v = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(v)) return false;
    const nr = Math.min(1, Math.max(0, v));
    if (Math.abs(nr - this.ratio) < 1e-6) return false;
    this.ratio = nr;
    return true;
  }
  override pinCurrent(pin: string): number {
    const va = this.host.v('a');
    const vw = this.host.v('w');
    const vb = this.host.v('b');
    if (Number.isNaN(va) || Number.isNaN(vw) || Number.isNaN(vb)) return 0;
    const ra = Math.max(this.ratio * this.r, 0.5);
    const rb = Math.max((1 - this.ratio) * this.r, 0.5);
    const ia = ((va - vw) / ra) * 1000; // a→w
    const ib = ((vw - vb) / rb) * 1000; // w→b
    if (pin === 'a') return -ia;
    if (pin === 'w') return ia - ib;
    return ib;
  }
  override view(): unknown {
    return { ratio: this.ratio };
  }
}

// ───────────────────────── LED ─────────────────────────

export class LedDevice extends BaseDevice {
  private burnt = false;
  private vf = 2.0;

  override reset(): void {
    this.burnt = false;
  }
  /** 烧毁与否影响打票（回路断开）：进签名 */
  override sigState(): string {
    return this.burnt ? 'led:1' : '';
  }
  override stamp(s: StampSink): void {
    this.vf = this.ledVf();
    if (!this.burnt) s.diode(`${this.part.id}#led`, this.host.node('a'), this.host.node('k'), this.vf, LED_RON);
  }
  private ledVf(): number {
    const raw = this.part.props?.['vf'];
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    if (Number.isFinite(n) && n > 0.5 && n < 4.5) return n;
    return LED_VF[strProp(this.part, 'color', 'red')] ?? 2.0;
  }
  /** 二极管电流 mA（a→k） */
  private ma(): number {
    return this.host.diodeI(`${this.part.id}#led`);
  }
  override sync(): boolean {
    // 烧毁判定放在“解收敛之后”，免得三极管/二极管迭代过程中的瞬态大电流把灯误烧了
    if (!this.burnt && this.ma() > LED_BURN_MA) {
      this.burnt = true;
      return true; // 回路断开，要重解
    }
    return false;
  }
  override pinCurrent(pin: string): number {
    const ma = this.ma();
    return pin === 'a' ? -ma : ma;
  }
  override view(): unknown {
    const ma = this.ma();
    return { on: !this.burnt && ma >= LED_ON_MA, current: Math.round(ma * 100) / 100, burnt: this.burnt };
  }
  override collectIssues(out: CircuitIssue[]): void {
    const ma = this.ma();
    if (this.burnt) {
      out.push({
        partId: this.part.id,
        pin: 'a',
        severity: 'error',
        message: `LED（${this.part.label ?? this.part.id}）电流超过 30mA 烧毁了，这次仿真里不会再亮。串一个 470Ω 电阻再点“开始仿真”`,
      });
    } else if (ma > 10) {
      // 估算外串电阻：R外 = (Va-Vk-Vf)/I - 内阻（LED_RON）
      const va = this.host.v('a');
      const vk = this.host.v('k');
      if (Number.isFinite(va) && Number.isFinite(vk) && ma > 1) {
        const rext = (((va - vk - this.vf) / ma) * 1000) - LED_RON;
        if (rext < 100) {
          out.push({
            partId: this.part.id,
            pin: 'a',
            severity: 'warning',
            message: `LED（${this.part.label ?? this.part.id}）的电流有 ${Math.round(ma)}mA，没串限流电阻，很快会烧。串个 470Ω 吧`,
          });
        }
      }
    }
  }
}

// ───────────────────────── 三极管（NPN / PNP 同一套，方向相反） ─────────────────────────

export class BipolarDevice extends BaseDevice {
  private readonly pnp: boolean;
  private beta = 100;
  /** 工作模式：off（be 没导通）/ active（放大）/ sat（饱和） */
  private mode: 'off' | 'active' | 'sat' = 'off';
  /** 基极电流估计（A） */
  private ib = 0;
  private beKey = '';

  constructor(part: PartInst, pnp: boolean) {
    super(part);
    this.pnp = pnp;
  }

  override reset(): void {
    this.mode = 'off';
    this.ib = 0;
  }

  /** 振荡收尾用：off 态打票只有 be 二极管，必然线性有界 */
  override oscSafeState(): void {
    this.mode = 'off';
    this.ib = 0;
  }

  /** 工作点是解出来的派生状态：签名去重跳过解方程时要按快照恢复 */
  override captureOps(): unknown {
    return { mode: this.mode, ib: this.ib };
  }
  override restoreOps(s: unknown): void {
    const o = s as { mode: 'off' | 'active' | 'sat'; ib: number };
    this.mode = o.mode;
    this.ib = o.ib;
  }

  override stamp(s: StampSink): void {
    this.beta = this.host.num('beta', 100, 1, 1000);
    const b = this.host.node('b');
    const c = this.host.node('c');
    const e = this.host.node('e');
    this.beKey = `${this.part.id}#be`;
    // be 结：NPN 阳=b 阴=e；PNP 阳=e 阴=b。
    // hold=true（只有放大态）：电流由外电路决定，不按「零电流」判关断——跟随器负载没导通时
    // 电流可以小到 pA，甚至被 c-e 之间的垫底电导顶成反向，按零电流关断会让 be/发射极负载轮流导通，假振荡。
    // 截止态不 hold：基极拉低以后 be 结要是还「通着」，发射极就被钉在 -0.7V（实物是 ≈0V）。
    const hold = this.mode === 'active';
    const beOn = this.pnp ? s.diode(this.beKey, e, b, 0.7, 25, hold) : s.diode(this.beKey, b, e, 0.7, 25, hold);

    if (this.mode === 'active') {
      // 放大态：i_c = β·i_be，而 i_be = (v_be - 0.7)/25 正是 be 结导通电流本身
      // → 直接按电压写成压控电流源：i_c = gm·(v_be) - gm·0.7，gm = β/25。
      //   发射极电位升高会压低 v_be、自动减小 i_c，跟随器的强负反馈在一次线性解里
      //   就收住（旧写法用上次解出的固定 i_b，off/active 来回翻，必振荡）。
      //   只有 be 结本轮导通时受控源才成立；关断时下一轮 postSolve 会翻回 off。
      if (beOn) {
        const gm = this.beta / 25;
        if (this.pnp) {
          // PNP：i_c 从 e 流向 c，控制电压取 v_e - v_b
          s.vccs(e, c, e, b, gm);
          s.i(c, e, 0.7 * gm); // 常数项：i_c = gm·(v_e - v_b) - gm·0.7
        } else {
          // NPN：i_c 从 c 流向 e，控制电压取 v_b - v_e
          s.vccs(c, e, b, e, gm);
          s.i(e, c, 0.7 * gm);
        }
      }
      s.g(c, e, 1e-6); // 数值上垫一点，防矩阵孤立
    } else if (this.mode === 'sat') {
      // 饱和：c-e 之间近似一个 0.2V（PNP 是 -0.2V）的台，动态内阻约 2Ω
      s.g(c, e, 0.5);
      if (this.pnp) s.i(c, e, 0.1);
      else s.i(e, c, 0.1);
    }
  }

  override postSolve(): boolean {
    const vb = this.host.v('b');
    const vc = this.host.v('c');
    const ve = this.host.v('e');
    if (!Number.isFinite(vb) || !Number.isFinite(vc) || !Number.isFinite(ve)) return false;
    const vbe = this.pnp ? ve - vb : vb - ve;
    this.ib = Math.max(0, (vbe - 0.7) / 25);
    const demand = this.pnp
      ? 0.5 * (ve - vc) - 0.1 // 器件能往外送的最大电流（饱和时）
      : 0.5 * (vc - ve) - 0.1; // 器件从外面吸的最大电流（饱和时）
    const oldMode = this.mode;
    const oldIb = this.ib;
    if (this.ib < 1e-7) {
      this.mode = 'off';
    } else if (this.mode !== 'sat') {
      const vce = this.pnp ? ve - vc : vc - ve;
      // vce < 0 时无条件转饱和：active 态电流源把集电极拖过发射极电位，物理上是
      // BC 结导通钳位（模型里没有 BC 结），饱和台的 0.2V 是最接近的合法状态。
      // 不加这条，「基极弱驱动 + 集电极负载弱」的电路会被迭代保持在负集电极电压上
      // （实测 −8kV 级），外部电阻里流过安培级的假电流。
      if (vce < 0.25 && (vce < 0 || this.beta * this.ib > 1e-4)) this.mode = 'sat';
      else this.mode = 'active';
    } else {
      // 饱和中：外电路要的电流比 beta*Ib 还大 → 撑不住，退回放大
      if (this.beta * this.ib < demand - 1e-3) this.mode = 'active';
    }
    return oldMode !== this.mode || Math.abs(oldIb - this.ib) > 1e-7;
  }

  override postSolveSignature(): string {
    return `${this.mode}|${Math.round(this.ib * 1e6)}`;
  }

  override pinCurrent(pin: string): number {
    const vb = this.host.v('b');
    const vc = this.host.v('c');
    const ve = this.host.v('e');
    if (!Number.isFinite(vb) || !Number.isFinite(vc) || !Number.isFinite(ve)) return 0;
    const ib = Math.max(0, ((this.pnp ? ve - vb : vb - ve) - 0.7) / 25) * 1000; // mA
    if (pin === 'b') return this.pnp ? ib : -ib; // 基极电流：NPN 流入、PNP 流出
    let ic = 0;
    if (this.mode === 'active') ic = this.beta * (ib / 1000);
    else if (this.mode === 'sat') ic = Math.max(0, this.pnp ? 0.5 * (ve - vc) - 0.1 : 0.5 * (vc - ve) - 0.1);
    if (pin === 'c') return this.pnp ? ic * 1000 : -ic * 1000;
    return this.pnp ? -(ib + ic * 1000) : ib + ic * 1000;
  }

  override view(): unknown {
    return { mode: this.mode, beta: this.beta, baseMa: Math.round(this.ib * 1e5) / 100 };
  }
}

// ───────────────────────── STC89C52RC ─────────────────────────

export const PORT_PIN_NAMES: string[][] = [
  ['P00', 'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07'],
  ['P10', 'P11', 'P12', 'P13', 'P14', 'P15', 'P16', 'P17'],
  ['P20', 'P21', 'P22', 'P23', 'P24', 'P25', 'P26', 'P27'],
  ['P30', 'P31', 'P32', 'P33', 'P34', 'P35', 'P36', 'P37'],
];
const POWER_PIN_NAMES = ['VCC', 'GND', 'EA', 'RST', 'XTAL1', 'XTAL2'];

/**
 * 准双向口的电气模型：
 * - P1/P2/P3：锁存 1 = 10kΩ 上拉到 VCC（诺顿），锁存 0 = 30Ω 下拉到地；
 * - P0：锁存 1 = 开漏（只剩漏电），锁存 0 = 50Ω 下拉；
 * - 片上外设接管（setPinDrive）= 50Ω 推挽。
 */
export class McuDevice extends BaseDevice {
  readonly brand = 'mcu';
  private latch = new Uint8Array(4).fill(0xff);
  /** 片上外设接管的引脚（键 = 引脚名） */
  private drive = new Map<string, 0 | 1>();
  /** finalize 后的读口缓存：按 keep 策略合成好的字节 */
  private readBytes = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
  /** 每个口里哪些位是浮空（readPort 时用来告警） */
  private floatMask = new Uint8Array(4);
  private keepBit = new Uint8Array(32).fill(1);
  private warnedFloat = new Set<number>();
  private showPower = false;

  override reset(): void {
    this.latch.fill(0xff);
    this.drive.clear();
    this.warnedFloat.clear();
    this.readBytes.fill(0xff);
    this.floatMask.fill(0);
    this.keepBit.fill(1);
  }

  /** 读口缓存是解出来的派生状态：签名去重跳过解方程时要按快照恢复（否则读口读到别的签名下的值） */
  override captureOps(): unknown {
    return {
      readBytes: this.readBytes.slice(),
      floatMask: this.floatMask.slice(),
      keepBit: this.keepBit.slice(),
    };
  }
  override restoreOps(s: unknown): void {
    const o = s as { readBytes: Uint8Array; floatMask: Uint8Array; keepBit: Uint8Array };
    this.readBytes.set(o.readBytes);
    this.floatMask.set(o.floatMask);
    this.keepBit.set(o.keepBit);
  }

  setLatch(port: number, latch: number): boolean {
    const p = port & 3;
    const v = latch & 0xff;
    if (this.latch[p] === v) return false;
    this.latch[p] = v;
    return true;
  }

  setPinDrive(pin: string, level: 0 | 1 | null): boolean {
    if (level === null) {
      if (!this.drive.has(pin)) return false;
      this.drive.delete(pin);
      return true;
    }
    if (this.drive.get(pin) === level) return false;
    this.drive.set(pin, level);
    return true;
  }

  /** 影响打票结果的内部状态摘要（锁存器 + 接管表），引擎的 settle 签名去重用 */
  override sigState(): string {
    let s = `${this.latch[0]},${this.latch[1]},${this.latch[2]},${this.latch[3]}`;
    if (this.drive.size > 0) {
      const keys = [...this.drive.keys()].sort();
      for (const k of keys) s += `;${k}=${this.drive.get(k)}`;
    }
    return s;
  }

  override stamp(s: StampSink): void {
    this.showPower = this.host.bool('showPower', false);
    const vcc = this.host.vcc;
    for (let p = 0; p < 4; p++) {
      for (let b = 0; b < 8; b++) {
        const name = PORT_PIN_NAMES[p][b];
        const n = this.host.node(name);
        const drv = this.drive.get(name);
        if (drv === 1) {
          s.g(n, 0, 1 / 50);
          s.i(0, n, vcc / 50);
        } else if (drv === 0) {
          s.g(n, 0, 1 / 50);
        } else if (p === 0) {
          // 开漏：锁存 1 时只剩漏电
          if (((this.latch[0] >> b) & 1) === 0) s.g(n, 0, 1 / 50);
          else s.g(n, 0, 1e-9);
        } else {
          if (((this.latch[p] >> b) & 1) !== 0) {
            s.g(n, 0, 1 / 10000); // 10kΩ 上拉
            s.i(0, n, vcc / 10000);
          } else {
            s.g(n, 0, 1 / 30); // 30Ω 下拉
          }
        }
      }
    }
    if (this.showPower) {
      // 显式电源脚：VCC 当 5V 源（0.1Ω），GND 接到地，EA/RST/XTAL 只占位
      const vccPin = this.host.node('VCC');
      s.g(vccPin, 0, 0.1);
      s.i(0, vccPin, vcc * 0.1);
      s.g(this.host.node('GND'), 0, 1);
      for (const p of ['EA', 'RST', 'XTAL1', 'XTAL2']) s.g(this.host.node(p), 0, 1e-9);
    }
  }

  refreshReadCache(policy: 'keep' | '0' | '1' | 'random'): void {
    this.showPower = this.host.bool('showPower', false);
    for (let p = 0; p < 4; p++) {
      let byte = 0;
      let mask = 0;
      for (let b = 0; b < 8; b++) {
        const l = this.host.logic(PORT_PIN_NAMES[p][b]);
        const i = p * 8 + b;
        if (l === 'Z') {
          mask |= 1 << b;
          byte |= this.keepBit[i] << b;
        } else {
          this.keepBit[i] = l;
          byte |= l << b;
          // 接好了就把旧的“浮空被读”警告清掉，再浮空再读会重新记
          this.warnedFloat.delete(i);
        }
      }
      this.readBytes[p] = byte;
      this.floatMask[p] = mask;
    }
    void policy;
  }

  readPort(port: number): number {
    const p = port & 3;
    if (this.floatMask[p] !== 0) this.warnFloating(p);
    return this.readPortInner(p);
  }

  /** 调试面板取快照用的读法：值和 readPort 一样，但不记“浮空被读”的警告 */
  peekPort(port: number): number {
    return this.readPortInner(port & 3);
  }

  private readPortInner(p: number): number {
    const policy = this.host.floatingPolicy;
    if (policy === 'keep') return this.readBytes[p];
    // 其他策略：现场按位算
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      const l = this.host.logic(PORT_PIN_NAMES[p][b]);
      let bit: number;
      if (l === 'Z') {
        if (policy === 'random') bit = Math.random() < 0.5 ? 0 : 1;
        else bit = policy === '1' ? 1 : 0;
      } else bit = l;
      byte |= bit << b;
    }
    return byte;
  }

  private warnFloating(p: number): void {
    let added = false;
    for (let b = 0; b < 8; b++) {
      if ((this.floatMask[p] >> b) & 1 && !this.warnedFloat.has(p * 8 + b)) {
        this.warnedFloat.add(p * 8 + b);
        added = true;
      }
    }
    if (added) this.host.markIssuesDirty(); // 诊断表里有新警告了
  }

  /** 引脚流出电流（mA） */
  override pinCurrent(pin: string): number {
    const v = this.host.v(pin);
    if (!Number.isFinite(v)) return 0;
    const vcc = this.host.vcc;
    const drv = this.drive.get(pin);
    for (let p = 0; p < 4; p++) {
      const b = PORT_PIN_NAMES[p].indexOf(pin);
      if (b >= 0) {
        if (drv === 1) return (vcc - v) * 0.02 * 1000;
        if (drv === 0) return -v * 0.02 * 1000;
        if (p === 0) {
          const latch1 = ((this.latch[0] >> b) & 1) === 1;
          return latch1 ? -v * 1e-9 * 1000 : -(v / 50) * 1000;
        }
        const latch1 = ((this.latch[p] >> b) & 1) === 1;
        return latch1 ? ((vcc - v) / 10000) * 1000 : -(v / 30) * 1000;
      }
    }
    if (this.showPower) {
      if (pin === 'VCC') return ((vcc - v) / 0.1) * 1000;
      if (pin === 'GND') return -v * 1000;
    }
    return 0;
  }

  override view(): unknown {
    return {
      latch: [this.latch[0], this.latch[1], this.latch[2], this.latch[3]],
      pins: [this.readBytes[0], this.readBytes[1], this.readBytes[2], this.readBytes[3]],
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    // 口线过流
    for (let p = 0; p < 4; p++) {
      for (const name of PORT_PIN_NAMES[p]) {
        const ma = this.pinCurrent(name);
        if (Math.abs(ma) > 30) {
          out.push({
            partId: this.part.id,
            pin: name,
            severity: 'warning',
            message: `单片机 ${name} 的电流到了 ${Math.round(ma)}mA，超过 ±30mA，长时间这样会烧口线`,
          });
        }
      }
    }
    // 浮空被读（warnedFloat 在 readPort 里记下的）
    for (const id of this.warnedFloat) {
      const p = Math.floor(id / 8);
      const b = id % 8;
      out.push({
        partId: this.part.id,
        pin: PORT_PIN_NAMES[p][b],
        severity: 'warning',
        message: `单片机 ${PORT_PIN_NAMES[p][b]} 悬空时被读了一次，读到的值不可靠。P0 记得接 10kΩ 上拉，输入脚别悬空`,
      });
    }
    // 显式电源脚没接线
    if (this.showPower) {
      if (!this.host.wired('VCC') || !this.host.wired('GND')) {
        out.push({
          partId: this.part.id,
          severity: 'warning',
          message: '单片机的 VCC/GND 引脚没接线（引擎仍按已供电仿真）。用 showPower=false 可以把这些脚藏起来',
        });
      }
    }
  }
}

export type BipolarPartInst = PartInst;
