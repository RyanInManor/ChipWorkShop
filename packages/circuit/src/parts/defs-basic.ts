/**
 * 基础元件的定义：电源、地、电阻、电位器、LED、三极管、STC89C52RC。
 * 引脚端点坐标 = PinDef.x/y，SVG 里的引脚小圆点必须画在同一个坐标上。
 */
import type { PartDef, PartInst, PinDef } from '../types';
import { LABEL, S, arrowHead, circle, glow, line, mono, pathEl, pin, pins, rectFill, stub, text } from './svg';

const LED_COLORS: Array<{ value: string; label: string; hex: string }> = [
  { value: 'red', label: '红', hex: '#e5484d' },
  { value: 'yellow', label: '黄', hex: '#f5c518' },
  { value: 'green', label: '绿', hex: '#30a46c' },
  { value: 'blue', label: '蓝', hex: '#0090ff' },
  { value: 'white', label: '白', hex: '#e8e8e8' },
];

function ledHex(color: string): string {
  return LED_COLORS.find((c) => c.value === color)?.hex ?? '#e5484d';
}

// ───────────────────────── 电源 / 地 ─────────────────────────

const vccDef: PartDef = {
  type: 'vcc',
  name: '电源 VCC',
  category: 'power',
  description: '5V 电源。所有 VCC 符号彼此相通，不用连线',
  refPrefix: 'V',
  size: { w: 40, h: 36 },
  pins: [{ name: 'vcc', x: 20, y: 36, kind: 'power', label: 'VCC', description: '5V 输出' }],
  propDefs: [],
  defaultProps: {},
  svg: (): string =>
    // 国标电源符号：横杠（T 形）+ 向下的引出线，红棕色标电源
    text(20, 12, 'VCC', 10, '#c0392b') +
    rectFill(7, 15.5, 26, 5, '#c0392b', 'rx="1.2" stroke-width="1"') +
    stub(20, 20.5, 20, 36) +
    pin(20, 36),
};

const gndDef: PartDef = {
  type: 'gnd',
  name: '地 GND',
  category: 'power',
  description: '0V 参考点。所有 GND 符号彼此相通，不用连线',
  refPrefix: 'G',
  size: { w: 40, h: 36 },
  pins: [{ name: 'gnd', x: 20, y: 0, kind: 'power', label: 'GND', description: '接地' }],
  propDefs: [],
  defaultProps: {},
  svg: (): string =>
    // 国标地符号：三横线，上粗下细
    stub(20, 0, 20, 14) +
    rectFill(6, 14, 28, 3.4, S, 'rx="1" stroke="none"') +
    rectFill(10, 20.2, 20, 3.2, S, 'rx="1" stroke="none"') +
    rectFill(14, 26.2, 12, 3, S, 'rx="1" stroke="none"') +
    text(31.5, 10.5, 'GND', 7, LABEL, 'middle') +
    pin(20, 0),
};

// ───────────────────────── 电阻 / 电位器 ─────────────────────────

/** 色环颜色（0~9），按阻值算前三环 */
const BAND_COLORS = ['#1a1a1a', '#8a5a2e', '#d94436', '#e0782e', '#d9a521', '#3d9a4e', '#3272c8', '#7d5ba6', '#8a8f96', '#e8e6df'];

/** 电阻色环：返回 [第1位, 第2位, 倍率] 三种颜色（常见阻值范围内准确） */
function bandColors(r: number): [string, string, string] | null {
  if (!Number.isFinite(r) || r <= 0 || r >= 9.9e8) return null;
  const e = Math.floor(Math.log10(r));
  const d1 = Math.floor(r / 10 ** e);
  const d2 = Math.floor(r / 10 ** (e - 1)) % 10;
  const mult = e - 1;
  if (mult < 0 || mult > 9) return null;
  return [BAND_COLORS[d1], BAND_COLORS[d2], BAND_COLORS[mult]];
}

/** 在电阻本体（x,y 起，宽 bw、高 bh）里画色环 + 金色误差环 */
function bands(bx: number, by: number, bw: number, bh: number, r: number): string {
  const c = bandColors(r);
  if (!c) return '';
  let s = '';
  const xs = [bx + 6, bx + 12, bx + 18, bx + bw - 6];
  const cols = [...c, '#c9a227'];
  cols.forEach((col, i) => {
    s += `<rect x="${xs[i]}" y="${by}" width="3.4" height="${bh}" fill="${col}" stroke="none"/>`;
  });
  return s;
}

