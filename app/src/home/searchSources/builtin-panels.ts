/**
 * 搜索来源：功能面板。主界面插座（home/panels/）里登记的每个功能一条，选中就换到那个面板。
 * 全局搜索自己不列——它本来就开着。别的子智能体新加的功能登记进插座后自动出现在这里，不用改这个文件。
 */
import { HOME_PANELS, openHomePanel } from '../panels';
import type { SearchEntry } from '../search';

export default function panelSource(): SearchEntry[] {
  return HOME_PANELS.filter((p) => p.id !== 'global-search').map((p) => ({
    key: `panel:${p.id}`,
    title: p.title,
    subtitle: p.desc,
    keywords: [p.id],
    group: '功能',
    run: () => {
      openHomePanel(p.id);
    },
  }));
}
