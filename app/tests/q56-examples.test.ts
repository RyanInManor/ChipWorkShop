/**
 * Q56 继电器例程端到端：按键控制继电器（三极管驱动）。
 * 真编译 + 真仿真（跑法照 q42/q43-examples.test.ts / harness.ts）：
 *  - 起始（松开）：三极管截止，继电器释放，常闭 NC 那路的 D2 亮、常开 NO 那路的 D1 灭；
 *  - 500ms 按下按键：P1.0 变高 → 三极管导通 → 线圈约 4.66V ≥ 吸合值 3.75V → 约 10ms 后吸合，
 *    D1 亮、D2 灭；
 *  - 1200ms 松开：线圈断电，约 5ms 后释放，D1 灭、D2 亮。
 * 走线体检（点中率 / 穿件 / 异网重叠 / 元件点得中）也钉在这份文件里。
 */
import { describe, expect, test } from 'vitest';
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { EXAMPLES } from '../src/examples';
import type { Example } from '../src/examples';
import { computeNets, pinKey } from '../src/circuitUtil';
import { MIN_RATIO, analyzeCircuit } from './wire-health';
import { cyclesToMs, hasSdcc, runExample, type RunResult } from './harness';
import type { SimFrame } from '../src/sim/protocol';

const ID = 'relay-button';
const CLOCK = 11_059_200;

const ex: Example = (() => {
  const hit = EXAMPLES.find((e) => e.id === ID);
  if (!hit) throw new Error('清单里没有 relay-button');
  return hit;
})();

