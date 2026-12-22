/**
 * 示波器采样中枢（Q25）。住在仿真工作线程里，由 SimEngine 在几处调（那几行加在哪里，见 work/Q/q25-scope/summary.md）：
 *   - io.readPort 的第一行调 onCycle(cycle)：内核每个机器周期都会进来（空闲模式也在走），这是「走一拍」的节拍钩子；
 *     同一个周期口 1、口 3 各进来一次，第二次原地返回。
 *   - io.writePort / io.serialTx / engine.setControl / slice() 末尾调 onSettleHint(cycle)：电路可能重新解算过了。
 *   - load / setCircuit 调 attach(circuit, mcuId, clockHz)；reset 调 onCircuitReset()。
 * 没加探头时，每个钩子都是一条分支直接返回，开销接近 0。
 *
 * 电平的取法（两档精度，报告里有说明）：
 *   - 单片机口线（P0~P3 的 P**）：写口 / TXD 接管 / 交还的时刻用 peekMcuPort 读解算缓存，边沿精确到 1 个机器周期；
 *     peek 和 readMcuPort 走一套缓存，但不把「读了悬空脚」记成程序的行为（engine.ts 里 frame() 也是这么读的）。
 *   - 其他元件的引脚：从 probeAll() 的解算结果取电压，≥2V 高、≤0.8V 低、中间「不定」（NaN 也算不定）——
 *     阈值跟 packages/circuit/src/internal/engine.ts 的 classify（「按电压分逻辑电平」）一致。
 *     probeAll 每次要给所有引脚造对象，有开销，所以最勤每 EXT_REFRESH_EVERY 个机器周期刷一次；
 *     这一路的边沿因此最多偏十几个周期（≈十几微秒 @11.0592MHz），画 1ms/格 往粗的时基完全看不出来。
 *
 * 环形缓冲：每路一个 BitRing，2 个二进制位一个周期（低 / 高 / 不定），容量按晶振算，≥250 毫秒。
 */
import { CircuitSim } from '@sncc/circuit';
import { BitRing, S_HIGH, S_LOW, S_Z } from './ring';
import { triggerWindow } from './geometry';

/** 一个探头：电路里某个元件的某个引脚 */
export interface ScopeProbeSpec {
  partId: string;
  pin: string;
}

/** 触发设置：哪一路、什么沿；null = 不触发（自由跑，永远看最新一屏） */
export interface ScopeTriggerSpec {
  ch: number;
  /** 'rise' 上升沿 / 'fall' 下降沿 */
  edge: 'rise' | 'fall';
}

/** 界面发给采样中枢的整套配置 */
export interface ScopeConfig {
  probes: ScopeProbeSpec[];
  trigger: ScopeTriggerSpec | null;
  /** 时基：一格多少毫秒（0.1 / 0.5 / 1 / 5 / 20） */
  msPerDiv: number;
  /** 波形页现在开着吗（开着才往界面送快照） */
  viewing: boolean;
}

/** 一路送到界面的波形数据 */
export interface ScopeChannelSnapshot {
  partId: string;
  pin: string;
  /** 窗口起点的电平（0 低 / 1 高 / 2 不定） */
  startState: number;
  /** 边沿表：[相对窗口起点的样本序号, 变到的状态, …]（可转移的 Int32Array） */
  edges: Int32Array;
  /** 窗口结束时的电平（行尾“当前电平”用） */
  nowState: number;
  /** 这一路从开始采样记到的边沿总数（缓冲回绕不算丢，这里是累计数） */
  transitions: number;
}

/** 一次送到界面的快照 */
export interface ScopeSnapshot {
  /** 第几份（界面只认最新的一份） */
  seq: number;
  /** 一毫秒是多少个机器周期 */
  cyclesPerMs: number;
  /** 窗口起点（绝对机器周期）和样本数 */
  startCycle: number;
  samples: number;
  channels: ScopeChannelSnapshot[];
  /** 触发点（绝对机器周期）；没触发为 null */
  triggerCycle: number | null;
  /** true = 「单次」抓到的那一屏，定格的旧数据 */
  frozen: boolean;
  /** 仿真现在还在跑吗 */
  running: boolean;
}

