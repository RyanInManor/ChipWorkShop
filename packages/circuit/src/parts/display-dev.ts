/**
 * 显示类元件的运行模型：一位/四位数码管、8×8 点阵、LCD1602。
 */
import { BaseDevice, EdgeTracker, type StampSink } from '../internal/device';
import { LED_RON, SEG_ON_MA } from './basic-dev';
import { realism, LCD_POWER_UP_WAIT_MS } from '../realism';

/** 段的顺序：下标 0~7 = A B C D E F G DP */
export const SEG_NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'] as const;

// ───────────────────────── 一位数码管 ─────────────────────────

export class SevenSeg1Device extends BaseDevice {
  private comCathode = true;

  override stamp(s: StampSink): void {
    this.comCathode = this.host.str('common', 'cathode') !== 'anode';
    const com = this.host.node('com');
    for (const seg of SEG_NAMES) {
      const sn = this.host.node(seg);
      if (this.comCathode) s.diode(`${this.part.id}#${seg}`, sn, com, 2.0, LED_RON);
      else s.diode(`${this.part.id}#${seg}`, com, sn, 2.0, LED_RON);
    }
    // 公共端挂 100k 泄放：位选三极管截止时这头是“确定的低”，不是悬空
    s.g(com, 0, 1 / 100000);
  }
  /** 某段的电流 mA */
  private segMa(seg: string): number {
    return this.host.diodeI(`${this.part.id}#${seg}`);
  }
  override pinCurrent(pin: string): number {
    if (pin === 'com') {
      let sum = 0;
      for (const seg of SEG_NAMES) sum += this.segMa(seg);
      return sum;
    }
    return -this.segMa(pin);
  }
  override view(): unknown {
    const segments = SEG_NAMES.map((seg) => this.segMa(seg) >= SEG_ON_MA);
    return { segments };
  }
}

// ───────────────────────── 四位数码管 ─────────────────────────

export class SevenSeg4Device extends BaseDevice {
  private comCathode = true;
  private digitNames = ['d1', 'd2', 'd3', 'd4'];
  /** 余辉：每位最近一次点亮的段码（动态扫描时界面 20fps 取帧也能看到稳定的四位数字） */
  private latchSegs: boolean[][] = [];
  private latchAt: number[] = [];
  /** 亮度统计：每位「点亮时间段」的清单（机器周期），只留最近一个窗口内的 */
  private litSpans: Array<Array<[number, number]>> = [];
  /** 还没闭合的点亮段（该位此刻正亮着时记起点） */
  private litOpen: Array<number | null> = [];

  private ensureLatch(): void {
    if (this.latchSegs.length !== 4) {
      this.latchSegs = [0, 1, 2, 3].map(() => new Array<boolean>(8).fill(false));
      this.latchAt = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
      this.litSpans = [0, 1, 2, 3].map(() => []);
      this.litOpen = [null, null, null, null];
    }
  }

  override stamp(s: StampSink): void {
    this.comCathode = this.host.str('common', 'cathode') !== 'anode';
    for (let d = 0; d < 4; d++) {
      const dn = this.host.node(this.digitNames[d]);
      for (const seg of SEG_NAMES) {
        const sn = this.host.node(seg);
        const key = `${this.part.id}#${d}${seg}`;
        if (this.comCathode) s.diode(key, sn, dn, 2.0, LED_RON);
        else s.diode(key, dn, sn, 2.0, LED_RON);
      }
      // 位选脚挂 100k 泄放：PNP 位选截止时这是确定的“不亮”，电压也不是随机数
      s.g(dn, 0, 1 / 100000);
    }
  }

  override reset(): void {
    this.latchSegs = [];
    this.latchAt = [];
    this.litSpans = [];
    this.litOpen = [];
  }

  /** 余辉保持时间：默认 120ms（远大于 1~2ms 的扫描周期，短到程序停下来后很快熄灭）。
   *  开「贴近现实」后可调（realism.latchHoldMs）：真板视觉暂留约 40~60ms，调小后
   *  扫描太慢的电路在仿真里也会看得见闪。 */
  private holdCycles(): number {
    return Math.max(1, Math.round((realism.latchHoldMs * 1e-3 * this.host.clockHz) / 12));
  }

