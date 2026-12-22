/**
 * 红外遥控器（NEC 编码）+ 红外接收头 HS0038 —— 木西应用板（MX-MCS51-YYB）U701 那颗三脚接收头
 * 和课程配套的小遥控器（B 站 BV1otzYBSEBu P89「红外遥控接收与键码显示」）。
 *
 * 怎么「贴着真件做」（出处见 work/Q/q44-ir/summary.md，2026-12-18 核对）：
 * - NEC 格式（sbprojects.net/knowledge/ir/nec.php，源自 NEC/Renesas 资料）：9ms 载波 + 4.5ms 空档引导码，
 *   32 位数据 = 8 位地址 + 8 位地址反码 + 8 位键码 + 8 位键码反码，每位 = 560µs 载波 + 560µs（逻辑 0，
 *   共 1.12ms）/ 1690µs（逻辑 1，共 2.25ms）空档，LSB 先发，结尾多一个 560µs 载波（停止码）；
 *   按住不放每 110ms 发一帧重复码（9ms 载波 + 2.25ms 空档 + 560µs 载波）。
 *   课程课件把时长换算成定时器计数（时长µs × 11.0592/12）：引导码 12442、逻辑 1 = 2074、逻辑 0 = 1032
 *   （dl/89/timing_values.png）。本文件的分段时长就按这套数：9ms→8294、4.5ms→4148（四舍五入是 4147，
 *   取 4148 才对上课件的合计 12442）、560µs→516、1690µs→1558（516+1558=2074）。
 * - HS0038 是 38kHz 一体化接收头（对标原厂件 Vishay TSOP1738：Vs 4.5~5.5V、≈0.6mA、每段载波 ≥10 个
 *   载波周期、通带 ~8kHz）：**收到载波 OUT 变低、没收到放开（集电极/开漏输出）**，要外接上拉电阻
 *   （课程应用板上就是 R701 10kΩ 接 VCC）。仿真里不真发 38kHz 载波（白烧算力）：遥控器按段声明
 *   「此刻在发载波」，接收头看到就拉低 OUT；但对载波频率有选择性——发射载波偏离中心 38kHz 超过
 *   ±4kHz（半带宽）就不响应，跟真件的通带一个意思。
 * - 最小突发门限（TSOP17 手册：每段载波 ≥10 个载波周期 ≈ 263µs 才认，段间空档也要 ≥10 个周期才放开）
 *   照手册做严了：接收头看到载波并不马上拉低，要等够 263µs；载波停了也要等够 263µs 才放开。
 *   这样「学生自己发的段太短」在仿真里就和真板一样不认。两个门限一样长 → 每个沿整体晚同样的
 *   时间 → 下降沿到下降沿的间隔（课程解码法量的是这个）和理想方波一分不差，课件的 12442/2074/1032
 *   原样保留。没做的（记在这里）：真件收到长载波后 AGC 会暂时降低灵敏度（TSOP17 手册的行为注记），
 *   课程帧长都在正常范围，没建模；接收延时按手册下限取常数，没做随温度/电压的漂移。
 * - 两个元件之间用本文件里的模块级「空中信道」小对象：同一份引擎里的遥控器都往那儿报
 *   「我现在发不发载波、载波多少 Hz」，接收头去查。不需要动引擎。改参数（属性面板）会把整份电路
 *   重载、运行态清零——遥控器正在发的时候改参数，这帧就没了，跟换了个新遥控器一样。
 *
 * 遥控器按键布局和键值：标准「车用 MP3」NEC 小遥控器（课件 PPT #76/#77 的照片就是这一款）。
 * 课件演示帧里核到的值：地址 00（k128）、键码 47（k131）和 46（k132）——正好是 CH+ 和 CH；
 * 其余键值是这一款遥控器公开通用的键值表（0x45/0x46/0x47 与演示帧对上，其余未逐键在课件核到，
 * 用真板实测时以实测为准）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { LABEL, SILK, mono, pins, pinLabel, rectFill, stub, text, line, circle } from '../svg';

// ───────────────────────── NEC 时序常数（分段时长，机器周期 @11.0592MHz） ─────────────────────────

/** µs → 机器周期（12 分频）。11.0592MHz 下：9000µs→8294、560µs→516 */
function usToCycles(us: number, clockHz: number): number {
  return Math.max(1, Math.round((us * 1e-6 * clockHz) / 12));
}

