/**
 * 内置例程清单：每个例程 = 一段课本风格的 Keil 代码 + 一张接好的电路。
 * 基础 11 个在 basic.ts，其余各自一个文件；在这里登记后界面和自测工具就能看到。
 * 自测：node tools/run-example.mjs --id <例程id>
 */
import type { Example } from './types';
import { BASIC_EXAMPLES } from './basic';
import { SEG4_EXAMPLE } from './seg4';
import { DCMOTOR_EXAMPLE } from './dcmotor';
import { KEYPAD_EXAMPLE } from './keypad';
import { DOTMATRIX_EXAMPLE } from './dotmatrix';
import { DIPFLOW_EXAMPLE } from './dipflow';
import { MATRIX595_EXAMPLE } from './matrix595';
import { LCD1602_EXAMPLE } from './lcd1602';
import { EXTRA_EXAMPLES } from './extra';

export const EXAMPLES: Example[] = [
  ...BASIC_EXAMPLES,
  SEG4_EXAMPLE,
  LCD1602_EXAMPLE,
  MATRIX595_EXAMPLE,
  KEYPAD_EXAMPLE,
  DOTMATRIX_EXAMPLE,
  DCMOTOR_EXAMPLE,
  DIPFLOW_EXAMPLE,
  // 插座：别的文件里的例程自动并进来（多人并行加例程时各写各的文件，见 extra\index.ts）
  ...EXTRA_EXAMPLES,
];

export type { Example };