  /** 亮度统计窗（毫秒）：看这段里每位点亮时间占的比例 */
  private static readonly BRIGHT_WINDOW_MS = 20;

  /** 记录一位「此刻亮/不亮」：开着点亮段、闭合结束的段，清掉窗口外的 */
  private trackLit(d: number, live: boolean, now: number): void {
    if (live) {
      if (this.litOpen[d] === null) this.litOpen[d] = now;
    } else if (this.litOpen[d] !== null) {
      this.litSpans[d].push([this.litOpen[d], now]);
      this.litOpen[d] = null;
    }
    const winStart = now - Math.round((SevenSeg4Device.BRIGHT_WINDOW_MS * 1e-3 * this.host.clockHz) / 12);
    const spans = this.litSpans[d];
    while (spans.length > 0 && spans[0][1] < winStart) spans.shift();
  }

  /** 一位的亮度（0~1）：最近一个统计窗里点亮时间占的比例（动态扫描的占空比低就暗） */
  private brightness(d: number, now: number): number {
    const winCycles = Math.max(1, Math.round((SevenSeg4Device.BRIGHT_WINDOW_MS * 1e-3 * this.host.clockHz) / 12));
    const winStart = now - winCycles;
    let lit = 0;
    for (const [a, b] of this.litSpans[d]) lit += Math.min(b, now) - Math.max(a, winStart);
    if (this.litOpen[d] !== null) lit += now - Math.max(this.litOpen[d]!, winStart);
    return Math.round(Math.max(0, Math.min(1, lit / winCycles)) * 1000) / 1000;
  }

  /** 刷新余辉（每次解算后的 sync 里调用，在仿真时间轴上捕获点亮瞬间） */
  private refreshLatch(): void {
    this.ensureLatch();
    const now = this.host.now;
    const hold = this.holdCycles();
    for (let d = 0; d < 4; d++) {
      const segs = SEG_NAMES.map((seg) => this.segMa(d, seg) >= SEG_ON_MA);
      const live = segs.some(Boolean);
      if (live) {
        this.latchSegs[d] = segs;
        this.latchAt[d] = now;
      } else if (now - this.latchAt[d] > hold) {
        this.latchSegs[d] = new Array<boolean>(8).fill(false);
        this.latchAt[d] = Number.NEGATIVE_INFINITY;
      }
      this.trackLit(d, live, now);
    }
  }
  override sync(): boolean {
    this.refreshLatch();
    return false; // 只影响外观，不改电气
  }
  private segMa(d: number, seg: string): number {
    return this.host.diodeI(`${this.part.id}#${d}${seg}`);
  }
  override pinCurrent(pin: string): number {
    const si = SEG_NAMES.indexOf(pin as (typeof SEG_NAMES)[number]);
    if (si >= 0) {
      let sum = 0;
      for (let d = 0; d < 4; d++) sum += this.segMa(d, SEG_NAMES[si]);
      // 共阴：电流从段脚（阳极）流进来；共阳相反
      return this.comCathode ? -sum : sum;
    }
    const d = this.digitNames.indexOf(pin);
    if (d >= 0) {
      let sum = 0;
      for (const seg of SEG_NAMES) sum += this.segMa(d, seg);
      return this.comCathode ? sum : -sum;
    }
    return 0;
  }
  override view(): unknown {
    // 取帧时也做一次过期清理：最后一次写口线若没改变锁存值，引擎不会重解，过期就得在这里算
    const now = this.host.now;
    const hold = this.holdCycles();
    this.ensureLatch();
    for (let d = 0; d < 4; d++) {
      // 现在真通着电（静态显示、或扫描停在中间）：画面跟着实物走，不看余辉时间。
      // 以前只靠 sync 里记的那一下，程序写完一次口就不再重解，120ms 后画面自己灭了，
      // 可实物上那一位明明还亮着。
      const live = SEG_NAMES.map((seg) => this.segMa(d, seg) >= SEG_ON_MA);
      const liveAny = live.some(Boolean);
      if (liveAny) {
        this.latchSegs[d] = live;
        this.latchAt[d] = now;
      }
      if (this.latchSegs[d].some(Boolean) && !liveAny && now - this.latchAt[d] > hold) {
        this.latchSegs[d] = new Array<boolean>(8).fill(false);
        this.latchAt[d] = Number.NEGATIVE_INFINITY;
      }
      this.trackLit(d, liveAny, now);
    }
    const latched = this.latchSegs;
    // segments = 四位余辉的并集（保持旧字段语义，但变成稳定值，不会 1111/2222 轮流闪）
    const segments = SEG_NAMES.map((_, i) => latched.some((segs) => segs[i]));
    const digits = this.digitNames.map((_, d) => {
      // 正在点亮的位（瞬时值），余辉期内也算选通过
      for (const seg of SEG_NAMES) if (this.segMa(d, seg) >= SEG_ON_MA) return true;
      return now - this.latchAt[d] <= hold && this.latchSegs[d].some(Boolean);
    });
    return {
      segments,
      digits,
      digitSegments: latched.map((segs) => [...segs]),
      // 新增：每位亮度 0~1（最近 20ms 里点亮时间占的比例），界面画不画归界面管
      brightness: [0, 1, 2, 3].map((d) => this.brightness(d, now)),
    };
  }
}

