import type { CircuitDoc, PartInst } from './types';

/** 属性规范化成一段稳定的文字：键排序、丢掉 undefined，数组保序 */
function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'undefined';
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().filter((k) => o[k] !== undefined);
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
}

function sameProps(a: PartInst['props'], b: PartInst['props']): boolean {
  if (a === b) return true;
  const emptyA = !a || Object.keys(a).length === 0;
  const emptyB = !b || Object.keys(b).length === 0;
  if (emptyA || emptyB) return emptyA && emptyB;
  return canon(a) === canon(b);
}

/**
 * 两份电路在电气上是不是同一份：元件（编号、类型、属性）和接线（每根线的线号和两头）都一样，
 * 只差位置、转向、翻转、标号、导线拐点和颜色、注释这些界面上的东西。
 *
 * 给「运行的时候只是挪了元件，别把外围元件重建」用（app/src/sim/engine.ts 的 setCircuit）：
 * 以前任何改动都走 CircuitSim.load 把元件整个重建，液晶上的字、电位器的位置、存储器里的数据全没了。
 * 两头对调但线号没变的线算同一条（电气上是同一个连接）。
 */
export function sameWiring(a: CircuitDoc | null | undefined, b: CircuitDoc | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.parts.length !== b.parts.length || (a.wires?.length ?? 0) !== (b.wires?.length ?? 0)) return false;
  const partsA = new Map(a.parts.map((p) => [p.id, p] as const));
  for (const p of b.parts) {
    const q = partsA.get(p.id);
    if (!q || q.type !== p.type || !sameProps(q.props, p.props)) return false;
  }
  const wiresA = new Map((a.wires ?? []).map((w) => [w.id, w] as const));
  for (const w of b.wires ?? []) {
    const v = wiresA.get(w.id);
    if (!v) return false;
    const straight = v.a.part === w.a.part && v.a.pin === w.a.pin && v.b.part === w.b.part && v.b.pin === w.b.pin;
    const reversed = v.a.part === w.b.part && v.a.pin === w.b.pin && v.b.part === w.a.part && v.b.pin === w.a.pin;
    if (!straight && !reversed) return false;
  }
  return true;
}
