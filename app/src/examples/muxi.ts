/**
 * 木西 MX-MCS51-JCB V1.0 教学板的公共电路模块：单片机 + 8 路驱动 + 8 个灯 + 拨码开关。
 * 接线照 work\BOARD\muxi-spec.md 第一节（主会话已对原图核对）：
 *  - 8 路驱动：P1.x → NPN 基极（Q201~Q208，集电极接 VCC，射极跟随器）→ 10kΩ（R201~R208）→ 节点 Dx。
 *    R201 / Q201 / D201 是 P1.0 那一路，依次类推。
 *  - 8 个灯：D201~D208 的正极接各自的 Dx，负极汇成一条线 → 拨码开关 SW1 → GND。给 1 亮。
 *    拨码开关是灯回路的总开关；元件库里只有 4 位的 dip4，用它的第 1 位。
 *  - 数码管的段、点阵的行接在同一个 Dx 上（别的例程从 taps 引出去）。
 *
 * 摆法约定（2026-12-17 晚定稿，别的模块和例程要依赖；坐标都是世界像素）：
 *  - 单片机 U1 在 (1080, 400)：左边缘 P1.0~P1.7 在 y 420~560、P3.0~P3.7 在 y 580~720；
 *    右边缘 P0 在 y 420~560、P2 在 y 580~720。
 *  - 驱动 + 灯占 x 14~908、y 30~500，左右两列、每列四行（行顶 y = 90 / 198 / 306 / 414，行距 108）。
 *    左列（灯在 x=28）从上到下是第 1~4 路（P1.0~P1.3）；右列（灯在 x=542）从上到下是第 5~8 路（P1.4~P1.7）。
 *    （行序是拿走线体检量出来的：左列只有「上到下 = 第 1~4 路」时，4 根基极线彼此不交叉。）
 *  - 每一路从左到右：灯（横放，负极在左）—50—接线点—50—电阻—14—三极管（转 90°：基极朝上、
 *    集电极右下、发射极左下）—电源符号。接线点就是「节点 Dx」：灯的正极、电阻的 a 脚、往外引的线
 *    三方在这里碰头（taps 给的就是它），线从它正下方竖直走出去，不和灯—电阻那段横线重叠。
 *  - 拨码开关 SW1 在左下角 (64, 536)，引脚 1 在 (64, 546)，接地符号在 (194, 566)。
 *    两列灯的负极：左列汇到 x=14、右列汇到 x=528，右列那根沿 y=526 往左并进左列那根（接线点在 (14, 526)）。
 *  - 竖车道（给别的例程往外接线用；平行线之间至少隔 12，不然点不准）：
 *      x 410~446  左列基极线往上走（y 82 → 30~66，只在上面这一段；第 1 路 410 … 第 4 路 446）
 *      x 462~498  第 1~4 路的输出往下走（第 4 路 462 … 第 1 路 498）
 *      x 528      右列灯的负极总线（y 122 → 526）
 *      x 924~960  第 5~8 路的输出往下走（第 8 路 924 … 第 5 路 960）
 *      x 976~1012 右列基极线（y 82~406 → 500~560；第 8 路 976 … 第 5 路 1012）
 *      x 1028~1064 左列基极线（从上方 y 30~66 → 420~480；第 4 路 1028 … 第 1 路 1064）
 *      y 30~66    左列基极线的横向通道（第 1 路 30 … 第 4 路 66）
 *  - 第 1~4 路的输出线：从接线点往下（到 y = 行顶 + 84）往右进 x 462~498 往下；
 *    第 5~8 路：从接线点往下（到 y = 行顶 + 84）往右进 x 924~960 往下。
 *  - 显示器件（数码管 / 点阵）正着放在 (512, 620) / (512, 640)：段、行引脚在元件上沿（y = 620 / 640，
 *    x 522~592），位、列引脚在下沿。muxiTapsToTop / muxiP0ToBottom 负责接到它。
 *  - x 14~460、y 580~780 留给按键 / 蜂鸣器（muxi-io.ts；只有不带显示器件的例程才用这块）。
 *  - 导线只连它两端的引脚，交叉不相连。不带显示器件的例程一处交叉都没有（走线体检量的）。
 *    带显示器件时有躲不开的交叉，按线对数：左列基极竖道 × 上面各行的输出横线 6、右列基极横线 ×
    上面各行的输出竖道 6、负极汇流线（y=526 那一横）× 第 1~4 路的输出竖道 4、左列 4 根输出线彼此 6、
    右列 4 根输出线彼此 6 —— 共 28 对（2026-12-18 显示器件改正放后量的；数码管、点阵都一样：
    位选线 d4~d1 从左到右正好顺接 P0.0~P0.3，点阵列 c1~c8 顺接 P0.0~P0.7，都不添交叉）。
    要再少就得把两列的行序、显示器件的位置整个重排，这次没做。
 */
