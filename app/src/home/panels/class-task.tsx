/**
 * 主界面卡片：作业（老师发、学生做，两边都从这张卡进）。
 * 面板本体在 app/src/tasks/ClassTaskPanel.tsx，这里只登记。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：夹着单子的写字板，20px 线性、描边 1.6、圆头 */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4.5" y="3.5" width="11" height="14" rx="2" />
      <path d="M7.5 3.5v-1h5v1M7.5 8.5h5M7.5 11.5h5M7.5 14.5h3" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'class-task',
  title: '作业',
  desc: '老师把现在的实验发成作业，学生拖进来直接做，做完交回 U 盘或桌面',
  group: 'teacher',
  order: 10,
  size: 'lg',
  icon: Icon,
  load: () => import('../../tasks/ClassTaskPanel'),
};

export default def;