/** 缓冲至少保留多少毫秒（要求 100，取 250 是为了 20ms/格 × 10 格还够看） */
const KEEP_MS = 250;
/** 单路样本上限（2 的幂）。48MHz 晶振下也存得下 262ms */
const MAX_SAMPLES = 1 << 21;
/** 外部引脚电平最勤隔多少个机器周期刷一次（probeAll 有开销，见文件头） */
const EXT_REFRESH_EVERY = 8;
/** 一路的过渡表最多记多少条边（教学波形用不到；超出丢最老的，总数字照记） */
const TRANS_MAX = 4096;
/** 送快照的最小间隔（毫秒） */
const SNAP_MS = 100;

interface Channel {
  spec: ScopeProbeSpec;
  ring: BitRing;
  /** 电平变化的（绝对周期号, 新状态）对，拍平存，按周期号升序 */
  trans: number[];
  /** 边沿总数（含被挤掉的老边沿） */
  transTotal: number;
  /** 现在的电平状态 */
  level: number;
  /** 是单片机口线时：口（0~3）和位（0~7）；不是为 -1 */
  mcuPort: number;
  mcuBit: number;
}

function pow2AtLeast(n: number): number {
  let v = 256;
  while (v < n) v <<= 1;
  return v;
}

export class ScopeHub {
  private circuit: CircuitSim | null = null;
  private mcuId: string | null = null;
  private clockHz = 11_059_200;
  private channels: Channel[] = [];
  private hasMcuCh = false;
  private hasExtCh = false;
  private config: ScopeConfig = { probes: [], trigger: null, msPerDiv: 1, viewing: false };
  /** 最后一次 onCycle 见过的周期号（-1 = 刚清过缓冲） */
  private lastCycle = -1;
  /** 电路可能重新解算过的最早周期号（-1 = 不脏）；外部引脚电平从这里起算新 */
  private extDirtyAt = -1;
  private lastExtRefresh = Number.NEGATIVE_INFINITY;
  /** 「单次」：armed = 从 singleArmFrom 之后等第一个匹配的沿；抓到后 anchor 定格 */
  private singleArmed = false;
  private singleArmFrom = 0;
  private singleAnchor = -1;
  /** 触发抓到的画面（和真示波器一样端着，直到下一个沿或配置变化；见 takeSnapshot） */
  private held: ScopeSnapshot | null = null;
  private seq = 0;
  private lastSnapAt = 0;

  /** 电路装好 / 换了之后接上（顺带清空采样：元件运行态从头来了） */
  attach(circuit: CircuitSim | null, mcuId: string | null, clockHz: number): void {
    this.circuit = circuit;
    this.mcuId = mcuId;
    this.clockHz = clockHz;
    this.clearBuffers();
  }

  /** 复位：周期号从头算，采样清空（配置保留，接着记） */
  onCircuitReset(): void {
    this.clearBuffers();
  }

  private clearBuffers(): void {
    this.lastCycle = -1;
    this.extDirtyAt = -1;
    this.lastExtRefresh = Number.NEGATIVE_INFINITY;
    this.singleArmed = false;
    this.singleArmFrom = 0;
    this.singleAnchor = -1;
    this.held = null;
    this.lastSnapAt = 0;
    for (const ch of this.channels) {
      ch.ring.reset();
      ch.trans = [];
      ch.transTotal = 0;
      ch.level = S_Z;
    }
  }

