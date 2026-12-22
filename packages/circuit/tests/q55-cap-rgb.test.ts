/**
 * Q55：瓷片 / 电解电容（ccap / ecap）+ RGB LED（rgbled），走元件插座。
 * 期望值全部用 work/Q/q55-cap-rgb/calc.py 算过写死在这里，不心算：
 *  - 电容 = 直流开路 + 1GΩ 漏电（引擎关断二极管同款漏电，小于浮空阈值 CONDUCT_MIN）；
 *  - RGB 三路 = 三只二极管，压降 / 内阻 / 门槛 / 烧毁电流全用 basic-dev 的 LED 常量：
 *    I = (5 - vf)/(R外串 + 25)；门槛 0.05mA；烧毁 30mA。
 */
import { describe, expect, it } from 'vitest';
import { CircuitSim, PART_DEFS, listParts } from '../src/index';
import { CLK, logicOf, part, simOf, vOf, wire } from './helpers';
import { fmtCap } from '../src/parts/extra/capacitor';
import { rgbColorName, rgbMix } from '../src/parts/extra/rgbled';

/** 期望值（calc.py 的输出，2026-12-20） */
const EXP = {
  leakMa: 5e-6, // 5V × 1e-9 S = 5e-6 mA（去耦电容的漏电流）
  r470: 6.0606, // (5-2.0)/495 mA
  g470: 5.6566, // (5-2.2)/495
  b470: 4.0404, // (5-3.0)/495
  r10k: 0.299252, // (5-2)/10025
  g47k: 0.059543, // (5-2.2)/47025 —— 在 0.05mA 门槛之上
  r100k: 0.029993, // (5-2)/100025 —— 门槛之下，不亮
  b100k: 0.019995,
  burn10: 85.714, // (5-2)/35，VCC→10Ω→r，超过 30mA 烧毁
  seriesCapMa: 3e-6, // (5-2)/(1e9+495) A → mA：电容隔断直流，回路只剩漏电（LED 压降还撑着）
  capParallelVolts: 2.1515, // 并在 LED 两端时电容两端 = LED 阳极电压 = vf + I×ron = 2 + 6.06mA×25Ω
  rgb3com: 15.748, // 三路全亮时 COM 流出的电流；电源 0.1Ω 内阻压降算在内：7.8/(495+0.3) mA（calc.py 第 2b 节）
};

function viewOf(sim: CircuitSim, id: string): Record<string, unknown> {
  const v = sim.getStates()[id]?.view;
  return (v ?? {}) as Record<string, unknown>;
}

/** 电容接在 VCC 和 GND 之间（去耦画法）；kind = 第二个引脚名（瓷片 b / 电解 k） */
function capDecouple(type: string, id: string, pinB: string): CircuitSim {
  return simOf(
    [part('vcc', 'v1'), part('gnd', 'g1'), part(type, id)],
    [wire('v1.vcc', `${id}.a`), wire(`${id}.${pinB}`, 'g1.gnd')],
  );
}

/** VCC → 470Ω → 电容 → LED → GND：电容串联在 LED 回路里，直流被隔断 */
function ledSeriesCap(type: string, id: string, pinB: string): CircuitSim {
  return simOf(
    [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part(type, id), part('led', 'd1')],
    [wire('v1.vcc', 'r1.a'), wire('r1.b', `${id}.a`), wire(`${id}.${pinB}`, 'd1.a'), wire('d1.k', 'g1.gnd')],
  );
}

/** VCC → 470Ω → 节点 → LED → GND，电容从节点到 GND（并联，直流下不该影响 LED） */
function ledParallelCap(type: string, id: string, pinB: string): CircuitSim {
  return simOf(
    [part('vcc', 'v1'), part('gnd', 'g1'), part('resistor', 'r1', { resistance: 470 }), part(type, id), part('led', 'd1')],
    [wire('v1.vcc', 'r1.a'), wire('r1.b', 'd1.a'), wire('r1.b', `${id}.a`), wire(`${id}.${pinB}`, 'g1.gnd'), wire('d1.k', 'g1.gnd')],
  );
}

/** 两个电容串在一起，两端什么都不接：两个「只连电容的网络」（中间网、两头网）都该按浮空处理 */
function twoCapsFloating(): CircuitSim {
  return simOf([part('ccap', 'c1'), part('ccap', 'c2')], [wire('c1.b', 'c2.a')]);
}

