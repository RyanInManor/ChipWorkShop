/**
 * 元件旋转（每步 90°）的单元测试。
 * 全部走 circuitUtil / actions 的纯逻辑，不引 React、不碰真实画布（和 circuit-edit.test.ts 同一风格）。
 *  - 约定：PartInst.rot = 顺时针转了几个 90°；先在原外框里按 flip 镜像，再绕外框中心转
 *  - 引脚位置：4 个角度 × 4 种翻转，用「绕元件中心刚性转 rot·90°」这个独立算法逐个对账，
 *    再配一张手工算好的坐标表把实现钉死
 *  - partSize：90° / 270° 宽高对调
 *  - rotateInst：中心原地不动、转 4 次回到原样、转回 0 时字段去掉（存盘干净）
 *  - partMarkup：图形整体转过去、每个 <text> 都带反向旋转且顺序正确（镜像的反变换在前）、文字不倒
 *  - mapHitAreas：热区先镜像再旋转，落在新的占位框里
 *  - rewireAfterRotate：拐点跟着转、横平竖直、脚没挪的线不动、没拐点的线不动
 *  - rotateParts（actions）：走 applyCircuit 进撤销历史，撤销提示说「旋转元件」
 *  - 旧项目文件（没有 rot 字段）读进来一切照旧
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PART_DEFS, type CircuitDoc, type HitArea, type PartDef, type PartInst, type Wire } from '@sncc/circuit';
import { describeChange } from '../src/circuitHistory';
import {
  flipHitAreas,
  mapHitAreas,
  partMarkup,
  partSize,
  pinPosition,
  pinPositions,
  rotateInst,
  rotateVias,
  rewireAfterRotate,
  wireRoute,
} from '../src/circuitUtil';

/** 假的 api 层（actions.ts 顶层引了它；单元测试不碰本机服务） */
const apiMock = vi.hoisted(() => ({
  compileSource: vi.fn(),
  fetchPorts: vi.fn(() => Promise.resolve({ ports: [] })),
  fetchFlashJobs: vi.fn(() => Promise.resolve([])),
  getFlashJob: vi.fn(),
  startFlash: vi.fn(),
  cancelFlash: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/api', () => apiMock);

import { parseProjectContent, rotateParts, undoCircuit } from '../src/actions';
import { appStore } from '../src/store';

/** 引脚不对称的假元件（对称元件转完看不出差别，测不出错） */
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

/** 带一颗正中心引脚的假元件（转 180° 时中心脚原地不动，用来测「脚没挪的线不动」）。
 *  rewireAfterRotate 查定义走 PART_DEFS，所以测之前先临时注册进来，测完删掉 */
const synth2: PartDef = {
  ...synth,
  type: 'synth2',
  pins: [
    { name: 'a', x: 0, y: 10, kind: 'passive', label: 'a' },
    { name: 'm', x: 40, y: 20, kind: 'passive', label: 'm' },
  ],
};

const inst = (over: Partial<PartInst> = {}): PartInst => ({ id: 'p1', type: 'synth', x: 100, y: 200, ...over });

function posOf(def: PartDef, i: PartInst, name: string): { x: number; y: number } {
  const p = pinPositions(i, def).find((q) => q.name === name)!;
  return { x: p.x, y: p.y };
}

/** 绕点每步顺时针转 90°：坐标层面 (dx,dy) → (-dy,dx)。和实现的 rotateLocal 不是同一条路 */
function rotPt(c: { x: number; y: number }, p: { x: number; y: number }, k: number): { x: number; y: number } {
  let { x, y } = p;
  for (let i = 0; i < k; i++) {
    const dx = x - c.x;
    const dy = y - c.y;
    [x, y] = [c.x - dy, c.y + dx];
  }
  return { x, y };
}

const FLIPS = [undefined, { h: true }, { v: true }, { h: true, v: true }] as PartInst['flip'][];

describe('pinPositions：旋转（可叠翻转）后的引脚位置', () => {
  test('没有 rot / flip：所有真实元件的引脚坐标都和旧算法（inst.x + pin.x）一致', () => {
    for (const def of Object.values(PART_DEFS)) {
      const i = inst({ type: def.type });
      for (const p of pinPositions(i, def)) {
        const raw = def.pins.find((q) => q.name === p.name)!;
        expect([p.x, p.y], `${def.type}:${p.name}`).toEqual([i.x + raw.x, i.y + raw.y]);
      }
    }
  });

  /** 手工算好的坐标表：synth 80×40、原始原点 (100,200)、中心 (140,220)。
   *  90°/270° 的原点被 rotateInst 挪到 (120,180)（占位 40×80），中心不动 */
  const table: Record<string, Record<string, Record<string, [number, number]>>> = {
    '1': {
      '∅': { a: [150, 180], b: [130, 260], c: [120, 240] },
      h: { a: [150, 260], b: [130, 180], c: [120, 200] },
      v: { a: [130, 180], b: [150, 260], c: [160, 240] },
      hv: { a: [130, 260], b: [150, 180], c: [160, 200] },
    },
    '2': {
      '∅': { a: [180, 230], b: [100, 210], c: [120, 200] },
      h: { a: [100, 230], b: [180, 210], c: [160, 200] },
      v: { a: [180, 210], b: [100, 230], c: [120, 240] },
      hv: { a: [100, 210], b: [180, 230], c: [160, 240] },
    },
    '3': {
      '∅': { a: [130, 260], b: [150, 180], c: [160, 200] },
      h: { a: [130, 180], b: [150, 260], c: [160, 240] },
      v: { a: [150, 260], b: [130, 180], c: [120, 200] },
      hv: { a: [150, 180], b: [130, 260], c: [120, 240] },
    },
  };
  const flipKeys: Record<string, PartInst['flip']> = { '∅': undefined, h: { h: true }, v: { v: true }, hv: { h: true, v: true } };

  for (const rot of ['1', '2', '3']) {
    for (const fk of Object.keys(flipKeys)) {
      test(`rot=${rot} flip=${fk}：三个引脚都落在手工算好的位置上`, () => {
        let i = inst({ flip: flipKeys[fk] });
        for (let k = 0; k < Number(rot); k++) i = rotateInst(i, synth, 1);
        for (const pin of ['a', 'b', 'c']) {
          expect(posOf(synth, i, pin), `pin ${pin}`).toEqual({ x: table[rot][fk][pin][0], y: table[rot][fk][pin][1] });
        }
      });
    }
  }

  test('独立对账（synth 全表）：引脚 = 「只翻转的位置」绕元件中心刚性转 rot·90°', () => {
    const c = { x: 100 + synth.size.w / 2, y: 200 + synth.size.h / 2 };
    for (const flip of FLIPS) {
      const base = inst({ flip }); // 不转的底
      const basePos = new Map(pinPositions(base, synth).map((p) => [p.name, { x: p.x, y: p.y }] as const));
      let i = base;
      for (let rot = 0; rot <= 3; rot++) {
        for (const p of pinPositions(i, synth)) {
          const want = rotPt(c, basePos.get(p.name)!, rot);
          expect([p.x, p.y], `rot=${rot} flip=${JSON.stringify(flip) ?? '∅'} pin=${p.name}`).toEqual([want.x, want.y]);
        }
        if (rot < 3) i = rotateInst(i, synth, 1);
      }
    }
  });

  test('独立对账（全部真实元件 × 4 角度 × 4 翻转）：和刚性旋转一致，且引脚都落在占位框里', () => {
    for (const def of Object.values(PART_DEFS)) {
      const c = { x: 100 + def.size.w / 2, y: 200 + def.size.h / 2 };
      for (const flip of FLIPS) {
        const base = inst({ type: def.type, flip });
        const basePos = new Map(pinPositions(base, def).map((p) => [p.name, { x: p.x, y: p.y }] as const));
        let i = base;
        for (let rot = 0; rot <= 3; rot++) {
          const ps = partSize(i, def);
          for (const p of pinPositions(i, def)) {
            const want = rotPt(c, basePos.get(p.name)!, rot);
            expect([p.x, p.y], `${def.type} rot=${rot} flip=${JSON.stringify(flip) ?? '∅'} pin=${p.name}`).toEqual([want.x, want.y]);
            expect(p.x >= i.x - 0.5 && p.x <= i.x + ps.w + 0.5, `${def.type} ${p.name} x 出了占位框`).toBe(true);
            expect(p.y >= i.y - 0.5 && p.y <= i.y + ps.h + 0.5, `${def.type} ${p.name} y 出了占位框`).toBe(true);
          }
          if (rot < 3) i = rotateInst(i, def, 1);
        }
      }
    }
  });
});

describe('partSize：旋转后的占位宽高', () => {
  test('不转 / 转 180°：和定义一样；转 90° / 270°：宽高对调', () => {
    expect(partSize(inst(), synth)).toEqual({ w: 80, h: 40 });
    expect(partSize(inst({ rot: 0 }), synth)).toEqual({ w: 80, h: 40 });
    expect(partSize(inst({ rot: 2 }), synth)).toEqual({ w: 80, h: 40 });
    expect(partSize(inst({ rot: 1 }), synth)).toEqual({ w: 40, h: 80 });
    expect(partSize(inst({ rot: 3 }), synth)).toEqual({ w: 40, h: 80 });
  });

  test('全部真实元件：rot=1 的占位宽高 = 定义宽高对调', () => {
    for (const def of Object.values(PART_DEFS)) {
      expect(partSize(inst({ type: def.type, rot: 1 }), def), def.type).toEqual({ w: def.size.h, h: def.size.w });
    }
  });
});

describe('rotateInst：转一步（中心不动、4 次回到原样、存盘干净）', () => {
  test('顺时针转一圈：原点 / rot 逐步对，占位宽高对调时原点挪半个差值', () => {
    let i = inst();
    i = rotateInst(i, synth, 1);
    expect([i.x, i.y, i.rot]).toEqual([120, 180, 1]); // 80×40 → 40×80：x + 20、y − 20
    i = rotateInst(i, synth, 1);
    expect([i.x, i.y, i.rot]).toEqual([100, 200, 2]); // 40×80 → 80×40：挪回来
    i = rotateInst(i, synth, 1);
    expect([i.x, i.y, i.rot]).toEqual([120, 180, 3]);
    i = rotateInst(i, synth, 1);
    expect([i.x, i.y]).toEqual([100, 200]);
    expect('rot' in i, '转回 0 时 rot 字段要去掉').toBe(false);
  });

  test('转 4 次和原来深浅一致（flip、label、props 都还在）', () => {
    const base = inst({ flip: { h: true }, label: 'R1', props: { resistance: 470 } });
    let i = base;
    for (let k = 0; k < 4; k++) i = rotateInst(i, synth, 1);
    expect(i).toEqual(base);
    expect('rot' in i).toBe(false);
  });

  test('逆时针：从 0 转到 3；一顺一逆等于没转', () => {
    const back = rotateInst(inst(), synth, -1);
    expect([back.x, back.y, back.rot]).toEqual([120, 180, 3]);
    expect(rotateInst(rotateInst(inst(), synth, 1), synth, -1)).toEqual(inst());
    expect(rotateInst(rotateInst(inst(), synth, -1), synth, 1)).toEqual(inst());
  });

  test('全部真实元件 × 全部起始角度 × 两个方向：元件中心原地不动', () => {
    for (const def of Object.values(PART_DEFS)) {
      for (let rot0 = 0; rot0 <= 3; rot0++) {
        let i = inst({ type: def.type });
        for (let k = 0; k < rot0; k++) i = rotateInst(i, def, 1);
        const before = partSize(i, def);
        const c0 = { x: i.x + before.w / 2, y: i.y + before.h / 2 };
        for (const dir of [1, -1] as const) {
          const next = rotateInst(i, def, dir);
          const after = partSize(next, def);
          expect([next.x + after.w / 2, next.y + after.h / 2], `${def.type} rot ${rot0} dir ${dir}`).toEqual([c0.x, c0.y]);
        }
      }
    }
  });

  test('转回 0 时 JSON 里没有 rot 字段（存盘干净）', () => {
    const text = JSON.stringify(rotateInst(inst({ rot: 1 }), synth, -1));
    expect(text).not.toContain('rot');
  });
});

describe('partMarkup：图形整体转、文字始终正着读', () => {
  const svg = '<line x1="0" y1="20" x2="80" y2="20" stroke="#333"/>' + '<text x="20" y="10" font-size="8" fill="#555" text-anchor="start">a</text>';

  test('没翻也没转：原样返回（一个字节都不动）', () => {
    expect(partMarkup(svg, inst(), synth)).toBe(svg);
    expect(partMarkup(svg, inst({ rot: 0 }), synth)).toBe(svg);
    expect(partMarkup(svg, inst({ flip: {} }), synth)).toBe(svg);
  });

  test('只转 90°：外层包旋转组，文字补绕自己锚点的 -90°（anchor 不动）', () => {
    const out = partMarkup(svg, inst({ rot: 1 }), synth);
    expect(out).toContain('<g transform="translate(40 0) rotate(90)">');
    expect(out).toContain('<text transform="rotate(-90 20 10)" x="20" y="10"');
    expect(out).toContain('text-anchor="start"');
    expect(out).toContain('<line x1="0" y1="20" x2="80" y2="20"');
  });

  test('转 180° / 270°：外层和文字的反向旋转都跟着换档', () => {
    expect(partMarkup(svg, inst({ rot: 2 }), synth)).toContain('<g transform="translate(80 40) rotate(180)">');
    expect(partMarkup(svg, inst({ rot: 2 }), synth)).toContain('<text transform="rotate(180 20 10)"');
    expect(partMarkup(svg, inst({ rot: 3 }), synth)).toContain('<g transform="translate(0 80) rotate(-90)">');
    expect(partMarkup(svg, inst({ rot: 3 }), synth)).toContain('<text transform="rotate(90 20 10)"');
  });

  test('翻转 + 旋转：文字的反变换顺序 = 先反镜像、再反旋转（顺序反了文字会倒）', () => {
    const out = partMarkup(svg, inst({ rot: 1, flip: { h: true } }), synth);
    expect(out).toContain('<g transform="translate(40 0) rotate(90) translate(80 0) scale(-1 1)">');
    expect(out).toContain('<text transform="translate(40 0) scale(-1 1) rotate(-90 20 10)" x="20" y="10"');
    expect(out).toContain('text-anchor="end"');
    expect(out).not.toContain('text-anchor="start"');
    // 上下翻 + 180°：文字 = 反镜像（竖直）+ 180° 反转
    const out2 = partMarkup(svg, inst({ rot: 2, flip: { v: true } }), synth);
    expect(out2).toContain('<g transform="translate(80 40) rotate(180) translate(0 40) scale(1 -1)">');
    expect(out2).toContain('<text transform="translate(0 20) scale(1 -1) rotate(180 20 10)"');
  });

  test('本来带 transform 的文字（单片机竖排铭牌那种 rotate）：反旋转加在最前面，原有 transform 原样跟在后面', () => {
    const withRotate = '<text x="40" y="20" font-size="13" text-anchor="middle" transform="rotate(90 40 20)">NAME</text>';
    const out = partMarkup(withRotate, inst({ rot: 1 }), synth);
    expect(out).toContain('transform="rotate(-90 40 20) rotate(90 40 20)"');
    const flipped = partMarkup(withRotate, inst({ rot: 1, flip: { h: true } }), synth);
    expect(flipped).toContain('transform="translate(80 0) scale(-1 1) rotate(-90 40 20) rotate(90 40 20)"');
  });

  test('全部真实元件 × rot 1/2/3 ×（不翻 / 左右翻）：每个 <text> 都补了反向旋转，镜像的反变换排在旋转前面', () => {
    for (const def of Object.values(PART_DEFS)) {
      const i = inst({ type: def.type, props: { ...def.defaultProps } });
      for (const rot of [1, 2, 3] as const) {
        for (const flip of [undefined, { h: true }] as PartInst['flip'][]) {
          const out = partMarkup(def.svg(i), { ...i, rot, flip }, def);
          expect(out.startsWith('<g transform="translate('), `${def.type} rot=${rot} 没包变换组`).toBe(true);
          const tags = out.match(/<text\b[^>]*>/g) ?? [];
          for (const t of tags) {
            expect(t, `${def.type} rot=${rot} 有文字没补 transform：${t}`).toMatch(/transform="/);
            if (flip?.h) {
              const atMirror = t.indexOf('scale(-1 1)');
              const atRot = t.indexOf('rotate(');
              expect(atMirror, `${def.type} 左右翻时文字该有反镜像`).toBeGreaterThanOrEqual(0);
              expect(atMirror < atRot, `${def.type} 反镜像要排在反旋转前面（否则文字倒）`).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe('mapHitAreas：可点热区先镜像、再旋转', () => {
  const areas: HitArea[] = [{ control: 'press', x: 10, y: 6, w: 20, h: 8, action: 'press' }];

  test('没翻没转：原样返回', () => {
    expect(mapHitAreas(areas, inst(), synth)).toBe(areas);
  });

  test('只翻转（rot=0）：和 flipHitAreas 一个结果', () => {
    const i = inst({ flip: { h: true } });
    expect(mapHitAreas(areas, i, synth)).toEqual(flipHitAreas(areas, { h: true }, synth.size));
  });

  test('转 90°：矩形跟着转进 40×80 的占位框（宽高对调）', () => {
    expect(mapHitAreas(areas, inst({ rot: 1 }), synth)[0]).toMatchObject({ x: 26, y: 10, w: 8, h: 20 });
  });

  test('转 270°、转 180°、镜像再转：位置都对', () => {
    expect(mapHitAreas(areas, inst({ rot: 3 }), synth)[0]).toMatchObject({ x: 6, y: 50, w: 8, h: 20 });
    expect(mapHitAreas(areas, inst({ rot: 2 }), synth)[0]).toMatchObject({ x: 50, y: 26, w: 20, h: 8 });
    expect(mapHitAreas(areas, inst({ rot: 1, flip: { h: true } }), synth)[0]).toMatchObject({ x: 26, y: 50, w: 8, h: 20 });
    expect(mapHitAreas(areas, inst({ rot: 2, flip: { v: true } }), synth)[0]).toMatchObject({ x: 50, y: 6, w: 20, h: 8 });
  });

  test('全部带热区的真实元件 × 4 角度 × 4 翻转：热区都落在占位框内', () => {
    for (const def of Object.values(PART_DEFS)) {
      if (!def.hitAreas) continue;
      for (const rot of [0, 1, 2, 3] as const) {
        for (const flip of FLIPS) {
          const i = inst({ type: def.type, rot: rot || undefined, flip });
          const ps = partSize(i, def);
          for (const a of mapHitAreas(def.hitAreas(i, undefined), i, def)) {
            expect(a.x >= 0 && a.x + a.w <= ps.w + 0.5, `${def.type} rot=${rot} 热区出了占位框`).toBe(true);
            expect(a.y >= 0 && a.y + a.h <= ps.h + 0.5, `${def.type} rot=${rot} 热区出了占位框`).toBe(true);
          }
        }
      }
    }
  });
});

describe('rotateVias：拐点绕元件中心转', () => {
  test('顺时针：引脚上方 60 的点转到引脚右边 60', () => {
    expect(rotateVias([[140, 160]], 140, 220, 1)).toEqual([[200, 220]]);
  });
  test('逆时针；一顺一逆回到原样', () => {
    expect(rotateVias([[140, 160]], 140, 220, -1)).toEqual([[80, 220]]);
    expect(rotateVias(rotateVias([[201, 157]], 140, 220, 1), 140, 220, -1)).toEqual([[201, 157]]);
  });
});

describe('rewireAfterRotate：旋转元件时带手排拐点的线怎么改', () => {
  // 场景：vcc (120,80) 引脚 (140,116)；电阻 (100,200) 引脚 a (100,220)、b (180,220)；
  // w1 = vcc → 电阻 a，手排「竖着下去 → 横着过去 → 竖着进」；w2 = vcc → 电阻 b（自动走线）；w3 和电阻无关
  const before: PartInst[] = [
    { id: 'v1', type: 'vcc', x: 120, y: 80, props: {} },
    { id: 'r1', type: 'resistor', x: 100, y: 200, props: { resistance: 470 } },
    { id: 'g1', type: 'gnd', x: 300, y: 80, props: {} },
  ];
  const w1: Wire = { id: 'w1', a: { part: 'v1', pin: 'vcc' }, b: { part: 'r1', pin: 'a' }, via: [[140, 160], [100, 160]] };
  const w2: Wire = { id: 'w2', a: { part: 'v1', pin: 'vcc' }, b: { part: 'r1', pin: 'b' } };
  const w3: Wire = { id: 'w3', a: { part: 'v1', pin: 'vcc' }, b: { part: 'g1', pin: 'gnd' }, via: [[140, 100], [320, 100]] };

  test('顺时针转 90°：拐点绕电阻中心跟着转，首尾挂回引脚的横 / 竖线上，整根线横平竖直', () => {
    const rotated = rotateInst(before[1], PART_DEFS['resistor'], 1);
    expect([rotated.x, rotated.y, rotated.rot]).toEqual([120, 180, 1]);
    const wires = rewireAfterRotate(before, [before[0], rotated, before[2]], [w1, w2, w3], new Set(['r1']), 1);
    // (140,160)→(200,220)、(100,160)→(200,180)，重挂后中段落直
    expect(wires.find((w) => w.id === 'w1')!.via).toEqual([[140, 220], [200, 220], [200, 180]]);
    // 线头落在转之后的引脚上，每段横平竖直
    const a = pinPosition(rotated, PART_DEFS['resistor'], 'a')!;
    const v = pinPosition(before[0], PART_DEFS['vcc'], 'vcc')!;
    expect([a.x, a.y]).toEqual([140, 180]);
    const pts = wireRoute(wires.find((w) => w.id === 'w1')!, v, a);
    expect(pts[0]).toEqual([140, 116]);
    expect(pts[pts.length - 1]).toEqual([140, 180]);
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1], `段 ${i} 出了斜线`).toBe(true);
    }
    // 没拐点的线、和旋转元件无关的线：原样不动
    expect(wires.find((w) => w.id === 'w2')).toBe(w2);
    expect(wires.find((w) => w.id === 'w3')).toBe(w3);
  });

  test('脚没挪位置的引脚（转 180° 时正中心的脚）：接在它上面的线一根都不动', () => {
    (PART_DEFS as Record<string, PartDef>).synth2 = synth2;
    try {
      const p: PartInst = { id: 's1', type: 'synth2', x: 100, y: 200, props: {} };
      const v: PartInst = { id: 'v9', type: 'vcc', x: 120, y: 80, props: {} };
      // rot 0 → 2（转 180°）：中心脚 m 原地不动；(140,220) 走线另一头在没动的 vcc 上
      const after: PartInst[] = [{ ...p, rot: 2 }, v];
      const wm: Wire = { id: 'wm', a: { part: 'v9', pin: 'vcc' }, b: { part: 's1', pin: 'm' }, via: [[140, 160], [120, 160]] };
      const wires = rewireAfterRotate([p, v], after, [wm], new Set(['s1']), 1);
      expect(wires[0]).toBe(wm);
    } finally {
      delete (PART_DEFS as Record<string, PartDef>).synth2;
    }
  });

  test('没选任何元件：原数组原样返回', () => {
    const arr = [w1];
    expect(rewireAfterRotate(before, before, arr, new Set<string>(), 1)).toBe(arr);
  });
});

// ───────────────────────── actions.rotateParts（撤销 / 重做、存盘） ─────────────────────────

const doc: CircuitDoc = {
  version: 1,
  parts: [
    { id: 'r1', type: 'resistor', x: 100, y: 200, props: { resistance: 470 } },
    { id: 'v1', type: 'vcc', x: 120, y: 80, props: {} },
  ],
  wires: [{ id: 'w1', a: { part: 'v1', pin: 'vcc' }, b: { part: 'r1', pin: 'a' }, via: [[140, 160], [100, 160]] }],
};

describe('rotateParts：走 applyCircuit，撤销提示说「旋转元件」', () => {
  beforeEach(() => {
    appStore.set({ project: { ...appStore.get().project, circuit: doc }, runState: 'empty', selected: [], selectedWire: null });
  });

  test('转一步：rot / 原点对、拐点跟着转、别的元件不动', () => {
    rotateParts(['r1'], 1);
    const circuit = appStore.get().project.circuit;
    const r1 = circuit.parts.find((p) => p.id === 'r1')!;
    expect([r1.x, r1.y, r1.rot]).toEqual([120, 180, 1]);
    expect(circuit.parts.find((p) => p.id === 'v1')).toBe(doc.parts[1]);
    expect(circuit.wires[0].via).toEqual([[140, 220], [200, 220], [200, 180]]);
    expect(JSON.stringify(circuit.parts[0])).toContain('"rot":1');
    expect(JSON.stringify(circuit.parts[1])).not.toContain('"rot"');
  });

  test('撤销：电路原样回来，提示条说「已撤销：旋转元件」（不是「移动元件」）', () => {
    rotateParts(['r1'], 1);
    expect(undoCircuit()).toBe(true);
    expect(appStore.get().project.circuit).toEqual(doc);
    expect(appStore.get().notice?.text).toBe('已撤销：旋转元件');
  });

  test('没选元件：电路一个字节都不动（也不多出一步空撤销）', () => {
    rotateParts([], 1);
    expect(appStore.get().project.circuit).toBe(doc);
  });

  test('元件类型不认识：跳过它，不崩', () => {
    const weird: CircuitDoc = { version: 1, parts: [{ id: 'x1', type: 'nonexistent', x: 0, y: 0 }], wires: [] };
    appStore.set({ project: { ...appStore.get().project, circuit: weird } });
    rotateParts(['x1'], 1);
    expect(appStore.get().project.circuit.parts[0]).toBe(weird.parts[0]);
  });
});

describe('describeChange：旋转要和移动分开说', () => {
  const p0: PartInst = { id: 'p1', type: 'resistor', x: 100, y: 200, props: {} };
  const empty: CircuitDoc = { version: 1, parts: [p0], wires: [] };

  test('rot 和 x / y 一起变（旋转就是这样的）：说「旋转元件」', () => {
    const after: CircuitDoc = { version: 1, parts: [{ ...p0, x: 120, y: 180, rot: 1 }], wires: [] };
    expect(describeChange(empty, after)).toBe('旋转元件');
  });
  test('rot 不变、只挪位置：说「移动元件」', () => {
    const after: CircuitDoc = { version: 1, parts: [{ ...p0, x: 140, y: 200 }], wires: [] };
    expect(describeChange(empty, after)).toBe('移动元件');
  });
  test('两个元件：说「旋转 2 个元件」', () => {
    const after: CircuitDoc = {
      version: 1,
      parts: [{ ...p0, rot: 1 }, { id: 'p2', type: 'led', x: 0, y: 0, rot: 2 }],
      wires: [],
    };
    expect(describeChange({ ...empty, parts: [p0, { id: 'p2', type: 'led', x: 0, y: 0 }] }, after)).toBe('旋转 2 个元件');
  });
});

describe('旧项目文件（没有 rot 字段）', () => {
  test('parseProjectContent：没写 rot 的元件照常读进来；写了 rot 的原样保留', () => {
    const text = JSON.stringify({
      sncc: '1',
      project: {
        name: '旧实验',
        source: 'void main() {}',
        circuit: {
          version: 1,
          parts: [
            { id: 'r1', type: 'resistor', x: 10, y: 20, props: {} },
            { id: 'r2', type: 'resistor', x: 50, y: 60, props: {}, rot: 1, flip: { h: true } },
          ],
          wires: [],
        },
        clockHz: 11059200,
        model: 'small',
      },
    });
    const r = parseProjectContent(text);
    if ('error' in r) throw new Error(r.error);
    const [p1, p2] = r.project.circuit.parts;
    expect('rot' in p1).toBe(false);
    expect([p1.x, p1.y]).toEqual([10, 20]);
    // 没写 rot 的元件：引脚坐标和旧算法一致
    for (const p of pinPositions(p1, PART_DEFS['resistor'])) {
      const raw = PART_DEFS['resistor'].pins.find((q) => q.name === p.name)!;
      expect([p.x, p.y]).toEqual([p1.x + raw.x, p1.y + raw.y]);
    }
    // 写了 rot / flip 的：字段原样带回来，引脚按新约定算
    expect([p2.rot, p2.flip]).toEqual([1, { h: true }]);
  });

  test('存盘文件再读回来：rot 转了几次照样转几次（4 次循环不变）', () => {
    let i = inst({ type: 'resistor' });
    for (let k = 0; k < 7; k++) i = rotateInst(i, PART_DEFS['resistor'], 1);
    expect(i.rot).toBe(3); // 7 ≡ 3 (mod 4)
    const round = JSON.parse(JSON.stringify(i)) as PartInst;
    expect(rotateInst(round, PART_DEFS['resistor'], 1).rot).toBeUndefined(); // 第 8 次回到 0、字段去掉
  });
});
