/**
 * 输入/声动/逻辑/通信元件的定义。
 */
import type { PartDef, PartInst } from '../types';
import { KEY_NAMES } from './io-dev';
import { LABEL, S, SILK, circle, glow, line, mono, pathEl, pins, rectFill, stub, text } from './svg';

// ───────────────────────── 轻触按键 ─────────────────────────

const buttonDef: PartDef = {
  type: 'button',
  name: '轻触按键',
  category: 'input',
  description:
    '按住时四脚全通。注意：1、2 两脚内部相通，3、4 两脚内部相通——一组接信号、另一组接地（比如 3 接单片机脚、2 接地），别把信号和地接到同一组里，那样永远通着。一边接引脚、对角接地，配上拉读电平',
  refPrefix: 'SW',
  size: { w: 60, h: 40 },
  pins: [
    { name: '1', x: 0, y: 10, kind: 'passive', label: '1', description: '和 2 内部相通（左边一对）' },
    { name: '2', x: 0, y: 30, kind: 'passive', label: '2', description: '和 1 内部相通（左边一对），常用来接地' },
    { name: '3', x: 60, y: 10, kind: 'passive', label: '3', description: '和 4 内部相通（右边一对），常用来接单片机脚' },
    { name: '4', x: 60, y: 30, kind: 'passive', label: '4', description: '和 3 内部相通（右边一对）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(12, 8, 36, 24, '#ddd6c4', 'rx="2"');
    // 四个铆接点
    for (const [rx, ry] of [[16, 12], [44, 12], [16, 28], [44, 28]]) {
      s += `<circle cx="${rx}" cy="${ry}" r="1.4" fill="#b8b09b" stroke="none"/>`;
    }
    // 黑色圆帽 + 左上一道高光
    s += `<circle cx="30" cy="20" r="8.5" fill="#2c2e33" stroke="#17181b" stroke-width="1"/>`;
    s += `<circle cx="27.5" cy="17.5" r="3" fill="#ffffff" opacity="0.16" stroke="none"/>`;
    s += stub(0, 10, 12, 10) + stub(0, 30, 12, 30) + stub(48, 10, 60, 10) + stub(48, 30, 60, 30);
    s += mono(6, 8.2, '1', 7, LABEL) + mono(6, 28.2, '2', 7, LABEL) + mono(54, 8.2, '3', 7, LABEL) + mono(54, 28.2, '4', 7, LABEL);
    s += pins([
      { x: 0, y: 10 },
      { x: 0, y: 30 },
      { x: 60, y: 10 },
      { x: 60, y: 30 },
    ]);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const closed = (state as { closed?: boolean })?.closed === true;
    if (!closed) return '';
    // 按下：帽往下沉 1.8，压出一圈影子，帽沿描红提示“按住了”
    return (
      `<ellipse cx="30" cy="30" rx="9" ry="2" fill="#000000" opacity="0.12" stroke="none"/>` +
      `<circle cx="30" cy="21.8" r="8.5" fill="#1c1e22" stroke="#d94f43" stroke-width="1.2"/>` +
      `<circle cx="27.5" cy="19.6" r="3" fill="#ffffff" opacity="0.1" stroke="none"/>`
    );
  },
  hitAreas: () => [{ control: 'press', x: 8, y: 4, w: 44, h: 32, action: 'press', label: '按住' }],
};

// ───────────────────────── 拨动开关 ─────────────────────────

const sw3Def: PartDef = {
  type: 'sw3',
  name: '拨动开关',
  category: 'input',
  description: '中间 2 是公共端：拨到一边 1-2 通，另一边 2-3 通',
  refPrefix: 'SW',
  size: { w: 60, h: 40 },
  pins: [
    { name: '1', x: 0, y: 20, kind: 'passive', label: '1' },
    { name: '3', x: 60, y: 20, kind: 'passive', label: '3' },
    { name: '2', x: 30, y: 40, kind: 'passive', label: '2（公共）' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(10, 10, 40, 20, '#d3d6da', 'rx="3"');
    // 滑槽
    s += rectFill(18, 17.5, 24, 5, '#55585e', 'rx="2.5" stroke="none"');
    // 默认拨到 1（左）
    s += `<circle cx="20" cy="20" r="2.6" fill="#33373d" stroke="#17181b" stroke-width="0.8"/>`;
    s += stub(0, 20, 10, 20) + stub(50, 20, 60, 20) + stub(30, 30, 30, 40);
    s += mono(5, 17.5, '1', 7, LABEL) + mono(55, 17.5, '3', 7, LABEL) + mono(34, 38.2, '2 公共', 7, LABEL, 'start');
    s += pins([
      { x: 0, y: 20 },
      { x: 60, y: 20 },
      { x: 30, y: 40 },
    ]);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const pos = (state as { pos?: number })?.pos ?? 0;
    const tx = pos === 0 ? 20 : 40;
    // 先把滑槽原样盖住（消掉静态层的拨钮），再在正确的一端画拨钮
    return (
      rectFill(18, 17.5, 24, 5, '#55585e', 'rx="2.5" stroke="none"') +
      `<circle cx="${tx}" cy="20" r="2.6" fill="#33373d" stroke="#d94f43" stroke-width="1.1"/>`
    );
  },
  hitAreas: () => [{ control: 'toggle', x: 6, y: 6, w: 48, h: 30, action: 'toggle', label: '拨到另一边' }],
};

// ───────────────────────── 4 位拨码开关 ─────────────────────────

const DIP_Y = [10, 25, 40, 55];
const DIP_SLOT_X = 20;
const DIP_SLOT_W = 26;

const dip4Def: PartDef = {
  type: 'dip4',
  name: '4 位拨码开关',
  category: 'input',
  description: '第 i 位开关把脚 i 和脚 i+4 接通，常用来做地址/模式选择',
  refPrefix: 'SW',
  size: { w: 90, h: 70 },
  pins: [
    ...DIP_Y.map((y, i) => ({ name: String(i + 1), x: 0, y, kind: 'passive' as const, label: String(i + 1) })),
    ...DIP_Y.map((y, i) => ({ name: String(i + 5), x: 90, y, kind: 'passive' as const, label: String(i + 5) })),
  ],
  propDefs: [
    { key: 'on1', label: '上电第 1 位合上', type: 'check', help: '开始仿真的瞬间这一位就是 ON（和内置例程里手写 props.on 等效）' },
    { key: 'on2', label: '上电第 2 位合上', type: 'check', help: '开始仿真的瞬间这一位就是 ON' },
    { key: 'on3', label: '上电第 3 位合上', type: 'check', help: '开始仿真的瞬间这一位就是 ON' },
    { key: 'on4', label: '上电第 4 位合上', type: 'check', help: '开始仿真的瞬间这一位就是 ON' },
  ],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(8, 5, 74, 60, '#2e3136', 'rx="3"');
    for (let i = 0; i < 4; i++) {
      const y = DIP_Y[i];
      s += rectFill(DIP_SLOT_X, y - 4.5, DIP_SLOT_W, 9, '#17181c', 'rx="2" stroke="none"');
      // 默认全 OFF：白色拨块在左边
      s += rectFill(DIP_SLOT_X + 1.5, y - 3.5, 9, 7, '#d8dade', 'rx="1.5" stroke="none"');
      s += stub(0, y, 8, y) + stub(82, y, 90, y);
      s += mono(14, y + 2.5, String(i + 1), 7, SILK, 'start');
      s += mono(76, y + 2.5, String(i + 5), 7, SILK, 'end');
    }
    const pinList = [
      ...DIP_Y.map((y) => ({ x: 0, y })),
      ...DIP_Y.map((y) => ({ x: 90, y })),
    ];
    s += pins(pinList);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const positions = (state as { positions?: boolean[] })?.positions ?? [];
    let out = '';
    for (let i = 0; i < 4; i++) {
      if (positions[i] === true) {
        const y = DIP_Y[i];
        // ON：拨块滑到右边并变红，一眼能看出这一位开着
        out += rectFill(DIP_SLOT_X, y - 4.5, DIP_SLOT_W, 9, '#17181c', 'rx="2" stroke="none"');
        out += rectFill(DIP_SLOT_X + DIP_SLOT_W - 10.5, y - 3.5, 9, 7, '#ff6b5e', 'rx="1.5" stroke="none"');
      }
    }
    return out;
  },
  hitAreas: (_part: PartInst, _state: unknown) =>
    DIP_Y.map((y, i) => ({
      control: `bit:${i}`,
      x: 14,
      y: y - 6,
      w: 28,
      h: 12,
      action: 'toggle' as const,
      label: `第 ${i + 1} 位`,
    })),
};

// ───────────────────────── 4×4 矩阵键盘 ─────────────────────────

const KEYPAD_RY = [15, 40, 65, 90];
const KEYPAD_KEY = { x0: 22, y0: 12, w: 24, h: 18, dx: 28, dy: 22 };

const keypadDef: PartDef = {
  type: 'keypad4x4',
  name: '4×4 矩阵键盘',
  category: 'input',
  description: '16 个键排成 4×4。行线逐行扫低电平，读列线找按下的键',
  refPrefix: 'KB',
  size: { w: 150, h: 110 },
  pins: [
    ...KEYPAD_RY.map((y, i) => ({ name: `r${i + 1}`, x: 0, y, kind: 'passive' as const, label: `R${i + 1}`, description: `行线 ${i + 1}` })),
    ...KEYPAD_RY.map((y, i) => ({ name: `c${i + 1}`, x: 150, y, kind: 'passive' as const, label: `C${i + 1}`, description: `列线 ${i + 1}` })),
  ],
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(6, 4, 138, 100, '#26282d', 'rx="4"');
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const x = KEYPAD_KEY.x0 + c * KEYPAD_KEY.dx;
        const y = KEYPAD_KEY.y0 + r * KEYPAD_KEY.dy;
        s += rectFill(x, y, KEYPAD_KEY.w, KEYPAD_KEY.h, '#3a3d43', 'rx="3" stroke="#17181b" stroke-width="1"');
        // 键帽顶部一道高光
        s += `<line x1="${x + 3}" y1="${y + 2.5}" x2="${x + KEYPAD_KEY.w - 3}" y2="${y + 2.5}" stroke="#ffffff" stroke-width="1" opacity="0.13"/>`;
        s += mono(x + 12, y + 13, KEY_NAMES[r][c], 10, '#e8e6df');
      }
    }
    for (let i = 0; i < 4; i++) {
      s += stub(0, KEYPAD_RY[i], 6, KEYPAD_RY[i]);
      s += mono(9, KEYPAD_RY[i] - 1.8, `R${i + 1}`, 7, SILK, 'start');
      s += stub(144, KEYPAD_RY[i], 150, KEYPAD_RY[i]);
      s += mono(141, KEYPAD_RY[i] - 1.8, `C${i + 1}`, 7, SILK, 'end');
    }
    const pinList = [
      ...KEYPAD_RY.map((y) => ({ x: 0, y })),
      ...KEYPAD_RY.map((y) => ({ x: 150, y })),
    ];
    s += pins(pinList);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const pressed = (state as { pressed?: string[] })?.pressed ?? [];
    let out = '';
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (pressed.includes(KEY_NAMES[r][c])) {
          const x = KEYPAD_KEY.x0 + c * KEYPAD_KEY.dx;
          const y = KEYPAD_KEY.y0 + r * KEYPAD_KEY.dy;
          out += rectFill(x, y, KEYPAD_KEY.w, KEYPAD_KEY.h, '#ff5a4e', 'rx="3" stroke="#a3332b" stroke-width="1"');
          out += mono(x + 12, y + 13, KEY_NAMES[r][c], 10, '#ffffff');
        }
      }
    }
    return out;
  },
  hitAreas: (_part: PartInst, _state: unknown) => {
    const areas = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        areas.push({
          control: `key:${KEY_NAMES[r][c]}`,
          x: 22 + c * 28,
          y: 12 + r * 22,
          w: 24,
          h: 18,
          action: 'press' as const,
          label: KEY_NAMES[r][c],
        });
      }
    }
    return areas;
  },
};

