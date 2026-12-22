/**
 * 电路找茬的题库：12 关，入门 4 → 进阶 5 → 挑战 3，按数组顺序玩。
 *
 * 每道题都有「有毛病的电路」和「修好的电路」两张图，引擎把两张各真跑一遍：
 * app/tests/spot-fault.test.ts 证明毛病版目标不成立、修好版成立；面板上画的亮 / 灭 / 响也是引擎跑出来的结果。
 * 毛病都是现实里学生真会犯的接法错误。有两类经典毛病在这套引擎里测不出差别，没有硬编进来：
 *  - 「有源蜂鸣器正负接反」：引擎按 |两端电压| 判响不响，接反照样响（BuzzerActiveDevice）；
 *  - 「直流电机没驱动直接接引脚」：电机是高阻输入模型，直接接引脚引擎里照样转（DcMotorDevice）。
 * 「按键没上拉」也没做：STC89C52 准双向口内部自带 10kΩ 上拉（McuDevice），松开按键本来就能读到 1，
 * 引擎和真机都对——所以进阶档放的是「按键另一头接错位置」。
 */
import type { CircuitDoc, PartStateMap } from '@sncc/circuit';
import { CircuitBuilder } from '../../examples/build';
import { BASIC_EXAMPLES } from '../../examples/basic';

// ───────────────────────── 类型 ─────────────────────────

export type SpotTier = 'basic' | 'mid' | 'hard';

export const TIER_NAME: Record<SpotTier, string> = { basic: '入门', mid: '进阶', hard: '挑战' };

export interface SfFix {
  ok: boolean;
  text: string;
}

/** 「跑完之后看什么」：面板按它显示现象，测试按它断言 */
export interface SpotGoal {
  kind: 'led' | 'buzzer' | 'seg1' | 'seg4' | 'pin' | 'serial' | 'blink';
  /** led / buzzer / seg1 / seg4 / blink：看哪个元件；pin：看哪片单片机 */
  part?: string;
  /** pin：看哪个引脚（如 'P32'） */
  pin?: string;
}

export interface SpotQuestion {
  /** 题目编号（进度存档里记它） */
  id: string;
  tier: SpotTier;
  /** 关卡名（4~10 个字） */
  title: string;
  /** 给学生看：这是什么电路、现在什么毛病 */
  scene: string;
  /** 修成什么样算过 */
  goalText: string;
  /** 代码题给学生看的程序（有毛病的版本；纯电路题没有） */
  code?: string;
  /** 修好后的程序（选对修法后展示；和 code 一样时面板只提示“程序没问题”） */
  fixedCode?: string;
  /** 病根：点这些编号（元件用元件 id，线用线 id）算找着 */
  targetIds: string[];
  /** 可点的干扰项：点这些扣 10 秒 */
  decoyIds: string[];
  /** 修法（2~3 个，恰好一个 ok） */
  fixes: SfFix[];
  /** 选对之后的一两句讲解：为什么会这样、现实里怎么排查 */
  explain: string;
  broken: CircuitDoc;
  fixed: CircuitDoc;
  /** 纯电路题的跑法：跑多少毫秒、开局按着什么 */
  run?: { ms?: number; controls?: Array<{ part: string; control: string; value: unknown }> };
  /** 代码题的跑法：跑多少毫秒、多久采一次“亮没亮” */
  codeRun?: { ms: number; sampleMs?: number };
  goal: SpotGoal;
}