// ───────────────────────── 8×8 点阵 ─────────────────────────

export class Matrix8x8Device extends BaseDevice {
  private rowAnode = true;

  override stamp(s: StampSink): void {
    this.rowAnode = this.host.str('common', 'row-anode') !== 'row-cathode';
    for (let r = 1; r <= 8; r++) {
      const rn = this.host.node(`r${r}`);
      for (let c = 1; c <= 8; c++) {
        const cn = this.host.node(`c${c}`);
        const key = `${this.part.id}#p${r}_${c}`;
        if (this.rowAnode) s.diode(key, rn, cn, 2.0, LED_RON);
        else s.diode(key, cn, rn, 2.0, LED_RON);
      }
    }
  }
  private pxMa(r: number, c: number): number {
    return this.host.diodeI(`${this.part.id}#p${r}_${c}`);
  }
  override pinCurrent(pin: string): number {
    // 行/列脚电流 = 该行/列上所有点的电流和（方向按共阳/共阴反过来）
    let sum = 0;
    if (pin[0] === 'r') {
      const r = Number(pin.slice(1));
      for (let c = 1; c <= 8; c++) sum += this.pxMa(r, c);
    } else {
      const c = Number(pin.slice(1));
      for (let r = 1; r <= 8; r++) sum += this.pxMa(r, c);
    }
    return this.rowAnode ? (pin[0] === 'r' ? -sum : sum) : pin[0] === 'r' ? sum : -sum;
  }
  /** 余辉：每个像素最近一次通着电的时刻（机器周期），下标 (r−1)*8 + (c−1)。
   *  以前是「每行一个字节、亮的时候整行替换」，只适合逐行扫描；按列扫描（板载点阵的用法：
   *  一次只放开一列，每一行每次只亮一个点）替换下来每行只剩一个点。改成按像素记时间。 */
  private lastLit: number[] = [];
  private ensureLit(): void {
    if (this.lastLit.length !== 64) this.lastLit = new Array<number>(64).fill(Number.NEGATIVE_INFINITY);
  }
  private holdCycles(): number {
    // 余辉默认 120ms；开「贴近现实」后跟 realism.latchHoldMs 走（和四位数码管同一个开关）
    return Math.max(1, Math.round((realism.latchHoldMs * 1e-3 * this.host.clockHz) / 12));
  }
  /** 把现在真通着电的像素记上时刻（sync 和取帧都调：静态图案、停在扫描中间时画面跟着实物走） */
  private touch(now: number): void {
    this.ensureLit();
    for (let r = 1; r <= 8; r++) {
      for (let c = 1; c <= 8; c++) {
        if (this.pxMa(r, c) >= SEG_ON_MA) this.lastLit[(r - 1) * 8 + (c - 1)] = now;
      }
    }
  }
  /** 每行一个字节，bit7 = c1（最左）：余辉时间内的像素 */
  private image(now: number, hold: number): number[] {
    const rows: number[] = [];
    for (let r = 0; r < 8; r++) {
      let bits = 0;
      for (let c = 0; c < 8; c++) {
        if (now - this.lastLit[r * 8 + c] <= hold) bits |= 1 << (7 - c);
      }
      rows.push(bits);
    }
    return rows;
  }
  override view(): unknown {
    const now = this.host.now;
    const hold = this.holdCycles();
    this.ensureLit();
    this.touch(now);
    return { rows: this.image(now, hold) };
  }
  override reset(): void {
    this.lastLit = [];
  }
  override sync(): boolean {
    // 像素余辉在仿真时间轴上捕获（和四位数码管的位余辉同一套路）
    this.ensureLit();
    this.touch(this.host.now);
    return false;
  }
}

