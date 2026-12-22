/**
 * Q51 F：电位器的可点区域只盖旋钮（2026-12-19，作者选的做法）。
 * 原来 hitAreas 是整个身位 80×64——运行态身上哪儿按下去都是调数值，元件永远挪不了。
 * 现在：热区 = 滑块轨道那一块（本体局部坐标 16,20 → 64,42，红色指示器就在这条轨道上滑），
 * 外壳没有热区（运行态按住外壳拖过死区 = 挪元件，走画布原来那套 body 拖动）。
 * 这里钉住：热区矩形的准确位置和大小、action 还是 drag、三只引脚都不在热区里、
 * 指示器的行程和轨道对齐（ratio 0 → x=16，ratio 1 → x=64，正好是轨道两条边）。
 */
import { describe, expect, it } from 'vitest';
import { PART_DEFS } from '../src/parts/registry';

const pot = PART_DEFS['pot'];
if (!pot) throw new Error('元件库里没有 pot');
const areas = pot.hitAreas!({ id: 'rp1', type: 'pot', x: 0, y: 0, rot: 0 } as never, { ratio: 0.5 });

describe('电位器热区 = 旋钮滑块轨道（Q51 F）', () => {
  it('只有一块、control 是 drag、action 还是 drag（拖动调数值的语义不变）', () => {
    expect(areas.length).toBe(1);
    expect(areas[0].control).toBe('drag');
    expect(areas[0].action).toBe('drag');
    expect(areas[0].label).toBeTruthy();
  });
  it('矩形就是滑块轨道：16,20 → 64,42（不再盖满 80×64 的身位）', () => {
    expect([areas[0].x, areas[0].y, areas[0].w, areas[0].h]).toEqual([16, 20, 48, 22]);
  });
  it('三只引脚（a / w / b）都不在热区里：按在引脚上还是接线 / 抓元件，不是调数值', () => {
    const inside = (px: number, py: number): boolean => px > areas[0].x && px < areas[0].x + areas[0].w && py > areas[0].y && py < areas[0].y + areas[0].h;
    for (const p of pot.pins) expect(inside(p.x, p.y), `引脚 ${p.name} (${p.x},${p.y}) 不该在热区里`).toBe(false);
  });
  it('指示器的行程和轨道对齐：ratio 0 → x=16（轨道左边），ratio 1 → x=64（轨道右边）', () => {
    const xOf = (ratio: number): number => {
      const html = pot.svgState!({ id: 'rp1', type: 'pot', x: 0, y: 0, rot: 0, props: {} } as never, { ratio });
      return Number(/x1="([-\d.]+)"/.exec(html)![1]);
    };
    expect(xOf(0)).toBe(16);
    expect(xOf(1)).toBe(64);
    expect(xOf(0.5)).toBe(40);
  });
});
