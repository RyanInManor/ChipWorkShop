/**
 * 元件库注册表：类型 id → PartDef（界面用）+ 设备工厂（引擎用），还有元件库的显示顺序。
 */
import type { Device } from '../internal/device';
import { EXTRA_PARTS } from './extra';
import type { PartDef, PartInst } from '../types';
import {
  BipolarDevice,
  GndDevice,
  LedDevice,
  McuDevice,
  PotDevice,
  ResistorDevice,
  VccDevice,
} from './basic-dev';
import {
  Matrix8x8Device,
  Lcd1602Device,
  SevenSeg1Device,
  SevenSeg4Device,
} from './display-dev';
import {
  ButtonDevice,
  BuzzerActiveDevice,
  BuzzerPassiveDevice,
  Dip4Device,
  DcMotorDevice,
  Keypad4x4Device,
  ServoDevice,
  StepperDevice,
  Sw3Device,
} from './io-dev';
import { Hc595Device, UartDevice } from './logic-comm-dev';
import {
  gndDef,
  ledDef,
  mcuDef,
  npnDef,
  potDef,
  pnpDef,
  resistorDef,
  vccDef,
} from './defs-basic';
import { junctionDef } from './defs-junction';
import { lcdDef, matrixDef, sevenseg1Def, sevenseg4Def } from './defs-display';
import {
  buttonDef,
  buzzerActiveDef,
  buzzerPassiveDef,
  dcmotorDef,
  dip4Def,
  hc595Def,
  keypadDef,
  servoDef,
  stepperDef,
  sw3Def,
  uartDef,
} from './defs-io';

/** 元件库显示顺序（左边的元件库面板按这个排）。接线点不是元件，不进这个清单（listParts / 元件库 / 帮助页都不显示它） */
const DEFS: PartDef[] = [
  mcuDef,
  vccDef,
  gndDef,
  resistorDef,
  potDef,
  ledDef,
  npnDef,
  pnpDef,
  sevenseg1Def,
  sevenseg4Def,
  lcdDef,
  matrixDef,
  buttonDef,
  sw3Def,
  dip4Def,
  keypadDef,
  buzzerActiveDef,
  buzzerPassiveDef,
  dcmotorDef,
  servoDef,
  stepperDef,
  hc595Def,
  uartDef,
];

/**
 * 元件库：类型 id → 定义。接线点**不在这里**（12-17 接线点）——它是隐形元件，进总表的话
 * 「遍历全部元件」的地方（元件哲理、猜画元件、帮助页）都会把它当真元件；引擎和界面在查定义的
 * 两个入口（partDefOrNull / 界面的 defOf）单独认它。
 */
/** 内置元件 + 插座里的元件（parts\extra\：多人并行加元件时各写各的文件，见那里的 types.ts） */
const ALL_DEFS: PartDef[] = [...DEFS, ...EXTRA_PARTS.map((p) => p.def)];

export const PART_DEFS: Readonly<Record<string, PartDef>> = Object.fromEntries(ALL_DEFS.map((d) => [d.type, d]));

/** 按分类列元件类型（界面元件库用），顺序就是显示顺序 */
export function listParts(): PartDef[] {
  return ALL_DEFS;
}

/** 引擎内部：查定义（查不到返回 null）。接线点在这里放行：它的引脚要进并查集，但没有工厂（不建设备） */
export function partDefOrNull(type: string): PartDef | null {
  if (Object.prototype.hasOwnProperty.call(PART_DEFS, type)) return PART_DEFS[type];
  return type === junctionDef.type ? junctionDef : null;
}

const FACTORIES: Record<string, (part: PartInst) => Device> = {
  vcc: (p) => new VccDevice(p),
  gnd: (p) => new GndDevice(p),
  resistor: (p) => new ResistorDevice(p),
  pot: (p) => new PotDevice(p),
  led: (p) => new LedDevice(p),
  npn: (p) => new BipolarDevice(p, false),
  pnp: (p) => new BipolarDevice(p, true),
  stc89c52rc: (p) => new McuDevice(p),
  sevenseg1: (p) => new SevenSeg1Device(p),
  sevenseg4: (p) => new SevenSeg4Device(p),
  lcd1602: (p) => new Lcd1602Device(p),
  matrix8x8: (p) => new Matrix8x8Device(p),
  button: (p) => new ButtonDevice(p),
  sw3: (p) => new Sw3Device(p),
  dip4: (p) => new Dip4Device(p),
  keypad4x4: (p) => new Keypad4x4Device(p),
  buzzer_active: (p) => new BuzzerActiveDevice(p),
  buzzer_passive: (p) => new BuzzerPassiveDevice(p),
  dcmotor: (p) => new DcMotorDevice(p),
  servo: (p) => new ServoDevice(p),
  stepper28byj48: (p) => new StepperDevice(p),
  hc595: (p) => new Hc595Device(p),
  uart: (p) => new UartDevice(p),
};

/** 引擎内部：给一个元件实例造对应的运行模型 */
const EXTRA_BY_TYPE = new Map(EXTRA_PARTS.map((p) => [p.def.type, p] as const));

export function createDevice(part: PartInst): Device | null {
  const extra = EXTRA_BY_TYPE.get(part.type); // 插座里的元件先查
  if (extra) return extra.create(part);
  const f = FACTORIES[part.type];
  return f ? f(part) : null;
}
