/**
 * 学情报告：学生看「我的记录」；老师在这里收作业（U 盘里的作业一键收齐，或把文件 / 文件夹拖进来）汇成成绩单。
 * 面板本体在 app/src/report/（这里只登记，一行懒加载）。
 */
import type { HomePanelDef } from '../panels';

/** 卡片图标：一张带勾的成绩单（20px 线性、描边 1.6、圆头） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 2.5h10a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z" />
      <path d="M7 6.5h6M7 9.5h6M7 12.5h2.5" />
      <path d="m7 15.5 1.2 1.2 2-2.2" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'learn-report',
  title: '学情报告',
  desc: '我的学习记录。老师在这里收作业，U 盘里的作业一次收齐，汇成成绩单',
  group: 'teacher',
  order: 20,
  size: 'lg',
  icon: Icon,
  load: () => import('../../report/LearnReportPanel'),
};

export default def;
