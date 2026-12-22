/**
 * 工作线程这一侧的示波器接线（Q25）。
 *
 * worker.ts 只加三样东西：
 *   1. 收到 scopeSet / scopeSingle 消息 → applyScopeToEngine(engine, msg)；
 *   2. 每次引擎跑完一刀（schedule 里的 engine.tick() 之后）→ pumpScope(engine, ctx, ...)；
 *   3. 引擎停下来时（onStopped 回调里）也 pumpScope 一次（把最后一屏送出去）。
 *
 * 这里用「可选字段」去够 SimEngine.scope：采样钩子还没接进 engine.ts 之前，
 * engine 上没有 scope 字段，这里全部原地返回（界面能开、能配，就是没有数据）——
 * 所以 worker.ts / client.ts 可以先合进去，等 engine.ts 的那几行加上了，波形自然就通了。
 */
import type { ScopeConfig, ScopeHub, ScopeSnapshot } from './sampler';

/** worker 侧消息的最小形状（正主在 sim/protocol.ts） */
export interface ScopeWorkerMsg {
  type: 'scopeSet' | 'scopeSingle';
  /** scopeSet 才有：整套配置 */
  config?: ScopeConfig;
}

/** postMessage 的最小形状（真的 Worker 多一个 transfer 参数，测试里是个普通函数也行） */
export interface ScopePostTarget {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
}

/** 引擎上够 scope 字段用的形状 */
interface ScopedEngine {
  scope?: ScopeHub;
  running?: boolean;
}

/** 从引擎上取 scope 字段；没接上（engine.ts 的钩子还没加）回 null */
function hubOf(engine: unknown): ScopeHub | null {
  const e = engine as ScopedEngine | null;
  return e && e.scope ? e.scope : null;
}

/** 界面的配置 / 「单次」请求落到引擎的采样中枢上 */
export function applyScopeToEngine(engine: unknown, msg: ScopeWorkerMsg): void {
  const hub = hubOf(engine);
  if (!hub) return;
  if (msg.type === 'scopeSet' && msg.config) hub.setConfig(msg.config);
  else if (msg.type === 'scopeSingle') hub.armSingle();
}

/** 送快照的节拍：仿真跑着的时候每次 tick 后调一次；引擎停了也调一次（running=false，送最后一屏） */
export function pumpScope(engine: unknown, target: ScopePostTarget, running: boolean): void {
  const hub = hubOf(engine);
  if (!hub) return;
  const snap = hub.takeSnapshot(running, performance.now());
  if (!snap) return;
  const msg: ScopeSnapshot & { type: 'scope' } = { type: 'scope', ...snap };
  // 边沿表是可转移的缓冲，转移出去省一次拷贝
  const transfer: Transferable[] = msg.channels.map((c) => c.edges.buffer);
  target.postMessage(msg, transfer);
}