/** RGB LED 测试台：亮着的通道各串 rext 电阻；极性决定 com 接哪头、通道接哪头。
 *  共阴（老接法）：VCC → 电阻 → 通道脚，COM → GND。共阳（默认）：VCC → COM，通道脚 → 电阻 → GND。
 *  台上的 GND 是 0Ω（没有单片机的 30Ω 下拉），期望值按这个口径算。 */
function rgbBench(
  chs: Array<'r' | 'g' | 'b'>,
  opts?: { polarity?: 'anode' | 'cathode'; rext?: number },
): CircuitSim {
  const polarity = opts?.polarity ?? 'cathode';
  const rext = opts?.rext ?? 470;
  const parts = [part('vcc', 'v1'), part('gnd', 'g1'), part('rgbled', 'rgb1', { polarity })];
  const wires: Array<ReturnType<typeof wire>> = [];
  let n = 1;
  for (const ch of chs) {
    parts.push(part('resistor', `r${n}`, { resistance: rext }));
    if (polarity === 'cathode') {
      wires.push(wire('v1.vcc', `r${n}.a`), wire(`r${n}.b`, `rgb1.${ch}`));
    } else {
      wires.push(wire(`rgb1.${ch}`, `r${n}.a`), wire(`r${n}.b`, 'g1.gnd'));
    }
    n++;
  }
  wires.push(polarity === 'cathode' ? wire('rgb1.com', 'g1.gnd') : wire('v1.vcc', 'rgb1.com'));
  return simOf(parts, wires);
}

describe('元件库里的电容和 RGB LED（Q55，走插座）', () => {
  it('类型 id / 中文名 / 分类 / 编号前缀 / 引脚', () => {
    const ccap = PART_DEFS['ccap'];
    const ecap = PART_DEFS['ecap'];
    const rgb = PART_DEFS['rgbled'];
    expect(ccap, '元件库里没有瓷片电容').toBeDefined();
    expect(ecap, '元件库里没有电解电容').toBeDefined();
    expect(rgb, '元件库里没有 RGB LED').toBeDefined();
    expect(ccap.name).toBe('瓷片电容');
    expect(ecap.name).toBe('电解电容');
    expect(rgb.name).toBe('RGB LED');
    expect(ccap.category).toBe('basic');
    expect(ecap.category).toBe('basic');
    expect(rgb.category).toBe('display');
    expect(ccap.refPrefix).toBe('C');
    expect(ecap.refPrefix).toBe('C');
    expect(rgb.refPrefix).toBe('RGB');
    expect(ccap.pins.map((p) => p.name)).toEqual(['a', 'b']);
    expect(ecap.pins.map((p) => p.name)).toEqual(['a', 'k']);
    expect(rgb.pins.map((p) => p.name)).toEqual(['r', 'g', 'com', 'b']);
    // 电解电容的极性标在引脚标签上；瓷片无极性
    expect(ecap.pins[0].label).toBe('+');
    expect(ecap.pins[1].label).toBe('-');
    // RGB LED 的公共端属性：默认共阳（51 低电平点亮才是真板点得亮的接法）
    expect(rgb.defaultProps).toMatchObject({ polarity: 'anode' });
    expect(rgb.propDefs[0]).toMatchObject({ key: 'polarity', type: 'select' });
    expect(rgb.propDefs[0].options?.map((o) => o.value)).toEqual(['anode', 'cathode']);
    const types = listParts().map((d) => d.type);
    for (const t of ['ccap', 'ecap', 'rgbled']) expect(types).toContain(t);
  });

  it('容量参数：默认 104 / 10µF，选项带课本叫法', () => {
    expect(PART_DEFS['ccap'].defaultProps).toMatchObject({ cap: 100000 });
    expect(PART_DEFS['ecap'].defaultProps).toMatchObject({ cap: 10000000 });
    const ccapOpts = PART_DEFS['ccap'].propDefs[0].options?.map((o) => o.label) ?? [];
    const ecapOpts = PART_DEFS['ecap'].propDefs[0].options?.map((o) => o.label) ?? [];
    expect(ccapOpts).toContain('22pF');
    expect(ccapOpts).toContain('100nF（104）');
    expect(ecapOpts).toContain('10µF');
    expect(ecapOpts).toContain('22µF');
  });

  it('画法：平行板 + 容量文字；电解带 + 极性标记，瓷片没有', () => {
    const inst = (type: string, props?: Record<string, string | number | boolean>) =>
      ({ id: 't1', type, x: 0, y: 0, props: { ...PART_DEFS[type].defaultProps, ...props } } as never);
    const ccapSvg = PART_DEFS['ccap'].svg(inst('ccap'));
    const ecapSvg = PART_DEFS['ecap'].svg(inst('ecap'));
    expect(ccapSvg).toContain('100nF');
    expect(ecapSvg).toContain('10µF');
    expect(ecapSvg).toContain('+');
    expect(ccapSvg).not.toContain('+');
    // 容量跟着属性变（画的时候读 props）
    expect(PART_DEFS['ccap'].svg(inst('ccap', { cap: 22 }))).toContain('22pF');
    expect(PART_DEFS['ecap'].svg(inst('ecap', { cap: 22000000 }))).toContain('22µF');
    // RGB：四个引脚名都画在身上；极性标记跟「公共端」属性走（共阳 + / 共阴 −，标在 COM 旁）
    const rgbSvg = PART_DEFS['rgbled'].svg(inst('rgbled'));
    const rgbSvgCathode = PART_DEFS['rgbled'].svg(inst('rgbled', { polarity: 'cathode' }));
    for (const t of ['R', 'G', 'COM', 'B']) {
      expect(rgbSvg).toContain(t);
      expect(rgbSvgCathode).toContain(t);
    }
    expect(rgbSvg).toContain('+');
    expect(rgbSvg).toContain('RGB');
    expect(rgbSvgCathode).toContain('-');
    expect(rgbSvgCathode).not.toContain('+');
  });

  it('fmtCap 对照 calc.py：22 → 22pF、100000 → 100nF、10000000 → 10µF、4700000 → 4.7µF', () => {
    expect(fmtCap(22)).toBe('22pF');
    expect(fmtCap(30)).toBe('30pF');
    expect(fmtCap(100)).toBe('100pF');
    expect(fmtCap(1000)).toBe('1nF');
    expect(fmtCap(10000)).toBe('10nF');
    expect(fmtCap(100000)).toBe('100nF');
    expect(fmtCap(1000000)).toBe('1µF');
    expect(fmtCap(4700000)).toBe('4.7µF');
    expect(fmtCap(10000000)).toBe('10µF');
    expect(fmtCap(22000000)).toBe('22µF');
    expect(fmtCap(100000000)).toBe('100µF');
  });
});

