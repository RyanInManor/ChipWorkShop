/**
 * 画布编辑纯逻辑的单元测试（K1 · 阶段一：元件翻转）。
 * 全部走 circuitUtil 的纯函数，不引 React、不引 store、不碰真实画布。
 *  - 引脚位置：不翻 / 左右 / 上下 / 两个都翻；没写 flip 字段时和旧算法（inst.x + pin.x）完全一致
 *  - 翻两次等于没翻（toggleFlip）
 *  - 翻转 SVG：图形镜像、文字不反写（位置镜像 + anchor 对调 + 已有 transform 兼容）
 *  - 热区镜像
 */
import { describe, expect, test } from 'vitest';
import { PART_DEFS, type PartDef, type PartInst, type PinRef, type Wire } from '@sncc/circuit';
import { legacyFlowLedCircuit } from './fixtures/legacy-flow-led';
import {
  flipHitAreas,
  flipSvgMarkup,
  insertViaAt,
  materializeVia,
  mirrorVias,
  nearestSegment,
  orthogonalizeVia,
  pinPosition,
  pinPositions,
  reanchorVia,
  rewireAfterFlip,
  segmentShiftable,
  shiftViaSegment,
  snapGrid,
  toggleFlip,
  wirePoints,
  wireRoute,
  type Pt,
} from '../src/circuitUtil';

/** 引脚不对称的假元件（真实的电阻引脚左右对称、上下居中，翻完看不出差别，测不出错） */
const synth: PartDef = {
  type: 'synth',
  name: '测试元件',
  category: 'basic',
  description: '',
  refPrefix: 'T',
  propDefs: [],
  defaultProps: {},
  size: { w: 80, h: 40 },
  pins: [
    { name: 'a', x: 0, y: 10, kind: 'passive', label: 'a' },
    { name: 'b', x: 80, y: 30, kind: 'passive', label: 'b' },
    { name: 'c', x: 60, y: 40, kind: 'passive', label: 'c' },
  ],
  svg: () => '',
};

const inst = (over: Partial<PartInst> = {}): PartInst => ({ id: 'p1', type: 'synth', x: 100, y: 200, ...over });

function posOf(def: PartDef, i: PartInst, name: string): { x: number; y: number } {
  const p = pinPositions(i, def).find((q) => q.name === name)!;
  return { x: p.x, y: p.y };
}

describe('pinPositions：元件翻转后的引脚位置', () => {
  test('没有 flip 字段：所有真实元件的引脚坐标都和旧算法（inst.x + pin.x）一致', () => {
    for (const def of Object.values(PART_DEFS)) {
      const i = inst({ type: def.type });
      for (const p of pinPositions(i, def)) {
        const raw = def.pins.find((q) => q.name === p.name)!;
        expect([p.x, p.y], `${def.type}:${p.name}`).toEqual([i.x + raw.x, i.y + raw.y]);
      }
    }
  });

  test('不翻：引脚原位', () => {
    expect(posOf(synth, inst(), 'a')).toEqual({ x: 100, y: 210 });
    expect(posOf(synth, inst(), 'b')).toEqual({ x: 180, y: 230 });
    expect(posOf(synth, inst(), 'c')).toEqual({ x: 160, y: 240 });
  });

  test('左右翻转：x 镜像（x → 元件宽 - x），y 不动', () => {
    const i = inst({ flip: { h: true } });
    expect(posOf(synth, i, 'a')).toEqual({ x: 180, y: 210 });
    expect(posOf(synth, i, 'b')).toEqual({ x: 100, y: 230 });
    expect(posOf(synth, i, 'c')).toEqual({ x: 120, y: 240 });
  });

  test('上下翻转：y 镜像（y → 元件高 - y），x 不动', () => {
    const i = inst({ flip: { v: true } });
    expect(posOf(synth, i, 'a')).toEqual({ x: 100, y: 230 });
    expect(posOf(synth, i, 'b')).toEqual({ x: 180, y: 210 });
    expect(posOf(synth, i, 'c')).toEqual({ x: 160, y: 200 });
  });

  test('两个都翻：x、y 都镜像', () => {
    const i = inst({ flip: { h: true, v: true } });
    expect(posOf(synth, i, 'a')).toEqual({ x: 180, y: 230 });
    expect(posOf(synth, i, 'b')).toEqual({ x: 100, y: 210 });
    expect(posOf(synth, i, 'c')).toEqual({ x: 120, y: 200 });
  });

  test('真实的电阻：左右翻后 a、b 两脚对调位置（坐标层面）', () => {
    const r = inst({ type: 'resistor', flip: { h: true } });
    expect(posOf(PART_DEFS['resistor'], r, 'a')).toEqual({ x: 180, y: 220 });
    expect(posOf(PART_DEFS['resistor'], r, 'b')).toEqual({ x: 100, y: 220 });
  });
});

