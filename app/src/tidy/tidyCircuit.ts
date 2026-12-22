/**
 * 一键整理：电气完全不变（每个网络的成员、每根线的两端引脚都不动），只把摆法和走线理整齐。
 * 纯函数：传一份电路进来，返回整理后的电路 + 「改了什么」清单 + 整理前后的体检；发现会改变电气就放弃并说明原因。
 *
 * 做的四件事（按顺序）：
 *  1. 吸附：元件坐标吸附到拖动网格（2 的倍数，和画布上拖动的吸附一致）；
 *  2. 对齐：同类型的同排 / 同列（见 tidyReport.findAlignClusters）里差着几个像素的，挪到多数派的位置；
 *  3. 挪开：外框互相压着的元件，沿压得最浅的方向挪开最小的一点距离（排在其后的让路，和画布的 z 序一致）；
 *  4. 理线：挪完元件重算走线。带手排拐点的线，先照 reanchorVia 把首尾挂回新引脚的横 / 竖延长线；
 *     **走线脏了的线**（穿过别人外框 / 点得到的比例不到 60% / 和异网的线叠在一起）才动：
 *     在「保持现在这样 / 去掉拐点走自动线 / 用自动路由器绕开元件重走」三个候选里，
 *     按每根线的扣分挑最少的（权重照 tidyReport，交叉 / 叠线加重——见 rewire 里的说明）。
 *     干净的手排线一律不碰（例程里量着摆的车道、学生自己排的线都不会被误伤）。
 *
 * 判退步（2026-12-18 修订，之前是「任何一类问题不许变多」逐类一票否决——越乱的电路越不敢动）：
 *  - 比的是**加权扣分（penaltyOf，不封底）**：整理后必须比整理前低（乱电路的分数会封在 0，光比分数比不出来）；
 *  - 硬伤一条都不许变多：叠件、点不到的元件、穿件；
 *  - 「点不到的线」容许多 1 根、异网叠线容许多 2 处、交叉容许 ≤40%（或 4 对）——都要求扣分至少降 15
 *    （约等于消灭 4 处穿件）才容忍：绕开压在车道上的元件，物理上就要多跨几根线；
 *  - 从「全做」开始，哪级不行退一级（不拆叠件 → 不对齐 → 连线也不理）；全都不行就一处都不动，
 *    并把「为什么不动」说清楚（decline 字段，界面照实告诉学生）。
 */
import { JUNCTION_TYPE, type CircuitDoc, type PartDef, type PartInst, type Wire } from '@sncc/circuit';
import { computeNets, defOf, hasSlantSeg, labelFor, orthogonalizeVia, partSize, pinKey, pinPosition, pinPositions, reanchorVia, wireRoute, type Pt } from '../circuitUtil';
import {
  boxIntersection,
  buildWorld,
  ENDPOINT_NEAR,
  keyOf,
  OVERLAP_MIN,
  overlapLen,
  partBox,
  partCenterClickable,
  probeRoute,
  segCross,
  segRectLen,
  type Box,
  type Route,
  type World,
} from './geom';
import { findAlignClusters, PART_GRID, penaltyOf, routeNetOf, SCORE_WEIGHTS, tidyReport, type TidyReport } from './tidyReport';
import { createRouter } from '../wiring/route';
import { SMART_SPACING } from '../wiring/smart';

/** 挪开叠件时留的空隙（画布单位） */
const SEPARATE_PAD = 2;
/** 挪开叠件的最多轮数（一轮把每个还压着的都挪开；个别新压上的下一轮处理） */
const SEPARATE_PASSES = 8;
/** 挪开叠件的「电线预算」：挪动把它自己连的线拉长不能超过这么多（曼哈顿近似；免得把贴在一起的一组元件拆散） */
const SEPARATE_WIRE_BUDGET = 40;
/** 整理一轮里绕路（A*）的最多尝试次数（**整轮各级共享一个池**，谁先用完谁认）：次数是硬数字——
 *  哪几根线能绕路、整理结果长什么样，都不看机器快慢；同一份电路整理一百次，结果一模一样。
 *  （二修前用墙钟当预算：预算一超就跳过后面的绕路，结果看运气；而且跳不掉那种「单次就烧几秒」的
 *  大头——见 work/AUDIT-tidy/summary.md「二修：尖峰」。） */
const MAX_DETOUR_TRIES = 24;
/** 两端引脚离得多近就不进 route()（世界像素；4 条车道 ≈ 80），改走下面的 miniDetour：
 *  route() 的 A* 对密堆区里的近距线对会大面积扫格（w17：两端只差 60，单次 route() 烧 3.8 秒——
 *  它每扩一步要查全部元件框 + 全部引脚圆，出口组合 × 边距档 × 两档搜索半径一乘就是上百次搜索），
 *  而近距线本来就有自动 Z 形兜底，迷你绕路足够。 */
const MIN_ASTAR_SPAN = 80;
/** 长跨线再叠加局部密堆（绕路包围盒里碰到的元件数）就干脆不试：A* 要大范围扫格（几百毫秒），
 *  绕出来的候选实测也全被判退步丢弃（收益 0）——纯烧时。门槛照 4 份乱电路的实测分布定的。 */
const LONG_SKIP_SPAN = 700;
const LONG_SKIP_DENSITY = 18;
/** miniDetour 的搜索格距 / 包围盒外扩 / 格子上限：近距线的局部搜索，代价是毫秒级硬上限 */
const MINI_G = 8;
const MINI_PAD = 100;
const MINI_MAX_CELLS = 1600;

/** 重走线的绕路预算池（整轮共享）：rewire 每发一次 route() 记一次账 */
export interface DetourBudget {
  tries: number;
}

// ── 过程追踪：每次 tidyCircuit 清空，记录各级判定和每一次绕路的耗时 / 采取与否。诊断和测试用，主流程不读它 ──

export interface TidyTraceEntry {
  kind: 'stage' | 'detour';
  /** 第几级（0 起，0 = 全做） */
  stage?: number;
  /** detour：哪根线、绕路花了多少毫秒、候选有没有被采纳、两端跨度、局部元件密度、扣分收益、走的哪台 */
  wire?: string;
  ms?: number;
  adopted?: boolean;
  span?: number;
  density?: number;
  gain?: number;
  how?: 'mini' | 'route' | 'skip';
  /** stage：这一级做完的判定 */
  verdict?: 'accepted' | 'rejected' | 'no-change';
  blocked?: string[];
  changed?: { snapped: number; aligned: number; separated: number; rewired: number };
}

let trace: TidyTraceEntry[] = [];
/** 最近一次 tidyCircuit 的全过程追踪（下次调用 tidyCircuit 时清空）。只增不改；耗时字段是墙钟，别拿它当确定性依据 */
export const tidyTrace = (): readonly TidyTraceEntry[] => trace;

export interface TidyChanges {
  /** 吸附到网格的元件 id */
  snapped: string[];
  /** 对齐到同排 / 同列的元件 id */
  aligned: string[];
  /** 挪开的叠件对（[没动的, 挪走的]） */
  separated: Array<[string, string]>;
  /** 理直的线（去掉绕路拐点 / 挂回引脚延长线 / 绕开元件重走的） */
  rewired: string[];
}

export interface TidyResult {
  ok: boolean;
  /** 放弃的原因（ok=false 时有） */
  reason?: string;
  /** 整理后的电路（ok=true 时有；一处都没改成时就是原来的那份，调用方拿引用相等判断「没动」） */
  circuit?: CircuitDoc;
  /** 改了什么 */
  changes?: TidyChanges;
  /** 给学生看的一句话，比如「把 3 个元件对齐、理直 5 根绕路的线」 */
  changeSummary?: string;
  /** 一处都没改成时「为什么不动」（比如「试过的几种整理法都会让线穿过元件」）；改成了就没有 */
  decline?: string;
  before: TidyReport;
  after?: TidyReport;
}

/**
 * 一份电路里带斜段的线有几根（每一段要么水平要么竖直，容差 0.5；自动线按它此刻的走法算）。
 * 「帮我整理」的判退步用（2026-12-19 Q49 A）：整理把横平竖直的线弄斜了，这一级就不要。
 * tidyGuard 测试和集成工具里的「老管线」参照也用它（同一天补的同一条规矩，见 app/tests/tidyGuard.test.ts）。
 */
