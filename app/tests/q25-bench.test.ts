/**
 * Q25 基准：开 4 路探头前后，仿真吞吐（仿真毫秒 / 实际毫秒）差多少。
 * 不是普通测试：只量数字、打印给报告抄；断言放得很宽（防机房机器忙时误报）。
 *
 * 跑法：node node_modules/vitest/vitest.mjs run app/tests/q25-bench.test.ts --maxWorkers=1
 * 三种配置各跑 5 遍取中位数：
 *   A 不开探头（engine.scope 一直是空配置——量的是「没探头时一条分支返回」的真实开销）
 *   B 开 4 路探头（P1.0~P1.3，采样在跑，不出快照）
 *   C 开 4 路探头 + 每 100ms 墙钟出一份快照（界面看着波形页的最坏情况）
 * 程序用内置「流水灯」例程（P1 口在真的不停地写）。
 */
import { test } from 'vitest';
import { SimEngine } from '../src/sim/engine';
import { compile } from '../../service/src/compile';
import { EXAMPLES } from '../src/examples';

const CLOCK = 11_059_200;
const SIM_MS = 500;
const ROUNDS = 5;

function once(probes: number, withSnap: boolean): number {
  const ex = EXAMPLES.find((e) => e.id === 'flow-led');
  if (!ex) throw new Error('找不到 flow-led 例程');
  const res = compile({ source: ex.project.source, model: ex.project.model });
  if (!res.ok || !res.hex) throw new Error(`流水灯编译失败：${res.rawOutput?.slice(0, 200)}`);
  const engine = new SimEngine({});
  engine.load({ hex: res.hex, circuit: ex.project.circuit, clockHz: CLOCK, xramSize: 0, addrLines: res.addrLines ?? [] });
  if (probes > 0) {
    const specs = Array.from({ length: probes }, (_, i) => ({ partId: 'mcu', pin: `P1${i}` }));
    engine.scope.setConfig({ probes: specs, trigger: null, msPerDiv: 1, viewing: true });
  }
  const target = Math.round((SIM_MS * CLOCK) / 12000);
  engine.run();
  const t0 = performance.now();
  let lastSnap = t0;
  // 一小段一小段地跑，好在中途按墙钟节奏出快照（配置 C）
  let done = 0;
  while (done < target && engine.running) {
    const step = Math.min(target - done, Math.round((2 * CLOCK) / 12000)); // 每 2 仿真毫秒一刀
    if (!engine.runToCycle(done + step, 0)) break;
    done = engine.cycles;
    if (withSnap && performance.now() - lastSnap >= 100) {
      engine.scope.takeSnapshot(true, performance.now());
      lastSnap = performance.now();
    }
  }
  return SIM_MS / (performance.now() - t0); // 仿真毫秒 / 实际毫秒（>1 = 比实时快）
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

test('Q25 基准：探头开关前后的仿真吞吐', () => {
  const a: number[] = [];
  const b: number[] = [];
  const c: number[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    a.push(once(0, false));
    b.push(once(4, false));
    c.push(once(4, true));
  }
  const ma = median(a);
  const mb = median(b);
  const mc = median(c);
  console.log(`[Q25基准] A 不开探头          : ${ma.toFixed(1)}x 实时（各轮 ${a.map((v) => v.toFixed(1)).join(', ')}）`);
  console.log(`[Q25基准] B 4路探头           : ${mb.toFixed(1)}x 实时（各轮 ${b.map((v) => v.toFixed(1)).join(', ')}）`);
  console.log(`[Q25基准] C 4路探头+10Hz快照 : ${mc.toFixed(1)}x 实时（各轮 ${c.map((v) => v.toFixed(1)).join(', ')}）`);
  console.log(`[Q25基准] B/A = ${(mb / ma).toFixed(3)}，C/A = ${(mc / ma).toFixed(3)}`);
  // 宽松底线：开探头不该把吞吐拖掉一半以上（真回归时这里会红）
  if (mb < ma * 0.5) throw new Error(`4 路探头把仿真拖慢了一半以上：A=${ma.toFixed(1)}x B=${mb.toFixed(1)}x`);
});
