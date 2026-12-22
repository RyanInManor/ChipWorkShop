/**
 * Q47：电路找茬第 5 关（key-to-vcc）的现象卡要把「按住按键」真的传进仿真。
 *
 * 起因（Q10 审计）：面板对代码题调 runWithCode 时没把 q.run.controls（按住 KEY1）传进去，
 * 毛病版和修好版的现象卡都显示「P32 = 1」，和目标「按住 KEY1 时读到 0」对不上。
 * 修法：runWithCode 加 controls 参数，load 之后逐条 setControl（SimEngine 本来就有），
 * 面板两处调用传 cur.run?.controls。这里用和面板同一套跑法验证按键真的按住了。
 */
import { describe, expect, test } from 'vitest';
import { SPOT_QUESTIONS } from '../src/games/spot/questions';
import { runWithCode } from '../src/games/spot/run';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';

const q = SPOT_QUESTIONS.find((x) => x.id === 'key-to-vcc')!;
const localCompile = (source: string, model: 'small' | 'large') => compile({ source, model });
const skipNoSdcc = !findSdcc().status.found;

const pinOf = (states: { [k: string]: { pins?: Record<string, { logic?: unknown }> } | undefined }): unknown =>
  states[q.goal.part!]?.pins?.['P32']?.logic;

describe.skipIf(skipNoSdcc)('key-to-vcc 代码题：现象卡按住按键（controls 传进仿真）', () => {
  test('修好版（按键接地）按住时 P32 读到 0', async () => {
    expect(q.code).toBeTruthy();
    expect(q.run?.controls?.length).toBeGreaterThanOrEqual(1);
    const r = await runWithCode(
      q.fixed,
      q.fixedCode ?? q.code!,
      { goalPart: q.goal.part ?? '', ms: 100, controls: q.run?.controls },
      localCompile,
    );
    expect(r.ok, `应编译并跑通：${r.error ?? ''}`).toBe(true);
    expect(pinOf(r.states), '按住按键（另一头接地）应读到 0').toBe(0);
  }, 120_000);

  test('毛病版（按键接 VCC）按住时 P32 还是 1——现象卡如实显示毛病', async () => {
    const r = await runWithCode(
      q.broken,
      q.code!,
      { goalPart: q.goal.part ?? '', ms: 100, controls: q.run?.controls },
      localCompile,
    );
    expect(r.ok, `应编译并跑通：${r.error ?? ''}`).toBe(true);
    expect(pinOf(r.states), '按住按键（另一头接 VCC）仍是 1').toBe(1);
  }, 120_000);
});
