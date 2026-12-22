/**
 * 搜索来源：例程。自带的（examples/EXAMPLES）+ 老师导入的（shared.ts 里的 extraExamples）都能搜到；
 * 关键词（拼音首字母、俗称）在 search/exampleEntries.ts。选中 → 进工作台并载入例程。
 */
import { EXAMPLES } from '../../examples';
import { loadExample } from '../../actions';
import { appStore, notify } from '../../store';
import { allExamples } from '../shared';
import { exampleKeywords } from '../../search/exampleEntries';
import type { SearchEntry } from '../search';
import type { Example } from '../../examples/types';

/** 进工作台再载入（顺序照 Home.md 的约定：先切视图，再载例程）；载入失败要有提示 */
async function openExample(ex: Example): Promise<void> {
  appStore.set({ view: 'work' });
  try {
    const ok = await loadExample(ex.name, ex.project);
    if (!ok) notify('info', '现在的实验还没保存，例程换不了。先点顶栏「保存」，再从搜索里载一次。');
  } catch {
    notify('error', `例程「${ex.name}」没载进来。再试一次，还不行就重启芯工坊。`);
  }
}

export default function exampleSource(): SearchEntry[] {
  return allExamples(EXAMPLES).map((ex) => ({
    key: `example:${ex.id}`,
    title: ex.name,
    subtitle: ex.desc,
    keywords: exampleKeywords(ex),
    group: '例程',
    run: () => {
      void openExample(ex);
    },
  }));
}
