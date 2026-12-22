/**
 * 元件插座的总表：这里列出每个芯片文件导出的那组元件。占位文件先导出空数组（并进来等于没加），
 * 做那个芯片的那一路只改自己的文件。顺序 = 元件库面板里「传感 · 时钟 · 存储」一栏的显示顺序。
 */
import type { ExtraPart } from './types';
import { SENSOR_PARTS } from './sensor';
import { DS18B20_PARTS } from './ds18b20';
import { DS1302_PARTS } from './ds1302';
import { AT24C02_PARTS } from './at24c02';
import { PCF8591_PARTS } from './pcf8591';
import { IR_PARTS } from './ir';
// 0.4.5 加的 9 个（2026-12-20 晚）：先登记空占位，各路把自己那个文件换成真的（work\Q\v045\BRIEF.md）
import { RESPACK_PARTS } from './respack';
import { CRYSTAL_PARTS } from './crystal';
import { CAPACITOR_PARTS } from './capacitor';
import { RGBLED_PARTS } from './rgbled';
import { RELAY_PARTS } from './relay';
import { HC138_PARTS } from './hc138';
import { ULN2003_PARTS } from './uln2003';
import { HCSR04_PARTS } from './hcsr04';
import { ADC0832_PARTS } from './adc0832';

export const EXTRA_PARTS: ExtraPart[] = [
  ...SENSOR_PARTS,
  ...DS18B20_PARTS,
  ...DS1302_PARTS,
  ...AT24C02_PARTS,
  ...PCF8591_PARTS,
  ...IR_PARTS,
  ...RESPACK_PARTS,
  ...CRYSTAL_PARTS,
  ...CAPACITOR_PARTS,
  ...RGBLED_PARTS,
  ...RELAY_PARTS,
  ...HC138_PARTS,
  ...ULN2003_PARTS,
  ...HCSR04_PARTS,
  ...ADC0832_PARTS,
];
