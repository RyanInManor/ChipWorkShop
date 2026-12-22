/**
 * DS1302 实时时钟（三线串行：CE / I/O / SCLK，LSB 先传）。
 *
 * 行为依据 DS1302 官方数据手册逐条核对（2026-12-18，Maxim《DS1302 Trickle-Charge Timekeeping Chip》
 * REV 3/15，analog.com 下载的 PDF，本地存档 work/Q/q43-ds1302/datasheet/ds1302.pdf；核对出处见 summary）：
 *  - 寄存器地址（Table 3，p9）：秒 80h/81h、分 82h/83h、时 84h/85h、日 86h/87h、月 88h/89h、
 *    周 8Ah/8Bh、年 8Ch/8Dh、写保护 8Eh/8Fh、涓流充电 90h/91h、时钟突发 BEh/BFh、
 *    RAM C0h~FDh（31 字节）、RAM 突发 FEh/FFh；读地址 = 写地址 + 1。
 *  - 命令字节（COMMAND BYTE 节，p5）：bit7 必须 1（「If it is 0, writes to the DS1302 will be disabled」——
 *    手册只说写被禁；仿真里整笔传输都不理，读也不出数）；bit6=1 RAM / 0 时钟；bit5~1 地址；bit0=1 读 / 0 写。
 *  - 时序（CE AND CLOCK CONTROL / DATA INPUT / DATA OUTPUT 节，p6）：CE 拉高才开始传输；写数据在
 *    SCLK 上升沿被芯片采样；读数据在下降沿输出，「the first data bit to be transmitted occurs on the
 *    first falling edge after the last bit of the command byte is written」；「the I/O pin is tri-stated
 *    upon each rising edge of SCLK」；CE 拉低「all data transfer terminates and the I/O pin goes to a
 *    high-impedance state」；SCLK 必须先在低才能拉高 CE。
 *  - 位（p6~7）：秒寄存器 bit7 = CH（=1 振荡器停，芯片进低功耗待机）；时寄存器 bit7 = 12/24 选择
 *    （1 = 12 小时制，此时 bit5 = AM/PM，1 = PM；24 小时制 bit5 是「10 Hour」的第二位）；控制寄存器
 *    bit7 = WP（=1 时对其它寄存器的写都无效，控制寄存器自己照常能写——手册原文「prevents a write
 *    operation to any other register」）。
 *  - BCD 存储（CLOCK/CALENDAR 节，p6）；大小月 + 闰年自动进位（p2「including corrections for leap year」，
 *    有效到 2100 → 2000~2099 按 %4==0 闰）；周寄存器午夜 +1、1~7 回绕（p6，1~7 是用户自定义的顺序值）。
 *  - 上电初态：CH 和 WP 手册明说「The initial power-on state is not defined」（p7）；其余寄存器手册没给值。
 *    仿真里固定成可测的一套：全部寄存器 0、CH=1（停在 00:00:00）、24 小时制、WP=0、涓流 0x5C
 *    （=手册 Table 2 「Initial power-on state」那一行：TCS=0101、DS=11、RS=00，充电器关闭）、RAM 全 0。
 *    真芯片上电内容不确定，这点写进了帮助文案。
 *  - I/O 脚（PIN DESCRIPTION，p4）：「Input/Push-Pull Output」——输出是推挽；不说话时高阻 + 内部
 *    40kΩ（typ）下拉。CE、SCLK 输入也各有 40kΩ 下拉。电气模型照此打票。
 *  - 读时间用「用户缓冲」（p6 CLOCK/CALENDAR 节：secondary buffers 在 CE 上升沿同步）——长读数时
 *    走时不串位。写秒寄存器会清倒计时链（p6：写完要 1 秒内把其余寄存器写完）。
 *  - 写的「严」（2026-12-19 独立复核 R1 指出后改的，按手册收口）：
 *    ① 单字节写收满 8 位后，CE 高着再多的 SCLK 沿一律忽略（DATA INPUT 节原文
 *      「Additional SCLK cycles are ignored should they inadvertently occur」）；
 *    ② 写数据先缓冲、CE 下降沿才整笔提交（CLOCK/CALENDAR 节原文「Write transfers occur
 *      on the falling edge of CE」）；时钟突发必须收满 8 个字节（秒~年 7 个 + 控制寄存器）
 *      才整包生效，没收满就拉 CE = 整包丢弃（BURST MODE 节原文「the first eight registers
 *      must be written in order for the data to be transferred」——真件在「写不满」上的
 *      确切行为按手册字面推断，无法真板验证）；RAM 突发按手册原文写不满 31 也逐字节生效。
 *
 * 仿真与真芯片的差异（都写在帮助文案里）：
 *  - 上电内容固定（真芯片不确定）；X1/X2 不接晶振也走时（真芯片必须接 32.768kHz）；
 *  - 「重新开始运行」= 断电重上电，寄存器回到上面那套固定初态（课程板 VCC1/VCC2 都接 VCC、没电池，
 *    真板断电后时间也一样会丢）；
 *  - 涓流充电寄存器只存值不仿真充电电流（板上没有充电电池可充）。
 *
 * 走时跟仿真时间走（不跟墙上时钟）：CH=0 时每 clockHz/12 个机器周期进一秒，仿真暂停就不走，
 * 仿真加速它也跟着快——这是引擎定时事件通道（tick/nextEvent/pumpEvents）推的，不自己造时钟。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, EdgeTracker, type StampSink } from '../../internal/device';
import { SILK, mono, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── BCD / 时间换算（导出给测试和帮助页复用） ─────────────────────────

/** 十进制 → BCD 字节（29 → 0x29） */
export function binBcd(v: number): number {
  return ((Math.trunc(v / 10) % 10) << 4) | (Math.trunc(v) % 10);
}

