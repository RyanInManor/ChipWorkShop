/**
 * 资料速查 · 计算器的纯计算部分（不依赖 React，vitest 直接测）。
 *
 * 公式全部和仿真内核（packages/mcs51）对齐：
 *  - 机器周期 = 12 / fosc（12T，mcs51.ts 每个机器周期定时器 +1）
 *  - 定时器方式 0 = 13 位（最长 8192 个机器周期，TL 只用低 5 位；incT0 里 (TH<<5)|(TL&0x1F)）
 *  - 方式 1 = 16 位（65536）；方式 2 = 8 位自动重装（256 − TH1）
 *  - 串口方式 1/3 用 T1 方式2 供波特率：一位 = (256 − TH1) × 32 个机器周期（SMOD=1 时 ×16，uartBitCycles）
 * 软件延时的内圈常数按 app/src/examples/shared.ts 的实测关系（外圈 13 + 内圈每圈 7 个机器周期，
 * 11.0592MHz 时 K=130）换算到任意晶振。
 */

export interface TimerResult {
  ok: boolean;
  /** 算不出来时的中文原因 */
  message: string;
  /** 初值（TH0/TL0 或 TH1/TL1 或重装值），0~255 */
  th: number;
  tl: number;
  /** 初值换成计数个数（= 溢出需要的机器周期数） */
  ticks: number;
  /** 按这个初值实际能到的时长（微秒） */
  actualUs: number;
  /** 误差百分比（实际 − 想要，负数表示慢了不够） */
  errorPct: number;
  /** 代入数字后的公式（给界面直接展示） */
  formula: string;
}

const empty: TimerResult = { ok: false, message: '', th: 0, tl: 0, ticks: 0, actualUs: 0, errorPct: 0, formula: '' };

/** 机器周期的时长（微秒）。12T：一个机器周期 = 12 个时钟。 */
export function machineCycleUs(foscHz: number): number {
  return (12_000_000 / foscHz);
}

/**
 * 定时器初值：想要一段时长（微秒），给 TH/TL 初值。
 * foscHz 晶振频率（如 11059200）；mode 定时器方式 0/1/2；wantUs 想要的溢出周期（微秒）。
 */
export function timerInit(foscHz: number, mode: 0 | 1 | 2, wantUs: number): TimerResult {
  if (!(foscHz > 0) || !(wantUs > 0)) return { ...empty, message: '晶振频率和定时时间都要是正数。' };
  const maxTicks = mode === 0 ? 8192 : mode === 1 ? 65536 : 256;
  const cycUs = machineCycleUs(foscHz);
  const ticks = Math.round(wantUs / cycUs);
  if (ticks < 1) return { ...empty, message: `想要的时间太短，连一个机器周期（${round(cycUs, 3)} 微秒）都凑不满。把时间加大，或换更高的晶振。` };
  if (ticks > maxTicks) {
    const maxUs = round(maxTicks * cycUs, 1);
    return { ...empty, message: `方式 ${mode} 最多数 ${maxTicks} 个机器周期 ≈ ${maxUs} 微秒。要更长就用方式 1，或者在中断里自己再计次数。` };
  }
  const r: TimerResult = { ...empty, ok: true, ticks, actualUs: ticks * cycUs, errorPct: ((ticks * cycUs - wantUs) / wantUs) * 100, formula: '' };
  if (mode === 0) {
    const init = 8192 - ticks;
    r.th = (init >> 5) & 0xff;
    r.tl = init & 0x1f;
    r.formula = `8192 − ${ticks} = ${init}（13 位初值）→ TH = ${init} ÷ 32 = ${r.th}，TL = ${init} 除以 32 的余数 = ${r.tl}`;
  } else if (mode === 1) {
    const init = 65536 - ticks;
    r.th = (init >> 8) & 0xff;
    r.tl = init & 0xff;
    r.formula = `65536 − ${ticks} = ${init} → TH = ${r.th}，TL = ${r.tl}`;
  } else {
    const init = 256 - ticks;
    r.th = init;
    r.tl = init;
    r.formula = `256 − ${ticks} = ${init}（TH、TL 都装它，方式 2 会自动重装）`;
  }
  return r;
}

export interface BaudResult {
  ok: boolean;
  message: string;
  /** T1 方式 2 的重装值（TH1 = TL1 = 它） */
  th1: number;
  /** 按这个重装值实际得到的波特率 */
  actualBaud: number;
  /** 误差百分比 */
  errorPct: number;
  /** 每一位多少个机器周期（除不尽时接收容易出错，界面会提示） */
  bitCycles: number;
  formula: string;
}

const emptyBaud: BaudResult = { ok: false, message: '', th1: 0, actualBaud: 0, errorPct: 0, bitCycles: 0, formula: '' };

