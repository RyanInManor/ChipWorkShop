// 例程自测工具：编译一个例程 → 用真正的 SimEngine 不限速跑 → 按仿真时间定时取样，打印元件状态的变化时间线
//
// 用法:
//   node tools/run-example.mjs --id <例程id> [--ms 3000] [--sample 250] [--steps "300:KEY1:press:true;600:KEY1:press:false"]
//                              [--serial "500:USB1:hi"] [--brief]
//   --steps 的格式是 时刻:元件:操作:值；操作名可以带冒号（键盘 key:5、拨码 bit:0），例如 "800:KP1:key:5:true"
//   node tools/run-example.mjs --file <例程文件.ts> --export <导出的变量名> [同上]     ← 还没登记进 index.ts 的新例程
//   node tools/run-example.mjs --list                                                   ← 列出所有例程
//
// --steps / --serial 里的时间是仿真时间（毫秒）；元件用例程里的标号（label），没有标号就用 类型+序号。
// 编译直接调用 service/src/compile.ts（和本机服务用的是同一份代码），不依赖服务在不在跑。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const esbuild = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');
// 本机路径 → file: 地址。Windows 上手拼 "file://" + "D:/x" 会少一个斜杠（变成 file://D:/x），
// Node 自己导入时碰巧能容忍，esbuild 解析不了——所以一律用 pathToFileURL
const fileUrl = (p) => pathToFileURL(p).href;
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};
const has = (name) => argv.includes('--' + name);
const outDir = path.join(root, 'build', 'run-example');
fs.mkdirSync(outDir, { recursive: true });

function bundle(entry, out, extra = []) {
  const r = spawnSync(process.execPath, [esbuild, entry, '--bundle', '--format=esm', '--platform=node', '--log-level=warning', `--outfile=${out}`, ...extra], {
    encoding: 'utf8',
    cwd: root,
  });
  if (r.status !== 0) {
    console.log(`打包失败（${path.relative(root, entry)}）:\n${r.stderr.slice(0, 3000)}`);
    process.exit(1);
  }
  return out;
}

// 编译模块用 import.meta.dirname 推工程根目录；打包后那个值就不对了，这里把它定死
bundle(path.join(root, 'service', 'src', 'compile.ts'), path.join(outDir, 'compile.mjs'), [`--define:import.meta.dirname="${root.replace(/\\/g, '/')}/service/src"`]);
bundle(path.join(root, 'app', 'src', 'sim', 'engine.ts'), path.join(outDir, 'engine.mjs'));
const { compile } = await import(fileUrl(path.join(outDir, 'compile.mjs')));
const { SimEngine } = await import(fileUrl(path.join(outDir, 'engine.mjs')));

let ex;
let title;
if (opt('file')) {
  const file = path.resolve(root, opt('file'));
  const name = opt('export');
  if (!name) {
    console.log('用 --file 时要同时给 --export <导出的变量名>');
    process.exit(2);
  }
  // 这里要给 esbuild 看的：它只认普通路径，不认 file:// 地址（X1 报的“少一个斜杠”只是表面，补上斜杠它照样解析不了）
  const entry = path.join(outDir, 'entry.mjs');
  fs.writeFileSync(entry, `export { ${name} as ex } from ${JSON.stringify(file.replace(/\\/g, '/'))};\n`);
  bundle(entry, path.join(outDir, 'example.mjs'));
  ({ ex } = await import(fileUrl(path.join(outDir, 'example.mjs'))));
  title = `${opt('file')}（${name}）`;
} else {
  bundle(path.join(root, 'app', 'src', 'examples', 'index.ts'), path.join(outDir, 'examples.mjs'));
  const { EXAMPLES } = await import(fileUrl(path.join(outDir, 'examples.mjs')));
  if (has('list') || !opt('id')) {
    for (const e of EXAMPLES) console.log(`${e.id.padEnd(14)} ${e.name}  —— ${e.desc}`);
    process.exit(0);
  }
  ex = EXAMPLES.find((e) => e.id === opt('id'));
  if (!ex) {
    console.log(`没有例程 ${opt('id')}。可用: ${EXAMPLES.map((e) => e.id).join(' ')}`);
    process.exit(2);
  }
  title = ex.name;
}

