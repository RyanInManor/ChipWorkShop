/**
 * 连线体检（wiringWarnings）：不跑仿真、光看电路图就能说清的「哪里不对」。
 * 纯函数（只读 CircuitDoc），给 WiringWarningsLayer 覆盖层用——有问题的元件 / 导线发红光。
 *
 * 和引擎的关系（别打架）：引擎的 getIssues()（底部面板「电路诊断」页签）要**跑起来**才有数——
 * 短路电流、LED 过流烧毁、口线过流、悬空被读，都是解了电路才知道的；这里全是**静态**判断，
 * 接完线还没按「开始仿真」就看得见。两条会有重合（比如短路、LED 直跨电源两边都会说），
 * 说的角度不一样：引擎说「电流多大 / 烧没烧」，这里说「哪根线 / 哪个元件接错了」。
 * 引擎独有的（浮空被读、过流）这里不重复判；这里独有的（按键没上拉、输出脚怼电源、线头悬空）引擎没有静态版。
 *
 * 现在判的五类半：
 *   1. short          电源和地被一根线直通（短路）
 *   2. led-burn       LED 没串电阻直接跨在电源和地之间（会烧）
 *   3. output-vs-power  输出脚（只发电平的）直接接在电源或地上
 *   4. output-vs-output 两个输出脚对接（互相顶牛）
 *   5. dangling-wire  线的一头悬空（接的元件 / 引脚已经不在了）
 *   6. button-float   按键接地 / 接 VCC 但对面口线读数靠不住（P0 没上拉），以及按键两边分别接 VCC 和 GND（一按就短路）
 */
import { type CircuitDoc } from '@sncc/circuit';
import { computeNets, defOf, labelFor, pinKey } from '../circuitUtil';
import { railOf } from './pinHints';

export type WiringWarningKind =
  | 'short'
  | 'led-burn'
  | 'output-vs-power'
  | 'output-vs-output'
  | 'dangling-wire'
  | 'button-float';

export interface WiringWarning {
  kind: WiringWarningKind;
  severity: 'error' | 'warning';
  /** 给学生看的一句话（平实中文，说清哪里错了、怎么改） */
  message: string;
  /** 发红光的元件（有就亮元件外框） */
  partId?: string;
  /** 发红光的导线（有就亮这根线） */
  wireId?: string;
  pin?: string;
}

interface PinRec {
  ref: { part: string; pin: string };
  key: string;
  kind: string;
  /** 「LED1 · 正极」这样的叫法（说话用） */
  label: string;
  netId: number | undefined;
  rail: 'vcc' | 'gnd' | null;
}

