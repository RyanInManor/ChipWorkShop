import { describe, expect, it } from 'vitest';
import type { CircuitDoc, PartInst, Wire } from '../src/types';
import { sameWiring } from '../src/wiring-eq';

const part = (id: string, type = 'resistor', props?: PartInst['props']): PartInst => ({ id, type, x: 0, y: 0, props });
const wire = (id: string, a: string, ap: string, b: string, bp: string): Wire => ({ id, a: { part: a, pin: ap }, b: { part: b, pin: bp } });
const doc = (parts: PartInst[], wires: Wire[]): CircuitDoc => ({ version: 1, parts, wires });

const base = (): CircuitDoc =>
  doc(
    [part('u1', 'stc89c52rc'), part('r1', 'resistor', { resistance: 470 }), part('led1', 'led', { color: 'red' }), part('p1', 'pot', { resistance: 10000 })],
    [wire('w1', 'u1', 'P10', 'r1', 'a'), wire('w2', 'r1', 'b', 'led1', 'a'), wire('w3', 'p1', 'w', 'u1', 'P13')],
  );

describe('sameWiring：两份电路在电气上是不是同一份', () => {
  it('同一份 / 只差位置、转向、翻转、标号、拐点、注释 → 是同一份', () => {
    const a = base();
    expect(sameWiring(a, a)).toBe(true);
    const b = base();
    b.parts[1].x = 999;
    b.parts[1].y = -5;
    b.parts[3].rot = 3;
    b.parts[2].flip = { h: true, v: true };
    b.parts[0].label = '单片机';
    b.wires[0].via = [[10, 10], [20, 20]];
    b.wires[0].color = '#f00';
    b.notes = [{ id: 'n1', x: 0, y: 0, text: '随便写' }];
    expect(sameWiring(a, b)).toBe(true);
  });

  it('属性变了 → 不是同一份', () => {
    const a = base();
    const b = base();
    b.parts[1].props = { resistance: 1000 };
    expect(sameWiring(a, b)).toBe(false);
    const c = base();
    c.parts[1].props = { resistance: 470, extra: true };
    expect(sameWiring(a, c)).toBe(false);
    const d = base();
    d.parts[1].props = undefined;
    expect(sameWiring(a, d)).toBe(false);
  });

  it('属性的键顺序不同、值一样 → 是同一份；undefined 和没有这个键一样', () => {
    const a = doc([part('u1', 'stc89c52rc', { xram: 0, model: 'STC89C52RC', clock: 11059200 })], []);
    const b = doc([part('u1', 'stc89c52rc', { clock: 11059200, model: 'STC89C52RC', xram: 0 })], []);
    expect(sameWiring(a, b)).toBe(true);
    const c = doc([part('u1', 'stc89c52rc', { clock: 11059200, model: 'STC89C52RC', xram: 0, nothing: undefined } as unknown as PartInst['props'])], []);
    expect(sameWiring(a, c)).toBe(true);
  });

  it('类型变了、少了元件、多了元件、编号换了 → 不是同一份', () => {
    const a = base();
    const t = base();
    t.parts[1].type = 'capacitor';
    expect(sameWiring(a, t)).toBe(false);
    const less = base();
    less.parts.pop();
    expect(sameWiring(a, less)).toBe(false);
    const more = base();
    more.parts.push(part('c1', 'capacitor'));
    expect(sameWiring(a, more)).toBe(false);
    const renamed = base();
    renamed.parts[1].id = 'r2';
    expect(sameWiring(a, renamed)).toBe(false);
  });

  it('接线变了（换头、加线、删线、换线号）→ 不是同一份', () => {
    const a = base();
    const moved = base();
    moved.wires[0].b.pin = 'b';
    expect(sameWiring(a, moved)).toBe(false);
    const swapped = base();
    const w = swapped.wires[1];
    swapped.wires[1] = { ...w, a: w.b, b: w.a };
    // 两头对调但线号没变：电气上还是同一条连接
    expect(sameWiring(a, swapped)).toBe(true);
    const added = base();
    added.wires.push(wire('w9', 'led1', 'k', 'gnd1', 'gnd'));
    expect(sameWiring(a, added)).toBe(false);
    const removed = base();
    removed.wires.pop();
    expect(sameWiring(a, removed)).toBe(false);
    const renumbered = base();
    renumbered.wires[0].id = 'w1x';
    expect(sameWiring(a, renumbered)).toBe(false);
  });

  it('空的 / 坏的输入不当成同一份（宁可重建，也不把旧运行态留错）', () => {
    expect(sameWiring(null, null)).toBe(true);
    expect(sameWiring(base(), null)).toBe(false);
    expect(sameWiring(null, base())).toBe(false);
    expect(sameWiring(undefined, undefined)).toBe(true);
  });
});