if (!ex || !ex.project) {
  console.log('这个导出不是例程（要有 { id, name, desc, project: { source, circuit, clockHz, model } }）');
  process.exit(2);
}
const { source, circuit, clockHz, model } = ex.project;
const brief = has('brief');

// ---- 编译 ----
const tCompile = Date.now();
const j = compile({ source, filename: 'main.c', model: model ?? 'small' });
const errors = (j.diagnostics ?? []).filter((d) => d.severity === 'error');
const warns = (j.diagnostics ?? []).filter((d) => d.severity !== 'error');
console.log(`例程「${title}」: ${j.ok ? `编译通过，程序 ${j.codeBytes}/${j.codeLimit} 字节，${j.durationMs}ms` : '编译失败'}，${warns.length} 条警告；电路 ${circuit.parts.length} 个元件 ${circuit.wires.length} 根线（本工具共耗时 ${Date.now() - tCompile}ms）`);
if (!j.ok) {
  for (const d of j.diagnostics ?? []) console.log(`  [${d.severity}] 第 ${d.line} 行: ${d.zh}${d.hint ? `  → ${d.hint}` : ''}\n      原文: ${d.message}`);
  process.exit(1);
}
for (const d of warns.slice(0, 6)) console.log(`  [警告] 第 ${d.line} 行: ${d.zh}`);

// ---- 跑 ----
const frames = [];
const serial = [];
const warnings = [];
const notices = [];
const stops = [];
const eng = new SimEngine({
  onFrame: (f) => frames.push(f),
  onSerial: (t) => serial.push(t),
  onWarning: (t) => warnings.push(t),
  onNotice: (t) => notices.push(t),
  onStopped: (reason, line, pc) => stops.push({ reason, line, pc }),
});
// addrLines 本来就是 [地址, 源码行] 的表（见 packages/protocol），直接用；以前在这里按 a.addr / a.line 重取一遍，整张表全是 undefined，
// 所以“停在延时循环里”时所在行一直显示成 -
eng.load({ hex: j.hex, circuit, clockHz, xramSize: model === 'large' ? 1024 : 0, addrLines: j.addrLines ?? [] });

const typeOf = new Map(circuit.parts.map((p) => [p.id, p.type]));
const nameOf = new Map();
const count = {};
for (const p of circuit.parts) {
  count[p.type] = (count[p.type] ?? 0) + 1;
  nameOf.set(p.id, p.label ?? `${p.type}${count[p.type] > 1 ? count[p.type] : ''}`);
}
const idOf = (name) => [...nameOf].find(([, n]) => n === name)?.[0] ?? name;

const round = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : Math.round(v * 100) / 100) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);
/** 只取给人看的那部分（view）；单片机只给四个口的锁存值 */
const briefOf = (type, st) => {
  if (!st || typeof st !== 'object') return JSON.stringify(round(st));
  if (type === 'stc89c52rc') return `口锁存=${(st.view?.latch ?? []).map((v) => v.toString(16).padStart(2, '0')).join(' ')}`;
  const text = JSON.stringify(round(st.view ?? st));
  return brief && text.length > 160 ? text.slice(0, 160) + '…' : text;
};