export function slantWireCount(doc: CircuitDoc): number {
  const pins = buildWorld(doc).pins;
  let n = 0;
  for (const w of doc.wires) {
    const a = pins.get(keyOf(w.a.part, w.a.pin));
    const b = pins.get(keyOf(w.b.part, w.b.pin));
    if (a && b && hasSlantSeg(wireRoute(w, a, b))) n++;
  }
  return n;
}

/** 两份电路的电气是不是一模一样：每个网络（引脚集合 + 电源属性）和每根线的两端引脚都不能变 */
export function sameElectrics(a: CircuitDoc, b: CircuitDoc): boolean {
  const sig = (doc: CircuitDoc): string => {
    const n = computeNets(doc);
    return JSON.stringify({
      nets: n.nets.map((net) => ({ p: net.pins.map(pinKey).sort(), w: net.power })),
      wires: doc.wires.map((w) => `${pinKey(w.a)}~${pinKey(w.b)}`).sort(),
    });
  };
  return sig(a) === sig(b);
}

/** 一键整理的主入口。doc 不会被改（返回新的） */
export function tidyCircuit(doc: CircuitDoc): TidyResult {
  const before = tidyReport(doc);
  // 两条通道（2026-12-18 定）：
  //  - 电路**本来就很整齐**（加权扣分 < 40，即分数 > 60）：走保守通道——理线只做原来的两件事
  //    （把挪过元件的线首尾挂回引脚延长线 / 去掉明显绕路的拐点），判退步照旧「任何一类不许变多」。
  //    手工排的板子（例程、学生认真画的图）一根走线都不重排。
  //  - 电路**明显乱**（扣分 ≥ 40）：走大整理通道——脏了的线（穿件 / 被挡 / 叠线）用自动路由器绕开元件重走，
  //    判退步看扣分（乱电路的分数会封在 0，比分数比不出来）。
  const full = penaltyOf(before.counts) >= 40;
  // 分级尝试：从「全做」开始，哪一级做完判退步不过（见文件头「判退步」），就退到更保守的一级重来。
  const stages: Array<{ separate: boolean; align: boolean; rewire: boolean }> = [
    { separate: true, align: true, rewire: true },
    { separate: false, align: true, rewire: true },
    { separate: false, align: false, rewire: true },
    { separate: false, align: false, rewire: false },
  ];
  let decline: string | undefined;
  trace = [];
  // 绕路预算池：整轮共享 24 次（见 MAX_DETOUR_TRIES）。不读时钟——结果确定性靠它，时间上限靠它 + 出口预检
  const budget: DetourBudget = { tries: 0 };
  // 斜段基线：整理以后带斜段的线不许比这多（2026-12-19 Q49 A，见 slantWireCount）
  const slantBase = slantWireCount(doc);
  for (let stageIdx = 0; stageIdx < stages.length; stageIdx++) {
    const r = tidyStage(doc, before, stages[stageIdx], full, stageIdx, budget);
    if (!r) {
      trace.push({ kind: 'stage', stage: stageIdx, verdict: 'no-change' });
      continue; // 这一级一处都没改成
    }
    const verdict = full ? stageAccepted(before, r.after!) : legacyAccepted(before, r.after!);
    // 理线自己弄出来的斜段也算退步：体检表里没有斜段这一项，这里单独比（两条通道都比）。
    // R3 复核实测：流水灯 / 直流电机 / 8×8 点阵整理以后都冒出过斜段，以前照样被采纳
    const slants = slantWireCount(r.circuit!);
    if (slants > slantBase) {
      verdict.blocked.push('slant');
      verdict.ok = false;
    }
    trace.push({
      kind: 'stage',
      stage: stageIdx,
      verdict: verdict.ok ? 'accepted' : 'rejected',
      blocked: verdict.blocked,
      changed: {
        snapped: r.changes!.snapped.length,
        aligned: r.changes!.aligned.length,
        separated: r.changes!.separated.length,
        rewired: r.changes!.rewired.length,
      },
    });
    if (!verdict.ok) {
      if (!decline && verdict.blocked.length) decline = declineText(verdict.blocked);
      continue;
    }
    return { ...r, decline: undefined };
  }
  // 每一级都过不了判退步（或没的改）：不动，原样返回，并说清为什么不动
  return {
    ok: true,
    circuit: doc,
    changes: { snapped: [], aligned: [], separated: [], rewired: [] },
    changeSummary: '',
    decline,
    before,
    after: before,
  };
}

/**
 * 判一级整理的结果行不行（2026-12-18 修订，见文件头）：
 * 扣分（不封底）必须下降 + 硬伤类一条不许变多；
 * 「点不到的线」容许多 1 根，但只在扣分至少降 5 的时候才容忍；
 * 交叉容许变多（绕开压在车道上的元件，物理上就要多跨几根线），但只在扣分至少降 15
 * （约等于消灭 4 处穿件）且涨幅有界（≤40% 或 ≤4 对，取大）的时候才容忍——
 * 一条不许涨会把最需要整理的电路整个卡死（12-18 第一版就是这么变成「整理了个寂寞」的）。
 */
function stageAccepted(before: TidyReport, after: TidyReport): { ok: boolean; blocked: string[] } {
  const blocked: string[] = [];
  for (const k of ['overlapPairs', 'unclickableParts', 'through'] as const) {
    if (after.counts[k] > before.counts[k]) blocked.push(k);
  }
  if (after.counts.below60 > before.counts.below60 + 1) blocked.push('below60');
  const gain = penaltyOf(before.counts) - penaltyOf(after.counts);
  if (gain <= 0) blocked.push('gain');
  if (after.counts.below60 > before.counts.below60 && gain < 5) blocked.push('below60-trade');
  // 叠线容许多 2 处、交叉容许 ≤40%（或 4 对）——都只在扣分至少降 15（约等于消灭 4 处穿件）的时候才容忍：
  // 绕开压在车道上的元件，物理上就要多跨几根线（全乱的矩阵键盘上实测，候选挑选已经先尽量躲了）
  if (after.counts.overlapNet > before.counts.overlapNet + 2) blocked.push('overlapNet');
  if (after.counts.overlapNet > before.counts.overlapNet && gain < 15) blocked.push('overlapNet-trade');
  const crossTol = Math.max(4, Math.ceil(before.counts.crossPairs * 0.4));
  if (after.counts.crossPairs > before.counts.crossPairs + crossTol) blocked.push('crossPairs');
  if (after.counts.crossPairs > before.counts.crossPairs && gain < 15) blocked.push('cross-trade');
  return { ok: !blocked.length, blocked };
}

/**
 * 保守通道的判退步（原来的规矩，一个字没改）：有**任何一类**问题比整理前多了就不要这一级的结果。
 * 整齐的电路走这条通道（见 tidyCircuit 里的通道说明）——它的走线是手工排的，任何一类问题变多都说明动坏了。
 */
function legacyAccepted(before: TidyReport, after: TidyReport): { ok: boolean; blocked: string[] } {
  const blocked: string[] = [];
  for (const k of Object.keys(before.counts) as Array<keyof TidyReport['counts']>) {
    if (after.counts[k] > before.counts[k]) blocked.push(k);
  }
  return { ok: !blocked.length, blocked };
}

/** 「为什么不动」的一句话（给学生的 decline 提示用）。容差类（-trade）说的和它的本体是同一件事；
 *  只有 gain（整理了也不涨分）时是另一句。拼上「都会」念起来顺（「都会让线穿过元件」）。 */
const DECLINE_LABELS: Record<string, string> = {
  overlapPairs: '让元件叠在一起',
  unclickableParts: '让有的元件点不到',
  through: '让线穿过元件',
  overlapNet: '让不同网络的线叠在一起',
  'overlapNet-trade': '让不同网络的线叠在一起',
  crossPairs: '让导线交叉变多',
  'cross-trade': '让导线交叉变多',
  below60: '让线被挡住点不到',
  'below60-trade': '让线被挡住点不到',
  slant: '把横平竖直的线弄斜',
};

function declineText(blocked: string[]): string {
  const items = [...new Set(blocked.map((k) => DECLINE_LABELS[k]).filter(Boolean))];
  if (!items.length) return '整理了也不会更整齐';
  const extra = blocked.includes('gain') ? '（整理了也不见得更好）' : '';
  return `试过的几种整理法都会${items.join('、')}${extra}`;
}

/** 跑一级整理。返回 null = 这一级一处都没改成（导出给诊断脚本 / 测试分级复现用）。
 *  full = 大整理通道（乱电路）：脏了的线重走、判退步看扣分；不传（整齐电路）= 保守通道。
 *  stageIdx = 第几级（追踪用）；budget = 整轮共享的绕路次数池（不传自己开一个，单独跑一级时不受整轮约束）。 */