import type { PartInst } from '@sncc/circuit';
import { CircuitBuilder } from './build';
import { mcu } from './shared';
import { PART_DEFS } from '@sncc/circuit';
import { pinPosition } from '../circuitUtil';

export const MUXI = { mcuX: 1080, mcuY: 400 } as const;

/** 「节点 Dx」上的接线点（taps[i] 的下标 = P1 的位号）。别人用 b.wireVia(taps[i].part, taps[i].pin, …) 往外接 */
export interface MuxiTap {
  part: PartInst;
  pin: string;
}

export function muxiMcu(b: CircuitBuilder): PartInst {
  return mcu(b, MUXI.mcuX, MUXI.mcuY);
}

/** 第 k 行（k = 0~3，从上往下）的行顶 y */
const rowY = (k: number): number => 90 + 108 * k;
/** 两列的灯左上角 x */
const COL_X = [28, 542] as const;

/** 一路在左列还是右列、在第几行：两列都是第 k 行 = 这一组里的第 k 路（左列第 1~4 路、右列第 5~8 路，从上到下） */
const placeOf = (bit: number): { col: 0 | 1; k: number } => (bit < 4 ? { col: 0, k: bit } : { col: 1, k: bit - 4 });
/** 反过来：某一列某一行是第几路 */
const bitAt = (col: 0 | 1, k: number): number => (col === 0 ? k : 4 + k);

/**
 * 一路驱动 + 灯：三极管基极朝上、集电极右下（接电源符号）、发射极左下（接电阻 b 脚），
 * 电阻 a 脚 —50px— 接线点 —50px— 灯的正极，灯的负极在左（留给汇流线）。
 * x 是灯的左上角，y 是行顶。返回 { led, r, q, j }；这一路接哪个 P1 脚、线怎么走由调用者定。
 */
function channel(b: CircuitBuilder, bit: number, x: number, y: number): { led: PartInst; r: PartInst; q: PartInst; j: PartInst } {
  const n = 201 + bit;
  const led = b.add('led', x, y + 12, { color: 'red' }, `D${n}`);
  led.rot = 1; // 横过来：负极 (x, y+32)、正极 (x+64, y+32)
  const j = b.junction(x + 114, y + 32); // 节点 Dx：灯的正极、电阻的 a 脚、往外引的线在这里碰头
  const r = b.add('resistor', x + 164, y + 12, { resistance: 10000 }, `R${n}`); // a (x+164, y+32)、b (x+244, y+32)
  const q = b.add('npn', x + 258, y, { beta: 100 }, `Q${n}`);
  q.rot = 1; // 基极 (x+290, y)、集电极 (x+312, y+50)、发射极 (x+268, y+50)
  const vcc = b.vccAt(x + 346, y + 50); // 符号外框 x+326 ~ x+366，脚在外框底边
  // 集电极 → 电源：先出来一点、往下绕到符号下面、从下面上去进脚（贴着符号底边走整段点不到）
  b.wireVia(q, 'c', vcc, 'vcc', [
    [x + 326, y + 50],
    [x + 326, y + 70],
    [x + 346, y + 70],
  ]);
  // 发射极在电阻 b 脚的右下方：往左出来、抬到 b 脚的高度、进脚
  b.wireVia(q, 'e', r, 'b', [
    [x + 254, y + 50],
    [x + 254, y + 32],
  ]);
  // 节点 Dx：灯的正极 — 接线点 — 电阻 a 脚
  b.wire(led, 'a', j, 'pin');
  b.wire(j, 'pin', r, 'a');
  return { led, r, q, j };
}

