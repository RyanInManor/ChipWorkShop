/**
 * 主界面插座登记：电路找茬（spot-fault）。趣味区第二个功能。
 * 面板本体在 app/src/games/spot/panel.tsx（懒加载），玩法与题库见 app/src/games/spot/。
 */
import type { HomePanelDef } from '../panels';
import { loadSpotProgress } from '../../games/spot/game';
import { SPOT_QUESTIONS } from '../../games/spot/questions';

/** 卡片图标：放大镜对着一段电路走线（20px 线性、描边 1.6、圆头，不用 emoji） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5.2" />
      <path d="M12.4 12.4 L17 17" />
      <path d="M5 10.5 L6.8 7 L8.5 9.5 L10.2 6 L11.5 8" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'spot-fault',
  title: '电路找茬',
  desc: '一张有毛病的电路，限时点出毛病、选对修法。修好后引擎真跑，现象对了才算过',
  group: 'fun',
  order: 20,
  size: 'lg',
  icon: Icon,
  badge: () => {
    const cleared = loadSpotProgress().clearedIds.length;
    return cleared > 0 ? `${cleared}/${SPOT_QUESTIONS.length}` : null;
  },
  load: () => import('../../games/spot/panel'),
};

export default def;
