/**
 * Q38「介绍 × 实现」修法 —— 帮助文字与实现一致（2026-12-18）。
 * 电路行为的证据在 packages/circuit/tests/q38-parts-fix.test.ts，这里盯帮助里的句子：
 *  1. MCU：不再教学生「对齐『晶振频率』参数」（该参数已删，晶振只在顶栏选）；
 *  2. dip4：补「上电第几位合上」参数的说法；
 *  3. LCD1602：背光建模了（接对就亮、耗电流、接反不导通）；
 *  4. 舵机：不再说「要 50Hz」（按课本给就行，仿真只看脉宽）；
 *  5. 直流电机：与现在的行为一致（默认理想、开「真实负载」才按绕组电阻耗电流）；
 *  6. 步进电机：说明 4 颗指示灯跟着 IN1~IN4 亮。
 */
import { describe, expect, it } from 'vitest';
import { listParts } from '@sncc/circuit';
import { HELP_SECTIONS } from '../src/help/content';

function partText(type: string): string {
  const sec = HELP_SECTIONS.find((s) => s.id === `part-${type}`);
  expect(sec, `帮助里找不到元件节：${type}`).toBeTruthy();
  return (sec!.blocks ?? [])
    .map((b) => ('text' in b ? String((b as { text?: unknown }).text ?? '') : ''))
    .join('\n');
}

describe('Q38 帮助文字与实现一致', () => {
  it('MCU：不再有「晶振频率」参数的说法，晶振指到顶栏；元件定义里也确实删掉了', () => {
    expect(partText('stc89c52rc')).not.toContain('晶振频率');
    expect(partText('stc89c52rc')).toContain('顶栏');
    const def = listParts().find((d) => d.type === 'stc89c52rc')!;
    expect(def.propDefs.some((p) => p.key === 'clockHz')).toBe(false);
  });

  it('dip4：补了「上电第几位合上」的说法，和元件新参数对得上', () => {
    expect(partText('dip4')).toContain('上电第');
    const def = listParts().find((d) => d.type === 'dip4')!;
    for (const key of ['on1', 'on2', 'on3', 'on4']) {
      expect(def.propDefs.some((p) => p.key === key), `dip4 缺参数 ${key}`).toBe(true);
    }
  });

  it('LCD1602：背光建模了（接对就亮、耗电流、接反不导通）', () => {
    const t = partText('lcd1602');
    expect(t).toContain('背光');
    expect(t).toContain('接反不导通');
    expect(t).toContain('耗电流');
  });

  it('舵机：不再说「要 50Hz」，改成按课本给 50Hz 就行、别的刷新频率也认', () => {
    const t = partText('servo');
    expect(t).not.toContain('要 50Hz 的脉冲');
    expect(t).toContain('50Hz');
    expect(t).toContain('别的刷新频率也认');
  });

  it('直流电机：和现在的行为一致（默认理想模型，「真实负载」才按绕组电阻耗电流）', () => {
    const t = partText('dcmotor');
    expect(t).toContain('理想模型');
    expect(t).toContain('真实负载');
    expect(t).toContain('绕组电阻');
  });

  it('步进电机：说明 4 颗指示灯跟着 IN1~IN4 亮', () => {
    expect(partText('stepper28byj48')).toContain('指示灯');
  });
});