/** 引导码低电平（9ms 载波）→ 8294 周期 */
const HEAD_L_US = 9000;
/** 引导码高电平（4.5ms 空档）→ 4148 周期；8294+4148 = 12442，同课件 TH1/TL1 合计数 */
const HEAD_H_US = 4500;
/** 每位/停止码的载波段（560µs）→ 516 周期 */
const BURST_US = 560;
/** 逻辑 0 的空档（560µs）→ 516；一位合计 1032，同课件 */
const GAP0_US = 560;
/** 逻辑 1 的空档（1690µs）→ 1558；一位合计 2074，同课件 */
const GAP1_US = 1690;
/** 重复码的空档（2.25ms）→ 2074 周期 */
const REPEAT_SPACE_US = 2250;
/** 按住不放：重复码每 110ms 一帧（从帧头算）→ 101376 周期 */
const REPEAT_PERIOD_US = 110000;

// ───────────────────────── 空中信道（同一份引擎里的遥控器 ↔ 接收头） ─────────────────────────

/** HS0038 的中心频率（Hz）。真件是定频的，属性面板不给调 */
export const HS0038_CENTER_HZ = 38000;
/** 接收头通带的一半（Hz）：发射载波偏离中心超过它就不响应（TSOP17 通带 ~8kHz 的一半） */
export const HS0038_BAND_HZ = 4000;
/** 最小突发门限（秒）：手册的 10 个载波周期 */
export const HS0038_MIN_BURST_US = (10 / HS0038_CENTER_HZ) * 1e6;

/** 一个遥控器在信道里的登记：载波多少 Hz、此刻发不发（false=停发的墓碑，停发时刻在 at）、
 *  段推进计数（每翻一个载波段 +1，接收头拿它判幽灵）、本次状态从哪个周期起 */
interface TxSource {
  freqHz: number;
  epoch: number;
  at: number;
  carrier: boolean;
}

/**
 * 模块级「红外空气」：遥控器按段登记，接收头查询。只在本文件里用，不动引擎。
 * 幽灵防护：遥控器的引擎中途被整个丢掉（换电路、测试里丢仿真器）的话，没人来摘它的登记，
 * 接收头会以为天上一直有载波。所以每个登记带 epoch（遥控器每翻一个载波段 +1；按住不放的
 * 空档期每 15ms 心跳一次 +1），接收头定时扫地：谁 20ms（仿真时间）epoch 没动过就当幽灵摘掉——
 * 发一帧最长段 9ms、心跳 15ms，活着的遥控器任何 20ms 里都会动。
 */
class IrEther {
  private txs = new Map<object, TxSource>();

  /** 遥控器翻载波段时调用（at = 遥控器那边的周期，同一引擎里可比）。on=false 是停发登记（留着当墓碑） */
  setSource(dev: object, on: boolean, freqHz: number, at: number): void {
    const cur = this.txs.get(dev);
    this.txs.set(dev, { freqHz, epoch: (cur?.epoch ?? 0) + 1, at, carrier: on });
  }

  /** 按住不放的空档期心跳：只证明「我还活着」，不动载波状态、不改 at */
  touch(dev: object, freqHz: number): void {
    const cur = this.txs.get(dev);
    if (cur) this.txs.set(dev, { ...cur, freqHz, epoch: cur.epoch + 1 });
  }

  removeSource(dev: object): void {
    this.txs.delete(dev);
  }

  /**
   * 接收头定时扫地：epoch 在 staleCycles 里没变过的登记当幽灵摘掉。返回摘掉了几个。
   * seen 由接收头自己拿着（记每个遥控器的 epoch 从它自己哪个周期起没变）。
   */
  sweep(seen: Map<object, { epoch: number; since: number }>, now: number, staleCycles: number): number {
    let dropped = 0;
    for (const [dev, src] of this.txs) {
      const last = seen.get(dev);
      if (!last || last.epoch !== src.epoch) {
        seen.set(dev, { epoch: src.epoch, since: now });
      } else if (now - last.since > staleCycles) {
        this.txs.delete(dev);
        seen.delete(dev);
        dropped++;
      }
    }
    for (const dev of [...seen.keys()]) {
      if (!this.txs.has(dev)) seen.delete(dev);
    }
    return dropped;
  }

