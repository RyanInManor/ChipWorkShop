/**
 * AT24C02 E2PROM（I2C 从机，256 字节，断电不丢）。
 *
 * 手册出处（2026-12-18 查证，写给后来照抄的人）：
 * - Microchip AT24C01D/AT24C02D 数据手册（DS20006100，ww1.microchip.com）：
 *   器件地址字节 = 1010 A2 A1 A0 R/W（2Kbit 档用满 A2A1A0 三位）；自定时写周期 tWR ≤ 5ms，
 *   从 STOP 条件起算；写周期内器件不应答——课本里的“应答轮询”就是发地址试探等它应答；
 *   页写一行 8 字节，页内地址回绕（低 3 位进位、高 5 位不动），一次页写不能跨页；
 *   WP 接 VCC 时写禁止：器件照常应答从机地址和单元地址，但**数据字节不应答**、内容不变；
 *   单元地址 00h~FFh；擦除后的内容是 FFh。
 * - 应答轮询（acknowledge polling）：STOP 之后马上发器件地址试探，不应答就再发，应答了才算写完。
 *
 * 「断电不丢」在仿真里的做法：内容按**元件编号**缓存在模块级的 STORE 里（页面不关就不清）。
 * 界面改参数 / 重新编译会把整份电路重载、设备重建（extra/README.md 说的坑），重建时从 STORE
 * 把内容捞回来——所以重新跑程序，上次存的数还在。「清空」按钮把它恢复成出厂的 FFh。
 */
import type { ExtraPart } from './types';
import type { CircuitIssue, PartDef, PartInst } from '../../types';
import { BaseDevice, type StampSink } from '../../internal/device';
import { I2cSlave, type I2cSlaveHooks } from './i2c-slave';
import { SILK, mono, rectFill, stub, text, pins } from '../svg';

// ───────────────────────── 内容缓存（模块级，按元件编号） ─────────────────────────

/** 元件编号 → 内容。电路重载 / 重新开始仿真以后设备重建，从这里恢复「断电不丢」 */
const STORE = new Map<string, Uint8Array>();
/** 出厂（擦除后）的内容：FFh */
const ERASED = 0xff;
export const AT24C02_SIZE = 256;
/** 页大小：8 字节（手册；页写低位回绕） */
export const AT24C02_PAGE = 8;
/** 写周期 tWR：5ms（手册 max 值） */
export const AT24C02_TWR_MS = 5;

/** 清空某个元件编号的缓存（测试用） */
export function at24c02Forget(partId: string): void {
  STORE.delete(partId);
}

// ───────────────────────── 运行模型 ─────────────────────────

export class At24c02Device extends BaseDevice {
  override readonly isSequential = true; // I2C 状态机按沿走：不走签名去重
  private mem = new Uint8Array(AT24C02_SIZE).fill(ERASED);
  /** 单元地址指针（读写共用；读一个字节自动 +1，手册的“地址计数器”） */
  private ptr = 0;
  private gotWordAddr = false;
  private wroteAny = false;
  /** 写周期进行中（到这个机器周期为止不应答） */
  private busyUntil: number | null = null;
  private powered = true;
  private readonly bus: I2cSlave;

  constructor(part: PartInst) {
    super(part);
    const saved = STORE.get(part.id);
    if (saved && saved.length === AT24C02_SIZE) this.mem.set(saved);
    this.bus = new I2cSlave(this.makeHooks(), (pin) => this.host.logic(pin));
  }

  private makeHooks(): I2cSlaveHooks {
    return {
      addrMatch: (addr7) => {
        if (!this.powered) return false;
        if (this.busyUntil !== null) return false; // 写周期内不应答：应答轮询探测的就是这个
        return addr7 === ((0b1010 << 3) | this.addrPins());
      },
      onWriteByte: (b) => {
        if (!this.gotWordAddr) {
          // 写方向的第一个字节是单元地址
          this.ptr = b & 0xff;
          this.gotWordAddr = true;
          return true; // 写保护时单元地址照常应答（手册）
        }
        if (this.wpActive()) return false; // 写保护：数据字节不应答、内容不变（手册）
        this.mem[this.ptr] = b;
        STORE.set(this.part.id, this.mem);
        this.wroteAny = true;
        // 页写：一页之内回绕（高 5 位不动，低 3 位进位）
        this.ptr = (this.ptr & ~(AT24C02_PAGE - 1)) | ((this.ptr + 1) & (AT24C02_PAGE - 1));
        return true;
      },
      onReadByte: () => {
        const v = this.mem[this.ptr];
        this.ptr = (this.ptr + 1) & 0xff; // 连续读：FFh 回绕到 00h（手册）
        return v;
      },
      onMasterAck: () => {},
      onStart: () => {
        this.gotWordAddr = false;
        this.wroteAny = false;
      },
      onStop: () => {
        if (this.wroteAny) {
          // 自定时写周期：从 STOP 起算 5ms，期间不应答
          this.busyUntil = this.host.now + this.twrCycles();
        }
        this.gotWordAddr = false;
        this.wroteAny = false;
      },
    };
  }

