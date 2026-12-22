/**
 * 元件设备的内部框架：引擎和每个元件的“行为模型”之间的接口。
 * 一个 Device = 一个元件实例的电气模型 + 运行态。界面用的 PartDef（引脚/外观）在 parts/defs-*.ts。
 */
import type {
  CircuitEvent,
  CircuitIssue,
  PartInst,
} from '../types';
import type { CStamp, DiodeRef, GStamp, IStamp } from './solver';

export type Logic = 0 | 1 | 'Z';
export type LogicT = Logic;

/** 引擎提供给设备的环境（读电压/电平、读属性、发事件、报当前周期） */
export interface DeviceHost {
  /** 引脚电压（V）。浮空返回 NaN */
  v(pin: string): number;
  /** 引脚逻辑电平（阈值：≥2V 是 1，≤0.8V 是 0，中间取近的；浮空 'Z'） */
  logic(pin: string): Logic;
  /** 两引脚的电压差 v(pin) - v(ref)，任一浮空返回 NaN */
  vRef(pin: string, ref: string): number;
  /** 以 ref 引脚为参考地的逻辑电平（模块类元件的输入相对自己的 GND 脚判断） */
  logicRef(pin: string, ref: string): Logic;
  /** 该引脚所在的网络有没有直通电源/地的直流通路（没接电源的模块靠这个判断“没电”） */
  anchored(pin: string): boolean;
  /** 该引脚上有没有接别的东西（同一个网络里除了它自己还有没有别的引脚） */
  wired(pin: string): boolean;
  /** 二极管当前电流（A，阳极→阴极方向），按键查。没这个键返回 0 */
  diodeI(key: string): number;
  /** 当前机器周期（引擎推进到的时间） */
  readonly now: number;
  /** 时钟频率（Hz），start() 给的 */
  readonly clockHz: number;
  /** 电源电压（V），默认 5 */
  readonly vcc: number;
  /** 浮空引脚被读时的取值策略（CircuitSimOptions.floatingRead） */
  readonly floatingPolicy: 'keep' | '0' | '1' | 'random';
  /** 元件引脚对应的节点号（给 stamp 用） */
  node(pin: string): number;
  /** 发事件给界面（串口收到字节等） */
  emit(event: CircuitEvent): void;
  /** 设备运行中新记了诊断（比如读口时发现浮空），让引擎下次 getIssues 时重刷 */
  markIssuesDirty(): void;
  /** 读元件属性 */
  prop(key: string): string | number | boolean | undefined;
  /** 读数字属性（缺省/转换失败用 fallback，并夹在 min~max 里） */
  num(key: string, fallback: number, min?: number, max?: number): number;
  str(key: string, fallback: string): string;
  bool(key: string, fallback: boolean): boolean;
}

/** 求解时设备往矩阵里“打票”的通道 */
export interface StampSink {
  /** 在节点 a、b 之间加电导（西门子）。a 或 b 可以是 0（地） */
  g(a: number, b: number, siemens: number): void;
  /** 电流源：从 a 抽 amps 安、注入 b */
  i(a: number, b: number, amps: number): void;
  /**
   * 登记一只二极管（分段线性：关断≈漏电，导通=vf + ron）。
   * hold = true 时不参与「零电流关断」（只按压降判关断）——三极管 be 结用：
   * 它的电流由外电路决定（跟随器里可以小到 pA），压降撑住就算导通；
   * LED 这类用默认 false（零电流导通 = 死二极管，要靠翻关断破僵局）。
   * 返回它当前的开/关状态（迭代由引擎统一做，初值取上次结果）。
   */
  diode(key: string, a: number, k: number, vf: number, ron: number, hold?: boolean): boolean;
  /**
   * 压控电流源（VCCS）：i = gm·(v_cp - v_cm)，从 out 抽出、注入 inn。
   * 会让矩阵不对称（求解器自动改走高斯消去），放大态三极管的集电极电流用。
   */
  vccs(out: number, inn: number, cp: number, cm: number, gm: number): void;
}

/** 一个元件实例的运行模型 */
export interface Device {
  readonly part: PartInst;
  /** 引擎在装载后注入 */
  host: DeviceHost;
  /** 往当前解里打票（每次重解前都会整表重打） */
  stamp(s: StampSink): void;
  /**
   * 一次线性解之后：非线性工作点要不要重算（三极管的 Ic / 饱和判断等）。
   * 返回 true = 参数变了，要再解一次。
   */
  postSolve(): boolean;
  /** 非线性状态签名（振荡检测用；状态没变的设备返回同一个字符串即可） */
  postSolveSignature(): string;
  /**
   * 数字逻辑反应（看输入边沿、改内部寄存器/输出）。返回 true = 输出变了，要重解。
   * 引擎在一轮里最多迭代 20 次，防接错线时死循环。
   */
  sync(): boolean;
  /** 到点的定时事件（返回 true = 电气上有变化，要重解） */
  tick(): boolean;
  /** 下一个定时事件的机器周期；没有 = Infinity */
  nextEvent(): number;
  /** 界面操作（按键/拨开关/拖电位器）。返回 true = 要重解 */
  control(name: string, value: unknown): boolean;
  /**
   * 影响打票/边沿判定的内部状态摘要（settle 签名用）。
   * 组合逻辑元件的「每次都一样」状态（如 LED 烧毁与否）要进签名；
   * 无内部状态的元件返回 ''。
   */
  sigState(): string;
  /**
   * 时序逻辑（移位寄存器、LCD 状态机、串口、脉宽测量）：同一种电平脉冲重复出现
   * 是真实的第 N 次时钟沿，签名去重无法区分「第几次」，这类元件必须每个沿都解。
   * 引擎见到 isSequential=true 的元件就整体关闭签名去重。
   */
  readonly isSequential: boolean;
  /**
   * 非线性迭代打满上限（判振荡）时，把元件捺到一个「打票必然线性有界」的安全状态
   * （三极管 = off：只剩 be 二极管）。引擎收尾的一致性解用它，避免把迭代中间的
   * 荒谬工作点（集电极负几千伏、电阻里十几安）当成结果报出去。
   */
  oscSafeState(): void;
  /** start() 时复位运行态 */
  reset(): void;
  /**
   * 影响打票/读口、但不走「签名/事件/控制」三条路的内部状态快照。
   * settle 签名去重跳过解方程时，靠它把元件恢复到那次求解时的状态。
   * null = 没有需要记的（状态要么在签名里，要么 sync 会照常重放）。
   */
  captureOps(): unknown;
  /** 恢复 captureOps 记下的状态 */
  restoreOps(s: unknown): void;
  /** 给界面的运行态（Lcd1602State 之类；每次调用都要返回新对象） */
  view(): unknown;
  /** 从引脚流出的电流（mA，正 = 流出元件） */
  pinCurrent(pin: string): number;
  /** 收集这个元件的诊断 */
  collectIssues(out: CircuitIssue[]): void;
}