const resistorDef: PartDef = {
  type: 'resistor',
  name: '电阻',
  category: 'basic',
  description: '限流/分压用。LED 一定要串一个，不然会烧',
  refPrefix: 'R',
  size: { w: 80, h: 40 },
  pins: [
    { name: 'a', x: 0, y: 20, kind: 'passive', label: 'a' },
    { name: 'b', x: 80, y: 20, kind: 'passive', label: 'b' },
  ],
  propDefs: [
    { key: 'resistance', label: '阻值', type: 'number', min: 0.1, max: 1e8, step: 10, unit: 'Ω', help: 'LED 限流常用 470Ω' },
  ],
  defaultProps: { resistance: 470 },
  svg: (part: PartInst): string => {
    const r = part.props?.['resistance'] ?? 470;
    return (
      stub(0, 20, 18, 20) +
      rectFill(18, 12, 44, 16, '#eedfae', 'rx="1.5"') +
      bands(18, 12, 44, 16, Number(r)) +
      stub(62, 20, 80, 20) +
      text(40, 37.5, `${fmtOhm(Number(r))}`, 8, LABEL) +
      mono(9, 18.2, 'a', 7, LABEL) +
      mono(71, 18.2, 'b', 7, LABEL) +
      pins([{ x: 0, y: 20 }, { x: 80, y: 20 }])
    );
  },
};

const potDef: PartDef = {
  type: 'pot',
  name: '电位器',
  category: 'input',
  description: '可调分压：拖旋钮，w 脚输出 a~b 之间的电压',
  refPrefix: 'RP',
  size: { w: 80, h: 64 },
  pins: [
    { name: 'a', x: 0, y: 32, kind: 'passive', label: 'a', description: '一端' },
    { name: 'w', x: 40, y: 64, kind: 'passive', label: 'w', description: '滑动端（输出）' },
    { name: 'b', x: 80, y: 32, kind: 'passive', label: 'b', description: '另一端' },
  ],
  propDefs: [
    { key: 'resistance', label: '总阻值', type: 'number', min: 100, max: 1e6, step: 100, unit: 'Ω' },
  ],
  defaultProps: { resistance: 10000 },
  svg: (part: PartInst): string => {
    const r = part.props?.['resistance'] ?? 10000;
    return (
      stub(0, 32, 16, 32) +
      rectFill(16, 20, 48, 22, '#eedfae', 'rx="1.5"') +
      stub(64, 32, 80, 32) +
      text(40, 34.5, `${fmtOhm(Number(r))}`, 9, LABEL) +
      pathEl('M40 58 L40 45') +
      arrowHead(40, 43.5, -90, 5) +
      stub(40, 58, 40, 64) +
      text(5.5, 29.5, 'a', 7, LABEL) +
      text(74.5, 29.5, 'b', 7, LABEL) +
      text(45, 61.5, 'w', 7, LABEL, 'start') +
      pins([{ x: 0, y: 32 }, { x: 80, y: 32 }, { x: 40, y: 64 }])
    );
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const ratio = Math.min(1, Math.max(0, (state as { ratio?: number })?.ratio ?? 0.5));
    const x = 16 + ratio * 48;
    return (
      `<line x1="${x}" y1="21" x2="${x}" y2="41" stroke="#d94f43" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>` +
      arrowHead(x, 19.5, -90, 4.4, '#d94f43')
    );
  },
  // 热区只盖旋钮（滑块轨道：本体局部坐标 16,20 → 64,42，红色指示器就在这条轨道上滑；Q51 F 2026-12-19）。
  // 外壳其余地方没有热区——运行态按住外壳拖过死区 = 挪元件（走画布原来那套 body 拖动：空格转 / X Y 翻 / 右键菜单照旧）。
  // 「拖动改数值」的比例也按这条 48 宽的轨道算（x 16→64 对应 0→1），和指示器画的位置正好对齐
  hitAreas: () => [{ control: 'drag', x: 16, y: 20, w: 48, h: 22, action: 'drag', label: '左右拖动改分压' }],
};

// ───────────────────────── LED ─────────────────────────

