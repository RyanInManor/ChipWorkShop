/**
 * 电路引擎主实现（types.ts 里的 CircuitSim）。
 *
 * 每次电路里有东西变化（单片机写口线、用户操作、定时事件、数字 IC 输出变化）就重新求解。
 * 求解流程：
 *   1) 所有设备打票（电导 / 电流源 / 二极管）→ MNA 线性解；
 *   2) 二极管、三极管工作点迭代（初值取上次结果），带迟滞防抖，振荡时保持上次状态并报 issue；
 *   3) 数字逻辑设备（74HC595、LCD 忙标志……）评估输入边沿，输出变了就再解，最多 20 轮；
 *   4) 浮空分析 → 每个引脚的电压/电平/电流 → 单片机读口缓存 → 诊断表。
 */
import {
  analyzeFloating,
  solveLinear,
  type CStamp,
  type DiodeRef,
  type GStamp,
} from './solver';
import {
  type Device,
  type DeviceHost,
  type StampSink,
  type Logic,
  numProp,
  boolProp,
  strProp,
} from './device';
import { createDevice, partDefOrNull } from '../parts/registry';
import { mcuCapable, uartCapable } from './device';
import type {
  CircuitDoc,
  CircuitEvent,
  CircuitIssue,
  CircuitListener,
  CircuitSimOptions,
  PartInst,
  PartRuntimeState,
  PartStateMap,
  PinState,
  SerialPortView,
} from '../types';

/** 二极管关断的电压迟滞（V）：导通中的压降塌到 vf 以下这么多才算真关了 */
const DIODE_OFF_MARGIN = 0.06;
/**
 * 二极管导通门限：压降要真的超过 vf（再加这一点点防数值噪声）才开。
 * 以前是 vf − 20mV 就开，看着像“迟滞”，其实压降不到 vf 时开出来的电流一定是反向的，
 * 下一轮又得关——同一只二极管来回翻，直到打满迭代上限。
 */
const DIODE_ON_EPS = 1e-6;
/**
 * 导通二极管的“硬 vf 源”等效电导：辅助节点与阴极之间用 g=STIFF + 注入 vf*STIFF 钳出 vf 压降，
 * 源内阻 1/STIFF = 5mΩ，远小于二极管 ron（8Ω），钳位误差 ≈ 二极管电流×5mΩ（6mA 时才 30µV）。
 */
const DIODE_VF_STIFF = 200;
/** 二极管/三极管迭代上限 */
const MAX_NONLINEAR_ITER = 12;
/** 数字逻辑联动上限（74HC595 级联、LCD 读忙这类） */
const MAX_SYNC_ROUNDS = 20;
/** 一次 advance 最多处理的事件个数（防接错线把 CPU 跑死） */
const MAX_EVENTS_PER_ADVANCE = 200000;

interface EngineIssue extends CircuitIssue {
  key: string;
}

/** 一次完整 settle 的结果快照（签名去重跳过解方程时按它恢复） */
interface SettleSnap {
  /** 节点电压解 */
  volt: Float64Array;
  /** 浮空标记 */
  nodeFloat: boolean[];
  /** 二极管开/关（键平行数组） */
  dKeys: string[];
  dBits: number[];
  /** 二极管电流（A，和 dKeys 对齐） */
  dI: number[];
  /** 引脚缓存（每个引脚 3 个数：电压 / 电平（-1='Z'）/ 电流 mA） */
  pins: Float64Array;
  /** 元件工作点快照（captureOps 非 null 的设备） */
  ops: Array<{ dev: Device; s: unknown }>;
}

/** 给某个设备用的环境实现（属性读它自己的 part.props） */
class HostImpl implements DeviceHost {
  constructor(
    private readonly eng: CircuitSim,
    public readonly dev: Device,
  ) {}

  v(pin: string): number {
    // 设备内部读电压用原始解（浮空岛 ≈0V），NaN 只出现在对外的 PinState 里
    return this.eng.rawVoltage(this.dev.part.id, pin);
  }
  logic(pin: string): Logic {
    return this.eng.pinLogic(this.dev.part.id, pin);
  }
  vRef(pin: string, ref: string): number {
    const a = this.v(pin);
    const b = this.v(ref);
    return Number.isNaN(a) || Number.isNaN(b) ? Number.NaN : a - b;
  }
  logicRef(pin: string, ref: string): Logic {
    const a = this.logic(pin);
    const b = this.logic(ref);
    if (a === 'Z' || b === 'Z') return 'Z';
    // 参考脚是高电平时取反（模块的 GND 没接好这种怪场面），正常情况 b=0
    if (b === 1) return a === 1 ? 0 : 1;
    return a;
  }
  anchored(pin: string): boolean {
    return this.eng.pinAnchored(this.dev.part.id, pin);
  }
  wired(pin: string): boolean {
    return this.eng.pinWired(this.dev.part.id, pin);
  }
  diodeI(key: string): number {
    return this.eng.diodeCurrent(key) * 1000; // mA
  }
  get now(): number {
    return this.eng.now;
  }
  get clockHz(): number {
    return this.eng.clockHz;
  }
  get vcc(): number {
    return this.eng.vccVoltage;
  }
  get floatingPolicy(): 'keep' | '0' | '1' | 'random' {
    return this.eng.floatingPolicy;
  }
  node(pin: string): number {
    return this.eng.nodeOf(this.dev.part.id, pin);
  }
  emit(event: CircuitEvent): void {
    this.eng.emitEvent(event);
  }
  markIssuesDirty(): void {
    this.eng.markIssuesDirty();
  }
  prop(key: string): string | number | boolean | undefined {
    return this.dev.part.props?.[key];
  }
  num(key: string, fallback: number, min?: number, max?: number): number {
    return numProp(this.dev.part, key, fallback, min ?? -Infinity, max ?? Infinity);
  }
  str(key: string, fallback: string): string {
    return strProp(this.dev.part, key, fallback);
  }
  bool(key: string, fallback: boolean): boolean {
    return boolProp(this.dev.part, key, fallback);
  }
}

