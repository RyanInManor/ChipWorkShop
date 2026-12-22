/**
 * 空格转方向接进画布以后的两条规矩，加上每日一题「答过就顺延」（都是作者 2026-12-17 定的）：
 *  - 元件转过 90° / 270° 以后再按 X / Y：学生要的是「屏幕上」左右翻 / 上下翻——flipParts 给转过 90° / 270° 的元件换一个轴翻；
 *    没转过的、转了 180° 的照旧。量法：翻转前后每个引脚在屏幕上的位置，应该正好是绕占位框中心的那个轴的镜像；
 *  - nextQuizIndex：今天这道没答过就给今天的；答过了往后找第一道没做过的，到头绕回来；全做过了还给今天的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PART_DEFS, type CircuitDoc } from '@sncc/circuit';
import { partSize, pinPositions } from '../src/circuitUtil';
import { flipParts, rotateParts } from '../src/actions';
import { dailyQuizIndex, nextQuizIndex, QUIZ } from '../src/daily/quiz';
import { appStore } from '../src/store';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const DEF = PART_DEFS.stc89c52rc;
const setDoc = (doc: CircuitDoc) => appStore.set({ project: { ...appStore.get().project, circuit: doc }, runState: 'empty', selected: [], selectedWire: null });
const part = () => appStore.get().project.circuit.parts[0];

/** 把元件转到某个角度（空格 = 逆时针），然后按 X 或 Y，回「转完还没翻」和「翻完」两份引脚的屏幕位置 + 占位框中心 */
function rotateThenFlip(rotSteps: number, axis: 'h' | 'v') {
  setDoc({ version: 1, parts: [{ id: 'u1', type: 'stc89c52rc', x: 400, y: 300 }], wires: [] });
  for (let i = 0; i < rotSteps; i += 1) rotateParts(['u1'], -1);
  const rotated = part();
  const ps = partSize(rotated, DEF);
  const center = { x: rotated.x + ps.w / 2, y: rotated.y + ps.h / 2 };
  const before = pinPositions(rotated, DEF).map((p) => ({ x: p.x, y: p.y }));
  flipParts(['u1'], axis);
  const after = pinPositions(part(), DEF).map((p) => ({ x: p.x, y: p.y }));
  return { center, before, after, rotated, flipped: part() };
}

describe('转过以后按 X / Y：按屏幕上的方向翻', () => {
  for (const [steps, name] of [[0, '没转'], [1, '转了 90°'], [2, '转了 180°'], [3, '转了 270°']] as const) {
    for (const axis of ['h', 'v'] as const) {
      it(`${name}的元件按 ${axis === 'h' ? 'X（左右翻）' : 'Y（上下翻）'}`, () => {
        const r = rotateThenFlip(steps, axis);
        expect(r.after).toHaveLength(r.before.length);
        expect(r.after.length).toBeGreaterThan(4);
        r.after.forEach((p, i) => {
          if (axis === 'h') {
            expect(p.x).toBeCloseTo(2 * r.center.x - r.before[i].x, 6);
            expect(p.y).toBeCloseTo(r.before[i].y, 6);
          } else {
            expect(p.x).toBeCloseTo(r.before[i].x, 6);
            expect(p.y).toBeCloseTo(2 * r.center.y - r.before[i].y, 6);
          }
        });
        // 翻转不动占位框：中心、角度都不变
        expect(r.flipped.rot).toBe(r.rotated.rot);
        expect(r.flipped.x).toBe(r.rotated.x);
        expect(r.flipped.y).toBe(r.rotated.y);
      });
    }
  }

  it('转过 90° 以后：左右翻 + 上下翻 = 原地转 180° 的效果（引脚两两对上）', () => {
    const a = rotateThenFlip(1, 'h');
    const b = rotateThenFlip(1, 'v');
    expect(a.after.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort()).toEqual(b.after.map((p) => `${Math.round(2 * b.center.x - p.x)},${Math.round(2 * b.center.y - p.y)}`).sort());
  });

  it('转 4 次（空格按四下）回到原样，存盘里不留 rot 字段', () => {
    setDoc({ version: 1, parts: [{ id: 'u1', type: 'stc89c52rc', x: 400, y: 300 }], wires: [] });
    const before = JSON.stringify(part());
    for (let i = 0; i < 4; i += 1) rotateParts(['u1'], -1);
    expect(JSON.stringify(part())).toBe(before);
    expect(part()).not.toHaveProperty('rot');
  });
});

describe('每日一题：答过就顺延', () => {
  const d = new Date(2026, 11, 17, 12);
  const today = dailyQuizIndex(d);

  it('今天这道没答过：就给今天的', () => {
    expect(nextQuizIndex({}, QUIZ, d)).toBe(today);
  });

  it('今天这道答过了（以前答的也算）：给往后第一道没做过的', () => {
    expect(nextQuizIndex({ [QUIZ[today].id]: { at: 1, ok: true } }, QUIZ, d)).toBe((today + 1) % QUIZ.length);
    const two = { [QUIZ[today].id]: { at: 1, ok: true }, [QUIZ[(today + 1) % QUIZ.length].id]: { at: 1, ok: false } };
    expect(nextQuizIndex(two, QUIZ, d)).toBe((today + 2) % QUIZ.length);
  });

  it('做到头了绕回来：只差一道没做就给它', () => {
    const done: Record<string, unknown> = {};
    const last = (today + 7) % QUIZ.length;
    QUIZ.forEach((q, i) => {
      if (i !== last) done[q.id] = { at: 1, ok: true };
    });
    expect(nextQuizIndex(done, QUIZ, d)).toBe(last);
  });

  it('全都做过了：还给今天的', () => {
    const done: Record<string, unknown> = {};
    for (const q of QUIZ) done[q.id] = { at: 1, ok: true };
    expect(nextQuizIndex(done, QUIZ, d)).toBe(today);
  });

  it('老师导入了题库（题目表变长）也按同一套规矩走', () => {
    const more = [...QUIZ, { ...QUIZ[0], id: 'teacher-1' }];
    const t = (dayOfYearOf(d) - 1) % more.length;
    const done = { [more[t].id]: { at: 1, ok: true } };
    expect(nextQuizIndex(done, more, d)).toBe((t + 1) % more.length);
  });
});

function dayOfYearOf(d: Date): number {
  const start = Date.UTC(d.getFullYear(), 0, 1);
  const now = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.floor((now - start) / 86400000) + 1;
}