  /** 三个地址脚现在的电平（悬空按 0 算；真板上三根脚都有明确的接法） */
  private addrPins(): number {
    const bit = (p: string): number => (this.host.logic(p) === 1 ? 1 : 0);
    return (bit('a2') << 2) | (bit('a1') << 1) | bit('a0');
  }

  /** 当前接法下的 7 位器件地址（1010 A2 A1 A0） */
  addr7(): number {
    return (0b1010 << 3) | this.addrPins();
  }

  private wpActive(): boolean {
    return this.host.logic('wp') === 1;
  }

  private twrCycles(): number {
    return Math.max(1, Math.round((AT24C02_TWR_MS * 1e-3 * this.host.clockHz) / 12));
  }

  override reset(): void {
    // 断电不丢：内容不动（重跑程序、重新开始仿真，上次存的数都还在）
    this.ptr = 0;
    this.gotWordAddr = false;
    this.wroteAny = false;
    this.busyUntil = null;
    this.bus.reset();
  }

  override sync(): boolean {
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    return this.bus.sync();
  }

  override tick(): boolean {
    // 写周期结束在电气上没变化（不该应答 → 该应答要等下一条地址试探来触发），不用重解
    if (this.busyUntil !== null && this.host.now >= this.busyUntil) this.busyUntil = null;
    return false;
  }

  override nextEvent(): number {
    return this.busyUntil ?? Number.POSITIVE_INFINITY;
  }

  override control(name: string, value: unknown): boolean {
    if (name !== 'clear' || value !== true) return false;
    this.mem.fill(ERASED);
    STORE.set(this.part.id, this.mem);
    return true;
  }

  override stamp(s: StampSink): void {
    const sda = this.host.node('sda');
    if (this.bus.drivingLow) {
      s.g(sda, 0, 1 / 50); // 应答 / 送 0 位：推低
    } else {
      s.g(sda, 0, 1e-9); // 从机不说话时高阻，电平交给电路里的 10kΩ 上拉
    }
    // 其余脚都是高阻输入
    for (const p of ['scl', 'a0', 'a1', 'a2', 'wp']) s.g(this.host.node(p), 0, 1e-7);
  }

  override pinCurrent(pin: string): number {
    if (pin !== 'sda' || !this.bus.drivingLow) return 0;
    const v = this.host.v('sda');
    return Number.isFinite(v) ? -v * 0.02 * 1000 : 0; // mA，拉低 = 电流流入元件
  }

  override view(): unknown {
    return {
      addrHex: `0x${this.addr7().toString(16).toUpperCase().padStart(2, '0')}`,
      writeAddrHex: `0x${(this.addr7() << 1).toString(16).toUpperCase().padStart(2, '0')}`,
      wp: this.wpActive(),
      writing: this.busyUntil !== null,
      pointer: this.ptr,
      memDump: Array.from(this.mem.slice(0, 32)),
    };
  }

  override collectIssues(out: CircuitIssue[]): void {
    this.powered = this.host.anchored('vcc') && this.host.anchored('gnd');
    if (!this.powered) {
      out.push({
        partId: this.part.id,
        severity: 'error',
        message: `AT24C02（${this.part.label ?? this.part.id}）没接电源：VCC 接 5V、GND 接地，不然它不应答`,
      });
    }
  }
}

// ───────────────────────── 元件定义（DIP-8 画法） ─────────────────────────

