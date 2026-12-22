/**
 * HC-SR04 超声波测距模块（4 脚：VCC / Trig / Echo / GND）：元件定义 + 运行模型都写在这一个文件里（元件插座）。
 *
 * 时序口径（数字出处，2026-12-20）：
 * - 触发：Trig 脚 ≥10µs 的高电平启动一次测距（常见 HC-SR04 数据手册的统一说法：输入触发脉冲
 *   10µs 以上；模块随后发 8 个 40kHz 脉冲）。小于 10µs 的脉冲不当回事（本模型：高电平
 *   不足 10µs 就落下 → 忽略）。
 * - Echo 延迟：触发结束后过一小段回波才把 Echo 拉高。常见手册没给这个数的 AC 参数，实测
 *   报告落在 0.5~0.8ms（0.4.5 派活单给的口径）；本模型取 700µs（窗内、整数好记）。
 * - Echo 宽度 = 距离 × 58µs：声速按 344m/s，往返 1 厘米 = 2cm ÷ 344m/s ≈ 58.1µs，手册口径
 *   就写「测试距离 = (高电平时间 × 340m/s) / 2」，本模型按常用的 58µs/cm 整数换算。
 * - 两次测量的间隔：手册建议测量周期 60ms 以上（防止触发信号撞上回波）。真件是 Echo 落下就能再测，
 *   隔太近只是读数可能不稳。本模型照真件做：Echo 还没落下时来的 Trig 不理（真件也不理）；
 *   Echo 落下后马上再触发照常回波，只在诊断里提醒一句「隔得不够 60 毫秒」。
 *   （2026-12-21 主会话改：原来 60ms 内的触发一律不理、还不吭声——测完立刻再触发的普通写法会卡在等 Echo 上。）
 * - Echo 输出是推挽（高电平能带负载），本模型 ≈50Ω 输出阻抗；空闲时 Echo 是低（50Ω 拉到地）。
 * - 没上电：Echo 高阻（真件断电不驱动总线）。
 *
 * 仿真取舍（写给学生的简化，见帮助页）：
 * - 没有声波和障碍物：距离来自元件属性面板（2~450 厘米，即真件标称量程），改属性 = 整份电路
 *   重载、运行态清零（跟 DS18B20 改温度一个口径）。
 * - Echo 延迟固定 700µs，不随距离/温度漂移；环境温度对声速的影响没做（58µs/cm 是 344m/s 的口径）。
 * - 触发脉冲「大于 10µs 就启动」不分长短，长触发也不影响（真件长触发只是白等）。
 * - 仿真里没有「上一次的回波干扰」：两次测距隔得近不会让读数变样，只在诊断里提醒。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, EdgeTracker, type StampSink } from '../../internal/device';
import { SILK, circle, mono, pins, rectFill, stub, text } from '../svg';

// ───────────────────────── 时序常数（µs / ms，出处见文件头） ─────────────────────────

/** 触发门限：Trig 高电平 ≥10µs 才算一次触发（常见手册口径：触发脉冲 10µs 以上） */
const TRIG_MIN_US = 10;
/** Echo 拉高前的延迟：触发结束后 700µs（实测口径 0.5~0.8ms，取窗内 700µs） */
const ECHO_DELAY_US = 700;
/** Echo 高电平宽度 = 距离 × 58µs/cm（声速 344m/s 往返） */
const US_PER_CM = 58;
/** 两次触发靠得比这个还近，诊断里提醒一句（手册建议测量周期 ≥60ms）。只是提醒，不拦 */
const MEASURE_CYCLE_MS = 60;
/** Echo 输出阻抗（推挽，≈50Ω；高电平对 VCC、低电平对地） */
const ECHO_R_OHM = 50;

// ───────────────────────── 运行模型：测距模块 ─────────────────────────

export class Hcsr04Device extends BaseDevice {
  override readonly isSequential = true; // 触发脉冲反复出现是新的第 N 次测量：不走签名去重
  private readonly et = new EdgeTracker(this, ['trig']);

  private powered = false;
  /** Echo 此刻是高（推挽输出高电平期间） */
  private echoHigh = false;
  /** 一次测量在进行中（从触发被接受到 Echo 落下）：期间再来的 Trig 不理（真件也是） */
  private busy = false;
  /** 上一次触发被接受的时刻（机器周期；null = 还没测过） */
  private lastAcceptAt: number | null = null;
  /** 两次测距隔得不够 60 毫秒：诊断里提醒。隔够了的那次触发把它清掉 */
  private tooFast = false;

  // Trig 宽度测量（机器周期；null = 没在量）
  private trigRiseAt: number | null = null;

  // 定时事件（机器周期；null = 没排）
  private echoRiseAt: number | null = null;
  private echoFallAt: number | null = null;

  override reset(): void {
    this.powered = false;
    this.echoHigh = false;
    this.busy = false;
    this.lastAcceptAt = null;
    this.tooFast = false;
    this.trigRiseAt = null;
    this.echoRiseAt = null;
    this.echoFallAt = null;
  }

