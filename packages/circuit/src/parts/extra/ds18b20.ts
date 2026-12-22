/**
 * DS18B20 温度传感器（TO-92，单总线从机）：元件定义 + 运行模型都写在这一个文件里（元件插座）。
 *
 * 时序出处（2026-12-18 核对，Maxim/ADI《DS18B20 Programmable Resolution 1-Wire Digital Thermometer》
 * 数据手册，本地存 work/Q/q42-ds18b20/ds18b20-datasheet.pdf）：
 * - 复位：主机把 DQ 拉低 ≥480µs（480~960µs）再放开；从机在上升沿后 15~60µs 内把总线拉低 60~240µs
 *   应答（存在脉冲）。（手册 §1-Wire signaling / Figure 11）
 * - 写时隙：主机拉低发起，槽长 tSLOT 60~120µs、恢复 tREC ≥1µs。从机在下降沿后 15~60µs 的窗里采样
 *   （Figure 12：MIN 15 / TYP 30 / MAX 60µs）——低电平 = 写 0（tLOW0 60~120µs），高电平 = 写 1
 *   （写 1 低电平 tLOW1 ≤ 15µs）。
 * - 读时隙：主机拉低 ≥1µs 后放开；从机发的数据在下降沿后 tRDV = 15µs 内有效（AC 表 p25：
 *   tRDV MAX = 15µs，本表没有「从机读低 60µs」的参数——60µs 是整个时隙 tSLOT 的下限），
 *   主机必须在 15µs 内采样；发 0 的从机把总线拉低约 15µs（p26 读 0 时序图），之后靠上拉恢复高。
 * - 命令：ROM 33h 读 ROM / 55h 匹配 / F0h 搜索 / ECh 报警搜索 / CCh 跳过 ROM；
 *   功能 44h 启动转换（忙时读槽回 0，完成后回 1）/ BEh 读暂存器（9 字节）/
 *   4Eh 写暂存器（TH/TL/配置）/ 48h 拷贝到 E²（忙 10ms）/ B8h 召回 / B4h 读供电方式。
 * - 转换时间：12 位 750ms、11 位 375ms、10 位 187.5ms、9 位 93.75ms（Table 3）。
 * - 暂存器 9 字节：0/1 = 温度（16 位补码，LSB = 0.0625°C，LSB 先发）、2/3 = TH/TL、4 = 配置
 *   （bit7=0、bit4~0=1、bit6/5 = 分辨率，出厂 12 位 = 0x7F）、5~7 保留、8 = CRC8（多项式
 *   X⁸+X⁵+X⁴+1，移位寄存器初值 0、LSB 先移入——Figure 6；校验：把 CRC 再移一遍寄存器回 0）。
 * - 温度编码（Table 2）：+85°C = 0x0550（上电默认）、+25°C = 0x0190、−10.125°C = 0xFF5E、
 *   −55°C = 0xFC90；高 5 位是符号。
 * - 64 位 ROM（Figure 4）：8 位家族码 28h + 48 位序列号 + 8 位 CRC，都按 LSB 先发。
 * - 电气：DQ 开漏，内部是一只 100Ω MOSFET 拉到地（Figure 9），平时高阻；总线上拉 5kΩ 上下
 *   （木西板用 10k）。仿真里没主机动作时零开销：全部状态靠「引脚沿 + 定时事件」推进。
 *
 * 仿真取舍（和真芯片的差异，写给学生看的地方见帮助文字）：
 * - 上电暂存器温度按手册给 +85°C；TH/TL 上电值手册没定（真芯片是 E² 出厂值），这里给 +80/+50，
 *   4Eh 可以改。
 * - 5~7 三个保留字节真芯片「读不出可预期的值」，这里固定给 FF。
 * - 序列号按元件 id 散列生成（可复现，不是每片一个真号）。
 */
