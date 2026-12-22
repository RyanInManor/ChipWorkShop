/**
 * 版本号比较的测试：SNCC 的版本就是「数字.数字.数字」，别的形状一律不认识。
 */
import { describe, expect, it } from 'vitest';
import { compareVersions, isNewerVersion, parseVersion } from '../src/update/version';

describe('版本号比较', () => {
  it('逐段比数字：0.2.0 < 0.3.0 < 0.10.0 < 1.0.0', () => {
    expect(compareVersions('0.2.0', '0.3.0')).toBe(-1);
    expect(compareVersions('0.3.0', '0.2.0')).toBe(1);
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);   // 10 比 9 大，不是字符串比较的 "10" < "9"
    expect(compareVersions('1.0.0', '0.99.99')).toBe(1);
    expect(compareVersions('0.2.0', '0.2.0')).toBe(0);
  });

  it('补零和不带空格的写法一样', () => {
    expect(compareVersions('0.2.0', '0.2.00')).toBe(0);
    expect(compareVersions(' 1.2.3 ', '1.2.3')).toBe(0);
  });

  it('形状不对的一律不认识（null / isNewer=false），宁可少提示也不猜', () => {
    expect(parseVersion('0.2')).toBeNull();
    expect(parseVersion('0.2.0.1')).toBeNull();
    expect(parseVersion('v0.2.0')).toBeNull();
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('0.2.0-beta')).toBeNull();
    expect(parseVersion(null)).toBeNull();
    expect(parseVersion(42)).toBeNull();
    expect(compareVersions('0.2', '0.2.0')).toBeNull();
    expect(compareVersions('0.2.0', '垃圾')).toBeNull();
    expect(isNewerVersion('0.3.0', '垃圾')).toBe(false);
    expect(isNewerVersion('垃圾', '0.3.0')).toBe(false);
  });

  it('超长的数字串不比（精度会丢）', () => {
    expect(parseVersion('1.0.99999999999999999999')).toBeNull();
  });

  it('isNewerVersion 的结论和 compareVersions 一致', () => {
    expect(isNewerVersion('0.3.0', '0.2.0')).toBe(true);
    expect(isNewerVersion('0.2.0', '0.3.0')).toBe(false);
    expect(isNewerVersion('0.2.0', '0.2.0')).toBe(false);
  });
});
