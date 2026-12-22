/**
 * R2 例程体检（2026-12-19）查到：电子钟、秒表两个例程的小数点点在了最左一位上
 * （真页面 DOM 量的：电子钟显示 1.030、秒表走 3.81 秒显示 0.381）。
 * 两份代码里位 1 是最左一位（WEI[0] = 0xF7 = DIG.1 = P0.3，和教材板一致），
 * 「秒.百分秒」「时.分」中间的点应该在位 2 上（WEI[1] = 0xFB）。
 * 真编译 + 真仿真，看 P1 的小数点这一位（0x80）只在位选 = 0xFB 的采样帧里出现。
 */
import { describe, expect, test } from 'vitest';
import { hasSdcc, runExample } from './harness';

const DIGIT2 = 0xfb; // 位 2：DIG.2 = P0.2，给 0 选通
const OTHER_DIGITS = [0xf7, 0xfd, 0xfe]; // 位 1、位 3、位 4

describe.skipIf(!hasSdcc())('小数点的位置（R2 · 2026-12-19）', () => {
  for (const id of ['synth-clock', 'synth-stopwatch'] as const) {
    test(`${id}：小数点只在位 2 上亮，别的位上从不亮`, async () => {
      const r = await runExample(id, { ms: id === 'synth-clock' ? 2600 : 1200, sampleMs: 1 });
      expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
      expect(r.stops).toEqual([]);
      let digit2Frames = 0;
      let digit2WithDot = 0;
      const wrong: number[] = [];
      for (const f of r.frames) {
        const p0 = (f.snapshot?.ports[0].latch ?? -1) & 0xff;
        const p1 = f.snapshot?.ports[1].latch ?? 0;
        const dot = (p1 & 0x80) !== 0;
        if (p0 === DIGIT2) {
          digit2Frames += 1;
          if (dot) digit2WithDot += 1;
        } else if (dot && OTHER_DIGITS.includes(p0)) {
          wrong.push(p0);
        }
      }
      expect(digit2Frames, '扫到位 2 的采样帧要够多').toBeGreaterThan(50);
      expect(wrong, '小数点不该在位 1 / 位 3 / 位 4 上亮（出现过的位选码）').toEqual([]);
      if (id === 'synth-stopwatch') {
        expect(digit2WithDot, '秒表的小数点常亮').toBe(digit2Frames);
      } else {
        expect(digit2WithDot, '电子钟的小数点一秒闪一下：2.6 秒里要有亮着的采样').toBeGreaterThan(0);
        expect(digit2WithDot, '电子钟的小数点一秒闪一下：也要有灭着的采样').toBeLessThan(digit2Frames);
      }
    }, 120000);
  }
});
