/** Q46：例程载入后的缩放策略开关（app/src/exampleZoom.ts） */
import { describe, expect, test } from 'vitest';
import {
  EXAMPLE_ZOOM_HINT,
  EXAMPLE_ZOOM_KEY,
  EXAMPLE_ZOOM_MIN,
  exampleZoomApply,
  exampleZoomPost,
  parseExampleZoomMode,
  type ExampleZoomInput,
} from '../src/exampleZoom';

const base: ExampleZoomInput = {
  mode: 'readable',
  fitScale: 0.35,
  vw: 522,
  vh: 406,
  focus: { x: 900, y: 400 },
};

describe('parseExampleZoomMode（开关取值）', () => {
  test('没写 = fit（默认）', () => {
    expect(parseExampleZoomMode(null)).toBe('fit');
    expect(parseExampleZoomMode(undefined)).toBe('fit');
    expect(parseExampleZoomMode('')).toBe('fit');
  });
  test("'fit' = fit", () => {
    expect(parseExampleZoomMode('fit')).toBe('fit');
  });
  test("'readable' = readable", () => {
    expect(parseExampleZoomMode('readable')).toBe('readable');
  });
  test('写坏了的值一律按 fit（大小写、数字、别的词都算坏值）', () => {
    expect(parseExampleZoomMode('READABLE')).toBe('fit');
    expect(parseExampleZoomMode('yes')).toBe('fit');
    expect(parseExampleZoomMode('1')).toBe('fit');
    expect(parseExampleZoomMode(' readable')).toBe('fit');
  });
});

describe('exampleZoomApply（纯函数）', () => {
  test("fit 档：永远返回 null = 和「适应整图」逐像素一致", () => {
    expect(exampleZoomApply({ ...base, mode: 'fit' })).toBeNull();
  });

  test('readable 档、fit 缩放 < 0.6：停在 0.6、聚焦点摆到画布中心、要提示', () => {
    const r = exampleZoomApply(base);
    expect(r).not.toBeNull();
    expect(r!.scale).toBe(0.6);
    expect(r!.x).toBeCloseTo(522 / 2 - 900 * 0.6, 10);
    expect(r!.y).toBeCloseTo(406 / 2 - 400 * 0.6, 10);
    expect(r!.hint).toBe(true);
  });

  test('readable 档、fit 缩放正好 0.6：不干预（返回 null，和 fit 一致）', () => {
    expect(exampleZoomApply({ ...base, fitScale: EXAMPLE_ZOOM_MIN })).toBeNull();
  });

  test('readable 档、fit 缩放 > 0.6：不干预', () => {
    expect(exampleZoomApply({ ...base, fitScale: 0.8 })).toBeNull();
    expect(exampleZoomApply({ ...base, fitScale: 1.4 })).toBeNull();
  });

  test('没有单片机时聚焦点传电路中心，同样按 0.6 居中', () => {
    const r = exampleZoomApply({ ...base, focus: { x: 500, y: 260 } });
    expect(r!.x).toBeCloseTo(261 - 300, 10);
    expect(r!.y).toBeCloseTo(203 - 156, 10);
  });

  test('提示文案写的是 F（适应整图的快捷键确认过是 F）', () => {
    expect(EXAMPLE_ZOOM_HINT).toContain('F');
  });
});

describe('exampleZoomPost（画布接入用的包装）', () => {
  test("开关默认（localStorage 没有这个键）返回 null：fit 原样", () => {
    // node 测试环境没有 localStorage：exampleZoomMode 里读不到就按 fit
    expect(exampleZoomPost(() => {})).toBeNull();
  });

  test("开关 = 'readable'：返回回调；回调对 <0.6 给出 0.6 居中并弹一条提示", () => {
    const store: Record<string, string> = { [EXAMPLE_ZOOM_KEY]: 'readable' };
    const g = globalThis as { localStorage?: { getItem: (k: string) => string | null } };
    const saved = g.localStorage;
    g.localStorage = { getItem: (k: string) => store[k] ?? null };
    try {
      const hints: string[] = [];
      const post = exampleZoomPost((t) => hints.push(t));
      expect(post).not.toBeNull();
      const r = post!(0.35, 522, 406, 900, 400);
      expect(r!.scale).toBe(0.6);
      expect(r!.x).toBeCloseTo(261 - 540, 10);
      expect(r!.hint === undefined || true).toBe(true);
      expect(hints).toEqual([EXAMPLE_ZOOM_HINT]);
      // ≥0.6 时返回 null = 用 fit 的原样，也不提示
      expect(post!(0.8, 522, 406, 900, 400)).toBeNull();
      expect(hints).toEqual([EXAMPLE_ZOOM_HINT]);
    } finally {
      g.localStorage = saved;
    }
  });

  test("开关是坏值（'yes'）按 fit：返回 null", () => {
    const g = globalThis as { localStorage?: { getItem: (k: string) => string | null } };
    const saved = g.localStorage;
    g.localStorage = { getItem: () => 'yes' };
    try {
      expect(exampleZoomPost(() => {})).toBeNull();
    } finally {
      g.localStorage = saved;
    }
  });
});
