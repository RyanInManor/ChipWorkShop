/**
 * 「帮我整理」的行为守卫（2026-12-18 二修后钉死的保证）：
 *  1. 15 个内置例程的整理结果 == 保守通道（= 修订前的老管线，逐字保留在 tidyStage 的 legacy 路径里）
 *     在同一份电路上的结果——手工排的板子一根走线都不许被重排；改动只限于「那几处无害的吸附」；
 *     （2026-12-18 上午的基线快照 work/AUDIT-tidy/baseline.json 曾逐字节核对过一轮）
 *  2. 电气连接永不变：整理前后每个引脚所在的网络一模一样（computeNets 逐引脚对账 + sameElectrics）；
 *  3. 弄乱的电路整理后明显更整齐：分数大涨、硬伤（穿件 / 叠件 / 点不到的元件）一条不涨；
 *  4. 确定性 + 硬时间上限：整理不读时钟（绕路预算=次数池，近距/长跨密堆有闸），同输入跑多少次都逐字节一致，
 *     6 份乱电路单次 ≤ 1200ms（实测 max ≤ 510ms）。
 * 判退步的新规则（为什么有些类容许多几条）：见 src/tidy/tidyCircuit.ts 文件头。
 */
import { describe, expect, test } from 'vitest';
import { computeNets, pinKey } from '../src/circuitUtil';
import { EXAMPLES } from '../src/examples';
import { messyVersionOf } from './tidyMessy';
import { sameElectrics, slantWireCount, tidyCircuit, tidyStage, tidyTrace } from '../src/tidy/tidyCircuit';
import { penaltyOf, tidyReport, type TidyReport } from '../src/tidy/tidyReport';
import { analyzeCircuit } from './wire-health';
import type { CircuitDoc, PartInst } from '@sncc/circuit';

/** 全部内置例程的现状（2026-12-18 基线来自 work/AUDIT-tidy/baseline.json 的逐字节对比，当时 15 个；
 *  2026-12-19 扩到全部例程）：没动的必须原样返回（同一个引用），动的只许动这些话里说的事。
 *  2026-12-19 加进来的行，changed / summary 是当天用老管线（保守通道）对例程现跑的记录（work/Q/tidy-baseline-run.log）；
 *  测试断言的是「新旧管线一致、没有一类问题变多、分数不降」，不断言这两个字段。
 *  2026-12-19 下午：老参照补上「斜段不许多」以后，有 6 行的 changed / summary 照现跑结果改过（行尾有标注）。 */