export function tidyStage(
  doc: CircuitDoc,
  before: TidyReport,
  stage: { separate: boolean; align: boolean; rewire: boolean },
  full = false,
  stageIdx = 0,
  budget: DetourBudget = { tries: 0 },
): TidyResult | null {
  const changes: TidyChanges = { snapped: [], aligned: [], separated: [], rewired: [] };

  // ── 1. 吸附（大整理通道带「点得到」守卫；保守通道照原样）──
  let parts: PartInst[] = doc.parts.map((p) => {
    // 接线点不是元件：它站在导线身上（拆分点），一吸附就离开线了（12-17 接线点）
    if (p.type === JUNCTION_TYPE) return p;
    const nx = Math.round(p.x / PART_GRID) * PART_GRID;
    const ny = Math.round(p.y / PART_GRID) * PART_GRID;
    if (nx === p.x && ny === p.y) return p;
    changes.snapped.push(p.id);
    return { ...p, x: nx, y: ny };
  });
  // 个别元件的中心本来就贴着别人的引脚圈 / 外框边，一吸附（≤1 格）就把自己变成「点下去选不中」
  // （点不到是 -4 的大头）。对这样的元件退而求其次：只吸一个轴；两个轴都不行就不吸这一块
  // （留它在原地离格，-1 比点不到的 -4 划算）。
  if (full && changes.snapped.length) {
    const nonJunction = (list: PartInst[]): PartInst[] => list.filter((p) => p.type !== JUNCTION_TYPE && defOf(p));
    const clickableIn = (list: PartInst[], id: string): boolean => {
      const world: World = buildWorld({ version: 1, parts: nonJunction(list), wires: [] });
      const idx = world.parts.findIndex((p) => p.inst.id === id);
      if (idx < 0) return true;
      return partCenterClickable(idx, world.parts[idx], world, labelFor(world.parts[idx].inst, doc));
    };
    const preUnclickable = new Set(before.unclickableParts);
    const parts1 = parts;
    const byId = new Map(doc.parts.map((p) => [p.id, p] as const));
    const fixed = new Map<string, PartInst>();
    for (const id of changes.snapped) {
      if (preUnclickable.has(id)) continue; // 本来就点不到的，吸附不会让它更坏
      if (clickableIn(parts1, id)) continue; // 吸完照样点得到：不用管
      const orig = byId.get(id)!;
      const cur = parts1.find((p) => p.id === id)!;
      const nx = Math.round(orig.x / PART_GRID) * PART_GRID;
      const ny = Math.round(orig.y / PART_GRID) * PART_GRID;
      let chosen: PartInst | null = null;
      for (const cand of [{ ...cur, x: nx, y: orig.y }, { ...cur, x: orig.x, y: ny }, orig]) {
        if (clickableIn(parts1.map((p) => (p.id === id ? cand : p)), id)) {
          chosen = cand;
          break;
        }
      }
      if (chosen) fixed.set(id, chosen);
    }
    if (fixed.size) {
      parts = parts.map((p) => fixed.get(p.id) ?? p);
      changes.snapped = changes.snapped.filter((id) => {
        const f = fixed.get(id);
        if (!f) return false; // 两个轴都不行：没吸，不记账
        const orig = byId.get(id)!;
        return f.x !== orig.x || f.y !== orig.y;
      });
    }
  }

  // ── 2. 对齐 ──
  if (stage.align) parts = applyAlign(parts, changes, full);

  // ── 3. 挪开叠件 ──
  if (stage.separate) {
    const beforeSep = parts;
    parts = separateOverlaps(parts, doc, changes, full);
    if (beforeSep !== parts) {
      // 挪开之后会有新的「同一排 / 同一列」露出来（叠着的两块把整条聚类挡住了），再对齐一遍
      parts = applyAlign(parts, changes, full);
    }
  }

  const movedFrom = new Map<string, { x: number; y: number }>();
  for (const p of parts) {
    const o = doc.parts.find((q) => q.id === p.id);
    if (o && (o.x !== p.x || o.y !== p.y)) movedFrom.set(p.id, { x: o.x, y: o.y });
  }

  // ── 4. 理线 ──
  const afterParts: CircuitDoc = { version: 1, parts, wires: doc.wires };
  const wires = stage.rewire ? (full ? rewire(doc, afterParts, movedFrom, changes, budget, stageIdx) : rewireLegacy(doc, afterParts, movedFrom, changes)) : doc.wires;
  const result: CircuitDoc = { version: 1, parts, wires };

  // 电气守卫：网络一个都不能变；变了就整体放弃（这不正常，但守着比改坏学生的电路强）
  if (!sameElectrics(doc, result)) {
    return { ok: false, reason: '没能整理：这样摆会改变电路的连接，为了安全这次没有改动。', before };
  }

  // 一处都没改成 = 这一级没东西可做
  const touched = changes.snapped.length + changes.aligned.length + changes.separated.length + changes.rewired.length;
  if (!touched) return null;

  const after = tidyReport(result);
  return { ok: true, circuit: result, changes, changeSummary: describeChanges(changes), before, after };
}

/** 把「同排 / 同列差几像素」的挪到多数派的位置（row 改 y、col 改 x；一个元件同时在排和列里就两个方向都挪）。
 *  full = 大整理通道：挪之前查一道「挪过去会不会压到别人 / 被别人压住中心」——压住了点下去选不中（-5），
 *  比没对齐（-1）亏，宁可这条不挪。保守通道不查（照原样，挪就挪了，由判退步兜底）。 */
function applyAlign(parts: PartInst[], changes: TidyChanges, full = false): PartInst[] {
  // 接线点不参与对齐（不是元件，位置钉在导线上）
  const world: World = buildWorld({ version: 1, parts: parts.filter((p) => p.type !== JUNCTION_TYPE), wires: [] });
  const targets = new Map<string, { x?: number; y?: number }>();
  for (const c of findAlignClusters(world.parts)) {
    for (const m of c.misaligned) {
      const t = targets.get(m.id) ?? {};
      if (c.axis === 'row') t.y = m.to;
      else t.x = m.to;
      targets.set(m.id, t);
    }
  }
  if (!targets.size) return parts;
  const movable = parts.filter((p) => p.type !== JUNCTION_TYPE && defOf(p));
  const boxes = new Map<string, Box>(movable.map((p) => [p.id, partBox(p, defOf(p)!)] as const));
  const covers = (c: { x: number; y: number }, b: Box): boolean => c.x >= b.x0 && c.x <= b.x1 && c.y >= b.y0 && c.y <= b.y1;
  const centerOf = (b: Box): { x: number; y: number } => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
  return parts.map((p) => {
    const t = targets.get(p.id);
    if (!t) return p;
    const x = t.x ?? p.x;
    const y = t.y ?? p.y;
    if (x === p.x && y === p.y) return p;
    if (full) {
      const def = defOf(p);
      if (def) {
        const ps = partSize(p, def);
        const nb: Box = { x0: x, y0: y, x1: x + ps.w, y1: y + ps.h };
        const nc = centerOf(nb);
        for (const o of movable) {
          if (o.id === p.id) continue;
          const ob = boxes.get(o.id)!;
          if (covers(nc, ob) || covers(centerOf(ob), nb)) return p; // 会压到人 / 被人压：不挪
        }
      }
    }
    if (!changes.aligned.includes(p.id)) changes.aligned.push(p.id);
    return { ...p, x, y };
  });
}

/**
 * 挪开「真压着」的元件：排在后面的外框把前面的外框中心盖住了（点下去选不中的那一种；
 * 外框只是搭着、中心没被盖住的对不算——例程本来就有意让外框贴着摆）。
 * 挪法：挪的是排在其后的（画布上层的让路）。先试「压得浅的方向、远离对方中心」挪开最小的一点；
 * 每个候选挪法都要过两道检查才采用：
 *   - 挪完两块的中心互不遮盖、也不把别的元件的中心盖住（挪进第三块的怀里 = 白挪）；
 *   - 挪动不把它的连线拉长太多（电线预算 SEPARATE_WIRE_BUDGET：贴得近的一组元件不拆散）。
 * 四个方向（左右上下）里挑「电线没拉长超预算里面挪得最近」的那个；都不过就这一对先不动。
 * 挪动量凑整到网格、挪完留 SEPARATE_PAD 的空隙。
 * full = 大整理通道：「不能压到别人的线上」这条检查不做了——乱电路的线马上要整体重绕，
 * 现在的走线形状当不了依据；保守通道照旧（整齐电路的走线是不重排的，压线要当场躲开）。
 */
