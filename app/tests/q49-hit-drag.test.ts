/**
 * Q49 画布第四棒：可点区域（运行态叠在元件身上的按键 / 开关 / 键盘的键 / 电位器）上的手势判定表（app/src/canvas/hitDrag.ts）。
 * 背景：作者「还是不能移动时翻转元件」——运行态按住这些元件 = 拨开关 / 按按键，永远起不了拖动。
 * 这里钉住三件事：开关松手才拨（拖走不许顺带拨一下）、按键拖走的那一刻要补发松开、电位器不转成拖元件；
 * 以及「拖走」的判据 = 编辑态拖元件的同一个死区。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hitDragIntent, hitDragMovesPart, hitSend, MOVE_DEAD_PX } from '../src/canvas/hitDrag';

describe('可点区域：开关松手才拨', () => {
  it('按下那一刻什么都不发（以前按下去就拨，拖走时收不回来）', () => {
    expect(hitSend('down', 'toggle')).toBeUndefined();
  });
  it('按住拖过死区（转成拖元件）：什么都不发，拨码不被顺带拨一下', () => {
    expect(hitSend('dragaway', 'toggle')).toBeUndefined();
  });
  it('没拖走就松手：拨一下（value = null = 翻到另一边），一次点击只算一次操作', () => {
    expect(hitSend('up', 'toggle')).toBeNull();
  });
});

describe('可点区域：按键按下就生效，拖走要补发松开', () => {
  it('按下那一刻立刻按下', () => {
    expect(hitSend('down', 'press')).toBe(true);
  });
  it('按住拖过死区：当作已经松开，不能卡在按住', () => {
    expect(hitSend('dragaway', 'press')).toBe(false);
  });
  it('没拖走就松手：松开', () => {
    expect(hitSend('up', 'press')).toBe(false);
  });
});

describe('可点区域：电位器不转成拖元件', () => {
  it('它的操作本来就是拖着调数值，这张表里什么都不发（数值由调用方按位置发）', () => {
    expect(hitSend('down', 'drag')).toBeUndefined();
    expect(hitSend('dragaway', 'drag')).toBeUndefined();
    expect(hitSend('up', 'drag')).toBeUndefined();
  });
  it('按住拖过死区也不算拖元件；按键和开关算', () => {
    expect(hitDragMovesPart('drag')).toBe(false);
    expect(hitDragMovesPart('press')).toBe(true);
    expect(hitDragMovesPart('toggle')).toBe(true);
  });
});

describe('可点区域：「拖走」的判据和编辑态拖元件是同一个死区', () => {
  const press = { x: 100, y: 200 };
  it('死区是 4 屏幕像素（和 Canvas.tsx 拖元件用的是同一个常量，不是第二份）', () => {
    expect(MOVE_DEAD_PX).toBe(4);
    const src = readFileSync(resolve(__dirname, '../src/components/Canvas.tsx'), 'utf8');
    expect(src).toMatch(/import \{[^}]*\bMOVE_DEAD_PX\b[^}]*\} from '\.\.\/canvas\/hitDrag'/);
    expect(src).not.toMatch(/const MOVE_DEAD_PX\b/);
  });
  it('手抖不超过 4 像素不算拖（原地松手 = 操作它）', () => {
    expect(hitDragIntent(press, 103, 200)).toBe(false);
    expect(hitDragIntent(press, 100, 204)).toBe(false);
    expect(hitDragIntent(press, 100, 196)).toBe(false);
  });
  it('挪过 4 像素就算拖', () => {
    expect(hitDragIntent(press, 104.5, 200)).toBe(true);
    expect(hitDragIntent(press, 103, 203)).toBe(true); // 斜着 (3,3) = 4.24
    expect(hitDragIntent(press, 150, 230)).toBe(true);
  });
});

describe('可点区域：电位器热区只盖旋钮（Q51 F）', () => {
  it('判定表不变：旋钮里按住拖是调数值——不转成拖元件，也不按 press / toggle 的路数发', () => {
    expect(hitDragMovesPart('drag')).toBe(false);
    expect(hitSend('down', 'drag')).toBeUndefined();
    expect(hitSend('dragaway', 'drag')).toBeUndefined();
    expect(hitSend('up', 'drag')).toBeUndefined();
  });
  it('定义里热区不再铺满整个身位：就是旋钮滑块轨道那一块（本体局部坐标 16,20 → 64,42）', () => {
    // 作者 2026-12-19 定的：拖旋钮 = 调数值，拖外壳 = 挪元件。外壳能拖的前提是它身上没有热区
    //（热区缩到轨道以后，外壳的事件落回画布原来那套 body 拖动，不经这张判定表）
    const src = readFileSync(resolve(__dirname, '../../packages/circuit/src/parts/defs-basic.ts'), 'utf8');
    const m = /hitAreas: \(\) => \[\{ control: 'drag', x: (\d+), y: (\d+), w: (\d+), h: (\d+), action: 'drag'/m.exec(src);
    expect(m, '电位器的热区定义要还在 defs-basic.ts 里').toBeTruthy();
    expect([Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4])]).toEqual([16, 20, 48, 22]);
    expect(Number(m![1]) + Number(m![3])).toBeLessThan(80); // 右脚 stub 从 x=64 起，热区不许再盖到外壳
  });
});
