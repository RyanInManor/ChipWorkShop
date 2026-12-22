/**
 * 8051/8052 内核 —— 对外出口。
 * 实现在 mcs51.ts（指令/定时器/串口/中断），静态表在 tables.ts，反汇编在 disasm.ts，HEX 装载在 hex.ts。
 */
import { OPCODE_CYCLES as TABLE } from './tables';

export { MCS51 } from './mcs51';

export * from './types';

/**
 * 每个操作码的参考机器周期数（8051：1 / 2 / 4；MUL、DIV 是 4；0xA5 未定义按 1 周期）。
 * 测试用它核对，反汇编 / 调试器也可能用。
 */
export const OPCODE_CYCLES: Uint8Array = TABLE;
