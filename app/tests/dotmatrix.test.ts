/**
 * 例程「8×8 点阵（板载直驱）」（app/src/examples/dotmatrix.ts）：
 *  - 接线核对：行 r1~r8 接 8 路驱动的输出节点（P1.0~P1.7 那几路），列 c1~c8 接 P0.0~P0.7；
 *  - 真编译跑一遍：口线快照验「按列轮流 + 每列送的图案字节」，点阵 view 验图案显示和约 0.5 秒换图；
 *  - 走线体检四条判据（照 muxi-board.test.ts 的 health()），异网交叉应是公共模块自带的 28 对。
 *
 * 已知情况：点阵 view 的每个像素带 120ms 余辉（packages/circuit display-dev.ts 的 Matrix8x8Device），
 * 一帧的 view = 最近 120ms 里亮过的像素并集。稳态扫描（一圈 ≈8ms）下每帧的 view 就是整幅图案——
 * 这正是学生在界面上该看到的；「一帧只有当前一列」在有余辉的 view 里做不到，逐列轮流用口线快照验。
 */
import { describe, expect, it } from 'vitest';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { CLOCK } from '../src/examples/shared';
import { cyclesToMs, hasSdcc, runExample } from './harness';
import { DOTMATRIX_EXAMPLE } from '../src/examples/dotmatrix';

/** C 代码里的表（2026-12-18 点阵改正放后照新画面映射换过的字节，见 work\AUDIT-display\img_transpose.py）：
 *  IMG[p][c] 管画面第 c+1 列，bit r = 那一列里第 r+1 行那个点（1 = 亮，bit0 是最上行） */
const IMG = [
  [0x0e, 0x1f, 0x3f, 0x7e, 0x7e, 0x3f, 0x1f, 0x0e], // 爱心
  [0x3c, 0x42, 0xa9, 0xa1, 0xa1, 0xa9, 0x42, 0x3c], // 笑脸
];
/** C 代码里的列选码：WEI[c] = 只放开第 c+1 列（P0.c 给 0，其余给 1） */
const WEI = [0xfe, 0xfd, 0xfb, 0xf7, 0xef, 0xdf, 0xbf, 0x7f];

/** 电路上第 c+1 列第 r+1 行那个点亮不亮 */
const lit = (p: number, r: number, c: number): number => (IMG[p][c] >> r) & 1;

/** 图案在点阵 view（rows[r-1] 的 bit(7-(c-1)) = 第 c+1 列）里的样子 */
const viewOf = (p: number): number[] =>
  Array.from({ length: 8 }, (_, r) =>
    Array.from({ length: 8 }, (_, c) => lit(p, r, c)).reduce((acc, b, c) => acc | (b << (7 - c)), 0),
  );

// 点阵正放后画面和程序表行列一致：view 就是标准「行字节」（bit7 在左）读出的图案，
// 这两幅左右对称，所以逐位等于 IMG 本身（work\AUDIT-display\img_transpose.py 算过、双向核对过）
const HEART_VIEW = [0x66, 0xff, 0xff, 0xff, 0x7e, 0x3c, 0x18, 0x00];
const SMILE_VIEW = [0x3c, 0x42, 0x81, 0xa5, 0x81, 0xbd, 0x42, 0x3c];

describe('例程 8×8 点阵（板载直驱）：接线', () => {
  it('行 r1~r8 接对应那一路驱动的输出节点（P1.0~P1.7），列 c1~c8 接 P0.0~P0.7', () => {
    const doc = DOTMATRIX_EXAMPLE.project.circuit;
    const nets = computeNets(doc);
    const id = (label: string): string => {
      const hit = doc.parts.find((p) => p.label === label);
      if (!hit) throw new Error(`电路里没有 ${label}`);
      return hit.id;
    };
    const netOf = (label: string, pin: string): number | undefined => nets.netOf.get(pinKey({ part: id(label), pin }));
    for (let i = 0; i < 8; i++) {
      expect(netOf('LED1', `r${i + 1}`), `r${i + 1} 应接第 ${201 + i} 路驱动的输出（D${201 + i} 正极）`).toBe(
        netOf(`D${201 + i}`, 'a'),
      );
      expect(netOf(`U1`, `P1${i}`), `P1.${i} 应接 Q${201 + i} 基极（行走驱动）`).toBe(netOf(`Q${201 + i}`, 'b'));
      expect(netOf('LED1', `c${i + 1}`), `c${i + 1} 应直连 P0.${i}`).toBe(netOf('U1', `P0${i}`));
    }
    // 行和列是不同的网：行经驱动，列直连
    expect(netOf('LED1', 'r1')).not.toBe(netOf('LED1', 'c1'));
  });
});