  /** 天上有没有「这个中心频率收得到」的载波；at = 这次载波状态是从遥控器的哪个周期起的 */
  matchFor(centerHz: number): { on: boolean; at: number } {
    let latest = -1;
    let on = false;
    let at = 0;
    for (const t of this.txs.values()) {
      if (Math.abs(t.freqHz - centerHz) > HS0038_BAND_HZ) continue;
      if (t.carrier) {
        on = true;
        if (t.at > latest) {
          latest = t.at;
          at = t.at;
        }
      } else if (!on && t.at > latest) {
        // 都没在发的时候：最近一条「停发」登记的时刻（同引擎可比），接收头拿它掐放开的门限
        latest = t.at;
        at = t.at;
      }
    }
    return { on, at };
  }

  /** 天上还有没有登记（接收头靠它决定要不要逐周期盯梢） */
  get airborne(): boolean {
    return this.txs.size > 0;
  }
}

const ETHER = new IrEther();

/** 接收头扫地的间隔（ms）：比一帧里最长的段（9ms 引导码）长，活着的遥控器不会被误摘 */
const SWEEP_MS = 12;
/** 一个登记多久没动算幽灵（ms）：发一帧最长段 9ms、心跳 15ms，20ms 没动必然是死登记 */
const GHOST_MS = 20;
/** 按住不放的遥控器在空档期的心跳间隔（ms）：比扫地间隔长一点，省事件 */
const KEEPALIVE_MS = 15;

// ───────────────────────── 遥控器的按键表（布局 + 键值） ─────────────────────────

/** 一个按键：id（control 名里用）、面板小字、NEC 键码、在画上的位置（列 x / 行 y，圆心） */
export interface RemoteKey {
  id: string;
  label: string;
  cmd: number;
  x: number;
  y: number;
}

const KEY_XS = [34, 70, 106];
const KEY_ROW0 = 74;
const KEY_DY = 34;

/** 按键表：7 行 × 3 列，从上到下。[id, 面板小字, NEC 键码] */
const KEY_ROWS: Array<Array<[string, string, number]>> = [
  [['ch-down', 'CH−', 0x45], ['ch', 'CH', 0x46], ['ch-up', 'CH+', 0x47]],
  [['prev', '◀|', 0x44], ['next', '▶|', 0x40], ['play', '▶‖', 0x43]],
  [['vol-down', 'V−', 0x07], ['vol-up', 'V+', 0x15], ['eq', 'EQ', 0x09]],
  [['k0', '0', 0x16], ['k100', '100+', 0x19], ['k200', '200+', 0x0D]],
  [['k1', '1', 0x0C], ['k2', '2', 0x18], ['k3', '3', 0x5E]],
  [['k4', '4', 0x08], ['k5', '5', 0x1C], ['k6', '6', 0x5A]],
  [['k7', '7', 0x42], ['k8', '8', 0x52], ['k9', '9', 0x4A]],
];

/** 21 键键值表（标准车用 MP3 遥控器，地址 0x00；0x45/0x46/0x47 已和课件演示帧对上） */
export const REMOTE_KEYS: RemoteKey[] = KEY_ROWS.flatMap((row, r) =>
  row.map(([id, label, cmd], c) => ({ id, label, cmd, x: KEY_XS[c], y: KEY_ROW0 + KEY_DY * r })),
);

function keyById(id: string): RemoteKey | undefined {
  return REMOTE_KEYS.find((k) => k.id === id);
}

/** 遥控器画布占位：宽 140、高 348（电池簧片落点在底边） */
const REMOTE_W = 140;
const REMOTE_H = 348;

// ───────────────────────── 红外遥控器：运行模型 ─────────────────────────

/** 一段发射：持续多少周期、这段发不发载波 */
interface TxSeg {
  dur: number;
  on: boolean;
}

