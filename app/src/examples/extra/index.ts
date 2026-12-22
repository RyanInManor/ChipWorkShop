/**
 * 例程插座的总表：这里列出每个文件导出的那组例程，examples/index.ts 自动并进内置例程清单（排在最后）。
 * 多人并行加例程时各写各的文件、不改 index.ts；占位文件先导出空数组。
 */
import type { Example } from '../types';
import { SYNTH_DISPLAY_EXAMPLES } from './synth-display';
import { SYNTH_KEY_EXAMPLES } from './synth-key';
import { CHIP_DS1302_EXAMPLES } from './chip-ds1302';
import { CHIP_DS18B20_EXAMPLES } from './chip-ds18b20';
import { CHIP_IR_EXAMPLES } from './chip-ir';
import { CHIP_24C02_EXAMPLES } from './chip-24c02';
import { CHIP_PCF8591_EXAMPLES } from './chip-pcf8591';
import { WDT_EXAMPLES } from './wdt';
// 0.4.5 加的（2026-12-20 晚）：9 个新元件的例程，先登记空占位（work\Q\v045\BRIEF.md）
import { RESPACK_EXAMPLES } from './part-respack';
import { CRYSTAL_EXAMPLES } from './part-crystal';
import { CAPACITOR_EXAMPLES } from './part-capacitor';
import { RGBLED_EXAMPLES } from './part-rgbled';
import { RELAY_EXAMPLES } from './part-relay';
import { HC138_EXAMPLES } from './part-hc138';
import { ULN2003_EXAMPLES } from './part-uln2003';
import { HCSR04_EXAMPLES } from './part-hcsr04';
import { ADC0832_EXAMPLES } from './part-adc0832';

export const EXTRA_EXAMPLES: Example[] = [
  ...SYNTH_DISPLAY_EXAMPLES,
  ...SYNTH_KEY_EXAMPLES,
  ...CHIP_DS1302_EXAMPLES,
  ...CHIP_DS18B20_EXAMPLES,
  ...CHIP_IR_EXAMPLES,
  ...CHIP_24C02_EXAMPLES,
  ...CHIP_PCF8591_EXAMPLES,
  ...WDT_EXAMPLES,
  ...RESPACK_EXAMPLES,
  ...CRYSTAL_EXAMPLES,
  ...CAPACITOR_EXAMPLES,
  ...RGBLED_EXAMPLES,
  ...RELAY_EXAMPLES,
  ...HC138_EXAMPLES,
  ...ULN2003_EXAMPLES,
  ...HCSR04_EXAMPLES,
  ...ADC0832_EXAMPLES,
];