/** 打票收集器（复用：begin() 清空上一轮的票据，数组对象不换） */
class Sink implements StampSink {
  gs: GStamp[] = [];
  diodes: DiodeRef[] = [];
  is: { a: number; b: number; i: number }[] = [];
  cs: CStamp[] = [];
  private auxSeq = 0;
  constructor(private readonly eng: CircuitSim) {}

  /** 开始一轮新的收集：清空票据（保留数组容量，避免反复分配） */
  begin(): void {
    this.gs.length = 0;
    this.diodes.length = 0;
    this.is.length = 0;
    this.cs.length = 0;
    this.auxSeq = 0;
  }

  g(a: number, b: number, siemens: number): void {
    if (a === b) return;
    if (!(siemens > 0)) siemens = 1e-12;
    this.gs.push({ a, b, g: siemens });
  }
  i(a: number, b: number, amps: number): void {
    if (a === b || amps === 0) return;
    this.is.push({ a, b, i: amps });
  }
  vccs(out: number, inn: number, cp: number, cm: number, gm: number): void {
    if (out === inn || cp === cm || !(gm > 0)) return;
    this.cs.push({ out, inn, cp, cm, gm });
  }
  diode(key: string, a: number, k: number, vf: number, ron: number, hold = false): boolean {
    const on = this.eng.diodeState(key);
    if (on) {
      // 导通：戴维南支路 a —ron→ m —vf源→ k。
      // 这样二极管电流 = (Va-Vm)/ron 是真实的物理电流，注入电流只在 m-k 支路内部循环，
      // 不会像“电导+注入”那样从阳极漏出幻影电流。
      const m = this.eng.auxNodeBase() + this.auxSeq++;
      this.gs.push({ a, b: m, g: 1 / ron });
      this.gs.push({ a: m, b: k, g: DIODE_VF_STIFF });
      this.is.push({ a: k, b: m, i: vf * DIODE_VF_STIFF });
      this.diodes.push({ key, a, k, m, vf, ron, hold: hold || undefined });
    } else {
      // 关断：只剩漏电（不参与浮空连通性判断）
      this.diodes.push({ key, a, k, m: -1, vf, ron, hold: hold || undefined });
      this.gs.push({ a, b: k, g: 1e-9 });
    }
    return on;
  }
  /** 本轮新增了多少辅助节点（算进矩阵规模） */
  get extraNodes(): number {
    return this.auxSeq;
  }
  /** 供 solveLinear 用 */
  stamps(): {
    gs: GStamp[];
    is: { a: number; b: number; i: number }[];
    cs: CStamp[];
  } {
    return { gs: this.gs, is: this.is, cs: this.cs };
  }
}

export class CircuitSim {
  /** 求解计数（轻量计数器，给测试和性能剖析看：settle 次数 / 线性解次数 / 非线性迭代次数等） */
  readonly stats = {
    settles: 0,
    solves: 0,
    iters: 0,
    matrixN: 0,
    /** 二极管开/关翻转次数 */
    diodeFlips: 0,
    /** 三极管工作点翻转次数 */
    postFlips: 0,
    /** 打满迭代上限（判振荡）的次数 */
    oscCount: 0,
    /** 引脚状态对象分配数 */
    pinObjs: 0,
    /** 靠签名去重跳过的 settle 次数 */
    settleSkips: 0,
  };

  /** 仿真中 */
  running = false;
  /** 时钟频率（Hz），start(clockHz) 给 */
  clockHz = 11059200;
  /** 引擎当前推进到的机器周期 */
  now = 0;

  readonly vccVoltage: number;
  readonly floatingPolicy: NonNullable<CircuitSimOptions['floatingRead']>;

  private parts: PartInst[] = [];
  private devices: Device[] = [];
  private deviceById = new Map<string, Device>();

  /** `${partId}|${pin}` → 节点号 */
  private nodeMap = new Map<string, number>();
  /** 节点号 → 上面接了几个引脚（判断“有没有接线”用） */
  private nodePinCount: number[] = [];
  private nodeCount = 1;