function tMs(frame: SimFrame): number {
  return cyclesToMs(frame.snapshot?.cycles ?? 0, CLOCK);
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

interface RelayView { energized?: boolean; coilVolts?: number | null }
interface LedView { on?: boolean; current?: number }

function viewOf(r: RunResult, f: SimFrame, label: string): Record<string, unknown> {
  const id = r.partsByLabel[label];
  if (!id) throw new Error(`电路里没有 ${label}`);
  return (f.parts[id]?.view ?? {}) as Record<string, unknown>;
}

describe('Q56 继电器例程：定义与接线', () => {
  test('offboard 标记、说明里讲了为什么要三极管', () => {
    expect(ex.offboard, '继电器不在教学板上，要标 offboard').toBe(true);
    expect(ex.appBoard).toBeFalsy();
    expect(ex.desc).toContain('三极管');
    expect(ex.project.circuit.parts.some((p) => p.type === 'relay')).toBe(true);
    // 三极管带了 β=200 的属性（口线 10kΩ 上拉的基极电流只有 0.39mA，β=100 撑不进饱和区）
    const q = ex.project.circuit.parts.find((p) => p.type === 'npn');
    expect(q?.props?.beta).toBe(200);
  });

  test('电气接线：线圈在 5V 和集电极之间；COM 接 5V；NO/NC 各带一盏灯', () => {
    const doc: CircuitDoc = ex.project.circuit;
    const nets = computeNets(doc);
    const byLabel = (label: string): PartInst => {
      const hit = doc.parts.find((p) => p.label === label);
      if (!hit) throw new Error(`电路里没有 ${label}`);
      return hit;
    };
    const netOf = (label: string, pin: string): number | undefined => nets.netOf.get(pinKey({ part: byLabel(label).id, pin }));
    const gndNet = netOf('KEY1', '2'); // 按键 2 脚是地网
    expect(gndNet).toBeDefined();
    // 驱动级
    expect(netOf('RLY1', 'b')).toBe(netOf('Q1', 'c'));
    expect(netOf('Q1', 'e')).toBe(gndNet);
    expect(netOf('R1', 'a')).toBe(netOf('U1', 'P10'));
    expect(netOf('R1', 'b')).toBe(netOf('Q1', 'b'));
    // 线圈另一头和 COM 都在 5V 网（两颗 vcc 符号相通，按类型找）
    const vccIds = doc.parts.filter((p) => p.type === 'vcc').map((p) => p.id);
    expect(vccIds.length).toBe(2);
    expect(nets.netOf.get(pinKey({ part: vccIds[0], pin: 'vcc' }))).toBe(nets.netOf.get(pinKey({ part: vccIds[1], pin: 'vcc' })));
    expect(netOf('RLY1', 'a')).toBe(nets.netOf.get(pinKey({ part: vccIds[0], pin: 'vcc' })));
    expect(netOf('RLY1', 'com')).toBe(nets.netOf.get(pinKey({ part: vccIds[1], pin: 'vcc' })));
    // 两路灯
    expect(netOf('RLY1', 'no')).toBe(netOf('R2', 'a'));
    expect(netOf('R2', 'b')).toBe(netOf('D1', 'a'));
    expect(netOf('D1', 'k')).toBe(gndNet);
    expect(netOf('RLY1', 'nc')).toBe(netOf('R3', 'a'));
    expect(netOf('R3', 'b')).toBe(netOf('D2', 'a'));
    expect(netOf('D2', 'k')).toBe(gndNet);
  });
});

describe('Q56 继电器例程：走线体检', () => {
  test('每根线点得到、不穿件、无异网重叠、元件点得中', () => {
    const doc = ex.project.circuit;
    const r = analyzeCircuit(doc);
    const nameOf = (pid: string): string => {
      const p = doc.parts.find((x) => x.id === pid);
      return p ? p.label ?? p.type : pid;
    };
    const describeWire = (wid: string): string => {
      const w = doc.wires.find((x) => x.id === wid);
      return w ? `${wid} ${nameOf(w.a.part)}.${w.a.pin} → ${nameOf(w.b.part)}.${w.b.pin}` : wid;
    };
    const low = [...r.ratios].filter(([, v]) => v < MIN_RATIO).map(([wid, v]) => `${describeWire(wid)} 点中率 ${v.toFixed(2)}`);
    expect(low, '点中率不足 60% 的导线').toEqual([]);
    expect(r.through, '穿过别的元件').toEqual([]);
    expect(r.overlapDiff, '不同网络导线共线重叠').toEqual([]);
    expect(r.unclickable, '点不中的元件').toEqual([]);
  });
});

describe.skipIf(!hasSdcc())('Q56 继电器例程端到端（真编译 + 真仿真）', () => {
  test('按下按键约 10ms 后吸合（D1 亮 D2 灭），松开约 5ms 后释放（D2 亮 D1 灭）', async () => {
    const r = await runExample(ID, {
      ms: 1800,
      sampleMs: 20,
      steps: [
        { atMs: 500, partLabel: 'KEY1', control: 'press', value: true },
        { atMs: 1200, partLabel: 'KEY1', control: 'press', value: false },
      ],
    });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);

    const stateAt = (f: SimFrame): { rly: RelayView; d1: LedView; d2: LedView } => ({
      rly: viewOf(r, f, 'RLY1') as RelayView,
      d1: viewOf(r, f, 'D1') as LedView,
      d2: viewOf(r, f, 'D2') as LedView,
    });

    // 松开段（按下前）：释放态，NC 灯亮、NO 灯灭
    const before = r.frames.filter((f) => tMs(f) >= 100 && tMs(f) < 480);
    expect(before.length, '按下前要有采样帧').toBeGreaterThan(5);
    for (const f of before) {
      const s = stateAt(f);
      expect(s.rly.energized, `t=${tMs(f).toFixed(0)}ms 该是释放态`).toBe(false);
      expect(s.d2.on, `t=${tMs(f).toFixed(0)}ms NC 灯该亮`).toBe(true);
      expect(s.d1.on, `t=${tMs(f).toFixed(0)}ms NO 灯该灭`).toBe(false);
    }

    // 按住段：线圈 4.66V，吸合后 NO 灯亮、NC 灯灭
    const held = r.frames.filter((f) => tMs(f) >= 540 && tMs(f) < 1150);
    expect(held.length, '按住段要有采样帧').toBeGreaterThan(5);
    for (const f of held) {
      const s = stateAt(f);
      expect(s.rly.energized, `t=${tMs(f).toFixed(0)}ms 该吸合了`).toBe(true);
      expect(s.d1.on, `t=${tMs(f).toFixed(0)}ms NO 灯该亮`).toBe(true);
      expect(s.d2.on, `t=${tMs(f).toFixed(0)}ms NC 灯该灭`).toBe(false);
    }
    const coilVs = held.map((f) => (viewOf(r, f, 'RLY1') as RelayView).coilVolts ?? 0);
    expect(Math.max(...coilVs), '按住时线圈电压该有 4.6V 上下').toBeGreaterThan(4.5);

    // 松开段（松开后）：弹回释放态
    const after = r.frames.filter((f) => tMs(f) >= 1235);
    expect(after.length, '松开段要有采样帧').toBeGreaterThan(5);
    for (const f of after) {
      const s = stateAt(f);
      expect(s.rly.energized, `t=${tMs(f).toFixed(0)}ms 该弹回释放态`).toBe(false);
      expect(s.d2.on, `t=${tMs(f).toFixed(0)}ms NC 灯该亮`).toBe(true);
      expect(s.d1.on, `t=${tMs(f).toFixed(0)}ms NO 灯该灭`).toBe(false);
    }
  }, 120000);
});
