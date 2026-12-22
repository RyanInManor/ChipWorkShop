/**
 * 仿真工作线程：把 SimEngine 包一层“定时器 + 消息”。
 * 对接和推进的逻辑都在 engine.ts；这里只负责按真实时间的节奏一遍遍调 tick()，
 * 以及把运行态发给界面线程。界面线程不会被仿真拖慢。
 */
import { SimEngine } from './engine';
import { applyScopeToEngine, pumpScope } from '../scope/worker-bridge';
import type { FromWorker, ToWorker } from './protocol';

interface WorkerCtx {
  postMessage(msg: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}
const ctx = self as unknown as WorkerCtx;

const engine = new SimEngine({
  onFrame: (frame) => ctx.postMessage({ type: 'state', ...frame }),
  onSerial: (text) => ctx.postMessage({ type: 'serial', text }),
  onWarning: (text) => ctx.postMessage({ type: 'warning', text }),
  onNotice: (text) => ctx.postMessage({ type: 'notice', text }),
  onStopped: (reason, line, pc) => {
    ctx.postMessage({ type: 'stopped', reason, line, pc });
    pumpScope(engine, ctx, false); // Q25：停下来的最后一屏也送出去（波形定格）
  },
});

let timer: ReturnType<typeof setTimeout> | null = null;

function schedule(delay: number): void {
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    // 限速时让出一点时间给界面（鼠标点按键这类操作要能插进来）；不限速时也定期喘口气
    if (engine.tick()) schedule(engine.speed > 0 ? 4 : 0);
    pumpScope(engine, ctx, engine.running); // Q25：波形页开着时按 100ms 一份的节奏送快照（sampler 里节流）
  }, delay);
}

ctx.onmessage = (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'load':
        engine.load(m);
        return;
      case 'setCircuit':
        engine.setCircuit(m.circuit, m.clockHz);
        if (engine.running) schedule(0);
        return;
      case 'run':
        engine.run();
        schedule(0);
        return;
      case 'pause':
        engine.pause();
        return;
      case 'reset':
        engine.reset();
        return;
      case 'step':
        engine.step(m.mode);
        return;
      case 'setBreakpoints':
        engine.setBreakpoints(m.addrs);
        return;
      case 'control':
        engine.setControl(m.partId, m.control, m.value);
        return;
      case 'serialSend':
        engine.serialSend(m.partId, m.text);
        return;
      case 'dump': {
        const iram = engine.iram();
        if (iram) ctx.postMessage({ type: 'memory', iram });
        return;
      }
      case 'setSpeed':
        engine.setSpeed(m.speed);
        return;
      case 'scopeSet':
      case 'scopeSingle':
        applyScopeToEngine(engine, m); // Q25：探头配置 / 「单次」落到引擎的采样中枢
        return;
      default:
        return;
    }
  } catch (err) {
    engine.pause();
    ctx.postMessage({ type: 'warning', text: `仿真出了点问题：${(err as Error).message}` });
  }
};
