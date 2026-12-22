/**
 * 老师工具：演示模式（投屏上课用：字变大、鼠标和按键看得清）。
 * 浮层本体和开关在 app/src/present/，这里只登记卡片和面板。
 * 下面这行 import 是开发预览入口（preview.ts 自己看网址带不带 ?presentpreview=1）：
 * 面板文件开机就随面板名单加载，正好给它一个跑守卫的机会；平时只有一次字符串查找的开销。
 */
import type { HomePanelDef } from '../panels';
import '../../present/preview';

/** 卡片图标：投出来的幕布，20px 线性、描边 1.6、圆头 */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3.5" width="14" height="9.5" rx="1.5" />
      <path d="M10 13v2.5M6.5 16.5h7" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'present-mode',
  title: '演示模式',
  desc: '投屏上课用，字变大，鼠标和按键看得清',
  group: 'teacher',
  order: 40,
  size: 'md',
  icon: Icon,
  load: () => import('../../present/Panel'),
};

export default def;