describe.skipIf(!hasSdcc())('例程 8×8 点阵（板载直驱）：真程序跑一遍', () => {
  const tOf = (f: { snapshot: { cycles: number } | null }): number => cyclesToMs(f.snapshot?.cycles ?? 0, CLOCK);
  const rowsOf = (f: { parts: Record<string, { view: unknown }> }, led1: string): number[] =>
    ((f.parts[led1]?.view as { rows?: number[] })?.rows ?? []).slice();

  it('编译通过、程序 ≤8192 字节、一直跑不停', async () => {
    const r = await runExample(DOTMATRIX_EXAMPLE.id, { ms: 200 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    let bytes = 0;
    for (const line of (r.compile.hex ?? '').split('\n')) {
      if (line.startsWith(':')) bytes += parseInt(line.slice(1, 3), 16);
    }
    expect(bytes, '程序的机器码字节数').toBeLessThanOrEqual(8192);
    expect(r.stops, '程序不该停').toEqual([]);
  });

  it('按列轮流：P0 一次只放开一列、8 列都轮到；P1 送的是当前列的图案字节；拨码 OFF 灯不亮', async () => {
    const r = await runExample(DOTMATRIX_EXAMPLE.id, { ms: 700, sampleMs: 1 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    expect(r.stops).toEqual([]);
    const led1 = r.partsByLabel.LED1;

    // 口线（锁存器）：帧间隔 1ms、每列亮约 1ms，采到的应是某一列的 WEI 值（偶尔采到换列瞬间 P1=0）
    const colOf = (p0: number): number => WEI.indexOf(p0 & 0xff);
    const seen = new Set<number>();
    const hits: Array<{ col: number; p1: number; t: number }> = [];
    for (const f of r.frames) {
      const t = tOf(f);
      if (t < 100) continue; // 开机第一圈还没扫稳，也避开复位残态
      const latch0 = f.snapshot?.ports[0].latch ?? -1;
      const latch1 = f.snapshot?.ports[1].latch ?? -1;
      const col = colOf(latch0);
      if (col >= 0) {
        seen.add(col);
        hits.push({ col, p1: latch1, t });
      }
    }
    expect([...seen].sort((a, b) => a - b), '8 列都应被轮到过').toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // 每一帧的 P1 只能是 0（换列前的清影）或该列的图案字节；每列都得采到过图案字节
    for (const { col, p1 } of hits) {
      expect([0, IMG[0][col], IMG[1][col]]).toContain(p1);
    }
    for (let col = 0; col < 8; col++) {
      const n = hits.filter((h) => h.col === col && h.p1 !== 0).length;
      expect(n, `第 ${col + 1} 列采到图案字节的帧数`).toBeGreaterThanOrEqual(5);
    }

    // 拨码开关 OFF：8 个灯的回路断开，一个都不亮（电流全给点阵的行线）
    const mid = r.frames.find((f) => tOf(f) >= 300)!;
    for (let bit = 0; bit < 8; bit++) {
      const d = r.partsByLabel[`D${201 + bit}`];
      expect((mid.parts[d]?.view as { on?: boolean })?.on, `D${201 + bit}`).toBe(false);
    }
  });

  it('画面：约 0.5 秒前是完整的爱心，之后换成笑脸；每帧像素不出两幅图案的范围', async () => {
    const r = await runExample(DOTMATRIX_EXAMPLE.id, { ms: 700, sampleMs: 1 });
    expect(r.compile.ok, JSON.stringify(r.compile)).toBe(true);
    const led1 = r.partsByLabel.LED1;
    expect(viewOf(0), '爱心应在 view 里长这样（和 patterns.py 算的一致）').toEqual(HEART_VIEW);
    expect(viewOf(1), '笑脸应在 view 里长这样').toEqual(SMILE_VIEW);

    let switchAt: number | null = null; // 第一帧出现「笑脸有、爱心没有」的点的时刻
    let orRows = new Array<number>(8).fill(0);
    for (const f of r.frames) {
      const t = tOf(f);
      const rows = rowsOf(f, led1);
      if (rows.length !== 8) continue;
      // 每一帧亮着的像素都必须属于两幅图案之一（不能冒出别的点）
      for (let i = 0; i < 8; i++) {
        expect(rows[i] & ~(HEART_VIEW[i] | SMILE_VIEW[i]), `t=${t.toFixed(0)}ms 第 ${i + 1} 行冒出了图案外的点`).toBe(0);
      }
      if (t >= 100 && t <= 400) {
        expect(rows, `t=${t.toFixed(0)}ms 爱心应整幅亮着（余辉把一圈 8ms 里扫过的列都留着）`).toEqual(HEART_VIEW);
        orRows = orRows.map((v, i) => v | rows[i]);
      }
      if (switchAt === null && rows.some((v, i) => v & ~HEART_VIEW[i] && (v & ~HEART_VIEW[i]) !== 0)) switchAt = t;
      if (t >= 650) {
        expect(rows, `t=${t.toFixed(0)}ms 换图后爱心余辉散尽，应只剩完整的笑脸`).toEqual(SMILE_VIEW);
      }
    }
    expect(orRows, '前 0.4 秒各帧像素按位或 = 完整爱心（每个点都真的被点亮过）').toEqual(HEART_VIEW);
    console.info(`[dotmatrix] 实测换图案时刻 ${switchAt?.toFixed(1)}ms（程序里 60 圈 ≈ 0.5 秒一换）`);
    expect(switchAt, `换图应发生在约 0.5 秒（实测 ${switchAt?.toFixed(1)}ms）`).toBeGreaterThanOrEqual(430);
    expect(switchAt).toBeLessThanOrEqual(580);
  });
});

// ───────────────────────── 走线体检（照 muxi-board.test.ts 的 health()） ─────────────────────────

describe('例程 8×8 点阵（板载直驱）：走线体检', () => {
  it('每根线点得到、不穿件、不重叠；异网交叉 = 公共模块自带的 28 对，没添新的', () => {
    const doc = DOTMATRIX_EXAMPLE.project.circuit;
    const r = analyzeCircuit(doc);
    const nameOf = (id: string): string => {
      const p = doc.parts.find((x) => x.id === id);
      return p ? p.label ?? p.type : id;
    };
    const describeWire = (id: string): string => {
      const w = doc.wires.find((x) => x.id === id);
      return w ? `${id} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : id;
    };
    const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([id, v]) => `${describeWire(id)} 点中率 ${v.toFixed(2)}`);
    const through = r.through.map((t) => `${describeWire(t.wire)} 穿过 ${t.part}(${t.type})`);
    const overlap = r.overlapDiff.map((o) => `${describeWire(o.a)} 和 ${describeWire(o.b)} 共线重叠 ${o.len}px`);
    if (low.length || through.length || overlap.length || r.unclickable.length) {
      console.info(
        `[dotmatrix] 体检没过：\n  ${[...low, ...through, ...overlap, ...r.unclickable.map((id) => `点不中 ${nameOf(id)}`)].join('\n  ')}`,
      );
    }
    if (r.crossPairs.length) {
      console.info(
        `[dotmatrix] 异网交叉 ${r.crossPairs.length} 处（crossDiff ${r.crossDiff}）：\n  ${r.crossPairs
          .map((p) => `${describeWire(p.a)} × ${describeWire(p.b)}`)
          .join('\n  ')}`,
      );
    }
    expect(low, '点中率不足 60% 的导线').toEqual([]);
    expect(through, '穿过别的元件').toEqual([]);
    expect(overlap, '不同网络的导线共线重叠').toEqual([]);
    expect(r.unclickable, '点不中的元件').toEqual([]);
    expect(r.crossPairs.length, '异网交叉对数（公共模块自带 28，例程不该再添）').toBe(28);
    console.info(`[dotmatrix] ${doc.parts.length} 个元件、${doc.wires.length} 根导线、最低点中率 ${Math.min(...[...r.ratios.values()]).toFixed(2)}`);
  });
});