  private nodeVolt: Float64Array<ArrayBufferLike> = new Float64Array(1);
  private nodeFloat: boolean[] = [];
  /** 二极管开/关状态（键 = `${partId}#${local}`），跨求解保留做迭代初值 */
  private readonly diodeOn = new Map<string, boolean>();
  private diodeCurrents = new Map<string, number>();
  private lastDiodes: DiodeRef[] = [];
  private lastGs: GStamp[] = [];
  /** 非线性迭代来回翻的标志（每次 settle 重算） */
  private nonlinearOsc = false;

  /** `${partId}|${pin}` → 运行态缓存（对象在 pinEntries 里复用） */
  private pinCache = new Map<string, PinState>();
  /** updateCaches 的扁平遍历清单（load 后第一次求解时建） */
  private pinEntries: Array<{ part: PartInst; pin: string; obj: PinState }> = [];
  private issuesDirty = true;
  private issues: EngineIssue[] = [];
  private issueKeys = new Set<string>();
  /** 装载阶段记下的结构性问题（未知元件、坏导线），每次刷新诊断都带上 */
  private builtinIssues: EngineIssue[] = [];

  private listeners = new Set<CircuitListener>();

  /** 复用的打票收集器（每次求解 begin() 清空） */
  private readonly stampSink: Sink;
  /** 定时事件缓存：minEventAt = 全部设备里最早的下一事件；dirty = 需要重扫 */
  private eventsDirty = true;
  private minEventAt = Number.POSITIVE_INFINITY;

  constructor(options?: CircuitSimOptions) {
    this.vccVoltage = options?.vcc ?? 5;
    this.floatingPolicy = options?.floatingRead ?? 'keep';
    this.stampSink = new Sink(this);
  }

  // ───────────────────────── 装载 / 启停 ─────────────────────────

  load(doc: CircuitDoc): void {
    this.running = false;
    this.now = 0;
    this.diodeOn.clear();
    this.diodeCurrents.clear();
    this.issues = [];
    this.settleSnaps.clear(); // 换电路：签名一切重来
    // issueKeys 故意不清：换电路后如果诊断全消失了，diff 还能发出“清空”事件
    this.build(doc);
    this.settle();
  }

  start(clockHz: number): void {
    this.clockHz = clockHz > 0 ? clockHz : 11059200;
    this.now = 0;
    this.diodeOn.clear();
    this.diodeCurrents.clear();
    this.settleSnaps.clear(); // 非线性状态清零了：就算输入一样也要重新解
    for (const d of this.devices) d.reset();
    this.running = true;
    this.issuesDirty = true;
    this.settle();
  }

  stop(): void {
    this.running = false;
  }

  /**
   * 电路只是挪了位置 / 转了向 / 翻了面（元件、属性、接线都没变，调用方先用 sameWiring 判断）：
   * 不重建设备，只把元件的引用换成新的一份。液晶上的字、电位器的位置、存储器里的数据这些运行态全部保住，
   * 仿真时间接着走。属性一个字没变，所以元件里按属性算好的东西不用动。
   */
  retarget(doc: CircuitDoc): void {
    const byId = new Map(doc.parts.map((p) => [p.id, p] as const));
    for (const d of this.devices) {
      const fresh = byId.get(d.part.id);
      if (fresh) (d as { part: PartInst }).part = fresh;
    }
    for (const e of this.pinEntries) {
      const fresh = byId.get(e.part.id);
      if (fresh) e.part = fresh;
    }
    this.parts = doc.parts;
  }

  // ───────────────────────── 装载：建网表 + 建设备 ─────────────────────────