/** 遥控器运行态给界面看的形状（view()） */
export interface RemoteView {
  /** 最后按下的键（没按过是空串） */
  lastKey: string;
  /** 最后按下键的面板小字 */
  lastLabel: string;
  /** 最后一帧发出的 4 个字节：地址、地址反码、键码、键码反码（没发过全 0） */
  bytes: [number, number, number, number];
  /** 现在正按着（重复码会跟着来） */
  holding: boolean;
  /** 此刻正在发载波段 */
  carrier: boolean;
}

export class IrRemoteDevice extends BaseDevice {
  override readonly isSequential = true; // 分段发射按时间走：不走签名去重
  private segs: TxSeg[] = [];
  private segIdx = 0;
  /** 当前段结束的绝对时刻（机器周期） */
  private segEndAt = 0;
  /** 本帧（本串重复码）第一段的起始时刻 */
  private frameStartAt = 0;
  /** 下一帧重复码的起始时刻；没有就是 null */
  private nextRepeatAt: number | null = null;
  /** 下一次心跳的时刻（按住不放的空档期，向信道证明自己活着） */
  private keepaliveAt = Number.POSITIVE_INFINITY;
  private holding = false;
  private carrier = false;
  private lastKey = '';
  private lastLabel = '';
  private bytes: [number, number, number, number] = [0, 0, 0, 0];

  override reset(): void {
    this.segs = [];
    this.segIdx = 0;
    this.segEndAt = 0;
    this.frameStartAt = 0;
    this.nextRepeatAt = null;
    this.keepaliveAt = Number.POSITIVE_INFINITY;
    this.holding = false;
    this.lastKey = '';
    this.lastLabel = '';
    this.bytes = [0, 0, 0, 0];
    if (this.carrier) {
      this.carrier = false;
      ETHER.setSource(this, false, 0, this.host.now);
    } else {
      ETHER.removeSource(this);
    }
  }

  /** 界面/测试的按键操作：control 名 = 'key:<键id>'，value true=按下、false=松开 */
  override control(name: string, value: unknown): boolean {
    if (!name.startsWith('key:')) return false;
    const key = keyById(name.slice(4));
    if (!key) return false;
    const pressed = value === true || value === 1;
    if (!pressed) {
      // 松开：正在发的这帧让它发完（真遥控器也这样），重复码和心跳都不再跟。
      // keepaliveAt 必须清掉：nextEvent() 留着一个过去时刻，仿真的推进循环会原地打转
      this.holding = false;
      this.keepaliveAt = Number.POSITIVE_INFINITY;
      return false;
    }
    this.holding = true;
    this.lastKey = key.id;
    this.lastLabel = key.label;
    const addr = this.addrBytes();
    this.bytes = [addr, ~addr & 0xff, key.cmd, ~key.cmd & 0xff];
    this.startFrame(this.frameSegs(this.bytes));
    return true;
  }

  private addrBytes(): number {
    return Math.round(this.host.num('address', 0, 0, 255)) & 0xff;
  }

  private freqHz(): number {
    return Math.round(this.host.num('carrier', 38000, 30000, 60000));
  }

  private cyc(us: number): number {
    return usToCycles(us, this.host.clockHz);
  }

  /** 一整帧的分段（时长按课程计数法取的常数，见文件头） */
  private frameSegs(bytes: [number, number, number, number]): TxSeg[] {
    const segs: TxSeg[] = [
      { dur: this.cyc(HEAD_L_US), on: true },
      { dur: this.cyc(HEAD_H_US), on: false },
    ];
    for (const byte of bytes) {
      for (let i = 0; i < 8; i++) {
        const bit = (byte >> i) & 1; // LSB 先发
        segs.push({ dur: this.cyc(BURST_US), on: true });
        segs.push({ dur: bit ? this.cyc(GAP1_US) : this.cyc(GAP0_US), on: false });
      }
    }
    segs.push({ dur: this.cyc(BURST_US), on: true }); // 停止码
    return segs;
  }

  /** 重复码的分段：9ms 载波 + 2.25ms 空档 + 560µs 载波 */
  private repeatSegs(): TxSeg[] {
    return [
      { dur: this.cyc(HEAD_L_US), on: true },
      { dur: this.cyc(REPEAT_SPACE_US), on: false },
      { dur: this.cyc(BURST_US), on: true },
    ];
  }