  private usCyc(us: number): number {
    return Math.max(1, Math.round((us * 1e-6 * this.host.clockHz) / 12));
  }
  private msCyc(ms: number): number {
    return Math.max(1, Math.round((ms * 1e-3 * this.host.clockHz) / 12));
  }
  /** 触发门限折成机器周期：ceil——不足 10µs（差一点凑整也不行）就不算触发 */
  private trigMinCyc(): number {
    return Math.max(1, Math.ceil((TRIG_MIN_US * 1e-6 * this.host.clockHz) / 12));
  }
  private distanceCm(): number {
    return this.host.num('distance', 10, 2, 450);
  }

  /** 触发被接受：排回波事件；离上一次不到 60 毫秒的记一笔（只提醒） */
  private accept(): void {
    const widthCyc = this.usCyc(this.distanceCm() * US_PER_CM);
    if (this.lastAcceptAt !== null && this.host.now - this.lastAcceptAt < this.msCyc(MEASURE_CYCLE_MS)) {
      this.tooFast = true;
    } else {
      this.tooFast = false;
    }
    this.lastAcceptAt = this.host.now;
    this.busy = true;
    this.echoRiseAt = this.host.now + this.usCyc(ECHO_DELAY_US);
    this.echoFallAt = this.echoRiseAt + widthCyc;
  }

  /** 测量作废（断电）：排着的回波事件全撤，Echo 放开 */
  private abort(): void {
    this.busy = false;
    this.echoHigh = false;
    this.echoRiseAt = null;
    this.echoFallAt = null;
  }

  override sync(): boolean {
    const wasPowered = this.powered;
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    let changed = this.powered !== wasPowered; // 打票随 powered 变（高阻 ↔ 推挽）
    if (!this.powered) {
      if (this.busy || this.echoHigh) {
        this.abort();
        changed = true;
      } else {
        this.abort();
      }
      this.et.begin();
      this.trigRiseAt = null;
      this.et.end();
      return changed;
    }
    this.et.begin();
    if (this.et.rose('trig')) {
      this.trigRiseAt = this.host.now;
    }
    if (this.et.fell('trig')) {
      const widthCyc = this.trigRiseAt !== null ? this.host.now - this.trigRiseAt : -1;
      this.trigRiseAt = null;
      // Echo 还没落下（排着或正高着）再来触发：不理（真件也是）。落下以后就能再测
      if (!this.busy && widthCyc >= this.trigMinCyc()) this.accept();
    }
    this.et.end();
    return changed;
  }

  override tick(): boolean {
    let dirty = false;
    if (this.echoRiseAt !== null && this.host.now >= this.echoRiseAt) {
      this.echoRiseAt = null;
      this.echoHigh = true;
      dirty = true;
    }
    if (this.echoFallAt !== null && this.host.now >= this.echoFallAt) {
      this.echoFallAt = null;
      this.echoHigh = false;
      this.busy = false; // 回波落了：可以接受下一次触发
      dirty = true;
    }
    return dirty;
  }

  override nextEvent(): number {
    let t = Number.POSITIVE_INFINITY;
    for (const x of [this.echoRiseAt, this.echoFallAt]) {
      if (x !== null && x < t) t = x;
    }
    return t;
  }

  override stamp(s: StampSink): void {
    const echo = this.host.node('echo');
    if (!this.powered) {
      s.g(echo, 0, 1e-9); // 断电：高阻
    } else {
      s.g(echo, 0, 1 / ECHO_R_OHM); // 推挽输出：低电平 = 50Ω 对地
      if (this.echoHigh) s.i(0, echo, this.host.vcc / ECHO_R_OHM); // 高电平 = 50Ω 对 VCC（电流源等效）
    }
    s.g(this.host.node('trig'), 0, 1e-7); // Trig 高阻输入
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'echo' || !this.powered) return 0;
    const v = this.host.v('echo');
    if (!Number.isFinite(v)) return 0;
    return (this.echoHigh ? this.host.vcc - v : -v) * (1 / ECHO_R_OHM) * 1000;
  }

  override sigState(): string {
    return `hcsr04|${this.powered ? 1 : 0}|${this.echoHigh ? 1 : 0}|${this.busy ? 1 : 0}`;
  }

  override view(): unknown {
    return {
      powered: this.powered,
      echoHigh: this.echoHigh,
      measuring: this.busy,
      tooFast: this.tooFast,
      distanceCm: this.distanceCm(),
    };
  }

  override collectIssues(out: import('../../types').CircuitIssue[]): void {
    const id = this.part.label ?? this.part.id;
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `HC-SR04（${id}）没接电源：VCC 接 5V、GND 接 GND，不然它不会响应触发`,
      });
      return;
    }
    if (this.tooFast) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `HC-SR04（${id}）两次测距隔得不够 60 毫秒。仿真里照样测，真件上隔这么近读数会不稳。两次触发中间加一句 delay_ms(60)`,
      });
    }
    if (!this.host.wired('trig')) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `HC-SR04（${id}）的 Trig 没接线：触发脚要接到单片机一根口线上，给 10µs 以上的高电平才启动测距`,
      });
    }
    if (!this.host.wired('echo')) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `HC-SR04（${id}）的 Echo 没接线：回波脚要接到单片机一根口线上，高电平宽度 = 距离 × 58µs`,
      });
    }
  }
}

