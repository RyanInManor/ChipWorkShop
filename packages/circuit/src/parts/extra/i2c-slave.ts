/**
 * I2C 从机公共逻辑（只给本目录里的 AT24C02 / PCF8591 用，两颗芯片挂同一条总线）。
 * 本文件只管“线上”的事：起始 / 停止条件、按位收发、第 9 个时钟的应答位；
 * 芯片自己的行为（存储器、AD/DA）在各自的文件里（构造时传入 hooks）。
 *
 * 线上的规矩（I2C 总线规范，AT24C02 / PCF8591 手册同一套）：
 * - 空闲时 SCL、SDA 被上拉电阻拉在高电平，谁都不驱动；
 * - START（起始）：SCL 高电平期间 SDA 由高变低；STOP（停止）：SCL 高电平期间 SDA 由低变高；
 *   其余时间 SDA 只准在 SCL 低电平时变化；
 * - 数据位在 SCL 高电平期间有效（主机在 SCL 高时采样）；
 * - 每个字节后面跟一个应答位（第 9 个时钟）：发送方松手（高阻），接收方拉低 SDA 表示应答；
 * - 从机送数据：SCL 低电平期间把新位放到 SDA 上，主机在 SCL 高电平时读走。
 *
 * 沿怎么认：引擎在单片机每次写口线后重新求解，然后调一次 sync()。这里自己记上一次的
 * SCL/SDA 电平（不用的 EdgeTracker——它要挂着 Device 对象，而本类构造在 host 注入之前），
 * sync() 时拿“上一次 → 这一次”判断沿。电平用 readLevel() 读，是构造以后才解析的闭包。
 */
import type { Logic } from '../../internal/device';

/** 从机要回答的问题，由具体芯片实现 */
export interface I2cSlaveHooks {
  /** 地址字节收齐：这个 7 位地址 + 读写位要不要应答？（写周期没结束、没供电 → 不应答，即“应答轮询”探测到的样子） */
  addrMatch(addr7: number, read: boolean): boolean;
  /** 写方向收到一个完整字节：要不要应答它（AT24C02 写保护时数据字节不应答，手册原文） */
  onWriteByte(b: number): boolean;
  /**
   * 读方向：把要送出去的下一个字节给我。恰好在应答时钟的下降沿调用——
   * PCF8591 手册规定新一次转换在应答时钟的下降沿开始，芯片在这里边取旧值边采新值。
   */
  onReadByte(): number;
  /** 读方向：主机应答了刚送出的字节（true）还是不应答（不应答 = 主机不要了，从机闭嘴等 STOP） */
  onMasterAck(ack: boolean): void;
  /** START（含重复 START）：一次新的传输开始 */
  onStart(): void;
  /** STOP：传输结束（AT24C02 在这里启动写周期） */
  onStop(): void;
}

type Phase = 'idle' | 'addr' | 'write' | 'read';

export class I2cSlave {
  private readonly readLevel: (pin: string) => Logic;
  private readonly sclPin: string;
  private readonly sdaPin: string;
  private phase: Phase = 'idle';
  /** 收方向的移位寄存器和已收位数（addr / write 两个相位用） */
  private shift = 0;
  private bits = 0;
  /** 发方向的字节和还没被采样的位数（read 相位用） */
  private tx = 0;
  private txRemain = 0;
  /** true = 数据字节发完，正在应答槽里听主机应答 */
  private ackSlot = false;
  private masterAcked = false;
  /** 地址字节收齐时记下的内容 */
  private addr7 = 0;
  private curRead = false;
  private addrAcked = false;
  /** 上一次 sync() 时的线上电平（'Z' 按 1 算：上拉把总线拉高） */
  private prevScl: 0 | 1 = 1;
  private prevSda: 0 | 1 = 1;
  /** 从机正把 SDA 拉着低（应答 / 送 0 位）。打票只看它 */
  private sdaLow = false;
  /** 主机不应答以后从机闭嘴，等 STOP（真芯片随后忽略一切时钟） */
  private done = false;

  constructor(
    private readonly hooks: I2cSlaveHooks,
    readLevel: (pin: string) => Logic,
    pins: [string, string] = ['scl', 'sda'],
  ) {
    this.sclPin = pins[0];
    this.sdaPin = pins[1];
    this.readLevel = readLevel;
  }

  /** 从机现在是不是把 SDA 拉着低（打票用：拉着 = 推低，松手 = 高阻交给上拉） */
  get drivingLow(): boolean {
    return this.sdaLow;
  }