  private startFrame(segs: TxSeg[]): void {
    this.segs = segs;
    this.segIdx = 0;
    this.frameStartAt = this.host.now;
    this.segEndAt = this.host.now + segs[0].dur;
    this.keepaliveAt = Number.POSITIVE_INFINITY; // 帧里的段翻转本身就证明活着
    this.setCarrier(true);
  }

  private setCarrier(on: boolean): boolean {
    if (on === this.carrier) return false;
    this.carrier = on;
    ETHER.setSource(this, on, this.freqHz(), this.host.now);
    return true;
  }

  override tick(): boolean {
    let changed = false;
    // 心跳：按住不放的空档期（发完一帧、等下一帧重复码的 110ms 里）向信道证明自己活着，
    // 不动载波状态。松手以后到点的也要就地消费掉（nextEvent 留着过去时刻会打转）
    if (this.host.now >= this.keepaliveAt) {
      this.keepaliveAt = this.holding
        ? this.host.now + usToCycles(KEEPALIVE_MS * 1000, this.host.clockHz)
        : Number.POSITIVE_INFINITY;
      if (this.holding && !this.carrier) ETHER.touch(this, this.freqHz());
    }
    // 到点的段逐段推进（一次 tick 可能跨过好几段——引擎推进的步子偶尔比一段长）
    while (this.segs.length > 0 && this.host.now >= this.segEndAt) {
      this.segIdx++;
      if (this.segIdx < this.segs.length) {
        this.segEndAt += this.segs[this.segIdx].dur;
        changed = this.setCarrier(this.segs[this.segIdx].on) || changed;
      } else {
        // 帧发完了
        this.segs = [];
        this.segIdx = 0;
        changed = this.setCarrier(false) || changed;
        if (this.holding) {
          // 下一帧重复码：按「帧头到帧头 110ms」排（真遥控器的发法：帧多长都按这个节拍来）
          this.nextRepeatAt = this.frameStartAt + this.cyc(REPEAT_PERIOD_US);
          this.keepaliveAt = this.host.now + usToCycles(KEEPALIVE_MS * 1000, this.host.clockHz);
        } else {
          this.keepaliveAt = Number.POSITIVE_INFINITY;
        }
      }
    }
    // 到点的重复码（按住了才发）
    if (this.segs.length === 0 && this.nextRepeatAt !== null && this.host.now >= this.nextRepeatAt) {
      this.nextRepeatAt = null;
      if (this.holding) {
        this.startFrame(this.repeatSegs());
        changed = true;
      }
    }
    return changed;
  }

  override nextEvent(): number {
    let t = Number.POSITIVE_INFINITY;
    if (this.segs.length > 0) t = this.segEndAt;
    if (this.nextRepeatAt !== null && this.nextRepeatAt < t) t = this.nextRepeatAt;
    if (this.holding && this.keepaliveAt < t) t = this.keepaliveAt;
    return t;
  }

  override sigState(): string {
    return `irrc${this.carrier ? 1 : 0}${this.holding ? 1 : 0}`;
  }

  override view(): RemoteView {
    return {
      lastKey: this.lastKey,
      lastLabel: this.lastLabel,
      bytes: [this.bytes[0], this.bytes[1], this.bytes[2], this.bytes[3]],
      holding: this.holding,
      carrier: this.carrier,
    };
  }

  override pinCurrent(_pin: string): number {
    return 0; // 遥控器不接电路
  }
}

// ───────────────────────── HS0038：运行模型 ─────────────────────────

/** 接收头运行态给界面看的形状（view()） */
export interface Hs0038View {
  /** 此刻正在拉低 OUT（收到自己通带里的载波） */
  outLow: boolean;
  /** 供不供电（VCC/GND 都接了） */
  powered: boolean;
}

export class Hs0038Device extends BaseDevice {
  override readonly isSequential = true; // OUT 的每个沿都要跟着载波走：不走签名去重
  private powered = false;
  private drive = false;
  /** 天上此刻有没有「我收得到」的载波（原始输入，还没过门限） */
  private matched = false;
  /** 原始输入从哪个周期起变成现在这样（门限从这里起算） */
  private since = 0;
  /** 门限到点的时刻；没有要翻的就 Infinity */
  private gateDueAt = Number.POSITIVE_INFINITY;
  /** 下次扫地的时刻（幽灵登记清理） */
  private sweepAt = 0;
  /** 扫地时记的遥控器状态（epoch + 从什么时候起没变） */
  private readonly seen = new Map<object, { epoch: number; since: number }>();