const cycPerMs = clockHz / 12 / 1000;
const totalMs = Number(opt('ms', 3000));
const sampleMs = Number(opt('sample', 250));
const events = [];
for (let t = sampleMs; t <= totalMs; t += sampleMs) events.push({ t, kind: 'sample' });
for (const s of (opt('steps', '') ?? '').split(';').filter(Boolean)) {
  // 格式：时刻:元件:操作:值。操作名自己可能带冒号（键盘是 key:5、拨码是 bit:0），所以只固定前两段和最后一段，
  // 中间全算操作名。任务书里写过的「key:5:press:true」也认：末尾那个 press 动作词去掉。
  const cols = s.split(':');
  if (cols.length < 4) continue;
  const [t, part] = cols;
  const rest = cols.slice(2);
  const rawValue = rest.pop();
  if (rest.length > 1 && rest[rest.length - 1] === 'press') rest.pop();
  const control = rest.join(':');
  const value = rawValue === 'true' ? true : rawValue === 'false' ? false : rawValue;
  events.push({ t: Number(t), kind: 'control', part: idOf(part), control, value });
}
for (const s of (opt('serial', '') ?? '').split(';').filter(Boolean)) {
  const m = s.match(/^(\d+):([^:]*):(.*)$/);
  if (m) events.push({ t: Number(m[1]), kind: 'serial', part: idOf(m[2]), text: m[3] });
}
events.sort((a, b) => a.t - b.t);

eng.run();
const t0 = Date.now();
let last = new Map();
for (const e of events) {
  const ok = eng.runToCycle(Math.round(e.t * cycPerMs));
  if (!ok) {
    console.log(`!! 仿真时间 ${e.t}ms 之前就停住了`);
    break;
  }
  if (e.kind === 'control') {
    eng.setControl(e.part, e.control, e.value);
    console.log(`${String(e.t).padStart(5)}ms  [操作] ${nameOf.get(e.part) ?? e.part} ${e.control} = ${JSON.stringify(e.value)}`);
    continue;
  }
  if (e.kind === 'serial') {
    eng.serialSend(e.part, e.text);
    console.log(`${String(e.t).padStart(5)}ms  [串口发] ${nameOf.get(e.part) ?? e.part} ← ${JSON.stringify(e.text)}`);
    continue;
  }
  const f = eng.frame();
  frames.push(f);
  const changed = [];
  for (const [pid, st] of Object.entries(f.parts)) {
    const key = briefOf(typeOf.get(pid), st);
    if (last.get(pid) !== key) {
      last.set(pid, key);
      changed.push(`${nameOf.get(pid) ?? pid}=${key}`);
    }
  }
  const s = f.snapshot;
  console.log(`${String(e.t).padStart(5)}ms  行${f.line ?? '-'} PC=${s.pc.toString(16).padStart(4, '0')}  ${changed.join('  ')}`);
}
console.log(`仿真墙钟用时 ${Date.now() - t0}ms`);
console.log(`停住记录: ${stops.length ? stops.map((s) => `${s.reason}@行${s.line ?? '-'} PC=${s.pc.toString(16)}`).join(', ') : '无（一直在跑）'}`);
console.log(`警告 ${warnings.length} 条${warnings.length ? `: ${[...new Set(warnings)].slice(0, 6).join(' | ')}` : ''}`);
console.log(`提示 ${notices.length} 条${notices.length ? `: ${[...new Set(notices)].slice(0, 4).join(' | ')}` : ''}`);
console.log(`串口收到 ${serial.length} 段: ${JSON.stringify(serial.join('').slice(0, 400))}`);
const lastFrame = frames[frames.length - 1];
const issues = [...new Map((lastFrame?.issues ?? []).map((i) => [JSON.stringify(i), i])).values()];
console.log(`电路诊断 ${issues.length} 条:`);
for (const i of issues.slice(0, 20)) console.log(`  ${JSON.stringify(i)}`);
if (lastFrame) {
  console.log('各元件最终状态:');
  for (const [pid, st] of Object.entries(lastFrame.parts)) {
    const line = `  ${(nameOf.get(pid) ?? pid).padEnd(14)} ${briefOf(typeOf.get(pid), st)}`;
    console.log(!brief && line.length > 500 ? line.slice(0, 500) + '…' : line);
  }
}
