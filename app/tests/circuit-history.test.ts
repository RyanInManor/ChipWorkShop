/**
 * 电路撤销 / 重做的纯逻辑测试：留底、撤回、重做，以及“已撤销：……”这句话说得更准
 * （12-16 实测：翻转元件、拖拐点都显示成“修改参数”，学生看了不知道撤掉的是什么）。
 */
import { describe, expect, it } from 'vitest';
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { legacyFlowLedCircuit } from './fixtures/legacy-flow-led';
import { describeChange, mergeCircuitHistory, pushCircuitHistory, redoDoc, resetCircuitHistory, undoDoc } from '../src/circuitHistory';

// 用留底的旧流水灯电路当夹具（2026-12-17 例程改照教材板接线后，p7 / w6 / w42 这些编号在例程里对不上了）
const base: CircuitDoc = legacyFlowLedCircuit();
const part = (id: string): PartInst => base.parts.find((p) => p.id === id)!;
const withParts = (parts: PartInst[]): CircuitDoc => ({ ...base, parts });
const withWires = (wires: CircuitDoc['wires']): CircuitDoc => ({ ...base, wires });

describe('撤销 / 重做的留底', () => {
  // 留底的是“每次改之前的那一份”：a → b → c → 现在（cur），栈里是 a、b、c
  const a = base;
  const b = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, x: p.x + 10 } : p)));
  const c = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, x: p.x + 20 } : p)));
  const cur = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, x: p.x + 30 } : p)));

  it('改一次就能撤一次；撤了才能重做；再改就把“重做”清空', () => {
    resetCircuitHistory();
    expect(undoDoc(cur)).toBeNull();
    pushCircuitHistory(a);
    pushCircuitHistory(b);
    pushCircuitHistory(c);
    expect(undoDoc(cur)).toBe(c);
    expect(undoDoc(c)).toBe(b);
    expect(undoDoc(b)).toBe(a);
    expect(undoDoc(a)).toBeNull();
    expect(redoDoc(a)).toBe(b);
    expect(redoDoc(b)).toBe(c);
    expect(redoDoc(c)).toBe(cur);
    expect(redoDoc(cur)).toBeNull();
    // 撤了一步（这一步能重做）之后又改了新的一步：之前能重做的没了
    expect(undoDoc(withParts(base.parts))).toBe(c);
    pushCircuitHistory(c);
    expect(redoDoc(withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, x: p.x + 7 } : p))))).toBeNull();
  });

  it('同一份留两次只算一次', () => {
    resetCircuitHistory();
    pushCircuitHistory(base);
    pushCircuitHistory(base);
    const moved = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, y: p.y + 5 } : p)));
    expect(undoDoc(moved)).toBe(base);
    expect(undoDoc(base)).toBeNull();
  });

  it('按住方向键连发：一口气并成一步撤销；中间插了别的改动、或者栈里不够两份就不并', () => {
    resetCircuitHistory();
    // 头一下留底 a；连发两下各留一份（b、c），每留一份就并回 a 那一步
    pushCircuitHistory(a);
    pushCircuitHistory(b);
    mergeCircuitHistory(a);
    pushCircuitHistory(c);
    mergeCircuitHistory(a);
    // 撤销一下就回到出发点，再撤就没有了（以前要撤三下）
    expect(undoDoc(cur)).toBe(a);
    expect(undoDoc(a)).toBeNull();
    // 要并的那一步不在倒数第二位（中间做过别的改动）：不动
    pushCircuitHistory(a);
    pushCircuitHistory(b);
    mergeCircuitHistory(c);
    expect(undoDoc(cur)).toBe(b);
    // 栈里只有一份：不动
    resetCircuitHistory();
    pushCircuitHistory(a);
    mergeCircuitHistory(a);
    expect(undoDoc(cur)).toBe(a);
  });
});

describe('“已撤销：……”怎么说', () => {
  it('加 / 删元件、连 / 删线', () => {
    expect(describeChange(base, withParts(base.parts.slice(1)))).toBe('删除 1 个元件');
    expect(describeChange(withParts(base.parts.slice(1)), base)).toBe('添加 1 个元件');
    expect(describeChange(base, withWires(base.wires.slice(2)))).toBe('删除 2 根导线');
    expect(describeChange(withWires(base.wires.slice(2)), base)).toBe('连 2 根导线');
  });

  it('挪位置 = 移动元件；翻转 = 翻转元件', () => {
    expect(describeChange(base, withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, x: p.x + 3 } : p))))).toBe('移动元件');
    const flipped = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, flip: { h: true } } : p)));
    expect(describeChange(base, flipped)).toBe('翻转元件');
    expect(describeChange(flipped, base)).toBe('翻转元件');
    // 流水灯里第二盏灯是 p7（p5、p6 是两根线的编号：元件和线共用一个计数器）
    const two = withParts(base.parts.map((p) => (p.id === 'p2' || p.id === 'p7' ? { ...p, flip: { v: true } } : p)));
    expect(describeChange(base, two)).toBe('翻转 2 个元件');
  });

  it('只动了拐点 = 调整导线的走线；回到自动走线也算', () => {
    const w6 = base.wires.find((w) => w.id === 'w6')!;
    const moved = withWires(base.wires.map((w) => (w.id === 'w6' ? { ...w, via: [[100, 100]] } : w)));
    expect(describeChange(base, moved)).toBe('调整导线的走线');
    expect(describeChange(moved, base)).toBe('调整导线的走线');
    const { via: _drop, ...plain } = w6;
    const auto = withWires(base.wires.map((w) => (w.id === 'w6' ? (plain as typeof w) : w)));
    expect(describeChange(base, auto)).toBe('调整导线的走线');
    const both = withWires(base.wires.map((w) => (w.id === 'w6' || w.id === 'w42' ? { ...w, via: [[100, 100]] } : w)));
    expect(describeChange(base, both)).toBe('调整 2 根导线的走线');
  });

  it('剩下的才是修改参数', () => {
    const changed = withParts(base.parts.map((p) => (p.id === 'p2' ? { ...p, props: { ...p.props, color: 'blue' } } : p)));
    expect(describeChange(base, changed)).toBe('修改参数');
  });
});
