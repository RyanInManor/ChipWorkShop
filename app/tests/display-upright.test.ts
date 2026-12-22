/**
 * 显示器件在内置例程里一律正着放（12-18 作者：「数码管像是镜像」「点阵是上下接口不是左右接口，这样就变成旋转90度了」）。
 *
 * 以前 seg4 例程给 DS1 同时设了 flip.v 和 rot=1，两个变换叠成沿对角线的镜像，七段字散架；板载点阵靠例程代码转置补偿才让图案正立。
 * 现在「上下接口」做在元件定义里（段 / 行在上沿、位选 / 列在下沿），例程里谁也不许再转、再翻显示器件。
 * 要换方向改 defs-display.ts 的引脚坐标，别在例程里 rot + flip。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';

const DISPLAY_TYPES = new Set(['sevenseg1', 'sevenseg4', 'matrix8x8']);

describe('显示器件在例程里一律正着放', () => {
  let found = 0;
  for (const ex of EXAMPLES) {
    test(`${ex.name}`, () => {
      for (const p of ex.project.circuit.parts) {
        if (!DISPLAY_TYPES.has(p.type)) continue;
        found += 1;
        expect(p.rot ?? 0, `${p.label ?? p.type} 在例程里被转了（要换方向改元件定义的引脚坐标）`).toBe(0);
        expect(p.flip ?? {}, `${p.label ?? p.type} 在例程里被翻了（flip + rot 叠起来就是数码管镜像那次的事故）`).toEqual({});
      }
    });
  }
  // 锚点表：这几个例程各自至少带一块显示器件——上面那些检查就不是空跑。以后再加带显示器件的例程不用改这里
  const ANCHORS: Record<string, string> = {
    'seg1-static': 'sevenseg4', // 用的是板载四位数码管的最右一位
    'seg4-count': 'sevenseg4',
    'synth-stopwatch': 'sevenseg4',
    'synth-clock': 'sevenseg4',
    'keypad-calc': 'sevenseg4',
    dotmatrix: 'matrix8x8',
    'synth-dot-scroll': 'matrix8x8',
    matrix595: 'matrix8x8',
  };
  test(`例程里确实有显示器件（上面那些检查不是空跑）：${Object.keys(ANCHORS).length} 个例程各自至少带一块`, () => {
    for (const [id, type] of Object.entries(ANCHORS)) {
      const ex = EXAMPLES.find((e) => e.id === id);
      expect(ex, `例程 ${id} 不在了（改名要同步这里）`).toBeTruthy();
      expect(ex!.project.circuit.parts.some((p) => p.type === type), `例程 ${id} 里应该有一块 ${type}`).toBe(true);
    }
  });
});