function separateOverlaps(parts: PartInst[], doc: CircuitDoc, changes: TidyChanges, full = false): PartInst[] {
  // 可变的作业区：元件定义 + 当前框
  interface Item {
    inst: PartInst;
    def: PartDef;
    box: { x0: number; y0: number; x1: number; y1: number };
  }
  const items: Item[] = [];
  const idToIdx = new Map<string, number>();
  for (const p of parts) {
    // 接线点不参与挪开：它不是元件、外框是 0×0 的点，站在导线身上是应该的
    if (p.type === JUNCTION_TYPE) continue;
    const def = defOf(p);
    if (!def) continue;
    idToIdx.set(p.id, items.length);
    items.push({ inst: p, def, box: partBox(p, def) });
  }
  const centerOf = (b: { x0: number; y0: number; x1: number; y1: number }): { x: number; y: number } => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
  const covers = (p: { x: number; y: number }, b: { x0: number; y0: number; x1: number; y1: number }): boolean => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  /** 每个元件连着哪些线：[线id, 自己的引脚名, 对面的元件id, 对面的引脚名]（挪动的「电线预算」用走线的样子来算） */
  const pinPos = new Map<string, { x: number; y: number }>();
  for (const inst of parts) {
    const def = defOf(inst);
    if (!def) continue;
    // 引脚位置按翻转、旋转以后的算（pinPositions）：学生转过、翻过的元件，脚早就不在定义里的原位了
    for (const p of pinPositions(inst, def)) pinPos.set(`${inst.id}:${p.name}`, { x: p.x, y: p.y });
  }
  const wiresOf = new Map<string, Array<[string, string, string, string]>>();
  for (const w of doc.wires) {
    if (!pinPos.has(`${w.a.part}:${w.a.pin}`) || !pinPos.has(`${w.b.part}:${w.b.pin}`)) continue;
    for (const [own, ownPin, otherPart, otherPin] of [
      [w.a.part, w.a.pin, w.b.part, w.b.pin],
      [w.b.part, w.b.pin, w.a.part, w.a.pin],
    ] as Array<[string, string, string, string]>) {
      wiresOf.set(own, [...(wiresOf.get(own) ?? []), [w.id, ownPin, otherPart, otherPin]]);
    }
  }
  // 走线预算的参照世界（进函数时的样子；挪动的候选拿它来量「线变难看了多少」）
  const wireWorld: World = buildWorld({ version: 1, parts, wires: doc.wires });
  /**
   * 一根线在端点 pa→pb 时的「难看程度」：自动走线的样子里，中段被元件框挡住的量（大头）+ 走线长度。
   * 元件挪动会改变它连的线的端点，用这个分数的变化当「电线预算」：挪完它的线变得难看了多少。
   */
  const wireCost = (wireId: string, ownPart: string, ownPin: { x: number; y: number }, otherPart: string, other: { x: number; y: number }): number => {
    const pts = wireRoute({ id: wireId }, ownPin, other);
    let len = 0;
    const cum: number[] = [0];
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(len);
    }
    const probe = probeRoute({ wire: { id: wireId, a: { part: ownPart, pin: 'x' }, b: { part: otherPart, pin: 'y' } }, pts, len, cum, a: `${ownPart}:x`, b: `${otherPart}:y`, endParts: [ownPart, otherPart], order: -1 }, wireWorld, { excludeEnds: 0.15 });
    return (1 - probe.ratio) * 100 + len / 20;
  };
  /** 元件挪 (dx,dy) 之后，它连的线变难看了多少（挪得更好是负数） */
  const wireDelta = (inst: PartInst, dx: number, dy: number): number => {
    if (!dx && !dy) return 0;
    let delta = 0;
    for (const [wireId, ownPinName, otherPart, otherPinName] of wiresOf.get(inst.id) ?? []) {
      const own = pinPos.get(`${inst.id}:${ownPinName}`);
      const other = pinPos.get(`${otherPart}:${otherPinName}`);
      if (!own || !other) continue;
      delta += wireCost(wireId, inst.id, { x: own.x + dx, y: own.y + dy }, otherPart, other) - wireCost(wireId, inst.id, own, otherPart, other);
    }
    return delta;
  };
  const movedIds = new Set<string>();
  const pairKeys = new Map<string, [string, string]>();
  for (let pass = 0; pass < SEPARATE_PASSES; pass++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]; // 排在前面（下层）
        const b = items[j]; // 排在后面（上层）
        if (!covers(centerOf(a.box), b.box) && !covers(centerOf(b.box), a.box)) continue;
        // 候选挪法：左 / 右 / 上 / 下各挪「把压叠清出去的最小一步」，先试压得浅的方向
        const ix = boxIntersection(a.box, b.box);
        const penX = ix ? ix.x1 - ix.x0 : 0;
        const penY = ix ? ix.y1 - ix.y0 : 0;
        const stepX = Math.max(PART_GRID, Math.ceil((penX + SEPARATE_PAD) / PART_GRID) * PART_GRID);
        const stepY = Math.max(PART_GRID, Math.ceil((penY + SEPARATE_PAD) / PART_GRID) * PART_GRID);
        const dx = b.box.x0 + b.box.x1 >= a.box.x0 + a.box.x1 ? stepX : -stepX;
        const dy = b.box.y0 + b.box.y1 >= a.box.y0 + a.box.y1 ? stepY : -stepY;
        const candidates: Array<{ dx: number; dy: number; dist: number }> = [];
        if (penX <= penY) candidates.push({ dx, dy: 0, dist: Math.abs(dx) }, { dx: 0, dy, dist: Math.abs(dy) }, { dx: -dx, dy: 0, dist: Math.abs(dx) }, { dx: 0, dy: -dy, dist: Math.abs(dy) });
        else candidates.push({ dx: 0, dy, dist: Math.abs(dy) }, { dx, dy: 0, dist: Math.abs(dx) }, { dx: 0, dy: -dy, dist: Math.abs(dy) }, { dx: -dx, dy: 0, dist: Math.abs(dx) });
        let chosen: { dx: number; dy: number; delta: number; rank: number } | null = null;
        // 大整理通道的备胎：所有不压线的挪法都不行时，退而求其次挑压线的（线马上要重绕，压线可容忍）
        let chosenSoft: { dx: number; dy: number; delta: number; rank: number } | null = null;
        for (let rank = 0; rank < candidates.length; rank++) {
          const c = candidates[rank];
          const nx0 = b.box.x0 + c.dx;
          const ny0 = b.box.y0 + c.dy;
          const bps = partSize(b.inst, b.def);
          const nbox = { x0: nx0, y0: ny0, x1: nx0 + bps.w, y1: ny0 + bps.h };
          const nc = centerOf(nbox);
          // 挪完要真的不遮盖了，也不能闯进别的元件的怀里
          if (covers(centerOf(a.box), nbox) || covers(nc, a.box)) continue;
          let intrudes = false;
          for (let k = 0; k < items.length; k++) {
            if (k === i || k === j) continue;
            const o = items[k];
            if (covers(nc, o.box) || covers(centerOf(o.box), nbox)) {
              intrudes = true;
              break;
            }
          }
          if (intrudes) continue;
          // 会不会压到别人的线上（自己连的线不算，它们的端点会跟着接回来）。
          // 保守通道：压线 = 一票否决（整齐电路的走线不重排，压线要当场躲开）；
          // 大整理通道：只当软偏好（线马上要整体重绕，先挑不压线的挪法，实在没有再挑压线的）。
          let wireIntrudes = false;
          const inner = { x0: nbox.x0 + 3, y0: nbox.y0 + 3, x1: nbox.x1 - 3, y1: nbox.y1 - 3 };
          for (const r of wireWorld.routes) {
            if (r.endParts.includes(b.inst.id)) continue;
            let hit = false;
            for (let s = 1; s < r.pts.length; s++) {
              if (segRectLen(r.pts[s - 1], r.pts[s], inner) > 1) {
                hit = true;
                break;
              }
            }
            if (hit) {
              wireIntrudes = true;
              break;
            }
          }
          if (wireIntrudes && !full) continue;
          // 电线别拉长超预算（挪近了是负数更好）；几个方向都行就挑「电线最少变难看」的那个
          const delta = wireDelta(b.inst, c.dx, c.dy);
          if (delta > SEPARATE_WIRE_BUDGET) continue;
          if (full && wireIntrudes) {
            if (!chosenSoft || delta < chosenSoft.delta) chosenSoft = { dx: c.dx, dy: c.dy, delta, rank };
            continue;
          }
          if (!chosen || delta < chosen.delta) chosen = { dx: c.dx, dy: c.dy, delta, rank };
        }
        if (full && !chosen) chosen = chosenSoft;
        if (!chosen) continue;
        b.inst = { ...b.inst, x: b.inst.x + chosen.dx, y: b.inst.y + chosen.dy };
        b.box = partBox(b.inst, b.def);
        const key = `${a.inst.id}>${b.inst.id}`;
        if (!pairKeys.has(key)) pairKeys.set(key, [a.inst.id, b.inst.id]);
        movedIds.add(b.inst.id);
        moved = true;
      }
    }
    if (!moved) break;
  }
  if (!movedIds.size) return parts;
  changes.separated.push(...pairKeys.values());
  return parts.map((p) => {
    const idx = idToIdx.get(p.id) ?? -1;
    return idx >= 0 && movedIds.has(p.id) ? items[idx].inst : p;
  });
}

