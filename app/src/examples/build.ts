/**
 * 例程电路的搭法小工具：按元件库里引脚的实际坐标来摆元件、连线。
 * 这样元件外观以后微调，例程也不会错位。
 */
import type { CircuitDoc, PartDef, PartInst, PinRef, Wire } from '@sncc/circuit';
import { JUNCTION_TYPE, PART_DEFS, junctionDef } from '@sncc/circuit';

export class CircuitBuilder {
  parts: PartInst[] = [];
  wires: Wire[] = [];
  private n = 0;

  private id(prefix: string): string {
    // 已经在用的编号跳过去。拿着现成的电路往上加东西时（chip-24c02.ts 的 withS17），计数从 1 重新数会撞号——
    // 「AT24C02 存设定值」的两根线就撞过 w4（元件号当时手改了，线号漏了）：运行时挪元件外围从头来、按线号选中会串。
    const used = new Set([...this.parts, ...this.wires].map((x) => x.id));
    do {
      this.n += 1;
    } while (used.has(`${prefix}${this.n}`));
    return `${prefix}${this.n}`;
  }

  def(type: string): PartDef {
    // 接线点不在元件总表里（它是隐形元件），单独认
    const d = PART_DEFS[type] ?? (type === JUNCTION_TYPE ? junctionDef : undefined);
    if (!d) throw new Error(`元件库里没有 ${type}`);
    return d;
  }

  /** 放一个接线点（三根线碰头的地方，比如教材板上的「节点 Dx」）。它不在元件库里，所以不走 add */
  junction(x: number, y: number): PartInst {
    const inst: PartInst = { id: this.id('j'), type: JUNCTION_TYPE, x: Math.round(x), y: Math.round(y), props: {} };
    this.parts.push(inst);
    return inst;
  }

  pin(inst: PartInst, pin: string): { x: number; y: number } {
    const p = this.def(inst.type).pins.find((x) => x.name === pin);
    if (!p) throw new Error(`${inst.type} 没有引脚 ${pin}`);
    return { x: inst.x + p.x, y: inst.y + p.y };
  }

  /** 在指定坐标放一个元件（坐标是元件左上角） */
  add(type: string, x: number, y: number, props?: Record<string, string | number | boolean>, label?: string): PartInst {
    const def = this.def(type);
    const inst: PartInst = { id: this.id('p'), type, x: Math.round(x), y: Math.round(y), props: { ...def.defaultProps, ...(props ?? {}) } };
    if (label) inst.label = label;
    this.parts.push(inst);
    return inst;
  }

  /** 放一个元件，并让它的某个引脚正好落在 (x, y) 上 */
  place(type: string, pin: string, x: number, y: number, props?: Record<string, string | number | boolean>, label?: string): PartInst {
    const p = this.def(type).pins.find((q) => q.name === pin);
    if (!p) throw new Error(`${type} 没有引脚 ${pin}`);
    return this.add(type, x - p.x, y - p.y, props, label);
  }

  wire(a: PartInst, aPin: string, b: PartInst, bPin: string): void {
    const ref = (part: PartInst, pin: string): PinRef => ({ part: part.id, pin });
    this.wires.push({ id: this.id('w'), a: ref(a, aPin), b: ref(b, bPin) });
  }

  /** 连一根线，并让它依次经过指定的拐点（画布坐标）。不指定拐点的线由界面自动走线 */
  wireVia(a: PartInst, aPin: string, b: PartInst, bPin: string, via: Array<[number, number]>): void {
    const ref = (part: PartInst, pin: string): PinRef => ({ part: part.id, pin });
    this.wires.push({ id: this.id('w'), a: ref(a, aPin), b: ref(b, bPin), via });
  }

