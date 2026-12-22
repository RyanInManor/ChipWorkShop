/**
 * Q25 波形页：按位打包环形缓冲（app/src/scope/ring.ts）的单测。
 * 每个机器周期存一个电平状态，一个状态 2 个二进制位（低 / 高 / 不定）；
 * 这里验：写入 / 回绕 / 读窗口 / 跨字节边界 / 尾巴修正 / 容量数学。
 */
import { describe, expect, test } from 'vitest';
import { BitRing, S_HIGH, S_LOW, S_Z } from '../src/scope/ring';

describe('BitRing 按位打包环形缓冲', () => {
  test('基本读写：三种状态各写一段，读回来的一个不能错', () => {
    const r = new BitRing(256);
    r.append(100, 110, S_LOW);
    r.append(110, 120, S_HIGH);
    r.append(120, 133, S_Z);
    expect(r.startCycle).toBe(100);
    expect(r.endCycle).toBe(133);
    expect(r.sampleAt(99)).toBeNull();
    expect(r.sampleAt(100)).toBe(S_LOW);
    expect(r.sampleAt(109)).toBe(S_LOW);
    expect(r.sampleAt(110)).toBe(S_HIGH);
    expect(r.sampleAt(119)).toBe(S_HIGH);
    expect(r.sampleAt(120)).toBe(S_Z);
    expect(r.sampleAt(132)).toBe(S_Z);
    expect(r.sampleAt(133)).toBeNull();
  });

  test('跨字节边界：一个状态存 3 个样本（字节里的 2 位错位），读回仍对', () => {
    const r = new BitRing(256);
    // 先铺 3 个低，把字节内位置挪到不对齐，再逐个换状态
    r.append(0, 3, S_LOW);
    r.append(3, 4, S_HIGH);
    r.append(4, 7, S_Z);
    r.append(7, 9, S_HIGH);
    r.append(9, 10, S_LOW);
    const got: number[] = [];
    r.readWindow(0, 10, got);
    expect(got).toEqual([0, 0, 0, 1, 2, 2, 2, 1, 1, 0]);
  });

  test('写满回绕：最老的样本被覆盖，startCycle 跟着走', () => {
    const r = new BitRing(256);
    r.append(0, 256, S_LOW); // 整整一圈
    expect(r.count).toBe(256);
    r.append(256, 300, S_HIGH); // 回绕盖掉前 44 个
    expect(r.startCycle).toBe(44);
    expect(r.sampleAt(43)).toBeNull();
    expect(r.sampleAt(44)).toBe(S_LOW);
    expect(r.sampleAt(255)).toBe(S_LOW);
    expect(r.sampleAt(256)).toBe(S_HIGH);
    expect(r.sampleAt(299)).toBe(S_HIGH);
  });

  test('一次写超过一整圈：只留最后 cap 个', () => {
    const r = new BitRing(256);
    const from = r.append(0, 1000, S_HIGH);
    expect(from).toBe(1000 - 256);
    expect(r.startCycle).toBe(744);
    expect(r.sampleAt(743)).toBeNull();
    expect(r.sampleAt(999)).toBe(S_HIGH);
  });

  test('周期号不从 0 开始也能用（改电路后接着跑的场景）', () => {
    const r = new BitRing(256);
    r.append(5000, 5100, S_HIGH);
    expect(r.startCycle).toBe(5000);
    expect(r.sampleAt(4999)).toBeNull();
    expect(r.sampleAt(5099)).toBe(S_HIGH);
  });

  test('尾巴修正（overwrite）：写了之后才发现电平变了，从某个周期起改写', () => {
    const r = new BitRing(256);
    r.append(0, 50, S_LOW);
    r.overwrite(45, S_HIGH); // 45~50 改成高
    r.readWindow(44, 47, [] as never[]); // 只要不抛
    expect(r.sampleAt(44)).toBe(S_LOW);
    expect(r.sampleAt(45)).toBe(S_HIGH);
    expect(r.sampleAt(49)).toBe(S_HIGH);
  });

  test('overwrite 不能改到已经回绕掉的部分', () => {
    const r = new BitRing(256);
    r.append(0, 256, S_LOW);
    r.append(256, 300, S_HIGH); // 回绕：startCycle = 44
    expect(r.startCycle).toBe(44);
    expect(() => r.overwrite(10, S_HIGH)).toThrow();
    r.overwrite(290, S_LOW); // 尾巴内可以
    expect(r.sampleAt(299)).toBe(S_LOW);
  });

  test('readWindow 越界要抛错，窗口内逐样本和 sampleAt 一致', () => {
    const r = new BitRing(256);
    r.append(0, 32, S_HIGH);
    const out: number[] = [];
    r.readWindow(0, 32, out);
    expect(out).toHaveLength(32);
    expect(out.every((s) => s === S_HIGH)).toBe(true);
    expect(() => r.readWindow(30, 40, [])).toThrow();
  });

  test('容量数学：11.0592MHz 存 250 毫秒要 ≥ 92160 个样本（100 毫秒要求的 2.5 倍）', () => {
    // sampler.ts 的算法：pow2AtLeast(cyclesPerMs × 250)，921.6 × 250 = 230400 → 262144
    const cyclesPerMs = 11_059_200 / 12000;
    const need = Math.ceil(cyclesPerMs * 250);
    expect(need).toBe(230400);
    let cap = 256;
    while (cap < need) cap <<= 1;
    expect(cap).toBe(262144);
    // 100 毫秒的底线：92160 个样本必须在环里存得下
    const r = new BitRing(cap);
    r.append(0, Math.ceil(cyclesPerMs * 100), S_HIGH);
    expect(r.count).toBe(92160);
    expect(r.data.byteLength).toBe(262144 >> 2); // 2 位一个样本 → 64KB 一路
  });

  test('reset 清空一切，周期号从头算', () => {
    const r = new BitRing(256);
    r.append(100, 200, S_HIGH);
    r.reset();
    expect(r.empty).toBe(true);
    expect(r.sampleAt(150)).toBeNull();
    r.append(0, 10, S_LOW); // 复位后周期从 0 重新来
    expect(r.sampleAt(5)).toBe(S_LOW);
  });
});
