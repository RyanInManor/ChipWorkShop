// Q57 临时脚本：验证例程电路 tidy 稳定（整理前后元件/导线不变）。跑完就删。
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { tidyCircuit, sameElectrics } from '../src/tidy/tidyCircuit';

describe('Q57 tidy 稳定性（临时）', () => {
  test('74HC138 流水灯：整理后电气不变、元件导线不动', () => {
    const ex = EXAMPLES.find((e) => e.id === 'hc138-chase')!;
    const doc = ex.project.circuit;
    const before = JSON.stringify(doc);
    const res = tidyCircuit(JSON.parse(JSON.stringify(doc)) as typeof doc);
    expect(res.ok, res.reason).toBe(true);
    const tidied = res.circuit!;
    expect(sameElectrics(doc, tidied)).toBe(true);
    expect(JSON.stringify(tidied)).toBe(before);
  });
});
