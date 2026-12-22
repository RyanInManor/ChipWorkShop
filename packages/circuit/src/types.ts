/**
 * SNCC · 电路引擎（@sncc/circuit）对外的接口约定。
 * 使用方：仿真工作线程（app 里的 sim.worker，把内核和电路接在一起）和界面（画布、属性面板）。
 * 这个文件是三方约定：改它之前先和主会话说。
 */

// ───────────────────────── 存盘格式（界面 ↔ 引擎）─────────────────────────

export interface CircuitDoc {
  version: 1;
  parts: PartInst[];
  wires: Wire[];
  /** 画布上的文字注释 */
  notes?: Note[];
}

export interface PartInst {
  id: string;
  /** 元件类型，比如 'led'、'resistor'、'stc89c52rc' */
  type: string;
  /** 元件原点在画布上的坐标 */
  x: number;
  y: number;
  /**
   * 界面用：元件顺时针转了几个 90°（0~3）。不填 = 不转（0）。
   * 只影响画出来的外观、引脚在画布上的位置和可点热区，电气连接关系不变（引擎不看这个字段）。
   * 和 flip 的先后：先在元件原来的外框里按 flip 镜像，再绕外框中心顺时针转 rot 个 90°；
   * 转到 90°/270° 时元件在画布上占的宽高对调（界面用 circuitUtil.partSize 拿占位大小，
   * 编辑动作 rotateParts 负责调整 x/y 让元件中心原地不动）。
   */
  rot?: 0 | 1 | 2 | 3;
  /**
   * 界面用：元件的镜像翻转（h = 左右镜像，v = 上下镜像）。不填 = 不翻。
   * 只影响画出来的外观和引脚在画布上的位置（引脚在元件局部坐标里跟着镜像），
   * 电气连接关系不变（引擎不看这个字段）。先于 rot 生效（见上面 rot 的注释）。
   */
  flip?: { h?: boolean; v?: boolean };
  /** 显示名；不填由界面按类型自动编号（R1、LED1、U1…） */
  label?: string;
  props?: Record<string, string | number | boolean>;
}

export interface PinRef {
  part: string;
  pin: string;
}

export interface Wire {
  id: string;
  a: PinRef;
  b: PinRef;
  /** 界面用的颜色（可选） */
  color?: string;
  /** 界面用：连线依次经过的中间拐点（画布坐标）。不填由界面自动走线。引擎不看这个 */
  via?: Array<[number, number]>;
}

export interface Note {
  id: string;
  x: number;
  y: number;
  text: string;
}

// ───────────────────────── 元件库定义 ─────────────────────────

export type PartCategory =
  | 'mcu'
  | 'power'
  | 'basic'
  | 'display'
  | 'input'
  | 'output'
  | 'logic'
  | 'comm'
  | 'sense';

/**
 * 引脚的电气身份。
 * passive  两头都一样（电阻、按键、LED）
 * input    只收不发（数码管的段脚、LCD 的数据脚、步进驱动的 IN 脚）
 * output   只发不收（串口模块的 TXD）
 * io       又收又发（MCU 的口线、LCD 数据脚做读忙标志、74HC595 的输出）
 * power    电源脚
 */
export type PinKind = 'passive' | 'input' | 'output' | 'io' | 'power';

export interface PinDef {
  /** 元件内唯一，存盘时用它引用引脚 */
  name: string;
  /** 引脚端点在元件局部坐标里的位置（元件原点为 (0,0)），连线画到这里 */
  x: number;
  y: number;
  kind: PinKind;
  /** 画在引脚旁的短标签，比如 "P1.0"、"A" */
  label: string;
  /** 给新手看的一句话说明（悬停提示） */
  description?: string;
}

export type PropType = 'number' | 'select' | 'text' | 'check';

export interface PropDef {
  key: string;
  /** 中文标签 */
  label: string;
  type: PropType;
  /** type=select 时的选项 */
  options?: Array<{ value: string | number; label: string }>;
  /** type=number 时 */
  min?: number;
  max?: number;
  step?: number;
  /** 单位，比如 "Ω"、"Hz" */
  unit?: string;
  help?: string;
}