  /** 界面的配置来了（探头 / 触发 / 时基 / 波形页开没开）。探头变了会重建各路缓冲 */
  setConfig(cfg: ScopeConfig): void {
    const prev = this.config;
    this.config = cfg;
    const trigChanged =
      (prev.trigger === null) !== (cfg.trigger === null) ||
      (prev.trigger !== null && cfg.trigger !== null && (prev.trigger.ch !== cfg.trigger.ch || prev.trigger.edge !== cfg.trigger.edge));
    if (trigChanged || !cfg.trigger) {
      // 触发变了（或关了）：上一份抓到的画面不作数，重新等
      this.singleArmed = false;
      this.singleAnchor = -1;
      this.held = null;
    }
    const sameProbes =
      prev.probes.length === cfg.probes.length &&
      prev.probes.every((p, i) => p.partId === cfg.probes[i].partId && p.pin === cfg.probes[i].pin);
    if (!sameProbes) this.rebuildChannels(cfg.probes);
  }

  /** 「单次」按钮：从现在起等下一个匹配的沿，抓到就定格 */
  armSingle(): void {
    if (!this.config.trigger) return;
    this.singleArmed = true;
    this.singleArmFrom = this.lastCycle >= 0 ? this.lastCycle : 0;
    this.singleAnchor = -1;
    this.held = null; // 重新等：先把上一份抓到的画面撤下去，露出现在的内容
  }

  /** 「单次」抓到没有（-1 = 没有；≥0 = 抓到的周期号） */
  get singleHit(): number {
    return this.singleAnchor;
  }

  /** 单次还在等吗（按钮上的字用） */
  get singleWaiting(): boolean {
    return this.singleArmed;
  }

  private rebuildChannels(probes: ScopeProbeSpec[]): void {
    this.channels = [];
    this.hasMcuCh = false;
    this.hasExtCh = false;
    const cyclesPerMs = this.clockHz / 12000;
    const cap = Math.min(pow2AtLeast(Math.ceil(cyclesPerMs * KEEP_MS)), MAX_SAMPLES);
    for (const spec of probes.slice(0, 4)) {
      const m = /^P([0-3])([0-7])$/.exec(spec.pin);
      const isMcu = !!m && spec.partId === this.mcuId;
      if (isMcu) this.hasMcuCh = true;
      else this.hasExtCh = true;
      this.channels.push({
        spec,
        ring: new BitRing(cap),
        trans: [],
        transTotal: 0,
        level: S_Z,
        mcuPort: isMcu ? Number(m![1]) : -1,
        mcuBit: isMcu ? Number(m![2]) : -1,
      });
    }
    this.lastCycle = -1;
    this.extDirtyAt = -1;
    this.lastExtRefresh = Number.NEGATIVE_INFINITY;
    this.held = null; // 探头换了一套，旧画面里的行已经对不上号
  }

  get probeCount(): number {
    return this.channels.length;
  }

  /**
   * 节拍钩子：没探头一条分支返回。有探头：把各路的环推进到这个周期（按缓存电平铺位）。
   * 外部引脚的电平到了刷新点也在这里刷（周期号在这里落准）。
   */
  onCycle(cycle: number): void {
    if (this.channels.length === 0 || this.circuit === null) return;
    if (cycle === this.lastCycle) return;
    const first = this.lastCycle < 0;
    this.lastCycle = cycle;
    if (this.hasExtCh) this.refreshExternal(cycle);
    for (const ch of this.channels) {
      const from = first ? cycle : ch.ring.endCycle;
      if (cycle > from) ch.ring.append(from, cycle, ch.level);
    }
    // 第一拍：环还是空的，补一个样本让「起点」定下来（周期号不一定从 0 开始，比如改电路后接着跑）
    if (first) {
      for (const ch of this.channels) if (ch.ring.empty) ch.ring.append(cycle, cycle + 1, ch.level);
    }
  }

