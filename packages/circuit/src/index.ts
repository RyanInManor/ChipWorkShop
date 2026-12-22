/**
 * 电路引擎 —— 公开接口（实现在 internal/ 和 parts/ 里）。
 * 导出名和约定一致：CircuitSim、PART_DEFS、listParts，外加 types.ts 的全部类型。
 */
export * from './types';

export { CircuitSim } from './internal/engine';
export { PART_DEFS, listParts } from './parts/registry';
export { realism, setRealism, LCD_POWER_UP_WAIT_MS, type RealismSettings } from './realism';
export { JUNCTION_TYPE, JUNCTION_PIN, junctionDef } from './parts/defs-junction';
export { sameWiring } from './wiring-eq';
