/**
 * 仿真工作线程的客户端（单例）+ 把线程报上来的东西分发进界面状态。
 */
import { appStore, memStore, notify, simStore } from '../store';
import { scopeStore } from '../scope/store';
import type { FromWorker, ToWorker } from './protocol';

class SimClient {
  private worker: Worker | null = null;
  private pending: ToWorker[] = [];

  constructor(private onMessage: (m: FromWorker) => void) {}

  private ensure(): void {
    if (this.worker) return;
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.onMessage({ type: 'warning', text: `仿真线程出错：${e.message}` });
    for (const m of this.pending) this.worker.postMessage(m);
    this.pending = [];
  }

  post(m: ToWorker): void {
    if (!this.worker) {
      this.pending.push(m);
      this.ensure();
      return;
    }
    this.worker.postMessage(m);
  }
}

const MAX_SERIAL_LINES = 400;
let serialSeq = 0;

function appendSerial(dir: 'mcu' | 'me' | 'sys', text: string): void {
  // 不强行把底部切到“串口”：学生可能正看着编译输出或诊断，被拽走很烦；串口标签上有小红点提示有新内容。
  // 只有一种情况会切过去——用户自己刚在串口终端里发了字（sendSerial 走到这里时本来就停在串口页）。
  const cur = appStore.get().serial;
  const last = cur[cur.length - 1];
  // 同一方连续来的文字并进同一行（单片机一个字节一个字节发很常见）；编号不变，所以这一行之外的行都不用重画
  if (last && last.dir === dir && dir === 'mcu') {
    const next = cur.slice(0, -1);
    next.push({ id: last.id, dir, text: last.text + text });
    if (next.length > MAX_SERIAL_LINES) next.splice(0, next.length - MAX_SERIAL_LINES);
    appStore.set({ serial: next });
    return;
  }
  const next = [...cur, { id: ++serialSeq, dir, text }];
  if (next.length > MAX_SERIAL_LINES) next.splice(0, next.length - MAX_SERIAL_LINES);
  appStore.set({ serial: next });
}

export const sim = new SimClient((m) => {
  switch (m.type) {
    case 'state':
      simStore.set({ frame: { snapshot: m.snapshot, parts: m.parts, issues: m.issues, line: m.line, seq: m.seq } });
      return;
    case 'serial':
      appendSerial('mcu', m.text);
      return;
    case 'memory':
      memStore.set({ iram: m.iram });
      return;
    case 'stopped': {
      if (m.reason === 'breakpoint') {
        appStore.set({ runState: 'paused' });
        notify('info', m.line ? `停在断点：第 ${m.line} 行` : '停在断点上');
      } else if (m.reason === 'step' || m.reason === 'loop') {
        appStore.set({ runState: 'paused' });
      } else if (m.reason === 'halted') {
        appStore.set({ runState: 'paused' });
      } else if (m.reason === 'error') {
        // 仿真途中出了问题（线程已经把具体警告报上来了）：界面必须跟着停下，否则还显示“运行中”、点暂停没反应
        appStore.set({ runState: 'paused' });
        notify('error', `仿真停住了${m.line ? `（停在第 ${m.line} 行附近）` : ''}。点“复位”可以重新开始；如果反复出现，请把“运行情况”里的内容告诉我们。`);
      }
      return;
    }
    case 'warning':
      notify('warn', m.text);
      return;
    case 'notice':
      notify('info', m.text);
      return;
    case 'scope':
      scopeStore.set({ snap: m }); // Q25：波形页的快照（只有波形页订阅它）
      return;
    default:
      return;
  }
});

/** 给串口终端用：往单片机发文字（要指定哪个串口模块；没接模块时提示） */
export function sendSerial(partId: string, text: string): void {
  sim.post({ type: 'serialSend', partId, text });
  appendSerial('me', text);
}
