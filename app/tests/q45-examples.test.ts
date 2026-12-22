/**
 * Q45 应用级端到端：AT24C02 / PCF8591 例程（课程 49、50 章）真编译 + 真仿真。
 * 跑法照 examples.test.ts（harness.runExample，只读）。
 * 器件级行为在 packages/circuit/tests/q45-i2c-chips.test.ts。
 */
import { describe, expect, test } from 'vitest';
import { runExample, hasSdcc, type RunResult } from './harness';
import type { SimFrame } from '../src/sim/protocol';

const CLOCK = 11_059_200;

function tMs(frame: SimFrame): number {
  return (frame.snapshot?.cycles ?? 0) * 12000 / CLOCK;
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => `行${d.line}: ${d.message}`).join('；');
    throw new Error(`例程编译失败，先看编译层：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** LCD1602 两行的当前文字 */
function lcdLines(r: RunResult, f: SimFrame): string[] {
  const id = r.partsByLabel['LCD1'];
  const view = (f.parts[id]?.view ?? {}) as { lines?: string[] };
  return view.lines ?? [];
}

const skipNoSdcc = !hasSdcc();

describe.skipIf(skipNoSdcc)('Q45 例程端到端（AT24C02 + PCF8591）', () => {
  test('at24c02-rw：LCD 显示开机次数；重跑一遍（新引擎 = 断电重开）次数加一——E2PROM 断电不丢', async () => {
    // 第一遍跑
    const r1 = await runExample('at24c02-rw', { ms: 2600, sampleMs: 200 });
    expectCompileOk(r1);
    expect(r1.stops, '程序不该中途停').toEqual([]);
    const last1 = r1.frames[r1.frames.length - 1];
    const lines1 = lcdLines(r1, last1);
    expect(lines1[0], '第一行欢迎语').toContain('AT24C02');
    expect(lines1[1], '第一次开机计数 = 0（新芯片擦除态 FF 算第一次）').toContain('000');
    // 第二遍跑：同一个浏览器进程里元件内容还在（仿真里的“断电不丢”），次数应为 1
    const r2 = await runExample('at24c02-rw', { ms: 2600, sampleMs: 200 });
    expectCompileOk(r2);
    const last2 = r2.frames[r2.frames.length - 1];
    expect(lcdLines(r2, last2)[1], '第二次开机计数 = 001').toContain('001');
    // 两遍都写回了新的计数：第二遍写的是 2
    const e2pId = r2.partsByLabel['U301'];
    const mem = ((last2.parts[e2pId]?.view ?? {}) as { memDump?: number[] }).memDump ?? [];
    expect(mem[0], '24C02 的 0 号单元存着下次开机的次数 2').toBe(2);
  }, 120000);

  test('at24c02-limit：阈值存 E2PROM；按 S17 加一存回去；重跑还在', async () => {
    const r1 = await runExample('at24c02-limit', {
      ms: 2200,
      sampleMs: 100,
      steps: [
        { atMs: 700, partLabel: 'S17', control: 'press', value: true },
        { atMs: 800, partLabel: 'S17', control: 'press', value: false },
        { atMs: 1200, partLabel: 'S17', control: 'press', value: true },
        { atMs: 1300, partLabel: 'S17', control: 'press', value: false },
      ],
    });
    expectCompileOk(r1);
    expect(r1.stops).toEqual([]);
    const last1 = r1.frames[r1.frames.length - 1];
    // 新芯片第一次用：默认 100，按了两下 → 102
    expect(lcdLines(r1, last1)[1], '按两下 S17 后阈值 102').toContain('102');
    const e2pId = r1.partsByLabel['U301'];
    const mem = ((last1.parts[e2pId]?.view ?? {}) as { memDump?: number[] }).memDump ?? [];
    expect(mem[0x10], '0x10 单元存着 102').toBe(102);
    // 重跑：不改任何东西，阈值还是 102
    const r2 = await runExample('at24c02-limit', { ms: 1800, sampleMs: 100 });
    expectCompileOk(r2);
    expect(lcdLines(r2, r2.frames[r2.frames.length - 1])[1], '重跑后阈值还是 102').toContain('102');
  }, 120000);

  test('pcf8591-ad：三路 AD 显示在 LCD 上；拖电位器，读数跟着变', async () => {
    const r1 = await runExample('pcf8591-ad', { ms: 3000, sampleMs: 100 });
    expectCompileOk(r1);
    expect(r1.stops).toEqual([]);
    const last = r1.frames[r1.frames.length - 1];
    const lines = lcdLines(r1, last);
    // 默认参数：电位器 0.5 → 128；热敏 25°C 是 10k/10k 半分压，码值正好卡在 127.5 的取整刀口上
    // （求解器差零点几毫伏就 127/128 摆），所以热敏只认 127 或 128；光敏 50 → 175
    expect(lines[0], '第一行 P:128 T:127~128').toContain('P:128');
    expect(lines[0]).toMatch(/T:12[78]/);
    expect(lines[1], '第二行 L:175').toContain('L:175');
    // 拖电位器到 0.8 → 滑块从 a 脚（接 VCC 那头）量 80% → AIN0 = 1.0V → 51。热敏 / 光敏是属性参数
    // （改属性 = 整份电路重载），端到端测试里只拖电位器；改热敏 / 光敏参数的验证在界面冒烟里做
    const r2 = await runExample('pcf8591-ad', {
      ms: 3000,
      sampleMs: 100,
      steps: [{ atMs: 600, partLabel: 'R602', control: 'drag', value: 0.8 }],
    });
    expectCompileOk(r2);
    const last2 = r2.frames[r2.frames.length - 1];
    const lines2 = lcdLines(r2, last2);
    expect(lines2[0], '电位器拖到 0.8 后 P:051').toContain('P:051');
    expect(lines2[0], '热敏没动还是 25°C → T:127~128').toMatch(/T:12[78]/);
  }, 120000);

  test('pcf8591-da：呼吸灯——LED 按 DA 值过半亮 / 不到半灭，2 秒里亮灭交替好几轮', async () => {
    const r = await runExample('pcf8591-da', { ms: 2000, sampleMs: 20 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    const ledId = r.partsByLabel['D601'];
    const segs: Array<[number, number]> = [];
    let start: number | null = null;
    for (const f of r.frames) {
      const on = ((f.parts[ledId]?.view ?? {}) as { on?: boolean }).on === true;
      const t = tMs(f);
      if (on && start === null) start = t;
      else if (!on && start !== null) {
        segs.push([start, t]);
        start = null;
      }
    }
    expect(segs.length, '2 秒里亮段应有多段（来回一圈约 765ms，亮约占一半）').toBeGreaterThanOrEqual(2);
    for (const [a, b] of segs) {
      // 每圈一次 PCF8591Write：3 字节 I2C（约 2.6ms）+ delay_ms(5) ≈ 7.6ms 一步；
      // 亮段 = DA 过半的 50 步（升 25 + 降 25）≈ 380ms（2026-12-19 实测 380ms）
      expect(b - a, `亮段 ${a.toFixed(0)}~${b.toFixed(0)}ms 长度在半斜坡附近（约 380ms）`).toBeGreaterThan(250);
      expect(b - a).toBeLessThan(470);
    }
  }, 120000);
});
