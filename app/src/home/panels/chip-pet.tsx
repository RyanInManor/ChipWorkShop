/**
 * 【登记文件】主界面「学习区」的芯片养成卡片。面板本体在 app/src/pet/（懒加载）。
 * badge 从宠物存档现读等级——第一次调用时会把存档建好（含一次性补发），成本可忽略。
 */
import type { HomePanelDef } from '../panels';
import { petBadge } from '../../pet/state';

/** 卡片图标：一颗带引脚的小芯片，脸上带着笑（20px 线性、描边 1.6、圆头，不用 emoji） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="6" width="10" height="9" rx="2.2" />
      <path d="M7.5 6V3.8M10 6V3.2M12.5 6V3.8M7.5 15v2.2M10 15v2.8M12.5 15v2.2" />
      <path d="M8 9.6v.01M12 9.6v.01M8.4 11.6q1.6 1.3 3.2 0" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'chip-pet',
  title: '芯片养成',
  desc: '养一颗小芯片，学习越多长得越快',
  group: 'study',
  order: 40,
  size: 'lg',
  icon: Icon,
  badge: () => petBadge(),
  load: () => import('../../pet/Panel'),
};

export default def;
