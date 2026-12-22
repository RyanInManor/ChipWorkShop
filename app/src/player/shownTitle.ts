/**
 * 给人看的曲名：去掉「01_」这种内部编号前缀。
 * 播放表里照原文件抄着不改（工程规矩 16），显示的时候再剥。
 */
export function shownTitle(t: { title: string } | null | undefined): string {
  if (!t) return '';
  return t.title.replace(/^\d+_/, '').trim();
}