/** BCD 字节 → 十进制（按位算术解；不是合法 BCD 也这么解，走时后归一化） */
export function bcdBin(v: number): number {
  return (v >> 4) * 10 + (v & 0x0f);
}

/** 某月天数（year = 年寄存器里的 00~99，代表 2000~2099；闰年 = %4==0，手册：补偿有效到 2100） */
export function daysInMonth(mon: number, year: number): number {
  if (mon === 2) return year % 4 === 0 ? 29 : 28;
  if (mon === 4 || mon === 6 || mon === 9 || mon === 11) return 30;
  return 31; // 1/3/5/7/8/10/12，以及写得不认识的一律按大月
}

/** 时寄存器 BCD 值 → 24 小时制的 0~23（mode12 看寄存器 bit7；非法写法按位算术解） */
export function decodeHours24(reg: number): number {
  if ((reg & 0x80) === 0) return bcdBin(reg & 0x3f);
  const h12 = bcdBin(reg & 0x1f);
  const pm = (reg & 0x20) !== 0;
  return (h12 % 12) + (pm ? 12 : 0);
}

/** 24 小时制 0~23 → 时寄存器 BCD 值（mode12 时带 AM/PM 位；0 点 = 12 AM = 0x92、12 点 = 12 PM = 0xB2） */
export function encodeHours24(h24: number, mode12: boolean): number {
  if (!mode12) return binBcd(h24);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return 0x80 | (h24 >= 12 ? 0x20 : 0) | binBcd(h12);
}

const pad2 = (v: number): string => String(v).padStart(2, '0');

// ───────────────────────── 运行模型 ─────────────────────────

type Phase = 'idle' | 'cmd' | 'wr' | 'rd' | 'ignore';

export class Ds1302Device extends BaseDevice {
  override readonly isSequential = true; // 三线时序按沿走：不走签名去重

