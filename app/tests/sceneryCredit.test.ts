// 风景署名小字的拼法（app/src/sceneryCredit.ts）
import { describe, expect, it } from 'vitest';
import { sceneryCredit } from '../src/sceneryCredit';

describe('sceneryCredit：风景署名小字', () => {
  it('Bing 的“标题 (© 作者)”：标题在旁边已经显示过，只留 © 那一段', () => {
    const s = {
      title: '日出时的云杉林与群山，波克卢卡，斯洛文尼亚',
      credit: '日出时的云杉林与群山，波克卢卡，斯洛文尼亚 (© 24K-Production/Alamy)',
    };
    expect(sceneryCredit(s)).toBe('© 24K-Production/Alamy');
  });

  it('署名和标题不是重复的：原样显示', () => {
    expect(sceneryCredit({ title: '雪后的森林', credit: '摄影：李四 · CC BY 2.0' })).toBe('摄影：李四 · CC BY 2.0');
    expect(sceneryCredit({ title: '雪后的森林', credit: 'CC0' })).toBe('CC0');
  });

  it('没有署名 / 没有风景：空串', () => {
    expect(sceneryCredit({ title: '雪后的森林' })).toBe('');
    expect(sceneryCredit(null)).toBe('');
    expect(sceneryCredit(undefined)).toBe('');
  });

  it('去掉标题后什么都没剩：宁可整串显示，也不把署名弄丢', () => {
    expect(sceneryCredit({ title: '同一句话', credit: '同一句话' })).toBe('同一句话');
  });
});
