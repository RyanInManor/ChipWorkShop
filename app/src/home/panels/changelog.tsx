/**
 * 主界面插座登记：更新说明（小工具）。面板本体在 app/src/changelog/，这里只登记。
 * 入口在启动页左上角品牌字下面的那颗版本链接（launch/aplus/pieces/verlink），不在功能条里摆卡片（dockHidden）；
 * 界面不设快捷键，全局搜索的条目在 searchSources/builtin-panels.ts。
 */
import type { HomePanelDef } from '../panels';
import { RELEASES } from '../../changelog/data';

/** 卡片图标：一张列了几行的清单（20px 线性、描边 1.6、圆头，不用 emoji） */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 2.5h7l3.5 3.5v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-13.5a1 1 0 0 1 1-1Z" />
      <path d="M12 2.5V6h3.5" />
      <path d="M7 10.5h6M7 13.5h4" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'changelog',
  title: '更新说明',
  desc: '每一版新增了什么、修了什么，更新以后先看这里',
  group: 'tool',
  order: 10,
  size: 'lg',
  icon: Icon,
  dockHidden: true,
  load: () => import('../../changelog/ChangelogPanel'),
};

export default def;
