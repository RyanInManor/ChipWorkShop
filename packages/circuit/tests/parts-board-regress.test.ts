/**
 * 教材板整套驱动一起上的时候查出来的三处回归（2026-12-17）。
 *
 * 1. 没被选中的几位数码管：公共端悬空，几只段二极管共用它。两端电压比兄弟低几毫伏的
 *    那一只，以前会「关断 → 压降够了又导通 → 开出来是反向电流又关断」翻个不停，
 *    直到打满迭代上限，把整块板的三极管全捺成截止（灯和段一起摆就全灭）。
 * 2. 基极拉低的那一路：be 结以前被当成「只要压降在就永远导通」，发射极被钉在 −0.7V；
 *    实物上没电流，是 ≈0V。
 * 3. 静态点亮（不扫描）：程序写完一次口就不再重解，余辉 120ms 后画面自己灭了，
 *    可那一位的电流一直通着。
 * 4. 点阵按列扫描（板载点阵的用法）：以前每行只记「这一瞬间的像素」，同一行里
 *    别的列刚点过的像素被冲掉。
 */
import { describe, expect, it } from 'vitest';
import { simOf, part, wire, writePort, msToCycles } from './helpers';
import type { PartInst, Wire } from '../src/index';

interface QView {
  mode: string;
}
interface Seg4View {
  segments: boolean[];
  digits: boolean[];
  digitSegments: boolean[][];
}

/** 选通 d1（P3.0 写 0）；P1 只给 P1.0（a 段那一路导通、g 段那一路截止）。
 *  上电复位时 P1、P3 全 1（g 那一路也导通、d1 没选通），所以每条测试先调它 */
function select(sim: ReturnType<typeof simOf>): void {
  writePort(sim, 'u1', 3, 0xfe, 10);
  writePort(sim, 'u1', 1, 0x01, 10);
}

/** 6 路跟随器 → 共阴四位的 a~f 段；第 g 段那一路的基极电阻接 P1.7。d1 接 P3.0，d2~d4 悬空。
 *  a 段那一路的基极电阻接在单片机 P1.0 上（口线弱上拉 + 基极电阻，和兄弟不是同一个源） */
function board(): ReturnType<typeof simOf> {
  const parts: PartInst[] = [part('vcc', 'v1'), part('gnd', 'g1'), part('sevenseg4', 'ds1'), part('stc89c52rc', 'u1')];
  const wires: Wire[] = [wire('ds1.d1', 'u1.P30')];
  const segs = ['a', 'b', 'c', 'd', 'e', 'f'];
  segs.forEach((seg, i) => {
    parts.push(part('resistor', `rb_${seg}`, { resistance: i === 0 ? 10000 : 9100 }));
    parts.push(part('npn', `q_${seg}`, { beta: 100 }));
    parts.push(part('resistor', `re_${seg}`, { resistance: 10000 }));
    // a 段：输出电压比兄弟低几毫伏——以前就是它来回翻
    wires.push(wire(i === 0 ? 'u1.P10' : 'v1.vcc', `rb_${seg}.a`), wire(`rb_${seg}.b`, `q_${seg}.b`));
    wires.push(wire('v1.vcc', `q_${seg}.c`));
    wires.push(wire(`q_${seg}.e`, `re_${seg}.a`), wire(`re_${seg}.b`, `ds1.${seg}`));
  });
  parts.push(part('resistor', 'rb_g', { resistance: 10000 }));
  parts.push(part('npn', 'q_g', { beta: 100 }));
  parts.push(part('resistor', 're_g', { resistance: 10000 }));
  wires.push(wire('u1.P17', 'rb_g.a'), wire('rb_g.b', 'q_g.b'));
  wires.push(wire('v1.vcc', 'q_g.c'));
  wires.push(wire('q_g.e', 're_g.a'), wire('re_g.b', 'ds1.g'));
  return simOf(parts, wires);
}