  /** 最小突发门限（机器周期）：真件（TSOP1738 一档）每段载波要 ≥10 个载波周期才认，
   *  段间空档也要 ≥10 个周期才放开。10/38kHz ≈ 263µs，按主频折成机器周期。
   *  两个方向的门限一样长 → OUT 每个沿都整体晚这么多 → 下降沿到下降沿的间隔
   *  （课程解码法的判据）分毫不差，还是课件那张表。 */
  private minBurstCycles(): number {
    return Math.max(1, Math.round((10 / HS0038_CENTER_HZ) * this.host.clockHz / 12));
  }

  override reset(): void {
    this.powered = false;
    this.drive = false;
    this.matched = false;
    this.since = 0;
    this.gateDueAt = Number.POSITIVE_INFINITY;
    // 扫地时刻必须排在「现在」之后：nextEvent() 返回过去或现在的话，仿真的推进循环
    // （slice：limit 压到下一个电路事件）会一步都走不动，整个仿真冻死
    this.sweepAt = this.host.now + usToCycles(SWEEP_MS * 1000, this.host.clockHz);
    this.seen.clear();
  }

  override stamp(s: StampSink): void {
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    const out = this.host.node('out');
    if (this.powered && this.drive) {
      s.g(out, 0, 1 / 50); // 拉低：≈50Ω 到地（开漏输出的导通管）
    } else {
      s.g(out, 0, 1e-9); // 放开：只剩漏电，电压靠外接上拉
    }
    // 供电脚不另打票（真实消耗 ≈0.6mA，对电平没影响）
  }

  /** 按门限看现在的输出该是什么：原始输入（天上有没有匹配载波）保持了门限时长才跟着翻 */
  private reevaluate(): boolean {
    const want = this.powered && this.matched;
    if (want === this.drive) {
      this.gateDueAt = Number.POSITIVE_INFINITY;
      return false;
    }
    if (this.host.now - this.since >= this.minBurstCycles()) {
      this.drive = want;
      this.gateDueAt = Number.POSITIVE_INFINITY;
      return true;
    }
    this.gateDueAt = this.since + this.minBurstCycles();
    return false;
  }

  /** 看一眼天上：有没有匹配载波、它从遥控器的哪个周期起的（同一引擎，可比）。状态变了就重起门限 */
  private sample(): void {
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    const st = ETHER.matchFor(HS0038_CENTER_HZ);
    if (st.on !== this.matched) {
      this.matched = st.on;
      // 翻转时刻用遥控器记录的（准确），夹在「上次门限基准」和「现在」之间防别的引擎的旧数
      this.since = Math.max(this.since, Math.min(st.at, this.host.now));
    }
  }

  override sync(): boolean {
    this.sample();
    return this.reevaluate();
  }

  override tick(): boolean {
    this.sample();
    const changed = this.reevaluate();
    if (this.host.now >= this.sweepAt) {
      this.sweepAt = this.host.now + usToCycles(SWEEP_MS * 1000, this.host.clockHz);
      if (ETHER.sweep(this.seen, this.host.now, usToCycles(GHOST_MS * 1000, this.host.clockHz)) > 0) {
        return this.sync() || changed;
      }
    }
    return changed;
  }

  override nextEvent(): number {
    // 门限到点 / 扫地到点。翻段的观察靠 sync（每次求解后跑），时刻用的是遥控器记的 at（准）
    return Math.min(this.gateDueAt, this.sweepAt);
  }