/** 左列 y（脚 1~4：A0 A1 A2 GND）、右列 y（脚 8~5：VCC WP SCL SDA） */
const Y8 = [12, 31, 50, 69];

const at24c02Svg = (): string => {
  let s = rectFill(14, 4, 72, 74, '#23252a', 'rx="3"');
  // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
  s += `<path d="M45 4 A5 5 0 0 0 55 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
  s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
  s += mono(50, 26, 'AT24C02', 10, '#d6dae0');
  s += text(50, 37, '256 字节 E²PROM', 7, '#8a8f96');
  s += text(50, 46, 'I2C 总线', 7, '#8a8f96');
  const left = [
    { y: Y8[0], t: 'A0' },
    { y: Y8[1], t: 'A1' },
    { y: Y8[2], t: 'A2' },
    { y: Y8[3], t: 'GND' },
  ];
  const right = [
    { y: Y8[0], t: 'VCC' },
    { y: Y8[1], t: 'WP' },
    { y: Y8[2], t: 'SCL' },
    { y: Y8[3], t: 'SDA' },
  ];
  for (const l of left) {
    s += stub(0, l.y, 14, l.y);
    s += mono(19, l.y + 2.8, l.t, 7, '#c9ccd2', 'start');
  }
  for (const l of right) {
    s += stub(86, l.y, 100, l.y);
    s += mono(81, l.y + 2.8, l.t, 7, '#c9ccd2', 'end');
  }
  // 「清空」小钮（本体外挂的脚垫）：点一下把内容恢复成出厂的 FFh
  s += rectFill(34, 80, 32, 14, '#3a3f46', 'rx="2" stroke="#8a8f96" stroke-width="0.8"');
  s += text(50, 89.5, '清空', 6.5, '#d6dae0');
  s += pins([...left.map((l) => ({ x: 0, y: l.y })), ...right.map((l) => ({ x: 100, y: l.y }))]);
  return s;
};

const at24c02Def: PartDef = {
  type: 'at24c02',
  name: 'AT24C02 存储器（I2C）',
  category: 'sense',
  description:
    '256 字节的 I2C 存储芯片，断电不丢。SCL/SDA 各接一只 10kΩ 上拉；器件地址由 A0~A2 三个脚的电平定（全接地时写地址 0xA0）。WP 接高电平时写不进去',
  refPrefix: 'AT',
  size: { w: 100, h: 96 },
  pins: [
    { name: 'a0', x: 0, y: Y8[0], kind: 'input', label: 'A0', description: '地址脚 0（接地 = 0）' },
    { name: 'a1', x: 0, y: Y8[1], kind: 'input', label: 'A1', description: '地址脚 1（接地 = 0）' },
    { name: 'a2', x: 0, y: Y8[2], kind: 'input', label: 'A2', description: '地址脚 2（接 VCC = 1）' },
    { name: 'gnd', x: 0, y: Y8[3], kind: 'power', label: 'GND', description: '地' },
    { name: 'vcc', x: 100, y: Y8[0], kind: 'power', label: 'VCC', description: '5V 电源' },
    { name: 'wp', x: 100, y: Y8[1], kind: 'input', label: 'WP', description: '写保护（接地 = 可以写；接 VCC = 只能读）' },
    { name: 'scl', x: 100, y: Y8[2], kind: 'io', label: 'SCL', description: 'I2C 时钟（要 10kΩ 上拉）' },
    { name: 'sda', x: 100, y: Y8[3], kind: 'io', label: 'SDA', description: 'I2C 数据（要 10kΩ 上拉）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: at24c02Svg,
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as { addrHex?: string; wp?: boolean; writing?: boolean };
    let out = '';
    if (st.addrHex) out += mono(50, 55, `器件地址 ${st.addrHex}`, 6.5, SILK);
    if (st.writing) out += text(50, 64, '写盘中…', 6.5, '#6fd66f');
    else if (st.wp) out += text(50, 64, '写保护', 6.5, '#ffb14e');
    return out;
  },
  hitAreas: (_part: PartInst, _state: unknown) => [
    { control: 'clear', x: 30, y: 78, w: 40, h: 18, action: 'press', label: '清空：内容恢复成出厂的 FF' },
  ],
};

export const AT24C02_PARTS: ExtraPart[] = [{ def: at24c02Def, create: (part) => new At24c02Device(part) }];