/** 给跑完的结果，回一句学生看得懂的现象（面板和讲解共用） */
export function phenomenonOf(q: SpotQuestion, o: { states: PartStateMap; serial: string; transitions?: number }): string {
  const viewOf = (id?: string): Record<string, unknown> => ((id && o.states[id] ? o.states[id].view : undefined) ?? {}) as Record<string, unknown>;
  switch (q.goal.kind) {
    case 'led': {
      const v = viewOf(q.goal.part) as { on?: boolean; burnt?: boolean; current?: number };
      if (v.burnt) return '灯烧了（电流太大，这次仿真里不会再亮）';
      if (v.on) return `灯亮着（约 ${v.current ?? 0}mA）`;
      return '灯不亮';
    }
    case 'buzzer': {
      const v = viewOf(q.goal.part) as { on?: boolean; frequency?: number };
      return v.on ? `响了（${Math.round(v.frequency ?? 0)}Hz）` : '不响';
    }
    case 'seg1': {
      const v = viewOf(q.goal.part) as { segments?: boolean[] };
      const n = (v.segments ?? []).filter(Boolean).length;
      return n > 0 ? `亮了 ${n} 段` : '一段都不亮';
    }
    case 'seg4': {
      const v = viewOf(q.goal.part) as { digitSegments?: boolean[][] };
      const total = (v.digitSegments ?? []).reduce((s, segs) => s + (segs?.filter(Boolean).length ?? 0), 0);
      return total > 0 ? `点亮的段一共 ${total} 段` : '四位全黑';
    }
    case 'pin': {
      const st = q.goal.part && q.goal.pin ? o.states[q.goal.part]?.pins?.[q.goal.pin] : undefined;
      if (!st) return '没量到这个引脚';
      if (st.logic === 'Z') return `${q.goal.pin} 悬空（读到的值说不准）`;
      return `${q.goal.pin} = ${st.logic}（约 ${st.voltage.toFixed(1)}V）`;
    }
    case 'serial': {
      const n = [...o.serial].length;
      return n > 0 ? `串口收到了 ${n} 个字节` : '串口一个字节都没收到';
    }
    case 'blink': {
      const t = o.transitions ?? 0;
      if (t >= 2) return `灯在闪（采样里亮灭变了 ${t} 次）`;
      const v = viewOf(q.goal.part) as { on?: boolean };
      return v.on ? '灯一直亮着' : '灯一直灭着';
    }
  }
}

// ───────────────────────── 小工具 ─────────────────────────

const MCU_PROPS = { clockHz: 11059200 };

/** 串口例程的程序（挑战档「线没交叉」用；程序本身是对的，毛病在线上） */
const UART_SOURCE = BASIC_EXAMPLES.find((e) => e.id === 'uart')?.project.source ?? '';

/** 一盏接在 P1.0 的“低电平点亮”指示灯（流水灯例程的经典摆法），代码题共用 */
function ledOnP10(): { doc: CircuitDoc; ledId: string; wireIds: string[] } {
  const b = new CircuitBuilder();
  b.add('stc89c52rc', 300, 60, MCU_PROPS, 'U1');
  const led = b.ledToVcc(170, 140);
  b.wire(led, 'k', b.parts[0], 'P10');
  const doc = b.doc();
  return { doc, ledId: led.id, wireIds: doc.wires.map((w) => w.id) };
}

/** 串口电路：正确 = TXD→P3.0、RXD→P3.1；crossed = 直排没交叉。摆法照串口例程，线都从模块外框外面走 */
function uartDoc(crossed: boolean): { doc: CircuitDoc; wireIds: string[] } {
  const b = new CircuitBuilder();
  const u = b.add('stc89c52rc', 300, 40, MCU_PROPS, 'U1');
  const usb = b.place('uart', 'txd', 160, 220);
  if (crossed) {
    // 直排（毛病）：TXD 接 TXD、RXD 接 RXD
    b.wireVia(usb, 'txd', u, 'P31', [[154, 220], [154, 190], [286, 190], [286, 240]]);
    b.wireVia(usb, 'rxd', u, 'P30', [[148, 240], [148, 300], [294, 300], [294, 220]]);
  } else {
    b.wireVia(usb, 'txd', u, 'P30', [[154, 220], [154, 190], [286, 190], [286, 220]]);
    b.wireVia(usb, 'rxd', u, 'P31', [[148, 240], [148, 300], [294, 300], [294, 240]]);
  }
  const g = b.gndAt(240, 320);
  b.wireVia(usb, 'gnd', g, 'gnd', [[156, 260], [156, 320], [240, 320]]);
  const doc = b.doc();
  return { doc, wireIds: doc.wires.map((w) => w.id) };
}

// ───────────────────────── 题目 ─────────────────────────

