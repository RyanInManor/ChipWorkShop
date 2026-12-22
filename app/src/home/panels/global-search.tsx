/**
 * 全局搜索：一个搜索框找例程、题目、资料、设置、功能、帮助。从主界面的卡片进（界面不设快捷键）。
 * 面板本体在 app/src/search/GlobalSearch.tsx；能被搜到的东西登记在 app/src/home/searchSources/。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：放大镜，20px 线性、描边 1.6、圆头 */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2 17 17" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'global-search',
  title: '全局搜索',
  desc: '一个搜索框找例程、题目、资料',
  group: 'tool',
  order: 1,
  size: 'md',
  icon: Icon,
  load: () => import('../../search/GlobalSearch'),
};

export default def;
