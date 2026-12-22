/**
 * 可点区域上的手势判定（2026-12-19，Q49）：纯逻辑、不碰 DOM，app/tests/q49-hit-drag.test.ts 守着这张表。
 *
 * 可点区域 = 程序编译运行以后叠在元件身上的那些透明矩形（Canvas.tsx 的 AreaRect）：按键、拨码开关、拨动开关、矩阵键盘的键、电位器。
 * 以前按下去就立刻当成操作，按住永远起不了拖动——作者「还是不能移动时翻转元件」：运行态想挪一个开关 / 按键，
 * 怎么拖都不动、空格和 X / Y 也没反应（编辑态一切正常）。现在的规矩：
 *   - 按住不动就松开 = 操作它，和以前一样；
 *   - 按住拖过死区（和编辑态拖元件同一个门槛）= 拖整个元件，这一次不算操作。
 * 拖元件本身（选中、跟手、空格转、X / Y 翻、吸附、撤销）走 Canvas.tsx 原来那一套 move 拖动，这里只管「发不发、发给仿真什么」。
 */
import type { HitArea } from '@sncc/circuit';

/**
 * 拖元件的死区（屏幕像素）：挪不过这么多不算拖，原地松手只是点选 / 操作、不记撤销。
 * 可点区域上「按住后要拖走」也用它判（以前写在 Canvas.tsx 里，两边要同一个数，所以挪到这里一起引）
 */
export const MOVE_DEAD_PX = 4;

/** 可点区域一次手势里的三个时刻 */
export type HitPhase =
  /** 按下那一刻 */
  | 'down'
  /** 按住以后拖过了死区：转成拖元件（这一次不再算操作） */
  | 'dragaway'
  /** 没拖走就松手 */
  | 'up';

/**
 * 这一类可点区域「按住拖过死区」算不算拖元件：
 * 按键（press）和开关（toggle）算；电位器（drag）不算——它的热区只盖旋钮（滑块轨道，Q51 F 2026-12-19 缩的），
 * 旋钮里按住拖 = 调数值，不算挪元件；外壳没有热区，挪元件走画布原来那套 body 拖动，不经这张表。
 */
export const hitDragMovesPart = (action: HitArea['action']): boolean => action !== 'drag';

/** 按住可点区域以后鼠标挪到了 (x, y)：过了死区 = 学生要拖走这个元件（判据和拖元件同一个：离按下点的直线距离） */
export const hitDragIntent = (press: { x: number; y: number }, x: number, y: number, dead: number = MOVE_DEAD_PX): boolean =>
  Math.hypot(x - press.x, y - press.y) > dead;

/**
 * 一次手势的某个时刻，这块可点区域该发给仿真什么（value，见 sim.post 的 control 消息）；回 undefined = 这一下什么都不发。
 *
 *              按下（down）        拖过死区（dragaway）      松手（up）
 *   按键 press    立刻按下 true     当作已经松开 false        松开 false
 *   开关 toggle   不发               不发                     拨一下 null
 *   电位器 drag   ——不在这张表里：调用方按鼠标在热区里的位置发 0~1 的数值，拖多久都是调数值——
 *
 * 为什么开关不在按下的那一下拨：拨码是保持型的，按下去就拨的话，之后拖过死区没法「收回」——仿真里已经拨过去一下了
 * （接单片机的拨码会被程序读到一次，灯回路里的拨码会闪一下）。松手才拨，一次点击仍然只算一次操作。
 * 按键相反，必须按下就生效（按住 = 按下、松手 = 松开，长按也是），所以拖走的那一下补发「松开」，不能卡在按住。
 */
export function hitSend(phase: HitPhase, action: HitArea['action']): boolean | null | undefined {
  if (action === 'press') return phase === 'down';
  if (action === 'toggle') return phase === 'up' ? null : undefined;
  return undefined;
}
