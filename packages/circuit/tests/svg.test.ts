/**
 * SVG 外观合法性：标签配对、引脚端点落在定义坐标上、id 规范、svgState 也不炸。
 */
import { describe, expect, it } from 'vitest';
import { PART_DEFS, listParts, type PartDef, type PartInst } from '../src/index';
import { EXTRA_PARTS } from '../src/parts/extra';

const TAG_RE = /<(\/?)([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
const VOID_TAGS = new Set(['circle', 'ellipse', 'line', 'path', 'polygon', 'polyline', 'rect', 'use', 'stop', 'br', 'hr']);

/** 粗查标签配对 */
function checkBalanced(svg: string, what: string): void {
  const stack: string[] = [];
  let m: RegExpExecArray | null;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(svg)) !== null) {
    const [, close, tag] = m;
    if (VOID_TAGS.has(tag.toLowerCase())) continue;
    const selfClosed = m[3]?.trimEnd().endsWith('/') ?? false;
    if (selfClosed) continue;
    if (close) {
      const top = stack.pop();
      expect(top, `${what}: </${tag}> 关闭的是 <${top ?? '???'}>`).toBe(tag);
    } else {
      stack.push(tag);
    }
  }
  expect(stack, `${what}: 没关干净的标签 ${stack.join(',')}`).toEqual([]);
}

function inst(def: PartDef, props?: Record<string, string | number | boolean>): PartInst {
  return { id: 't1', type: def.type, x: 0, y: 0, props: { ...def.defaultProps, ...props } };
}