describe('电容的直流行为：开路 + 漏电（Q55）', () => {
  it('去耦画法（VCC→电容→GND）：两端 5V，漏电流 5e-6 mA，不报错', () => {
    for (const [type, pinB] of [['ccap', 'b'], ['ecap', 'k']] as const) {
      const sim = capDecouple(type, 'c1', pinB);
      expect(vOf(sim, `c1.a`)).toBeCloseTo(5, 6);
      expect(vOf(sim, `c1.${pinB}`)).toBeCloseTo(0, 6);
      const v = viewOf(sim, 'c1');
      expect(v.volts).toBeCloseTo(5, 6);
      expect(Number(v.currentMa)).toBeCloseTo(EXP.leakMa, 10);
      expect(sim.getIssues().filter((i) => i.severity === 'error')).toEqual([]);
    }
  });

  it('一脚接电源、另一脚悬空：悬空侧按引擎的浮空规矩对外 NaN / 逻辑 Z，元件视图不出 NaN', () => {
    const sim = simOf([part('vcc', 'v1'), part('ccap', 'c1')], [wire('v1.vcc', 'c1.a')]);
    expect(vOf(sim, 'c1.b'), '悬空侧对外电压该是 NaN（引擎的浮空规矩）').toBeNaN();
    expect(logicOf(sim, 'c1.b')).toBe('Z');
    const v = viewOf(sim, 'c1');
    expect(Number.isFinite(Number(v.capacityPf))).toBe(true);
    expect(Number.isFinite(Number(v.currentMa))).toBe(true);
    expect(sim.getIssues().filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('两个脚各接一个「只连电容的网络」：两个电容串着、两头悬空，全网浮空（NaN / Z），不卡不出错', () => {
    const sim = twoCapsFloating();
    for (const r of ['c1.a', 'c1.b', 'c2.a', 'c2.b']) {
      expect(vOf(sim, r), `${r} 对外该是 NaN`).toBeNaN();
      expect(logicOf(sim, r)).toBe('Z');
    }
    expect(sim.getIssues().filter((i) => i.severity === 'error')).toEqual([]);
    // 引擎照常推进、状态照常可取
    sim.advance(CLK / 12);
    expect(Object.keys(sim.getStates()).sort()).toEqual(['c1', 'c2']);
  });

  it('电容串在 LED 回路里：直流被隔断，LED 不亮（回路漏电 ≈ 3e-6 mA）', () => {
    for (const [type, pinB] of [['ccap', 'b'], ['ecap', 'k']] as const) {
      const sim = ledSeriesCap(type, 'c1', pinB);
      const d = viewOf(sim, 'd1') as { on?: boolean; current?: number };
      expect(d.on, '电容隔断直流，LED 该是灭的').toBe(false);
      expect(d.current ?? 1).toBeLessThan(0.05);
      // view 的电流按两位小数四舍五入，纳安级显示成 0；原值从引脚态拿（阳极流出为负）。
      // LED 脚记的是引擎振荡收尾后的残值（nA 级），电容脚的漏电电流和模型一致（calc.py 第 6 节）：
      // 回路 = (5-2)/(1e9 漏电 + 495) ≈ 3e-6 mA
      expect(Math.abs(sim.probeAll()['d1:a'].current)).toBeLessThan(1e-4);
      expect(Math.abs(sim.probeAll()[`c1:a`].current)).toBeCloseTo(EXP.seriesCapMa, 7);
    }
  });

  it('电容并在 LED 两端：直流下 LED 照常亮，电流和没接电容一样（6.06mA）', () => {
    for (const [type, pinB] of [['ccap', 'b'], ['ecap', 'k']] as const) {
      const sim = ledParallelCap(type, 'c1', pinB);
      const d = viewOf(sim, 'd1') as { on?: boolean; current?: number; burnt?: boolean };
      expect(d.on, '并在 LED 两端的电容不该影响直流点亮').toBe(true);
      expect(d.burnt).toBe(false);
      expect(d.current).toBeCloseTo(6.06, 2);
      // 电容两端 = LED 阳极电压 = vf + I×ron（导通内阻 25Ω 也算在内）
      const c = viewOf(sim, 'c1');
      expect(Number(c.volts)).toBeCloseTo(EXP.capParallelVolts, 2);
    }
  });
});

describe('RGB LED：三路二极管 + 混色（Q55）', () => {
  it('混色表：哪几路亮 → 什么颜色（rgbMix / rgbColorName 和 calc.py 口径一致）', () => {
    const off = { r: false, g: false, b: false };
    expect(rgbColorName(off)).toBe('灭');
    expect(rgbColorName({ ...off, r: true })).toBe('红');
    expect(rgbColorName({ ...off, g: true })).toBe('绿');
    expect(rgbColorName({ ...off, b: true })).toBe('蓝');
    expect(rgbColorName({ ...off, r: true, g: true })).toBe('黄');
    expect(rgbColorName({ ...off, g: true, b: true })).toBe('青');
    expect(rgbColorName({ ...off, r: true, b: true })).toBe('紫');
    expect(rgbColorName({ r: true, g: true, b: true })).toBe('白');
    expect(rgbMix({ ...off, r: true, g: true })).toBe('rgb(255,255,118)');
    expect(rgbMix({ ...off, g: true, b: true })).toBe('rgb(190,255,255)');
    expect(rgbMix({ ...off, r: true, b: true })).toBe('rgb(255,188,255)');
    expect(rgbMix({ r: true, g: true, b: true })).toBe('rgb(255,255,255)');
  });

  it('单路点亮（两种极性都钉）：台上 GND 是 0Ω，两种极性回路一样（470Ω → 495Ω），电流相同 6.06 / 5.66 / 4.04mA；方向差异由引脚电流方向测试和端到端（30Ω 引脚下拉）钉', () => {
    const cases: Array<['anode' | 'cathode', 'r' | 'g' | 'b', number]> = [
      ['cathode', 'r', EXP.r470],
      ['cathode', 'g', EXP.g470],
      ['cathode', 'b', EXP.b470],
      ['anode', 'r', EXP.r470], // 台上没有例程里的 30Ω 引脚下拉：(5-2)/(470+25) 两种极性同值
      ['anode', 'g', EXP.g470],
      ['anode', 'b', EXP.b470],
    ];
    for (const [polarity, ch, ma] of cases) {
      const sim = rgbBench([ch], { polarity });
      const v = viewOf(sim, 'rgb1') as { colorName?: string; polarity?: string } & Record<string, { on: boolean; current: number }>;
      const c = v[ch];
      expect(c.on, `${polarity} ${ch} 路该亮`).toBe(true);
      expect(c.current, `${polarity} ${ch} 路电流`).toBeCloseTo(Math.round(ma * 100) / 100, 2);
      for (const other of ['r', 'g', 'b'] as const) {
        if (other === ch) continue;
        expect(v[other]?.on, `${polarity} ${other} 路没接电该灭`).toBe(false);
      }
      expect(v.colorName).toBe(rgbColorName({ r: ch === 'r', g: ch === 'g', b: ch === 'b' }));
    }
  });

  it('引脚电流方向跟极性走：共阴电流从通道脚流入、COM 流出；共阳反过来', () => {
    const cath = rgbBench(['r']);
    expect(cath.probeAll()['rgb1:r'].current).toBeLessThan(0); // 流入（负）
    expect(cath.probeAll()['rgb1:com'].current).toBeGreaterThan(0); // 流出（正）
    const anod = rgbBench(['r'], { polarity: 'anode' });
    expect(anod.probeAll()['rgb1:r'].current).toBeGreaterThan(0); // 流出（正）
    expect(anod.probeAll()['rgb1:com'].current).toBeLessThan(0); // 流入（负）
  });

  it('两路 / 三路同时亮：混色（黄 / 青 / 紫 / 白）两种极性都过，每路电流各自照算', () => {
    const combos: Array<[{ r: boolean; g: boolean; b: boolean }, string]> = [
      [{ r: true, g: true, b: false }, '黄'],
      [{ r: false, g: true, b: true }, '青'],
      [{ r: true, g: false, b: true }, '紫'],
      [{ r: true, g: true, b: true }, '白'],
    ];
    for (const polarity of ['cathode', 'anode'] as const) {
      for (const [onSet, name] of combos) {
        const chs = (['r', 'g', 'b'] as const).filter((k) => onSet[k]);
        const sim = rgbBench(chs, { polarity });
        const v = viewOf(sim, 'rgb1') as { colorName?: string; colorHex?: string; polarity?: string } & Record<string, { on: boolean }>;
        expect(v.colorName, `${polarity} ${chs.join('+')} 该混出${name}`).toBe(name);
        expect(v.colorHex).toBe(rgbMix(onSet));
        expect(v.r.on).toBe(onSet.r);
        expect(v.g.on).toBe(onSet.g);
        expect(v.b.on).toBe(onSet.b);
        expect(v.polarity, '视图里带回当前极性').toBe(polarity);
      }
    }
    // 白 = 三路全亮：COM 的电流 = 三路之和（共阴流出为正；电源 0.1Ω 内阻压降已算入，calc.py 第 2b 节）
    const sim = rgbBench(['r', 'g', 'b']);
    expect(sim.probeAll()['rgb1:com'].current).toBeCloseTo(EXP.rgb3com, 2);
    const simA = rgbBench(['r', 'g', 'b'], { polarity: 'anode' });
    expect(simA.probeAll()['rgb1:com'].current).toBeLessThan(0); // 共阳：电流从 COM 流入
  });

  it('都不亮（两种极性）：三路悬空、colorName 是「灭」，浮空不出 NaN 错', () => {
    for (const polarity of ['cathode', 'anode'] as const) {
      const sim = rgbBench([], { polarity });
      const v = viewOf(sim, 'rgb1') as { on?: boolean; colorName?: string } & Record<string, { on: boolean }>;
      expect(v.on, `${polarity} 该全灭`).toBe(false);
      expect(v.colorName).toBe('灭');
      expect(v.r?.on).toBe(false);
      expect(v.g?.on).toBe(false);
      expect(v.b?.on).toBe(false);
      expect(sim.getIssues().filter((i) => i.severity === 'error')).toEqual([]);
    }
  });

  it('电流不够不亮（两种极性）：100kΩ 红 0.03mA / 蓝 0.02mA 判灭；47kΩ 绿 0.06mA 在门槛上，判亮', () => {
    for (const polarity of ['cathode', 'anode'] as const) {
      const dimR = viewOf(rgbBench(['r'], { polarity, rext: 100000 }), 'rgb1') as { r?: { on: boolean; current: number } };
      expect(dimR.r?.on, `${polarity} 红 100kΩ：0.03mA 该判灭`).toBe(false);
      expect(dimR.r?.current).toBeCloseTo(0.03, 2);
      const dimB = viewOf(rgbBench(['b'], { polarity, rext: 100000 }), 'rgb1') as { b?: { on: boolean; current: number } };
      expect(dimB.b?.on, `${polarity} 蓝 100kΩ：0.02mA 该判灭`).toBe(false);
      const dimG = viewOf(rgbBench(['g'], { polarity, rext: 47000 }), 'rgb1') as { g?: { on: boolean; current: number } };
      expect(dimG.g?.on, `${polarity} 绿 47kΩ：0.0595mA 在门槛上，该判亮`).toBe(true);
      expect(dimG.g?.current).toBeCloseTo(0.06, 2);
    }
  });

  it('超流烧毁（两种极性）：10Ω 那路 85.7mA 烧掉、报诊断；别的通道照常', () => {
    for (const polarity of ['cathode', 'anode'] as const) {
      const wires =
        polarity === 'cathode'
          ? [wire('v1.vcc', 'r1.a'), wire('r1.b', 'rgb1.r'), wire('v1.vcc', 'r2.a'), wire('r2.b', 'rgb1.g'), wire('rgb1.com', 'g1.gnd')]
          : [wire('v1.vcc', 'rgb1.com'), wire('rgb1.r', 'r1.a'), wire('r1.b', 'g1.gnd'), wire('rgb1.g', 'r2.a'), wire('r2.b', 'g1.gnd')];
      const sim = simOf(
        [
          part('vcc', 'v1'),
          part('gnd', 'g1'),
          part('resistor', 'r1', { resistance: 10 }),
          part('resistor', 'r2', { resistance: 470 }),
          part('rgbled', 'rgb1', { polarity }),
        ],
        wires,
      );
      const v = viewOf(sim, 'rgb1') as {
        r?: { on: boolean; burnt: boolean; current: number };
        g?: { on: boolean; burnt: boolean };
        colorName?: string;
      };
      expect(v.r?.burnt, `${polarity} 红路 85.7mA 该烧`).toBe(true);
      expect(v.r?.on).toBe(false);
      expect(v.g?.burnt, `${polarity} 绿路不该烧`).toBe(false);
      expect(v.g?.on).toBe(true);
      expect(v.colorName, '只剩绿路亮').toBe('绿');
      const issues = sim.getIssues();
      expect(issues.some((i) => i.severity === 'error' && i.message.includes('烧'))).toBe(true);
    }
  });

  it('共阴经 NPN 低侧开关驱动（给 1 亮的正经开法）：三路 5.6 / 5.2 / 3.6mA（calc.py §12）', () => {
    // 接法：5V → 470Ω → 通道脚（阳极）；COM → NPN 集电极；发射极 → 地；基极 ← 1kΩ ← 10kΩ ← 5V（=引脚给 1 的弱上拉）
    // 注意这个接法三路一起亮（公共端只有一个开关）——共阴要每路独立调色得上高位侧驱动，这正是例程选共阳的原因
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('npn', 'q1', { beta: 100 }),
        part('resistor', 'rb', { resistance: 1000 }),
        part('resistor', 'rp', { resistance: 10000 }),
        part('resistor', 'r1', { resistance: 470 }),
        part('resistor', 'r2', { resistance: 470 }),
        part('resistor', 'r3', { resistance: 470 }),
        part('rgbled', 'rgb1', { polarity: 'cathode' }),
      ],
      [
        wire('rgb1.com', 'q1.c'),
        wire('q1.e', 'g1.gnd'),
        wire('q1.b', 'rb.a'),
        wire('rb.b', 'rp.a'),
        wire('rp.b', 'v1.vcc'),
        wire('v1.vcc', 'r1.a'),
        wire('r1.b', 'rgb1.r'),
        wire('v1.vcc', 'r2.a'),
        wire('r2.b', 'rgb1.g'),
        wire('v1.vcc', 'r3.a'),
        wire('r3.b', 'rgb1.b'),
      ],
    );
    const v = viewOf(sim, 'rgb1') as { colorName?: string } & Record<string, { on: boolean; current: number }>;
    for (const [ch, ma] of [['r', 5.63], ['g', 5.23], ['b', 3.62]] as const) {
      expect(v[ch].on, `NPN 驱动时 ${ch} 路该亮`).toBe(true);
      expect(v[ch].current, `NPN 驱动时 ${ch} 路电流`).toBeCloseTo(ma, 1);
    }
    expect(v.colorName).toBe('白');
  });
});
