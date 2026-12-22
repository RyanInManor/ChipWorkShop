import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { EXTRA_EXAMPLES } from '../src/examples/extra';

// 例程插座（examples/extra）的守卫：多人并行加例程，谁把 id 写重了、忘了代码或电路，在这里报
describe('例程插座（examples/extra）', () => {
  it('全部例程的 id 不重复，插座里的例程都在清单里', () => {
    const ids = EXAMPLES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of EXTRA_EXAMPLES) expect(ids).toContain(e.id);
  });

  it('插座里的每个例程都有名字、说明、代码和电路', () => {
    for (const e of EXTRA_EXAMPLES) {
      expect(e.id).toMatch(/^[a-z0-9-]+$/);
      expect(e.name.length).toBeGreaterThan(0);
      expect(e.desc.length, e.id + ' 的说明').toBeGreaterThan(10);
      expect(e.project.source.trim().length, e.id + ' 的代码').toBeGreaterThan(0);
      expect(e.project.circuit.parts.length, e.id + ' 的电路').toBeGreaterThan(0);
    }
  });
});
