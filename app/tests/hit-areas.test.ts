/**
 * 可点区域按缩放补到屏幕上至少 28 像素见方（circuitUtil.ts 的 padHitAreas）。
 * 背景：板子例程的电路在用户的窗口里只有约 41%，一位拨码 11×5 像素、按键 18×13 像素，点不中。
 */
import { describe, expect, it } from 'vitest';
import type { HitArea } from '@sncc/circuit';
import { MIN_HIT_PX, SHELL_GRAB_PX, padHitAreas, shellKeepFor } from '../src/circuitUtil';

const area = (x: number, y: number, w: number, h: number, control = 'k'): HitArea => ({ x, y, w, h, control, action: 'press' });
const round = (a: HitArea): [number, number, number, number] => [a.x, a.y, a.w, a.h].map((n) => Math.round(n * 1000) / 1000) as [number, number, number, number];

describe('可点区域的最小屏幕尺寸', () => {
  it('孤立的一块（按键 18×13 像素 @41%）：中心不动，四面长到屏幕上 28 像素见方', () => {
    const [a] = padHitAreas([area(10, 20, 44, 32)], 0.41);
    const min = MIN_HIT_PX / 0.41;
    // 中心 (32, 36) 不动，四面对称长到世界坐标里 min 见方
    expect(a.x).toBeCloseTo(32 - min / 2, 6);
    expect(a.y).toBeCloseTo(36 - min / 2, 6);
    expect(a.w).toBeCloseTo(min, 6);
    expect(a.h).toBeCloseTo(min, 6);
    // 屏幕上的尺寸
    expect(Math.round(a.w * 0.41)).toBe(MIN_HIT_PX);
    expect(Math.round(a.h * 0.41)).toBe(MIN_HIT_PX);
    // 中心没动
    expect(a.x + a.w / 2).toBeCloseTo(32);
    expect(a.y + a.h / 2).toBeCloseTo(36);
  });

  it('原本就够大的不动；放大到 100% 以上时多数也不用动', () => {
    const big = area(0, 0, 60, 60);
    expect(padHitAreas([big], 0.5)[0]).toBe(big);
    expect(padHitAreas([area(0, 0, 40, 30)], 1)[0]).toEqual(area(0, 0, 40, 30));
    // 只有一头不够：只长那一头
    const [a] = padHitAreas([area(0, 0, 60, 20)], 1);
    expect(round(a)).toEqual([0, -4, 60, 28]);
  });

  it('同一排挨着的（拨码 4 位，间距 10）：上下可以长，左右只长到和邻位的中线', () => {
    const bits = [0, 1, 2, 3].map((i) => area(6 + 10 * i, 14, 6, 12, String(i)));
    const out = padHitAreas(bits, 0.41);
    expect(out.map((a) => a.control)).toEqual(['0', '1', '2', '3']);
    // 上下长到屏幕 28 像素 = 世界约 68
    for (const a of out) expect(Math.round(a.h * 0.41)).toBe(MIN_HIT_PX);
    // 左右：第 2、3 位被两边夹着，长不过中线；两头的第 1、4 位各能往外长
    expect(out[1].x + out[1].w).toBeCloseTo(out[2].x, 5);
    expect(out[2].x + out[2].w).toBeCloseTo(out[3].x, 5);
    expect(out[0].x).toBeLessThan(out[1].x);
    expect(out[3].x + out[3].w).toBeGreaterThan(out[2].x + out[2].w);
    for (let i = 0; i < 3; i++) expect(out[i].x + out[i].w).toBeLessThanOrEqual(out[i + 1].x + 1e-6);
  });

  it('4×4 键盘（同一排 + 同一列都有邻位）：谁也不压谁，斜对角的不受限', () => {
    const keys: HitArea[] = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) keys.push(area(8 + 18 * c, 8 + 18 * r, 14, 14, `${r}${c}`));
    const out = padHitAreas(keys, 0.5);
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        const overlapX = a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6;
        const overlapY = a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
        expect(overlapX && overlapY, `${keys[i].control} 和 ${keys[j].control} 叠了`).toBe(false);
      }
      // 每一块至少有一头长到了 28 像素（被夹得紧的那头不缩）
      expect(out[i].w >= keys[i].w - 1e-6 && out[i].h >= keys[i].h - 1e-6).toBe(true);
    }
  });

  it('空数组、缩放不对（0 / 负数）：原样返回', () => {
    expect(padHitAreas([], 0.5)).toEqual([]);
    const one = [area(0, 0, 10, 10)];
    expect(padHitAreas(one, 0)).toBe(one);
    expect(padHitAreas(one, -1)).toBe(one);
  });

  it('控制名、动作、提示文字原样带着（「拖动改数值」的比例另按原始矩形算）', () => {
    const pot: HitArea = { x: 0, y: 10, w: 80, h: 6, control: 'knob', action: 'drag', label: '拖动' };
    const [a] = padHitAreas([pot], 1);
    expect(a.control).toBe('knob');
    expect(a.action).toBe('drag');
    expect(a.label).toBe('拖动');
    // 左右不用长、上下各长 11
    expect(round(a)).toEqual([0, -1, 80, 28]);
  });
});

