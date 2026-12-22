/**
 * 资料速查 · 打开与跳转的小枢纽（不依赖 React，全局搜索、其他面板都能调）。
 *
 * openReference(anchor)：打开资料面板并跳到某一节（anchor 形如 'regs' 或 'regs#4'，见 data.ts）。
 * 面板没开着时先把面板拉起来；已经开着时直接推锚点过去——所以这里自己维护一份
 * 「想要的锚点」状态 + 订阅，不和 appStore / panels 纠缠（panels.ts 是插座的地盘）。
 */
import { isAnchorValid, parseAnchor } from './data';

/** 当前想要的锚点（null = 没在等跳转） */
let wanted: string | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const cb of [...listeners]) cb();
}

/** 别的模块想跟着锚点动（面板本体用它；其余场合调 openReference 就够了） */
export function subscribeReferenceAnchor(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function referenceAnchor(): string | null {
  return wanted;
}

/** 面板把这个锚点消费掉（跳过去了就清掉，避免下次打开又跳一次） */
export function consumeReferenceAnchor(): string | null {
  const a = wanted;
  wanted = null;
  return a;
}

/**
 * 打开资料面板并跳到 anchor（'pins'、'regs#4' 这种）。不校验节号也能跳——
 * 没登记的节停在第一节；校验过的锚点才会带着块号精准滚动。
 */
export function openReference(anchor: string): void {
  wanted = isAnchorValid(anchor) ? anchor : null;
  notify();
  // 动态 import：不把插座（panels.ts，会连带 import 所有面板登记文件）拖进测试环境
  void import('../home/panels').then(
    (p) => p.openHomePanel('reference'),
    () => {
      /* 主界面插座没起来（比如测试环境）：锚点留着，面板下次打开时会消费 */
    },
  );
}

/** 解析好的锚点（面板渲染用） */
export function referenceAnchorParsed(): { sectionId: string; blockIndex: number | null } | null {
  if (!wanted) return null;
  return parseAnchor(wanted);
}
