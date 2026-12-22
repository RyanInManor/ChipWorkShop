/**
 * 搜索来源：帮助中心。每一节一条（5 分钟上手、搭电路、常见问题……），选中 = 打开帮助中心并直接停到那一节。
 */
import { HELP_SECTIONS } from '../../help/content';
import { openHelp } from '../../store';
import type { SearchEntry } from '../search';

export default function helpSource(): SearchEntry[] {
  return HELP_SECTIONS.map((s) => ({
    key: `help:${s.id}`,
    title: s.title,
    subtitle: `帮助中心 · ${s.group}`,
    keywords: [s.id],
    group: '帮助',
    run: () => {
      openHelp(s.id);
    },
  }));
}
