import { describe, expect, it } from 'vitest';
import { createDevice, listParts } from '../src/parts/registry';
import { EXTRA_PARTS } from '../src/parts/extra';

// 元件插座（parts/extra）的守卫：多人并行加元件，谁把类型 id 写重了、忘了引脚或画法，在这里报
describe('元件插座（parts/extra）', () => {
  it('类型 id 全库不重复', () => {
    const types = listParts().map((d) => d.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it('每个插座元件都有名字、引脚、画法，能造出运行模型', () => {
    for (const x of EXTRA_PARTS) {
      const d = x.def;
      expect(d.type, '类型 id').toMatch(/^[a-z0-9_]+$/);
      expect(d.name.length, d.type + ' 的中文名').toBeGreaterThan(0);
      expect(d.pins.length, d.type + ' 的引脚').toBeGreaterThan(0);
      const names = d.pins.map((p) => p.name);
      expect(new Set(names).size, d.type + ' 的引脚名不重复').toBe(names.length);
      expect(d.size.w, d.type + ' 的宽').toBeGreaterThan(0);
      expect(d.size.h, d.type + ' 的高').toBeGreaterThan(0);
      const inst = { id: 'X1', type: d.type, x: 0, y: 0, rot: 0, flip: {}, props: { ...d.defaultProps } } as never;
      const svg = d.svg(inst);
      expect(typeof svg, d.type + ' 的 svg()').toBe('string');
      expect(svg, d.type + ' 的画法是 SVG 片段，不含 <svg 根').not.toContain('<svg');
      const dev = createDevice(inst) as { stamp?: unknown; tick?: unknown } | null;
      expect(dev, d.type + ' 造不出运行模型').not.toBeNull();
      expect(typeof dev?.stamp, d.type + ' 的运行模型要有 stamp()').toBe('function');
    }
  });
});