  /**
   * 电路可能重新解算过（写口 / 串口接管 / 按键 / 电路事件之后调）。
   * 单片机口线当场读准（变化就发生在这个周期）；外部引脚记「脏」，节拍钩子里省着刷。
   */
  onSettleHint(cycle: number): void {
    if (this.channels.length === 0 || this.circuit === null) return;
    if (this.hasMcuCh) this.refreshMcuLevels(cycle);
    if (this.hasExtCh && (this.extDirtyAt < 0 || cycle < this.extDirtyAt)) this.extDirtyAt = cycle;
  }

  /** 单片机口线电平：从解算缓存读（peekMcuPort），变了就记过渡、修环的尾巴 */
  private refreshMcuLevels(cycle: number): void {
    const circuit = this.circuit;
    if (!circuit || !this.mcuId) return;
    const ports = new Set<number>();
    for (const ch of this.channels) if (ch.mcuPort >= 0) ports.add(ch.mcuPort);
    const bytes = new Map<number, number>();
    for (const port of ports) {
      const peek = circuit.peekMcuPort;
      bytes.set(port, peek ? peek.call(circuit, this.mcuId, port, cycle) : circuit.readMcuPort(this.mcuId, port, cycle));
    }
    for (const ch of this.channels) {
      if (ch.mcuPort < 0) continue;
      const b = bytes.get(ch.mcuPort) ?? 0;
      this.setLevel(ch, ((b >> ch.mcuBit) & 1) === 1 ? S_HIGH : S_LOW, cycle);
    }
  }

  /** 外部引脚电平：从 probeAll 的电压分类；最勤每 EXT_REFRESH_EVERY 个周期一次 */
  private refreshExternal(cycle: number): void {
    if (this.extDirtyAt < 0) return;
    if (cycle - this.lastExtRefresh < EXT_REFRESH_EVERY) return;
    const circuit = this.circuit;
    if (!circuit) return;
    this.lastExtRefresh = cycle;
    const applyFrom = this.extDirtyAt;
    this.extDirtyAt = -1;
    const all = circuit.probeAll();
    for (const ch of this.channels) {
      if (ch.mcuPort >= 0) continue;
      const st = all[`${ch.spec.partId}:${ch.spec.pin}`];
      let level: number = S_Z;
      if (st) {
        if (Number.isFinite(st.voltage)) level = st.voltage >= 2.0 ? S_HIGH : st.voltage <= 0.8 ? S_LOW : S_Z;
        else level = st.logic === 'Z' ? S_Z : st.logic === 1 ? S_HIGH : S_LOW;
      }
      this.setLevel(ch, level, applyFrom);
    }
  }

  /** 记电平：变了就补过渡表 + 修正环里已经按旧电平铺过去的那一段尾巴 */
  private setLevel(ch: Channel, st: number, fromCycle: number): void {
    if (st === ch.level) return;
    ch.level = st;
    ch.trans.push(fromCycle, st);
    ch.transTotal += 1;
    if (ch.trans.length > TRANS_MAX * 2) ch.trans.splice(0, ch.trans.length - TRANS_MAX * 2);
    const from = Math.max(fromCycle, ch.ring.startCycle);
    if (ch.ring.endCycle > from) ch.ring.overwrite(from, st);
  }

