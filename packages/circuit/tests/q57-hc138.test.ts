/**
 * Q57（74HC138 译码器）单元测试：真值表 / 门槛电压 / 输出驱动 LED / 浮空输入 / 画法。
 * 期望值全部来自 work/Q/q57-hc138/expected-values.py 的独立计算，不心算。
 * 真值表用 MCU 口线驱动 6 个输入（P1.0~P1.5 = A0/A1/A2/G1/G2A/G2B），穷举 64 种组合。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS } from '../src/index';
import type { PartInst } from '../src/index';
import { CLK, part, simOf, vOf, logicOf, wire, writePort, issuesOf } from './helpers';
import { HC138_ROUT, HC138_RIN, HC138_VTH_RATIO, hc138Select } from '../src/parts/extra/hc138';

const VCC = 5.0;

/** 真值表台架：6 个输入全接 P1.0~P1.5，芯片带电；P1 = n 一次写进 6 位输入 */
function truthBench(): CircuitSim {
  return simOf(
    [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('stc89c52rc', 'u1'),
      part('hc138', 'hc1'),
    ],
    [
      wire('v1.vcc', 'hc1.vcc'),
      wire('hc1.gnd', 'g1.gnd'),
      wire('u1.P10', 'hc1.a0'),
      wire('u1.P11', 'hc1.a1'),
      wire('u1.P12', 'hc1.a2'),
      wire('u1.P13', 'hc1.g1'),
      wire('u1.P14', 'hc1.g2a'),
      wire('u1.P15', 'hc1.g2b'),
    ],
  );
}

function viewOf(sim: CircuitSim, id: string): { selected: number; enabled: boolean; powered: boolean } {
  return sim.getStates()[id].view as { selected: number; enabled: boolean; powered: boolean };
}

describe('Q57 74HC138：完整真值表（64 种输入组合）', () => {
  it('使能有效 8 种：选中的那路 Y 输出低（≈0V），其余 7 路输出高（≈5V）', () => {
    const sim = truthBench();
    for (let a = 0; a < 8; a++) {
      // P1 = a：A0~A2 = a 的低 3 位，G1（bit3）=1，G2A/G2B（bit4/5）=0 → 使能
      const latch = a | 0x08;
      writePort(sim, 'u1', 1, latch, 100 + a);
      const want = hc138Select(a, 1, 0, 0);
      expect(want, `A2A1A0=${a.toString(2).padStart(3, '0')} 应选中 Y${want}`).toBe(a);
      const st = viewOf(sim, 'hc1');
      expect(st.enabled, `a=${a} 应使能`).toBe(true);
      expect(st.selected, `a=${a} 选中`).toBe(a);
      for (let i = 0; i < 8; i++) {
        const v = vOf(sim, `hc1.y${i}`);
        if (i === want) {
          expect(v, `a=${a}：Y${i} 被选中应输出低`).toBeLessThan(0.5);
          expect(logicOf(sim, `hc1.y${i}`), `a=${a}：Y${i} 逻辑`).toBe(0);
        } else {
          expect(v, `a=${a}：Y${i} 未选中应输出高`).toBeGreaterThan(4.5);
          expect(logicOf(sim, `hc1.y${i}`), `a=${a}：Y${i} 逻辑`).toBe(1);
        }
      }
    }
  });

  it('不使能 56 种（G1=0 或 G2A=1 或 G2B=1 的全部组合）：8 路全输出高', () => {
    const sim = truthBench();
    let count = 0;
    for (let n = 0; n < 64; n++) {
      const g1 = (n >> 3) & 1;
      const g2a = (n >> 4) & 1;
      const g2b = (n >> 5) & 1;
      if (g1 === 1 && g2a === 0 && g2b === 0) continue; // 使能的 8 种上面已穷举
      count++;
      writePort(sim, 'u1', 1, n, 200 + n);
      const st = viewOf(sim, 'hc1');
      expect(st.enabled, `n=${n}（二进制 ${n.toString(2).padStart(6, '0')}）不该使能`).toBe(false);
      expect(st.selected, `n=${n} 不该有选中路`).toBe(-1);
      for (let i = 0; i < 8; i++) {
        expect(vOf(sim, `hc1.y${i}`), `n=${n}：Y${i} 不使能应全高`).toBeGreaterThan(4.5);
        expect(logicOf(sim, `hc1.y${i}`), `n=${n}：Y${i} 逻辑`).toBe(1);
      }
    }
    expect(count, '不使能组合数 = 64 − 8').toBe(56);
  });

  it('纯函数 hc138Select：8 种使能各选中一路、56 种不使能返回 8（脚本穷举口径）', () => {
    let enabled = 0;
    let disabled = 0;
    for (let n = 0; n < 64; n++) {
      const sel = hc138Select(n & 7, (n >> 3) & 1, (n >> 4) & 1, (n >> 5) & 1);
      if (sel === 8) disabled++;
      else {
        enabled++;
        expect(sel).toBe(n & 7);
      }
    }
    expect(enabled).toBe(8);
    expect(disabled).toBe(56);
  });
});