// ───────────────────────── 理线：保守通道（2026-12-17 的原版，一个字没改）─────────────────────────

/**
 * 原来的理线（整齐电路走这条）：带手排拐点的线，
 *  - 元件挪过、引脚也跟着挪了 → 先照 reanchorVia 把首尾拐点挂回新引脚的横 / 竖延长线（中间拐点不动）；
 *  - 再和「去掉拐点、自动走线」的形状比：穿过的别人外框量 + 点得到的比例 + 和别的线叠的量 + 总长，
 *    一样都不退步、且至少一样更好，才去掉拐点；否则保持手排（例程里避开元件的手排线不会被误伤）。
 * 自动走线的线不存拐点，没有东西可整理，原样返回。
 */
function rewireLegacy(before: CircuitDoc, after: CircuitDoc, movedFrom: Map<string, { x: number; y: number }>, changes: TidyChanges): Wire[] {
  const world: World = buildWorld(after);
  const junctionIds = new Set(after.parts.filter((p) => p.type === JUNCTION_TYPE).map((p) => p.id));
  const pinAt = (doc: CircuitDoc, partId: string, pin: string): { x: number; y: number } | null => {
    const inst = doc.parts.find((q) => q.id === partId);
    const def = inst ? defOf(inst) : undefined;
    return inst && def ? pinPosition(inst, def, pin) : null;
  };
  return after.wires.map((w, order) => {
    if (!w.via || !w.via.length) return w;
    const a = world.pins.get(keyOf(w.a.part, w.a.pin));
    const b = world.pins.get(keyOf(w.b.part, w.b.pin));
    if (!a || !b) return w;
    const pinA0 = pinAt(before, w.a.part, w.a.pin);
    const pinB0 = pinAt(before, w.b.part, w.b.pin);
    const fixA = !!movedFrom.has(w.a.part) && !!pinA0 && (pinA0.x !== a.x || pinA0.y !== a.y);
    const fixB = !!movedFrom.has(w.b.part) && !!pinB0 && (pinB0.x !== b.x || pinB0.y !== b.y);
    // 接在接线点上的线保持手排拐点：两根线的头得正好落在接线点上，回自动走线会把形状从点上拽走。
    // 对面的元件挪了就只把那一侧的拐点重新挂回引脚延长线；接线点自己不挪，它那一侧不重挂
    if (junctionIds.has(w.a.part) || junctionIds.has(w.b.part)) {
      if (!fixA && !fixB) return w;
      const anchoredJ = orthogonalizeVia(reanchorVia(w.via, a, b, fixA, fixB), a, b);
      if (!anchoredJ.length || samePts(anchoredJ, w.via)) return w;
      changes.rewired.push(w.id);
      return { ...w, via: anchoredJ };
    }
    const anchoredRaw = reanchorVia(w.via, a, b, fixA, fixB);
    // 引脚挪过（fixA / fixB）才需要重新挂拐点；挂回延长线之后再把斜段补成直角
    // （reanchor 对单拐点的线会留下斜段——fixA / fixB 抢同一个拐点）。
    // 引脚没挪就原样保留：手排的形状一个字都不动，别把学生的线白白改写一遍。
    let anchored = fixA || fixB ? (anchoredRaw.length ? orthogonalizeVia(anchoredRaw, a, b) : []) : reanchorVia(w.via, a, b, false, false);
    const aPt = { x: a.x, y: a.y };
    const bPt = { x: b.x, y: b.y };
    // 手排的线带着斜段（例程笔误、或旧版本挪元件留下的）：把斜段就地补成直角，保住手排的走法
    // （2026-12-18 Q41：以前斜线不算脏，保守通道一条都不理）。正交化不挪两端，接线点上的头还落在点上。
    if (anchored.length && hasSlantSeg(wireRoute({ id: w.id, via: anchored }, aPt, bPt))) {
      anchored = orthogonalizeVia(anchored, aPt, bPt);
    }
    // 候选一：保持手排（挂回延长线并补直角之后）；补完是直线 = 不再需要拐点
    const currentWire: Wire = anchored.length ? { ...w, via: anchored } : { id: w.id, a: w.a, b: w.b };
    const current = routeOf(currentWire, aPt, bPt, order);
    // 候选二：去掉拐点回自动走线
    const auto = routeOf({ id: w.id, a: w.a, b: w.b }, aPt, bPt, order);
    if (pickRoute(current, auto, world, w.id) === current) {
      if (!anchored.length) {
        // 拐点全塌到了直线上 = 手排已经没有意义，去掉
        changes.rewired.push(w.id);
        const { via: _drop, ...rest } = w;
        return rest as Wire;
      }
      if (!samePts(anchored, w.via)) {
        changes.rewired.push(w.id);
        return { ...w, via: anchored };
      }
      return w;
    }
    changes.rewired.push(w.id);
    const { via: _drop2, ...rest2 } = w;
    return rest2 as Wire;
  });
}

function samePts(a: Pt[], b: Pt[]): boolean {
  return a.length === b.length && a.every(([x, y], i) => x === b[i][0] && y === b[i][1]);
}

// ───────────────────────── 理线：大整理通道（2026-12-18：脏了的线才动，候选里挑扣分最少的）─────────────────────────

/**
 * 近距线的「迷你绕路」：在两端附近的局部格子上做两档宽度优先搜索，找一条避开元件框 / 引脚圆的正交路径，
 * 返回中间格点（作 via；空 = 没找到，调用方保持现状 / 自动线候选）。
 * 为什么不用 route()：近距线对在密堆区会让 route() 的 A* 大面积扫格（w17 实测单次 3.8 秒）；
 * 这台迷你版的格子数量和展开次数都写死了（几百格、几百步），代价是毫秒级硬上限，而且不读时钟。
 * 两档（取舍和 route() 的松档一致）：①躲元件框 + 躲引脚圆（点得到优先）；②引脚圆躲不开就只躲元件框。
 * 试过「别靠近别的线的折线也加罚」的小 Dijkstra：路径被挤到贴着元件框边走，级联下来反而更差（40.75 vs 56.5），放弃。
 * 路径质量不用它自己保证——候选要过 metricOf 的扣分门（穿件 / 挡线 / 叠线 / 交叉全算），更好才采纳。
 */