// ───────────────────────── 蜂鸣器 ─────────────────────────

/** 蜂鸣器：黑色圆柱俯视 15°，顶面中心一个发声孔 */
function buzzerSvg(passive: boolean): (part: PartInst) => string {
  return (_part: PartInst): string => {
    let s = pathEl('M10 15 L10 44 A20 8 0 0 0 50 44 L50 15 Z', 'fill="#26282d"');
    s += `<ellipse cx="30" cy="15" rx="20" ry="6.5" fill="#3a3d42" stroke="${S}" stroke-width="1.4"/>`;
    s += `<ellipse cx="30" cy="15" rx="5.5" ry="2" fill="#101114" stroke="#55585e" stroke-width="0.8"/>`;
    s += text(30, 40, passive ? '无源' : '有源', 7.5, SILK);
    s += stub(15, 52, 15, 64) + stub(45, 52, 45, 64);
    s += text(9.5, 61, '+', 9, '#c0392b', 'start');
    s += text(40, 61, '–', 9, LABEL, 'start');
    s += pins([
      { x: 15, y: 64 },
      { x: 45, y: 64 },
    ]);
    return s;
  };
}

/** 蜂鸣器响：右侧两道声波弧 */
function buzzerState(_part: PartInst, state: unknown): string {
  const on = (state as { on?: boolean })?.on === true;
  if (!on) return '';
  return (
    pathEl('M47 13 A24 24 0 0 1 47 47', 'stroke="#d94f43" stroke-width="1.6" opacity="0.85"') +
    pathEl('M51.5 8.5 A30 30 0 0 1 51.5 51.5', 'stroke="#d94f43" stroke-width="1.3" opacity="0.45"')
  );
}

