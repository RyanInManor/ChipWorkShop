/**
 * 拖线 / 悬停时的引脚提示：从某个引脚看出去，别的引脚「连上去有没有意义」。
 * 纯函数（只读 CircuitDoc），给 WiringHints 覆盖层用；判据都来自元件定义（PinDef.kind）和 computeNets 的网络：
 *   - 'same'：已经在同一根网络里了，再连一根也是白连（画淡一点）；
 *   - 'bad'：连上去一定出事——电源碰地（短路）、两个「只发不收」的输出脚对接、输出脚直接怼在电源 / 地上；
 *   - 'ok'：其余都算可以连（输入接输出、电阻串在中间……）。
 * 单片机的 io 口不在此列：io 对电源 / 地静态看是合法接法（比如输入脚接 VCC 拉成常高），
 * 真的顶牛了由引擎在仿真里报口线过流，这里不拦。
 */
import { type CircuitDoc, type PinRef } from '@sncc/circuit';
import { computeNets, defOf, pinKey, pinPositions } from '../circuitUtil';

export type PinHintState = 'ok' | 'same' | 'bad';

export interface PinHint {
  ref: PinRef;
  /** 引脚在画布上的位置（画光圈用，已经算好） */
  x: number;
  y: number;
  state: PinHintState;
}

/** 这个引脚算哪根电源轨：引脚名带 vcc / gnd 的（电源符号、单片机的 VCC/GND 脚）直接认名，其余看网络里有没有电源符号 */
export function railOf(pinName: string, netPower: 'vcc' | 'gnd' | null): 'vcc' | 'gnd' | null {
  const n = pinName.toLowerCase();
  if (n === 'vcc') return 'vcc';
  if (n === 'gnd') return 'gnd';
  return netPower;
}

/**
 * 从 from 看出去，每个引脚的三态。from 自己不在结果里；from 找不到（元件删了之类）返回空数组。
 * 结果按画布引脚顺序排（和 doc.parts 顺序一致），渲染不用再排一遍。
 */
export function pinHints(doc: CircuitDoc, from: PinRef | null): PinHint[] {
  if (!from) return [];
  const nets = computeNets(doc);
  const netPowerOf = new Map<number, 'vcc' | 'gnd' | null>();
  for (const n of nets.nets) netPowerOf.set(n.id, n.power);
  const fromKey = pinKey(from);
  const fromNetId = nets.netOf.get(fromKey);

  interface PinInfo {
    ref: PinRef;
    key: string;
    x: number;
    y: number;
    kind: string;
    netId: number | undefined;
  }
  const infos: PinInfo[] = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const kindOf = new Map(def.pins.map((p) => [p.name, p.kind] as const));
    for (const p of pinPositions(inst, def)) {
      const ref = { part: inst.id, pin: p.name };
      const key = pinKey(ref);
      infos.push({ ref, key, x: p.x, y: p.y, kind: kindOf.get(p.name) ?? 'passive', netId: nets.netOf.get(key) });
    }
  }
  const me = infos.find((p) => p.key === fromKey);
  if (!me) return [];
  const myRail = railOf(me.ref.pin, me.netId !== undefined ? netPowerOf.get(me.netId) ?? null : null);

  return infos
    .filter((p) => p.key !== fromKey)
    .map((p) => {
      const rail = railOf(p.ref.pin, p.netId !== undefined ? netPowerOf.get(p.netId) ?? null : null);
      let state: PinHintState = 'ok';
      if (me.netId !== undefined && me.netId === p.netId) {
        state = 'same';
      } else if (
        (myRail === 'vcc' && rail === 'gnd') ||
        (myRail === 'gnd' && rail === 'vcc') ||
        (me.kind === 'output' && p.kind === 'output') ||
        (me.kind === 'output' && rail !== null) ||
        (p.kind === 'output' && myRail !== null)
      ) {
        state = 'bad';
      }
      return { ref: p.ref, x: p.x, y: p.y, state };
    });
}