// ───────────────────────── LCD1602 ─────────────────────────

/** 给 svgState 用的 CGRAM 字形登记表（键 = 元件 id，8 个字符 × 8 行，每行 5 位） */
export const LCD_GLYPHS = new Map<string, Uint8Array>();

/**
 * 背光的电气模型（Q38，2026-12-18 以前 A/K 两只脚不进任何打票，接了背光不亮、不耗电）：
 *  - 背光 = 两颗 LED 串在一起，导通压降合计约 4V（真模块背光 Vf 量级 3~4.2V，取上限好让学生
 *    看出「口线那点电流点不亮」）；
 *  - 串联 100Ω：真模块板上本来就带一只背光限流电阻（量级 100Ω），所以照课本 A 经 100Ω 接 5V
 *    时电流约 5mA、直接接 5V 约 10mA，都亮；5V 以下接反了不导通。
 * 亮不亮看电流：≥0.5mA 算亮（backlight = true，屏幕上有一层亮光）。
 */
const LCD_BL_VF = 4.0;
const LCD_BL_RON = 100;
const LCD_BL_ON_MA = 0.5;

export class Lcd1602Device extends BaseDevice {
  override readonly isSequential = true; // HD44780 状态机按沿走：不走签名去重
  private ddram = new Uint8Array(80).fill(0x20);
  private cgram = new Uint8Array(64);
  private ac = 0;
  private cgramMode = false;
  private fs8 = true; // 数据线 8 位（false = 4 位）
  private twoLine = true;
  private displayOn = false;
  private cursorOn = false;
  private blinkOn = false;
  private incMode = true;
  private shiftOn = false;
  private busy = false;
  private busyUntil = 0;
  private nibPhase = 0; // 4 位模式：0 = 等高半字节，1 = 等低半字节
  private nibHi = 0;
  private shiftOffset = 0;
  private blinkPhase = true;
  private blinkAt = Number.POSITIVE_INFINITY;
  /** 正在读（E 高 + RW=1）时往数据脚输出的值；null = 数据脚高阻 */
  private out: number | null = null;
  private powered = false;
  private contrastBad = false;
  /** 上电后还没见过 E 低：单片机复位口锁存全 1，E 一上来就是高，第一根写口把 P1 拉低
   *  会形成假下降沿，把总线上的 0xFF 当命令执行——真实 HD44780 上电复位期间也不理总线 */
  private armed = false;
  /** 上电时刻（机器周期）：LCD1602 上电后要先等内部复位完成才能收命令 */
  private poweredAt: number | null = null;
  /** 上电等待窗里吞掉的写入（只报一次诊断用） */
  private swallowedWrite = false;
  private readonly et = new EdgeTracker(this, ['rs', 'rw', 'e']);

  override reset(): void {
    this.ddram.fill(0x20);
    this.cgram.fill(0);
    this.ac = 0;
    this.cgramMode = false;
    this.fs8 = true;
    this.twoLine = true;
    this.displayOn = false;
    this.cursorOn = false;
    this.blinkOn = false;
    this.incMode = true;
    this.shiftOn = false;
    this.busy = false;
    this.busyUntil = 0;
    this.nibPhase = 0;
    this.nibHi = 0;
    this.shiftOffset = 0;
    this.blinkPhase = true;
    this.blinkAt = Number.POSITIVE_INFINITY;
    this.out = null;
    this.armed = false;
    this.poweredAt = null;
    this.swallowedWrite = false;
  }

  private checkPower(): void {
    this.powered = this.host.anchored('vdd') && this.host.anchored('vss');
    if (this.powered && this.poweredAt === null) this.poweredAt = this.host.now;
    if (!this.powered) this.poweredAt = null;
    const v0 = this.host.vRef('v0', 'vss');
    this.contrastBad = Number.isFinite(v0) && v0 > 2.0; // v0 悬空或 ≤2V 都算对比度正常
  }