  /** 一次求解后调用。返回 true = 从机输出变了，要再解一次 */
  sync(): boolean {
    const rawScl = this.readLevel(this.sclPin);
    const rawSda = this.readLevel(this.sdaPin);
    const scl: 0 | 1 = rawScl === 0 ? 0 : 1;
    const sda: 0 | 1 = rawSda === 0 ? 0 : 1;
    const sdaChanged = sda !== this.prevSda;
    const sclRose = scl === 1 && this.prevScl === 0;
    const sclFell = scl === 0 && this.prevScl === 1;
    let changed = false;
    const setDrive = (low: boolean): void => {
      if (low !== this.sdaLow) {
        this.sdaLow = low;
        changed = true;
      }
    };

    // START / STOP：只认 SCL 高电平期间的 SDA 变化
    if (sdaChanged && scl === 1) {
      if (sda === 0) {
        this.phase = 'addr';
        this.shift = 0;
        this.bits = 0;
        this.txRemain = 0;
        this.ackSlot = false;
        this.done = false;
        setDrive(false);
        this.hooks.onStart();
      } else {
        if (this.phase !== 'idle') this.hooks.onStop();
        this.phase = 'idle';
        this.done = false;
        setDrive(false);
      }
    }

    if (sclRose && !this.done) {
      if (this.phase === 'addr' || this.phase === 'write') {
        // 只收前 8 位：第 9 拍（应答位）的上升沿不能再移位/计数，不然 bits 会跑过头，
        // 应答结束的那个下降沿就对不上号，从机会把 SDA 拉住不放（Q45 第一版的真实毛病）
        if (this.bits < 8) {
          this.shift = ((this.shift << 1) | sda) & 0xff;
          this.bits++;
          if (this.phase === 'addr' && this.bits === 8) {
            this.addr7 = (this.shift >> 1) & 0x7f;
            this.curRead = (this.shift & 1) === 1;
          }
        }
      } else if (this.phase === 'read') {
        if (this.ackSlot) {
          this.masterAcked = sda === 0; // 拉低 = 应答
        } else if (this.txRemain > 0) {
          this.txRemain--;
        }
      }
    }

    if (sclFell && !this.done) {
      if (this.phase === 'addr' && this.bits === 8) {
        // 地址字节收齐后的下降沿：给不给应答现在定，拉低撑过第 9 个时钟
        this.addrAcked = this.hooks.addrMatch(this.addr7, this.curRead);
        setDrive(this.addrAcked);
        this.bits = 9;
      } else if (this.bits === 9 && (this.phase === 'addr' || this.phase === 'write')) {
        // 应答时钟结束：松手
        setDrive(false);
        this.bits = 0;
        if (this.phase === 'addr') {
          if (this.addrAcked && this.curRead) {
            this.phase = 'read';
            setDrive(this.loadAndDrive());
          } else if (this.addrAcked) {
            this.phase = 'write';
          } else {
            this.phase = 'idle'; // 地址不对：装没听见，等 STOP
          }
        }
      } else if (this.phase === 'write' && this.bits === 8) {
        const ack = this.hooks.onWriteByte(this.shift);
        setDrive(ack);
        this.bits = 9;
      } else if (this.phase === 'read') {
        if (this.txRemain === 0 && !this.ackSlot) {
          // 数据位送完了：松手，进入应答槽
          this.ackSlot = true;
          setDrive(false);
        } else if (this.ackSlot) {
          // 应答槽结束（应答时钟的下降沿）：主机还要就送下一字节，不要就闭嘴
          this.ackSlot = false;
          this.hooks.onMasterAck(this.masterAcked);
          if (this.masterAcked) setDrive(this.loadAndDrive());
          else this.done = true;
        } else if (this.txRemain > 0) {
          // 下一位置上 SDA（SCL 低时变化不违法）
          setDrive(!((this.tx >> (this.txRemain - 1)) & 1));
        }
      }
    }

    this.prevScl = scl;
    this.prevSda = sda;
    return changed;
  }

  /**
   * 取一个要发出去的字节，把最高位放到 SDA 上。
   * 返回“SDA 上的电平是不是低”。★调用处必须把返回值喂给 setDrive（=改了要重解）——
   * 直接改 sdaLow 不报变化的话，引擎不重解，这个新电平要拖到主机下一次写口才上总线，
   * 恰好撞上 SCL 上升沿就被当成 START（Q45 第一版的真实毛病，整机连读全变 FF 就是它）。
   */
  private loadAndDrive(): boolean {
    this.tx = this.hooks.onReadByte() & 0xff;
    this.txRemain = 8;
    this.ackSlot = false;
    return !((this.tx >> 7) & 1); // 只算电平；真正落到 sdaLow 由调用处的 setDrive 做（那里记 changed）
  }

  /** 复位到空闲（芯片 reset() 时调用；线上状态作废，等下一个 START） */
  reset(): void {
    this.phase = 'idle';
    this.shift = 0;
    this.bits = 0;
    this.tx = 0;
    this.txRemain = 0;
    this.ackSlot = false;
    this.done = false;
    this.sdaLow = false;
    this.prevScl = 1;
    this.prevSda = 1;
  }
}