  /**
   * 界面取快照；不该送的时候回 null（页没开 / 没探头 / 节流没到 / 还没采到东西）。
   *
   * 触发抓到过一份之后（held），画面就一直端着它，直到下一个沿来了才换——和真示波器一样：
   * 信号慢（比如流水灯里 P1.0 四秒才轮到一次）的时候，两次触发之间画面不闪、不退成平线。
   * 「单次」用的也是这份，只是抓到以后不再换，等学生再按一次。
   */
  takeSnapshot(running: boolean, now: number): ScopeSnapshot | null {
    if (!this.config.viewing || this.channels.length === 0) return null;
    if (now - this.lastSnapAt < SNAP_MS) return null;
    const ring0 = this.channels[0].ring;
    if (ring0.endCycle - ring0.startCycle < 2) return null;
    this.lastSnapAt = now;
    const cyclesPerMs = this.clockHz / 12000;
    const spanCycles = Math.max(4, Math.round(this.config.msPerDiv * 10 * cyclesPerMs));
    const oldest = ring0.startCycle;
    const end = ring0.endCycle;
    const trig = this.config.trigger;
    const trigCh = trig && trig.ch >= 0 && trig.ch < this.channels.length ? this.channels[trig.ch] : null;

    if (trig && trigCh) {
      const searchFrom = this.singleArmed ? this.singleArmFrom : Number.NEGATIVE_INFINITY;
      const hit = triggerWindow(trigCh.trans, trig.edge === 'rise' ? S_HIGH : S_LOW, spanCycles, oldest, searchFrom);
      // 沿还在缓冲里（没被 250ms 的环形卷走）才能照它取窗口；太老的沿等下一个
      if (hit && hit.triggerCycle >= oldest) {
        const snap = this.buildSnapshot(hit.startCycle, spanCycles, hit.triggerCycle, this.singleArmed, running, cyclesPerMs);
        if (snap) {
          if (this.singleArmed) {
            this.singleArmed = false;
            this.singleAnchor = hit.triggerCycle;
            snap.frozen = true;
          }
          this.held = snap;
        }
      }
      if (this.held) {
        // 注意：送出去的边沿缓冲会被转移（detach），端着的这份必须每次发全新的拷贝，
        // 不然第二次 postMessage 就是「ArrayBuffer is detached」（12-18 冒烟里真的炸过）
        const copy: ScopeSnapshot = {
          ...this.held,
          running,
          seq: ++this.seq,
          channels: this.held.channels.map((c) => ({ ...c, edges: new Int32Array(c.edges) })),
        };
        return copy;
      }
      // 还没抓到过：端「最新一屏」，triggerCycle 空，界面显示「等沿…」
      return this.buildSnapshot(Math.max(oldest, end - spanCycles), spanCycles, null, false, running, cyclesPerMs);
    }

    // 没设触发：永远端最新一屏
    this.held = null;
    return this.buildSnapshot(Math.max(oldest, end - spanCycles), spanCycles, null, false, running, cyclesPerMs);
  }

  /** 从环形缓冲 + 过渡表里取 [winStart, winStart+span) 的一份画面。startCycle 会被夹到缓冲里最老的样本 */
  private buildSnapshot(
    winStartIn: number,
    spanCycles: number,
    triggerCycle: number | null,
    frozen: boolean,
    running: boolean,
    cyclesPerMs: number,
  ): ScopeSnapshot | null {
    const ring0 = this.channels[0].ring;
    const oldest = ring0.startCycle;
    const end = ring0.endCycle;
    const winStart = Math.max(oldest, Math.min(winStartIn, end - 2));
    const winEnd = Math.min(end, winStart + spanCycles);
    const samples = winEnd - winStart;
    if (samples < 2) return null;

    const channels: ScopeChannelSnapshot[] = [];
    for (const ch of this.channels) {
      const st0 = ch.ring.sampleAt(winStart);
      if (st0 === null) continue;
      const relEdges: number[] = [];
      let last = st0;
      for (let i = 0; i + 1 < ch.trans.length; i += 2) {
        const c = ch.trans[i];
        const st = ch.trans[i + 1];
        if (c < winStart || c >= winEnd) continue;
        if (st === last) continue;
        relEdges.push(c - winStart, st);
        last = st;
      }
      channels.push({
        partId: ch.spec.partId,
        pin: ch.spec.pin,
        startState: st0,
        edges: Int32Array.from(relEdges),
        nowState: ch.ring.sampleAt(winEnd - 1) ?? st0,
        transitions: ch.transTotal,
      });
    }
    if (channels.length === 0) return null;
    this.seq += 1;
    return { seq: this.seq, cyclesPerMs, startCycle: winStart, samples, channels, triggerCycle, frozen, running };
  }
}
