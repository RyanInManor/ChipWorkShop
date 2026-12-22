/**
 * 电路的撤销 / 重做：每次改电路之前，把改之前的那一份整个留个底（最多 100 步）。
 * 整份留底比记“做了什么操作”简单得多，也不会错：撤销 = 换回上一份，重做 = 换回下一份。
 *
 * 只管电路（加 / 删 / 挪元件、连线、改参数）；代码的撤销是编辑器自己的。
 * 载入例程、打开别的实验是“换了一份实验”，不留底、也不把被换掉的那份放进这里
 * （那一步由“现在的实验还没保存”的对话框把关，见 actions.ts 的 loadExample / confirmReplace）。
 */
import { JUNCTION_TYPE, type CircuitDoc } from '@sncc/circuit';

const LIMIT = 100;
const past: CircuitDoc[] = [];
const future: CircuitDoc[] = [];

/** 要改电路了：把现在这一份留底（之后有一步就清空“重做”） */
export function pushCircuitHistory(prev: CircuitDoc): void {
  if (past[past.length - 1] === prev) return; // 同一份留两次没有意义
  past.push(prev);
  if (past.length > LIMIT) past.shift();
  future.length = 0;
}

/**
 * 把刚记的这一步并进上一步（按住方向键连发那种：一次按住只该算一步）。
 * base = 这一口气开始前的电路；它还在倒数第二位才并（中间要是插了别的改动就不动）。
 */
export function mergeCircuitHistory(base: CircuitDoc): void {
  if (past.length >= 2 && past[past.length - 2] === base) past.pop();
}

/** 撤销：换回上一份；current 是现在这一份（放进“重做”）。没有可撤销的返回 null */
export function undoDoc(current: CircuitDoc): CircuitDoc | null {
  const prev = past.pop();
  if (!prev) return null;
  future.push(current);
  return prev;
}

/** 重做：换回刚撤销的那一份。没有可重做的返回 null */
export function redoDoc(current: CircuitDoc): CircuitDoc | null {
  const next = future.pop();
  if (!next) return null;
  past.push(current);
  return next;
}

export function resetCircuitHistory(): void {
  past.length = 0;
  future.length = 0;
}

/**
 * 这一步做了什么（给“已撤销：……”的提示用）：拿改之后和改之前比。
 * 以前挪了位置之外一律说“修改参数”，翻转元件、拖拐点也这么显示，学生看了不知道撤掉的是什么（12-16 实测）。
 */
export function describeChange(before: CircuitDoc, after: CircuitDoc): string {
  // 接线点不是元件（线头落到导线上时自动生成的连接点），不数进「添加 / 删除元件」
  const real = (doc: CircuitDoc): number => doc.parts.filter((p) => p.type !== JUNCTION_TYPE).length;
  const dParts = real(after) - real(before);
  if (dParts > 0) return `添加 ${dParts} 个元件`;
  if (dParts < 0) return `删除 ${-dParts} 个元件`;
  const dJunctions = after.parts.length - before.parts.length;
  if (dJunctions > 0) return dJunctions > 1 ? `在导线上接出 ${dJunctions} 个分支` : '在导线上接出分支';
  const dWires = after.wires.length - before.wires.length;
  if (dWires > 0) return `连 ${dWires} 根导线`;
  if (dWires < 0) return `删除 ${-dWires} 根导线`;
  const pos = new Map(after.parts.map((p) => [p.id, p] as const));
  const kept = before.parts.filter((p) => pos.has(p.id));
  // 旋转放在“移动”前面说：rotateParts 会同时改 x / y（占位宽高对调时挪原点、让中心原地不动），
  // 先查 rot 才不会把“旋转了元件”错报成“移动元件”
  const rotated = kept.filter((p) => (pos.get(p.id)!.rot ?? 0) !== (p.rot ?? 0)).length;
  if (rotated > 0) return rotated > 1 ? `旋转 ${rotated} 个元件` : '旋转元件';
  if (kept.some((p) => pos.get(p.id)!.x !== p.x || pos.get(p.id)!.y !== p.y)) return '移动元件';
  const flipped = kept.filter((p) => JSON.stringify(pos.get(p.id)!.flip ?? null) !== JSON.stringify(p.flip ?? null)).length;
  if (flipped > 0) return flipped > 1 ? `翻转 ${flipped} 个元件` : '翻转元件';
  const wires = new Map(after.wires.map((w) => [w.id, w] as const));
  const rewired = before.wires.filter((w) => wires.has(w.id) && JSON.stringify(wires.get(w.id)!.via ?? null) !== JSON.stringify(w.via ?? null)).length;
  if (rewired > 0) return rewired > 1 ? `调整 ${rewired} 根导线的走线` : '调整导线的走线';
  return '修改参数';
}