export interface PartDef {
  /** 元件类型 id（小写英文，存盘用） */
  type: string;
  /** 中文名 */
  name: string;
  category: PartCategory;
  description: string;
  pins: PinDef[];
  /** 自动编号前缀 */
  refPrefix: string;
  propDefs: PropDef[];
  defaultProps: Record<string, string | number | boolean>;
  /** 元件占位大小（局部坐标，原点在左上角区域，x 向右 y 向下） */
  size: { w: number; h: number };
  /**
   * 静态外观：返回一段 SVG 片段（不含 <svg> 根，局部坐标，原点 (0,0)）。画在状态层下面。
   * 可以依赖 props（比如电阻上标出阻值）。必须是合法的 SVG 内层标记，用到的 id 要带元件类型前缀，避免撞名。
   */
  svg: (part: PartInst) => string;
  /** 运行态叠加层：灯亮、数码管段亮、LCD 字、电机转……画在静态层上面。不填表示没有动态外观 */
  svgState?: (part: PartInst, state: unknown) => string;
  /** 可点可拖的区域（按键、开关、电位器旋钮、矩阵键盘的键）。界面只负责把鼠标事件换算成 control 调用 */
  hitAreas?: (part: PartInst, state: unknown) => HitArea[];
}

export interface HitArea {
  /** 传给 setControl 的 control 名 */
  control: string;
  /** 局部坐标下的矩形 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 'press' = 按住有效、松开复原；'toggle' = 点一下切换；'drag' = 横向拖动改数值（0~1） */
  action: 'press' | 'toggle' | 'drag';
  /** 提示文字（可选） */
  label?: string;
}

// ───────────────────────── 运行态（引擎 → 界面）─────────────────────────

export interface LedState {
  on: boolean;
  /** 电流 mA */
  current: number;
  /** 电流过大烧了（本次仿真内一直灭，直到复位） */
  burnt: boolean;
}

/** 一位 / 四位数码管：下标 0~7 = A B C D E F G DP */
export interface SevenSegState {
  segments: boolean[];
  /** 四位时：每个位选脚是否选通 */
  digits?: boolean[];
}

export interface Lcd1602State {
  /** 两行，各 16 个字符（没写到的地方是空格） */
  lines: string[];
  cursorVisible: boolean;
  cursorBlink: boolean;
  cursorRow: number;
  cursorCol: number;
}

/** 8×8 点阵：8 个字节，每行一个，bit7 在最左 */
export interface MatrixState {
  rows: number[];
}

export interface BuzzerState {
  on: boolean;
  /** 响的频率 Hz（0 = 不响） */
  frequency: number;
}

/** 直流电机：speed 归一化到 -1~1（符号是方向），angle 是累计转角（度，给界面转风扇用） */
export interface DcMotorState {
  speed: number;
  angle: number;
}

export interface ServoState {
  /** 当前角度 0~180 */
  angle: number;
  /** 目标角度 0~180 */
  targetAngle: number;
}

export interface StepperState {
  /** 当前角度（度） */
  angle: number;
}

export interface SwitchState {
  closed: boolean;
}

export interface DipSwitchState {
  positions: boolean[];
}

export interface PotState {
  /** 0~1 */
  ratio: number;
}

export interface KeypadState {
  /** 正按着的键名，比如 ["5"] */
  pressed: string[];
}

export interface SevenSeg595State {
  outputs: boolean[];
}

/** 每个引脚：电压（V，浮空时 NaN）和逻辑电平 */
export interface PinState {
  voltage: number;
  /** 0 / 1 / 'Z'（浮空） */
  logic: 0 | 1 | 'Z';
  /** 从元件流出的电流（mA），方向由引擎统一约定：正 = 从引脚流出元件 */
  current: number;
}

export interface PartRuntimeState {
  /** 引脚状态，键是引脚名 */
  pins: Record<string, PinState>;
  /** 各类型自己的状态（上面的 XxxState 之一） */
  view: unknown;
}

/** 电路诊断（给界面“哪里不对”提示用） */
export interface CircuitIssue {
  partId?: string;
  pin?: string;
  severity: 'error' | 'warning';
  message: string;
}

// ───────────────────────── 仿真引擎 ─────────────────────────

export interface CircuitSimOptions {
  /** 电源电压，默认 5 */
  vcc?: number;
  /**
   * 浮空引脚被读时的逻辑值：'keep' 沿用上一次的值（默认）、'0'、'1'、'random'
   */
  floatingRead?: 'keep' | '0' | '1' | 'random';
}

export type CircuitEvent =
  /** 串口模块收到了单片机发来的一个字节（界面往终端里打） */
  | { type: 'serial-tx'; text: string }
  /** 出现 / 消失了一条电路诊断 */
  | { type: 'issue'; issue: CircuitIssue | null };