  override sigState(): string {
    return `irhs${this.drive ? 1 : 0}${this.powered ? 1 : 0}`;
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'out' || !this.drive) return 0;
    const v = this.host.v('out');
    if (!Number.isFinite(v)) return 0;
    return -v * 0.02 * 1000; // 吸电流（mA，负 = 从引脚流进元件）
  }

  override view(): Hs0038View {
    return { outLow: this.drive, powered: this.powered };
  }

  override collectIssues(out: { partId?: string; pin?: string; severity: 'error' | 'warning'; message: string }[]): void {
    // 供电正常、OUT 也接了线，但 OUT 悬空（没有上拉也没有别的驱动）：提醒一下
    if (this.powered && this.host.wired('out') && !this.host.anchored('out')) {
      out.push({
        partId: this.part.id,
        pin: 'out',
        severity: 'warning',
        message: `红外接收头（${this.part.label ?? this.part.id}）的 OUT 悬空：接一只 10kΩ 上拉电阻到 VCC（应用板上就是 R701），不然读不到高电平`,
      });
    }
  }
}

// ───────────────────────── 画法：遥控器 ─────────────────────────

function remoteSvg(part: PartInst): string {
  const s: string[] = [];
  // 外壳：深色圆角壳 + 一条红字小牌（贴着真遥控器的样子）
  s.push(rectFill(10, 4, REMOTE_W - 20, 324, '#2a2d31', 'rx="10" stroke="#17181b"'));
  s.push(text(70, 30, '木西 · 红外遥控器', 9, SILK));
  s.push(circle(70, 48, 4, `fill="#5a3a35" stroke="#333" stroke-width="1"`)); // 发射管小圆窗
  s.push(line(70, 52, 70, 58));
  // 21 个键
  for (const k of REMOTE_KEYS) {
    const accent = k.id === 'play' ? '#3d9b6e' : '#3f6fa8';
    s.push(`<circle cx="${k.x}" cy="${k.y}" r="14" fill="${accent}" stroke="#17181b" stroke-width="1"/>`);
    s.push(`<circle cx="${k.x - 4}" cy="${k.y - 5}" r="4" fill="#ffffff" opacity="0.14" stroke="none"/>`);
    s.push(mono(k.x, k.y + 2.6, k.label, 7, '#f2f3f5'));
  }
  // 电池簧片（画一个落点；仿真里它不接任何东西）
  s.push(stub(70, 328, 70, REMOTE_H));
  s.push(text(58, 342, '电池', 7, LABEL, 'start'));
  s.push(pins([{ x: 70, y: REMOTE_H }]));
  return s.join('');
}

function remoteSvgState(_part: PartInst, state: unknown): string {
  const v = state as RemoteView | null;
  if (!v || !v.lastKey) return '';
  const s: string[] = [];
  const key = keyById(v.lastKey);
  if (key && (v.holding || v.carrier)) {
    // 正在按的键描一圈红
    s.push(`<circle cx="${key.x}" cy="${key.y}" r="15.5" fill="none" stroke="#e25743" stroke-width="1.6"/>`);
  }
  // 壳底上方的小显示区：最后按键 + 发出的 4 个字节
  const hex = (b: number): string => b.toString(16).toUpperCase().padStart(2, '0');
  const label = v.lastLabel || v.lastKey;
  const bytes = v.bytes.map(hex).join(' ');
  s.push(rectFill(24, 300, 92, 22, '#141519', 'rx="3" stroke="#333"'));
  s.push(mono(70, 309, label, 7, '#7fd0a0'));
  s.push(mono(70, 319, bytes, 8, '#7fb8d0'));
  return s.join('');
}

function remoteHitAreas(): Array<{ control: string; x: number; y: number; w: number; h: number; action: 'press'; label: string }> {
  return REMOTE_KEYS.map((k) => ({
    control: `key:${k.id}`,
    x: k.x - 16,
    y: k.y - 16,
    w: 32,
    h: 32,
    action: 'press' as const,
    label: `按住 ${k.label}`,
  }));
}

// ───────────────────────── 画法：接收头 ─────────────────────────

