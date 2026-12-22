/**
 * 主界面趣味区 · 你画我猜（draw-guess）的登记。
 * 面板本体在 app/src/games/draw/（个人模式看画猜元件 + 同屏轮流跟同学一起玩），这里只登记卡片。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：画笔斜搭在画板上，20px 线性、描边 1.6、圆头 */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.8" y="3.8" width="14.4" height="10.5" rx="1.6" />
      <path d="M6 14.3v2.4l2.4-2.4" />
      <path d="M8.2 11.3 13.6 6a1.5 1.5 0 0 1 2.1 2.1l-5.3 5.3-2.6.5.4-2.6Z" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'draw-guess',
  title: '你画我猜',
  desc: '看画猜元件，或和同学轮流上台画',
  group: 'fun',
  order: 10,
  size: 'lg',
  icon: Icon,
  load: () => import('../../games/draw/DrawGuessPanel'),
};

export default def;