// ───────────────────────── 画法（一块小板 + 两只圆筒探头 + 一头四根引脚） ─────────────────────────

/** 属性里的距离夹取 + 显示文字（画法是纯函数，不信外面的值） */
function fmtDistance(part: PartInst): string {
  const raw = part.props?.['distance'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : 10;
  const d = Number.isFinite(n) ? Math.min(450, Math.max(2, n)) : 10;
  return `${Math.round(d * 10) / 10}cm`;
}

function hcsr04Svg(part: PartInst): string {
  return (
    // 四根引脚（探头板上 4 脚排针在探头下面一端：VCC / Trig / Echo / GND）
    stub(30, 88, 30, 112) +
    stub(50, 88, 50, 112) +
    stub(70, 88, 70, 112) +
    stub(90, 88, 90, 112) +
    // 板子（深蓝色 PCB）
    rectFill(10, 8, 100, 80, '#2b5d8a', 'rx="4" stroke="#17181b"') +
    // 两只金属圆筒探头：左边发射 T、右边接收 R
    circle(36, 36, 21, 'fill="#c9ccd2"') +
    circle(36, 36, 15, 'fill="#9fa4ab"') +
    circle(84, 36, 21, 'fill="#c9ccd2"') +
    circle(84, 36, 15, 'fill="#9fa4ab"') +
    mono(36, 39, 'T', 10, '#1e2124') +
    mono(84, 39, 'R', 10, '#1e2124') +
    mono(60, 66, 'HC-SR04', 7, SILK) +
    mono(60, 77, fmtDistance(part), 8, '#e8f0ff') +
    // 引脚名（板子下缘里面，贴着各自的引脚）
    mono(30, 86, 'VCC', 6, SILK) +
    mono(50, 86, 'Trig', 6, SILK) +
    mono(70, 86, 'Echo', 6, SILK) +
    mono(90, 86, 'GND', 6, SILK) +
    pins([
      { x: 30, y: 112 },
      { x: 50, y: 112 },
      { x: 70, y: 112 },
      { x: 90, y: 112 },
    ])
  );
}

/** 运行态：盖掉静态的型号/距离两行。没接电源说实话，回波期间提一句 */
function hcsr04SvgState(_part: PartInst, state: unknown): string {
  const st = (state ?? {}) as { powered?: boolean; echoHigh?: boolean; distanceCm?: number };
  return (
    rectFill(14, 60, 92, 26, '#2b5d8a', 'stroke="none"') +
    (st.powered
      ? text(60, 70, st.echoHigh ? '回波中…' : 'HC-SR04', 7, st.echoHigh ? '#ffb84d' : SILK) +
        text(60, 80, `${Math.round((st.distanceCm ?? 10) * 10) / 10}cm`, 8, '#e8f0ff')
      : text(60, 76, '没接电源', 8, '#ffb84d'))
  );
}

// ───────────────────────── 元件定义 ─────────────────────────

const hcsr04Def: PartDef = {
  type: 'hcsr04',
  name: 'HC-SR04 超声波测距',
  category: 'sense',
  description:
    '超声波测距模块：Trig 给一个 10µs 以上的高电平，Echo 就输出一段高电平，宽度 = 距离 × 58µs。VCC 接 5V、GND 接地，Trig/Echo 各接一根口线。属性里改距离（2~450 厘米）',
  // 自动编号用 SR（SR04 的型号开头），不和现有前缀重
  refPrefix: 'SR',
  size: { w: 120, h: 112 },
  pins: [
    { name: 'vcc', x: 30, y: 112, kind: 'power', label: 'VCC', description: '接 5V（真件脚 1）' },
    { name: 'trig', x: 50, y: 112, kind: 'input', label: 'Trig', description: '触发：给 10µs 以上高电平启动一次测距（真件脚 2）' },
    { name: 'echo', x: 70, y: 112, kind: 'output', label: 'Echo', description: '回波输出（推挽）：高电平宽度 = 距离 × 58µs（真件脚 3）' },
    { name: 'gnd', x: 90, y: 112, kind: 'power', label: 'GND', description: '接地（真件脚 4）' },
  ],
  propDefs: [
    {
      key: 'distance',
      label: '距离',
      type: 'number',
      min: 2,
      max: 450,
      step: 1,
      unit: 'cm',
      help: '它当作到自己面前的距离（2~450，真件标称量程）。Echo 高电平宽度 = 这个数 × 58µs，改参数后下一次触发就按新距离回波',
    },
  ],
  defaultProps: { distance: 10 },
  svg: hcsr04Svg,
  svgState: hcsr04SvgState,
};

export const HCSR04_PARTS: ExtraPart[] = [{ def: hcsr04Def, create: (part) => new Hcsr04Device(part) }];