describe('教材板：跟随器驱动共阴四位，没选中的位悬空', () => {
  it('收敛：6 只三极管放大、g 那一路截止，不报「来回跳」', () => {
    const sim = board();
    select(sim);
    expect(sim.getIssues().some((i) => i.message.includes('来回跳')), '不应报振荡').toBe(false);
    for (const seg of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect((sim.getStates()[`q_${seg}`].view as QView).mode, `q_${seg}`).toBe('active');
    }
    expect((sim.getStates()['q_g'].view as QView).mode, 'q_g').toBe('off');
  });

  it('选中那一位的 a~f 段都在通电（每段 ≥0.1mA），画面上 a~f 亮、g 和 dp 灭', () => {
    const sim = board();
    select(sim);
    const probes = sim.probeAll();
    for (const seg of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const ma = Math.abs(probes[`ds1:${seg}`].current);
      expect(ma, `段 ${seg} 电流 ${ma}mA`).toBeGreaterThanOrEqual(0.1);
      expect(ma, `段 ${seg} 电流 ${ma}mA`).toBeLessThan(0.4);
    }
    const v = sim.getStates()['ds1'].view as Seg4View;
    expect(v.digitSegments[0].slice(0, 6).every(Boolean), 'd1 的 a~f').toBe(true);
    expect(v.digitSegments[0].slice(6).some(Boolean), 'd1 的 g、dp').toBe(false);
  });

  it('基极接地那一路的输出端 ≈0V（不是被 be 结钉在 −0.7V）', () => {
    const sim = board();
    select(sim);
    writePort(sim, 'u1', 1, 0x80, 20); // 先让这一路导通（g 段亮）
    expect((sim.getStates()['q_g'].view as QView).mode).toBe('active');
    writePort(sim, 'u1', 1, 0x00, 30); // 再把基极拉低
    expect((sim.getStates()['q_g'].view as QView).mode).toBe('off');
    // 截止以后这个节点对外算「悬空」，常规探测给 NaN；看方程解出来的原始电压
    const v = sim.rawVoltage('q_g', 'e');
    expect(Math.abs(v), `g 段那一路发射极 ${v}V`).toBeLessThan(0.05);
  });

  it('静态点亮：之后 1 秒不再写口，那一位在画面上仍然亮着', () => {
    const sim = board();
    select(sim);
    sim.advance(msToCycles(1000));
    const v = sim.getStates()['ds1'].view as Seg4View;
    expect(v.digitSegments[0].slice(0, 6).every(Boolean)).toBe(true);
    expect(v.digits[0]).toBe(true);
  });

  it('电流真的断了，余辉过后才灭：位选拉高 → 刚断时还亮，120ms 后灭', () => {
    const sim = board();
    select(sim);
    writePort(sim, 'u1', 3, 0xff, msToCycles(50)); // d1 公共端被口线上拉顶高，段电流断
    let v = sim.getStates()['ds1'].view as Seg4View;
    expect(v.digitSegments[0].slice(0, 6).every(Boolean), '刚断电，余辉还在').toBe(true);
    sim.advance(msToCycles(50) + msToCycles(200));
    v = sim.getStates()['ds1'].view as Seg4View;
    expect(v.digitSegments[0].some(Boolean), '余辉过了').toBe(false);
  });
});

describe('基极从 1 变 0：be 结要放开', () => {
  it('发射极输出端回到 ≈0V（一路跟随器 + 一位数码管的 a 段）', () => {
    const sim = simOf(
      [
        part('vcc', 'v1'),
        part('gnd', 'g1'),
        part('stc89c52rc', 'u1'),
        part('resistor', 'rb', { resistance: 10000 }),
        part('npn', 'q', { beta: 100 }),
        part('resistor', 're', { resistance: 10000 }),
        part('sevenseg1', 'ds'),
      ],
      [
        wire('u1.P10', 'rb.a'),
        wire('rb.b', 'q.b'),
        wire('v1.vcc', 'q.c'),
        wire('q.e', 're.a'),
        wire('re.b', 'ds.a'),
        wire('ds.com', 'g1.gnd'),
      ],
    );
    const out = () => sim.rawVoltage('q', 'e'); // 发射极对地电压（截止后常规探测会给 NaN，这里要原始值）
    writePort(sim, 'u1', 1, 0x01, 10);
    expect((sim.getStates()['q'].view as QView).mode).toBe('active');
    expect(out()).toBeGreaterThan(1.9);
    writePort(sim, 'u1', 1, 0x00, 20);
    expect((sim.getStates()['q'].view as QView).mode).toBe('off');
    expect(Math.abs(out()), `拉低以后输出 ${out()}V`).toBeLessThan(0.05);
  });
});

describe('8×8 点阵按列扫描', () => {
  /** 行 r1~r8 → P2.0~7（经 10kΩ 上拉），列 c1~c8 → P0.0~7（经 10kΩ 上拉，写 0 拉低） */
  function matrix(): ReturnType<typeof simOf> {
    const parts: PartInst[] = [part('vcc', 'v1'), part('gnd', 'g1'), part('stc89c52rc', 'u1'), part('matrix8x8', 'm1')];
    const wires: Wire[] = [];
    for (let i = 0; i < 8; i++) {
      wires.push(wire(`m1.r${i + 1}`, `u1.P2${i}`));
      parts.push(part('resistor', `rp${i}`, { resistance: 10000 }));
      wires.push(wire('v1.vcc', `rp${i}.a`), wire(`rp${i}.b`, `m1.c${i + 1}`), wire(`m1.c${i + 1}`, `u1.P0${i}`));
    }
    return simOf(parts, wires);
  }

  it('同一行先后在两列点亮：两个像素都在（以前后一个会把前一个冲掉）', () => {
    const sim = matrix();
    writePort(sim, 'u1', 2, 0x01, 100); // 只有第 1 行给 1
    writePort(sim, 'u1', 0, 0xfe, 110); // 第 1 列给 0 → (1,1)
    writePort(sim, 'u1', 0, 0xfb, 110 + msToCycles(1)); // 第 3 列给 0 → (1,3)
    const v = sim.getStates()['m1'].view as { rows: number[] };
    expect(v.rows[0]).toBe(0x80 | 0x20); // bit7 = c1，bit5 = c3
    expect(v.rows.slice(1).every((r) => r === 0)).toBe(true);
  });

  it('停住以后电流还在的像素不灭；电流断了的像素 120ms 后灭', () => {
    const sim = matrix();
    writePort(sim, 'u1', 2, 0x01, 100);
    writePort(sim, 'u1', 0, 0xfe, 110); // (1,1)
    writePort(sim, 'u1', 0, 0xfd, 110 + msToCycles(1)); // 换成第 2 列：(1,2) 通电，(1,1) 只剩余辉
    writePort(sim, 'u1', 0, 0xff, 110 + msToCycles(2)); // 全断
    sim.advance(110 + msToCycles(200));
    const v = sim.getStates()['m1'].view as { rows: number[] };
    expect(v.rows.every((r) => r === 0)).toBe(true);
  });
});
