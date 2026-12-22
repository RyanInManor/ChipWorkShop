/**
 * Q29（例程整备）的测试：
 *  1. 斜段守卫：每个内置例程的每根导线，每一段都必须横平竖直（容差 0.5，口径同 circuitUtil.ts 的 axisOf）。
 *     例程的手排拐点写在源码里，坐标写错一个数线就是斜的——2026-12-18 探针量出 15 个例程里有 4 根斜线
 *     （串口 w6、舵机 w7、直流电机 w15、拨码 w63，出处 work\Q\q02-wiring\summary.md），修完加这条守卫，
 *     以后谁再把拐点写歪当场报。自动走线（没有 via 的线）走 wireRoute 算出的 Z 形，也一并查。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import type { Example } from '../src/examples';
import { pinPosition, wireRoute } from '../src/circuitUtil';
import { JUNCTION_TYPE, PART_DEFS, junctionDef } from '@sncc/circuit';

const TOL = 0.5;

describe('例程导线横平竖直（斜段守卫）', () => {
  for (const ex of EXAMPLES) {
    test(`${ex.id}：每根导线的每一段都水平或竖直（容差 ${TOL}）`, () => {
      const doc = ex.project.circuit;
      const pinOf = (partId: string, pin: string): { x: number; y: number } => {
        const inst = doc.parts.find((p) => p.id === partId);
        if (!inst) throw new Error(`${ex.id}：找不到元件 ${partId}`);
        const def = inst.type === JUNCTION_TYPE ? junctionDef : PART_DEFS[inst.type];
        const pos = pinPosition(inst, def, pin);
        if (!pos) throw new Error(`${ex.id}：元件 ${inst.label ?? inst.type} 上没有引脚 ${pin}`);
        return pos;
      };
      const slanted: string[] = [];
      for (const w of doc.wires) {
        const pts = wireRoute(w, pinOf(w.a.part, w.a.pin), pinOf(w.b.part, w.b.pin));
        for (let i = 1; i < pts.length; i++) {
          const [x1, y1] = pts[i - 1];
          const [x2, y2] = pts[i];
          const dx = Math.abs(x2 - x1);
          const dy = Math.abs(y2 - y1);
          if (dx >= TOL && dy >= TOL) {
            slanted.push(`${w.id} ${w.a.pin}→${w.b.pin} 第 ${i} 段 (${x1},${y1})→(${x2},${y2})：dx=${dx} dy=${dy}`);
          }
        }
      }
      expect(slanted, `${ex.id} 有斜段`).toEqual([]);
    });
  }
});

// ───────────────────────── offboard / boardPrep 标注（Q22 主会话加的字段，界面的烧录 / 例程下拉框用） ─────────────────────────

describe('例程的 offboard / boardPrep 标注', () => {
  const byId = (id: string): Example | undefined => EXAMPLES.find((e) => e.id === id);

  test('offboard：6 个外接例程标了 true（元件不在基础板上，烧真板要外接）', () => {
    for (const id of ['servo', 'stepper', 'lcd1602', 'matrix595', 'dcmotor', 'dip-flow']) {
      expect(byId(id)?.offboard, `${id} 应标 offboard`).toBe(true);
    }
  });

  test('offboard：板载例程（含新加的台阶例程）不标', () => {
    for (const id of [
      'flow-led', 'key-led', 'seg1-static', 'timer-poll', 'timer-blink', 'ext-int', 'key-debounce',
      'uart', 'buzzer', 'seg4-count', 'keypad', 'dotmatrix',
    ]) {
      expect(byId(id)?.offboard, `${id} 板载，不该标 offboard`).toBeUndefined();
    }
  });

  test('boardPrep：灯的例程拨 ON，数码管 / 点阵例程拨 OFF，蜂鸣器插 J2', () => {
    for (const id of ['flow-led', 'key-led', 'timer-poll', 'timer-blink', 'ext-int', 'key-debounce']) {
      expect(byId(id)?.boardPrep, `${id}`).toBe('板上拨码开关 SW1 全部拨到 ON');
    }
    for (const id of ['seg1-static', 'seg4-count', 'keypad']) {
      expect(byId(id)?.boardPrep, `${id}`).toBe('板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。');
    }
    expect(byId('dotmatrix')?.boardPrep).toBe('板上拨码开关 SW1 全部拨到 OFF，不然灯和点阵分电流，两边都变暗。');
    expect(byId('buzzer')?.boardPrep).toBe('跳线帽 J2 要插着');
  });

  test('boardPrep：不用准备的例程（串口板载、外接件）不写', () => {
    for (const id of ['uart', 'servo', 'stepper', 'lcd1602', 'matrix595', 'dcmotor', 'dip-flow']) {
      expect(byId(id)?.boardPrep, `${id} 不该写 boardPrep`).toBeUndefined();
    }
  });

  test('台阶例程在清单里的位置（难度序）：一位数码管、定时器查询垫在按键和定时器中断之间，按键消抖在外部中断之后', () => {
    const ids = EXAMPLES.map((e) => e.id);
    expect(ids.indexOf('seg1-static'), '一位数码管在按键控制 LED 之后').toBeGreaterThan(ids.indexOf('key-led'));
    expect(ids.indexOf('timer-poll'), '定时器查询紧跟一位数码管').toBe(ids.indexOf('seg1-static') + 1);
    expect(ids.indexOf('timer-blink'), '定时器中断紧跟定时器查询（查询是它的垫脚石）').toBe(ids.indexOf('timer-poll') + 1);
    expect(ids.indexOf('key-debounce'), '按键消抖在外部中断之后（同一件事的主循环写法）').toBe(ids.indexOf('ext-int') + 1);
    expect(ids.indexOf('uart'), '串口在按键消抖之后').toBe(ids.indexOf('key-debounce') + 1);
  });
});