  private build(doc: CircuitDoc): void {
    this.devices = [];
    this.deviceById.clear();
    this.nodeMap.clear();
    this.nodeCount = 1;
    this.pinCache.clear();
    this.nodeFloat = [];
    this.nodePinCount = [];
    this.nonlinearOsc = false;
    this.lastDiodes = [];
    this.lastGs = [];
    this.builtinIssues = [];

    this.parts = doc.parts;
    this.pinEntries = [];

    const pinKeys: string[] = [];
    const idxOf = new Map<string, number>();
    const parent: number[] = [];
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    for (const part of doc.parts) {
      const def = partDefOrNull(part.type);
      if (!def) {
        this.builtinIssues.push({
          key: `type|${part.id}`,
          partId: part.id,
          severity: 'error',
          message: `不认识的元件类型“${part.type}”（${part.id}），已从电路里忽略`,
        });
        continue;
      }
      for (const p of def.pins) {
        const key = `${part.id}|${p.name}`;
        idxOf.set(key, pinKeys.length);
        parent.push(pinKeys.length);
        pinKeys.push(key);
      }
    }
    // GND 符号的引脚并到一起（最后映射到节点 0）
    let gndRep = -1;
    for (const part of doc.parts) {
      if (part.type !== 'gnd') continue;
      const idx = idxOf.get(`${part.id}|gnd`);
      if (idx === undefined) continue;
      if (gndRep < 0) gndRep = idx;
      else union(gndRep, idx);
    }
    // VCC 符号同名全局相连
    let vccRep = -1;
    for (const part of doc.parts) {
      if (part.type !== 'vcc') continue;
      const idx = idxOf.get(`${part.id}|vcc`);
      if (idx === undefined) continue;
      if (vccRep < 0) vccRep = idx;
      else union(vccRep, idx);
    }
    // 导线
    for (const w of doc.wires ?? []) {
      const ia = idxOf.get(`${w.a.part}|${w.a.pin}`);
      const ib = idxOf.get(`${w.b.part}|${w.b.pin}`);
      if (ia === undefined || ib === undefined) {
        this.builtinIssues.push({
          key: `wire|${w.id}`,
          severity: 'error',
          message: `有一根导线（${w.id}）接到了不存在的引脚上（${w.a.part}.${w.a.pin} ↔ ${w.b.part}.${w.b.pin}），请删掉重连`,
        });
        continue;
      }
      union(ia, ib);
    }

    // 根 → 节点号：GND 根固定为 0，其余从 1 编
    const rootToNode = new Map<number, number>();
    const gndRoot = gndRep >= 0 ? find(gndRep) : -1;
    for (let i = 0; i < pinKeys.length; i++) {
      const root = find(i);
      let node = rootToNode.get(root);
      if (node === undefined) {
        node = root === gndRoot ? 0 : this.nodeCount++;
        rootToNode.set(root, node);
      }
      this.nodeMap.set(pinKeys[i], node);
    }
    this.nodeCount = Math.max(this.nodeCount, 1);
    this.nodeVolt = new Float64Array(this.nodeCount);
    this.nodePinCount = new Array<number>(this.nodeCount).fill(0);
    for (const key of pinKeys) {
      this.nodePinCount[this.nodeMap.get(key)!]++;
    }

    // 建设备
    for (const part of doc.parts) {
      if (!partDefOrNull(part.type)) continue;
      const dev = createDevice(part);
      if (!dev) continue;
      dev.host = new HostImpl(this, dev);
      this.devices.push(dev);
      this.deviceById.set(part.id, dev);
    }
    this.memoEnabled = this.devices.every((d) => !d.isSequential);
    this.settleSnaps.clear();
  }

  // ───────────────────────── 查询（给 HostImpl / 对外） ─────────────────────────

  nodeOf(partId: string, pin: string): number {
    return this.nodeMap.get(`${partId}|${pin}`) ?? 0;
  }

  pinVoltage(partId: string, pin: string): number {
    return this.pinCache.get(`${partId}|${pin}`)?.voltage ?? Number.NaN;
  }

  /** 原始解电压：浮空岛给 ≈0V（供设备迭代用；浮空与否用 pinAnchored / logic='Z' 表达） */
  rawVoltage(partId: string, pin: string): number {
    return this.nodeVolt[this.nodeOf(partId, pin)] ?? 0;
  }

  pinLogic(partId: string, pin: string): Logic {
    return this.pinCache.get(`${partId}|${pin}`)?.logic ?? 'Z';
  }

  pinAnchored(partId: string, pin: string): boolean {
    return this.nodeFloat[this.nodeOf(partId, pin)] !== true;
  }

  pinWired(partId: string, pin: string): boolean {
    return this.nodePinCount[this.nodeOf(partId, pin)] > 1;
  }

  diodeCurrent(key: string): number {
    return this.diodeCurrents.get(key) ?? 0;
  }

  markIssuesDirty(): void {
    this.issuesDirty = true;
  }

  /** 二极管当前的开/关状态（Sink 打票时用） */
  diodeState(key: string): boolean {
    return this.diodeOn.get(key) ?? false;
  }

  /** 辅助节点的起始编号（Sink 给导通二极管挂戴维南中点用） */
  auxNodeBase(): number {
    return this.nodeCount;
  }