function miniDetour(a: Pt, b: Pt, world: World): Pt[] | null {
  const x0 = Math.min(a[0], b[0]) - MINI_PAD;
  const x1 = Math.max(a[0], b[0]) + MINI_PAD;
  const y0 = Math.min(a[1], b[1]) - MINI_PAD;
  const y1 = Math.max(a[1], b[1]) + MINI_PAD;
  const nx = Math.floor((x1 - x0) / MINI_G) + 1;
  const ny = Math.floor((y1 - y0) / MINI_G) + 1;
  if (nx < 2 || ny < 2 || nx * ny > MINI_MAX_CELLS) return null;
  // 两档避让（和 route() 的取舍一致）：①躲元件框 + 躲引脚圆（点得到优先）；②引脚圆躲不开时只躲元件框。
  // 密堆板上引脚一个挨一个，只有②能穿的窄缝 route() 也是靠松档才走通的
  const blockedBoxes = new Uint8Array(nx * ny);
  const blockedBoth = new Uint8Array(nx * ny);
  for (let gy = 0; gy < ny; gy++) {
    for (let gx = 0; gx < nx; gx++) {
      const x = x0 + gx * MINI_G;
      const y = y0 + gy * MINI_G;
      for (const p of world.parts) {
        // 缩进 2：贴着框边 2 像素以内不算挡（和穿件判定「贴边不算」同一个口气）
        if (x > p.box.x0 + 2 && x < p.box.x1 - 2 && y > p.box.y0 + 2 && y < p.box.y1 - 2) {
          blockedBoxes[gy * nx + gx] = 1;
          blockedBoth[gy * nx + gx] = 1;
          break;
        }
      }
      if (blockedBoth[gy * nx + gx]) continue;
      for (const pin of world.allPins) {
        if (Math.hypot(x - pin.x, y - pin.y) <= 7) {
          blockedBoth[gy * nx + gx] = 1;
          break;
        }
      }
    }
  }
  const bfs = (blockedGrid: Uint8Array): Pt[] | null => {
    const nearFree = (px: number, py: number): number => {
      const gx0 = Math.round((px - x0) / MINI_G);
      const gy0 = Math.round((py - y0) / MINI_G);
      for (let r = 0; r <= 4; r++) {
        for (let ddx = -r; ddx <= r; ddx++) {
          for (let ddy = -r; ddy <= r; ddy++) {
            if (Math.max(Math.abs(ddx), Math.abs(ddy)) !== r) continue;
            const gx = gx0 + ddx;
            const gy = gy0 + ddy;
            if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
            if (!blockedGrid[gy * nx + gx]) return gy * nx + gx;
          }
        }
      }
      return -1;
    };
    const s = nearFree(a[0], a[1]);
    const g = nearFree(b[0], b[1]);
    if (s < 0 || g < 0 || s === g) return null;
    // 宽度优先（步数最短），带父指针；格子总量写死，展开次数天然有上限
    const prev = new Int32Array(nx * ny).fill(-1);
    prev[s] = s;
    const queue: number[] = [s];
    for (let qi = 0; qi < queue.length && prev[g] < 0; qi++) {
      const cur = queue[qi];
      const cx = cur % nx;
      const cy = (cur - cx) / nx;
      for (const [ddx, ddy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as Array<[number, number]>) {
        const gx = cx + ddx;
        const gy = cy + ddy;
        if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
        const ni = gy * nx + gx;
        if (prev[ni] >= 0 || blockedGrid[ni]) continue;
        prev[ni] = cur;
        queue.push(ni);
        if (ni === g) break;
      }
    }
    if (prev[g] < 0) return null;
    const path: Pt[] = [];
    for (let cur = g; cur !== s; cur = prev[cur]) path.push([x0 + (cur % nx) * MINI_G, y0 + Math.floor(cur / nx) * MINI_G]);
    path.reverse();
    return path;
  };
  return bfs(blockedBoth) ?? bfs(blockedBoxes);
}

/** 一根线在「现在这个世界里」的体检数（口径和 tidyReport 一致：穿件 / 点得到 / 异网叠线 / 异网交叉 + 斜段） */
interface WireMetric {
  /** 穿过别人外框的处数（线×元件） */
  throughCount: number;
  /** 点得到的比例（采样口径和 tidyReport 一样） */
  ratio: number;
  /** 和异网的线共线叠在一起的处数 */
  overlapPairs: number;
  /** 和异网的线交叉的对数 */
  crossPairs: number;
  /** 有斜段（2026-12-18 Q41：挪元件留下的 / 例程笔误的斜线也算脏线，要理直） */
  slant: boolean;
  len: number;
}

/** 两根线的折线有没有真正相交成 X（共线不算、同引脚碰头不算，口径和 tidyReport.crossPairsOf 一致） */
function pairCross(A: Route, B: Route): boolean {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of B.pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  // 包围盒粗筛：A 的折点一个都不在 B 的包围盒里就不可能相交
  if (!A.pts.some(([px, py]) => px >= x0 && px <= x1 && py >= y0 && py <= y1)) return false;
  const near = (u: Pt, v: Pt): boolean => Math.hypot(u[0] - v[0], u[1] - v[1]) < ENDPOINT_NEAR;
  for (let s = 1; s < A.pts.length; s++) {
    const p1 = A.pts[s - 1];
    const p2 = A.pts[s];
    for (let t = 1; t < B.pts.length; t++) {
      const q1 = B.pts[t - 1];
      const q2 = B.pts[t];
      if (near(p1, q1) || near(p1, q2) || near(p2, q1) || near(p2, q2)) continue;
      if (segCross(p1, p2, q1, q2)) return true;
    }
  }
  return false;
}

/**
 * 重算走线。**只有走线脏了的线才动**（穿过别人外框 / 点得到 <60% / 和异网的线叠在一起）——
 * 干净的手排车道（例程）和学生自己排的线一个字都不碰。脏了的线在三个候选里挑扣分最少的：
 *   ① 保持现在这样（带手排拐点的先照 reanchorVia 把首尾挂回新引脚延长线，原来的规矩）；
 *   ② 去掉拐点走自动线（Z 形）；
 *   ③ 自动路由器绕开元件重走（app/src/wiring/route.ts，和画布画线用的是同一台；②还修不干净的才用它）。
 * 处理顺序按 doc.wires 的**倒序**走：体检口径里一根线只被「排在它后面」的线挡住，
 * 倒序走到每根线时，挡它的线都已经定了形，量出来的点得到比例和最终画面一致。
 * 别的线（还没轮到的）拿它现在的形状当「最好的猜测」记账：每根线的扣分都按「其它线此刻的样子」算，
 * 采纳了新形状就换掉账本里自己那根——交叉 / 叠线不会被理线自己造出来（12-18 第一版吃过这亏）。
 * 路由器全流程共享一台、开局把所有现有线都登记进车道账本：绕路的线让开所有人的车道。
 * 接在接线点上的线保持原来的保守规矩（只重挂引脚那一侧的拐点，不重走）。
 */
function rewire(
  before: CircuitDoc,
  after: CircuitDoc,
  movedFrom: Map<string, { x: number; y: number }>,
  changes: TidyChanges,
  budget: DetourBudget,
  stageIdx: number,
): Wire[] {
  const world = buildWorld(after);
  const netOf = routeNetOf(after, world);
  const junctionIds = new Set(after.parts.filter((p) => p.type === JUNCTION_TYPE).map((p) => p.id));
  const pinAt = (doc0: CircuitDoc, partId: string, pin: string): { x: number; y: number } | null => {
    const inst = doc0.parts.find((q) => q.id === partId);
    const def = inst ? defOf(inst) : undefined;
    return inst && def ? pinPosition(inst, def, pin) : null;
  };
  // 车道间距用固定的 SMART_SPACING（12，和画布的「聪明走线」同一个值）。试过照「整幅装进画布的估算缩放」
  // 放大（低缩放下相邻车道互挡，wire-health 的挡线口径会多几根）：A* 在密板上失败率暴涨（兜底重试变慢），
  // 分数和时间双双变差（LCD8 3.9 秒、全乱数码管 9.9 秒），放弃——低缩放下的车道互挡列进已知局限（12-18）。
  const router = createRouter(after, { spacing: SMART_SPACING });

  // 每根线此刻定下的形状（下标 = doc.wires 的下标；端点悬空的线是 null，不参评也不当遮挡——buildWorld 同款口径）
  const routes: Array<Route | null> = after.wires.map((w, i) => {
    const a = world.pins.get(keyOf(w.a.part, w.a.pin));
    const b = world.pins.get(keyOf(w.b.part, w.b.pin));
    return a && b ? routeOf(w, { x: a.x, y: a.y }, { x: b.x, y: b.y }, i) : null;
  });
  // 路由器的车道账本：现有的线全部登记进去，之后绕路的线让开所有车道
  for (const r of routes) if (r) router.occupy(r.pts);
  const blockWorld = (): World => ({ parts: world.parts, pins: world.pins, allPins: world.allPins, routes: routes.filter((r): r is Route => !!r) });
  const metricOf = (route: Route): WireMetric => {
    const probe = probeRoute(route, blockWorld());
    const net = netOf.get(route.wire.id);
    let overlapPairs = 0;
    let crossPairs = 0;
    for (const o of routes) {
      if (!o || o.wire.id === route.wire.id) continue;
      const on = netOf.get(o.wire.id);
      if (net === undefined || on === undefined || on === net) continue;
      if (overlapLen(route, o) > OVERLAP_MIN) overlapPairs++;
      if (pairCross(route, o)) crossPairs++;
    }
    return { throughCount: probe.through.length, ratio: probe.ratio, overlapPairs, crossPairs, slant: hasSlantSeg(route.pts), len: route.len };
  };
  /** 斜段在候选扣分里的分量：压过交叉（1.0/对）又轻于叠线（9/处）——带斜的「保持现状」候选
   *  要输给干净的自动线，但犯不着为了理一根斜线去多交叉两条（2026-12-18 Q41）。 */
  const SLANT_WEIGHT = 3;
  /** 一根线的扣分：穿件 / 挡线的权重和 tidyReport 一致；交叉给到 1.0/对（计分 0.25）、叠线的候选权重可调
   *  （主挑 9/处，收尾修复 30/处，计分里只有 3）——判退步对「交叉 / 叠线变多」卡得很紧，
   *  候选挑选就得比计分更嫌弃它们，不然绕出来的路总把门槛顶爆（12-18 实测）；
   *  斜段算 3（有斜的候选不如干净的自动线）；长度只当零头，避免两条一样好的线里挑长的。 */
  const penaltyOfWire = (m: WireMetric, overlapWeight: number): number =>
    SCORE_WEIGHTS.through * m.throughCount +
    SCORE_WEIGHTS.below60 * (m.ratio < 0.6 ? 1 : 0) +
    overlapWeight * m.overlapPairs +
    m.crossPairs +
    (m.slant ? SLANT_WEIGHT : 0) +
    m.len * 1e-4;
  // 脏线判据（2026-12-18 Q41 加斜段）：以前挪元件留下的斜线不算脏，「帮我整理」一条都不理
  const dirty = (m: WireMetric): boolean => m.throughCount > 0 || m.ratio < 0.6 || m.overlapPairs > 0 || m.slant;

  const out: Wire[] = after.wires.slice();
  /** 定下第 i 根线的最终形状：进结果、换掉账本里自己那根、补登车道；拐点和原来不一样就记一笔「理了线」 */
  const adopt = (i: number, w: Wire, aPt: { x: number; y: number }, bPt: { x: number; y: number }, wire: Wire): void => {
    // 兜底补直角（2026-12-19 Q49 A）：不管哪个候选胜出，落定的形状里不许留斜段。补直角不挪两端、
    // 不改变绕开元件的走法，只在斜段处添一个拐点；补完是直线就不需要拐点了
    if (wire.via && wire.via.length && hasSlantSeg(wireRoute(wire, aPt, bPt))) {
      const straight = orthogonalizeVia(wire.via, aPt, bPt);
      wire = straight.length ? { ...wire, via: straight } : { id: wire.id, a: wire.a, b: wire.b };
    }
    out[i] = wire;
    routes[i] = routeOf(wire, aPt, bPt, i);
    router.occupy(routes[i]!.pts);
    const same = JSON.stringify(wire.via ?? null) === JSON.stringify(w.via ?? null);
    if (!same && !changes.rewired.includes(w.id)) changes.rewired.push(w.id);
  };
  /** 带手排拐点的线：先照原规矩把首尾挂回新引脚的横 / 竖延长线（接线点的线只挂挪过的那一侧） */
  const currentWireOf = (w: Wire, a: { x: number; y: number }, b: { x: number; y: number }): { wire: Wire; isJunctionWire: boolean } => {
    let currentWire: Wire = w;
    let isJunctionWire = false;
    if (w.via && w.via.length) {
      const pinA0 = pinAt(before, w.a.part, w.a.pin);
      const pinB0 = pinAt(before, w.b.part, w.b.pin);
      const fixA = !!movedFrom.has(w.a.part) && !!pinA0 && (pinA0.x !== a.x || pinA0.y !== a.y);
      const fixB = !!movedFrom.has(w.b.part) && !!pinB0 && (pinB0.x !== b.x || pinB0.y !== b.y);
      if (junctionIds.has(w.a.part) || junctionIds.has(w.b.part)) {
        // 接在接线点上的线：两根线的头得正好落在接线点上。接线点自己不挪，它那一侧不重挂；
        // 对面的元件挪了就只把那一侧的拐点重新挂回引脚延长线（干净的时候保持原来的保守规矩）。
        // 脏了的线照样往下走候选（自动线 / 绕路的端点也正好落在接线点引脚上，电气不变）。
        isJunctionWire = true;
        if (fixA || fixB) {
          const anchoredJ = orthogonalizeVia(reanchorVia(w.via, a, b, fixA, fixB), a, b);
          if (anchoredJ.length) currentWire = { ...w, via: anchoredJ };
        }
      } else {
        const anchoredRaw = reanchorVia(w.via, a, b, fixA, fixB);
        // 引脚挪过（fixA / fixB）才需要重新挂拐点；挂回延长线之后再把斜段补成直角
        // （reanchor 对单拐点的线会留下斜段——fixA / fixB 抢同一个拐点）。
        // 引脚没挪就原样保留：手排的形状一个字都不动，别把学生的线白白改写一遍。
        const anchored = fixA || fixB ? (anchoredRaw.length ? orthogonalizeVia(anchoredRaw, a, b) : []) : reanchorVia(w.via, a, b, false, false);
        // 补完是直线 = 不再需要拐点
        currentWire = anchored.length ? { ...w, via: anchored } : { id: w.id, a: w.a, b: w.b };
      }
    }
    return { wire: currentWire, isJunctionWire };
  };
  /** 脏线的候选挑选：①保持现在这样（挂回引脚延长线之后）/ ②去掉拐点走自动线 / ③绕路重走（近距走迷你版、
   *  长距走 route()，见函数体里两道闸的说明），按扣分挑最少的。
   *  overlapWeight：叠线的候选权重（收尾修复时调大，宁可多穿一件也不叠线）。 */
  const pickBest = (i: number, w: Wire, a: { x: number; y: number }, b: { x: number; y: number }, overlapWeight: number): Wire => {
    const aPt = { x: a.x, y: a.y };
    const bPt = { x: b.x, y: b.y };
    const { wire: currentWire } = currentWireOf(w, a, b);
    const current = routeOf(currentWire, aPt, bPt, i);
    const m0 = metricOf(current);
    let bestWire = currentWire;
    let bestMetric = m0;
    let bestPenalty = penaltyOfWire(m0, overlapWeight);
    const auto = routeOf({ id: w.id, a: w.a, b: w.b }, aPt, bPt, i);
    const autoMetric = metricOf(auto);
    const pAuto = penaltyOfWire(autoMetric, overlapWeight);
    if (pAuto < bestPenalty - 1e-9) {
      bestWire = { id: w.id, a: w.a, b: w.b };
      bestMetric = autoMetric;
      bestPenalty = pAuto;
    }
    if (dirty(bestMetric) && budget.tries < MAX_DETOUR_TRIES) {
      budget.tries++;
      // 绕路的两个闸（都不用时钟，结果与机器快慢无关；时钟只在这里记进追踪）：
      //  ① 近距线（≤ 80 ≈ 4 条车道）不走 route()——密堆区里它会对近距线对大面积扫格（w17 单次 3.8 秒），
      //     改走 miniDetour（局部格子宽度优先，毫秒级硬上限）；
      //  ② 长跨线再叠加局部密堆（span>700 且绕路包围盒里 ≥18 个元件）干脆不试——
      //     实测这种 route() 要几百毫秒、绕出来的候选还全被判退步丢弃（收益 0）。
      const span = Math.hypot(a.x - b.x, a.y - b.y);
      const bx0 = Math.min(a.x, b.x) - 100;
      const bx1 = Math.max(a.x, b.x) + 100;
      const by0 = Math.min(a.y, b.y) - 100;
      const by1 = Math.max(a.y, b.y) + 100;
      let density = 0;
      for (const inst of after.parts) {
        const def = defOf(inst);
        if (!def) continue;
        const ps = partSize(inst, def);
        if (inst.x < bx1 && inst.x + ps.w > bx0 && inst.y < by1 && inst.y + ps.h > by0) density++;
      }
      const useMini = span <= MIN_ASTAR_SPAN;
      const skip = !useMini && span > LONG_SKIP_SPAN && density >= LONG_SKIP_DENSITY;
      let adopted = false;
      let gain = 0;
      let ms = 0;
      if (!skip) {
        const t0 = performance.now();
        let candidate: Wire | null = null;
        if (useMini) {
          // mini 返回的就是中间格点（不含两端引脚）
          const nodes = miniDetour([a.x, a.y] as Pt, [b.x, b.y] as Pt, world);
          if (nodes && nodes.length) candidate = { id: w.id, a: w.a, b: w.b, via: nodes.map((q) => [q[0], q[1]] as [number, number]) };
        } else {
          // 长跨线的 route() 走共享车道账本（开局登记 + 采纳补登）；返回的折线含两端，掐掉当 via
          const pts = router.route({ part: w.a.part, pin: w.a.pin }, { part: w.b.part, pin: w.b.pin }, w.id);
          if (pts.length > 2) candidate = { id: w.id, a: w.a, b: w.b, via: pts.slice(1, -1).map((q) => [q[0], q[1]] as [number, number]) };
        }
        ms = performance.now() - t0;
        if (candidate) {
          // 先补直角再评分（2026-12-19 Q49 A）：迷你绕路给的是格子上的中间点，头一个 / 末一个格点不一定和引脚同轴，
          // 直接连过去就是一段斜线（以前带着斜段也参与评分，斜段只扣 3 分，挡不住）
          if (candidate.via && candidate.via.length) {
            const straight = orthogonalizeVia(candidate.via, aPt, bPt);
            candidate = straight.length ? { ...candidate, via: straight } : { id: w.id, a: w.a, b: w.b };
          }
          const detourMetric = metricOf(routeOf(candidate, aPt, bPt, i));
          const pDetour = penaltyOfWire(detourMetric, overlapWeight);
          if (pDetour < bestPenalty - 1e-9) {
            gain = Math.round((bestPenalty - pDetour) * 100) / 100;
            bestWire = candidate;
            bestMetric = detourMetric;
            bestPenalty = pDetour;
            adopted = true;
          }
        }
      }
      trace.push({
        kind: 'detour',
        stage: stageIdx,
        wire: w.id,
        ms: Math.round(ms * 10) / 10,
        adopted,
        span: Math.round(span),
        density,
        gain,
        how: skip ? 'skip' : useMini ? 'mini' : 'route',
      });
    }
    return bestWire;
  };

  // ── 主循环：倒序（体检口径里一根线只被「排在它后面」的线挡住，倒序走到每根线时，挡它的都已定形）──
  for (let i = after.wires.length - 1; i >= 0; i--) {
    const w = after.wires[i];
    const a = world.pins.get(keyOf(w.a.part, w.a.pin));
    const b = world.pins.get(keyOf(w.b.part, w.b.pin));
    if (!a || !b) continue; // 端点悬空的线（不该有）：原样保留
    const aPt = { x: a.x, y: a.y };
    const bPt = { x: b.x, y: b.y };
    const { wire: currentWire, isJunctionWire } = currentWireOf(w, a, b);
    const m0 = metricOf(routeOf(currentWire, aPt, bPt, i));
    // 干净的线不折腾：带拐点的照旧比一比「去掉拐点走自动线是不是严格更好」（原来的 pickRoute 规矩），
    // 不更好就保持手排；不带拐点的（Z 形自动线）本来就没得比，原样保留。
    // 接线点的线保持原来的保守规矩：干净就一个字不动（不比「去掉拐点」，例程里两根线在点上碰头的形状不能拽走）。
    // pickRoute 比的是「掐头去尾、不算自家元件」的口径——自动线可能钻进自己元件身子底下它也看不出来，
    // 所以它挑中的自动线还要过一遍真口径的体检，脏就不要（照旧保持手排）。
    if (!dirty(m0)) {
      if (w.via && w.via.length && !isJunctionWire) {
        const auto = routeOf({ id: w.id, a: w.a, b: w.b }, aPt, bPt, i);
        let finalWire = currentWire;
        if (pickRoute(routeOf(finalWire, aPt, bPt, i), auto, blockWorld(), w.id) === auto) {
          if (!dirty(metricOf(auto))) finalWire = { id: w.id, a: w.a, b: w.b };
        }
        adopt(i, w, aPt, bPt, finalWire);
      } else adopt(i, w, aPt, bPt, currentWire);
      continue;
    }
    // ── 脏了的线：三个候选比扣分 ──
    adopt(i, w, aPt, bPt, pickBest(i, w, a, b, 9));
  }

  // ── 收尾修复：还和异网的线叠在一起的，用「极嫌弃叠线」的权重把候选重挑一遍。
  //  这时候所有人的形状都定形了，账最准；宁可多穿一件也不叠线（叠线是四条硬伤之一，一条不许多）。
  for (let i = 0; i < after.wires.length; i++) {
    const r0 = routes[i];
    if (!r0) continue;
    const net = netOf.get(r0.wire.id);
    let overlapPairs = 0;
    for (const o of routes) {
      if (!o || o.wire.id === r0.wire.id) continue;
      const on = netOf.get(o.wire.id);
      if (net === undefined || on === undefined || on === net) continue;
      if (overlapLen(r0, o) > OVERLAP_MIN) overlapPairs++;
    }
    if (!overlapPairs) continue;
    const w = after.wires[i];
    const a = world.pins.get(keyOf(w.a.part, w.a.pin));
    const b = world.pins.get(keyOf(w.b.part, w.b.pin));
    if (!a || !b) continue;
    const aPt = { x: a.x, y: a.y };
    const bPt = { x: b.x, y: b.y };
    const { wire: currentWire } = currentWireOf(w, a, b);
    const now0 = penaltyOfWire(metricOf(routeOf(currentWire, aPt, bPt, i)), 30);
    const best = pickBest(i, w, a, b, 30);
    const bestPenalty = penaltyOfWire(metricOf(routeOf(best, aPt, bPt, i)), 30);
    if (bestPenalty < now0 - 1e-9) adopt(i, w, aPt, bPt, best);
  }
  return out;
}

function routeOf(w: Wire, a: { x: number; y: number }, b: { x: number; y: number }, order: number): Route {
  const pts = wireRoute(w, a, b);
  let len = 0;
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(len);
  }
  return { wire: w, pts, len, cum, a: keyOf(w.a.part, w.a.pin), b: keyOf(w.b.part, w.b.pin), endParts: [w.a.part, w.b.part], order };
}

