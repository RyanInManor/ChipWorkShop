/**
 * 搜索来源：设置项。常用的开关和主题直接从搜索里改（改完搜索面板自己收起来，当场看得到效果）；
 * 皮肤也算设置。音量这类要拖滑块的就不列了，去顶栏的设置里调。
 */
import { setSettings } from '../../store';
import { setSkin, SKIN_LIST } from '../../skins';
import type { SearchEntry } from '../search';

export default function settingsSource(): SearchEntry[] {
  const items: SearchEntry[] = [
    {
      key: 'setting:theme-light',
      title: '浅色主题',
      subtitle: '界面换成浅色',
      keywords: ['qianse', 'light', 'theme', 'zhuti', '浅色', '白色', '亮', '主题'],
      group: '设置',
      run: () => setSettings({ theme: 'light' }),
    },
    {
      key: 'setting:theme-dark',
      title: '深色主题',
      subtitle: '界面换成深色',
      keywords: ['shense', 'dark', 'theme', 'zhuti', '深色', '黑色', '暗', '主题'],
      group: '设置',
      run: () => setSettings({ theme: 'dark' }),
    },
    {
      key: 'setting:sfx-on',
      title: '开启操作音效',
      subtitle: '编译、放元件这些动作有提示音',
      keywords: ['yinxiao', 'sfx', 'kai', '声音', '开', '音效'],
      group: '设置',
      run: () => setSettings({ sfxOn: true }),
    },
    {
      key: 'setting:sfx-off',
      title: '关闭操作音效',
      subtitle: '动作时不响',
      keywords: ['yinxiao', 'sfx', 'jingyin', '静音', '关', '音效'],
      group: '设置',
      run: () => setSettings({ sfxOn: false }),
    },
    {
      key: 'setting:music-on',
      title: '开机自动放音乐',
      subtitle: '打开芯工坊就放轻音乐',
      keywords: ['yinyue', 'music', 'kai', '音乐', '开'],
      group: '设置',
      run: () => setSettings({ musicAutoplay: true }),
    },
    {
      key: 'setting:music-off',
      title: '开机不放音乐',
      subtitle: '打开芯工坊先不响',
      keywords: ['yinyue', 'music', 'guan', '静音', '音乐', '关'],
      group: '设置',
      run: () => setSettings({ musicAutoplay: false }),
    },
  ];
  for (const s of SKIN_LIST) {
    items.push({
      key: `setting:skin-${s.id || 'default'}`,
      title: `皮肤：${s.name}`,
      subtitle: s.hint,
      keywords: ['pifu', 'skin', '皮肤', s.id, s.name].filter(Boolean),
      group: '设置',
      run: () => setSkin(s.id),
    });
  }
  return items;
}