describe('toggleFlip：翻两次等于没翻', () => {
  test('左右翻两次 → flip 字段消失，引脚回到原位', () => {
    const once = toggleFlip(inst(), 'h');
    expect(once.flip).toEqual({ h: true });
    const twice = toggleFlip(once, 'h');
    expect(twice.flip).toBeUndefined();
    expect(posOf(synth, twice, 'b')).toEqual(posOf(synth, inst(), 'b'));
  });

  test('上下翻两次同理；左右翻一次 + 上下翻一次 = 两个都翻', () => {
    const vv = toggleFlip(toggleFlip(inst(), 'v'), 'v');
    expect(vv.flip).toBeUndefined();
    const hv = toggleFlip(toggleFlip(inst(), 'h'), 'v');
    expect(hv.flip).toEqual({ h: true, v: true });
  });

  test('原来就翻着的元件再翻另一个轴，不影响已翻的轴', () => {
    const i = toggleFlip(inst({ flip: { h: true } }), 'v');
    expect(i.flip).toEqual({ h: true, v: true });
    expect(posOf(synth, i, 'c')).toEqual({ x: 120, y: 200 });
  });
});

describe('flipSvgMarkup：图形镜像、文字不反写', () => {
  const svg = '<line x1="0" y1="20" x2="80" y2="20" stroke="#333"/>' + '<text x="20" y="10" font-size="8" fill="#555" text-anchor="start">a</text>';

  test('没翻转：原样返回（一个字节都不动）', () => {
    expect(flipSvgMarkup(svg, undefined, synth.size)).toBe(svg);
    expect(flipSvgMarkup(svg, {}, synth.size)).toBe(svg);
    expect(flipSvgMarkup(svg, { h: false, v: false }, synth.size)).toBe(svg);
  });

  test('左右翻转：整体包镜像组，文字补反镜像 transform 且 start/end 对调（x 属性本身不动）', () => {
    const out = flipSvgMarkup(svg, { h: true }, synth.size);
    expect(out).toContain('<g transform="translate(80 0) scale(-1 1)">');
    expect(out).toContain('transform="translate(40 0) scale(-1 1)"');
    expect(out).toContain('text-anchor="end"');
    expect(out).not.toContain('text-anchor="start"');
    expect(out).toContain('<text transform="translate(40 0) scale(-1 1)" x="20" y="10"');
    // 直线没有文字属性，原样保留
    expect(out).toContain('<line x1="0" y1="20" x2="80" y2="20"');
  });

  test('上下翻转：镜像组换成竖直方向，anchor 不动', () => {
    const out = flipSvgMarkup(svg, { v: true }, synth.size);
    expect(out).toContain('<g transform="translate(0 40) scale(1 -1)">');
    expect(out).toContain('transform="translate(0 20) scale(1 -1)"');
    expect(out).toContain('text-anchor="start"');
  });

  test('两个都翻：双重镜像组，文字落到镜像位置且字面不转', () => {
    const out = flipSvgMarkup(svg, { h: true, v: true }, synth.size);
    expect(out).toContain('<g transform="translate(80 40) scale(-1 -1)">');
    expect(out).toContain('transform="translate(40 0) scale(-1 1) translate(0 20) scale(1 -1)"');
  });

  test('已有 transform 的文字（单片机竖排铭牌那种 rotate）在原 transform 前面补反镜像', () => {
    const withRotate = '<text x="40" y="20" font-size="13" text-anchor="middle" transform="rotate(90 40 20)">NAME</text>';
    const out = flipSvgMarkup(withRotate, { h: true }, synth.size);
    expect(out).toContain('transform="translate(80 0) scale(-1 1) rotate(90 40 20)"');
  });

  test('end 锚的文字翻过来变 start 锚', () => {
    const out = flipSvgMarkup('<text x="70" y="10" text-anchor="end">b</text>', { h: true }, synth.size);
    expect(out).toContain('text-anchor="start"');
  });

  test('全部真实元件的静态外观都能翻转：每个 <text> 都补上了反镜像 transform（文字不反写的兜底检查）', () => {
    for (const def of Object.values(PART_DEFS)) {
      const inst: PartInst = { id: 'x', type: def.type, x: 0, y: 0, props: { ...def.defaultProps } };
      const out = flipSvgMarkup(def.svg(inst), { h: true }, def.size);
      expect(out.startsWith('<g transform="translate'), `${def.type} 没包镜像组`).toBe(true);
      const tags = out.match(/<text\b[^>]*>/g) ?? [];
      const missing = tags.filter((t) => !/transform="/.test(t));
      expect(missing, `${def.type} 有没补 transform 的文字：${missing.join(' | ')}`).toEqual([]);
    }
  });
});

describe('flipHitAreas：可点热区跟着镜像', () => {
  const areas = [{ control: 'press', x: 10, y: 6, w: 20, h: 8, action: 'press' as const }];

  test('没翻转：原样返回', () => {
    expect(flipHitAreas(areas, undefined, synth.size)).toBe(areas);
  });

  test('左右翻转：x → 宽 - x - 区域宽', () => {
    expect(flipHitAreas(areas, { h: true }, synth.size)[0].x).toBe(50);
  });

  test('上下翻转：y → 高 - y - 区域高', () => {
    expect(flipHitAreas(areas, { v: true }, synth.size)[0].y).toBe(26);
  });

  test('两个都翻', () => {
    const r = flipHitAreas(areas, { h: true, v: true }, synth.size)[0];
    expect([r.x, r.y]).toEqual([50, 26]);
  });
});

// ───────────────────────── 阶段二：导线拐点（via）编辑 ─────────────────────────

/** 自动走线的 Z 形折线：竖 - 横 - 竖（和 wirePoints 对 |dy|>|dx| 的走法一致） */
const zPts: Pt[] = wirePoints(100, 100, 300, 340);
// [[100,100],[100,220],[300,220],[300,340]]

describe('snapGrid：拐点吸附 10 的网格', () => {
  test('四舍五入到最近的 10', () => {
    expect([snapGrid(13), snapGrid(16), snapGrid(15), snapGrid(-13), snapGrid(0)]).toEqual([10, 20, 20, -10, 0]);
  });
});

describe('materializeVia / nearestSegment / segmentShiftable', () => {
  test('物化：自动线的中间点照抄成拐点（首尾引脚点不在里面）', () => {
    expect(materializeVia(zPts)).toEqual([
      [100, 220],
      [300, 220],
    ]);
    expect(materializeVia([[0, 0], [50, 0]])).toEqual([]);
  });

  test('最近段：中段上的点命中第 1 段、距离 0；离线的点给出距离', () => {
    expect(nearestSegment(zPts, 200, 220)).toEqual({ index: 1, dist: 0 });
    expect(nearestSegment(zPts, 100, 150)?.index).toBe(0);
    expect(nearestSegment(zPts, 200, 230)?.dist).toBe(10);
    expect(nearestSegment([], 0, 0)).toBeNull();
  });

  test('能平移的段：只有“两头都不碰引脚”的横 / 竖段', () => {
    expect(segmentShiftable(zPts, 0)).toBe(false); // 首段焊在引脚 a 上
    expect(segmentShiftable(zPts, 1)).toBe(true); // 中段
    expect(segmentShiftable(zPts, 2)).toBe(false); // 末段焊在引脚 b 上
    expect(segmentShiftable([[0, 0], [50, 0]], 0)).toBe(false); // 直线只有首末段
    expect(segmentShiftable(zPts, 5)).toBe(false);
  });
});

describe('insertViaAt：双击插拐点', () => {
  test('在直线上插一个点：拐点落在点击处，线形状不变但多出一个可拖的手柄', () => {
    const via = insertViaAt([[0, 0], [200, 0]], 0, [100, 0]);
    expect(via).toEqual([[100, 0]]);
    expect(wireRoute({ id: 't', via }, { x: 0, y: 0 }, { x: 200, y: 0 })).toEqual([[0, 0], [100, 0], [200, 0]]);
  });

  test('在 Z 形线的中段插：拐点插在段的中间位置', () => {
    const via = insertViaAt(zPts, 1, [200, 220]);
    expect(via).toEqual([
      [100, 220],
      [200, 220],
      [300, 220],
    ]);
  });

  test('在末段（贴引脚的那段）插：拐点加在最后', () => {
    const via = insertViaAt(zPts, 2, [300, 280]);
    expect(via).toEqual([
      [100, 220],
      [300, 220],
      [300, 280],
    ]);
  });
});

describe('shiftViaSegment：拖中段整段平移', () => {
  test('Z 形线的中段（横段）往下挪 20：补两个拐点，整条线仍然横平竖直', () => {
    const via = shiftViaSegment(zPts, 1, 20);
    const full = wireRoute({ id: 't', via }, { x: 100, y: 100 }, { x: 300, y: 340 });
    // 每一段都是横的或竖的
    for (let i = 1; i < full.length; i++) {
      const axis = Math.abs(full[i][0] - full[i - 1][0]) < 0.5 || Math.abs(full[i][1] - full[i - 1][1]) < 0.5;
      expect(axis, `段 ${i}`).toBe(true);
    }
    expect(via).toEqual([
      [100, 220],
      [100, 240],
      [300, 240],
      [300, 220],
    ]);
  });

  test('平移后走一遍正交化整理：共线的多余拐点被清掉，得到干净的“挪过的 Z 形”', () => {
    const via = shiftViaSegment(zPts, 1, 20);
    const tidy = orthogonalizeVia(via, { x: 100, y: 100 }, { x: 300, y: 340 });
    expect(tidy).toEqual([
      [100, 240],
      [300, 240],
    ]);
  });
});

describe('orthogonalizeVia：拖完拐点把线整理回横平竖直', () => {
  test('斜着的拐点在“长的那一边”补直角拐点，两端引脚原样保留', () => {
    const tidy = orthogonalizeVia([[250, 250]], { x: 100, y: 100 }, { x: 300, y: 260 });
    const full = wireRoute({ id: 't', via: tidy }, { x: 100, y: 100 }, { x: 300, y: 260 });
    expect(full[0]).toEqual([100, 100]);
    expect(full[full.length - 1]).toEqual([300, 260]);
    for (let i = 1; i < full.length; i++) {
      const axis = Math.abs(full[i][0] - full[i - 1][0]) < 0.5 || Math.abs(full[i][1] - full[i - 1][1]) < 0.5;
      expect(axis, `段 ${i}`).toBe(true);
    }
  });

  test('本来就是横平竖直的拐点：整理完一个不多一个不少（例程手排的线不受影响）', () => {
    const via: Pt[] = [
      [300, 100],
      [300, 200],
    ];
    expect(orthogonalizeVia(via, { x: 100, y: 100 }, { x: 400, y: 200 })).toEqual(via);
  });

  test('拐点和引脚重合 / 前后重复：去掉后拐点空了就返回空数组（回自动走线）', () => {
    expect(orthogonalizeVia([[100, 100]], { x: 100, y: 100 }, { x: 300, y: 100 })).toEqual([]);
    expect(orthogonalizeVia([[150, 100], [150, 100]], { x: 100, y: 100 }, { x: 300, y: 100 })).toEqual([]);
  });

  test('共线的中间点被清掉（比如把拖回去的拐点收干净）', () => {
    const tidy = orthogonalizeVia(
      [
        [100, 200],
        [100, 150],
        [100, 180],
      ],
      { x: 100, y: 100 },
      { x: 300, y: 180 },
    );
    expect(tidy).toEqual([
      [100, 180],
    ]);
  });
});

describe('reanchorVia：挪元件后把首末拐点贴回引脚的延长线', () => {
  test('例程 fan 式（横着出去）：a 引脚往下挪 20，第一个拐点贴回新的横线，其余不动', () => {
    const via: Pt[] = [
      [300, 100],
      [300, 200],
    ];
    expect(reanchorVia(via, { x: 100, y: 120 }, { x: 400, y: 200 }, true, false)).toEqual([
      [300, 120],
      [300, 200],
    ]);
  });

  test('例程 matrix595 式（竖着出去）：a 引脚横着挪 6，第一个拐点贴回新的竖线', () => {
    const via: Pt[] = [
      [294, 380],
      [294, 108],
      [455, 108],
      [455, 400],
    ];
    // b 引脚在 (520,400)，别和最后一个拐点重合
    expect(reanchorVia(via, { x: 300, y: 400 }, { x: 520, y: 400 }, true, false)[0]).toEqual([300, 380]);
  });

  test('两头都挪过：首末各自贴回新的延长线；只有一头挪过时另一头的拐点原样保留', () => {
    const via: Pt[] = [
      [260, 140],
      [360, 200],
    ];
    const both = reanchorVia(via, { x: 200, y: 180 }, { x: 420, y: 240 }, true, true);
    expect(both).toEqual([
      [260, 180],
      [360, 240],
    ]);
    const one = reanchorVia(via, { x: 200, y: 180 }, { x: 420, y: 200 }, true, false);
    expect(one).toEqual([
      [260, 180],
      [360, 200],
    ]);
  });

  test('挪完以后首末拐点和引脚重合了：拐点清空，回自动走线', () => {
    expect(reanchorVia([[100, 100]], { x: 100, y: 100 }, { x: 300, y: 100 }, true, false)).toEqual([]);
  });

  test('两头都没挪：拐点原样返回（一个坐标都不改）', () => {
    const via: Pt[] = [[123, 45]];
    expect(reanchorVia(via, { x: 0, y: 0 }, { x: 9, y: 9 }, false, false)).toEqual(via);
  });
});

describe('mirrorVias：翻转元件时拐点跟着镜像', () => {
  test('关于元件外框中心左右镜像：pin 原来右边 100 的拐点，翻过来在 pin（新位置）左边 100', () => {
    // 元件原点 (100,200)、80×40：中心 (140,220)；pin a 局部 (0,10) → 画布 (100,210)，翻过后 (180,210)
    const mirrored = mirrorVias([[200, 210]], 140, 220, 'h');
    expect(mirrored).toEqual([[80, 210]]);
  });

  test('上下镜像只动 y', () => {
    expect(mirrorVias([[150, 210]], 140, 220, 'v')).toEqual([[150, 230]]);
  });
});

describe('wireRoute：预览与正式走线一致', () => {
  test('同一个 id 的折线每次算出来完全一样（拖线预览和松手后的正式线形状一致的基础）', () => {
    const a = { x: 100, y: 100 };
    const b = { x: 300, y: 260 };
    expect(wireRoute({ id: 'w1' }, a, b)).toEqual(wireRoute({ id: 'w1' }, a, b));
  });

  test('自动线（没拐点）按 id 的散列错开；给了拐点就照拐点走', () => {
    const a = { x: 100, y: 100 };
    const b = { x: 300, y: 260 };
    const auto = wireRoute({ id: 'w1' }, a, b);
    expect(auto[0]).toEqual([100, 100]);
    expect(auto[auto.length - 1]).toEqual([300, 260]);
    const manual = wireRoute({ id: 'w1', via: [[200, 200]] }, a, b);
    expect(manual).toEqual([
      [100, 100],
      [200, 200],
      [300, 260],
    ]);
  });
});

describe('翻转元件时线怎么改（rewireAfterFlip）—— 12-16 真窗口实测：竖着的灯左右翻，线绕到另一边去了', () => {
  // 用留底的旧流水灯电路（例程 2026-12-17 改照教材板接线了）：第一盏灯 p2 竖着，两个脚都在中轴线上；
  // w5 = 电源 → 电阻，w6 = 电阻 → 灯正极，w42 = 灯负极 → 单片机，三根都是手排拐点
  const circuit = legacyFlowLedCircuit();
  const ledId = 'p2';
  const wireOf = (id: string) => circuit.wires.find((w) => w.id === id)!;
  const flip = (axis: 'h' | 'v') => {
    const after = circuit.parts.map((p) => (p.id === ledId ? toggleFlip(p, axis) : p));
    return { after, wires: rewireAfterFlip(circuit.parts, after, circuit.wires, new Set([ledId]), axis) };
  };
  /** 这根线实际经过的点（端点按翻之后的引脚位置算） */
  const route = (w: Wire, parts: PartInst[]): Array<[number, number]> => {
    const at = (r: PinRef) => {
      const inst = parts.find((p) => p.id === r.part)!;
      return pinPosition(inst, PART_DEFS[inst.type], r.pin)!;
    };
    return wireRoute(w, at(w.a), at(w.b));
  };
  const isOrthogonal = (pts: Array<[number, number]>) => pts.every((p, i) => i === 0 || p[0] === pts[i - 1][0] || p[1] === pts[i - 1][1]);
  const orig6 = wireOf('w6').via;
  const orig42 = wireOf('w42').via;

  test('左右翻：两个脚原地不动，接在灯上的线一根都不动', () => {
    const { wires } = flip('h');
    expect(wires.length).toBe(circuit.wires.length);
    expect(wires.every((w, i) => w === circuit.wires[i])).toBe(true);
  });

  test('上下翻：两个脚对调，线跟着走到新脚上，而且每一段都还是横平竖直', () => {
    const { after, wires } = flip('v');
    const w6 = wires.find((w) => w.id === 'w6')!;
    const w42 = wires.find((w) => w.id === 'w42')!;
    // 正极挪到了下面（y 从 96 变 160）：电阻过来的那根线从灯左边下去、绕到灯下面那一行（170），再往上落进引脚——不出斜线，也不从灯身上穿过去
    expect(w6.via).toEqual([
      [140, 170],
      [170, 170],
    ]);
    // 负极挪到了上面：前两个拐点跟着灯镜像，接到单片机那头（没翻）多补一个直角，不出斜线
    expect(w42.via?.slice(0, 2)).toEqual([
      [199, 96],
      [199, 136],
    ]);
    for (const w of [w6, w42]) {
      const pts = route(w, after);
      expect(isOrthogonal(pts)).toBe(true);
    }
    // 线头确实落在翻之后的脚上
    const a = pinPosition(after.find((p) => p.id === ledId)!, PART_DEFS.led, 'a')!;
    const k = pinPosition(after.find((p) => p.id === ledId)!, PART_DEFS.led, 'k')!;
    expect(a.y).toBe(160);
    expect(k.y).toBe(96);
    const r6 = route(w6, after);
    const r42 = route(w42, after);
    expect(r6[r6.length - 1]).toEqual([170, 160]);
    expect(r42[0]).toEqual([170, 96]);
    // 电源 → 电阻那根线（w5）：两头都没翻，原样不动
    expect(wires.find((w) => w.id === 'w5')).toBe(circuit.wires.find((w) => w.id === 'w5'));
    // 别的线不动
    expect(wires.filter((w) => w !== w6 && w !== w42)).toEqual(circuit.wires.filter((w) => w.id !== 'w6' && w.id !== 'w42'));
  });

  test('同一个轴来回翻两次：线和翻之前一模一样', () => {
    for (const axis of ['h', 'v'] as const) {
      const once = flip(axis);
      const twice = rewireAfterFlip(once.after, circuit.parts, once.wires, new Set([ledId]), axis);
      expect(twice.find((w) => w.id === 'w6')!.via).toEqual(orig6);
      expect(twice.find((w) => w.id === 'w42')!.via).toEqual(orig42);
    }
  });
});
