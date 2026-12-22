/**
 * 主界面插座登记：资料速查（学习区）。面板本体在 app/src/reference/，这里只登记。
 * 从主界面「资料速查」卡片进（界面不设快捷键）；全局搜索的条目在 searchSources/reference.ts。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：一本翻开的小册子（20px 线性、描边 1.6、圆头，不用 emoji） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 4.5C8.4 3.3 6 3 4 3.2v11.6c2-.2 4.4.1 6 1.2 1.6-1.1 4-1.4 6-1.2V3.2c-2-.2-4.4.1-6 1.3Z" />
      <path d="M10 4.5V16" />
      <path d="M6 7.5h2M6 10h2M12 7.5h2M12 10h2" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'reference',
  title: '资料速查',
  desc: '引脚图、寄存器、接线图、计算器、报错对照，写代码时随手查，断网也能用',
  group: 'study',
  order: 10,
  size: 'xl',
  icon: Icon,
  load: () => import('../../reference/ReferencePanel'),
};

export default def;