  /** 时钟寄存器：0 秒 1 分 2 时 3 日 4 月 5 周 6 年 7 控制(WP)。BCD 存 */
  private regs = new Uint8Array(8);
  /** 涓流充电寄存器（0x90 写 / 0x91 读）；仿真里只存值，不仿充电电流 */
  private trickle = 0x5c;
  /** 31 字节静态 RAM（0xC0~0xFD） */
  private ram = new Uint8Array(31);
  /** 读时间用的「用户缓冲」：CE 上升沿把 regs 快照下来，读数从快照出（手册 p6） */
  private readBuf = new Uint8Array(9); // 0~7 = regs，8 = 涓流
  private phase: Phase = 'idle';
  private cmdCnt = 0;
  private cmdVal = 0;
  private dataCnt = 0;
  private dataVal = 0;
  private addr = 0;
  private isRam = false;
  /** 读流：第几个字节、第几位（连续读跨字节滚动） */
  private readIdx = 0;
  private readBit = 0;
  private readBase = 0;
  /** 写缓冲：单字节写存 1 个、时钟突发存 8 个、RAM 突发最多存 31 个。
   *  手册 CLOCK/CALENDAR 节：「Write transfers occur on the falling edge of CE」——数据先缓冲，
   *  CE 下降沿才整笔提交；时钟突发没收满 8 个就拉 CE = 整包丢弃（手册 BURST MODE 节）。 */
  private wrBuf = new Uint8Array(31);
  /** 写缓冲里收到的字节数 */
  private wrCount = 0;
  /** 有整笔写等着在 CE 下降沿提交（true = 传输收完整了；半截的没有这个标记，作废） */
  private commitPending = false;
  /** I/O 脚现在输出的位；null = 高阻 */
  private ioOut: 0 | 1 | null = null;
  private powered = false;
  /** 下一次走时的机器周期（Infinity = 停走） */
  private nextTickAt = Number.POSITIVE_INFINITY;
  private readonly et = new EdgeTracker(this, ['ce', 'io', 'sclk']);

  constructor(part: PartInst) {
    super(part);
    this.initPowerOn();
  }

  /** 上电初态（固定的一套，见文件头注释；真芯片上电内容不确定） */
  private initPowerOn(): void {
    this.regs.fill(0);
    this.regs[0] = 0x80; // CH=1：停走，00 秒
    this.trickle = 0x5c;
    this.ram.fill(0);
    this.readBuf.set(this.regs);
    this.readBuf[8] = this.trickle;
    this.phase = 'idle';
    this.ioOut = null;
    this.nextTickAt = Number.POSITIVE_INFINITY;
  }

  private cps(): number {
    return Math.max(1, Math.round(this.host.clockHz / 12)); // 一仿真秒的机器周期数
  }

  private checkPower(): void {
    // VCC1/VCC2 任一接了电源、GND 接了地就算有电（课程板两脚都接 VCC）
    this.powered = (this.host.anchored('vcc1') || this.host.anchored('vcc2')) && this.host.anchored('gnd');
  }

  override reset(): void {
    // 重新开始运行 = 断电重上电（板上没有备用电池）：寄存器回到上电初态
    this.initPowerOn();
    this.nextTickAt = this.cps(); // 开跑一秒后走第一秒
    this.cmdCnt = 0;
    this.cmdVal = 0;
    this.dataCnt = 0;
    this.dataVal = 0;
    this.readIdx = 0;
    this.readBit = 0;
    this.wrCount = 0;
    this.commitPending = false;
  }

  private halted(): boolean {
    return (this.regs[0] & 0x80) !== 0;
  }

  override tick(): boolean {
    if (!this.powered || this.halted()) return false;
    if (this.host.now < this.nextTickAt) return false;
    this.stepOneSecond();
    this.nextTickAt += this.cps();
    return false; // 走时不改电气输出（I/O 只有传输时才驱动），不用重解
  }

  override nextEvent(): number {
    if (!this.powered || this.halted()) return Number.POSITIVE_INFINITY;
    return this.nextTickAt;
  }