/** 第 bit 路的接线点往下走出去以后，应该进哪条竖道 */
export function muxiTapLane(bit: number): number {
  const { col, k } = placeOf(bit);
  return col === 0 ? 462 + 12 * (3 - k) : 924 + 12 * (3 - k);
}

/**
 * 单片机 + 8 路驱动 + 8 个灯 + 拨码开关 SW1。
 *  - leds[i] / taps[i] 的下标 = P1 的位号（0~7）。
 *  - dipOn（默认 true）= SW1 第 1 位上电时是合上的；学生点一下就断开，8 个灯一起灭。
 */
export function muxiLedChain(
  b: CircuitBuilder,
  u: PartInst,
  opts?: { dipOn?: boolean },
): { leds: PartInst[]; taps: MuxiTap[]; dip: PartInst } {
  const rows: Array<{ led: PartInst; r: PartInst; q: PartInst; j: PartInst }> = [];
  for (let bit = 0; bit < 8; bit++) {
    const { col, k } = placeOf(bit);
    rows.push(channel(b, bit, COL_X[col], rowY(k)));
  }

  // 基极 → 单片机
  for (let bit = 0; bit < 8; bit++) {
    const { q } = rows[bit];
    const { col, k } = placeOf(bit);
    const y = rowY(k);
    const py = u.y + 20 + 20 * bit; // P1.bit 的 y
    if (col === 0) {
      // 左列：基极线往上出来 → 两列之间的竖道往上 → 这块上方的横通道往右 → 走廊的竖道往下 → P1.bit。
      // 行越靠下：竖道越靠右、横通道越靠下、走廊竖道越靠左（外套着内，四根线互不交叉）
      b.wireVia(q, 'b', u, `P1${bit}`, [
        [q.x + 32, y - 8],
        [410 + 12 * k, y - 8],
        [410 + 12 * k, 30 + 12 * k],
        [1064 - 12 * k, 30 + 12 * k],
        [1064 - 12 * k, py],
      ]);
    } else {
      // 右列：基极线往上出来一点 → 往右进走廊的竖道往下 → P1.bit
      //（行越靠上竖道越靠右、接的 P1 脚也越靠下；和左边那四根、彼此之间都不交叉）
      b.wireVia(q, 'b', u, `P1${bit}`, [
        [q.x + 32, y - 8],
        [1012 - 12 * k, y - 8],
        [1012 - 12 * k, py],
      ]);
    }
  }

  // 拨码开关 SW1：第 1 位（引脚 1 和 5）是灯回路的总开关。
  // 它的引脚 5 到地符号那根线从上面绕一下进脚：地符号的脚在它外框的上沿，贴着边横着走整段点不到
  const dip = b.add('dip4', 64, 536, opts?.dipOn === false ? undefined : { on: '1' }, 'SW1'); // 引脚 1 在 (64, 546)
  const gnd = b.gndAt(194, 566);
  b.wireVia(dip, '5', gnd, 'gnd', [[194, 546]]);

  // 灯的负极：左列汇到 x=14 的竖线，右列汇到 x=528 的竖线；两根竖线都接到左下角的接线点上，再进 SW1 的引脚 1
  const sw = b.junction(14, 526);
  for (let k = 0; k < 3; k++) {
    const y = rowY(k) + 32;
    b.wireVia(rows[bitAt(0, k)].led, 'k', rows[bitAt(0, k + 1)].led, 'k', [[14, y], [14, y + 108]]);
    b.wireVia(rows[bitAt(1, k)].led, 'k', rows[bitAt(1, k + 1)].led, 'k', [[528, y], [528, y + 108]]);
  }
  const lastY = rowY(3) + 32;
  b.wireVia(rows[bitAt(0, 3)].led, 'k', sw, 'pin', [[14, lastY]]); // 两列各自最下面那一行的灯
  b.wireVia(rows[bitAt(1, 3)].led, 'k', sw, 'pin', [[528, lastY], [528, 526]]);
  b.wireVia(sw, 'pin', dip, '1', [[14, 546]]);

  return {
    leds: rows.map((x) => x.led),
    taps: rows.map((x) => ({ part: x.j, pin: 'pin' })),
    dip,
  };
}