  /**
   * 两列引脚之间成排连线：from 的第 i 个接到 to 的第 i 个，自动排出互不交叉的走线。
   * 适合“一列引脚 → 另一列引脚”的扇形（比如单片机 P0 口 → 数码管的 8 个段脚）。
   * 要求两列各自的 y 同向递增（上面对上面）。走法：横着出去 → 拐弯 → 横着进目标；
   * 往下走的线越靠上拐得越晚，往上的线越靠下拐得越晚（拐点都靠近 to 那一侧），同一组里就不会交叉。
   * lead：拐点离 from 那一侧至少留多少像素（中间还要放别的元件时用得上）。
   */
  fan(from: Array<{ part: PartInst; pin: string }>, to: Array<{ part: PartInst; pin: string }>, lead = 0): void {
    if (from.length !== to.length) throw new Error('fan：两边的引脚个数不一样');
    const n = from.length;
    if (n === 0) return;
    const F = from.map((x) => this.pin(x.part, x.pin));
    const T = to.map((x) => this.pin(x.part, x.pin));
    const fx = F.reduce((s, p) => s + p.x, 0) / n;
    const tx = T.reduce((s, p) => s + p.x, 0) / n;
    const dir = tx >= fx ? 1 : -1;
    const span = Math.abs(tx - fx);
    const margin = Math.min(14, span / 4);
    const step = Math.max(3, Math.min(9, (span - 2 * margin - lead) / (n + 1)));
    // 同方向的线按“从上到下”的次序编号
    const downRank = new Array(n).fill(0);
    const upRank = new Array(n).fill(0);
    let d = 0;
    let u = 0;
    for (let i = 0; i < n; i++) {
      if (T[i].y > F[i].y + 0.5) downRank[i] = d++;
      else if (T[i].y < F[i].y - 0.5) upRank[i] = u++;
    }
    for (let i = 0; i < n; i++) {
      const dy = T[i].y - F[i].y;
      if (Math.abs(dy) < 0.5) {
        this.wire(from[i].part, from[i].pin, to[i].part, to[i].pin);
        continue;
      }
      // 距 from 那一侧多远拐弯（沿 dir 方向量）
      let dist: number;
      if (dy > 0) dist = span - margin - lead / 2 - downRank[i] * step;
      else dist = margin + lead / 2 + upRank[i] * step;
      dist = Math.max(margin, Math.min(span - margin, dist));
      const jx = F[i].x + dir * dist;
      this.wireVia(from[i].part, from[i].pin, to[i].part, to[i].pin, [
        [jx, F[i].y],
        [jx, T[i].y],
      ]);
    }
  }

  /** 电源符号：引脚落在 (x, y) */
  vccAt(x: number, y: number): PartInst {
    return this.place('vcc', 'vcc', x, y);
  }

  /** 地符号：引脚落在 (x, y) */
  gndAt(x: number, y: number): PartInst {
    return this.place('gnd', 'gnd', x, y);
  }

  /**
   * 一盏“低电平点亮”的灯：VCC → 电阻 → LED → (kx, ky)。
   * (kx, ky) 是 LED 负极脚的位置，等会儿用线接到单片机的口线上。
   * 摆法：电阻在 LED 正极的左边、比正极高 10；电源符号在电阻的左上方。
   * 每个元件周围都有一圈看不见的“可点范围”（整个外框），线要是从外框里面穿，去点线十有八九点中元件。
   * 所以这里让线都从外框外面走、只在引脚那儿碰一下（12-16 逐点量过）：
   *  - 灯和灯之间只有一小段空隙：电阻 → 灯的线在这段空隙里横着过去（比正极高 10），再竖着落进引脚。
   *    从更高处横着过来会从上一盏灯的外框里穿过去。多盏灯上下排时行距至少 84（灯高 64 + 空隙 20）
   *  - 电源符号的引脚在它外框的底边上：线从引脚竖着往下走，再横着进电阻的左脚
   *  - 不能摆在 LED 右上方：多盏灯排成一列时，下一行的电阻正好压在上一行 LED 的下半截上
   * 电源符号最左到 kx - 160，所以 kx 至少取 170（画布左边留 10）。
   */
  ledToVcc(kx: number, ky: number, color = 'red', resistance = 470): PartInst {
    const led = this.place('led', 'k', kx, ky, { color });
    const a = this.pin(led, 'a');
    const r = this.place('resistor', 'b', kx - 30, a.y - 10, { resistance });
    const ra = this.pin(r, 'a');
    this.wireVia(this.vccAt(ra.x - 30, ra.y - 30), 'vcc', r, 'a', [[ra.x - 30, ra.y]]);
    this.wireVia(r, 'b', led, 'a', [[kx, a.y - 10]]);
    return led;
  }

  doc(): CircuitDoc {
    return { version: 1, parts: this.parts, wires: this.wires };
  }
}
