// 对照测量：同一段时间里，不同例程用 runToCycle（不限速）跑完要多少真实时间，折成“每秒仿真要用多少秒 CPU”。
// 1.0 = 刚好用满一个核才能跟上实时；普通笔记本一般要留 3~4 倍余量（也就是 ≤0.3 才算稳）。
// 先用 run-example.mjs 跑任意一个例程（它会打包 compile.mjs / engine.mjs / examples.mjs），再跑本工具。
// 用法：node tools/perf-compare.mjs [例程id ...]   （默认三个：flow-led  key-led  seg4-count）
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 工程根 = 本文件的上一级目录（tools/ 的上面）
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'build', 'run-example');
const url = (p) => pathToFileURL(p).href;
const { compile } = await import(url(path.join(outDir, 'compile.mjs')));
const { SimEngine } = await import(url(path.join(outDir, 'engine.mjs')));
const { EXAMPLES } = await import(url(path.join(outDir, 'examples.mjs')));

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['flow-led', 'key-led', 'seg4-count'];
const SIM_MS = 3000;

for (const id of ids) {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (!ex) { console.log(`没有例程 ${id}`); continue; }
  const { source, circuit, clockHz, model } = ex.project;
  const j = compile({ source, filename: 'main.c', model: model ?? 'small' });
  if (!j.ok) { console.log(`${id}: 编译失败`); continue; }
  const cycPerMs = clockHz / 12 / 1000;
  for (let round = 1; round <= 2; round++) {
    let frames = 0;
    const eng = new SimEngine({ onFrame: () => { frames++; } });
    eng.load({ hex: j.hex, circuit, clockHz, xramSize: 0, addrLines: [] });
    eng.run();
    const t0 = performance.now();
    const c0 = process.cpuUsage();
    // 每 500ms 取一帧（和自测工具一样的节奏）
    for (let t = 500; t <= SIM_MS; t += 500) {
      eng.runToCycle(Math.round(t * cycPerMs));
      eng.frame();
    }
    const wall = performance.now() - t0;
    const cpu = process.cpuUsage(c0);
    const cpuMs = (cpu.user + cpu.system) / 1000;
    console.log(`${id.padEnd(12)} 第${round}轮  ${circuit.parts.length} 元件/${circuit.wires.length} 线   墙钟 ${wall.toFixed(0).padStart(5)}ms   本进程CPU ${cpuMs.toFixed(0).padStart(5)}ms   → 每秒仿真要用 ${(cpuMs / SIM_MS).toFixed(2)} 秒 CPU（${frames} 帧）`);
  }
}