/**
 * 两条候选走线挑哪条（干净的手排线保不保留用）：去掉拐点走自动线，必须在
 *   穿过的别人外框、点得到的比例、和别的线叠在一起的量、总长
 * 四样里**一样都不退步、且至少一样更好**，才换；只要一样退步就保持手排。
 * 这样「绕了很远的冤枉路」会被理直，例程里那些为了避开元件特意手排的线不会被误伤。
 */
function pickRoute(current: Route, auto: Route, world: World, wireId: string): Route {
  const metric = (r: Route): { through: number; ratio: number; overlap: number; len: number } => {
    // 中段（掐掉两端各 15%）、只看「别人家的东西」挡了多少：线总要进到自己两端的引脚上，
    // 被自己的元件挡住是常数；而且短的线两头被自己元件框盖住的比例天然更大，
    // 不掐掉、不排除自己元件的话，会比出「绕远的线点得到比例更高」这种反直觉的结果
    const probe = probeRoute(r, world, { excludeEnds: 0.15, excludeEndParts: r.endParts });
    let overlap = 0;
    for (const o of world.routes) {
      if (o.wire.id === wireId) continue;
      overlap += overlapLen(r, o);
    }
    return { through: probe.through.reduce((s, t) => s + t.len, 0), ratio: probe.ratio, overlap, len: r.len };
  };
  const c = metric(current);
  const m = metric(auto);
  const noWorse = m.through <= c.through + 0.5 && m.ratio >= c.ratio - 0.01 && m.overlap <= c.overlap + 0.5 && m.len <= c.len + 0.5;
  const better = m.through < c.through - 0.5 || m.ratio > c.ratio + 0.01 || m.overlap < c.overlap - 0.5 || m.len < c.len - 0.5;
  return noWorse && better ? auto : current;
}

/** 「改了什么」的一句话（确认框和完成提示都用它） */
export function describeChanges(changes: TidyChanges): string {
  const items: string[] = [];
  if (changes.snapped.length) items.push(`把 ${changes.snapped.length} 个元件吸到格子上`);
  if (changes.aligned.length) items.push(`把 ${changes.aligned.length} 个元件对齐`);
  if (changes.separated.length) items.push(`挪开 ${changes.separated.length} 对叠在一起的元件`);
  if (changes.rewired.length) items.push(`理直 ${changes.rewired.length} 根绕路的线`);
  return items.join('、');
}