import type { ExtraPart } from './types';
import type { PartDef, PartInst } from '../../types';
import { BaseDevice, EdgeTracker, type StampSink } from '../../internal/device';
import { LABEL, mono, pathEl, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── 纯函数（导出给测试 / 帮助页复用） ─────────────────────────

/** 1-Wire 家族码：DS18B20 = 28h */
export const DS18B20_FAMILY = 0x28;

/** 1-Wire CRC8（手册 Figure 6：多项式 X⁸+X⁵+X⁴+1，移位寄存器初值 0，LSB 先移入）。
 *  reflected 多项式 = 0x8C。校验性质：把结果再移一遍，寄存器回 0。 */
export function crc8(bytes: ArrayLike<number>): number {
  let crc = 0;
  for (let k = 0; k < bytes.length; k++) {
    let x = bytes[k] & 0xff;
    for (let i = 0; i < 8; i++) {
      const mix = (crc ^ x) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      x >>= 1;
    }
  }
  return crc;
}

/** 温度（°C）→ 暂存器里 16 位补码的原始值（12 位分辨率，LSB = 0.0625）。范围按手册 −55~125 夹住 */
export function encodeTemp12(tempC: number): number {
  const t = Number.isFinite(tempC) ? Math.min(125, Math.max(-55, tempC)) : 25;
  return Math.round(t * 16) & 0xffff;
}

/** 暂存器原始值 → 温度（°C），补码还原 */
export function decodeTemp12(raw: number): number {
  const s = raw & 0x8000 ? (raw & 0xffff) - 0x10000 : raw & 0x7fff;
  return s * 0.0625;
}

/** 8 位有符号数（TH/TL 报警比较用，手册：按 8 位补码比、温度寄存器低 4 位不参与） */
function signed8(b: number): number {
  return b & 0x80 ? (b & 0xff) - 0x100 : b & 0x7f;
}

/** 按元件 id 生成 64 位 ROM：28h 家族码 + 48 位序列号（FNV-1a 散列，可复现）+ CRC8 */
export function romCodeFor(id: string): number[] {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const serial: number[] = [];
  while (serial.length < 6) {
    serial.push(h & 0xff);
    h = Math.imul(h ^ (h >>> 7), 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
  }
  const rom = [DS18B20_FAMILY, ...serial];
  rom.push(crc8(rom));
  return rom;
}

// ───────────────────────── 时序常数（µs / ms，见文件头手册出处） ─────────────────────────

/** 复位识别门限：主机拉低 ≥480µs 算复位（手册 AC 表 tRSTL min = 480µs，p25；写 0 低电平最长 120µs） */
const RESET_MIN_US = 480;
/** 存在脉冲：复位上升沿后 45µs 开始拉低（手册 AC 表 p25：tPDHIGH MIN 15 / MAX 60µs，没给典型值）。
 *  取窗内靠后的 45µs，不取下限：下限会「抢答」——放开后十几 µs 就采样的程序在真板上碰到应答晚的
 *  片子会扑空（脉冲还没来），在这里却次次命中，毛病被仿真藏住。元件宁可和真件一样严，不放宽
 *  时序迁就代码：只有照手册等 60µs 以后、75µs 以前采样才保证读得到（2026-12-19 q53 修） */
const PRESENCE_DELAY_US = 45;
/** 存在脉冲低电平持续 135µs（手册 AC 表 tPDLOW 60~240µs；15+135 = 150µs 内都是低，主机在窗里读都是 0） */
const PRESENCE_HOLD_US = 135;
/** 写时隙采样点：下降沿后 30µs（手册 Figure 12 的采样窗 MIN 15 / TYP 30 / MAX 60µs，取典型值） */
const WRITE_SAMPLE_US = 30;
/** 读 0 时从机拉低的时长：15µs = 手册 AC 表 tRDV（Read Data Valid）MAX 15µs（p25）——
 *  和真件一样：主机 15µs 内采样才读得对，拖到 30µs 才采样的程序读到的就是 1（真件行为） */
const READ_HOLD_US = 15;
/** Copy Scratchpad 写 E² 的忙时长（手册 ≥10ms） */
const COPY_MS = 10;

// ───────────────────────── 运行模型：单总线从机 ─────────────────────────

type Phase = 'romCmd' | 'match' | 'fnCmd' | 'writeSp';
type Poll = '' | 'busy' | 'power';
type ReadSrc = '' | 'rom' | 'scratchpad';

/** 功能命令表（没经过 ROM 命令选中就收到时，诊断里提个醒） */
const FUNCTION_CMDS = new Set([0x44, 0xbe, 0x4e, 0x48, 0xb8, 0xb4]);

export class Ds18b20Device extends BaseDevice {
  override readonly isSequential = true; // 单总线按时序槽走：同一种脉冲反复出现是新的槽，不走签名去重
  private readonly et = new EdgeTracker(this, ['dq']);

  // 收到的写位
  private phase: Phase = 'romCmd';
  private shiftByte = 0;
  private shiftBits = 0;
  private selected = false; // ROM 命令选中（跳过/匹配/搜索成功）
  private matchCount = 0;
  private matchBytes: number[] = [];
  private writeSpCount = 0;

  // 要发给主机的读流
  private readSrc: ReadSrc = '';
  private readPending = 0;
  private readPos = 0;
  private finishedRead = false; // 读暂存器读完 9 字节后，再读回 1（手册 Figure 10：MASTER Rx "1"s）
  private poll: Poll = ''; // 44h/48h/B4h 之后的忙轮询

  // ROM 搜索（F0h/ECh）：每位三步——发本位、发反码、主机写选择
  private searchPos = -1;
  private searchStep = 0;

  // 总线驱动
  private driveLow = false; // 100Ω 拉低（存在脉冲 / 读 0）
  private presence = false; // 正在应答存在脉冲（期间忽略边沿）
  private fallAt = 0; // 最近一次下降沿的机器周期
  private riseAt: number | null = null; // 自己拉低结束时的真实上升沿时刻（泵事件会把 now 推到更晚，量宽度不能用当时的 now）

  // 定时事件（机器周期；null = 没排）
  private presenceStartAt: number | null = null;
  private presenceEndAt: number | null = null;
  private releaseAt: number | null = null; // 读 0 拉低的释放时刻
  private sampleAt: number | null = null; // 写时隙采样时刻
  private convertDoneAt: number | null = null;
  private copyDoneAt: number | null = null;

  // 转换
  private converting = false;
  private copying = false;
  private pendingTemp = 25; // 启动转换那一下记下的温度（°C）

  // 暂存器（手册 Figure 8）
  private scratchpad = new Uint8Array(9);
  private alarm = false;
  private powered = false;
  private warnedFn = false;

  private rom: number[] = romCodeFor(this.part.id);

  override reset(): void {
    this.phase = 'romCmd';
    this.shiftByte = 0;
    this.shiftBits = 0;
    this.selected = false;
    this.matchCount = 0;
    this.matchBytes = [];
    this.writeSpCount = 0;
    this.readSrc = '';
    this.readPending = 0;
    this.readPos = 0;
    this.finishedRead = false;
    this.poll = '';
    this.searchPos = -1;
    this.searchStep = 0;
    this.driveLow = false;
    this.presence = false;
    this.fallAt = 0;
    this.riseAt = null;
    this.presenceStartAt = null;
    this.presenceEndAt = null;
    this.releaseAt = null;
    this.sampleAt = null;
    this.convertDoneAt = null;
    this.copyDoneAt = null;
    this.converting = false;
    this.copying = false;
    this.warnedFn = false;
    this.pendingTemp = 25;
    // 上电暂存器（手册：上电温度寄存器 = +85°C；TH/TL 上电值手册没定，给 +80/+50；
    // 配置出厂 12 位 = 0x7F；保留字节 5~7 给 FF）
    this.loadScratchpad(encodeTemp12(85), 0x50, 0x32, 0x7f);
    this.alarm = false;
    this.rom = romCodeFor(this.part.id);
  }

  private loadScratchpad(raw: number, th: number, tl: number, cfg: number): void {
    this.scratchpad[0] = raw & 0xff;
    this.scratchpad[1] = (raw >> 8) & 0xff;
    this.scratchpad[2] = th & 0xff;
    this.scratchpad[3] = tl & 0xff;
    this.scratchpad[4] = cfg & 0xff;
    this.scratchpad[5] = 0xff;
    this.scratchpad[6] = 0xff;
    this.scratchpad[7] = 0xff;
    this.scratchpad[8] = crc8(this.scratchpad.subarray(0, 8));
    this.updateAlarm(raw);
  }

  private updateAlarm(raw: number): void {
    const msb = signed8((raw >> 8) & 0xff);
    this.alarm = msb > signed8(this.scratchpad[2]) || msb < signed8(this.scratchpad[3]);
  }

  private usCyc(us: number): number {
    return Math.max(1, Math.round((us * 1e-6 * this.host.clockHz) / 12));
  }
  private msCyc(ms: number): number {
    return Math.max(1, Math.round((ms * 1e-3 * this.host.clockHz) / 12));
  }
  /** 从机眼里总线现在的位（浮空当高电平——上拉/空闲都是高）。
   *  注意用 host.logic() 现读：写时隙采样是从 tick() 里调的，EdgeTracker 的缓存只在 sync() 里新鲜 */
  private lineBit(): 0 | 1 {
    return this.host.logic('dq') === 0 ? 0 : 1;
  }
  /** 配置寄存器的分辨率位 → 转换时间（ms，手册 Table 3） */
  private convertMs(): number {
    const r = (this.scratchpad[4] >> 5) & 3; // R1 R0
    return r === 0 ? 93.75 : r === 1 ? 187.5 : r === 2 ? 375 : 750;
  }

  override sync(): boolean {
    const wasLow = this.driveLow;
    this.et.begin();
    let changed = false;
    this.powered = this.host.anchored('vdd') && this.host.anchored('gnd');
    if (!this.powered) {
      if (this.driveLow) {
        this.driveLow = false;
        changed = true;
      }
      this.et.end();
      return changed;
    }
    if (this.et.fell('dq')) {
      this.fallAt = this.host.now;
      if (!this.presence && !this.driveLow) this.onFalling();
    }
    if (this.et.rose('dq')) {
      if (!this.presence && !this.driveLow) {
        // 低电平宽度用真实上升沿时刻量：主机放开 = 现在的 now 就是沿；自己释放 = tick 里记下的时刻
        // （泵事件一次跳过多个事件时，settle 里的 now 已经是目标周期，不是沿本身）
        const riseCyc = this.riseAt !== null ? this.riseAt : this.host.now;
        this.riseAt = null;
        const widthUs = ((riseCyc - this.fallAt) * 12 * 1e6) / this.host.clockHz;
        if (widthUs >= RESET_MIN_US) this.onReset();
      }
    }
    if (this.riseAt !== null && !this.driveLow && !this.presence && this.et.level('dq') === 0) {
      // 自己的拉低已经撤了、线还是低：主机按着总线（比如读暂存器只读 2 字节就发起下一次复位，
      // 复位脉冲把我的读 0 拉低压在下面）——刚才记的上升沿候选不会发生，作废，等真正的沿再说
      this.riseAt = null;
    }
    this.et.end();
    // 拉低状态变了（读 0 的应答开始/结束）：打票从「高阻」变「100Ω 下拉」，要重解
    return changed || this.driveLow !== wasLow;
  }

  /** 主机把总线拉低了：读时隙（有数据要发 / 忙轮询）还是写时隙（30µs 后采样） */
  private onFalling(): void {
    if (this.searchPos >= 0) {
      // ROM 搜索：第 0/1 步是读槽（本位、反码），第 2 步是主机写选择位
      if (this.searchStep < 2) {
        const bit = (((this.rom[this.searchPos >> 3] ?? 0) >> (this.searchPos & 7)) & 1) as 0 | 1;
        this.sendReadBit(this.searchStep === 0 ? bit : ((bit ^ 1) & 1) as 0 | 1);
        this.searchStep++;
      } else {
        this.sampleAt = this.host.now + this.usCyc(WRITE_SAMPLE_US);
      }
      return;
    }
    if (this.readPending > 0) {
      this.sendReadBit(this.readBit());
      this.readPos++;
      this.readPending--;
      if (this.readPending === 0) {
        this.readSrc = '';
        this.finishedRead = true; // 读完再读回 1（手册 Figure 10）
      }
      return;
    }
    if (this.finishedRead) {
      this.sendReadBit(1); // 读完之后再读都是 1：什么都不拉
      return;
    }
    if (this.poll !== '') {
      this.sendReadBit(this.busyNow() ? 0 : 1);
      return;
    }
    // 写时隙：采样点安排在下降沿后 30µs（手册采样窗 15~60µs 的典型值）
    this.sampleAt = this.host.now + this.usCyc(WRITE_SAMPLE_US);
  }

  /** 发一个读位：发 0 就把总线拉低一小段（手册 tRDV ≤ 15µs 有效、tLOWR ≤ 60µs） */
  private sendReadBit(bit: 0 | 1): void {
    if (bit === 0) {
      this.driveLow = true;
      this.releaseAt = this.host.now + this.usCyc(READ_HOLD_US);
    }
  }

  /** 读流里的当前位（LSB 先发：手册 §Memory / §64-Bit Lasered ROM） */
  private readBit(): 0 | 1 {
    const byteIdx = this.readPos >> 3;
    const bitPos = this.readPos & 7;
    if (this.readSrc === 'rom') return (((this.rom[byteIdx] ?? 0) >> bitPos) & 1) as 0 | 1;
    if (this.readSrc === 'scratchpad') return (((this.scratchpad[byteIdx] ?? 0xff) >> bitPos) & 1) as 0 | 1;
    return 1;
  }

  private busyNow(): boolean {
    return this.converting || this.copying;
  }

  /** 复位脉冲：丢掉整条命令的状态，排存在脉冲（转换继续跑，手册 Figure 10 的 44h 流程） */
  private onReset(): void {
    this.phase = 'romCmd';
    this.shiftByte = 0;
    this.shiftBits = 0;
    this.selected = false;
    this.matchCount = 0;
    this.matchBytes = [];
    this.writeSpCount = 0;
    this.readSrc = '';
    this.readPending = 0;
    this.readPos = 0;
    this.finishedRead = false;
    this.poll = '';
    this.searchPos = -1;
    this.searchStep = 0;
    this.sampleAt = null;
    this.warnedFn = false;
    this.presence = true;
    this.presenceStartAt = this.host.now + this.usCyc(PRESENCE_DELAY_US);
    this.presenceEndAt = this.presenceStartAt + this.usCyc(PRESENCE_HOLD_US);
  }

  /** 写时隙采样点到了：按总线电平收一位（低 = 0，高 = 1） */
  private doSample(): void {
    const b = this.lineBit();
    if (this.searchPos >= 0 && this.searchStep === 2) {
      // ROM 搜索第 2 步：主机写的选择位和自己的位不一样就退出这一轮搜索
      const bit = (this.rom[this.searchPos >> 3] >> (this.searchPos & 7)) & 1;
      if (b === bit) {
        this.searchPos++;
        if (this.searchPos >= 64) {
          this.searchPos = -1; // 一轮搜索走完：只剩自己，接下来直接收功能命令（手册 Figure 5）
          this.selected = true;
          this.phase = 'fnCmd';
        } else {
          this.searchStep = 0;
        }
      } else {
        this.searchPos = -1;
        this.selected = false;
      }
      return;
    }
    this.shiftByte |= b << this.shiftBits;
    this.shiftBits++;
    if (this.shiftBits >= 8) {
      const cmd = this.shiftByte;
      this.shiftByte = 0;
      this.shiftBits = 0;
      this.onByte(cmd);
    }
  }

  /** 收满一个字节，按当前阶段分发 */
  private onByte(cmd: number): void {
    if (this.phase === 'romCmd') {
      if (cmd === 0x33) {
        this.readSrc = 'rom';
        this.readPos = 0;
        this.readPending = 64;
        this.finishedRead = false;
        this.selected = true; // 读 ROM 完成后可以直接收功能命令（手册 Figure 5 的汇聚点）
      } else if (cmd === 0x55) {
        this.phase = 'match';
        this.matchCount = 0;
        this.matchBytes = [];
      } else if (cmd === 0xf0) {
        this.searchPos = 0;
        this.searchStep = 0;
      } else if (cmd === 0xec) {
        if (this.alarm) {
          this.searchPos = 0;
          this.searchStep = 0;
        } else {
          // 没有报警条件：这轮搜索不参与（手册 §Alarm Search），等下一次复位
          this.selected = false;
        }
      } else if (cmd === 0xcc) {
        this.selected = true;
        this.phase = 'fnCmd';
      } else if (FUNCTION_CMDS.has(cmd)) {
        // 功能命令发在 ROM 命令之前：真芯片不理会，诊断里提个醒（每次复位只提一次）
        this.warnedFn = true;
      }
      return;
    }
    if (this.phase === 'match') {
      this.matchBytes.push(cmd);
      this.matchCount++;
      if (this.matchCount >= 8) {
        let ok = this.matchBytes.length === this.rom.length;
        for (let i = 0; ok && i < this.rom.length; i++) ok = (this.matchBytes[i] & 0xff) === (this.rom[i] & 0xff);
        this.selected = ok;
        this.phase = ok ? 'fnCmd' : 'romCmd';
        this.matchBytes = [];
        this.matchCount = 0;
      }
      return;
    }
    if (this.phase === 'writeSp') {
      // 4Eh：连写 3 字节进 TH/TL/配置；地址计数器到 4 就停（再写覆盖配置，手册 §Memory）
      const i = Math.min(2 + this.writeSpCount, 4);
      this.scratchpad[i] = i === 4 ? (cmd & 0x7f) | 0x1f : cmd & 0xff;
      this.writeSpCount = Math.min(this.writeSpCount + 1, 2);
      if (i === 4) this.scratchpad[8] = crc8(this.scratchpad.subarray(0, 8));
      return;
    }
    // 功能命令阶段（selected 才会走到这儿）
    switch (cmd) {
      case 0x44: // Convert T：从当前属性取温度定下来，转换完写进暂存器
        this.pendingTemp = this.host.num('temp', 25, -55, 125);
        this.converting = true;
        this.convertDoneAt = this.host.now + this.msCyc(this.convertMs());
        this.poll = 'busy';
        break;
      case 0xbe: // Read Scratchpad：9 字节
        this.readSrc = 'scratchpad';
        this.readPos = 0;
        this.readPending = 72;
        this.finishedRead = false;
        break;
      case 0x4e: // Write Scratchpad
        this.phase = 'writeSp';
        this.writeSpCount = 0;
        break;
      case 0x48: // Copy Scratchpad：E² 忙 10ms（本模型不另存 E²，值就是暂存器里的）
        this.copying = true;
        this.copyDoneAt = this.host.now + this.msCyc(COPY_MS);
        this.poll = 'busy';
        break;
      case 0xb8: // Recall E²：暂存器 2~4 保持原样（本模型没写坏过，直接就绪）
        this.poll = '';
        break;
      case 0xb4: // Read Power Supply：外部供电回 1
        this.poll = 'power';
        break;
      default:
        break; // 不认识的功能命令：不理（等复位）
    }
  }

  override tick(): boolean {
    let dirty = false;
    if (this.presenceStartAt !== null && this.host.now >= this.presenceStartAt) {
      this.presenceStartAt = null;
      this.driveLow = true; // 存在脉冲开始拉低
      dirty = true;
    }
    if (this.presenceEndAt !== null && this.host.now >= this.presenceEndAt) {
      this.presenceEndAt = null;
      this.presence = false;
      if (this.driveLow) {
        this.driveLow = false; // 存在脉冲结束
        this.riseAt = this.host.now; // 真实上升沿时刻
        dirty = true;
      }
    }
    if (this.releaseAt !== null && this.host.now >= this.releaseAt) {
      this.releaseAt = null;
      if (this.driveLow) {
        this.driveLow = false; // 读 0 拉低结束
        this.riseAt = this.host.now; // 真实上升沿时刻
        dirty = true;
      }
    }
    if (this.sampleAt !== null && this.host.now >= this.sampleAt) {
      this.sampleAt = null;
      this.doSample();
    }
    if (this.convertDoneAt !== null && this.host.now >= this.convertDoneAt) {
      this.convertDoneAt = null;
      this.converting = false;
      this.loadScratchpad(encodeTemp12(this.pendingTemp), this.scratchpad[2], this.scratchpad[3], this.scratchpad[4]);
      dirty = true; // 暂存器内容变了：重解一次，让读口缓存拿到新值
    }
    if (this.copyDoneAt !== null && this.host.now >= this.copyDoneAt) {
      this.copyDoneAt = null;
      this.copying = false;
    }
    return dirty;
  }

  override nextEvent(): number {
    let t = Number.POSITIVE_INFINITY;
    for (const x of [this.presenceStartAt, this.presenceEndAt, this.releaseAt, this.sampleAt, this.convertDoneAt, this.copyDoneAt]) {
      if (x !== null && x < t) t = x;
    }
    return t;
  }

  override stamp(s: StampSink): void {
    const n = this.host.node('dq');
    if (this.driveLow) {
      s.g(n, 0, 1 / 100); // 手册 Figure 9：内部 100Ω MOSFET 拉到地
    } else {
      s.g(n, 0, 1e-9); // 开漏平时高阻，只剩漏电
    }
    // vdd / gnd 是电源脚，不往矩阵里打票（电源靠外接的 VCC/GND 符号，anchored() 才能判准）
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'dq') return 0;
    const v = this.host.v('dq');
    if (!Number.isFinite(v) || !this.driveLow) return 0;
    return (-v / 100) * 1000; // 拉低时电流往里流（mA，正 = 流出元件）
  }

  override sigState(): string {
    return `${this.selected ? 1 : 0}|${this.phase}|${this.driveLow ? 1 : 0}|${this.converting ? 1 : 0}|${this.readPending}`;
  }

  override view(): unknown {
    const r = (this.scratchpad[4] >> 5) & 3;
    return {
      tempC: decodeTemp12((this.scratchpad[1] << 8) | this.scratchpad[0]),
      converting: this.converting,
      copying: this.copying,
      selected: this.selected,
      powered: this.powered,
      alarm: this.alarm,
      resolutionBits: r === 0 ? 9 : r === 1 ? 10 : r === 2 ? 11 : 12,
      phase: this.phase,
      poll: this.poll,
      shiftBits: this.shiftBits,
      readPending: this.readPending,
      finishedRead: this.finishedRead,
      rom: this.rom.map((b) => b.toString(16).padStart(2, '0')).join(' '),
    };
  }

  override collectIssues(out: import('../../types').CircuitIssue[]): void {
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `DS18B20（${this.part.label ?? this.part.id}）没接电源：VDD 接 5V、GND 接 GND，不然它应答不了`,
      });
    }
    if (this.powered && !this.host.wired('dq')) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `DS18B20（${this.part.label ?? this.part.id}）的 DQ 没接线：单总线就这一根数据线，要接到单片机的口线上，还要接一只 10kΩ 上拉电阻到 5V`,
      });
    }
    if (this.warnedFn) {
      out.push({
        partId: this.part.id,
        severity: 'warning',
        message: `DS18B20（${this.part.label ?? this.part.id}）：复位以后要先发 ROM 命令（教学板用 0xCC 跳过 ROM）再发功能命令，不然命令会被忽略`,
      });
    }
  }
}