export class BaseDevice implements Device {
  readonly part: PartInst;
  host!: DeviceHost;

  constructor(part: PartInst) {
    this.part = part;
  }

  stamp(_s: StampSink): void {}
  postSolve(): boolean {
    return false;
  }
  postSolveSignature(): string {
    return '';
  }
  sync(): boolean {
    return false;
  }
  tick(): boolean {
    return false;
  }
  nextEvent(): number {
    return Number.POSITIVE_INFINITY;
  }
  control(_name: string, _value: unknown): boolean {
    return false;
  }
  sigState(): string {
    return '';
  }
  readonly isSequential: boolean = false;
  oscSafeState(): void {}
  captureOps(): unknown {
    return null;
  }
  restoreOps(_s: unknown): void {}
  reset(): void {}
  view(): unknown {
    return null;
  }
  pinCurrent(_pin: string): number {
    return 0;
  }
  collectIssues(_out: CircuitIssue[]): void {}
}



/**
 * 输入电平边沿跟踪：sync() 开始时 begin() 采样，结束时 end() 记住。
 * 用于检测时钟脚的上升/下降沿。
 */
export class EdgeTracker {
  private prev = new Map<string, LogicT>();
  private cur = new Map<string, LogicT>();

  constructor(
    private readonly dev: { host: DeviceHost },
    private readonly pins: string[],
  ) {}

  begin(): void {
    for (const p of this.pins) this.cur.set(p, this.dev.host.logic(p));
  }
  end(): void {
    for (const p of this.pins) this.prev.set(p, this.cur.get(p) ?? 'Z');
  }
  level(pin: string): LogicT {
    return this.cur.get(pin) ?? 'Z';
  }
  /** 用 0/1 代替 'Z'（模块输入脚悬空时当作低/高由调用者定） */
  level01(pin: string, zAs: 0 | 1): 0 | 1 {
    const l = this.level(pin);
    return l === 'Z' ? zAs : l;
  }
  changed(pin: string): boolean {
    return this.cur.get(pin) !== this.prev.get(pin);
  }
  rose(pin: string): boolean {
    return this.prev.get(pin) === 0 && this.cur.get(pin) === 1;
  }
  fell(pin: string): boolean {
    return this.prev.get(pin) === 1 && this.cur.get(pin) === 0;
  }
}

/** 读数字属性并夹取范围 */
export function numProp(
  part: PartInst,
  key: string,
  fallback: number,
  min = -Infinity,
  max = Infinity,
): number {
  const raw = part.props?.[key];
  let v = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(v)) v = fallback;
  return Math.min(max, Math.max(min, v));
}

export function boolProp(part: PartInst, key: string, fallback: boolean): boolean {
  const raw = part.props?.[key];
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true' || raw === 1) return true;
  if (raw === 'false' || raw === 0) return false;
  return fallback;
}

export function strProp(part: PartInst, key: string, fallback: string): string {
  const raw = part.props?.[key];
  return typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : fallback;
}

// ───────────────────────── 特殊设备的能力接口（引擎用鸭子类型识别） ─────────────────────────

/** 单片机设备额外提供的口线对接 */
export interface McuCapable {
  setLatch(port: number, latch: number): boolean;
  readPort(port: number): number;
  /** 不记诊断的读法（调试面板取快照用） */
  peekPort(port: number): number;
  setPinDrive(pin: string, level: 0 | 1 | null): boolean;
  refreshReadCache(policy: 'keep' | '0' | '1' | 'random'): void;
  /** 影响打票结果的内部状态摘要（锁存器 + 接管表），settle 签名去重用 */
  sigState(): string;
}

/** 串口模块设备额外提供的服务 */
export interface UartCapable {
  /** 返回 true = 立刻有电气变化（引擎要重解） */
  enqueue(text: string): boolean;
  baudView(): number;
}

export function mcuCapable(d: Device | null | undefined): McuCapable | null {
  const brand = (d as unknown as { brand?: string } | null | undefined)?.brand;
  return brand === 'mcu' ? (d as unknown as Device & McuCapable) : null;
}

export function uartCapable(d: Device | null | undefined): UartCapable | null {
  const brand = (d as unknown as { brand?: string } | null | undefined)?.brand;
  return brand === 'uart' ? (d as unknown as Device & UartCapable) : null;
}

export { CStamp, GStamp, IStamp, DiodeRef };
