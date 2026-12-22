/**
 * 【登记】蜂鸣器作曲：主界面趣味区的一张卡片（group 'fun'、order 30、近全屏 xl）。
 * 面板本体懒加载自 app/src/games/buzzer/BuzzerSongPanel.tsx。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：一颗音符（16px 线性、描边 1.6、圆头） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 15.5V5l8-1.6v10" />
      <circle cx="5" cy="15.5" r="2" />
      <circle cx="13" cy="13.4" r="2" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'buzzer-song',
  title: '蜂鸣器作曲',
  desc: '在钢琴卷帘上写曲子，生成蜂鸣器的 C 程序',
  group: 'fun',
  order: 30,
  size: 'xl',
  icon: Icon,
  load: () => import('../../games/buzzer/BuzzerSongPanel'),
};

export default def;
