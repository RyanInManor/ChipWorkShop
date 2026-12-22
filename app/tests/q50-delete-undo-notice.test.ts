/**
 * Q50 A（2026-12-19 定的）：一次删掉两样以上东西时，出一条停 12 秒的提示，上面带「撤销」按钮；
 * 点撤销时电路要是已经又改过，就不撤（会把新改动悄悄吞掉），只说一声「电路后来又改过」；只删一样不出提示。
 * 照 q49 的办法在逻辑层复现（不用浏览器）：把电路放进 appStore 再调 deleteSelection。
 */
import { describe, expect, test } from 'vitest';
import { JUNCTION_TYPE, type CircuitDoc } from '@sncc/circuit';
import { legacyFlowLedCircuit } from './fixtures/legacy-flow-led';
import { appStore, notify, type Project } from '../src/store';
import { deleteSelection, moveParts } from '../src/actions';
import { resetCircuitHistory } from '../src/circuitHistory';

/** 把一份电路放进仓库（deleteSelection / moveParts 作用在仓库里的工程上），返回仓库里那一份 */
const load = (circuit: CircuitDoc): CircuitDoc => {
  const project: Project = { name: 'q50', source: '', circuit: structuredClone(circuit), clockHz: 11059200, model: 'small' };
  appStore.set({ project, notice: null, selected: [], selectedWire: null });
  return appStore.get().project.circuit;
};

/** 这一下真删了几样：拿删前、删后两份电路现数（接线点不算元件，导线按根数） */
const countDeleted = (before: CircuitDoc, after: CircuitDoc): { parts: number; wires: number } => {
  const afterParts = new Set(after.parts.map((p) => p.id));
  const afterWires = new Set(after.wires.map((w) => w.id));
  return {
    parts: before.parts.filter((p) => p.type !== JUNCTION_TYPE && !afterParts.has(p.id)).length,
    wires: before.wires.filter((w) => !afterWires.has(w.id)).length,
  };
};

/** 提示文案（约定）：两种都有 → 「删了 N 个元件、M 根线」；只删了一样的不出提示，所以只剩「只删元件」一种写法 */
const expectedText = (d: { parts: number; wires: number }): string => {
  if (d.parts > 0 && d.wires > 0) return `删了 ${d.parts} 个元件、${d.wires} 根线`;
  return `删了 ${d.parts} 个元件`;
};

/** 选中并删掉，返回删前 / 删后两份电路 */
const deleteIds = (ids: string[], wire: string | null = null): { before: CircuitDoc; after: CircuitDoc } => {
  const before = appStore.get().project.circuit;
  appStore.set({ selected: ids, selectedWire: wire });
  deleteSelection();
  return { before, after: appStore.get().project.circuit };
};

describe('删除提示（Q50 A）', () => {
  test('同时删 2 个带连线的元件：kind / 文案（数字按删前删后现数）/ 按钮 / 停的毫秒数都对', () => {
    load(legacyFlowLedCircuit());
    resetCircuitHistory();
    appStore.set({ notice: null });
    const { before, after } = deleteIds(['p2', 'p7']); // 两盏灯，每盏拖着一根电阻线和一根去单片机的线
    const d = countDeleted(before, after);
    expect(d.parts).toBeGreaterThanOrEqual(2); // 前提：真删了两个以上元件
    expect(d.wires).toBeGreaterThanOrEqual(1); // 前提：连着的线也跟着没了（两种都有）
    const notice = appStore.get().notice;
    expect(notice?.kind).toBe('info');
    expect(notice?.text).toBe(expectedText(d));
    expect(notice?.action?.label).toBe('撤销');
    expect(typeof notice?.action?.run).toBe('function');
    expect(notice?.ms).toBe(12000);
  });

  test('马上点「撤销」：电路恢复成删之前那份，来一条「已撤销」开头的提示', () => {
    load(legacyFlowLedCircuit());
    resetCircuitHistory();
    appStore.set({ notice: null });
    const { before } = deleteIds(['p2', 'p7']);
    const action = appStore.get().notice?.action;
    expect(action?.label).toBe('撤销');
    action!.run();
    expect(appStore.get().project.circuit).toEqual(before);
    expect(appStore.get().notice?.text.startsWith('已撤销')).toBe(true);
  });

  test('删完又挪了别的元件，再点那条提示上的「撤销」：电路不被改回去（挪动还在），提示说电路后来又改过', () => {
    load(legacyFlowLedCircuit());
    resetCircuitHistory();
    appStore.set({ notice: null });
    deleteIds(['p2', 'p7']);
    const action = appStore.get().notice?.action;
    expect(action?.label).toBe('撤销');
    moveParts(['p12'], 50, 0); // 挪一颗没删的灯：电路又改过了
    const moved = appStore.get().project.circuit;
    action!.run();
    expect(appStore.get().project.circuit).toEqual(moved); // 挪动还在，删掉的东西也没回来
    expect(appStore.get().notice?.text.includes('电路后来又改过')).toBe(true);
  });

  test('只删 1 根导线：不出提示（notice 保持原样）', () => {
    load(legacyFlowLedCircuit());
    resetCircuitHistory();
    appStore.set({ notice: null });
    const { before, after } = deleteIds([], 'w6');
    expect(after.wires.some((w) => w.id === 'w6')).toBe(false); // 先确认线真的删掉了
    expect(countDeleted(before, after)).toEqual({ parts: 0, wires: 1 }); // 这一下就只删了这 1 样
    expect(appStore.get().notice).toBeNull();
  });

  test('notify 的第 5 个参数 ms：不传是 undefined，传 12000 就是 12000', () => {
    load(legacyFlowLedCircuit());
    notify('info', '第一条，没传 ms');
    expect(appStore.get().notice?.ms).toBeUndefined();
    notify('info', '第二条，停 12 秒', undefined, undefined, 12000);
    expect(appStore.get().notice?.ms).toBe(12000);
  });
});
