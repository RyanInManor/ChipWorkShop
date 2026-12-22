/**
 * 显示类元件：一位数码管、四位动态扫描、8×8 点阵、LCD1602（含忙标志和 4 位接口）。
 */
import { describe, expect, it } from 'vitest';
import { simOf, part, wire, writePort, msToCycles, usToCycles, CLK, vOf } from './helpers';

describe('一位数码管（共阴）', () => {
  it('段脚经 470Ω 接 P1.0：上拉点亮 a 段（弱驱动），写 0 熄灭', () => {
    const sim = simOf(
      [
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('sevenseg1', 'ds1'),
        part('resistor', 'ra', { resistance: 470 }),
      ],
      [wire('ds1.com', 'g1.gnd'), wire('ds1.a', 'ra.a'), wire('ra.b', 'u1.P10')],
    );
    // 复位默认 P1 全 1（10k 上拉）→ a 段微亮：(5-2)/10478 ≈ 0.29mA
    let view = sim.getStates()['ds1'].view as { segments: boolean[] };
    expect(view.segments[0]).toBe(true);
    const ma = Math.abs(sim.probeAll()['ds1:a'].current);
    expect(ma).toBeGreaterThan(0.2);
    expect(ma).toBeLessThan(0.4);

    // P1.0 写 0 → 两端都低，段灭
    writePort(sim, 'u1', 1, 0xfe, 100);
    view = sim.getStates()['ds1'].view as { segments: boolean[] };
    expect(view.segments[0]).toBe(false);
    expect(view.segments.slice(1).some(Boolean)).toBe(false);
  });

  it('共阳接法：com 接 VCC，段脚写 0 → 亮（5.9mA 正常亮度）', () => {
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('stc89c52rc', 'u1'),
        part('sevenseg1', 'ds1', { common: 'anode' }),
        part('resistor', 'ra', { resistance: 470 }),
      ],
      [wire('ds1.com', 'v1.vcc'), wire('ds1.a', 'ra.a'), wire('ra.b', 'u1.P10')],
    );
    writePort(sim, 'u1', 1, 0xfe, 100); // P1.0 = 0 → 吸电流
    const view = sim.getStates()['ds1'].view as { segments: boolean[] };
    expect(view.segments[0]).toBe(true);
    const ma = Math.abs(sim.probeAll()['ds1:a'].current);
    expect(ma).toBeGreaterThan(5); // (5-2)/508 ≈ 5.9mA
    expect(ma).toBeLessThan(7);
    writePort(sim, 'u1', 1, 0xff, 200);
    expect((sim.getStates()['ds1'].view as { segments: boolean[] }).segments[0]).toBe(false);
  });
});

describe('四位数码管动态扫描（共阴）', () => {
  // 段线各串 2k 限流（8 段全亮时位选脚电流 ≈ 11.8mA，不超过 30mA）
  function build() {
    const parts = [part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('sevenseg4', 'ds1')];
    const wires = [wire('ds1.d1', 'u1.P30'), wire('ds1.d2', 'u1.P31'), wire('ds1.d3', 'u1.P32'), wire('ds1.d4', 'u1.P33')];
    const segPins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
    segPins.forEach((seg, i) => {
      parts.push(part('resistor', `r${seg}`, { resistance: 2000 }));
      wires.push(wire(`ds1.${seg}`, `r${seg}.a`), wire(`r${seg}.b`, `u1.P1${i}`));
    });
    return simOf(parts, wires);
  }

  it('位选扫描 + 余辉：每位记住自己的段码，切走后保持到超时', () => {
    const sim = build();
    const view = () =>
      sim.getStates()['ds1'].view as { segments: boolean[]; digits?: boolean[]; digitSegments?: boolean[][] };

    // 共阴：段线由口线弱上拉驱动（10k+2k → 每段 ≈0.24mA），位选脚拉低选通
    writePort(sim, 'u1', 3, 0xfe, 100); // d1 选通
    writePort(sim, 'u1', 1, 0xff, 110); // 全段点亮
    let v = view();
    expect(v.digits![0]).toBe(true);
    expect(v.digitSegments![0].every(Boolean)).toBe(true);
    expect(v.digitSegments!.slice(1).every((s) => s.every((x) => !x))).toBe(true);

    // 切到 d2，a 段熄灭（P1.0 写 0 = 拉低）：d2 显示 b~g，d1 的"全亮"靠余辉保持
    writePort(sim, 'u1', 3, 0xfd, 200);
    writePort(sim, 'u1', 1, 0xfe, 210); // seg a 拉低（灭），b~dp 上拉（亮）
    v = view();
    expect(v.digits![1]).toBe(true);
    expect(v.digitSegments![1][0]).toBe(false);
    expect(v.digitSegments![1].slice(1).every(Boolean)).toBe(true);
    expect(v.digitSegments![0].every(Boolean)).toBe(true); // d1 余辉保持
    // segments（并集）此刻 = 全亮，稳定不闪
    expect(v.segments.every(Boolean)).toBe(true);

    // 余辉超时（120ms 不刷新）后 d1 熄灭
    writePort(sim, 'u1', 3, 0xff, 210 + Math.round((0.13 * CLK) / 12));
    v = view();
    expect(v.digitSegments![0].some(Boolean)).toBe(false);
  });

  it('完整扫描：四位轮流显示不同图案，20fps 取帧时四位各自稳定显示', () => {
    const sim = build();
    const patterns = [0xfe, 0x82, 0x7c, 0xaa]; // 每位不同的段码（P1 位低 = 亮）
    const msPerDigit = 2;
    let t = 100;
    // 模拟 60ms 的扫描程序：每 2ms 捨一位
    for (let round = 0; round < 8; round++) {
      for (let d = 0; d < 4; d++) {
        writePort(sim, 'u1', 3, ~(1 << d) & 0xff, t);
        writePort(sim, 'u1', 1, patterns[d], t + 5);
        t += msToCycles(msPerDigit);
      }
    }
    const view = sim.getStates()['ds1'].view as { digitSegments?: boolean[][] };
    const segs = view.digitSegments!;
    for (let d = 0; d < 4; d++) {
      const want = patterns[d];
      for (let s = 0; s < 8; s++) {
        expect(segs[d][s], `digit ${d} seg ${s}`).toBe(((want >> s) & 1) === 1);
      }
    }
  });
});