/** 显示器件的上沿引脚（段 / 行）该接到第几路：数码管 a~dp、点阵 r1~r8 都是下标 = 位号 */
const pinPos = (part: PartInst, pin: string): { x: number; y: number } => {
  const p = pinPosition(part, PART_DEFS[part.type], pin);
  if (!p) throw new Error(`元件 ${part.label} 上没有引脚 ${pin}`);
  return p;
};

/**
 * 把 8 路输出接到一个显示器件的上沿引脚（数码管的段、点阵的行，正着放朝上）。
 * pins[i] = 第 i 路（P1.i）接的引脚名；这 8 个引脚必须在同一条水平线上、从左到右按 i 排。
 * 第 1~4 路从左边的竖道过来、第 5~8 路从走廊过来，各自在器件上方拐弯进脚（两组互不交叉）。
 */
export function muxiTapsToTop(b: CircuitBuilder, taps: MuxiTap[], part: PartInst, pins: readonly string[]): void {
  const p0 = pinPos(part, pins[0]);
  const T = p0.y; // 上沿引脚的高度
  for (let bit = 0; bit < 8; bit++) {
    const { col, k } = placeOf(bit);
    const lane = muxiTapLane(bit);
    const target = pinPos(part, pins[bit]);
    // 第 1~4 路：最靠上的一行（第 4 路，车道最靠右）在最上面拐弯；第 5~8 路反过来
    const turn = col === 0 ? T - 48 + 12 * k : T - 12 - 12 * k;
    const jx = taps[bit].part.x;
    b.wireVia(taps[bit].part, taps[bit].pin, part, pins[bit], [
      [jx, rowY(k) + 84],
      [lane, rowY(k) + 84],
      [lane, turn],
      [target.x, turn],
    ]);
  }
}

/**
 * 把 P0 接到一个显示器件的下沿引脚（数码管的位选、点阵的列，正着放朝下）。
 * pins[i] = P0.i 接的引脚名，要求这几个引脚在器件下沿从左到右的次序正好等于 pins 的次序：
 * 数码管下沿从左到右是 d4~d1（2026-12-18 元件定义改的），正好对应 P0.0~P0.3，所以传 ['d4','d3','d2','d1']
 * 一对交叉都没有；点阵 c1~c8 从左到右对应 P0.0~P0.7，传 ['c1'~'c8']（实测如此，2026-12-17 X3 核过）。
 * 线从单片机右边出来、绕到它下面一排横道往左、再往上进脚。
 * 横道默认占 y 812 起、每根隔 12，所以单片机下沿和显示器件下沿都要在 y 800 以内。
 * opts.laneX0 / laneY0 = 竖道块最左边一根的 x、横道最上面一根的 y（不传 = 1232 / 812）：
 * 例程还要从单片机右边引别的线（比如 P2 接矩阵键盘）时，把它们挪开，把 x 1232~1316 / y 750~850 让出来。
 */
export function muxiP0ToBottom(
  b: CircuitBuilder,
  u: PartInst,
  part: PartInst,
  pins: readonly string[],
  opts?: { laneX0?: number; laneY0?: number },
): void {
  const n = pins.length;
  const x0 = opts?.laneX0 ?? u.x + 152;
  const y0 = opts?.laneY0 ?? 812;
  for (let i = 0; i < n; i++) {
    const mcuPin = pinPos(u, `P0${i}`);
    const target = pinPos(part, pins[i]);
    const xLane = x0 + 12 * (n - 1 - i); // P0.0 最靠右、P0.n-1 最靠左
    const yLane = y0 + 12 * (n - 1 - i); // P0.0 最靠下、P0.n-1 最靠上（外套着内）
    b.wireVia(u, `P0${i}`, part, pins[i], [
      [xLane, mcuPin.y],
      [xLane, yLane],
      [target.x, yLane],
    ]);
  }
}