const ledDef: PartDef = {
  type: 'led',
  name: 'LED',
  category: 'display',
  description: '长脚接正（a），短脚接负（k）。别忘串 470Ω 电阻',
  refPrefix: 'LED',
  size: { w: 40, h: 64 },
  pins: [
    { name: 'a', x: 20, y: 0, kind: 'passive', label: 'a', description: '正极（长脚）' },
    { name: 'k', x: 20, y: 64, kind: 'passive', label: 'k', description: '负极（短脚）' },
  ],
  propDefs: [
    { key: 'color', label: '颜色', type: 'select', options: LED_COLORS.map((c) => ({ value: c.value, label: c.label })) },
    { key: 'vf', label: '正向压降', type: 'number', min: 1.5, max: 3.6, step: 0.1, unit: 'V', help: '留默认就按颜色自动' },
  ],
  defaultProps: { color: 'red', vf: 2.0 },
  svg: (part: PartInst): string => {
    const hex = ledHex(String(part.props?.['color'] ?? 'red'));
    return (
      stub(20, 0, 20, 21) +
      circle(20, 32, 11, `fill="${hex}" fill-opacity="0.16"`) +
      // 三角（阳极）指向阴极横杠，引脚上下所以符号竖放
      `<path d="M14.5 25.5 L25.5 25.5 L20 37.5 Z" fill="${hex}" fill-opacity="0.8" stroke="${S}" stroke-width="1" stroke-linejoin="round"/>` +
      line(13.5, 41, 26.5, 41, 'stroke-width="2.4"') +
      stub(20, 43, 20, 64) +
      // 发光指示：两道带箭头的短线（课本画法）
      line(27, 18, 31.5, 13.5, 'stroke-width="1.2"') +
      arrowHead(32.5, 12.5, -45, 3.6) +
      line(32, 22.5, 36.5, 18, 'stroke-width="1.2"') +
      arrowHead(37.5, 17, -45, 3.6) +
      text(25, 9, 'a', 7, LABEL, 'start') +
      text(25, 61.5, 'k', 7, LABEL, 'start') +
      pins([{ x: 20, y: 0 }, { x: 20, y: 64 }])
    );
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as { on?: boolean; current?: number; burnt?: boolean };
    if (st.burnt) {
      // 烧了：灰叉 + 熄灭的本体
      return line(13, 25, 27, 39, 'stroke="#6b6e73" stroke-width="2"') + line(27, 25, 13, 39, 'stroke="#6b6e73" stroke-width="2"');
    }
    if (st.on) {
      const hex = ledHex(String(_part.props?.['color'] ?? 'red'));
      const bright = Math.min(1, Math.max(0.3, (st.current ?? 1) / 10));
      return (
        glow(20, 32, 11, hex) +
        `<circle cx="20" cy="32" r="8.5" fill="${hex}" opacity="${0.45 + bright * 0.4}" stroke="none"/>` +
        `<circle cx="17.5" cy="29.5" r="3" fill="#ffffff" opacity="${0.25 + bright * 0.3}" stroke="none"/>`
      );
    }
    return '';
  },
};

// ───────────────────────── 三极管 ─────────────────────────

/** 三极管符号：圈 + 基极竖线 + 集电极/发射极；NPN 发射极箭头朝外，PNP 朝里 */
function bipolarSvg(pnp: boolean): (part: PartInst) => string {
  return (_part: PartInst): string => {
    const arrowAngle = 31.7; // 发射极斜线 (24,37.5)→(45,51) 的方向角
    const arrow = pnp
      ? arrowHead(28.6, 40.6, arrowAngle + 180, 5.2) // 箭头指向基极（朝里）
      : arrowHead(40.6, 48, arrowAngle, 5.2); // 箭头指向发射极（朝外）
    return (
      circle(30, 32, 20, 'fill="#e9eaec"') +
      stub(0, 32, 24, 32) +
      line(24, 21.5, 24, 42.5, 'stroke-width="2.6"') +
      line(24, 26.5, 45, 13) +
      stub(45, 13, 50, 10) +
      line(24, 37.5, 45, 51) +
      stub(45, 51, 50, 54) +
      arrow +
      text(7, 28.5, 'B', 8) +
      text(54, 8.5, 'C', 8) +
      text(54, 62.5, 'E', 8) +
      pins([
        { x: 0, y: 32 },
        { x: 50, y: 10 },
        { x: 50, y: 54 },
      ])
    );
  };
}

