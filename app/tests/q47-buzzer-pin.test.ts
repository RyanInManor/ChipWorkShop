/**
 * Q47：蜂鸣器作曲的引脚要全工程一个说法——真板和例程电路都是 P3.5（教材板的无源蜂鸣器
 * 经 PNP 三极管接在 P3.5），面板文案却说「接在 P1.5」，照文案接线真板不响（Q10 审计）。
 *
 * 这里把三处钉死：
 *  1. BuzzerSongPanel.tsx（界面文案）不许再出现 P1.5，要说 P3.5；
 *  2. core.ts 生成的代码就是 sbit BEEP = P3^5；
 *  3. 每日一题 ckt10 的解析还说「本软件的蜂鸣器例程是有源的」——例程早已照教材板
 *     重画成无源蜂鸣器（P3.5、方波），解析要跟现状一致（题干和答案不动）。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUIZ } from '../src/daily/quiz';

const read = (rel: string): string => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');

describe('蜂鸣器作曲：引脚文案 = 代码 = 例程电路 = P3.5', () => {
  const panel = read('games/buzzer/BuzzerSongPanel.tsx');
  const core = read('games/buzzer/core.ts');
  const board = read('examples/muxi-io.ts');

  test('面板文案不再出现 P1.5，接法说法是 P3.5', () => {
    expect(panel, '面板里还留着 P1.5 的说法（真板蜂鸣器在 P3.5）').not.toMatch(/P1\.5/);
    expect(panel).toMatch(/P3\.5/);
  });

  test('生成的代码：sbit BEEP = P3^5', () => {
    expect(core).toContain('sbit BEEP = P3^5;');
  });

  test('例程电路（木西教学板）的蜂鸣器就在 P3.5（只读核对，不许改它去将就文案）', () => {
    expect(board).toMatch(/P3\.5/);
    expect(board).not.toMatch(/蜂鸣器.*P1\.5/);
  });
});

describe('每日一题 ckt10：解析跟蜂鸣器例程的现状一致', () => {
  const q = QUIZ.find((x) => x.id === 'ckt10');
  test('题目本身不动（考「有源 / 无源」的概念）', () => {
    expect(q).toBeTruthy();
    expect(q!.stem).toBe('有源蜂鸣器和无源蜂鸣器的区别是？');
    expect(q!.answer).toBe(0);
  });
  test('解析不再说例程是有源的，说的是无源 + P3.5 + 方波', () => {
    expect(q!.explain).not.toMatch(/例程是有源的/);
    expect(q!.explain).not.toMatch(/P1\.5/);
    expect(q!.explain).toMatch(/无源/);
    expect(q!.explain).toMatch(/P3\.5/);
    expect(q!.explain).toMatch(/方波/);
  });
});
