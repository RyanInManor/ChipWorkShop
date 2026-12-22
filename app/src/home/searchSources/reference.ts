/**
 * 全局搜索来源：资料速查的每一节、每个小节、每个关键字都登记成条目。
 * 选中 = 打开资料面板并跳到那一节（openReference 在 app/src/reference/state.ts）。
 */
import { refSearchItems } from '../../reference/data';
import { openReference } from '../../reference/state';
import type { SearchEntry } from '../search';

const source = (): SearchEntry[] =>
  refSearchItems().map((item) => ({
    key: `reference:${item.anchor}`,
    title: item.title,
    subtitle: item.subtitle,
    keywords: item.keywords,
    group: '资料',
    run: () => openReference(item.anchor),
  }));

export default source;