describe('Q57 74HC138：输出驱动 LED（低电平亮）', () => {
  /** VCC → 470Ω → LED(a→k) → Y0 的标准回路（流水灯的每一路） */
  function ledBench(): CircuitSim {
    return simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'r1', { resistance: 470 }),
        part('led', 'd1'),
        part('hc138', 'hc1'),
      ],
      [
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'd1.a'),
        wire('d1.k', 'hc1.y0'),
        wire('v1.vcc', 'hc1.vcc'),
        wire('hc1.gnd', 'g1.gnd'),
        wire('v1.vcc', 'hc1.g1'), // 使能
        wire('hc1.g2a', 'g1.gnd'),
        wire('hc1.g2b', 'g1.gnd'),
        // A0~A2 悬空 = 000（下偏 10MΩ）→ 选中 Y0
      ],
    );
  }

  it('选中 Y0：LED 亮，回路电流 ≈ (5−2)/(470+25+50) = 5.50mA，Y0 ≈ 0.28V', () => {
    const sim = ledBench();
    const led = () => sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(led().on, '低电平亮：Y0 被选中，LED 应亮').toBe(true);
    const i = led().current;
    expect(i, '回路电流（脚本算出 5.5046mA）').toBeGreaterThan(5.2);
    expect(i).toBeLessThan(5.8);
    expect(vOf(sim, 'hc1.y0'), 'Y0 电压（脚本算出 0.2752V）').toBeGreaterThan(0.15);
    expect(vOf(sim, 'hc1.y0')).toBeLessThan(0.4);
    // 输出低灌电流：pinCurrent 为负（正 = 流出元件），量级同回路电流
    const cur = sim.probeAll()['hc1:y0'].current;
    expect(cur, 'Y0 灌电流应为负（往里灌）').toBeLessThan(-5.2);
    expect(cur).toBeGreaterThan(-5.8);
  });

  it('不使能（G1 接地）：8 路全高，LED 灭、电流 ≈ 0', () => {
    const sim = ledBench();
    sim.load({
      version: 1,
      parts: [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('resistor', 'r1', { resistance: 470 }),
        part('led', 'd1'),
        part('hc138', 'hc1'),
      ],
      wires: [
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'd1.a'),
        wire('d1.k', 'hc1.y0'),
        wire('v1.vcc', 'hc1.vcc'),
        wire('hc1.gnd', 'g1.gnd'),
        wire('hc1.g1', 'g1.gnd'), // G1 接地 = 不使能
        wire('hc1.g2a', 'g1.gnd'),
        wire('hc1.g2b', 'g1.gnd'),
      ],
    });
    sim.start(CLK);
    const led = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(led.on, '不使能时 LED 灭').toBe(false);
    expect(led.current, '不使能时电流 ≈ 0').toBeLessThan(0.05);
    expect(vOf(sim, 'hc1.y0'), 'Y0 不使能应输出高').toBeGreaterThan(4.5);
  });
});