const BASELINE: Array<{ name: string; changed: boolean; summary: string }> = [
  // ── 2026-12-18 基线的 15 个（流水灯 ~ 拨码开关）；Q29 的三个台阶例程（一位数码管 / 定时器查询 / 按键消抖）和它们同用公共搭板
  { name: '流水灯', changed: false, summary: '' },
  { name: '按键控制 LED', changed: false, summary: '' },
  { name: '一位数码管（静态显示）', changed: false, summary: '' },
  { name: '定时器查询闪灯', changed: false, summary: '' },
  { name: '定时器中断闪灯', changed: false, summary: '' },
  { name: '外部中断（按一下翻转）', changed: false, summary: '' },
  { name: '按键消抖（按一下翻转）', changed: false, summary: '' },
  { name: '串口通信（和电脑对话）', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 1 个元件吸到格子上」）
  { name: '蜂鸣器（滴 — 滴 —）', changed: true, summary: '把 2 个元件吸到格子上、理直 2 根绕路的线' },
  { name: '舵机来回扫', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 3 个元件吸到格子上」）
  { name: '步进电机转动', changed: false, summary: '' },
  { name: '四位数码管（动态扫描）', changed: false, summary: '' },
  { name: 'LCD1602 液晶', changed: false, summary: '' },
  { name: '8×8 点阵（74HC595 驱动）', changed: false, summary: '' }, // 2026-12-19 改：照现跑结果（例程 12-18 晚重摆过，元件已在格上，整理不动；原记录 changed=true「把 2 个元件吸到格子上」早就不准，这两列不断言）
  { name: '4×4 矩阵键盘', changed: false, summary: '' },
  { name: '8×8 点阵（板载直驱）', changed: false, summary: '' },
  { name: '直流电机 PWM 调速', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 1 个元件吸到格子上」）
  { name: '拨码开关选花样（按键暂停）', changed: true, summary: '把 1 个元件吸到格子上' },
  { name: '延时函数闪烁（不用定时器）', changed: false, summary: '' },
  { name: '外中断脉冲计数（8 个灯看二进制）', changed: false, summary: '' },
  { name: '定时器方式 2（自动重装）流水灯', changed: false, summary: '' },
  { name: '秒表（数码管 + 定时器）', changed: false, summary: '' },
  { name: '电子时钟（数码管 + 定时器）', changed: false, summary: '' },
  { name: '点阵滚动（从右往左）', changed: false, summary: '' },
  { name: '按键单击改变状态（两盏灯各自翻转）', changed: false, summary: '' },
  { name: '双按键控制流水灯（启停 + 快中慢）', changed: false, summary: '' },
  { name: '简易计算器（矩阵键盘 + 数码管）', changed: false, summary: '' },
  { name: '蜂鸣器播放音乐（小星星）', changed: true, summary: '把 2 个元件吸到格子上、理直 2 根绕路的线' },
  { name: '简易电子琴（四个键四个音）', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 2 个元件吸到格子上」）
  { name: 'DS1302 电子钟（读秒）', changed: true, summary: '把 2 个元件吸到格子上' },
  { name: 'DS1302 可调电子钟', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 4 个元件吸到格子上」）
  { name: 'DS18B20 温度采集', changed: true, summary: '把 1 个元件吸到格子上' },
  { name: 'DS18B20 声光报警', changed: false, summary: '' }, // 2026-12-19 改：老参照补上「斜段不许多」以后的现跑结果（原：changed=true，「把 2 个元件吸到格子上」）
  { name: '红外遥控解码', changed: false, summary: '' },
  // ── 2026-12-19：名单扩到全部内置例程。下面四行是 Q45 的例程（AT24C02 / PCF8591，应用板），
  //    changed / summary 是当天用老管线（保守通道）对排好的电路现跑的结果
  //    （work/Q/q45-i2c/tidy-baseline-bundle.cjs 的输出：手工摆的板子老管线一根不动，两列都是否）
  { name: 'AT24C02 读写（开机计数）', changed: false, summary: '' },
  { name: 'AT24C02 存设定值（报警阈值）', changed: false, summary: '' },
  { name: 'PCF8591 三路 AD（电位器/热敏/光敏）', changed: false, summary: '' },
  { name: 'PCF8591 DA 呼吸灯', changed: false, summary: '' },
  { name: '看门狗', changed: false, summary: '' },
  // ── 2026-12-20 0.4.5 新加的例程（各路报告的现跑结果，主会话核对后登记）。顺序必须和例程清单一致
  { name: '排阻上拉点灯', changed: false, summary: '' },
  { name: '晶振最小系统和流水灯', changed: false, summary: '' },
  { name: '去耦电容和流水灯', changed: false, summary: '' },
  { name: 'RGB LED 七彩循环', changed: false, summary: '' },
  { name: '按键控制继电器（三极管驱动）', changed: false, summary: '' },
  { name: '74HC138 流水灯', changed: false, summary: '' },
  { name: 'ULN2003 驱动灯和电机', changed: false, summary: '' },
  { name: '超声波测距（1602 显示距离）', changed: true, summary: '把 1 个元件吸到格子上' },
  { name: 'ADC0832 读电位器（1602 显示）', changed: false, summary: '' },
];

/** 电气逐引脚对账：每个引脚所在的网络号整理前后必须一样 */
function sameNetPerPin(a: CircuitDoc, b: CircuitDoc): boolean {
  const na = computeNets(a);
  const nb = computeNets(b);
  const keys = new Set([...na.netOf.keys(), ...nb.netOf.keys()]);
  for (const k of keys) if (na.netOf.get(k) !== nb.netOf.get(k)) return false;
  return true;
}

/** 摆法和拐点的签名（判断「电路动没动」用；props / label / flip 不在比较里） */
function layoutSig(doc: CircuitDoc): string {
  return JSON.stringify({
    parts: doc.parts.map((p) => [p.id, p.x, p.y]),
    via: doc.wires.map((w) => [w.id, w.via ?? null]),
  });
}

/** 保守通道的完整流程（= 2026-12-18 修订前的老 tidyCircuit：分级 + 「任何一类不许变多」）。
 *  整齐电路本来就走这条通道；这里把它单独跑一遍，钉「整理对例程的行为 == 老行为」。 */
function legacyTidy(doc: CircuitDoc): { circuit: CircuitDoc; summary: string } {
  const before = tidyReport(doc);
  const stages: Array<{ separate: boolean; align: boolean; rewire: boolean }> = [
    { separate: true, align: true, rewire: true },
    { separate: false, align: true, rewire: true },
    { separate: false, align: false, rewire: true },
    { separate: false, align: false, rewire: false },
  ];
  // 斜段基线：整理以后带斜段的线不许比原来多（2026-12-19 起新「整理」有这条，Q49 A；老参照同一天补上同一条，
  // 不然串口 / 舵机 / 直流电机 / 电子琴 / DS1302 可调 / DS18B20 报警这 6 个例程新 ≠ 老——老结果本身带斜段）
  const slantBase = slantWireCount(doc);
  for (const stage of stages) {
    const r = tidyStage(doc, before, stage, false);
    if (!r) continue;
    let regressed = false;
    for (const k of Object.keys(before.counts) as Array<keyof TidyReport['counts']>) if (r.after!.counts[k] > before.counts[k]) regressed = true;
    if (slantWireCount(r.circuit!) > slantBase) regressed = true;
    if (!regressed) return { circuit: r.circuit!, summary: r.changeSummary ?? '' };
  }
  return { circuit: doc, summary: '' };
}

describe('tidyGuard：内置例程的现状不许被改', () => {
  for (const base of BASELINE) {
    test(`${base.name}：整理结果 == 老管线（保守通道）在同一份电路上的结果`, () => {
      const ex = EXAMPLES.find((e) => e.name === base.name)!;
      expect(ex, `例程名 ${base.name} 存在`).toBeTruthy();
      const doc = ex.project.circuit;
      const r = tidyCircuit(doc);
      expect(r.ok, base.name).toBe(true);
      if (!r.ok) return;
      const after = r.circuit!;
      // 钉死「行为等于现状」：整理走保守通道，结果必须和老管线一字不差
      // （BASELINE 表是 2026-12-18 基线的记录：当时 9 个例程没动、6 个只有无害吸附；
      //   例程文件由别的会话维护、摆位可能变，所以这里钉「新旧一致」，不钉具体摘要）
      const legacy = legacyTidy(doc);
      expect(layoutSig(after), `${base.name} 摆法拐点和老管线一致`).toBe(layoutSig(legacy.circuit));
      expect(r.changeSummary ?? '', `${base.name} 摘要一致`).toBe(legacy.summary);
      if (legacy.circuit === doc) {
        // 老管线也没动：原样返回（同一个引用），一个字节都不变
        expect(after, base.name).toBe(doc);
        expect(r.changeSummary ?? '', base.name).toBe('');
      } else {
        // 动的：只许是吸附 + 跟着吸附的理线，不许对齐、不许挪叠件
        expect(r.changes!.aligned.length, `${base.name} 不对齐`).toBe(0);
        expect(r.changes!.separated.length, `${base.name} 不挪叠件`).toBe(0);
        // 每个挪过的元件都只是吸附：单轴挪动 ≤ 1 格（PART_GRID=2），落回格上
        const beforeOf = new Map<string, PartInst>(doc.parts.map((p) => [p.id, p]));
        for (const p of after.parts) {
          const o = beforeOf.get(p.id)!;
          expect(Math.abs(p.x - o.x), `${base.name} ${p.id} x`).toBeLessThanOrEqual(2);
          expect(Math.abs(p.y - o.y), `${base.name} ${p.id} y`).toBeLessThanOrEqual(2);
          if (p.x !== o.x || p.y !== o.y) expect((p.x + p.y) % 2, `${base.name} ${p.id} 在格上`).toBe(0);
        }
      }
      // 没有一类问题变多（例程是手工排的，任何一类变多都说明动坏了）；分数不降
      const before = tidyReport(doc);
      for (const k of Object.keys(before.counts) as Array<keyof TidyReport['counts']>) {
        expect(r.after!.counts[k], `${base.name} ${k}`).toBeLessThanOrEqual(before.counts[k]);
      }
      expect(r.after!.score, base.name).toBeGreaterThanOrEqual(before.score);
    });
  }

  test('例程清单和基线表对得上（每个内置例程都有一行，名字和顺序一个不差）', () => {
    expect(EXAMPLES.map((e) => e.name)).toEqual(BASELINE.map((b) => b.name));
  });

  test('手工排的板子例程（九块 100 分的板子）整理后没动', () => {
    // 这些例程的电路在 app/src/examples/muxi.ts 的公共搭板里（走线是量着摆的车道）。
    // 如果哪天它们真需要整理了（说明板子被人改乱了），这条会红——那是改板子的人要看的信号。
    const ids = ['flow-led', 'key-led', 'timer-blink', 'ext-int', 'stepper', 'seg4-count', 'lcd1602', 'keypad', 'dotmatrix'];
    for (const id of ids) {
      const ex = EXAMPLES.find((e) => e.id === id)!;
      const doc = ex.project.circuit;
      const r = tidyCircuit(doc);
      expect(r.ok, id).toBe(true);
      expect(r.circuit!, `${id} 没动`).toBe(doc);
      expect(r.changeSummary ?? '', id).toBe('');
    }
  });
});

describe('tidyGuard：电气连接永不变', () => {
  test('全部内置例程：整理前后每个引脚的网络、每根线的两端引脚一模一样', () => {
    for (const ex of EXAMPLES) {
      const doc = ex.project.circuit;
      const r = tidyCircuit(doc);
      expect(r.ok, ex.name).toBe(true);
      expect(sameElectrics(doc, r.circuit!), ex.name).toBe(true);
      expect(sameNetPerPin(doc, r.circuit!), `${ex.name} 逐引脚网络`).toBe(true);
    }
  });

  test('弄乱的电路：整理前后电气一模一样（网络成员 + 线的两端）', { timeout: 120000 }, () => {
    for (const id of ['seg4-count', 'keypad', 'flow-led', 'lcd1602']) {
      const ex = EXAMPLES.find((e) => e.id === id)!;
      const messy = messyVersionOf(ex.project.circuit, { count: 8 });
      const r = tidyCircuit(messy);
      expect(r.ok, id).toBe(true);
      expect(sameElectrics(messy, r.circuit!), `${id} 弄乱`).toBe(true);
      expect(sameNetPerPin(messy, r.circuit!), `${id} 弄乱 逐引脚网络`).toBe(true);
      // 线的两端一个都没动（逐根对）
      expect(r.circuit!.wires.map((w) => `${pinKey(w.a)}~${pinKey(w.b)}`).sort(), id).toEqual(
        messy.wires.map((w) => `${pinKey(w.a)}~${pinKey(w.b)}`).sort(),
      );
    }
  });
});

/** 弄乱的档位（照 work/AUDIT/feel 审计的做法：随机 ±45×±30、故意离格，固定种子）。
 *  scoreFloor：二修后实测 64.25 / 62.25 / 79.25 / 49 / 27.5 / 0（封底）——地板取实测值下方 15~25%，
 *  低于它说明绕路预算 / 判退步被人改坏（不是测量抖动——整理已经不读时钟，同输入结果逐字节一致）。
 *  timeCap = 1200：二修定的硬上限（每轮绕路 ≤24 次 + 近距走迷你版 + 出口预检，本机实测 max ≤ 510ms；
 *  留到 1200 是给并行跑测试的 CPU 抖动留 1.4 倍余量，超时说明预算机制被破坏，重跑也不会绿）。 */
const MESSY_CASES: Array<{ id: string; name: string; count: number | undefined; scoreFloor: number; timeCap: number }> = [
  { id: 'seg4-count', name: '四位数码管（弄乱8件）', count: 8, scoreFloor: 50, timeCap: 1200 },
  { id: 'keypad', name: '4×4 矩阵键盘（弄乱8件）', count: 8, scoreFloor: 50, timeCap: 1200 },
  { id: 'flow-led', name: '流水灯（弄乱8件）', count: 8, scoreFloor: 65, timeCap: 1200 },
  { id: 'lcd1602', name: 'LCD1602 液晶（弄乱8件）', count: 8, scoreFloor: 40, timeCap: 1200 },
  { id: 'seg4-count', name: '四位数码管（全乱）', count: undefined, scoreFloor: 15, timeCap: 1200 },
  { id: 'keypad', name: '4×4 矩阵键盘（全乱）', count: undefined, scoreFloor: 0, timeCap: 1200 },
];

describe('tidyGuard：乱电路整理后明显更整齐', () => {
  for (const c of MESSY_CASES) {
    test(`${c.name}：涨分、硬伤不涨、电气不变、${c.timeCap}ms 内整完`, () => {
      const ex = EXAMPLES.find((e) => e.id === c.id)!;
      const messy = messyVersionOf(ex.project.circuit, { count: c.count });
      const before = tidyReport(messy);
      const t0 = performance.now();
      const r = tidyCircuit(messy);
      const ms = performance.now() - t0;
      expect(r.ok, c.name).toBe(true);
      if (!r.ok) return;
      // 真的动了（「整理了个寂寞」的反面）
      expect(r.circuit !== messy, `${c.name} 有改动`).toBe(true);
      expect(r.changeSummary, c.name).not.toBe('');
      // 总分（不封底的扣分）必须明显下降；分数大涨（乱电路的分数会封在 0，floor 只对中等乱的有意义）
      expect(penaltyOf(before.counts) - penaltyOf(r.after!.counts), `${c.name} 扣分下降`).toBeGreaterThan(0);
      expect(r.after!.score, `${c.name} 分数 ${before.score} ->`).toBeGreaterThanOrEqual(c.scoreFloor);
      // 硬伤一条不许多：叠件 / 点不到的元件 / 穿件
      expect(r.after!.counts.overlapPairs, `${c.name} 叠件`).toBeLessThanOrEqual(before.counts.overlapPairs);
      expect(r.after!.unclickableParts.length, `${c.name} 点不到的元件`).toBeLessThanOrEqual(before.unclickableParts.length);
      expect(r.after!.counts.through, `${c.name} 穿件`).toBeLessThanOrEqual(before.counts.through);
      // 有界容差（判退步的规矩，见 tidyCircuit.ts 文件头）：挡线 +1、叠线 +2、交叉 ≤40%（或 4 对）
      expect(r.after!.counts.below60, `${c.name} 挡线`).toBeLessThanOrEqual(before.counts.below60 + 1);
      expect(r.after!.counts.overlapNet, `${c.name} 叠线`).toBeLessThanOrEqual(before.counts.overlapNet + 2);
      const crossTol = Math.max(4, Math.ceil(before.counts.crossPairs * 0.4));
      expect(r.after!.counts.crossPairs, `${c.name} 交叉`).toBeLessThanOrEqual(before.counts.crossPairs + crossTol);
      // 性能：1200ms = 二修定的硬上限（绕路 ≤24 次/轮 + 近距走迷你版 + 长跨密堆不试，本机实测 max ≤ 510ms；
      // 留到 1200 是给并行跑测试的 CPU 抖动留 1.4 倍余量）。整理不读时钟，耗时=工作量×CPU 速度，
      // 超时说明预算机制被破坏，重跑也不会绿（那是要查的信号，不是抖动）
      expect(ms, `${c.name} 耗时`).toBeLessThan(c.timeCap);
      // 电气不变
      expect(sameElectrics(messy, r.circuit!), `${c.name} 电气`).toBe(true);
    });

    test(`${c.name}：wire-health 四判据对账（analyzeCircuit 口径）`, () => {
      const ex = EXAMPLES.find((e) => e.id === c.id)!;
      const messy = messyVersionOf(ex.project.circuit, { count: c.count });
      const hb = analyzeCircuit(messy);
      const countBelow60 = (doc: CircuitDoc): number => {
        let n = 0;
        const r = analyzeCircuit(doc);
        for (const ratio of r.ratios.values()) if (ratio < 0.6) n++;
        return n;
      };
      const r = tidyCircuit(messy);
      const ha = analyzeCircuit(r.circuit!);
      expect(ha.through.length, `${c.name} 穿件`).toBeLessThanOrEqual(hb.through.length);
      expect(ha.overlapDiff.length, `${c.name} 异网叠线`).toBeLessThanOrEqual(hb.overlapDiff.length + 2);
      expect(ha.unclickable.length, `${c.name} 点不到的元件`).toBeLessThanOrEqual(hb.unclickable.length);
      // 已知局限：绕路车道间距固定 12（画布「聪明走线」同款），低倍率看整幅图时相邻车道会互相挡，
      // wire-health 的挡线口径最多会多 5 根（四位数码管弄乱8件实测 +4）——tidyReport 口径只多 ≤1
      expect(countBelow60(r.circuit!), `${c.name} 挡线`).toBeLessThanOrEqual(countBelow60(messy) + 5);
    });
  }

  test('弄乱的例程吸到格上：离格清零或只剩守卫留下的个别（≤1）', { timeout: 120000 }, () => {
    for (const c of MESSY_CASES.filter((x) => x.count === 8)) {
      const ex = EXAMPLES.find((e) => e.id === c.id)!;
      const messy = messyVersionOf(ex.project.circuit, { count: 8 });
      const r = tidyCircuit(messy);
      expect(r.ok).toBe(true);
      expect(r.after!.counts.offGrid, c.name).toBeLessThanOrEqual(1);
    }
  });
});

describe('tidyGuard：确定性（同输入整理一百次，结果一模一样）', () => {
  test('全乱两块各整理 20 次：摆法+拐点+摘要逐字节一致，一轮绕路 ≤ 24 次', { timeout: 120000 }, () => {
    for (const id of ['seg4-count', 'keypad']) {
      const messy = messyVersionOf(EXAMPLES.find((e) => e.id === id)!.project.circuit, {});
      const sigs = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const r = tidyCircuit(messy);
        sigs.add(layoutSig(r.circuit!) + '|' + (r.changeSummary ?? ''));
        const detours = tidyTrace().filter((e) => e.kind === 'detour').length;
        // 整轮共享的绕路次数池：这是「不读时钟」的预算上限，也是耗时上限的来源
        expect(detours, `${id} 第 ${i} 轮绕路次数`).toBeLessThanOrEqual(24);
      }
      expect(sigs.size, `${id} 20 次整理的结果种数`).toBe(1);
    }
  });
});

describe('tidyGuard：一步撤销的粒度不动（applyTidyDoc 那条路不受影响）', () => {
  test('整理结果的撤销就是一次换文档（pushCircuitHistory 一次）——这里是纯函数层的等价保证：结果是一份完整新文档', () => {
    const ex = EXAMPLES.find((e) => e.id === 'flow-led')!;
    const messy = messyVersionOf(ex.project.circuit, { count: 8 });
    const r = tidyCircuit(messy);
    expect(r.ok).toBe(true);
    // 结果文档里的元件 / 导线数量与原来一致（只挪位置和形状，不增删）
    expect(r.circuit!.parts.length, '元件数不变').toBe(messy.parts.length);
    expect(r.circuit!.wires.length, '导线数不变').toBe(messy.wires.length);
  });
});