/** 入门 1：LED 正负极接反 */
function qLedReverse(): SpotQuestion {
  const mk = (broken: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(200, 40);
    const r = b.place('resistor', 'a', 200, 130);
    const led = b.add('led', 360, 140, { color: 'red' }, 'LED1');
    if (broken) led.flip = { v: true }; // 装反了：正负极颠倒（画出来也是颠倒的）
    const gnd = b.gndAt(380, 250);
    b.wire(vcc, 'vcc', r, 'a');
    b.wire(r, 'b', led, broken ? 'k' : 'a');
    b.wire(led, broken ? 'a' : 'k', gnd, 'gnd');
    return b.doc();
  };
  const broken = mk(true);
  const fixed = mk(false);
  const led = broken.parts.find((p) => p.label === 'LED1')!;
  const r = broken.parts.find((p) => p.type === 'resistor')!;
  return {
    id: 'led-reverse',
    tier: 'basic',
    title: '指示灯不亮',
    scene: '板上的一盏红色指示灯，通电就该亮，装好了却一点动静没有。图中引脚 a 是正极（长脚）、k 是负极（短脚）。',
    goalText: '让 LED1 亮起来',
    targetIds: [led.id],
    decoyIds: [r.id, broken.wires[0].id, broken.parts[0].id],
    fixes: [
      { ok: true, text: '把 LED1 的正负极对调' },
      { ok: false, text: '给 LED1 换一个更大的电阻' },
      { ok: false, text: '把电阻 R1 去掉' },
    ],
    explain: 'LED 长脚是正（a），短脚是负（k），电流只能从正极流向负极，接反了就不通。现实里排查时，先看外观，插反的灯常常扁平朝向不对。再用万用表量两端，正极比负极高 2V 左右才亮。灯不亮，先核对正负极。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'led', part: led.id },
  };
}