describe('Q57 74HC138：输入门槛电压（CMOS ≈ VCC/2，不是引擎固定 classify 的 2.0V）', () => {
  it('5V：2.39V 分压读作 0（高于 2.0V 却是 0）；2.64V 读作 1', () => {
    // 分压：VCC → R1 → (节点→A0) → R2 → GND；R2 上还并着输入脚自己的 10MΩ 下偏
    // R1=26100 R2=24000 → 2.3922V；R1=24000 R2=27000 → 2.6437V（脚本算出）
    const build = (r1: number, r2: number): CircuitSim =>
      simOf(
        [
          part('vcc', 'v1'),
          part('gnd', 'g1'),
          part('resistor', 'r1', { resistance: r1 }),
          part('resistor', 'r2', { resistance: r2 }),
          part('hc138', 'hc1'),
        ],
        [
          wire('v1.vcc', 'r1.a'),
          wire('r1.b', 'r2.a'),
          wire('r2.b', 'g1.gnd'),
          wire('r1.b', 'hc1.a0'),
          wire('v1.vcc', 'hc1.vcc'),
          wire('hc1.gnd', 'g1.gnd'),
          wire('v1.vcc', 'hc1.g1'),
          wire('hc1.g2a', 'g1.gnd'),
          wire('hc1.g2b', 'g1.gnd'),
        ],
      );
    // 低于 VCC/2（2.3922V）：A0 读 0 → Y0 选中；引擎 classify(2.39) 会给 1，若用错门槛这条就红
    const lo = build(26100, 24000);
    const vLo = vOf(lo, 'hc1.a0');
    expect(vLo, '分压点应在 2.0~2.5V 之间（门槛区分带里）').toBeGreaterThan(2.0);
    expect(vLo).toBeLessThan(2.45);
    expect(vOf(lo, 'hc1.y0'), '2.39V < VCC/2：A0=0 → Y0 低').toBeLessThan(0.5);
    expect(vOf(lo, 'hc1.y1'), 'A0=0：Y1 高').toBeGreaterThan(4.5);
    // 高于 VCC/2（2.6437V）：A0 读 1 → Y1 选中
    const hi = build(24000, 27000);
    expect(vOf(hi, 'hc1.a0'), '分压点应高于 2.5V').toBeGreaterThan(2.55);
    expect(vOf(hi, 'hc1.y0'), 'A0=1：Y0 高').toBeGreaterThan(4.5);
    expect(vOf(hi, 'hc1.y1'), '2.64V ≥ VCC/2：A0=1 → Y1 低').toBeLessThan(0.5);
  });

  it('3.3V 供电：门槛跟着 VCC 走（1.65V），不是固定 2.5V', () => {
    const build = (r1: number, r2: number): CircuitSim => {
      const sim = new CircuitSim({ vcc: 3.3 });
      sim.load({
        version: 1,
        parts: [
          part('vcc', 'v1'),
          part('gnd', 'g1'),
          part('resistor', 'r1', { resistance: r1 }),
          part('resistor', 'r2', { resistance: r2 }),
          part('hc138', 'hc1'),
        ],
        wires: [
          wire('v1.vcc', 'r1.a'),
          wire('r1.b', 'r2.a'),
          wire('r2.b', 'g1.gnd'),
          wire('r1.b', 'hc1.a0'),
          wire('v1.vcc', 'hc1.vcc'),
          wire('hc1.gnd', 'g1.gnd'),
          wire('v1.vcc', 'hc1.g1'),
          wire('hc1.g2a', 'g1.gnd'),
          wire('hc1.g2b', 'g1.gnd'),
        ],
      });
      sim.start(CLK);
      return sim;
    };
    // 3.3V：R1=R2=39000 → 1.6468V < 1.65 → 读 0；R1=30000 R2=39000 → 1.8621V ≥ 1.65 → 读 1（脚本算出）
    const lo = build(39000, 39000);
    expect(vOf(lo, 'hc1.y0'), '3.3V 下 1.65V 门槛：1.647V 读 0 → Y0 低').toBeLessThan(0.5);
    const hi = build(30000, 39000);
    expect(vOf(hi, 'hc1.y0'), 'A0=1 → Y0 高').toBeGreaterThan(3.0);
    expect(vOf(hi, 'hc1.y1'), 'A0=1 → Y1 低').toBeLessThan(0.5);
  });

  it('常数出口：HC138_VTH_RATIO / HC138_ROUT / HC138_RIN 就是报告里写的口径', () => {
    expect(HC138_VTH_RATIO).toBe(0.5);
    expect(HC138_ROUT).toBe(50);
    expect(HC138_RIN).toBe(10_000_000);
  });
});