describe('8×8 点阵（行接正极）', () => {
  function build() {
    // 行 r1~r8 → P2.0~7（高电平行），列 c1~c8 → P0.0~7（低电平点亮），列各挂 10k 上拉
    const parts = [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('matrix8x8', 'm1')];
    const wires: ReturnType<typeof wire>[] = [];
    for (let i = 0; i < 8; i++) {
      wires.push(wire(`m1.r${i + 1}`, `u1.P2${i}`));
      parts.push(part('resistor', `rp${i}`, { resistance: 10000 }));
      wires.push(wire('v1.vcc', `rp${i}.a`), wire(`rp${i}.b`, `m1.c${i + 1}`), wire(`m1.c${i + 1}`, `u1.P0${i}`));
    }
    return simOf(parts, wires);
  }

  it('扫描：行 1 高、列 1 低 → 只有像素 (1,1) 亮（rows[0] 的 bit7）', () => {
    const sim = build();
    // 复位默认：P2 全 1（行全高）、P0 全 1（开漏，列被 10k 上拉拉高）→ 全灭
    let view = sim.getStates()['m1'].view as { rows: number[] };
    expect(view.rows.every((r) => r === 0)).toBe(true);

    // 行扫描：只有 r1 高（P2=0x01），列 1 拉低（P0.0=0）
    writePort(sim, 'u1', 2, 0x01, 100);
    writePort(sim, 'u1', 0, 0xfe, 110);
    view = sim.getStates()['m1'].view as { rows: number[] };
    expect(view.rows[0] & 0x80).not.toBe(0); // (行1, 列1) → bit7
    expect(view.rows[0] & 0x7f).toBe(0);
    expect(view.rows.slice(1).every((r) => r === 0)).toBe(true);
    // 电流很小（10k 上拉驱动 ≈ 0.29mA），点得着但偏暗
    const ma = Math.abs(sim.probeAll()['m1:r1'].current);
    expect(ma).toBeGreaterThan(0.2);
    expect(ma).toBeLessThan(0.5);
  });

  it('整列扫描：行全高、列 1 低 → 整列点亮（动态扫描的真实样子）', () => {
    const sim = build();
    writePort(sim, 'u1', 0, 0xfe, 100); // 只拉低列 1，行全高
    const view = sim.getStates()['m1'].view as { rows: number[] };
    expect(view.rows.every((r) => (r & 0x80) !== 0)).toBe(true);
    expect(view.rows.every((r) => (r & 0x7f) === 0)).toBe(true);
  });

  it('列全部拉高（P0 写 1）→ 全灭', () => {
    const sim = build();
    writePort(sim, 'u1', 0, 0xff, 100);
    const view = sim.getStates()['m1'].view as { rows: number[] };
    expect(view.rows.every((r) => r === 0)).toBe(true);
  });
});

