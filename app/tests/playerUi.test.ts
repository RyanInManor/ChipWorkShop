import { describe, expect, it } from 'vitest';
import { shownTitle } from '../src/player/shownTitle';

describe('曲名的显示（去掉内部编号前缀）', () => {
  it('去掉「数字 + 下划线」的前缀', () => {
    expect(shownTitle({ title: "01_Significance - Nothing - J'Nique Nicole" })).toBe("Significance - Nothing - J'Nique Nicole");
    expect(shownTitle({ title: '34_Widespread Illness' })).toBe('Widespread Illness');
  });

  it('没有前缀的曲名原样显示；名字中间的数字不动', () => {
    expect(shownTitle({ title: 'Clair-Obscur' })).toBe('Clair-Obscur');
    expect(shownTitle({ title: 'Minus Sixty One' })).toBe('Minus Sixty One');
    expect(shownTitle({ title: 'Part 2_夜' })).toBe('Part 2_夜');
  });

  it('没有曲子时是空串（不显示 undefined）', () => {
    expect(shownTitle(null)).toBe('');
    expect(shownTitle(undefined)).toBe('');
  });
});