describe('Q57 74HC138：浮空输入 / 没供电', () => {
  it('输入脚全悬空：读作低电平（下偏 10MΩ）→ G1 悬空 = 不使能，8 路全高；G2A/G2B 悬空 = 有效', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('hc138', 'hc1')],
      [wire('v1.vcc', 'hc1.vcc'), wire('hc1.gnd', 'g1.gnd')],
    );
    const st = viewOf(sim, 'hc1');
    expect(st.powered, '只接了电源').toBe(true);
    expect(st.enabled, 'G1 悬空读 0 = 不使能').toBe(false);
    for (let i = 0; i < 8; i++) expect(vOf(sim, `hc1.y${i}`), `Y${i} 全高`).toBeGreaterThan(4.5);
    // 输入脚被下偏拉到 ≈0V（不悬空、不 NaN）
    for (const p of ['a0', 'a1', 'a2', 'g1', 'g2a', 'g2b']) {
      expect(vOf(sim, `hc1.${p}`), `${p} 悬空应被下偏拉到低`).toBeLessThan(0.1);
    }
    // 把 G1 接上高电平：A0~A2 仍悬空（=000）→ 选中 Y0
    sim.load({
      version: 1,
      parts: [part('vcc', 'v1'), part('gnd', 'g1'), part('hc138', 'hc1')],
      wires: [
        wire('v1.vcc', 'hc1.vcc'),
        wire('hc1.gnd', 'g1.gnd'),
        wire('v1.vcc', 'hc1.g1'),
        wire('hc1.g2a', 'g1.gnd'),
        wire('hc1.g2b', 'g1.gnd'),
      ],
    });
    sim.start(CLK);
    expect(viewOf(sim, 'hc1').selected, 'A 全悬空 = 000 且使能 → Y0').toBe(0);
    expect(vOf(sim, 'hc1.y0')).toBeLessThan(0.5);
  });

  it('没接电源：8 路输出高阻，诊断报「没接电源」', () => {
    const sim = simOf(
      [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part('led', 'd1'), part('hc138', 'hc1')],
      [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('d1.k', 'hc1.y0')],
    );
    const st = viewOf(sim, 'hc1');
    expect(st.powered, 'VCC/GND 没接').toBe(false);
    expect(st.selected, '没供电谈不上选中').toBe(-1);
    expect(issuesOf(sim).some((m) => m.includes('没接电源')), '应报没接电源').toBe(true);
    const led = sim.getStates()['d1'].view as { on: boolean; current: number };
    expect(led.on, '没供电 LED 不亮').toBe(false);
  });
});

describe('Q57 74HC138：画法', () => {
  const def = PART_DEFS['hc138'];
  it('16 个引脚名 / 脚序号 / 反相圈都在画法里，refPrefix 是 HC', () => {
    expect(def.type).toBe('hc138');
    expect(def.refPrefix).toBe('HC');
    expect(def.category).toBe('logic');
    expect(def.pins.length).toBe(16);
    const svg = def.svg({ id: 'hc1', type: 'hc138', x: 0, y: 0 } as PartInst);
    for (const t of ['A0', 'A1', 'A2', 'G2A', 'G2B', 'G1', 'Y7', 'GND', 'VCC', 'Y0', 'Y6']) {
      expect(svg).toContain(t);
    }
    for (const n of ['1', '8', '9', '16']) expect(svg).toContain(`>${n}</text>`);
    // 反相圈：低有效的 10 个脚（G2A/G2B/Y0~Y7）各一个（深底浅圈是反相圈独有的画法）
    expect(svg.match(/fill="#23252a" stroke="#c9ccd2"/g)?.length).toBe(10);
    expect(svg).toContain('74HC138');
  });

  it('运行态：没供电画「未供电」，选中哪路哪路亮红点', () => {
    const inst = { id: 'hc1', type: 'hc138', x: 0, y: 0 } as PartInst;
    expect(def.svgState?.(inst, { powered: false, selected: -1 })).toContain('未供电');
    const on = def.svgState?.(inst, { powered: true, selected: 3 }) ?? '';
    expect(on).toContain('#ff5240');
    expect(on).toContain('r="2.4"'); // 其余 7 路的灰点
  });
});