  emitEvent(event: CircuitEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        /* 界面的监听器出错不能带停仿真 */
      }
    }
  }

  subscribe(listener: CircuitListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ───────────────────────── 求解主流程 ─────────────────────────

  /** 打票 + 线性解 + 非线性迭代；收敛后统一刷新一次引脚缓存 */
  private solveOnce(): void {
    this.nonlinearOsc = false;
    const sink = this.stampSink;
    let total = this.nodeCount;

    for (let iter = 0; ; iter++) {
      this.stats.iters++;
      sink.begin();
      for (const d of this.devices) d.stamp(sink);
      total = this.nodeCount + sink.extraNodes; // 辅助节点算进矩阵
      this.stats.solves++;
      this.stats.matrixN = Math.max(this.stats.matrixN, total);
      let v = solveLinear(total, sink.gs, sink.is, sink.cs);
      if (!v) v = new Float64Array(total);
      this.lastDiodes = sink.diodes;
      this.nodeVolt = v;
      this.lastGs = sink.gs;
      this.lastIs = sink.is;

      // 二极管电流：导通 = 戴维南支路电流 (Va-Vm)/ron（真实物理电流）；关断 = 漏电
      this.diodeCurrents.clear();
      for (const di of this.lastDiodes) {
        if (di.m >= 0) {
          this.diodeCurrents.set(di.key, (this.nodeVolt[di.a] - this.nodeVolt[di.m]) / di.ron);
        } else {
          this.diodeCurrents.set(di.key, (this.nodeVolt[di.a] - this.nodeVolt[di.k]) * 1e-9);
        }
      }

      // 二极管状态迭代。两段式：先收“关断”；本轮有关断发生就不开新的导通。原因：一只
      // “导通但零电流”的死二极管会把共享阴极节点拖到 −vf，同一解里共享该节点的兄弟二极管
      // 看到 vd≈vf 会误判导通，下一轮又反过来——两只轮流“接力”，每次都打满迭代上限
      // （共阳数码管消隐就撞这个）。关断先落定，下一轮电压干净了再开新的，最多多花一轮迭代。
      let turnedOff = false;
      let turnedOn = false;
      for (const di of sink.diodes) {
        const on = this.diodeOn.get(di.key) ?? false;
        if (on && di.m >= 0) {
          const vd = v[di.a] - v[di.k];
          // 导通中：电流掉到 ≈0（“零电流导通”的退化平衡）或压降塌了，都算关断。
          // hold（放大态的 be 结）例外：它的电流由外电路决定（跟随器负载没导通时可以小到 pA，
          // 还会被 c-e 之间的垫底电导顶成反向），压降撑住就是真导通；按零电流关断它会造成
          // be/负载轮流导通的假振荡。截止态的 be 结不享受这个待遇（由三极管自己决定 hold）：
          // 基极拉低以后它要是还“通着”，发射极就被钉在 −0.7V，和实物（≈0V）对不上。
          const i = (v[di.a] - v[di.m]) / di.ron;
          if ((!di.hold && i <= 1e-9) || vd < di.vf - DIODE_OFF_MARGIN) {
            this.diodeOn.set(di.key, false);
            turnedOff = true;
            this.stats.diodeFlips = (this.stats.diodeFlips ?? 0) + 1;
          }
        }
      }
      if (!turnedOff) {
        for (const di of sink.diodes) {
          const on = this.diodeOn.get(di.key) ?? false;
          if (!on) {
            const vd = v[di.a] - v[di.k];
            // 只有压降真的超过 vf 才开：开了以后电流 = (vd − vf) / (电源内阻 + ron)，
            // vd 不到 vf 时开出来的一定是反向电流，下一轮又得关——来回翻到上限。
            // 没被选中的那几位数码管正是这种：公共端被别的段顶到 vf，每只段的两端
            // 差着几毫伏，以前的“提前 20mV 开”让它们永远翻个不停。
            if (vd > di.vf + DIODE_ON_EPS) {
              this.diodeOn.set(di.key, true);
              turnedOn = true;
              this.stats.diodeFlips = (this.stats.diodeFlips ?? 0) + 1;
            }
          }
        }
      }
      // 三极管等设备自己的工作点迭代
      let postChanged = false;
      for (const d of this.devices) {
        if (d.postSolve()) {
          postChanged = true;
          this.stats.postFlips = (this.stats.postFlips ?? 0) + 1;
        }
      }
      if (!turnedOff && !turnedOn && !postChanged) break; // 收敛
      // 迭代超限：状态在来回翻（振荡），保持当前状态停手
      if (iter >= MAX_NONLINEAR_ITER) {
        this.nonlinearOsc = true;
        this.stats.oscCount = (this.stats.oscCount ?? 0) + 1;
        // 收尾两步，保证「保持下来的状态」物理上有界：
        // (1) 全部非线性元件捺到安全态（三极管 = off，打票只剩 be 二极管，线性必有界）——
        //     否则迭代中间的荒谬工作点（集电极负几千伏、电阻里十几安）会被当成结果报出去。
        //     注意不能再跑 postSolve：它在有界的旧电压上又会翻回 active，最终解就又野掉了。
        // (2) 再做一次与保持状态一致的解（最后一次线性解用的是翻转前的票）。
        for (const d of this.devices) d.oscSafeState();
        sink.begin();
        for (const d of this.devices) d.stamp(sink);
        total = this.nodeCount + sink.extraNodes;
        let vf = solveLinear(total, sink.gs, sink.is, sink.cs);
        if (!vf) vf = new Float64Array(total);
        this.nodeVolt = vf;
        this.lastGs = sink.gs;
        this.lastIs = sink.is;
        this.diodeCurrents.clear();
        for (const di of sink.diodes) {
          if (di.m >= 0) {
            this.diodeCurrents.set(di.key, (this.nodeVolt[di.a] - this.nodeVolt[di.m]) / di.ron);
          } else {
            this.diodeCurrents.set(di.key, (this.nodeVolt[di.a] - this.nodeVolt[di.k]) * 1e-9);
          }
        }
        break;
      }
    }
    // 收敛后统一刷新：引脚电压/电平/电流 + 单片机读口缓存（每轮迭代里刷是白刷，
    // 迭代中间没有任何设备读 logic()/anchored()，读的都是原始解 nodeVolt）
    this.updateCaches(total);
  }

  private lastIs: { a: number; b: number; i: number }[] = [];

  /** 把解变成每个引脚的电压/电平/电流 + 单片机读口缓存（收敛后跑一次）。
   *  引脚缓存对象和键都按 load 时的结构复用（只改字段值），紧循环写口的电路
   *  一秒要 settle 几万次，不復用的话每秒白造几百万个对象。 */
  private updateCaches(totalNodes: number): void {
    this.nodeFloat = analyzeFloating(totalNodes, this.lastGs);
    if (this.pinEntries.length === 0) {
      for (const part of this.parts) {
        const def = partDefOrNull(part.type);
        if (!def) continue;
        for (const p of def.pins) {
          const obj: PinState = { voltage: Number.NaN, logic: 'Z', current: 0 };
          this.pinEntries.push({ part, pin: p.name, obj });
          this.pinCache.set(`${part.id}|${p.name}`, obj);
        }
      }
    }
    for (const e of this.pinEntries) {
      const node = this.nodeOf(e.part.id, e.pin);
      const floating = this.nodeFloat[node] === true;
      const voltage = floating ? Number.NaN : this.nodeVolt[node];
      const logic: Logic = floating ? 'Z' : classify(voltage);
      const dev = this.deviceById.get(e.part.id);
      e.obj.voltage = voltage;
      e.obj.logic = logic;
      e.obj.current = dev ? dev.pinCurrent(e.pin) : 0;
    }
    this.stats.pinObjs++;
    for (const d of this.devices) {
      const mcu = mcuCapable(d);
      if (mcu) mcu.refreshReadCache(this.floatingPolicy);
    }
    this.issuesDirty = true;
  }

  /**
   * 引擎状态版本号：每次 settle（电平/诊断可能变）或时间推进后 +1。
   * 给读口一侧做缓存用：版本号没变 ⇒ 所有引脚电平和上次读时一样，可以直接用上次的值。
   * readMcuPort 的慢路径（cycle 超前 → pumpEvents 推进时间）也会让版本号变。
   */
  stateVersion = 0;

  /** settle 的输入签名去重：签名 = 所有单片机的锁存器/接管表 + 控制代数 + 事件代数。
   *  能进签名的只有「决定 stamp() 结果」的输入；元件的其余状态只能经 sync（在 settle
   *  内）、tick（eventEpoch+1）或 control（ctrlEpoch+1）变化，都换代数。
   *  紧循环扫描的程序（键盘、数码管）会反复写出同样的口线值——签名见过就说明电路输入
   *  和上次完整求解时一模一样，恢复那次求解的输出快照即可，不用再解方程。
   *  sync 照跑：数码管/点阵的余辉时间戳要跟着仿真时间走（长时间扫同一位也不能熄）。 */
  private readonly settleSnaps = new Map<string, SettleSnap>();
  private ctrlEpoch = 0;
  private eventEpoch = 0;
  /** 电路里没有时序逻辑元件时才允许签名去重（build 时定） */
  private memoEnabled = false;

  private settleSignature(): string {
    let sig = `c${this.ctrlEpoch}e${this.eventEpoch}`;
    for (const d of this.devices) {
      const s = d.sigState();
      if (s) sig += `|${s}`;
    }
    return sig;
  }

  /** 把「这次完整求解的结果」存成快照（电压解、二极管状态/电流、引脚缓存、元件工作点） */
  private storeSnapshot(sig: string): void {
    const volt = this.nodeVolt.slice();
    const dKeys: string[] = [];
    const dBits: number[] = [];
    const dI: number[] = [];
    for (const di of this.lastDiodes) {
      dKeys.push(di.key);
      dBits.push(this.diodeOn.get(di.key) ? 1 : 0);
      dI.push(this.diodeCurrents.get(di.key) ?? 0);
    }
    const pins = new Float64Array(this.pinEntries.length * 3);
    for (let i = 0; i < this.pinEntries.length; i++) {
      const o = this.pinEntries[i].obj;
      pins[i * 3] = o.voltage;
      pins[i * 3 + 1] = o.logic === 'Z' ? -1 : o.logic;
      pins[i * 3 + 2] = o.current;
    }
    const ops: Array<{ dev: Device; s: unknown }> = [];
    for (const d of this.devices) {
      const c = d.captureOps();
      if (c !== null) ops.push({ dev: d, s: c });
    }
    const mk = (): SettleSnap => ({
      volt,
      nodeFloat: this.nodeFloat.slice(),
      dKeys,
      dBits,
      dI,
      pins,
      ops,
    });
    if (this.settleSnaps.size > 64) {
      // 超容量整体清掉（连续换状态的罕见电路退回全量解，不影响正确性）
      this.settleSnaps.clear();
    }
    this.settleSnaps.set(sig, mk());
  }

  private restoreSnapshot(s: SettleSnap): void {
    if (this.nodeVolt.length === s.volt.length) this.nodeVolt.set(s.volt);
    else this.nodeVolt = s.volt.slice();
    this.nodeFloat = s.nodeFloat;
    this.diodeOn.clear();
    this.diodeCurrents.clear();
    for (let i = 0; i < s.dKeys.length; i++) {
      this.diodeOn.set(s.dKeys[i], s.dBits[i] === 1);
      this.diodeCurrents.set(s.dKeys[i], s.dI[i]);
    }
    for (let i = 0; i < this.pinEntries.length; i++) {
      const o = this.pinEntries[i].obj;
      o.voltage = s.pins[i * 3];
      const lg = s.pins[i * 3 + 1];
      o.logic = lg === -1 ? 'Z' : lg === 1 ? 1 : 0;
      o.current = s.pins[i * 3 + 2];
    }
    for (const { dev, s: ops } of s.ops) dev.restoreOps(ops);
  }

  /** 一整套：解 → 数字逻辑联动（≤20 轮）。诊断挪到 getIssues() 惰性刷新 */
  private settle(): void {
    if (!this.memoEnabled) {
      // 电路里有时序逻辑元件（移位寄存器/LCD/串口/舵机/步进/无源蜂鸣器）：
      // 同一种电平脉冲重复出现是新的时钟沿，签名去重区分不了「第几次」，老老实实每次都解
      this.stats.settles++;
      this.solveOnce();
      this.syncLoop();
      this.invalidateEvents();
      this.stateVersion++;
      return;
    }
    const sig = this.settleSignature();
    const snap = this.settleSnaps.get(sig);
    if (snap) {
      // 输入和之前某次完整求解时一样：恢复那次的结果，不解方程
      this.restoreSnapshot(snap);
      // sync 照跑（余辉时间戳要新鲜）。正常不会报电气变化；
      // 真报了（防御）就补全量解并重存快照
      let reSolved = false;
      for (let round = 0; round < MAX_SYNC_ROUNDS; round++) {
        let any = false;
        for (const d of this.devices) {
          if (d.sync()) any = true;
        }
        if (!any) break;
        this.solveOnce();
        this.updateCaches(this.nodeVolt.length);
        reSolved = true;
      }
      if (reSolved) this.storeSnapshot(sig);
      this.stateVersion++;
      this.stats.settleSkips++;
      return;
    }
    this.stats.settles++;
    this.solveOnce();
    this.syncLoop();
    this.storeSnapshot(sig);
    this.invalidateEvents();
    this.stateVersion++;
  }

  /** 数字逻辑联动（≤20 轮），每轮联动后重解 */
  private syncLoop(): void {
    for (let round = 0; round < MAX_SYNC_ROUNDS; round++) {
      let any = false;
      for (const d of this.devices) {
        if (d.sync()) any = true;
      }
      if (!any) break;
      this.solveOnce();
    }
  }

  // ───────────────────────── 用户操作 / 单片机对接 ─────────────────────────

  setControl(partId: string, control: string, value: unknown): void {
    const dev = this.deviceById.get(partId);
    if (!dev) return;
    if (dev.control(control, value)) {
      this.ctrlEpoch++;
      this.settle();
    }
  }

  onMcuPortWrite(mcuId: string, port: number, latch: number, cycle: number): void {
    if (!this.running) return;
    const mcu = mcuCapable(this.deviceById.get(mcuId) ?? null);
    if (!mcu) return;
    // 写口线发生在 cycle：比它早的定时事件按时间顺序先发生
    this.pumpEvents(cycle);
    if (mcu.setLatch(port, latch)) this.settle();
  }

  readMcuPort(mcuId: string, port: number, cycle: number): number {
    const mcu = mcuCapable(this.deviceById.get(mcuId) ?? null);
    if (!mcu) return 0xff;
    // 内核在 cycle 时刻读：把到点的定时事件先处理掉（快路径：cycle ≤ now 直接跳过）
    this.pumpEvents(cycle);
    return mcu.readPort(port & 3);
  }

  /** 调试面板取快照用：和 readMcuPort 一样，但不把“读了悬空脚”记成程序的行为 */
  peekMcuPort(mcuId: string, port: number, cycle: number): number {
    const mcu = mcuCapable(this.deviceById.get(mcuId) ?? null);
    if (!mcu) return 0xff;
    this.pumpEvents(cycle);
    return mcu.peekPort(port & 3);
  }

  /** 单片机引脚被片上外设接管（串口 TXD 这类）：强推挽输出；null = 交还口线锁存器 */
  setMcuPinDrive(mcuId: string, pin: string, level: 0 | 1 | null, cycle: number): void {
    const mcu = mcuCapable(this.deviceById.get(mcuId) ?? null);
    if (!mcu) return;
    this.pumpEvents(cycle);
    if (mcu.setPinDrive(pin, level)) {
      this.ctrlEpoch++;
      this.settle();
    }
  }

  /** 设备的下一个定时事件可能变了：作废缓存，下次用的时候重扫 */
  private invalidateEvents(): void {
    this.eventsDirty = true;
  }

  private rescanEvents(): void {
    let t = Number.POSITIVE_INFINITY;
    for (const d of this.devices) {
      const e = d.nextEvent();
      if (e < t) t = e;
    }
    this.minEventAt = t;
    this.eventsDirty = false;
  }

  /** 把到点的定时事件按顺序处理掉（cycle ≤ now 时是 O(1) 快路径；没事到点时只查一次缓存） */
  private pumpEvents(cycle: number): void {
    if (!this.running || cycle <= this.now) return;
    if (this.eventsDirty) this.rescanEvents();
    if (this.minEventAt > cycle) {
      // 最近的事件也在目标之后：不用解任何事件，时间直接推进
      this.now = cycle;
      this.stateVersion++;
      return;
    }
    let dirty = false;
    let guard = 0;
    for (;;) {
      if (this.eventsDirty) this.rescanEvents();
      if (this.minEventAt > cycle) break;
      if (++guard > MAX_EVENTS_PER_ADVANCE) break;
      const target = this.minEventAt;
      this.now = Math.max(this.now, target);
      // 同一时刻到点的设备都在这一拍处理掉（按设备表顺序，和逐个扫最小值的顺序一致）
      for (const d of this.devices) {
        if (d.nextEvent() <= target) {
          if (d.tick()) dirty = true;
        }
      }
      this.eventsDirty = true; // tick 可能改了设备自己的下一个事件
    }
    this.now = Math.max(this.now, cycle);
    this.stateVersion++;
    if (dirty) {
      this.eventEpoch++; // 有电气影响的定时事件发生过了：签名要变，settle 不能跳
      this.settle();
    }
  }

  advance(cycle: number): void {
    if (!this.running) return;
    this.pumpEvents(cycle);
  }

  nextEventCycle(): number {
    if (!this.running) return Number.POSITIVE_INFINITY;
    if (this.eventsDirty) this.rescanEvents();
    return this.minEventAt;
  }

  // ───────────────────────── 状态 / 诊断 / 串口 ─────────────────────────

  getStates(): PartStateMap {
    const out: PartStateMap = {};
    for (const part of this.parts) {
      const dev = this.deviceById.get(part.id);
      const def = partDefOrNull(part.type);
      if (!def) continue;
      const pins: Record<string, PinState> = {};
      for (const p of def.pins) {
        const cached = this.pinCache.get(`${part.id}|${p.name}`);
        pins[p.name] = {
          voltage: cached?.voltage ?? Number.NaN,
          logic: cached?.logic ?? 'Z',
          current: cached?.current ?? 0,
        };
      }
      out[part.id] = { pins, view: dev ? dev.view() : null };
    }
    return out;
  }

  getIssues(): CircuitIssue[] {
    if (this.issuesDirty) this.refreshIssues();
    return this.issues.map((i) => ({
      partId: i.partId,
      pin: i.pin,
      severity: i.severity,
      message: i.message,
    }));
  }

  probeAll(): Record<string, PinState> {
    const out: Record<string, PinState> = {};
    for (const [key, st] of this.pinCache) {
      const i = key.indexOf('|');
      out[`${key.slice(0, i)}:${key.slice(i + 1)}`] = {
        voltage: st.voltage,
        logic: st.logic,
        current: st.current,
      };
    }
    return out;
  }

  serialSend(partId: string, text: string): void {
    const uart = uartCapable(this.deviceById.get(partId) ?? null);
    if (uart && uart.enqueue(text)) {
      this.ctrlEpoch++;
      this.settle();
    }
  }

  serialView(partId: string): SerialPortView {
    const uart = uartCapable(this.deviceById.get(partId) ?? null);
    return uart ? { baud: uart.baudView() } : { baud: 0 };
  }

  // ───────────────────────── 诊断 ─────────────────────────

  private refreshIssues(): void {
    this.issuesDirty = false;
    const list: EngineIssue[] = [...this.builtinIssues];
    if (this.nonlinearOsc) {
      list.push({
        key: 'osc',
        severity: 'warning',
        message:
          '电路里有二极管/三极管的工作点在两个状态之间来回跳，已取最后一种状态继续仿真。常见原因：LED 回路里没有电阻，或者三极管基极没接上下拉',
      });
    }
    for (const d of this.devices) d.collectIssues(list);

    const seen = new Set<string>();
    const dedup: EngineIssue[] = [];
    for (const i of list) {
      const key = i.key ?? `${i.partId ?? ''}|${i.pin ?? ''}|${i.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dedup.push({ ...i, key });
    }
    dedup.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
    // 事件：新出现的诊断逐条发；全部消掉发一条 null
    for (const i of dedup) {
      if (!this.issueKeys.has(i.key)) this.emitEvent({ type: 'issue', issue: i });
    }
    if (dedup.length === 0 && this.issueKeys.size > 0) {
      this.emitEvent({ type: 'issue', issue: null });
    }
    this.issueKeys = seen;
    this.issues = dedup;
  }
}

/** 按电压分逻辑电平：≥2V 是 1，≤0.8V 是 0，中间取近的 */
export function classify(voltage: number): 0 | 1 {
  if (voltage >= 2.0) return 1;
  if (voltage <= 0.8) return 0;
  return voltage >= 1.4 ? 1 : 0;
}