  /** 走一秒：BCD 解出来加一，大小月 / 闰年 / 周全部按手册进位 */
  private stepOneSecond(): void {
    let s = bcdBin(this.regs[0] & 0x7f);
    let m = bcdBin(this.regs[1] & 0x7f);
    const mode12 = (this.regs[2] & 0x80) !== 0;
    let h = decodeHours24(this.regs[2]);
    let date = bcdBin(this.regs[3] & 0x3f);
    let mon = bcdBin(this.regs[4] & 0x1f);
    let day = bcdBin(this.regs[5] & 0x07);
    let yr = bcdBin(this.regs[6]);
    s++;
    if (s >= 60) {
      s = 0;
      m++;
      if (m >= 60) {
        m = 0;
        h++;
        if (h >= 24) {
          h = 0;
          day = (day % 7) + 1; // 周：午夜 +1，1~7 回绕（手册：值是用户自定义的顺序）
          date++;
          if (date > daysInMonth(mon, yr)) {
            date = 1;
            mon++;
            if (mon > 12) {
              mon = 1;
              yr = (yr + 1) % 100; // 年寄存器 00~99，有效到 2100
            }
          }
        }
      }
    }
    this.regs[0] = binBcd(s) | (this.regs[0] & 0x80);
    this.regs[1] = binBcd(m);
    this.regs[2] = encodeHours24(h, mode12);
    this.regs[3] = binBcd(date);
    this.regs[4] = binBcd(mon);
    this.regs[5] = binBcd(day);
    this.regs[6] = binBcd(yr);
  }

  // ── 三线时序 ──

  override sync(): boolean {
    this.checkPower();
    this.et.begin();
    let changed = false;
    const ce = this.et.level01('ce', 0);
    if (this.et.rose('ce')) {
      // CE 拉高：接口复位、开始新传输（手册：SCLK 必须先在低）；用户缓冲同步（手册 p6）
      this.phase = 'cmd';
      this.cmdCnt = 0;
      this.cmdVal = 0;
      this.ioOut = null;
      this.readBuf.set(this.regs);
      this.readBuf[8] = this.trickle;
    } else if (ce === 0) {
      if (this.phase !== 'idle') {
        // CE 拉低：一切传输终止、I/O 变高阻（手册原文），半截的传输作废；
        // 收完整的写在下降沿这里才提交（手册 CLOCK/CALENDAR 节：「Write transfers
        // occur on the falling edge of CE」；时钟突发没收满 8 个 = 整包丢弃）
        this.commitPendingWrites();
        this.phase = 'idle';
        if (this.ioOut !== null) {
          this.ioOut = null;
          changed = true;
        }
      }
    } else if (this.phase !== 'idle') {
      const sRose = this.et.rose('sclk');
      const sFell = this.et.fell('sclk');
      if (sRose) {
        if (this.phase === 'cmd') {
          // 命令字节：上升沿采样，LSB 先（手册）
          this.cmdVal |= (this.et.level01('io', 0) & 1) << this.cmdCnt;
          this.cmdCnt++;
          if (this.cmdCnt === 8) this.decodeCommand();
        } else if (this.phase === 'wr') {
          // 写数据：上升沿采样，LSB 先（手册）。字节收满 8 位先进缓冲，
          // 等 CE 下降沿才提交（手册 CLOCK/CALENDAR 节）；收满容量后（单字节 1 个、
          // 时钟突发 8 个、RAM 突发 31 个）再来的沿一律忽略——手册 DATA INPUT 节：
          // 「Additional SCLK cycles are ignored should they inadvertently occur」
          this.dataVal |= (this.et.level01('io', 0) & 1) << this.dataCnt;
          this.dataCnt++;
          if (this.dataCnt === 8) {
            const capacity = this.addr === 31 ? (this.isRam ? 31 : 8) : 1;
            if (this.wrCount < capacity) this.wrBuf[this.wrCount] = this.dataVal;
            this.wrCount++;
            this.dataCnt = 0;
            this.dataVal = 0;
            const full = this.wrCount >= capacity;
            // 时钟突发必须收满 8 个才算一笔完整的写（不满 8 个 CE 拉低 = 整包丢弃）；
            // 单字节（容量 1）和 RAM 突发（容量 31，手册：写不满也逐字节生效）只要
            // 收完整一个字节就是一笔可提交的写；收满容量后再多的沿一律忽略——
            // 手册 DATA INPUT 节「Additional SCLK cycles are ignored should they
            // inadvertently occur」
            if (full || (this.addr === 31 && this.isRam)) {
              if (full) this.phase = 'ignore';
              this.commitPending = true;
            }
          }
        } else if (this.phase === 'rd') {
          // 读数据期间：每个上升沿 I/O 变高阻（手册 DATA OUTPUT 节）
          if (this.ioOut !== null) {
            this.ioOut = null;
            changed = true;
          }
        }
      }
      if (sFell && this.phase === 'rd') {
        // 下降沿：芯片把当前位放到 I/O 上。第一位出现在「命令字节最后一位之后的
        // 第一个下降沿」（手册 DATA OUTPUT 节原文）。
        this.ioOut = ((this.readStreamByte() >> this.readBit) & 1) as 0 | 1;
        this.readBit++;
        if (this.readBit === 8) {
          this.readBit = 0;
          this.readIdx++;
        }
        changed = true;
      }
    }
    this.et.end();
    return changed;
  }