  /**
   * 上电等待窗（真 HD44780 内部复位期间）：开着 realism.lcdPowerUpWait 才生效。
   * 这段时间里写入被芯片忽略、忙标志读 1——数据手册（HD44780U 8 位接口初始化例程）
   * 要求电源稳定后先等 15ms 以上再发第一条命令。
   */
  private powerUpWaitActive(): boolean {
    if (!realism.lcdPowerUpWait || !this.powered || this.poweredAt === null) return false;
    return this.host.now - this.poweredAt < this.execCycles(LCD_POWER_UP_WAIT_MS * 1000);
  }

  /** 数据脚当前的一个字节（4 位模式只用 D4~D7，其余补 0） */
  private dataByte(): number {
    let b = 0;
    for (let i = 0; i < 8; i++) {
      const l = this.host.logic(`d${i}`);
      if (l === 1) b |= 1 << i;
    }
    return b;
  }

  private nibble(): number {
    let b = 0;
    for (let i = 4; i < 8; i++) {
      const l = this.host.logic(`d${i}`);
      if (l === 1) b |= 1 << i;
    }
    return b >> 4;
  }

  private execCycles(us: number): number {
    return Math.max(1, Math.round((us * 1e-6 * this.host.clockHz) / 12));
  }

  private startBusy(us: number): void {
    this.busy = true;
    this.busyUntil = this.host.now + this.execCycles(us);
    this.scheduleBlink();
  }

  private scheduleBlink(): void {
    if (this.blinkOn && this.cursorOn && this.displayOn) {
      this.blinkAt = this.host.now + this.execCycles(400000); // 0.4s 翻转一次
    } else {
      this.blinkAt = Number.POSITIVE_INFINITY;
      this.blinkPhase = true;
    }
  }

  /** 执行一条完整命令/数据写 */
  private exec(rs: 0 | 1, byte: number): void {
    if (rs === 0) {
      if (byte === 0x01) {
        this.ddram.fill(0x20);
        this.ac = 0;
        this.cgramMode = false;
        this.shiftOffset = 0;
        this.startBusy(1520);
        return;
      }
      if (byte === 0x02 || byte === 0x03) {
        this.ac = 0;
        this.cgramMode = false;
        this.shiftOffset = 0;
        this.startBusy(1520);
        return;
      }
      const top = byte & 0xfc;
      if (top === 0x04) {
        this.incMode = (byte & 0x02) !== 0;
        this.shiftOn = (byte & 0x01) !== 0;
        this.startBusy(37);
        return;
      }
      if ((byte & 0xf8) === 0x08) {
        // 显示控制：0x08~0x0F
        this.displayOn = (byte & 0x04) !== 0;
        this.cursorOn = (byte & 0x02) !== 0;
        this.blinkOn = (byte & 0x01) !== 0;
        this.scheduleBlink();
        this.startBusy(37);
        return;
      }
      if ((byte & 0xf0) === 0x10) {
        // 光标/整屏移动：0x10~0x1F 整族（SC=0x08、RL=0x04）。
        // 原来用 byte & 0xfc === 0x10 只认得 0x10~0x13，0x14/0x18/0x1C 这三条
        // 常用命令（移光标/移屏）会被整个吞掉，连忙周期都不启动。
        const sc = (byte & 0x08) !== 0;
        const rl = (byte & 0x04) !== 0;
        if (sc) {
          this.shiftOffset = rl ? (this.shiftOffset + 39) % 40 : (this.shiftOffset + 1) % 40;
        } else {
          this.moveAc(rl ? 1 : -1);
        }
        this.startBusy(37);
        return;
      }
      if ((byte & 0xf0) === 0x20 || (byte & 0xf0) === 0x30) {
        // 功能设置：0x2X / 0x3X。D4=0 → 切到 4 位（8 位模式下收到 0x2X 就是这条经典初始化路径）
        if ((byte & 0x10) === 0) {
          this.fs8 = false;
          this.nibPhase = 0;
        } else {
          this.fs8 = true;
        }
        this.twoLine = (byte & 0x08) !== 0;
        this.startBusy(37);
        return;
      }
      if (byte >= 0x40 && byte < 0x80) {
        this.cgramMode = true;
        this.ac = byte & 0x3f;
        this.startBusy(37);
        return;
      }
      if (byte >= 0x80) {
        this.cgramMode = false;
        this.ac = byte & 0x7f;
        this.startBusy(37);
        return;
      }
      return;
    }
    // 数据写
    if (this.cgramMode) {
      this.cgram[this.ac & 0x3f] = byte & 0x3f; // 每行 5 位
    } else {
      this.ddram[this.ac & 0x7f] = byte;
    }
    this.advanceAc();
    if (this.shiftOn) {
      // 写一个字符就让整屏移一格（S=1）
      this.shiftOffset = this.incMode ? (this.shiftOffset + 1) % 40 : (this.shiftOffset + 39) % 40;
    }
    this.startBusy(37);
  }

