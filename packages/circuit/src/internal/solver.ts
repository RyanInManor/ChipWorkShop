/**
 * 直流电阻网络求解器（改进节点法 MNA）。
 *
 * 约定：
 * - 节点 0 恒为“地”（0V）。支路票有三种：
 *   - 电导 g 接在节点 a、b 之间（a 或 b 可以是 0）；
 *   - 电流源从 a 抽 i 安、往 b 注 i 安（诺顿等效都化成这种形式）；
 *   - 受控源（VCCS）：i = gm·(v_cp - v_cm)，从 out 抽出、注入 inn。
 * - 只有电导 + 电流源时矩阵对称正定（孤立节点会自动补一点点漏电导），用 Cholesky 分解；
 *   出现受控源票时矩阵不对称，受控源四端节点全部进稠密矩阵，改用带列主元的高斯消去。
 * - 浮空判定：电导 < 1e-8 S（>100MΩ）的支路视为“不算真正接连”，
 *   一个节点如果没有通过这种“有效支路”连到地，它所在的岛就是浮空的。
 */

export interface GStamp {
  a: number;
  b: number;
  /** 电导（西门子） */
  g: number;
}

export interface IStamp {
  a: number;
  b: number;
  /** 电流（安培），从 a 抽出、注入 b */
  i: number;
}

/** 压控电流源（VCCS）：i = gm·(v_cp - v_cm)，从 out 抽出、注入 inn */
export interface CStamp {
  /** 电流流出节点（受控源从它抽电流） */
  out: number;
  /** 电流注入节点 */
  inn: number;
  /** 控制电压正端 */
  cp: number;
  /** 控制电压负端 */
  cm: number;
  /** 跨导（西门子） */
  gm: number;
}

/** 一只二极管（LED / 三极管 be 结）在本次求解里的描述 */
export interface DiodeRef {
  /** 全局唯一键，比如 "led1#led" */
  key: string;
  /** 阳极节点 */
  a: number;
  /** 阴极节点 */
  k: number;
  /** 导通时挂的辅助节点（戴维南支路的中点；关断时 = -1） */
  m: number;
  /** 正向压降（V） */
  vf: number;
  /** 导通时的内阻（Ω） */
  ron: number;
  /** true = 不参与「零电流关断」，只按压降判关断（三极管 be 结：电流由外电路决定，压降撑住就是导通） */
  hold?: boolean;
}

/** 电导低于这个值当作漏电，不参与“浮空/接地”的连通性判断 */
export const CONDUCT_MIN = 1e-8;

// 求解器的草稿缓冲（只增不减，避免每次求解分配大数组；引擎单线程使用）
const scratch = {
  coupled: new Uint8Array(0),
  map: new Int32Array(0),
  gdiag: new Float64Array(0),
  ginj: new Float64Array(0),
  A: new Float64Array(0),
  rhs: new Float64Array(0),
  L: new Float64Array(0),
  y: new Float64Array(0),
  w: new Float64Array(0),
  v: new Float64Array(0),
};
const growF = (buf: Float64Array, n: number): Float64Array =>
  buf.length >= n ? buf : new Float64Array(n);

/**
 * 解线性方程组 G·v = i（节点 0 接地，电压恒 0，不参与方程）。
 * 返回长度 n 的电压数组（下标即节点号，v[0]=0）；矩阵退化时返回 null。
 *
 * 「只接地」的节点（没有任何跨节点电导）不进稠密矩阵，按 v = I/G 直解——
 * 这样的行只有对角元，塞进稠密矩阵解出来的也是同一个数，结果完全一致；
 * 但教学电路里大片未接线的引脚（每个都是自己的节点）都属这类，矩阵能小一大圈。
 *
 * 有受控源票（cs 非空）时：受控源的四端节点全部进稠密矩阵（受控源会往它们
 * 注入/抽电流，v = I/G 不再成立），矩阵不对称，走带列主元的高斯消去；
 * cs 为空时走的路径和原来完全一样（对称 + Cholesky）。
 */