  /** 命令字节收齐 8 位：解地址 / 读写方向 */
  private decodeCommand(): void {
    if ((this.cmdVal & 0x80) === 0) {
      // bit7 必须 1。手册只说「写被禁」；仿真里整笔传输都不理（读也不出数），文件头注释有说明
      this.phase = 'ignore';
      return;
    }
    this.isRam = (this.cmdVal & 0x40) !== 0;
    this.addr = (this.cmdVal >> 1) & 0x1f;
    this.readBase = this.addr;
    if ((this.cmdVal & 1) === 1) {
      this.phase = 'rd';
      this.readIdx = 0;
      this.readBit = 0;
    } else {
      // 突发写在 WP=1 时整包不收（手册：时钟突发连控制寄存器也不写）
      if (this.addr === 31 && !this.isRam && (this.regs[7] & 0x80) !== 0) this.phase = 'ignore';
      else this.phase = 'wr';
      this.dataCnt = 0;
      this.dataVal = 0;
      this.wrCount = 0;
      this.commitPending = false;
    }
  }

  /** 读流的第 readIdx 个字节（连续读：非突发同一字节反复重发——手册「Additional SCLK cycles
   *  retransmit the data bytes」；突发按 8（时钟）/31（RAM）回绕） */
  private readStreamByte(): number {
    if (!this.isRam) {
      if (this.readBase === 31) return this.readBuf[this.readIdx % 8]; // 时钟突发：头 8 个寄存器
      if (this.readBase >= 9) return 0x00; // 地址 9~31 没有存储（手册）
      return this.readBuf[this.readBase];
    }
    if (this.readBase === 31) return this.ram[this.readIdx % 31]; // RAM 突发
    return this.ram[this.readBase];
  }

  /** CE 下降沿：把缓冲好的整笔写真正写进寄存器（手册 CLOCK/CALENDAR 节：「Write
   *  transfers occur on the falling edge of CE」）。只有收完整的传输才走到这里
   *  （commitPending = true）；半截的传输没有标记，直接作废。时钟突发必须收满
   *  8 个字节才整包生效（手册 BURST MODE 节「the first eight registers must be
   *  written in order for the data to be transferred」）——没写满的根本不会置
   *  commitPending，整包丢弃。真件在「突发写不满」上的确切行为按手册字面推断，
   *  无法真板验证。RAM 突发按手册原文写不满 31 也逐字节生效。 */
  private commitPendingWrites(): void {
    if (!this.commitPending) return;
    this.commitPending = false;
    const wp = (this.regs[7] & 0x80) !== 0;
    if (this.isRam) {
      // RAM：单字节 addr 0~30 一个字节；突发（addr 31）收到的逐字节生效
      //（手册 RAM BURST MODE：不必写满 31 也逐字节传输）。WP=1 时 RAM 写全被挡。
      if (wp) return;
      if (this.addr === 31) {
        for (let i = 0; i < this.wrCount && i < 31; i++) this.ram[i] = this.wrBuf[i];
      } else {
        this.ram[this.addr] = this.wrBuf[0];
      }
      return;
    }
    if (this.addr === 31) {
      // 时钟突发：整包 8 个寄存器（9~31 没有存储；涓流不可突发，手册）
      for (let i = 0; i < 8; i++) this.applyClockWrite(i, this.wrBuf[i]);
      return;
    }
    if (this.addr <= 7) this.applyClockWrite(this.addr, this.wrBuf[0]);
    else if (this.addr === 8 && !wp) this.trickle = this.wrBuf[0];
    // 地址 9~31：没有存储，写忽略（手册）
  }