  /** 地址计数器在 DDRAM 里移动（两行地址回绕） */
  private moveAc(dir: 1 | -1): void {
    if (this.cgramMode) {
      this.ac = (this.ac + dir) & 0x3f;
      return;
    }
    if (dir === 1) {
      if (this.ac === 0x27) this.ac = 0x40;
      else if (this.ac === 0x67) this.ac = 0x00;
      else this.ac = Math.min(0x67, this.ac + 1);
    } else {
      if (this.ac === 0x40) this.ac = 0x27;
      else if (this.ac === 0x00) this.ac = 0x67;
      else this.ac = Math.max(0, this.ac - 1);
    }
  }
  private advanceAc(): void {
    this.moveAc(this.incMode ? 1 : -1);
  }

  /** 读出来的值（BF 位 + 地址，或数据） */
  private readValue(rs: 0 | 1): number {
    // 上电等待窗里忙标志读 1（真芯片内部复位期间就报忙，读忙的程序会自然等它）
    if (this.busy || this.powerUpWaitActive()) return 0x80 | (this.ac & 0x7f);
    if (rs === 0) return this.ac & 0x7f;
    return this.cgramMode ? this.cgram[this.ac & 0x3f] : this.ddram[this.ac & 0x7f];
  }

  override sync(): boolean {
    this.et.begin();
    this.checkPower();
    let changed = false;
    if (!this.powered) {
      if (this.out !== null) {
        this.out = null;
        changed = true;
      }
      this.et.end();
      return changed;
    }
    const e = this.et.level01('e', 0);
    const rw = this.et.level01('rw', 1);
    const rs = this.et.level01('rs', 0);

    // 读：E 高 + RW=1 时数据脚输出 BF/地址/数据
    const want = e === 1 && rw === 1 ? this.readValue(rs) : null;
    if (want !== this.out) {
      this.out = want;
      changed = true;
    }
    // 数据读（rs=1）在 E 上升沿把地址走一格（一个 E 脉冲只走一次）
    if (this.et.rose('e') && e === 1 && rw === 1 && rs === 1 && !this.busy) {
      this.advanceAc();
      changed = true;
    }
    // 写：E 下降沿锁存。第一次见到 E 低只「武装」不执行——单片机复位后口锁存全 1，
    // E 一上来就是高，第一根拉低 P1 的写口会形成假下降沿，把总线上的 0xFF 当命令执行
    const wasArmed = this.armed;
    if (this.et.fell('e')) this.armed = true;
    const waiting = this.powerUpWaitActive();
    if (waiting && this.et.fell('e') && wasArmed && rw === 0 && !this.busy) {
      // 上电等待窗里的写入：真芯片内部复位期间不收命令，整根忽略（4 位模式的半字节计数也不动）
      if (!this.swallowedWrite) this.swallowedWrite = true;
    } else if (this.et.fell('e') && wasArmed && rw === 0 && !this.busy) {
      if (this.fs8) {
        this.exec(rs, this.dataByte());
        changed = true;
      } else {
        const nib = this.nibble();
        if (this.nibPhase === 0) {
          this.nibHi = nib;
          this.nibPhase = 1;
        } else {
          this.nibPhase = 0;
          this.exec(rs, (this.nibHi << 4) | nib);
          changed = true;
        }
      }
    }
    this.et.end();
    return changed;
  }