describe('LCD1602（HD44780，8 位接口）', () => {
  // P2 = D0~D7，P1.0=RS P1.1=RW P1.2=E
  function build() {
    const parts = [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('stc89c52rc', 'u1'),
      part('lcd1602', 'lcd1'),
    ];
    const wires = [wire('lcd1.vdd', 'v1.vcc'), wire('lcd1.vss', 'g1.gnd')];
    for (let i = 0; i < 8; i++) wires.push(wire(`lcd1.d${i}`, `u1.P2${i}`));
    wires.push(wire('lcd1.rs', 'u1.P10'), wire('lcd1.rw', 'u1.P11'), wire('lcd1.e', 'u1.P12'));
    return simOf(parts, wires);
  }

  /** 模拟一次 E 脉冲写 */
  function pulseWrite(sim: ReturnType<typeof build>, rs: 0 | 1, byte: number, cycle: number): number {
    writePort(sim, 'u1', 2, byte, cycle);
    writePort(sim, 'u1', 1, (rs ? 0x01 : 0) | 0x04, cycle + 10); // E=1
    writePort(sim, 'u1', 1, rs ? 0x01 : 0x00, cycle + 20); // E=0 锁存
    return cycle + 30;
  }

  it('初始化后写出 "HI"，lines[0] 以 HI 开头', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t); // 功能设置：8 位、两行
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x0c, t); // 开显示
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x01, t); // 清屏
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x06, t); // 写一个字符地址 +1
    t += msToCycles(2);
    t = pulseWrite(sim, 1, 0x48, t); // 'H'
    t += msToCycles(2);
    t = pulseWrite(sim, 1, 0x49, t); // 'I'
    t += msToCycles(2);
    const view = sim.getStates()['lcd1'].view as { lines: string[] };
    expect(view.lines[0].startsWith('HI')).toBe(true);
    expect(view.lines[1].trim()).toBe('');
  });

  it('忙标志要准：清屏后立刻读是忙（BF=1），等够 1.52ms 后不忙且地址回到 0', () => {
    const sim = build();
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x0c, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x01, t); // 清屏（1.52ms）
    // 立刻切到读态：RW=1 E=1，数据线放开（P2 写 0xFF 弱上拉，让 LCD 驱动总线）
    writePort(sim, 'u1', 2, 0xff, t + 1);
    writePort(sim, 'u1', 1, 0x06, t + 2); // RW=1, E=1
    let byte = sim.readMcuPort('u1', 2, t + 3);
    expect(byte & 0x80).not.toBe(0); // BF=1，忙

    // 等过忙时间再读
    const later = t + msToCycles(2);
    byte = sim.readMcuPort('u1', 2, later);
    expect(byte & 0x80).toBe(0); // 不忙了
    expect(byte & 0x7f).toBe(0); // 地址计数器 = 0
    // 收尾：E 拉低，LCD 释放总线
    writePort(sim, 'u1', 1, 0x02, later + 10);
  });

  it('初始化开显示后不空屏；v0 悬空视为对比度正常', () => {
    const sim = build();
    // 上电默认关显示 → blank
    expect((sim.getStates()['lcd1'].view as { blank?: boolean }).blank).toBe(true);
    let t = 100;
    t = pulseWrite(sim, 0, 0x38, t);
    t += msToCycles(2);
    t = pulseWrite(sim, 0, 0x0c, t); // 开显示
    t += msToCycles(2);
    const view = sim.getStates()['lcd1'].view as { blank?: boolean };
    expect(view.blank).toBe(false); // v0 悬空 → 对比度正常 → 显示内容
  });

  it('4 位接口：用半字节写也能初始化并写出字符', () => {
    const sim = build();
    let t = 100;
    // 4 位模式：一个字节拆成两个半字节，走 D4~D7（P2 的 bit4~7）
    const pulseNibble = (rs: 0 | 1, hi: number, cycle: number): number => {
      writePort(sim, 'u1', 2, (hi & 0x0f) << 4, cycle);
      writePort(sim, 'u1', 1, (rs ? 0x01 : 0) | 0x04, cycle + 10);
      writePort(sim, 'u1', 1, rs ? 0x01 : 0x00, cycle + 20);
      return cycle + 30;
    };
    t = pulseNibble(0, 0x2, t); // 先发 0x2 → 切到 4 位模式
    t += msToCycles(2);
    t = pulseNibble(0, 0x2, t); // 功能设置高半字节
    t = pulseNibble(0, 0x8, t); // 低半字节 → 0x28：4 位、两行
    t += msToCycles(2);
    t = pulseNibble(0, 0x0, t); // 显示开 0x0C：高半字节
    t = pulseNibble(0, 0xc, t); // 低半字节
    t += msToCycles(2);
    t = pulseNibble(0, 0x0, t); // 清屏 0x01
    t = pulseNibble(0, 0x1, t);
    t += msToCycles(2);
    t = pulseNibble(1, 0x4, t); // 'H' = 0x48：高半字节（rs=1）
    t = pulseNibble(1, 0x8, t); // 低半字节
    t += msToCycles(2);
    const view = sim.getStates()['lcd1'].view as { lines: string[] };
    expect(view.lines[0][0]).toBe('H');
  });
});