/** 串口模块的波特率检测出来的结果 / 透传给界面 */
export interface SerialPortView {
  /** 最近一次收发的波特率（Hz），0 = 还没通信过 */
  baud: number;
}

export interface CircuitListener {
  (event: CircuitEvent): void;
}

/** 引擎里当前所有元件的运行态，键是元件 id */
export type PartStateMap = Record<string, PartRuntimeState>;

export declare class CircuitSim {
  constructor(options?: CircuitSimOptions);

  /** 装入 / 重建电路。会停掉仿真、清空运行态 */
  load(doc: CircuitDoc): void;

  /** 开始 / 重新开始仿真（复位所有元件状态，cycle 从 0 算） */
  start(clockHz: number): void;

  /** 停止仿真（运行态冻结） */
  stop(): void;

  /** 仿真中 */
  readonly running: boolean;

  /**
   * 用户操作：按下按键 / 拨开关 / 拖电位器 / 按矩阵键盘的键。
   * control 和 hitAreas 里的对得上；value：press=true/false，toggle 忽略，drag=0~1。
   * 矩阵键盘固定 control='key:<键名>'。
   */
  setControl(partId: string, control: string, value: unknown): void;

  /**
   * 单片机内核改写了端口锁存器（对接 McuIo.writePort）。
   * 电路里 id 为 mcuId 的单片机元件（类型 'stc89c52rc'）对应引脚的驱动会跟着变，并立刻重新求解受影响的网络。
   */
  onMcuPortWrite(mcuId: string, port: number, latch: number, cycle: number): void;

  /**
   * 给单片机内核读引脚电平用（对接 McuIo.readPort）。必须很快：用最近一次求解的缓存结果，
   * 不能每次都解方程。浮空引脚按 floatingRead 策略给值。
   */
  readMcuPort(mcuId: string, port: number, cycle: number): number;
  /** 和 readMcuPort 一样，但只是“看一眼”（调试快照用），不计入“悬空被读”诊断 */
  peekMcuPort?(mcuId: string, port: number, cycle: number): number;

  /**
   * 单片机引脚被片上外设接管（约定于 2026-12-16，主会话补）。
   * 典型场景：串口发送时 TXD（P3.1）输出的是移位寄存器里的电平，和口线锁存器无关。
   * @param pin 引脚名，比如 'P31'
   * @param level 0 / 1 = 强推挽输出（高 ≈ 50Ω 上拉到 VCC，低 ≈ 50Ω 下拉到地）；null = 交还给口线锁存器
   */
  setMcuPinDrive(mcuId: string, pin: string, level: 0 | 1 | null, cycle: number): void;

  /**
   * 推进到某个机器周期：处理到点的定时事件（LCD 指令执行完、串口模块的下一个位、舵机的到位……），
   * 需要的话重新求解。仿真循环的写法：先跑到 nextEventCycle() 和目标里的较小者，再调 advance。
   */
  advance(cycle: number): void;

  /** 下一个定时事件所在的机器周期；没有就是 Infinity */
  nextEventCycle(): number;

  /** 每个机器周期 1/12 秒…… 传进来的是内核那边的机器周期序号；把振荡频率告诉引擎（start 时已给） */

  /** 当前所有元件的运行态（界面每次刷新取一次；对象是新分配的，界面可以随便持有） */
  getStates(): PartStateMap;

  /** 当前电路诊断（短路、LED 过流、浮空输入……） */
  getIssues(): CircuitIssue[];

  /** 所有元件的引脚电压 / 逻辑电平快照，键是 `${partId}:${pinName}`（示波器 / 逻辑分析仪用） */
  probeAll(): Record<string, PinState>;

  /** 界面往串口模块的发送缓冲里塞一段文本（模块会按它测到的波特率一位一位发到 RXD 脚上） */
  serialSend(partId: string, text: string): void;

  /** 串口模块最近测到的波特率 */
  serialView(partId: string): SerialPortView;

  /** 订阅串口输出等事件；返回退订函数 */
  subscribe(listener: CircuitListener): () => void;
}

/** 元件库：类型 id → 定义 */
export declare const PART_DEFS: Readonly<Record<string, PartDef>>;

/** 按分类列元件类型（界面元件库用），顺序就是显示顺序 */
export declare function listParts(): PartDef[];
