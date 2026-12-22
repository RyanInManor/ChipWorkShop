/**
 * 「贴近现实」开关（Q22，2026-12-18）。
 *
 * 仿真的目的在于贴近现实，但有些真板行为会让学生写的「不严谨」代码当场翻车
 * （按键不消抖就连触发、扫描慢了就闪、电机直接接口线推不动、LCD 上电不等待就黑屏）。
 * 这几样要不要进仿真、默认开不开，由这个对象统一管：
 *
 * - 默认值 = 以前的理想行为（全部关闭），已有的电路和例程跑起来和以前一模一样；
 * - `setRealism({ keyBounce: true })` 这样按项打开，打开后该项变成贴近真板的行为；
 * - 定了默认值以后只改 realism 初始值那一处就行。
 */

export interface RealismSettings {
  /** 轻触按键触点抖动：按下/松开时触点在 1~10ms 内来回通断 2~4 次再稳定（真板如此，不写消抖的程序会连触发） */
  keyBounce: boolean;
  /** 数码管/点阵的余辉保持时长（毫秒）。120 = 以前的固定值；真板视觉暂留约 40~60ms，
   *  调小后「扫描太慢」在仿真里也会看得见闪烁。0 = 不保留余辉。 */
  latchHoldMs: number;
  /** 直流电机按绕组电阻（属性 resistance）真实耗电流。关 = 100kΩ 高阻输入（不耗电流，
   *  直接接在口线上也照转——真板口线推不动电机）。 */
  motorLoad: boolean;
  /** LCD1602 上电等待：上电后一段时间（真 HD44780 内部复位，取 15ms）内的写入被芯片忽略、
   *  忙标志读 1。关 = 上电立即可以收命令。 */
  lcdPowerUpWait: boolean;
}

/** 当前设置（进程内全局）。默认 = 理想行为，和 2026-12-18 之前完全一致。 */
export const realism: RealismSettings = {
  keyBounce: false,
  latchHoldMs: 120,
  motorLoad: false,
  lcdPowerUpWait: false,
};

/** LCD1602 上电等待时长（毫秒）。出处：日立 HD44780U 数据手册的 8 位接口初始化例程
 *  （HD44780U Figure 24 那张时序）：电源稳定后先等 15ms 以上再发第一条功能设置命令。 */
export const LCD_POWER_UP_WAIT_MS = 15;

/** 修改设置（只传要改的那几项）。latchHoldMs 夹在 0~1000，防止手滑填错把引擎拖垮。 */
export function setRealism(patch: Partial<RealismSettings>): void {
  if (patch.keyBounce !== undefined) realism.keyBounce = patch.keyBounce === true;
  if (patch.motorLoad !== undefined) realism.motorLoad = patch.motorLoad === true;
  if (patch.lcdPowerUpWait !== undefined) realism.lcdPowerUpWait = patch.lcdPowerUpWait === true;
  if (patch.latchHoldMs !== undefined) {
    const v = typeof patch.latchHoldMs === 'number' && Number.isFinite(patch.latchHoldMs) ? patch.latchHoldMs : 120;
    realism.latchHoldMs = Math.min(1000, Math.max(0, v));
  }
}