// ───────────────────────── 画法（TO-92：上面半圆、下面平，三脚朝下） ─────────────────────────

function fmtTemp(t: number): string {
  return String(Math.round(t * 10000) / 10000);
}

function ds18b20Svg(part: PartInst): string {
  const raw = part.props?.['temp'];
  const t = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : 25;
  const temp = Number.isFinite(t) ? Math.min(125, Math.max(-55, t)) : 25;
  return (
    // 三根引线（脚序号照手册：1 = GND、2 = DQ、3 = VDD，平面朝自己从左到右）
    stub(20, 52, 20, 64) +
    stub(40, 52, 40, 64) +
    stub(60, 52, 60, 64) +
    // 本体：D 形
    pathEl('M12 52 L12 34 A28 28 0 0 1 68 34 L68 52 Z', 'fill="#e9eaec"') +
    mono(40, 26, 'DS18B20', 7, LABEL) +
    text(40, 38, `${fmtTemp(temp)}°C`, 8, LABEL) +
    mono(20, 49.5, 'GND', 6.5, LABEL) +
    mono(40, 49.5, 'DQ', 6.5, LABEL) +
    mono(60, 49.5, 'VDD', 6.5, LABEL) +
    pins([
      { x: 20, y: 64 },
      { x: 40, y: 64 },
      { x: 60, y: 64 },
    ])
  );
}