  override tick(): boolean {
    let changed = false;
    if (this.busy && this.host.now >= this.busyUntil) {
      this.busy = false;
      changed = true; // 忙标志变了，正在读的线要重解
    }
    if (this.host.now >= this.blinkAt) {
      this.blinkPhase = !this.blinkPhase;
      this.scheduleBlink();
    }
    return changed;
  }

  override nextEvent(): number {
    let t = this.busy ? this.busyUntil : Number.POSITIVE_INFINITY;
    if (this.blinkOn && this.cursorOn && this.displayOn && this.blinkAt < t) t = this.blinkAt;
    return t;
  }

  override stamp(s: StampSink): void {
    // 背光：A/K 之间一只二极管（两颗 LED 串联 ≈4V + 模块板上限流量级的 100Ω）。
    // 和逻辑供电无关——真模块只要 A、K 两脚接对了背光就亮，屏幕显不显示是另一回事。
    s.diode(`${this.part.id}#bl`, this.host.node('a'), this.host.node('k'), LCD_BL_VF, LCD_BL_RON);
    if (this.out === null || !this.powered) return;
    // 数据脚推挽输出（≈50Ω）；4 位模式只驱动 D4~D7
    const pins = this.fs8 ? [0, 1, 2, 3, 4, 5, 6, 7] : [4, 5, 6, 7];
    for (const i of pins) {
      const n = this.host.node(`d${i}`);
      if ((this.out >> i) & 1) {
        s.g(n, 0, 0.02);
        s.i(0, n, this.host.vcc * 0.02);
      } else {
        s.g(n, 0, 0.02);
      }
    }
  }

  /** 两行文本（自定义字符用 \uE000+编号 占位） */
  private buildLines(): string[] {
    const lines = ['', ''];
    if (!this.powered) return ['                ', '                '];
    const bases = [0x00, 0x40];
    for (let l = 0; l < 2; l++) {
      for (let c = 0; c < 16; c++) {
        const addr = bases[l] + ((this.shiftOffset + c) % 40);
        const ch = this.ddram[addr];
        lines[l] += ch < 8 ? String.fromCharCode(0xe000 + ch) : String.fromCharCode(ch);
      }
    }
    return lines;
  }

  /** 背光电流 mA（A→K 方向）。host.diodeI 本来就返回 mA，别再乘 1000 */
  private backlightMa(): number {
    return this.host.diodeI(`${this.part.id}#bl`);
  }

  override pinCurrent(pin: string): number {
    const ma = this.backlightMa();
    if (pin === 'a') return -ma; // 电流流进元件
    if (pin === 'k') return ma;
    return 0;
  }

  override view(): unknown {
    LCD_GLYPHS.set(this.part.id, new Uint8Array(this.cgram));
    const row = this.ac >= 0x40 && !this.cgramMode ? 1 : 0;
    const base = row === 0 ? 0x00 : 0x40;
    const col = this.cgramMode ? 0 : (((this.ac - base - this.shiftOffset) % 40) + 40) % 40;
    const blMa = this.backlightMa();
    return {
      lines: this.buildLines(),
      cursorVisible: this.cursorOn && this.displayOn,
      cursorBlink: this.blinkOn && this.cursorOn && this.displayOn && this.blinkPhase,
      cursorRow: row,
      cursorCol: col,
      powered: this.powered,
      blank: this.contrastBad || !this.displayOn,
      // 背光亮不亮、耗多少电流（Q38 以前 A/K 不建模，接了也不亮不耗电）
      backlight: blMa >= LCD_BL_ON_MA,
      backlightMa: Math.round(blMa * 100) / 100,
    };
  }

  override collectIssues(out: import('../types').CircuitIssue[]): void {
    this.checkPower();
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `LCD1602（${this.part.label ?? this.part.id}）没接电源：VDD 接 5V、VSS 接 GND，不然屏幕不显示`,
      });
    }
    if (this.swallowedWrite && realism.lcdPowerUpWait) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `LCD1602（${this.part.label ?? this.part.id}）上电后 ${LCD_POWER_UP_WAIT_MS}ms 内的写入被忽略了——真芯片上电要先完成内部复位才能收命令。在第一条初始化命令前先延时（delay_ms(20) 以上），或者先读忙标志等它不忙`,
      });
    }
  }
}