export function solveLinear(n: number, gs: GStamp[], is: IStamp[], cs: CStamp[] = []): Float64Array | null {
  const m = n - 1; // 参与求解的节点数（节点 1..n-1）
  if (m <= 0) {
    const v0 = new Float64Array(n);
    return v0;
  }
  // 受控源票里有没有“有效”的（out≠inn、cp≠cm、gm>0、节点号合法；0 = 地，是合法端点）
  let hasCC = false;
  if (cs.length > 0) {
    for (const s of cs) {
      if (s.out === s.inn || s.cp === s.cm || !(s.gm > 0)) continue;
      if (s.out < 0 || s.inn < 0 || s.out >= n || s.inn >= n) continue;
      if (s.cp < 0 || s.cm < 0 || s.cp >= n || s.cm >= n) continue;
      hasCC = true;
      break;
    }
  }
  if (scratch.coupled.length < n) {
    scratch.coupled = new Uint8Array(n);
    scratch.map = new Int32Array(n);
  } else {
    scratch.coupled.fill(0, 0, n);
  }
  const coupled = scratch.coupled;
  const map = scratch.map;
  for (const s of gs) {
    if (s.a === s.b || s.a <= 0 || s.b <= 0) continue;
    coupled[s.a] = 1;
    coupled[s.b] = 1;
  }
  if (hasCC) {
    for (const s of cs) {
      if (s.out === s.inn || s.cp === s.cm || !(s.gm > 0)) continue;
      if (s.out < 0 || s.inn < 0 || s.out >= n || s.inn >= n) continue;
      if (s.cp < 0 || s.cm < 0 || s.cp >= n || s.cm >= n) continue;
      if (s.out > 0) coupled[s.out] = 1;
      if (s.inn > 0) coupled[s.inn] = 1;
      if (s.cp > 0) coupled[s.cp] = 1;
      if (s.cm > 0) coupled[s.cm] = 1;
    }
  }
  let mc = 0; // 进稠密矩阵的耦合节点数
  for (let k = 1; k < n; k++) {
    if (coupled[k]) {
      map[k] = mc++;
    } else {
      map[k] = -1;
    }
  }
  const v = growF(scratch.v, n).subarray(0, n);
  v.fill(0, 0, n);

  // ── 「只接地」节点：v = I/G ──
  const gdiag = growF(scratch.gdiag, n).subarray(0, n);
  const ginj = growF(scratch.ginj, n).subarray(0, n);
  gdiag.fill(0, 0, n);
  ginj.fill(0, 0, n);
  for (const s of gs) {
    if (s.a === s.b) continue;
    if (s.a === 0 && s.b > 0 && !coupled[s.b]) gdiag[s.b] += s.g;
    else if (s.b === 0 && s.a > 0 && !coupled[s.a]) gdiag[s.a] += s.g;
  }
  for (const s of is) {
    if (s.a === s.b) continue;
    if (s.a > 0 && !coupled[s.a]) ginj[s.a] -= s.i;
    if (s.b > 0 && !coupled[s.b]) ginj[s.b] += s.i;
  }
  for (let k = 1; k < n; k++) {
    if (!coupled[k]) v[k] = gdiag[k] > 0 ? ginj[k] / gdiag[k] : ginj[k] / 1e-9;
  }

  if (mc <= 0) return v;

  // ── 耦合节点：稠密 Cholesky ──
  const A = growF(scratch.A, mc * mc).subarray(0, mc * mc);
  A.fill(0, 0, mc * mc);
  const rhs = growF(scratch.rhs, mc).subarray(0, mc);
  rhs.fill(0, 0, mc);
  for (const s of gs) {
    if (s.a === s.b) continue;
    const { a, b, g } = s;
    if (a === 0) {
      const bb = map[b];
      if (bb >= 0) A[bb * mc + bb] += g;
    } else if (b === 0) {
      const aa = map[a];
      if (aa >= 0) A[aa * mc + aa] += g;
    } else {
      const aa = map[a];
      const bb = map[b];
      if (aa >= 0 && bb >= 0) {
        A[aa * mc + aa] += g;
        A[bb * mc + bb] += g;
        A[aa * mc + bb] -= g;
        A[bb * mc + aa] -= g;
      } else if (aa >= 0) {
        // 对端是「只接地」节点：对这行来说就是对地电导
        A[aa * mc + aa] += g;
      } else if (bb >= 0) {
        A[bb * mc + bb] += g;
      }
    }
  }
  for (const s of is) {
    if (s.a === s.b) continue;
    if (s.a > 0 && map[s.a] >= 0) rhs[map[s.a]] -= s.i;
    if (s.b > 0 && map[s.b] >= 0) rhs[map[s.b]] += s.i;
  }

  if (!hasCC) {
    // ── 无受控源：对称正定，Cholesky（与原有路径完全一致） ──
    // 完全孤立的节点补一点漏电导，保证矩阵正定可解（结果电压≈0，但浮空判定另有机制）
    for (let i = 0; i < mc; i++) {
      let sum = 0;
      for (let j = 0; j < mc; j++) sum += A[i * mc + j];
      if (!(sum > 0)) A[i * mc + i] += 1e-9;
    }
    // Cholesky：A = L·Lᵀ（下三角）
    const L = growF(scratch.L, mc * mc).subarray(0, mc * mc);
    for (let i = 0; i < mc; i++) {
      for (let j = 0; j <= i; j++) {
        let s = A[i * mc + j];
        for (let k = 0; k < j; k++) s -= L[i * mc + k] * L[j * mc + k];
        if (i === j) {
          if (!(s > 1e-20)) return null; // 数值上退化
          L[i * mc + i] = Math.sqrt(s);
        } else {
          L[i * mc + j] = s / L[j * mc + j];
        }
      }
    }
    // 前代 L·y = rhs
    const y = growF(scratch.y, mc).subarray(0, mc);
    for (let i = 0; i < mc; i++) {
      let s = rhs[i];
      for (let k = 0; k < i; k++) s -= L[i * mc + k] * y[k];
      y[i] = s / L[i * mc + i];
    }
    // 后代 Lᵀ·v = y
    const w = growF(scratch.w, mc).subarray(0, mc);
    for (let i = mc - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < mc; k++) s -= L[k * mc + i] * w[k];
      w[i] = s / L[i * mc + i];
    }
    for (let k = 1; k < n; k++) {
      const i = map[k];
      if (i >= 0) v[k] = w[i];
    }
    return v;
  }

  // ── 有受控源：矩阵不对称，先装配受控源项再带列主元高斯消去 ──
  // i = gm·(v_cp - v_cm) 从 out 抽出注入 inn：
  //   行 out：rhs -= i → 左端 A[out][cp] += gm, A[out][cm] -= gm
  //   行 inn：rhs += i → 左端 A[inn][cp] -= gm, A[inn][cm] += gm
  // （out/inn/cp/cm 已在上面全部标成耦合节点，map ≥ 0；cp/cm = 地时不进矩阵）
  for (const s of cs) {
    if (s.out === s.inn || s.cp === s.cm || !(s.gm > 0)) continue;
    if (s.out < 0 || s.inn < 0 || s.out >= n || s.inn >= n) continue;
    if (s.cp < 0 || s.cm < 0 || s.cp >= n || s.cm >= n) continue;
    const oo = s.out > 0 ? map[s.out] : -1; // out/inn = 地时不进矩阵（对 rhs 无贡献）
    const ii = s.inn > 0 ? map[s.inn] : -1;
    const pp = s.cp > 0 ? map[s.cp] : -1;
    const mm = s.cm > 0 ? map[s.cm] : -1;
    if (oo >= 0) {
      if (pp >= 0) A[oo * mc + pp] += s.gm;
      if (mm >= 0) A[oo * mc + mm] -= s.gm;
    }
    if (ii >= 0) {
      if (pp >= 0) A[ii * mc + pp] -= s.gm;
      if (mm >= 0) A[ii * mc + mm] += s.gm;
    }
  }
  // 孤立节点补漏（同上，非对称矩阵按行和判）
  for (let i = 0; i < mc; i++) {
    let sum = 0;
    for (let j = 0; j < mc; j++) sum += A[i * mc + j];
    if (!(sum > 0)) A[i * mc + i] += 1e-9;
  }
  // 高斯消去（带列主元），消元同步变换 rhs
  for (let k = 0; k < mc; k++) {
    let piv = -1;
    let pmax = 0;
    for (let i = k; i < mc; i++) {
      const av = Math.abs(A[i * mc + k]);
      if (av > pmax) {
        pmax = av;
        piv = i;
      }
    }
    if (!(pmax > 1e-20)) return null; // 数值上退化
    if (piv !== k) {
      for (let j = 0; j < mc; j++) {
        const t = A[k * mc + j];
        A[k * mc + j] = A[piv * mc + j];
        A[piv * mc + j] = t;
      }
      const t = rhs[k];
      rhs[k] = rhs[piv];
      rhs[piv] = t;
    }
    const pivVal = A[k * mc + k];
    for (let i = k + 1; i < mc; i++) {
      const f = A[i * mc + k] / pivVal;
      if (f === 0) continue;
      A[i * mc + k] = 0;
      for (let j = k + 1; j < mc; j++) A[i * mc + j] -= f * A[k * mc + j];
      rhs[i] -= f * rhs[k];
    }
  }
  // 回代
  const w2 = growF(scratch.w, mc).subarray(0, mc);
  for (let i = mc - 1; i >= 0; i--) {
    let s = rhs[i];
    for (let j = i + 1; j < mc; j++) s -= A[i * mc + j] * w2[j];
    w2[i] = s / A[i * mc + i];
  }
  for (let k = 1; k < n; k++) {
    const i = map[k];
    if (i >= 0) v[k] = w2[i];
  }
  return v;
}

/**
 * 浮空分析：返回每个节点是否浮空（没有通过 ≥ CONDUCT_MIN 的有效支路连到地）。
 * 电压对地的“绝对值”没有意义的岛，全部按浮空处理。
 */
export function analyzeFloating(n: number, gs: GStamp[]): boolean[] {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (const s of gs) {
    if (s.a === s.b) continue;
    if (s.g >= CONDUCT_MIN) union(s.a, s.b);
  }
  const g0 = find(0);
  const out = new Array<boolean>(n);
  for (let i = 0; i < n; i++) out[i] = find(i) !== g0;
  return out;
}
