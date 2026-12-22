/**
 * 风景署名的小字。
 * Bing 给的版权说明是“标题 (© 作者)”一整串，而标题在它旁边已经显示了一遍，
 * 原样显示就成了“标题 · 标题 (© 作者)”。所以标题重复时只留 © 那一段；别家来源原样显示。
 */
import type { SceneryInfo } from '@sncc/protocol';

export function sceneryCredit(scenery: Pick<SceneryInfo, 'title' | 'credit'> | null | undefined): string {
  const credit = scenery?.credit?.trim();
  if (!credit) return '';
  const title = scenery?.title?.trim();
  if (!title || !credit.startsWith(title)) return credit;
  const rest = credit
    .slice(title.length)
    .replace(/^[\s·•\-—–:：,，]+/, '')
    .replace(/^\((.*)\)$/, '$1')
    .trim();
  return rest || credit;
}