/** 入门 2：有源蜂鸣器负极忘了接地（GND 符号放了、线没连） */
function qBuzzerNoGnd(): SpotQuestion {
  const mk = (withWire: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(180, 40);
    const bz = b.place('buzzer_active', '+', 200, 140, undefined, 'BZ1');
    const gnd = b.gndAt(320, 220);
    b.wire(vcc, 'vcc', bz, '+');
    if (withWire) b.wire(bz, '-', gnd, 'gnd');
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const bz = broken.parts.find((p) => p.type === 'buzzer_active')!;
  return {
    id: 'bz-no-gnd',
    tier: 'basic',
    title: '蜂鸣器不响',
    scene: '倒计时结束要响一声的有源蜂鸣器，通电后一声不吭。GND 符号明明放在旁边，你再看看线。',
    goalText: '让 BZ1 响起来',
    targetIds: [bz.id],
    decoyIds: [broken.parts[0].id, broken.parts[2].id, broken.wires[0].id],
    fixes: [
      { ok: true, text: '把蜂鸣器负极（–）和 GND 连起来' },
      { ok: false, text: '把负极也接到 VCC 上' },
      { ok: false, text: '把有源蜂鸣器换成无源的' },
    ],
    explain: '电路要成一个圈，电从 VCC 出来、经过器件、回到地才算数。有源蜂鸣器两端电压差够 3V 就响，负极悬空，两端没有电压差。现实里排查时，万用表直流档量两端，量得到 5V 还不响是蜂鸣器坏了，量不到 5V 就是有一根线没接。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'buzzer', part: bz.id },
  };
}

/** 入门 3：LED 没串限流电阻（会真的烧掉） */
function qLedBurn(): SpotQuestion {
  const mk = (withR: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    // 元件创建顺序两个版本保持一致（vcc → 灯 → 地 → [电阻]），毛病版 / 修好版里同一元件的 id 就相同
    const vcc = b.vccAt(180, 40);
    const led = b.place('led', 'a', 240, 140, { color: 'green' }, 'LED1');
    const gnd = b.gndAt(260, 250);
    const r = withR ? b.place('resistor', 'a', 380, 120, { resistance: 470 }) : null;
    if (r) {
      b.wire(vcc, 'vcc', r, 'a');
      b.wire(r, 'b', led, 'a');
    } else {
      b.wire(vcc, 'vcc', led, 'a');
    }
    b.wire(led, 'k', gnd, 'gnd');
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const led = broken.parts.find((p) => p.type === 'led')!;
  return {
    id: 'led-burn',
    tier: 'basic',
    title: '灯一闪就灭',
    scene: '同学把一盏绿灯直接接在 VCC 和 GND 之间，一上电闪了一下就再也不亮了。看看它现在的样子。',
    goalText: '让 LED1 正常亮起来，不再烧',
    targetIds: [led.id],
    decoyIds: [broken.parts[0].id, broken.parts[2].id, broken.wires[0].id],
    fixes: [
      { ok: true, text: '串一个 470Ω 的限流电阻' },
      { ok: false, text: '把 LED 换成蓝色（压降大一点）' },
      { ok: false, text: '再并联一个一样的 LED' },
    ],
    explain: 'LED 内阻很小，直接接 5V 电流能冲到几百毫安，超过 30mA 就烧。串一个电阻把电流压到 10mA 左右，220Ω~1kΩ 都常见，470Ω 很稳。现实里排查时，灯冒过烟、发黑，多半是没串电阻或串得太小。',
    broken,
    fixed,
    run: { ms: 150 },
    goal: { kind: 'led', part: led.id },
  };
}

/** 入门 4：共阴数码管的公共端接到了 VCC */
function qSegCom(): SpotQuestion {
  const mk = (toGnd: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(120, 40);
    const r = b.place('resistor', 'a', 140, 130);
    const ds = b.place('sevenseg1', 'a', 220, 120, undefined, 'DS1');
    // COM 的电源 / 地符号放到数码管右侧更远处（引脚 (340,220)），别贴着数码管的外壳
    const comPwr = toGnd ? b.gndAt(340, 220) : b.vccAt(320, 184);
    b.wire(vcc, 'vcc', r, 'a');
    b.wire(r, 'b', ds, 'a');
    b.wire(r, 'b', ds, 'b');
    b.wire(r, 'b', ds, 'c');
    b.wire(ds, 'com', comPwr, toGnd ? 'gnd' : 'vcc');
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const ds = broken.parts.find((p) => p.type === 'sevenseg1')!;
  return {
    id: 'seg-com',
    tier: 'basic',
    title: '数码管全黑',
    scene: '想用数码管的 a、b、c 三段拼个角。段脚都从电阻接过来了，数码管却一截都不亮。这是一只共阴数码管（引脚 COM 是公共端）。',
    goalText: '让 DS1 的 a、b、c 三段亮起来',
    targetIds: [ds.id],
    decoyIds: [broken.parts[1].id, broken.parts[0].id, broken.wires[1].id],
    fixes: [
      { ok: true, text: '把 COM 公共端改接到 GND' },
      { ok: false, text: '把 COM 改接到随便一个段脚上' },
      { ok: false, text: '每一段再各串一个电阻' },
    ],
    explain: '共阴就是 8 个 LED 段的负极并在一起（COM）。要点亮某段，段脚给高电平、COM 接地，电流才走得通。COM 接了 VCC，段脚也是高电平，没有电压差。口诀：共阴 COM 接地、段脚给高就亮，共阳反过来。接线前先分清共阴共阳。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'seg1', part: ds.id },
  };
}

/** 进阶 5：按键另一头接到了 VCC（按下也读不到 0） */
function qKeyToVcc(): SpotQuestion {
  const mk = (toGnd: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const u = b.add('stc89c52rc', 300, 40, MCU_PROPS, 'U1');
    const btn = b.place('button', '3', 220, 260, undefined, 'KEY1');
    b.wire(btn, '3', u, 'P32');
    const other = toGnd ? b.gndAt(140, 340) : b.vccAt(120, 300);
    b.wireVia(btn, '2', other, toGnd ? 'gnd' : 'vcc', [[180, 280], [180, 320], [160, 320]]);
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const u = broken.parts.find((p) => p.type === 'stc89c52rc')!;
  const btn = broken.parts.find((p) => p.type === 'button')!;
  const press = (doc: CircuitDoc): { part: string; control: string; value: unknown } => ({ part: doc.parts.find((p) => p.type === 'button')!.id, control: 'press', value: true });
  return {
    id: 'key-to-vcc',
    tier: 'mid',
    title: '按键没反应',
    scene: '按键 KEY1 接在 P3.2 上，程序读 P3.2，读到 0 就点亮。现在按住 KEY1，P3.2 还是读不到 0（图里按键已按住）。',
    goalText: '按住 KEY1 时，P3.2 读到 0',
    code: '#include <reg52.h>\n\nsbit KEY = P3^2;   // 按键接 P3.2\nsbit LED = P1^0;\n\nvoid main(void)\n{\n    while (1)\n    {\n        if (KEY == 0)      // 读到 0 = 按住了\n            LED = 0;       // 点亮\n        else\n            LED = 1;\n    }\n}\n',
    targetIds: [btn.id],
    decoyIds: [u.id, broken.wires[0].id],
    fixes: [
      { ok: true, text: '把按键另一头改接到 GND' },
      { ok: false, text: '把按键另一头也接到 P3.2 上' },
      { ok: false, text: '把程序里的 KEY == 0 改成 KEY == 1' },
    ],
    explain: '按键只是按下时把两边接通，自己不产生电平。标准接法：一边接引脚，另一头接地。按下把引脚拉到 0，松开靠单片机内部上拉读到 1（STC89C52 的口线自带 10kΩ 上拉）。接 VCC 的话，按不按都是 1。现实里排查时，按住量引脚电压，是 0V 才对。不是 0V 就看按键另一头接到了哪。',
    broken,
    fixed,
    run: { ms: 100, controls: [press(broken)] },
    goal: { kind: 'pin', part: u.id, pin: 'P32' },
  };
}

/** 进阶 6：无源蜂鸣器被当有源的用（直流供电不响） */
function qBuzzerType(): SpotQuestion {
  const mk = (active: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(180, 40);
    const bz = b.place(active ? 'buzzer_active' : 'buzzer_passive', '+', 200, 140, undefined, 'BZ1');
    const gnd = b.gndAt(230, 230);
    b.wire(vcc, 'vcc', bz, '+');
    b.wire(bz, '-', gnd, 'gnd');
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const bz = broken.parts.find((p) => p.type === 'buzzer_passive')!;
  return {
    id: 'bz-type',
    tier: 'mid',
    title: '通电也不响',
    scene: '元件盒里的蜂鸣器装上板子，直接通电测试，不响。旁边同学说他那只“一通电就长响”。看看这只蜂鸣器身上印的字。',
    goalText: '让 BZ1 通电就响',
    targetIds: [bz.id],
    decoyIds: [broken.parts[0].id, broken.parts[2].id, broken.wires[0].id],
    fixes: [
      { ok: true, text: '把无源蜂鸣器换成有源的' },
      { ok: false, text: '把蜂鸣器正负极对调' },
      { ok: false, text: '在负极串一个 100Ω 电阻' },
    ],
    explain: '有源蜂鸣器自带振荡源，通电就响。无源的是一只小喇叭，要程序不停输出方波（2~4kHz）才响。通电就“滴”一声长响的是有源。程序里只给一个电平（sbit BEEP 给 0）的，必须用有源的。要用无源的，就得用定时器输出方波。',
    broken,
    fixed,
    run: { ms: 150 },
    goal: { kind: 'buzzer', part: bz.id },
  };
}

/** 进阶 7：四位数码管的位选 D1 没接 */
function qSegDigit(): SpotQuestion {
  const mk = (withWire: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(120, 40);
    const r = b.place('resistor', 'a', 140, 130);
    const ds = b.place('sevenseg4', 'a', 220, 120, undefined, 'DS1');
    const g = b.gndAt(380, 280);
    b.wire(vcc, 'vcc', r, 'a');
    b.wire(r, 'b', ds, 'a');
    b.wire(r, 'b', ds, 'b');
    b.wire(r, 'b', ds, 'c');
    if (withWire) b.wire(ds, 'd1', g, 'gnd');
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const ds = broken.parts.find((p) => p.type === 'sevenseg4')!;
  return {
    id: 'seg-digit',
    tier: 'mid',
    title: '四位全黑',
    scene: '四位数码管想点亮最左一位（D1）的 a、b、c 三段。段脚都接好了，D1 位选脚的符号也画在下面，可是四位全黑。',
    goalText: '让 DS1 第 1 位亮起三段',
    targetIds: [ds.id],
    decoyIds: [broken.parts[1].id, broken.parts[3].id, broken.wires[1].id],
    fixes: [
      { ok: true, text: '把位选脚 D1 接到 GND（选通这一位）' },
      { ok: false, text: '把 D1 也接到 VCC 上' },
      { ok: false, text: '把三段各串一个 1kΩ 电阻' },
    ],
    explain: '四位数码管的段脚是四位数共用的，电流往哪一位流，由位选脚 D1~D4 决定。共阴管的位选接地（程序给低电平）才选通。位选悬空，段脚电平再高也点不亮。现实里排查时，四位全黑先查位选，量 D1 的电压，看是悬空还是接反了极性。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'seg4', part: ds.id },
  };
}

/** 进阶 8：P0 没接上拉电阻（开漏输出拉不高） */
function qP0Pull(): SpotQuestion {
  const mk = (withPull: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const u = b.add('stc89c52rc', 260, 40, MCU_PROPS, 'U1');
    const r = b.place('resistor', 'a', 480, 60, { resistance: 220 });
    const led = b.place('led', 'a', 620, 60, { color: 'yellow' }, 'LED1');
    const g = b.gndAt(620, 170);
    b.wire(u, 'P00', r, 'a');
    b.wire(r, 'b', led, 'a');
    b.wire(led, 'k', g, 'gnd');
    if (withPull) {
      const rp = b.place('resistor', 'a', 440, 150, { resistance: 1000 });
      const vcc = b.vccAt(500, 190);
      b.wire(u, 'P00', rp, 'a');
      b.wire(rp, 'b', vcc, 'vcc');
    }
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const u = broken.parts.find((p) => p.type === 'stc89c52rc')!;
  const led = broken.parts.find((p) => p.type === 'led')!;
  return {
    id: 'p0-pull',
    tier: 'mid',
    title: 'P0 点不亮灯',
    scene: 'LED 正极经 220Ω 接在 P0.0、负极接地。程序写 P0.0 = 1 想点亮它，灯一点动静没有。同样的接法接在 P1.0 是亮的。',
    goalText: '让 LED1 亮起来（P0.0 输出 1）',
    code: '#include <reg52.h>\n\nsbit LED = P0^0;    // 灯接在 P0.0：高电平点亮\n\nvoid main(void)\n{\n    LED = 1;        // 输出高电平\n    while (1);\n}\n',
    targetIds: [u.id],
    decoyIds: [led.id, broken.parts[1].id, broken.parts[3].id],
    fixes: [
      { ok: true, text: '给 P0.0 加一个 1kΩ 上拉电阻到 VCC' },
      { ok: false, text: '给 P0.0 加一个 1kΩ 下拉电阻到地' },
      { ok: false, text: '把程序里的 LED = 1 改成 LED = 0' },
    ],
    explain: 'P0 和 P1/P2/P3 不一样，它是开漏输出，写 1 时引脚自己不给电，要靠外接上拉电阻把电平拉起来。P1~P3 内部自带 10kΩ 上拉，所以同样的灯接 P1 就亮。带负载时上拉电阻别太大，1kΩ 能给出几 mA。现实里排查时，写 1 还量不到高电平就是没上拉。P0 做总线时同理，要接 10kΩ 排阻。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'led', part: led.id },
  };
}

/** 进阶 9：两个 LED 串在一起（压降超过电源，谁都不亮） */
function qLedSeries(): SpotQuestion {
  const mk = (parallel: boolean): CircuitDoc => {
    const b = new CircuitBuilder();
    const vcc = b.vccAt(60, 140);
    if (parallel) {
      const r1 = b.place('resistor', 'a', 120, 120, { resistance: 470 });
      const led1 = b.place('led', 'a', 260, 120, { color: 'blue', vf: 3 }, 'LED1');
      const g1 = b.gndAt(240, 230);
      const r2 = b.place('resistor', 'a', 120, 300, { resistance: 470 });
      const led2 = b.place('led', 'a', 260, 300, { color: 'white', vf: 3 }, 'LED2');
      const g2 = b.gndAt(240, 410);
      b.wire(vcc, 'vcc', r1, 'a');
      b.wire(r1, 'b', led1, 'a');
      b.wire(led1, 'k', g1, 'gnd');
      b.wire(vcc, 'vcc', r2, 'a');
      b.wire(r2, 'b', led2, 'a');
      b.wire(led2, 'k', g2, 'gnd');
    } else {
      const r = b.place('resistor', 'a', 120, 120, { resistance: 470 });
      const led1 = b.place('led', 'a', 260, 120, { color: 'blue', vf: 3 }, 'LED1');
      const led2 = b.place('led', 'a', 260, 214, { color: 'white', vf: 3 }, 'LED2');
      const g = b.gndAt(240, 330);
      b.wire(vcc, 'vcc', r, 'a');
      b.wire(r, 'b', led1, 'a');
      b.wire(led1, 'k', led2, 'a');
      b.wire(led2, 'k', g, 'gnd');
    }
    return b.doc();
  };
  const broken = mk(false);
  const fixed = mk(true);
  const led1 = broken.parts.find((p) => p.label === 'LED1')!;
  const led2 = broken.parts.find((p) => p.label === 'LED2')!;
  const linkWire = broken.wires[2].id; // LED1.k → LED2.a 这根串接线
  return {
    id: 'led-series',
    tier: 'mid',
    title: '两只灯全灭',
    scene: '一只蓝 LED、一只白 LED，串在同一条支路上（中间那根竖线把两串在一起）。5V 供电，结果两只谁都不亮。',
    goalText: '让 LED1、LED2 都亮起来',
    targetIds: [linkWire],
    decoyIds: [led1.id, led2.id, broken.parts[1].id],
    fixes: [
      { ok: true, text: '拆开串联，两个 LED 各串一个 470Ω、各自接 VCC 和 GND' },
      { ok: false, text: '把白色的换成蓝色' },
      { ok: false, text: '把 470Ω 换成 220Ω' },
    ],
    explain: 'LED 不是有电就亮，每只要吃 2~3V 压降（白、蓝 3V，红、黄 2V）。两只 3V 的串起来要 6V，5V 电源撑不动，谁都不亮。并联各走各的支路才是标准接法。现实里排查时，数一数一条支路上串了几个 LED，压降加起来超过电源就点不亮。',
    broken,
    fixed,
    run: { ms: 100 },
    goal: { kind: 'led', part: led1.id },
  };
}

/** 挑战 10：串口线没交叉（TXD 接了 TXD、RXD 接了 RXD） */
function qUartCross(): SpotQuestion {
  const broken = uartDoc(true);
  const fixed = uartDoc(false);
  const usb = broken.doc.parts.find((p) => p.type === 'uart')!;
  const u = broken.doc.parts.find((p) => p.type === 'stc89c52rc')!;
  return {
    id: 'uart-cross',
    tier: 'hard',
    title: '串口收不到',
    scene: '单片机的程序一上电就往电脑发 “Hello from STC89C52!”，可串口终端一个字都没显示。看看单片机和 USB 转串口模块之间的三根线。',
    goalText: '让串口模块收到单片机发的 Hello',
    code: UART_SOURCE,
    fixedCode: UART_SOURCE,
    targetIds: [broken.wireIds[0], broken.wireIds[1]],
    decoyIds: [usb.id, u.id, broken.wireIds[2]],
    fixes: [
      { ok: true, text: '把两根信号线交叉：模块 TXD 接 P3.0、模块 RXD 接 P3.1' },
      { ok: false, text: '把程序里的 TH1 重装值从 0xFD 改成 0xFA' },
      { ok: false, text: '把 GND 线改接到 TXD 上' },
    ],
    explain: '串口要交叉接，这头的发送（TXD）对着那头的接收（RXD）。单片机的 TXD 是 P3.1、RXD 是 P3.0，所以模块 TXD 接 P3.0、模块 RXD 接 P3.1，GND 共地。直排接法两边都在说，没人在听。现实里排查时，串口不通先看三根线在不在、有没有交叉，再查波特率。两端 GND 忘接也是常犯的。',
    broken: broken.doc,
    fixed: fixed.doc,
    codeRun: { ms: 400, sampleMs: 20 },
    goal: { kind: 'serial' },
  };
}

/** 挑战 11：定时器没启动（TR0 漏了） */
function qTimerTr0(): SpotQuestion {
  const broken = ledOnP10();
  const fixed = ledOnP10();
  const u = broken.doc.parts.find((p) => p.type === 'stc89c52rc')!;
  const code =
    '#include <reg52.h>\n\nsbit LED = P1^0;\n\nvoid timer0_isr(void) interrupt 1   // 每 50ms 进来一次\n{\n    TH0 = 0x4C;     // 重装初值：50ms @ 11.0592MHz\n    TL0 = 0x00;\n    LED = ~LED;     // 翻转一次\n}\n\nvoid main(void)\n{\n    TMOD = 0x01;    // T0 方式 1：16 位定时\n    TH0 = 0x4C;\n    TL0 = 0x00;\n    ET0 = 1;        // 允许 T0 中断\n    EA = 1;         // 中断总开关\n    LED = 1;        // 先熄着（低电平点亮）\n    while (1);\n}\n';
  const fixedCode =
    '#include <reg52.h>\n\nsbit LED = P1^0;\n\nvoid timer0_isr(void) interrupt 1   // 每 50ms 进来一次\n{\n    TH0 = 0x4C;\n    TL0 = 0x00;\n    LED = ~LED;\n}\n\nvoid main(void)\n{\n    TMOD = 0x01;\n    TH0 = 0x4C;\n    TL0 = 0x00;\n    ET0 = 1;\n    EA = 1;\n    TR0 = 1;        // 启动定时器 T0 ← 少的就是这行\n    LED = 1;\n    while (1);\n}\n';
  return {
    id: 'timer-tr0',
    tier: 'hard',
    title: '灯不闪',
    scene: '想用定时器中断让 LED 每 50ms 翻转一次（看起来在闪）。程序编译通过、下载成功，可灯一直是灭的，一点也不闪。',
    goalText: '让 LED 每 50ms 闪起来',
    code,
    fixedCode,
    targetIds: [u.id],
    decoyIds: [broken.ledId, broken.wireIds[2]],
    fixes: [
      { ok: true, text: '在 main 里补上 TR0 = 1;（启动定时器）' },
      { ok: false, text: '把 TMOD 改成 0x00' },
      { ok: false, text: '把 EA = 1 删掉' },
    ],
    explain: 'TMOD、初值、ET0、EA 都对，但 TR0 没置 1，定时器没开始数数，永远到不了 50ms，中断一次也不会进。中断不进来按顺序查四样：TR0 启动了吗，ET0 开了吗，EA 开了吗，初值对吗。这道题前三样都开着，就差 TR0。',
    broken: broken.doc,
    fixed: fixed.doc,
    codeRun: { ms: 400, sampleMs: 4 },
    goal: { kind: 'blink', part: broken.ledId },
  };
}

/** 挑战 12：点亮写反了（低电平点亮的灯写了 1） */
function qActiveLow(): SpotQuestion {
  const broken = ledOnP10();
  const fixed = ledOnP10();
  const u = broken.doc.parts.find((p) => p.type === 'stc89c52rc')!;
  return {
    id: 'active-low',
    tier: 'hard',
    title: '点亮没反应',
    scene: '灯的正极经电阻接 VCC、负极接 P1.0，典型的低电平点亮接法。程序里写了 LED = 1 想点亮它，灯却一直灭着。',
    goalText: '让 LED 亮起来',
    code: '#include <reg52.h>\n\nsbit LED = P1^0;    // 灯接在 P1.0：低电平点亮\n\nvoid main(void)\n{\n    LED = 1;        // 点亮 P1.0 的灯\n    while (1);\n}\n',
    fixedCode: '#include <reg52.h>\n\nsbit LED = P1^0;    // 灯接在 P1.0：低电平点亮\n\nvoid main(void)\n{\n    LED = 0;        // 写 0 才点亮\n    while (1);\n}\n',
    targetIds: [u.id],
    decoyIds: [broken.ledId, broken.wireIds[2]],
    fixes: [
      { ok: true, text: '把程序里的 LED = 1 改成 LED = 0' },
      { ok: false, text: '把灯的正负极对调' },
      { ok: false, text: '把 sbit LED = P1^0 改成 P1^1' },
    ],
    explain: '这盏灯的负极接在 P1.0、正极经电阻接 VCC。P1.0 写 0（引脚 ≈0V）电流才走得通，写 1 时两端都是 5V，灯不亮。51 的口线灌电流（输出 0）比拉电流（输出 1）强得多，所以板子上的灯大多设计成低电平点亮。写了 1 灯不亮，先查这盏灯是高电平点亮还是低电平点亮。',
    broken: broken.doc,
    fixed: fixed.doc,
    codeRun: { ms: 120 },
    goal: { kind: 'led', part: broken.ledId },
  };
}

// ───────────────────────── 一局 = 下面这 12 关，按顺序玩 ─────────────────────────

export const SPOT_QUESTIONS: SpotQuestion[] = [
  qLedReverse(),
  qBuzzerNoGnd(),
  qLedBurn(),
  qSegCom(),
  qKeyToVcc(),
  qBuzzerType(),
  qSegDigit(),
  qP0Pull(),
  qLedSeries(),
  qUartCross(),
  qTimerTr0(),
  qActiveLow(),
];
