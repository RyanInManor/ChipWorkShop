/**
 * 「帮我整理」按钮的界面侧流程：体检 → 有要改的才问学生 → 答应了就换电路（一次撤销步）+ 报完成。
 * 换电路的做法照 actions.applyCircuit（留撤销底 → 换工程 → 仿真线程跟着换），只是这里的 actions.ts 不归本任务改，
 * 所以在这里用同一套现成件（pushCircuitHistory / appStore / sim.post）拼出来，行为完全一致。
 * 滑动过渡在 Canvas.tsx 里做：applyTidy 返回「哪些元件从哪儿挪过来」，画布按它插值。
 */
import type { CircuitDoc } from '@sncc/circuit';
import { pushCircuitHistory } from '../circuitHistory';
import { sim } from '../sim/client';
import { appStore, askConfirm, notify } from '../store';
import { describeChanges, tidyCircuit } from './tidyCircuit';

/** 挪过位置的元件：从哪个坐标挪过来的（画布做滑动过渡用；键 = 元件 id） */
export type TidyMoveMap = Map<string, { x: number; y: number }>;

/**
 * 应用整理结果：一次撤销步（pushCircuitHistory + 换工程 + 仿真线程跟着换）。
 * 返回挪过位置的元件的旧坐标（画布做滑动过渡用）。
 */
export function applyTidyDoc(doc: CircuitDoc): TidyMoveMap {
  const cur = appStore.get().project;
  const oldPos = new Map<string, { x: number; y: number }>(cur.circuit.parts.map((p) => [p.id, { x: p.x, y: p.y }]));
  pushCircuitHistory(cur.circuit);
  appStore.set({ project: { ...cur, circuit: doc } });
  const s = appStore.get();
  if (s.runState !== 'empty') sim.post({ type: 'setCircuit', circuit: doc, clockHz: s.project.clockHz });
  const moved: TidyMoveMap = new Map();
  for (const p of doc.parts) {
    const o = oldPos.get(p.id);
    if (o && (o.x !== p.x || o.y !== p.y)) moved.set(p.id, o);
  }
  return moved;
}

/** 「帮我整理」的完整流程。onAnimate = 画布接的滑动过渡（整理答应下来、电路换好之后调） */
export async function runTidy(onAnimate: (moved: TidyMoveMap) => void): Promise<void> {
  const doc = appStore.get().project.circuit;
  if (!doc.parts.length) {
    notify('info', '画布上还没有元件，不用整理。');
    return;
  }
  const result = tidyCircuit(doc);
  if (!result.ok) {
    notify('warn', result.reason ?? '没能整理。');
    return;
  }
  if (!result.changeSummary || result.circuit === doc) {
    // 一处都没动：照实说——本来就整齐的直接夸一句；有能改进的地方但动不得的，说清为什么不动（tidyCircuit 给出原因）；
    // 剩下的导线交叉也要提一句（交叉不影响通电，但学生眼里的「乱」它占大头，不说学生会以为整理没看见）
    const b = result.before;
    const crossNote = b.counts.crossPairs > 0 ? `另外有 ${b.counts.crossPairs} 处导线交叉——交叉不影响通电，整理不动它，要减少得重新摆元件。` : '';
    const fixable =
      b.counts.offGrid + b.counts.misaligned + b.counts.overlapPairs + b.counts.unclickableParts + b.counts.through + b.counts.below60 > 0;
    if (!fixable) {
      notify('info', crossNote ? `已经很整齐了，不用整理。${crossNote}` : '已经很整齐了，不用整理。');
    } else {
      notify('info', `没有能安全整理的改动：${result.decline ?? '现有的摆法和走线下动了没有好处'}，先保持这样。${crossNote}`);
    }
    return;
  }
  const ok = await askConfirm({
    title: '帮我整理电路',
    body: `将要做这些整理：\n· ${result.changeSummary}。\n整理后按 Ctrl+Z 可以撤销。`,
    okText: '整理',
    cancelText: '先不了',
  });
  if (!ok) return;
  const moved = applyTidyDoc(result.circuit!);
  onAnimate(moved);
  // 整理完成有自己的音（Q61 的 tidy），不再响通用的「成功」
  notify('info', `整理好了：${result.changeSummary}。按 Ctrl+Z 可以撤销。`, 'tidy');
}