const npnDef: PartDef = {
  type: 'npn',
  name: 'NPN 三极管',
  category: 'basic',
  description: '基极给高电平就导通，常用来驱动蜂鸣器/电机/数码管位选',
  refPrefix: 'Q',
  size: { w: 60, h: 64 },
  pins: [
    { name: 'b', x: 0, y: 32, kind: 'passive', label: 'B', description: '基极' },
    { name: 'c', x: 50, y: 10, kind: 'passive', label: 'C', description: '集电极' },
    { name: 'e', x: 50, y: 54, kind: 'passive', label: 'E', description: '发射极' },
  ],
  propDefs: [{ key: 'beta', label: '放大倍数 β', type: 'number', min: 10, max: 500, step: 10 }],
  defaultProps: { beta: 100 },
  svg: bipolarSvg(false),
};

const pnpDef: PartDef = {
  type: 'pnp',
  name: 'PNP 三极管',
  category: 'basic',
  description: '基极给低电平就导通（发射极接 VCC），常做共阳数码管的位选',
  refPrefix: 'Q',
  size: { w: 60, h: 64 },
  pins: [
    { name: 'b', x: 0, y: 32, kind: 'passive', label: 'B', description: '基极' },
    { name: 'c', x: 50, y: 10, kind: 'passive', label: 'C', description: '集电极' },
    { name: 'e', x: 50, y: 54, kind: 'passive', label: 'E', description: '发射极' },
  ],
  propDefs: [{ key: 'beta', label: '放大倍数 β', type: 'number', min: 10, max: 500, step: 10 }],
  defaultProps: { beta: 100 },
  svg: bipolarSvg(true),
};

// ───────────────────────── STC89C52RC ─────────────────────────

const MCU_PORT_PINS: Array<{ port: number; names: string[] }> = [
  { port: 1, names: ['P10', 'P11', 'P12', 'P13', 'P14', 'P15', 'P16', 'P17'] },
  { port: 3, names: ['P30', 'P31', 'P32', 'P33', 'P34', 'P35', 'P36', 'P37'] },
  { port: 0, names: ['P00', 'P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07'] },
  { port: 2, names: ['P20', 'P21', 'P22', 'P23', 'P24', 'P25', 'P26', 'P27'] },
];
const POWER_PINS = ['EA', 'VCC', 'GND'];

function mcuLabel(name: string): string {
  if (name.startsWith('P') && name.length === 3) return `P${name[1]}.${name[2]}`;
  return name;
}

function mcuPins(): PinDef[] {
  const out: PinDef[] = [];
  const desc = (p: number, b: number) => `P${p}.${b}（准双向口）`;
  // 左侧从上到下：P1.0~P1.7、P3.0~P3.7、RST、XTAL1、XTAL2
  let y = 20;
  for (let b = 0; b < 8; b++, y += 20) {
    out.push({ name: `P1${b}`, x: 0, y, kind: 'io', label: `P1.${b}`, description: desc(1, b) });
  }
  for (let b = 0; b < 8; b++, y += 20) {
    const extra = b === 0 ? '，串口 RXD' : b === 1 ? '，串口 TXD' : '';
    out.push({ name: `P3${b}`, x: 0, y, kind: 'io', label: `P3.${b}`, description: desc(3, b) + extra });
  }
  out.push({ name: 'RST', x: 0, y, kind: 'input', label: 'RST', description: '复位（仿真里自动复位，可不接）' });
  y += 20;
  out.push({ name: 'XTAL1', x: 0, y, kind: 'input', label: 'XTAL1', description: '晶振（仿真里不用接）' });
  y += 20;
  out.push({ name: 'XTAL2', x: 0, y, kind: 'input', label: 'XTAL2', description: '晶振（仿真里不用接）' });
  // 右侧从上到下：P0.0~P0.7、P2.0~P2.7、EA、VCC、GND
  y = 20;
  for (let b = 0; b < 8; b++, y += 20) {
    const extra = b === 0 ? '，开漏，要外接上拉' : '';
    out.push({ name: `P0${b}`, x: 140, y, kind: 'io', label: `P0.${b}`, description: desc(0, b) + extra });
  }
  for (let b = 0; b < 8; b++, y += 20) {
    out.push({ name: `P2${b}`, x: 140, y, kind: 'io', label: `P2.${b}`, description: desc(2, b) });
  }
  out.push({ name: 'EA', x: 140, y, kind: 'input', label: 'EA', description: '接高电平跑片内程序（已自动接好）' });
  y += 20;
  out.push({ name: 'VCC', x: 140, y, kind: 'power', label: 'VCC', description: '5V 电源（默认已接好）' });
  y += 20;
  out.push({ name: 'GND', x: 140, y, kind: 'power', label: 'GND', description: '地（默认已接好）' });
  return out;
}