describe('电位器：旋钮热区补边后要给外壳留出抓手（运行态拖外壳 = 挪元件）', () => {
  const track = (): HitArea => ({ x: 16, y: 20, w: 48, h: 22, control: 'drag', action: 'drag', label: '左右拖动改分压' });
  const body = { w: 80, h: 64 };

  it('板子例程默认的 41%：旋钮块上下各给外壳留出至少 8 像素，左右不比原来的轨道窄', () => {
    const scale = 0.41;
    const [a] = padHitAreas([track()], scale, MIN_HIT_PX, shellKeepFor([track()], body));
    const m = SHELL_GRAB_PX / scale;
    expect(a.y).toBeGreaterThanOrEqual(m - 1e-6);
    expect(a.y + a.h).toBeLessThanOrEqual(body.h - m + 1e-6);
    expect(a.w).toBeGreaterThanOrEqual(48 - 1e-6);
    expect(a.x + a.w / 2).toBeCloseTo(40, 6);
    expect(a.y + a.h / 2).toBeCloseTo(31, 6);
  });

  it('41%：外壳上留出来的边，在屏幕上真的有 8 像素（换算回屏幕坐标量）', () => {
    const scale = 0.41;
    const [a] = padHitAreas([track()], scale, MIN_HIT_PX, shellKeepFor([track()], body));
    expect(a.y * scale).toBeGreaterThanOrEqual(SHELL_GRAB_PX - 1e-6);
    expect((body.h - a.y - a.h) * scale).toBeGreaterThanOrEqual(SHELL_GRAB_PX - 1e-6);
  });

  it('放大到 100%：补完四边都留得出，结果和不留边一样', () => {
    const [withShell] = padHitAreas([track()], 1, MIN_HIT_PX, shellKeepFor([track()], body));
    const [plain] = padHitAreas([track()], 1);
    expect(withShell).toEqual(plain);
  });

  it('不留边的调用（没传 shell）原样：老行为一点没变', () => {
    const [a] = padHitAreas([track()], 0.41);
    const m = 28 / 0.41;
    expect(a.w).toBeCloseTo(m, 6);
    expect(a.h).toBeCloseTo(m, 6);
  });

  it('按下的热区（按键）不留边：点外壳也算按到键这条不受影响', () => {
    const key: HitArea = { x: 20, y: 16, w: 40, h: 30, control: 'press', action: 'press', label: '按' };
    expect(shellKeepFor([key], body)).toBeUndefined();
    const [a] = padHitAreas([key], 0.41, MIN_HIT_PX, { w: 80, h: 64, px: SHELL_GRAB_PX });
    const m = 28 / 0.41;
    expect(a.w).toBeCloseTo(m, 6);
  });

  it('热区本来就占满身位的（80×64）：留不出边，补边的结果和不留边一样', () => {
    const full: HitArea = { x: 0, y: 0, w: 80, h: 64, control: 'drag', action: 'drag', label: '拖' };
    const [a] = padHitAreas([full], 0.41, MIN_HIT_PX, { w: 80, h: 64, px: SHELL_GRAB_PX });
    const [plain] = padHitAreas([full], 0.41);
    expect(a).toEqual(plain);
  });

  it('热区偏在左边的：左边本来就贴着身位（留不出边），左右就不往外长；上下照留边', () => {
    const off: HitArea = { x: 0, y: 16, w: 40, h: 32, control: 'drag', action: 'drag', label: '拖' };
    const scale = 0.5;
    const [a] = padHitAreas([off], scale, MIN_HIT_PX, { w: 80, h: 64, px: SHELL_GRAB_PX });
    const m = SHELL_GRAB_PX / scale;
    // 上下：中心 32，各留 16（屏幕上 8 像素）
    expect(a.y).toBeGreaterThanOrEqual(m - 1e-6);
    expect(a.y + a.h).toBeLessThanOrEqual(64 - m + 1e-6);
    expect(a.y + a.h / 2).toBeCloseTo(32, 6);
    // 左右：左边贴着身位，留不出边——这一对边不许往外长（2026-12-19 改：以前照老办法补到 56，把右边的抓手吃掉 8）
    expect(a.x).toBe(0);
    expect(a.w).toBe(40);
  });
  it('缩得很小（32%）、身位比「原区域 + 两边各 8px」还小：旋钮块不比原区域大，外壳两边各剩多少留多少', () => {
    const knob: HitArea = { x: 16, y: 20, w: 48, h: 22, control: 'drag', action: 'drag', label: '拖' };
    const scale = 0.32;
    const [a] = padHitAreas([knob], scale, MIN_HIT_PX, { w: 80, h: 64, px: SHELL_GRAB_PX });
    // 不补了：原对象原样交回去（同一个引用）。外壳左右各剩 16×0.32 ≈ 5px、上下各剩 21×0.32 ≈ 6.7px
    expect(a).toBe(knob);
    const [grown] = padHitAreas([knob], scale);
    expect(grown.w).toBeGreaterThan(knob.w); // 不留边的话会补到 28px 见方，盖满整个身位
  });
  it('44%：上下放得下留边就收（8px），左右放不下就不长，外壳左右各剩 7px', () => {
    const knob: HitArea = { x: 16, y: 20, w: 48, h: 22, control: 'drag', action: 'drag', label: '拖' };
    const scale = 0.44;
    const [a] = padHitAreas([knob], scale, MIN_HIT_PX, { w: 80, h: 64, px: SHELL_GRAB_PX });
    expect(a.w * scale).toBeCloseTo(48 * scale, 6);
    expect(a.y * scale).toBeCloseTo(SHELL_GRAB_PX, 6); // 上边留 8px
    expect(a.y + a.h / 2).toBeCloseTo(31, 6); // 中心没挪
    expect(a.y + a.h).toBeLessThanOrEqual(64 - SHELL_GRAB_PX / scale + 1e-6);
    expect((80 - a.w) / 2 * scale).toBeCloseTo(16 * scale, 6);
  });
});
