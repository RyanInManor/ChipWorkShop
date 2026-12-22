/**
 * Q28 单测：报错翻译补全。
 * warning 24（数组下标越界）以前走兜底（中文栏是英文原文）、error 33 的文案把 code 表说成 const 变量（q04 审计）。
 * 测试里用的原文照本机 SDCC 4.4.0 的真实输出抄（work/Q/q28-editor-fix/sweep-messages.mjs 全量采集过一遍）。
 */
import { describe, it, expect } from 'vitest';
import { translateSdccMessage } from '../src/index';

describe('Q28 warning 24（数组下标越界）', () => {
  it('真机原文 → 中文，不再走兜底', () => {
    const t = translateSdccMessage('warning 24: index 4 is outside of the array bounds (array size is 4)');
    expect(t).not.toBeNull();
    expect(t!.zh).not.toMatch(/^SDCC 警告/);
    expect(t!.zh).toContain('4 个格子');
    expect(t!.zh).toContain('0 ~ 3');
    expect(t!.zh).toContain('下标 4');
    expect(t!.hint).toContain('i < 4');
    expect(t!.hint).toContain('0 开始');
  });

  it('别的数组大小也算得对（6 个格子 → 0 ~ 5）', () => {
    const t = translateSdccMessage('warning 24: index 6 is outside of the array bounds (array size is 6)');
    expect(t!.zh).toContain('6 个格子');
    expect(t!.zh).toContain('0 ~ 5');
    expect(t!.hint).toContain('i < 6');
  });
});

describe('Q28 error 33（给只读的东西赋值）', () => {
  it('文案以 code 表开头，不再只说 const', () => {
    const t = translateSdccMessage('error 33: Attempt to assign value to a constant variable (=)');
    expect(t).not.toBeNull();
    expect(t!.zh).toContain('code 的数组放在程序存储器里');
    expect(t!.zh).toContain('只读');
    expect(t!.zh).toContain('常量赋值'); // 兼容 k1-messages / messages 两处已测的用词
    expect(t!.hint).toContain('把数组声明里的 code 去掉');
  });
});
