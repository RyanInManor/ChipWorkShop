/**
 * 弹层窗（帮助中心、主界面的功能面板）的右上角不许被窗口按钮区盖住：工作台是顶栏的 .win-btns，
 * 启动页是右上角的 .win-corner（260×84 的悬停区，平时看不见，鼠标移上去才浮出三颗按钮）。
 *
 * 以前是按窗口宽度写断点（1325~1635 让出右边），两头都漏：1100 宽的窗 × 整个压在按钮区里（重叠 30×30），
 * 1700 宽的大面板又重叠 33px——撞不撞同时看窗口宽高、面板大小和所在页面，断点写不全。
 * 这里直接量：窗的框和按钮区的框（下缘外扩 8px）碰到，就在弹层上写 data-dodge 和 --dodge-top，窗落到按钮区下面。
 */
import { useLayoutEffect, type RefObject } from 'react';

/** 两个页面里右上角的窗口按钮区（启动页的外框在文档里排前面，量到的就是那块 260×84 的悬停区） */
export const WINDOW_BUTTON_ZONE = '.win-corner, .win-btns';
/** 窗顶离按钮区下缘至少留这么多 */
export const DODGE_GAP = 8;
/** 弹层打开后隔这么久各再量一次（毫秒）：启动页刚打开时各块有进场动画（整块先往下 12px 再回来，最晚一块不到半秒停），
 *  带网址参数直接弹出的面板第一下量到的是动画中途的按钮区，偏高 12px。用定时器不用逐帧：无头浏览器里不按帧走 */
export const DODGE_RECHECK_MS = [400, 900, 1500];

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 窗的右上角是不是伸进了按钮区那一块。按钮区总贴着窗口的右上角，只比右缘和上缘就够 */
export function hitsWindowButtons(zone: Box, win: Box, gap = DODGE_GAP): boolean {
  return win.right > zone.left + gap && win.top < zone.bottom + gap;
}

/** 要避让时弹层顶部留多少：按钮区下缘 + 间距，取整到像素 */
export function dodgeTopFor(zoneBottom: number, gap = DODGE_GAP): number {
  return Math.ceil(zoneBottom + gap);
}

/** 弹层里那个窗不看动画位移的框：面板的进场动画带 translateY + scale，getBoundingClientRect 量到的是动画中途的位置；
 *  offsetLeft / offsetTop / offsetWidth / offsetHeight 量的是排版位置，不吃 transform */
function windowBox(layer: HTMLElement, win: HTMLElement): Box {
  const base = layer.getBoundingClientRect();
  if (win.offsetParent === layer) {
    const left = base.left + layer.clientLeft + win.offsetLeft;
    const top = base.top + layer.clientTop + win.offsetTop;
    return { left, top, right: left + win.offsetWidth, bottom: top + win.offsetHeight };
  }
  const b = win.getBoundingClientRect();
  return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
}

/** 给弹层量一次：碰到就避让，没碰到就把上次的避让撤掉（窗口拉大以后不用再让）。返回这次避让了没有 */
export function dodgeWindowButtons(layer: HTMLElement, win: HTMLElement, zone: HTMLElement | null): boolean {
  layer.removeAttribute('data-dodge');
  if (!zone) return false;
  const z = zone.getBoundingClientRect();
  if (z.width === 0 || z.height === 0) return false;
  if (!hitsWindowButtons(z, windowBox(layer, win))) return false;
  layer.style.setProperty('--dodge-top', `${dodgeTopFor(z.bottom)}px`);
  layer.setAttribute('data-dodge', '1');
  return true;
}

/**
 * 弹层打开时量一次（画出来之前就量好，窗不会先出现在按钮区里再跳下去），开场再量几次（见 DODGE_RECHECK_MS），
 * 窗口大小变了再量。when 为空 = 弹层没开着，不量；换了个面板（大小可能不一样）会再量一次。
 */
export function useDodgeWindowButtons(layerRef: RefObject<HTMLElement | null>, when: unknown) {
  useLayoutEffect(() => {
    if (!when) return undefined;
    const layer = layerRef.current;
    const win = layer?.firstElementChild;
    if (!layer || !(win instanceof HTMLElement)) return undefined;
    const run = () => void dodgeWindowButtons(layer, win, document.querySelector(WINDOW_BUTTON_ZONE));
    run();
    window.addEventListener('resize', run);
    const timers = DODGE_RECHECK_MS.map((ms) => window.setTimeout(run, ms));
    return () => {
      window.removeEventListener('resize', run);
      for (const t of timers) window.clearTimeout(t);
    };
  }, [layerRef, when]);
}