/** 运行态：把暂存器里的温度和「转换中」画到元件上（盖掉静态的温度小字），调试和课堂演示都用得上 */
function ds18b20SvgState(_part: PartInst, state: unknown): string {
  const st = (state ?? {}) as { tempC?: number; converting?: boolean; powered?: boolean };
  if (!st.powered) {
    return rectFill(16, 30, 56, 14, '#e9eaec', 'stroke="none"') + text(40, 40, '没接电源', 7, '#b06106');
  }
  const t = typeof st.tempC === 'number' ? fmtTemp(st.tempC) : '?';
  return (
    rectFill(16, 30, 56, 14, '#e9eaec', 'stroke="none"') +
    text(40, 40, `${t}°C${st.converting ? ' 转换中' : ''}`, 8, '#b06106')
  );
}

// ───────────────────────── 元件定义 ─────────────────────────

const ds18b20Def: PartDef = {
  type: 'ds18b20',
  name: 'DS18B20 温度传感器',
  category: 'sense',
  description: '单总线数字温度传感器（TO-92）：一根 DQ 线就能读温度，12 位分辨率 0.0625°C。DQ 要接一只 10kΩ 上拉电阻到 5V',
  // 自动编号要独占前缀：U 和单片机重号、DS 被数码管用了，这里用 IC（集成电路）
  refPrefix: 'IC',
  size: { w: 80, h: 64 },
  pins: [
    { name: 'gnd', x: 20, y: 64, kind: 'power', label: 'GND', description: '脚 1：地' },
    { name: 'dq', x: 40, y: 64, kind: 'io', label: 'DQ', description: '脚 2：单总线数据线（开漏，要 10kΩ 上拉到 5V）' },
    { name: 'vdd', x: 60, y: 64, kind: 'power', label: 'VDD', description: '脚 3：5V 电源' },
  ],
  propDefs: [
    {
      key: 'temp',
      label: '温度',
      type: 'number',
      min: -55,
      max: 125,
      step: 0.0625,
      unit: '°C',
      help: '它当作自己身边的温度（−55~125）。步进 0.0625 是 12 位档的最小分辨：启动转换后 750ms，暂存器里就是这个温度的数字码',
    },
  ],
  defaultProps: { temp: 25 },
  svg: ds18b20Svg,
  svgState: ds18b20SvgState,
};

export const DS18B20_PARTS: ExtraPart[] = [{ def: ds18b20Def, create: (part) => new Ds18b20Device(part) }];