/**
 * 波特率（串口方式 1/3，波特率由 T1 方式 2 供给）：
 *   波特率 = 2^SMOD × fosc ÷ (384 × (256 − TH1))   ← 与内核 uartBitCycles 一致
 * 返回建议的 TH1（四舍五入）和实际波特率、误差。
 */
export function baudCalc(foscHz: number, targetBaud: number, smod: 0 | 1): BaudResult {
  if (!(foscHz > 0) || !(targetBaud > 0)) return { ...emptyBaud, message: '晶振频率和波特率都要是正数。' };
  const k = smod === 1 ? 2 : 1;
  const reload = Math.round((k * foscHz) / (384 * targetBaud));
  const th1 = 256 - reload;
  if (reload < 2 || reload > 255) {
    return { ...emptyBaud, message: `算出的重装值是 ${reload}，超出 2~255，这个波特率配这颗晶振算不出来。换个波特率或晶振，或者把 SMOD 设成 ${smod === 1 ? '0' : '1'} 试试。` };
  }
  const actualBaud = (k * foscHz) / (384 * reload);
  const bitCycles = reload * (smod === 1 ? 16 : 32);
  return {
    ok: true,
    message: '',
    th1,
    actualBaud,
    errorPct: ((actualBaud - targetBaud) / targetBaud) * 100,
    bitCycles,
    formula: `TH1 = 256 − ${k === 2 ? '2 × ' : ''}${foscHz} ÷ (384 × ${targetBaud}) = 256 − ${round((k * foscHz) / (384 * targetBaud), 3)} = ${th1}`,
  };
}

export interface DelayResult {
  ok: boolean;
  message: string;
  /** delay_ms 内层循环该写的次数（写进代码的常数） */
  k: number;
  /** 用这个 K 之后，delay_ms(1) 实际是多少毫秒 */
  msPerCall: number;
  /** 想要 wantMs 毫秒时实际会到多少毫秒 */
  actualMs: number;
  errorPct: number;
  formula: string;
}

const emptyDelay: DelayResult = { ok: false, message: '', k: 0, msPerCall: 0, actualMs: 0, errorPct: 0, formula: '' };

/**
 * 软件延时（照本软件例程 delay_ms 的形状）：
 *   每次内圈 7 个机器周期、外圈固定 13 个（SDCC 4.4.0 实测，见 examples/shared.ts 的注释）。
 *   1 毫秒 = fosc/12000 个机器周期 → K = (fosc/12000 − 13) ÷ 7。
 * 11.0592MHz 时 K = (921.6 − 13) ÷ 7 ≈ 130，和例程里的 DELAY_K 一致（已对拍）。
 */
export function delayLoopK(foscHz: number, wantMs: number): DelayResult {
  if (!(foscHz > 0) || !(wantMs > 0)) return { ...emptyDelay, message: '晶振频率和时间都要是正数。' };
  const cycPerMs = foscHz / 12000;
  if (cycPerMs <= 20) return { ...emptyDelay, message: '这个晶振太慢，1 毫秒连 20 个机器周期都不到，空转延时不合适。用定时器吧。' };
  const k = Math.round((cycPerMs - 13) / 7);
  if (k < 1 || k > 65535) return { ...emptyDelay, message: '算出的循环次数超出 unsigned int 的范围。' };
  const msPerCall = (13 + 7 * k) / cycPerMs;
  return {
    ok: true,
    message: '',
    k,
    msPerCall,
    actualMs: msPerCall * wantMs,
    errorPct: ((msPerCall * wantMs - wantMs) / wantMs) * 100,
    formula: `1 毫秒 = ${foscHz} ÷ 12000 = ${round(cycPerMs, 1)} 个机器周期 → K = (${round(cycPerMs, 1)} − 13) ÷ 7 = ${k}`,
  };
}

function round(v: number, digits: number): number {
  const m = Math.pow(10, digits);
  return Math.round(v * m) / m;
}

/** 两位十六进制（0x4C 这种），给界面显示初值用 */
export function hex2(v: number): string {
  return `0x${(v & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
}

/** 常用波特率档位（计算器界面用） */
export const BAUD_PRESETS: number[] = [1200, 2400, 4800, 9600, 19200, 28800, 57600];

/** 常用晶振档位（Hz） */
export const FOSC_PRESETS: Array<{ hz: number; label: string }> = [
  { hz: 11059200, label: '11.0592 MHz（默认，串口最准）' },
  { hz: 12000000, label: '12 MHz（课本常用）' },
  { hz: 6000000, label: '6 MHz' },
  { hz: 24000000, label: '24 MHz' },
];