const mcuDef: PartDef = {
  type: 'stc89c52rc',
  name: 'STC89C52RC',
  category: 'mcu',
  description: '51 单片机（8052 内核）。电源和 EA 默认已接好，写完代码就能仿真',
  refPrefix: 'U',
  size: { w: 140, h: 400 },
  pins: mcuPins(),
  propDefs: [
    {
      key: 'showPower',
      label: '显示电源引脚',
      type: 'check',
      help: '打开后 VCC/GND/EA/RST/XTAL 变成可见引脚（可以往外供电）',
    },
    // 没有「晶振频率」参数：时钟只跟顶栏选的晶振（工程级设置）走。
    // 以前这里有个 clockHz 参数，但引擎从来不读它（死参数），学生改了以为生效了——Q38 删掉。
    // 旧工程/内置例程里 MCU 还带着 clockHz 属性：装载时原样收下、没人读它，无害。
  ],
  defaultProps: { showPower: false },
  svg: (part: PartInst): string => {
    const showPower = part.props?.['showPower'] === true || part.props?.['showPower'] === 'true';
    // 竖放的长条 DIP：深灰本体（叠层模拟渐变）+ 顶部缺口 + 1 脚圆点
    let s = rectFill(16, 6, 108, 394, '#3f444b', 'rx="5"');
    s += `<rect x="16" y="6" width="108" height="12" rx="5" fill="#ffffff" opacity="0.07" stroke="none"/>`;
    s += `<rect x="16" y="6" width="7" height="394" rx="3" fill="#000000" opacity="0.13" stroke="none"/>`;
    s += `<rect x="117" y="6" width="7" height="394" rx="3" fill="#000000" opacity="0.13" stroke="none"/>`;
    s += `<path d="M64 6 A6 6 0 0 0 76 6 Z" fill="#2e3238" stroke="#565c66" stroke-width="1"/>`;
    s += `<circle cx="22" cy="11.5" r="2.2" fill="#8a8f96" stroke="none"/>`;
    // 四个口的分组虚线：P1|P3 在左、P0|P2 在右，RST/晶振 与 EA/VCC/GND 各成一组
    for (const y of [170, 350]) {
      s += `<line x1="17" y1="${y}" x2="123" y2="${y}" stroke="#6a7078" stroke-width="1" stroke-dasharray="4 3" opacity="0.9"/>`;
    }
    s += text(70, 205, 'STC89C52RC', 13, '#e3e6ea', 'middle', 'transform="rotate(90 70 205)" font-family="Consolas,monospace" font-weight="600"');
    for (const p of mcuPins()) {
      const isPower = p.name === 'VCC' || p.name === 'GND' || p.name === 'EA' || p.name === 'RST' || p.name === 'XTAL1' || p.name === 'XTAL2';
      const hidden = isPower && !showPower;
      const col = hidden ? '#878d96' : '#cdd2da';
      if (p.x === 0) {
        s += stub(p.x, p.y, 16, p.y);
        s += `<text x="20" y="${p.y + 2.8}" font-size="8" fill="${col}" text-anchor="start" font-family="Consolas,monospace">${mcuLabel(p.name)}</text>`;
      } else {
        s += stub(124, p.y, p.x, p.y);
        s += `<text x="120" y="${p.y + 2.8}" font-size="8" fill="${col}" text-anchor="end" font-family="Consolas,monospace">${mcuLabel(p.name)}</text>`;
      }
      s += hidden
        ? `<circle cx="${p.x}" cy="${p.y}" r="2.2" fill="#8a8f96" stroke="none"/>`
        : pin(p.x, p.y);
    }
    return s;
  },
};

// ───────────────────────── 小工具 ─────────────────────────

export function fmtOhm(r: number): string {
  if (!Number.isFinite(r)) return '?';
  if (r >= 1e6) return `${trim(r / 1e6)}MΩ`;
  if (r >= 1000) return `${trim(r / 1000)}kΩ`;
  return `${trim(r)}Ω`;
}
function trim(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

export { LED_COLORS, ledHex, MCU_PORT_PINS, POWER_PINS, vccDef, gndDef, resistorDef, potDef, ledDef, npnDef, pnpDef, mcuDef };