describe('SVG 定义', () => {
  it('元件库：内置 23 种 + 插座里的元件都在，listParts 顺序稳定且每种都有定义', () => {
    const list = listParts();
    // 内置 23 种 + 插座（parts/extra，多人并行加芯片）里现在的元件数
    const total = 23 + EXTRA_PARTS.length;
    expect(list.length).toBe(total);
    expect(Object.keys(PART_DEFS).length).toBe(total);
    expect(new Set(list.map((d) => d.type)).size).toBe(total);
    // 必备元件
    for (const t of ['stc89c52rc', 'vcc', 'gnd', 'resistor', 'led', 'sevenseg4', 'lcd1602', 'matrix8x8', 'button', 'keypad4x4', 'hc595', 'uart']) {
      expect(PART_DEFS[t], t).toBeDefined();
    }
  });

  it('每个元件的静态 SVG：标签配对 + 引脚端点都有落点', () => {
    for (const def of listParts()) {
      const svg = def.svg(inst(def));
      checkBalanced(svg, `${def.type}.svg`);
      for (const pin of def.pins) {
        const hit =
          svg.includes(`cx="${pin.x}" cy="${pin.y}"`) ||
          svg.includes(`x="${pin.x}" y="${pin.y}"`);
        expect(hit, `${def.type}: 引脚 ${pin.name} (${pin.x},${pin.y}) 在 svg 里没有画落点`).toBe(true);
      }
    }
  });

  it('带运行态的元件：svgState 输出也合法（不过期、不炸）', () => {
    const samples: Record<string, unknown> = {
      led: { on: true, current: 6, burnt: false },
      sevenseg1: { segments: [true, false, true, false, true, false, true, false] },
      sevenseg4: { segments: [true, false, true, false, true, false, true, false], digits: [true, false, false, false], digitSegments: [[true, false, true, false, true, false, true, false], [false, false, false, false, false, false, false, false], [false, false, false, false, false, false, false, false], [false, false, false, false, false, false, false, false]] },
      lcd1602: { lines: ['HI', '                '], cursorVisible: true, cursorBlink: false, cursorRow: 0, cursorCol: 2, blank: false, powered: true },
      matrix8x8: { rows: [0x80, 0x18, 0, 0, 0, 0, 0, 0] },
      button: { closed: true },
      sw3: { pos: 1 },
      dip4: { positions: [true, false, true, false] },
      keypad4x4: { pressed: ['5'] },
      buzzer_active: { on: true, frequency: 2700 },
      buzzer_passive: { on: true, frequency: 2000 },
      dcmotor: { speed: 0.9, angle: 37.5 },
      servo: { angle: 90, targetAngle: 90 },
      stepper28byj48: { angle: 12.5 },
      hc595: { outputs: [true, false, true, false, true, false, true, false] },
      pot: { ratio: 0.3 },
    };
    for (const def of listParts()) {
      if (!def.svgState) continue;
      const state = samples[def.type] ?? {};
      const svg = def.svgState(inst(def), state);
      expect(svg === undefined || typeof svg === 'string', `${def.type}.svgState 返回类型`).toBe(true);
      if (typeof svg === 'string' && svg.length > 0) {
        checkBalanced(svg, `${def.type}.svgState`);
      }
    }
  });

  it('id 规范：要么不用 id，要么带类型前缀；各类型前缀互不相同', () => {
    const prefixes = new Map<string, string>();
    for (const def of listParts()) {
      const svg = def.svg(inst(def));
      const ids = [...svg.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
      for (const id of ids) {
        expect(id.startsWith(`${def.type}-`), `${def.type} 的 id "${id}" 没带类型前缀`).toBe(true);
      }
      if (ids.length > 0) {
        prefixes.set(def.type, ids[0].split('-')[0]);
      }
    }
    expect(new Set(prefixes.values()).size).toBe(prefixes.size);
  });

  it('画布配色：线用深色 #333', () => {
    for (const def of listParts()) {
      expect(def.svg(inst(def)).includes('#333'), `${def.type} 没用 #333 描线`).toBe(true);
    }
  });

  it('可点区域：action 和 control 合法，keypad 用 key:<键名>', () => {
    for (const def of listParts()) {
      if (!def.hitAreas) continue;
      const areas = def.hitAreas(inst(def), {});
      for (const a of areas) {
        expect(['press', 'toggle', 'drag']).toContain(a.action);
        expect(a.w).toBeGreaterThan(0);
        expect(a.h).toBeGreaterThan(0);
      }
      if (def.type === 'keypad4x4') {
        expect(areas.length).toBe(16);
        expect(areas.every((a) => a.control.startsWith('key:'))).toBe(true);
      }
      if (def.type === 'dip4') {
        expect(areas.map((a) => a.control)).toEqual(['bit:0', 'bit:1', 'bit:2', 'bit:3']);
      }
    }
  });

  it('引脚名符合三方约定（抽查关键元件）', () => {
    const names = (t: string) => PART_DEFS[t].pins.map((p) => p.name);
    expect(names('vcc')).toEqual(['vcc']);
    expect(names('gnd')).toEqual(['gnd']);
    expect(names('resistor')).toEqual(['a', 'b']);
    expect(names('pot')).toEqual(['a', 'w', 'b']);
    expect(names('led')).toEqual(['a', 'k']);
    expect(names('npn')).toEqual(['b', 'c', 'e']);
    expect(names('sevenseg1')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'com']);
    expect(names('sevenseg4')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'd1', 'd2', 'd3', 'd4']);
    expect(names('lcd1602')).toEqual(['vss', 'vdd', 'v0', 'rs', 'rw', 'e', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'a', 'k']);
    expect(names('matrix8x8')).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
    expect(names('button')).toEqual(['1', '2', '3', '4']);
    expect(names('sw3')).toEqual(['1', '3', '2']);
    expect(names('dip4')).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(names('keypad4x4')).toEqual(['r1', 'r2', 'r3', 'r4', 'c1', 'c2', 'c3', 'c4']);
    expect(names('buzzer_active')).toEqual(['+', '-']);
    expect(names('dcmotor')).toEqual(['+', '-']);
    expect(names('servo')).toEqual(['signal', 'vcc', 'gnd']);
    expect(names('stepper28byj48')).toEqual(['in1', 'in2', 'in3', 'in4', 'vcc', 'gnd']);
    expect(names('hc595')).toEqual(['ds', 'shcp', 'stcp', 'oe', 'mr', 'q7s', 'q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7']);
    expect(names('uart')).toEqual(['txd', 'rxd', 'gnd']);
    // MCU：32 个口线 + 6 个电源脚
    const mcu = names('stc89c52rc');
    expect(mcu.length).toBe(38);
    for (const p of [0, 1, 2, 3]) {
      for (let b = 0; b < 8; b++) expect(mcu).toContain(`P${p}${b}`);
    }
    for (const p of ['VCC', 'GND', 'EA', 'RST', 'XTAL1', 'XTAL2']) expect(mcu).toContain(p);
  });

  it('参数定义：默认值齐全', () => {
    expect(PART_DEFS.resistor.defaultProps.resistance).toBe(470);
    expect(PART_DEFS.pot.defaultProps.resistance).toBe(10000);
    expect(PART_DEFS.stc89c52rc.defaultProps).toMatchObject({ showPower: false });
    expect(PART_DEFS.sevenseg4.defaultProps.common).toBe('cathode');
    expect(PART_DEFS.matrix8x8.defaultProps.common).toBe('row-anode');
    expect(PART_DEFS.buzzer_active.defaultProps).toMatchObject({ frequency: 2700, minVoltage: 3 });
    expect(PART_DEFS.uart.defaultProps).toMatchObject({ defaultBaud: 9600, autoBaud: true });
    expect(PART_DEFS.servo.defaultProps).toMatchObject({ minPulseUs: 500, maxPulseUs: 2500 });
    expect(PART_DEFS.dcmotor.defaultProps).toMatchObject({ ratedVoltage: 5, resistance: 10 });
    expect(PART_DEFS.npn.defaultProps.beta).toBe(100);
  });
});