  /** 写一个时钟寄存器（idx 0~7）。WP=1 时除控制寄存器自己以外全被挡（手册 WRITE-PROTECT 节） */
  private applyClockWrite(idx: number, data: number): void {
    if (idx === 7) {
      this.regs[7] = data & 0x80; // 低 7 位强制 0（手册：永远读 0）
      return;
    }
    if ((this.regs[7] & 0x80) !== 0) return;
    this.regs[idx] = data;
    if (idx === 0) {
      // 写秒寄存器：倒计时链重置（手册 CLOCK/CALENDAR 节）；CH 位定走不走
      this.nextTickAt = (data & 0x80) !== 0 ? Number.POSITIVE_INFINITY : this.host.now + this.cps();
    }
  }

  // ── 电气模型 ──

  override stamp(s: StampSink): void {
    if (!this.powered) {
      // 没电：所有脚高阻漏电
      for (const p of ['vcc1', 'vcc2', 'gnd', 'ce', 'io', 'sclk', 'x1', 'x2']) s.g(this.host.node(p), 0, 1e-9);
      return;
    }
    const io = this.host.node('io');
    if (this.ioOut === 1) {
      s.g(io, 0, 0.02); // 推挽输出高（手册：I/O 是 Push-Pull Output）
      s.i(0, io, this.host.vcc * 0.02);
    } else if (this.ioOut === 0) {
      s.g(io, 0, 0.02); // 推挽输出低
    } else {
      s.g(io, 0, 1 / 40000); // 高阻 + 内部 40kΩ（typ）下拉（手册 PIN DESCRIPTION）
    }
    // CE、SCLK 是输入，各有 40kΩ 下拉；X1/X2 晶振脚只占位（仿真里不接晶振也走时）
    s.g(this.host.node('ce'), 0, 1 / 40000);
    s.g(this.host.node('sclk'), 0, 1 / 40000);
    for (const p of ['x1', 'x2']) s.g(this.host.node(p), 0, 1e-9);
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'io' || this.ioOut === null) return 0;
    const v = this.host.v('io');
    if (!Number.isFinite(v)) return 0;
    return (this.ioOut === 1 ? this.host.vcc - v : -v) * 0.02 * 1000; // mA
  }

  // ── 给界面 / 调试面板的读数 ──

  private timeText(): string {
    return `${pad2(decodeHours24(this.regs[2]))}:${pad2(bcdBin(this.regs[1] & 0x7f))}:${pad2(bcdBin(this.regs[0] & 0x7f))}`;
  }

  private dateText(): string {
    return `${pad2(bcdBin(this.regs[6]))}-${pad2(bcdBin(this.regs[4] & 0x1f))}-${pad2(bcdBin(this.regs[3] & 0x3f))} 周${bcdBin(this.regs[5] & 0x07)}`;
  }

  override view(): unknown {
    return {
      time: this.timeText(),
      date: this.dateText(),
      halted: this.halted(),
      wp: (this.regs[7] & 0x80) !== 0,
      mode12: (this.regs[2] & 0x80) !== 0,
      regs: Array.from(this.regs),
      trickle: this.trickle,
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    this.checkPower();
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `DS1302（${this.part.label ?? this.part.id}）没接电源：VCC1、VCC2 接 5V、GND 接地，不然不走时也不通信`,
      });
    }
  }
}

// ───────────────────────── 画法（DIP-8，深色本体，和 AT24C02 一个风格） ─────────────────────────

