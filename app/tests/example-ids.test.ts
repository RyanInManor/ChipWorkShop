/**
 * 内置例程的编号（主会话，2026-12-19）：元件号、线号都不许重复；每根线的两头都要指着确实存在的引脚。
 *
 * 背景：「AT24C02 存设定值」补按键时另起了一个搭法小工具，线号从 1 重新数，和主板电路的 w4 撞了
 * （元件号当时改成了独有编号，线号漏了）。撞号的后果：运行时挪任何元件，仿真都认为接线变了、外围从头来；
 * 按线号选中 / 删除 / 撤销也可能串到另一根线上。端到端测试看不出来（仿真按两头算网表，不看线号）。
 */
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { defOf, pinPositions } from '../src/circuitUtil';

function dups(xs: Array<{ id: string }>): string[] {
  const seen = new Map<string, number>();
  for (const x of xs) seen.set(x.id, (seen.get(x.id) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
}

describe('内置例程的编号：元件号、线号都不重复，线的两头都指着存在的引脚', () => {
  it(`${EXAMPLES.length} 个例程逐个查`, () => {
    expect(EXAMPLES.length).toBeGreaterThan(30);
    for (const ex of EXAMPLES) {
      const doc = ex.project.circuit;
      expect(dups(doc.parts), `${ex.name}：元件号重复`).toEqual([]);
      expect(dups(doc.wires), `${ex.name}：线号重复`).toEqual([]);
      const pins = new Set<string>();
      for (const p of doc.parts) {
        const def = defOf(p);
        if (!def) continue;
        for (const q of pinPositions(p, def)) pins.add(`${p.id}:${q.name}`);
      }
      for (const w of doc.wires) {
        for (const end of [w.a, w.b]) {
          expect(pins.has(`${end.part}:${end.pin}`), `${ex.name}：线 ${w.id} 的头 ${end.part}:${end.pin} 不存在`).toBe(true);
        }
      }
    }
  });
});