const buzzerActiveDef: PartDef = {
  type: 'buzzer_active',
  name: '有源蜂鸣器',
  category: 'output',
  description: '两端电压够（默认 3V）就一直响，频率固定',
  refPrefix: 'BZ',
  size: { w: 60, h: 64 },
  pins: [
    { name: '+', x: 15, y: 64, kind: 'passive', label: '+', description: '正极' },
    { name: '-', x: 45, y: 64, kind: 'passive', label: '-', description: '负极' },
  ],
  propDefs: [
    { key: 'frequency', label: '发声频率', type: 'number', min: 20, max: 20000, step: 100, unit: 'Hz' },
    { key: 'minVoltage', label: '起响电压', type: 'number', min: 0.5, max: 12, step: 0.5, unit: 'V' },
  ],
  defaultProps: { frequency: 2700, minVoltage: 3 },
  svg: buzzerSvg(false),
  svgState: buzzerState,
};

const buzzerPassiveDef: PartDef = {
  type: 'buzzer_passive',
  name: '无源蜂鸣器',
  category: 'output',
  description: '要自己输出方波才响，响的频率就是方波频率',
  refPrefix: 'BZ',
  size: { w: 60, h: 64 },
  pins: [
    { name: '+', x: 15, y: 64, kind: 'passive', label: '+', description: '正极' },
    { name: '-', x: 45, y: 64, kind: 'passive', label: '-', description: '负极' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: buzzerSvg(true),
  svgState: buzzerState,
};

// ───────────────────────── 直流电机 ─────────────────────────

const DCM = { cx: 40, cy: 28, r: 23 };

const dcmotorDef: PartDef = {
  type: 'dcmotor',
  name: '直流电机',
  category: 'output',
  description: '电压高低定快慢，正负反接就反转（带惯性）',
  refPrefix: 'M',
  size: { w: 80, h: 64 },
  pins: [
    { name: '+', x: 15, y: 64, kind: 'passive', label: '+', description: '正极' },
    { name: '-', x: 65, y: 64, kind: 'passive', label: '-', description: '负极' },
  ],
  propDefs: [
    { key: 'ratedVoltage', label: '额定电压', type: 'number', min: 1, max: 24, step: 0.5, unit: 'V' },
    { key: 'resistance', label: '绕组电阻', type: 'number', min: 1, max: 100, step: 1, unit: 'Ω', help: '电机真实的耗电大小。默认理想模式不耗电流；打开「真实负载」后引擎按这个电阻算电流——直接接单片机口线是带不动的，要用三极管驱动' },
  ],
  defaultProps: { ratedVoltage: 5, resistance: 10 },
  svg: (): string => {
    let s = circle(DCM.cx, DCM.cy, DCM.r, 'fill="#c3c8cf"');
    s += circle(DCM.cx, DCM.cy, DCM.r - 3.5, 'stroke="#9aa0a8" stroke-width="1"');
    s += circle(DCM.cx, DCM.cy, 7.5, 'fill="#6f757e" stroke="#33373d" stroke-width="1"');
    s += text(40, 49.5, 'M', 9, '#4a4f57');
    // 两根引出线弯到机身下沿，接端子小片
    s += pathEl(`M15 56 C15 50 18 46.5 23.5 44.2`);
    s += pathEl(`M65 56 C65 50 62 46.5 56.5 44.2`);
    s += rectFill(11, 48, 8, 8, '#8a8f96', 'rx="1"');
    s += rectFill(61, 48, 8, 8, '#8a8f96', 'rx="1"');
    s += stub(15, 56, 15, 64) + stub(65, 56, 65, 64);
    s += text(9, 61.5, '+', 9, '#c0392b', 'start');
    s += text(59, 61.5, '–', 9, LABEL, 'start');
    s += pins([
      { x: 15, y: 64 },
      { x: 65, y: 64 },
    ]);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const angle = (state as { angle?: number })?.angle ?? 0;
    // 三叶转子按引擎给的累计转角旋转（叶片几何固定，整体转）
    let out = `<g transform="rotate(${angle % 360} ${DCM.cx} ${DCM.cy})">`;
    for (let i = 0; i < 3; i++) {
      const a = ((i * 120 - 90) * Math.PI) / 180;
      const x1 = DCM.cx + 7 * Math.cos(a);
      const y1 = DCM.cy + 7 * Math.sin(a);
      const x2 = DCM.cx + 17 * Math.cos(a);
      const y2 = DCM.cy + 17 * Math.sin(a);
      out += line(x1, y1, x2, y2, 'stroke="#d94f43" stroke-width="3"');
      out += `<circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="1.7" fill="#b9362c" stroke="none"/>`;
    }
    out += `<circle cx="${DCM.cx}" cy="${DCM.cy}" r="2.6" fill="#33373d" stroke="none"/>`;
    out += `</g>`;
    return out;
  },
};

// ───────────────────────── 舵机 ─────────────────────────

const SERVO = { hx: 59, hy: 15, len: 23 }; // 输出轴中心 + 摆臂长

const servoDef: PartDef = {
  type: 'servo',
  name: '舵机 SG90',
  category: 'output',
  description: '按脉宽定角度：0.5ms → 0°，1.5ms → 90°，2.5ms → 180°（课本按 50Hz 给脉冲，仿真里别的刷新频率也认）',
  refPrefix: 'SG',
  size: { w: 110, h: 60 },
  pins: [
    { name: 'signal', x: 0, y: 15, kind: 'input', label: '信号', description: 'PWM 脉宽输入（课本按 50Hz）' },
    { name: 'vcc', x: 0, y: 30, kind: 'power', label: 'VCC', description: '5V' },
    { name: 'gnd', x: 0, y: 45, kind: 'power', label: 'GND', description: '地' },
  ],
  propDefs: [
    { key: 'minPulseUs', label: '0° 脉宽', type: 'number', min: 100, max: 2000, step: 50, unit: 'µs' },
    { key: 'maxPulseUs', label: '180° 脉宽', type: 'number', min: 1000, max: 3000, step: 50, unit: 'µs' },
  ],
  defaultProps: { minPulseUs: 500, maxPulseUs: 2500 },
  svg: (): string => {
    let s = rectFill(18, 8, 74, 46, '#3b6fb5', 'rx="3"');
    // 两侧安装耳
    s += rectFill(4, 14, 14, 26, '#3b6fb5', 'rx="2"');
    s += rectFill(92, 14, 14, 26, '#3b6fb5', 'rx="2"');
    // 顶部输出轴座
    s += rectFill(46, 2, 26, 14, '#2e5a92', 'rx="4"');
    s += circle(SERVO.hx, SERVO.hy, 6.5, 'fill="#234a77" stroke="#1a3a60" stroke-width="1"');
    s += line(SERVO.hx - 3.2, SERVO.hy, SERVO.hx + 3.2, SERVO.hy, 'stroke="#cfd8e6" stroke-width="1.1"');
    s += line(SERVO.hx, SERVO.hy - 3.2, SERVO.hx, SERVO.hy + 3.2, 'stroke="#cfd8e6" stroke-width="1.1"');
    s += text(56, 42, 'SG90', 10, '#dce8f8');
    // 三根引线：信号橙 / 电正红 / 地棕
    s += line(4, 15, 18, 15, 'stroke="#e8a33d" stroke-width="2"');
    s += line(4, 30, 18, 30, 'stroke="#d94436" stroke-width="2"');
    s += line(4, 45, 18, 45, 'stroke="#8a5a3a" stroke-width="2"');
    s += stub(0, 15, 4, 15) + stub(0, 30, 4, 30) + stub(0, 45, 4, 45);
    s += text(24, 12.8, '信号', 7, '#eaf0f8', 'start');
    s += mono(24, 27.8, 'VCC', 7, '#eaf0f8', 'start');
    s += mono(24, 42.8, 'GND', 7, '#eaf0f8', 'start');
    s += pins([
      { x: 0, y: 15 },
      { x: 0, y: 30 },
      { x: 0, y: 45 },
    ]);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const angle = (state as { angle?: number })?.angle ?? 0;
    const rad = ((angle - 90) * Math.PI) / 180;
    const x2 = SERVO.hx + SERVO.len * Math.cos(rad);
    const y2 = SERVO.hy + SERVO.len * Math.sin(rad);
    // 白色摆臂：先描一圈深色边，再画浅色臂身，末端一个小圆头
    return (
      `<circle cx="${SERVO.hx}" cy="${SERVO.hy}" r="4.5" fill="#e9eae4" stroke="#9aa0a8" stroke-width="1"/>` +
      line(SERVO.hx, SERVO.hy, x2, y2, 'stroke="#9aa0a8" stroke-width="5.5"') +
      line(SERVO.hx, SERVO.hy, x2, y2, 'stroke="#f2f3ee" stroke-width="3.4"') +
      `<circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="2.6" fill="#f2f3ee" stroke="#9aa0a8" stroke-width="1"/>`
    );
  },
};

// ───────────────────────── 步进电机 28BYJ-48 ─────────────────────────

const STEPPER_IN_Y = [10, 30, 50, 70];
const STP = { cx: 52, cy: 56, r: 26 }; // 电机机身

const stepperDef: PartDef = {
  type: 'stepper28byj48',
  name: '步进电机 28BYJ-48',
  category: 'output',
  description: '带 ULN2003 驱动板。IN1~IN4 按四拍/八拍时序给电平就转',
  refPrefix: 'ST',
  size: { w: 150, h: 100 },
  pins: [
    ...STEPPER_IN_Y.map((y, i) => ({ name: `in${i + 1}`, x: 0, y, kind: 'input' as const, label: `IN${i + 1}` })),
    { name: 'vcc', x: 150, y: 30, kind: 'power', label: 'VCC', description: '5V' },
    { name: 'gnd', x: 150, y: 50, kind: 'power', label: 'GND', description: '地' },
  ],
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(8, 4, 134, 92, '#2e7d4a', 'rx="4"');
    s += `<rect x="8" y="4" width="134" height="8" rx="4" fill="#ffffff" opacity="0.06" stroke="none"/>`;
    // 金属机身（减速电机）+ 前端齿轮箱
    s += circle(STP.cx, STP.cy, STP.r, 'fill="#cfd3d9"');
    s += circle(STP.cx, STP.cy, STP.r - 4.5, 'stroke="#9aa0a8" stroke-width="1"');
    s += circle(STP.cx, STP.cy, 10, 'fill="#b9bec6" stroke="#6f757e" stroke-width="1"');
    s += `<circle cx="${STP.cx}" cy="${STP.cy}" r="3.4" fill="#55585e" stroke="none"/>`;
    for (const [dx, dy] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) {
      s += `<circle cx="${STP.cx + dx}" cy="${STP.cy + dy}" r="1.3" fill="#8a8f96" stroke="none"/>`;
    }
    // ULN2003 驱动芯片 + 四路指示灯位
    s += rectFill(94, 18, 44, 26, '#23252a', 'rx="2"');
    s += mono(116, 34, 'ULN2003', 7.5, '#d6dae0');
    for (let i = 0; i < 4; i++) {
      s += `<circle cx="${99 + i * 11}" cy="58" r="2.4" fill="#7d2f2a" stroke="#4a1d1a" stroke-width="0.8"/>`;
    }
    s += text(96, 74, 'IN1~IN4 指示', 7, '#dfe5da', 'start', 'opacity="0.75"');
    for (const [i, y] of STEPPER_IN_Y.entries()) {
      s += stub(0, y, 8, y);
      s += mono(14, y + 2.5, `IN${i + 1}`, 7, '#dfe5da', 'start');
    }
    s += stub(142, 30, 150, 30) + stub(142, 50, 150, 50);
    s += mono(138, 27.5, 'VCC', 7, '#dfe5da', 'end');
    s += mono(138, 47.5, 'GND', 7, '#dfe5da', 'end');
    const pinList = [
      ...STEPPER_IN_Y.map((y) => ({ x: 0, y })),
      { x: 150, y: 30 },
      { x: 150, y: 50 },
    ];
    s += pins(pinList);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const st = (state ?? {}) as { angle?: number; levels?: boolean[] };
    const angle = st.angle ?? 0;
    const rad = (angle % 360) * (Math.PI / 180);
    const x2 = STP.cx + 19 * Math.cos(rad);
    const y2 = STP.cy + 19 * Math.sin(rad);
    // 白色指针在金属面上转，端头一点红
    let out =
      line(STP.cx, STP.cy, x2, y2, 'stroke="#e8b4a6" stroke-width="4.5"') +
      line(STP.cx, STP.cy, x2, y2, 'stroke="#f2e8dc" stroke-width="2.6"') +
      `<circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="2.2" fill="#d94f43" stroke="none"/>` +
      `<circle cx="${STP.cx}" cy="${STP.cy}" r="2.4" fill="#55585e" stroke="none"/>`;
    // IN1~IN4 指示灯：输入脚是高电平的那几颗亮（画法和 74HC595 的输出灯一样）。
    // 静态层本来就是暗红灯，灭的不用画。
    const levels = st.levels ?? [];
    for (let i = 0; i < 4; i++) {
      if (levels[i]) {
        const cx = 99 + i * 11;
        out += glow(cx, 58, 2.4, '#ff6b5e') + `<circle cx="${cx}" cy="58" r="2.4" fill="#ff5240" stroke="none"/>`;
      }
    }
    return out;
  },
};

// ───────────────────────── 74HC595 ─────────────────────────

const HC595_Q_Y = [10, 20, 30, 40, 50, 60, 70, 80];

const hc595Def: PartDef = {
  type: 'hc595',
  name: '74HC595',
  category: 'logic',
  description: '串入并出移位寄存器：3 个口线扩出 8 个输出，点数码管/点阵神器',
  refPrefix: 'U',
  size: { w: 130, h: 100 },
  pins: [
    { name: 'ds', x: 0, y: 10, kind: 'input', label: 'DS', description: '串行数据' },
    { name: 'shcp', x: 0, y: 25, kind: 'input', label: 'SHCP', description: '移位时钟（上升沿移一位）' },
    { name: 'stcp', x: 0, y: 40, kind: 'input', label: 'STCP', description: '锁存时钟（上升沿输出）' },
    { name: 'oe', x: 0, y: 55, kind: 'input', label: '/OE', description: '输出使能（低有效，接地常开）' },
    { name: 'mr', x: 0, y: 70, kind: 'input', label: '/MR', description: '复位（低有效，接 VCC）' },
    { name: 'q7s', x: 0, y: 85, kind: 'output', label: 'Q7S', description: '串行输出（级联用）' },
    ...HC595_Q_Y.map((y, i) => ({ name: `q${i}`, x: 130, y, kind: 'output' as const, label: `Q${i}` })),
  ],
  propDefs: [],
  defaultProps: {},
  svg: (): string => {
    let s = rectFill(14, 4, 102, 92, '#23252a', 'rx="3"');
    // 顶部方向缺口 + 1 脚圆点：一眼认出是 DIP 芯片
    s += `<path d="M60 4 A5 5 0 0 0 70 4 Z" fill="#1a1c20" stroke="#55585e" stroke-width="1"/>`;
    s += `<circle cx="19" cy="9" r="1.7" fill="#8a8f96" stroke="none"/>`;
    s += mono(65, 50, '74HC595', 11, '#d6dae0');
    s += text(65, 63, '8 位移位寄存器', 7, '#8a8f96');
    const left = [
      { y: 10, t: 'DS' },
      { y: 25, t: 'SHCP' },
      { y: 40, t: 'STCP' },
      { y: 55, t: '/OE' },
      { y: 70, t: '/MR' },
      { y: 85, t: 'Q7S' },
    ];
    for (const l of left) {
      s += stub(0, l.y, 14, l.y);
      s += mono(20, l.y + 2.8, l.t, 7, '#c9ccd2', 'start');
    }
    for (let i = 0; i < 8; i++) {
      s += stub(116, HC595_Q_Y[i], 130, HC595_Q_Y[i]);
      s += mono(112, HC595_Q_Y[i] + 2.8, `Q${i}`, 7, '#c9ccd2', 'end');
    }
    const pinList = [
      { x: 0, y: 10 },
      { x: 0, y: 25 },
      { x: 0, y: 40 },
      { x: 0, y: 55 },
      { x: 0, y: 70 },
      { x: 0, y: 85 },
      ...HC595_Q_Y.map((y) => ({ x: 130, y })),
    ];
    s += pins(pinList);
    return s;
  },
  svgState: (_part: PartInst, state: unknown): string => {
    const outputs = (state as { outputs?: boolean[] })?.outputs ?? [];
    let out = '';
    for (let i = 0; i < 8; i++) {
      const cx = 122;
      const cy = HC595_Q_Y[i];
      if (outputs[i]) out += glow(cx, cy, 2.8, '#ff6b5e') + `<circle cx="${cx}" cy="${cy}" r="2.8" fill="#ff5240" stroke="none"/>`;
      else out += `<circle cx="${cx}" cy="${cy}" r="2.8" fill="#6f757e" stroke="none"/>`;
    }
    return out;
  },
};

// ───────────────────────── USB 转串口 ─────────────────────────

const uartDef: PartDef = {
  type: 'uart',
  name: 'USB 转串口',
  category: 'comm',
  description: '串口终端：TXD 接单片机 RXD（P3.0），RXD 接 TXD（P3.1），GND 共地',
  refPrefix: 'USB',
  size: { w: 120, h: 70 },
  pins: [
    { name: 'txd', x: 0, y: 15, kind: 'output', label: 'TXD', description: '模块发给单片机（接 P3.0）' },
    { name: 'rxd', x: 0, y: 35, kind: 'input', label: 'RXD', description: '模块收单片机的（接 P3.1）' },
    { name: 'gnd', x: 0, y: 55, kind: 'power', label: 'GND', description: '和单片机共地' },
  ],
  propDefs: [
    { key: 'defaultBaud', label: '默认波特率', type: 'number', min: 300, max: 115200, step: 300, unit: 'bps' },
    { key: 'autoBaud', label: '自动测波特率', type: 'check', help: '按起始位宽度自动估' },
  ],
  defaultProps: { defaultBaud: 9600, autoBaud: true },
  svg: (): string => {
    let s = rectFill(4, 4, 112, 62, '#2f6fb3', 'rx="3"');
    s += `<rect x="4" y="4" width="112" height="6" rx="3" fill="#ffffff" opacity="0.07" stroke="none"/>`;
    s += `<circle cx="84" cy="10" r="2" fill="none" stroke="#9aa0a8" stroke-width="1"/>`;
    // USB-A 母座（金属壳 + 内黑 + 两排触点）
    s += rectFill(90, 18, 24, 34, '#9aa2ab', 'rx="1.5"');
    s += rectFill(94, 22, 16, 26, '#23252a', 'rx="1" stroke="none"');
    s += rectFill(95.5, 26.5, 13, 2.6, '#d9c26a', 'rx="0.5" stroke="none"');
    s += rectFill(95.5, 41, 13, 2.6, '#d9c26a', 'rx="0.5" stroke="none"');
    s += text(50, 20, 'USB→串口', 9, '#eaf2fc');
    // CH340 芯片 + 晶振
    s += rectFill(30, 34, 38, 16, '#23252a', 'rx="1.5"');
    s += mono(49, 45, 'CH340', 7, '#d6dae0');
    s += rectFill(72, 38, 10, 8, '#c3c8cf', 'rx="1" stroke-width="1"');
    // 引脚名丝印（模块小板上的印字颜色）
    s += mono(12, 17.5, 'TXD', 7.5, '#ffd24a', 'start');
    s += mono(12, 37.5, 'RXD', 7.5, '#7ee08a', 'start');
    s += mono(12, 57.5, 'GND', 7.5, '#cfd3da', 'start');
    s += stub(0, 15, 4, 15) + stub(0, 35, 4, 35) + stub(0, 55, 4, 55);
    s += pins([
      { x: 0, y: 15 },
      { x: 0, y: 35 },
      { x: 0, y: 55 },
    ]);
    return s;
  },
};

export { buttonDef, sw3Def, dip4Def, keypadDef, buzzerActiveDef, buzzerPassiveDef, dcmotorDef, servoDef, stepperDef, hc595Def, uartDef, KEYPAD_RY };
