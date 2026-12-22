/**
 * A+ 插座：主界面 A（原版的全屏风景）「继续优化」拆成一块一块，一块一个文件、只管自己那一块。
 *（作者 12-17：主界面留 A 继续优化，不是 B / C；「总感觉少了点东西」。）
 *
 * 一块 = `./pieces/<编号>.tsx` 一个文件，默认导出一个 APlusPiece：
 *   { id, slot, order?, Component }——Component 收 LaunchPageProps（和几套主界面同一个接口，见 ../LaunchPage.tsx）。
 * 样式写在同目录的 `<编号>.css`，由自己的文件 import。放进去就生效，不用改这个文件、不用改骨架。
 *
 * 插槽（slot，页面上的位置和层级见 ../variants/LaunchAPlus.css）：
 *   layer  整屏一层，压在风景和暗纱上面、所有文字和面板下面（粒子、纹样这类「氛围」）
 *   hero   风景中间空着的那一大块（标题区上方、顶栏下方，右边让开功能入口）
 *   brand  左上角顶栏里、品牌字下面的一小块：版本链接
 *   right  右侧竖着的一条（顶栏下面、播放器上面）：功能入口
 *   foot   底部「今日速览」和播放器之间空着的那一块：状态之类的细节
 *
 * 看哪几块：网址 `?launch=aplus&aplus=<编号>,<编号>`；不写 aplus 或者写 all = 全开；写 none = 只有原来的 A。
 */
import type { ComponentType } from 'react';
import type { LaunchPageProps } from '../LaunchPage';

export type APlusSlot = 'layer' | 'hero' | 'brand' | 'right' | 'foot';

export interface APlusPiece {
  /** 小写字母数字横线，全软件唯一（= 文件名） */
  id: string;
  slot: APlusSlot;
  /** 同一个插槽里排第几，小的在前 / 层级低 */
  order?: number;
  Component: ComponentType<LaunchPageProps>;
}

const modules = import.meta.glob<{ default: APlusPiece }>('./pieces/*.tsx', { eager: true });

/** 登记过的全部块（同插槽按 order，再按编号） */
export const APLUS_PIECES: APlusPiece[] = Object.values(modules)
  .map((m) => m.default)
  .filter((p): p is APlusPiece => !!p && typeof p.id === 'string' && typeof p.slot === 'string' && !!p.Component)
  .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));

/** 网址 ?aplus=… 现在开了哪几块：'all'（没写就是全开）/ 空数组（none）/ 编号列表 */
export function aplusSelected(): string[] | 'all' {
  try {
    const q = (new URLSearchParams(location.search).get('aplus') ?? '').trim().toLowerCase();
    if (!q || q === 'all') return 'all';
    if (q === 'none') return [];
    return q.split(',').map((s) => s.trim()).filter(Boolean);
  } catch {
    return 'all';
  }
}

export function aplusEnabled(selected: string[] | 'all', id: string): boolean {
  return selected === 'all' || selected.includes(id);
}
