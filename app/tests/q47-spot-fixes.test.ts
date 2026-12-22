/**
 * Q47：找茬的修法按钮不许「正确答案永远排第一」。
 *
 * 起因（Q10 审计）：12 关的题库每题 fixes[0].ok 都是 true，面板原样渲染——闭眼点第一颗就满分。
 * 修法约定：题库数据不动（fixes[0] 就是对的，spot-fault.test.ts 的既有断言不碰），面板展示前用
 * game.ts 的 shuffledFixOrder 洗一次牌；每次进题洗一次，同一题里刷新前保持稳定。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shuffledFixOrder } from '../src/games/spot/game';
import { SPOT_QUESTIONS } from '../src/games/spot/questions';

const panelSrc = readFileSync(join(__dirname, '..', 'src', 'games', 'spot', 'panel.tsx'), 'utf8');

describe('shuffledFixOrder：修法按钮的展示顺序', () => {
  test('是 0..n-1 的一个重排，一个不多一个不少', () => {
    for (const n of [0, 1, 2, 3, 5]) {
      const order = shuffledFixOrder(n);
      expect(order).toHaveLength(n);
      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  test('随机源可以注入：全 0 和全 0.999 各给出确定的排法', () => {
    // rng 恒 0：每一步 j=0，最靠后的先换到前面 → [1,2,0]
    expect(shuffledFixOrder(3, () => 0)).toEqual([1, 2, 0]);
    // rng 恒 0.999：j 永远等于 i，一次不换 → 原序
    expect(shuffledFixOrder(3, () => 0.999)).toEqual([0, 1, 2]);
  });

  test('连打许多次，三个修法的排法不止一种（真在洗，不是恒等）', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add(shuffledFixOrder(3).join(','));
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('题库与面板：打乱只在展示层', () => {
  test('12 关每题恰好一个对的修法（题库数据不动，它还是 fixes[0]）', () => {
    expect(SPOT_QUESTIONS).toHaveLength(12);
    for (const q of SPOT_QUESTIONS) {
      expect(q.fixes.filter((f) => f.ok)).toHaveLength(1);
      expect(q.fixes[0].ok, `${q.id} 的正确修法应仍在题库的 fixes[0]（展示层才打乱）`).toBe(true);
    }
  });

  test('面板确实用了 shuffledFixOrder 展示，不再原样渲染 q.fixes', () => {
    expect(panelSrc).toMatch(/shuffledFixOrder\(/);
    expect(panelSrc, '面板不应再直接 q.fixes.map 渲染修法按钮').not.toMatch(/q\.fixes\.map\(/);
  });
});
