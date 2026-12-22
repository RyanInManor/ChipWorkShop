/**
 * 更新界面这层的纯逻辑测试（updateStore 里不碰网络的几个函数）。
 * 组件长什么样不在 vitest 这套里（见 app/tests/README.md），这里守的是文案和判断的规矩。
 */
import { describe, expect, it } from 'vitest';
import { formatBytes, isUpdateZipName, updateOverlayText } from '../src/update/updateStore';

describe('拖放提示文案 updateOverlayText', () => {
  it('知道版本号就带版本号（拖的是真更新包）', () => {
    expect(updateOverlayText('0.3.0')).toBe('松手，更新到 0.3.0');
  });

  it('读不到版本号（不是芯工坊的 zip / 还没读完）也有话可说', () => {
    expect(updateOverlayText(null)).toBe('松手，更新芯工坊');
  });
});

describe('什么样的文件算更新包 isUpdateZipName', () => {
  it('.zip 才归更新流程管，别的文件还是导入实验那条路', () => {
    expect(isUpdateZipName('芯工坊 SNCC 更新包-v0.3.0.zip')).toBe(true);
    expect(isUpdateZipName('sncc-update-v0.3.0.ZIP')).toBe(true);
    expect(isUpdateZipName('流水灯.sncc.json')).toBe(false);
    expect(isUpdateZipName('包.zip.exe')).toBe(false);
    expect(isUpdateZipName('readme.txt')).toBe(false);
  });
});

describe('字节数给人看的写法 formatBytes', () => {
  it('KB / MB 换算', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(2048 * 1024)).toBe('2.0 MB');
  });
});