/** 画布上看得见的连线问题。doc 不会被改 */
export function wiringWarnings(doc: CircuitDoc): WiringWarning[] {
  const out: WiringWarning[] = [];
  const nets = computeNets(doc);
  const netById = new Map(nets.nets.map((n) => [n.id, n] as const));

  const pinRecs: PinRec[] = [];
  for (const inst of doc.parts) {
    const def = defOf(inst);
    if (!def) continue;
    const lab = labelFor(inst, doc);
    for (const p of def.pins) {
      const key = pinKey({ part: inst.id, pin: p.name });
      const netId = nets.netOf.get(key);
      const netPower = netId !== undefined ? netById.get(netId)?.power ?? null : null;
      pinRecs.push({
        ref: { part: inst.id, pin: p.name },
        key,
        kind: p.kind,
        label: `${lab} · ${p.label || p.name}`,
        netId,
        rail: railOf(p.name, netPower),
      });
    }
  }
  const membersOf = (netId: number): PinRec[] => pinRecs.filter((p) => p.netId === netId);

  // ── 1. 短路：同一个网络里既有 VCC 轨的脚又有 GND 轨的脚 ──
  // 红框优先落在「闯祸的那根线」上：一头是电源符号、一头是地符号的线（两个头都得是电源类的脚——
  // 整板短路以后别的脚也会被算成「在地轨上」，只看轨别会把 LED 前面那根线当成元凶）。
  // 电源符号全板共用一个网络，不这么挑的话红框会落到排在前面的、和这根短路毫不相干的电源符号身上（12-17 主会话试出来的）
  const directShortWire = (members: PinRec[]): { wireId: string; partId: string } | null => {
    for (const w of doc.wires) {
      const ea = pinRecs.find((p) => p.key === pinKey(w.a));
      const eb = pinRecs.find((p) => p.key === pinKey(w.b));
      if (!ea || !eb || ea.kind !== 'power' || eb.kind !== 'power') continue;
      if (!((ea.rail === 'vcc' && eb.rail === 'gnd') || (ea.rail === 'gnd' && eb.rail === 'vcc'))) continue;
      const sym = doc.parts.find((q) => (q.type === 'vcc' || q.type === 'gnd') && (q.id === w.a.part || q.id === w.b.part));
      if (sym && members.some((m) => m.ref.part === sym.id)) return { wireId: w.id, partId: sym.id };
    }
    return null;
  };
  for (const net of nets.nets) {
    const members = membersOf(net.id);
    if (!members.some((p) => p.rail === 'vcc')) continue;
    if (!members.some((p) => p.rail === 'gnd')) continue;
    const direct = directShortWire(members);
    // 没有一头电源一头地的线（隔着元件绕出来的短路）：有电源符号就亮符号，没有就亮牵头的元件
    const sym = doc.parts.find((q) => (q.type === 'vcc' || q.type === 'gnd') && members.some((m) => m.ref.part === q.id));
    out.push({
      kind: 'short',
      severity: 'error',
      partId: direct?.partId ?? sym?.id ?? members[0].ref.part,
      ...(direct ? { wireId: direct.wireId } : {}),
      message: '电源和地被直接连在一起了（短路）。VCC 和 GND 之间必须隔一个元件（电阻、LED 都行），一根线直通会把电源灌穿。',
    });
  }

  // ── 2. LED 没串电阻，直接跨在电源和地之间 ──
  for (const inst of doc.parts) {
    if (inst.type !== 'led') continue;
    const ra = pinRecs.find((p) => p.ref.part === inst.id && p.ref.pin === 'a')?.rail ?? null;
    const rk = pinRecs.find((p) => p.ref.part === inst.id && p.ref.pin === 'k')?.rail ?? null;
    if ((ra === 'vcc' && rk === 'gnd') || (ra === 'gnd' && rk === 'vcc')) {
      out.push({
        kind: 'led-burn',
        severity: 'error',
        partId: inst.id,
        pin: 'a',
        message: `${labelFor(inst, doc)} 没串电阻、直接跨在电源和地之间，一通电就会烧。在 LED 上串一个 470Ω 左右的限流电阻再接电源。`,
      });
    }
  }

  // ── 3. 输出脚直接怼在电源 / 地上 ──
  for (const p of pinRecs) {
    if (p.kind !== 'output' || !p.rail) continue;
    out.push({
      kind: 'output-vs-power',
      severity: 'warning',
      partId: p.ref.part,
      pin: p.ref.pin,
      message: `${p.label} 是输出脚（只发电平、自己不收），直接接在${p.rail === 'vcc' ? '电源' : '地'}上会顶牛。把它接到别的元件的输入脚上。`,
    });
  }

  // ── 4. 两个输出脚对接 ──
  for (const net of nets.nets) {
    const outs = membersOf(net.id).filter((p) => p.kind === 'output');
    if (outs.length < 2) continue;
    out.push({
      kind: 'output-vs-output',
      severity: 'error',
      partId: outs[0].ref.part,
      pin: outs[0].ref.pin,
      message: `${outs.map((o) => o.label).join(' 和 ')} 都是输出脚，接在一起会互相顶牛（两个都在发电平）。一边改成输入，或者中间加个电阻分出主次。`,
    });
  }

  // ── 5. 线的一头悬空：引脚键在画布上找不到（元件 / 引脚被删了） ──
  const validKeys = new Set(pinRecs.map((p) => p.key));
  for (const w of doc.wires) {
    const ka = pinKey(w.a);
    const kb = pinKey(w.b);
    if (validKeys.has(ka) && validKeys.has(kb)) continue;
    out.push({
      kind: 'dangling-wire',
      severity: 'error',
      wireId: w.id,
      partId: validKeys.has(ka) ? w.b.part : w.a.part,
      message: '有一根线的一头悬在半空（原来接的引脚不在了，可能是元件被删过）。点选这根线删掉，再重新连一次。',
    });
  }

  // ── 6. 按键的读数靠不住 ──
  // 按键内部 1-2 直通、3-4 直通（packages/circuit 的 ButtonDevice.stamp），按下四脚全通。
  for (const inst of doc.parts) {
    if (inst.type !== 'button') continue;
    const lab = labelFor(inst, doc);
    const sides: Array<Array<string>> = [
      ['1', '2'],
      ['3', '4'],
    ];
    const sidePins = sides.map((s) => pinRecs.filter((p) => p.ref.part === inst.id && s.includes(p.ref.pin)));
    const sideRails = sidePins.map((ps) => ps.find((p) => p.rail)?.rail ?? null);
    // 两边分别接了 VCC 和 GND：一按下去就是短路
    if (sideRails[0] && sideRails[1] && sideRails[0] !== sideRails[1]) {
      out.push({
        kind: 'button-float',
        severity: 'error',
        partId: inst.id,
        message: `${lab} 两边分别接了电源和地，一按下去就是短路。按键要一头接口线、另一头接 VCC 或 GND。`,
      });
      continue;
    }
    for (let i = 0; i < 2; i++) {
      const rail = sideRails[i];
      if (!rail || sideRails[1 - i]) continue; // 这边没接电源不判；对面也接着电源的情况上面已经说过了
      // 对面网络上的单片机口线（注意看的是网络成员，不是按键自己的脚——按键的脚都是 passive）：
      // P1/P2/P3 内部有上拉，松键读高电平没问题；P0 是开漏的，没上拉就读到乱跳
      const otherNetIds = [...new Set(sidePins[1 - i].map((p) => p.netId).filter((v): v is number => v !== undefined))];
      const need = rail === 'gnd' ? 'vcc' : 'gnd'; // 按键接地 → 口线要上拉到 VCC；接 VCC → 要下拉到 GND
      for (const nid of otherNetIds) {
        const members = membersOf(nid);
        const ioMembers = members.filter((m) => m.kind === 'io');
        if (!ioMembers.length) continue; // 这条网络上没有口线（纯被动件），不管
        if (ioMembers.some((m) => !/^P0\d$/.test(m.ref.pin))) continue;
        const pulled = doc.parts.some((r) => {
          if (r.type !== 'resistor') return false;
          const ra = pinRecs.find((p) => p.ref.part === r.id && p.ref.pin === 'a');
          const rb = pinRecs.find((p) => p.ref.part === r.id && p.ref.pin === 'b');
          if (!ra || !rb) return false;
          const inThisNet = ra.netId === nid || rb.netId === nid;
          const other = ra.netId === nid ? rb : ra;
          return inThisNet && other.rail === need;
        });
        if (pulled) continue;
        const ioLabel = members.find((m) => m.kind === 'io')?.label ?? '口线';
        out.push({
          kind: 'button-float',
          severity: 'warning',
          partId: inst.id,
          message: `${ioLabel} 是 P0 口，内部没有上拉：${lab} 松开的时候这条线悬空，读进来的数会乱跳。接一个 10kΩ 电阻到${need === 'vcc' ? 'VCC（上拉）' : 'GND（下拉）'}。`,
        });
      }
    }
  }

  return out;
}
