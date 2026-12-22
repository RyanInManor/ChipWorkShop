/**
 * 「弄乱的电路」固定随机制造器（给 tidy 相关测试共用）：
 * 照 work/AUDIT/feel 审计的做法——把例程里的小元件随机挪 ±45×±30、偏移全是奇数（故意离格），
 * 固定随机种子（mulberry32），同一份例程每次造出来的乱电路一模一样。
 * 不动：接线点（JUNCTION_TYPE）、电源符号（vcc / gnd，它们钉在走线端点上）、单片机（学生拖乱的通常是周边小件）。
 */
import { JUNCTION_TYPE, type CircuitDoc, type PartInst } from '@sncc/circuit';

/** mulberry32：固定种子的伪随机数（0~1） */
function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 奇数偏移：范围 [-max, max] 里的奇数（偶数坐标 + 奇数偏移 = 故意离格） */
function oddOffset(rnd: () => number, max: number): number {
  const n = Math.floor(rnd() * max) + 1; // 1..max
  return 2 * n - 1; // 1,3,5..（全奇数）
}

/**
 * 拷贝一份 doc，把小元件挪乱。seed 固定 ⇒ 结果可复现。
 * count：挪几块。不传 = 周边小件全挪（最狠的一档）；传数字 = 随机挑几块挪（审计界面场景是拖乱 8 个）
 */
export function messyVersionOf(doc: CircuitDoc, opts?: { seed?: number; count?: number }): CircuitDoc {
  const seed = opts?.seed ?? 20261218;
  const count = opts?.count;
  const rnd = rng32(seed);
  const movable: PartInst[] = doc.parts.filter(
    (p) => p.type !== JUNCTION_TYPE && p.type !== 'vcc' && p.type !== 'gnd' && p.type !== 'stc89c52rc',
  );
  // 挑要挪的（count 不给就全挪）：洗一把牌取前 count 个，种子固定所以挑的也是同一批
  const picked = new Set<string>();
  const pool = [...movable.map((p) => p.id)];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const n = count === undefined ? pool.length : Math.min(count, pool.length);
  for (let i = 0; i < n; i++) picked.add(pool[i]);
  return {
    version: 1,
    parts: doc.parts.map((p) => {
      if (!movable.some((q) => q.id === p.id) || !picked.has(p.id)) return p;
      const dx = rnd() < 0.5 ? -oddOffset(rnd, 45) : oddOffset(rnd, 45);
      const dy = rnd() < 0.5 ? -oddOffset(rnd, 30) : oddOffset(rnd, 30);
      return { ...p, x: p.x + dx, y: p.y + dy };
    }),
    wires: doc.wires.map((w) => ({ ...w, via: w.via ? w.via.map((q) => [q[0], q[1]] as [number, number]) : undefined })),
  };
}