function hs0038Svg(_part: PartInst): string {
  // 三脚小铁壳：深色本体 + 顶上圆弧受光面 + 底部三根引脚（OUT/GND/VCC，和真件一致）
  return (
    stub(20, 54, 20, 70) +
    stub(50, 54, 50, 70) +
    stub(80, 54, 80, 70) +
    rectFill(10, 10, 80, 44, '#26282d', 'rx="4" stroke="#17181b"') +
    `<path d="M18 16 A 32 22 0 0 1 82 16 L 82 22 L 18 22 Z" fill="#3a3d44" stroke="#333" stroke-width="1"/>` +
    `<ellipse cx="50" cy="16" rx="26" ry="7" fill="#1a1c20" stroke="#333" stroke-width="1"/>` +
    text(50, 38, 'HS0038', 8, SILK) +
    text(50, 47, '38kHz', 7, SILK) +
    pinLabel(20, 66, 'OUT', 7, LABEL) +
    pinLabel(50, 66, 'GND', 7, LABEL) +
    pinLabel(80, 66, 'VCC', 7, LABEL) +
    pins([
      { x: 20, y: 70 },
      { x: 50, y: 70 },
      { x: 80, y: 70 },
    ])
  );
}

function hs0038SvgState(_part: PartInst, state: unknown): string {
  const v = state as Hs0038View | null;
  if (!v) return '';
  const s: string[] = [];
  if (!v.powered) {
    s.push(text(50, 65, '没上电', 7, '#c0504d'));
    return s.join('');
  }
  // 收到载波：OUT 低，亮一个红点 + 字
  if (v.outLow) {
    s.push(`<circle cx="84" cy="14" r="3" fill="#e25743" stroke="none"/>`);
    s.push(mono(70, 15.5, 'OUT=0', 7, '#e25743'));
  } else {
    s.push(mono(70, 15.5, 'OUT=1', 7, '#7fb8d0'));
  }
  return s.join('');
}

// ───────────────────────── 元件定义 ─────────────────────────

const hs0038Def: PartDef = {
  type: 'hs0038',
  name: '红外接收头 HS0038',
  category: 'sense',
  description:
    '三脚一体化红外接收头（38kHz）：收到遥控器发来的载波 OUT 就变低、没收到放开（要外接 10kΩ 上拉到 VCC，应用板上就是 R701）。VCC 接 5V、GND 接地，OUT 接单片机 P3.2（外中断 0）',
  // 自动编号用 HS（真件型号开头）。不能用 U：会和单片机重号
  refPrefix: 'HS',
  size: { w: 100, h: 70 },
  pins: [
    { name: 'out', x: 20, y: 70, kind: 'output', label: 'OUT', description: '解调输出：收到载波 = 低，没收到 = 高（开漏，要上拉）' },
    { name: 'gnd', x: 50, y: 70, kind: 'power', label: 'GND', description: '接地（真件脚 2）' },
    { name: 'vcc', x: 80, y: 70, kind: 'power', label: 'VCC', description: '接 5V（真件脚 3）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: hs0038Svg,
  svgState: hs0038SvgState,
};

const irRemoteDef: PartDef = {
  type: 'ir_remote',
  name: '红外遥控器',
  category: 'sense',
  description:
    '木西课程配套的小遥控器（NEC 编码，21 键）。摆到画布上、对着接收头点按键就行——它不接导线。属性里可以改地址码和载波频率',
  refPrefix: 'RC',
  size: { w: REMOTE_W, h: REMOTE_H },
  pins: [
    {
      name: 'bat',
      x: 70,
      y: REMOTE_H,
      kind: 'passive',
      label: 'bat',
      description: '电池簧片：遥控器靠电池工作，仿真里不用接线',
    },
  ],
  propDefs: [
    {
      key: 'address',
      label: '地址码',
      type: 'number',
      min: 0,
      max: 255,
      step: 1,
      help: '发出去的 8 位地址（十进制填）。课程配套遥控器是 0（显示 00）；接收端会校验「地址反码」',
    },
    {
      key: 'carrier',
      label: '载波频率',
      type: 'number',
      min: 30000,
      max: 60000,
      step: 500,
      unit: 'Hz',
      help: '红外载波频率，默认 38000（38kHz）。偏离接收头中心 38kHz 超过 ±4kHz 就收不到，跟真件通带一个道理',
    },
  ],
  defaultProps: { address: 0, carrier: 38000 },
  svg: remoteSvg,
  svgState: remoteSvgState,
  hitAreas: remoteHitAreas,
};

export const IR_PARTS: ExtraPart[] = [
  { def: hs0038Def, create: (part) => new Hs0038Device(part) },
  { def: irRemoteDef, create: (part) => new IrRemoteDevice(part) },
];