/** 左列 y（脚 1~4：VCC2 X1 X2 GND）、右列 y（脚 8~5：VCC1 SCLK I/O CE） */
const Y8 = [12, 31, 50, 69];

const ds1302Svg = (): string => {
  let s = rectFill(14, 4, 72, 74, '#23252a', 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M45 4 A5 5 0 0 0 55 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(50, 26, 'DS1302', 10, '#d6dae0');
  s += text(50, 37, '实时时钟', 7, '#8a8f96');
  const left = [
    { y: Y8[0], t: 'VCC2' },
    { y: Y8[1], t: 'X1' },
    { y: Y8[2], t: 'X2' },
    { y: Y8[3], t: 'GND' },
  ];
  const right = [
    { y: Y8[0], t: 'VCC1' },
    { y: Y8[1], t: 'SCLK' },
    { y: Y8[2], t: 'I/O' },
    { y: Y8[3], t: 'CE' },
  ];
  for (const l of left) {
    s += stub(0, l.y, 14, l.y);
    s += mono(19, l.y + 2.8, l.t, 7, '#c9ccd2', 'start');
  }
  for (const l of right) {
    s += stub(86, l.y, 100, l.y);
    s += mono(81, l.y + 2.8, l.t, 7, '#c9ccd2', 'end');
  }
  s += pins([...left.map((l) => ({ x: 0, y: l.y })), ...right.map((l) => ({ x: 100, y: l.y }))]);
  return s;
};

/** 运行读数：时:分:秒 + 年-月-日 周，画在芯片本体下半截（真芯片没这功能，这是把内部状态画出来） */
const ds1302State = (_part: PartInst, state: unknown): string => {
  const st = (state ?? {}) as { time?: string; date?: string; halted?: boolean; wp?: boolean };
  if (!st || !st.time) return '';
  let out = '';
  out += mono(50, 54, st.time, 9.5, st.halted ? '#ffb14e' : '#6fd66f');
  out += mono(50, 66, st.date ?? '', 7, SILK);
  if (st.halted) out += text(50, 77, '停走', 6.5, '#ffb14e');
  else if (st.wp) out += text(50, 77, '已写保护', 6.5, SILK);
  return out;
};

const ds1302Def: PartDef = {
  type: 'ds1302',
  name: 'DS1302 实时时钟',
  category: 'sense',
  description:
    '会自己走秒的时钟芯片（三根线：CE、I/O、SCLK）。X1/X2 接 32.768kHz 晶振——仿真里不接也走时，真芯片必须接。走时数据是 BCD 码；先写 0x8E=0x00 解除写保护才能写时间',
  refPrefix: 'RTC',
  size: { w: 100, h: 96 },
  pins: [
    { name: 'vcc2', x: 0, y: Y8[0], kind: 'power', label: 'VCC2', description: '主电源（接 5V）' },
    { name: 'x1', x: 0, y: Y8[1], kind: 'input', label: 'X1', description: '32.768kHz 晶振（仿真里不接也走时）' },
    { name: 'x2', x: 0, y: Y8[2], kind: 'input', label: 'X2', description: '32.768kHz 晶振（仿真里不接也走时）' },
    { name: 'gnd', x: 0, y: Y8[3], kind: 'power', label: 'GND', description: '地' },
    { name: 'vcc1', x: 100, y: Y8[0], kind: 'power', label: 'VCC1', description: '备用电源脚（没电池就一起接 5V）' },
    { name: 'sclk', x: 100, y: Y8[1], kind: 'input', label: 'SCLK', description: '串行时钟' },
    { name: 'io', x: 100, y: Y8[2], kind: 'io', label: 'I/O', description: '双向数据线（低位先传）' },
    { name: 'ce', x: 100, y: Y8[3], kind: 'input', label: 'CE', description: '片选：拉高才能通信' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: ds1302Svg,
  svgState: ds1302State,
};

export const DS1302_PARTS: ExtraPart[] = [{ def: ds1302Def, create: (part) => new Ds1302Device(part) }];