describe('经典接法：共阳四位 + S8550(PNP) 位选 + P0 段驱动', () => {
  /** 实物板接法：PNP 发射极接 VCC，基极经 1kΩ 接 P2.0~2.3（低选通），集电极接 d1~d4；段脚各串 470Ω 接 P0 */
  function buildClassic() {
    const parts: ReturnType<typeof part>[] = [
      part('vcc', 'v1'),
      part('gnd', 'g1'),
      part('stc89c52rc', 'u1'),
      part('sevenseg4', 'ds1', { common: 'anode' }),
    ];
    const wires: ReturnType<typeof wire>[] = [];
    for (let d = 0; d < 4; d++) {
      parts.push(part('pnp', `q${d + 1}`, { beta: 100 }));
      parts.push(part('resistor', `rb${d + 1}`, { resistance: 1000 }));
      wires.push(wire(`q${d + 1}.e`, 'v1.vcc'));
      wires.push(wire(`u1.P2${d}`, `rb${d + 1}.a`));
      wires.push(wire(`rb${d + 1}.b`, `q${d + 1}.b`));
      wires.push(wire(`q${d + 1}.c`, `ds1.d${d + 1}`));
    }
    const segs = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
    segs.forEach((seg, i) => {
      parts.push(part('resistor', `rs${seg}`, { resistance: 470 }));
      wires.push(wire(`ds1.${seg}`, `rs${seg}.a`));
      wires.push(wire(`rs${seg}.b`, `u1.P0${i}`));
    });
    return simOf(parts, wires);
  }

  it('P2.0 选通 + P0=0xC0：d1 显示 "0"，停止扫描后余辉保持约 100ms，位选脚电压始终确定', () => {
    const sim = buildClassic();
    const view = () =>
      sim.getStates()['ds1'].view as { digitSegments?: boolean[][]; segments: boolean[] };
    const wantZero = [true, true, true, true, true, true, false, false]; // "0" = a~f 亮

    // 扫描：d1 每 8ms 选通 2ms（其余时间靠余辉），持续 100ms+
    let t = 100;
    writePort(sim, 'u1', 0, 0xc0, t); // 段码：a~f 亮
    const on = msToCycles(2);
    const period = msToCycles(8);
    while (t < msToCycles(120)) {
      writePort(sim, 'u1', 2, 0xfe, t); // P2.0 = 0 → q1 导通
      writePort(sim, 'u1', 2, 0xff, t + on); // 断开
      t += period;
    }
    // 停止扫描后再看：余辉期内 d1 仍显示 "0"
    writePort(sim, 'u1', 2, 0xff, t + 5);
    const v = view();
    expect(v.digitSegments![0]).toEqual(wantZero);
    for (let d = 1; d < 4; d++) {
      expect(v.digitSegments![d].some(Boolean)).toBe(false);
    }
    expect(v.segments).toEqual(wantZero);

    // 位选脚电压任何时刻都不是随机数（PNP 截止时被 100k 泄放拉到确定低电平）
    const vd1 = vOf(sim, 'ds1.d1');
    expect(Number.isNaN(vd1)).toBe(false);
    expect(vd1).toBeLessThan(0.5);

    // 再等过余辉时间 → 熄灭
    writePort(sim, 'u1', 2, 0xff, t + msToCycles(200));
    expect(view().digitSegments![0].some(Boolean)).toBe(false);
  });

  it('四位各自显示不同数字：1ms/位 扫描 + 20fps 取帧', () => {
    const sim = buildClassic();
    const digits = [0xc0, 0xf9, 0xa4, 0xb0]; // 0 1 2 3 的段码（P0 位低 = 亮）
    let t = 100;
    for (let round = 0; round < 10; round++) {
      for (let d = 0; d < 4; d++) {
        writePort(sim, 'u1', 0, digits[d], t);
        writePort(sim, 'u1', 2, ~(1 << d) & 0xff, t + 5); // 选通对应位
        writePort(sim, 'u1', 2, 0xff, t + msToCycles(1)); // 断开
        t += msToCycles(2); // 每位 2ms
      }
    }
    const v = sim.getStates()['ds1'].view as { digitSegments?: boolean[][] };
    const want = [
      [true, true, true, true, true, true, false, false], // 0
      [false, true, true, false, false, false, false, false], // 1
      [true, true, false, true, true, false, true, false], // 2
      [true, true, true, true, false, false, true, false], // 3
    ];
    for (let d = 0; d < 4; d++) {
      expect(v.digitSegments![d]).toEqual(want[d]);
    }
  });
});
