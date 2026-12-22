/**
 * 保存对话框那几条小交互的纯逻辑测试（R08 #5 #11 #12 #13 #14）。
 * 这些逻辑在 app/src/projects/naming.ts（不碰 React、不碰本地存储）；界面怎么摆它，
 * 用无头浏览器实测（见 work/A5/summary.md），这里测规则本身。
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_NAME_HINT,
  IMPORT_FILE_HINT,
  NAME_MAX_CHARS,
  conflictFileText,
  formatSize,
  nameLengthHint,
  suggestRename,
} from '../src/projects/naming';

describe('实验名长度（#12：和本机服务一致，60 字）', () => {
  it('上限是 60，和服务端 MAX_NAME_CHARS 一个数', () => {
    expect(NAME_MAX_CHARS).toBe(60);
  });

  it('没到上限不给提示，到了上限给一句', () => {
    expect(nameLengthHint('流水灯')).toBeNull();
    expect(nameLengthHint('甲'.repeat(59))).toBeNull();
    expect(nameLengthHint('甲'.repeat(60))).toContain('60');
    expect(nameLengthHint('甲'.repeat(61))).toContain('60'); // 程序塞进来的超长名字（比如从文件导入的）也要提示
  });
});

describe('空名字提示（#11）', () => {
  it('提示话里有“名字”，别再只把焦点放回去不吭声', () => {
    expect(EMPTY_NAME_HINT).toContain('名字');
    expect(EMPTY_NAME_HINT.length).toBeGreaterThan(4);
  });
});

describe('从文件导入的提示（#13）', () => {
  it('明说要把文件类型选成“所有文件”', () => {
    expect(IMPORT_FILE_HINT).toContain('所有文件');
  });
});

describe('文件大小怎么说', () => {
  it('字节 / KB / MB 三档；不是数或负数回空串', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1024)).toBe('1.0 KB');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(1024 * 1024)).toBe('1.00 MB');
    expect(formatSize(NaN)).toBe('');
    expect(formatSize(-1)).toBe('');
  });
});

describe('同名「覆盖」确认里旧文件的说明（#5）', () => {
  it('带上次保存时间和大小', () => {
    const now = new Date('2026-12-16T14:00:00').getTime();
    const text = conflictFileText({ savedAt: now - 120_000, size: 1536 }, now);
    expect(text).toContain('上次保存');
    expect(text).toContain('2 分钟前');
    expect(text).toContain('1.5 KB');
  });

  it('时间戳坏了也别空着出乱码：大小还在，时间那截省掉', () => {
    const text = conflictFileText({ savedAt: NaN, size: 512 });
    expect(text).not.toContain('上次保存');
    expect(text).toContain('512 B');
  });
});

describe('「换个名字」的自动建议（#14）', () => {
  it('默认填「原名(2)」', () => {
    expect(suggestRename('流水灯', ['流水灯'])).toBe('流水灯(2)');
  });

  it('重了继续往后数，直到没有重的为止', () => {
    const existing = ['流水灯', '流水灯(2)', '流水灯(3)'];
    expect(suggestRename('流水灯', existing)).toBe('流水灯(4)');
  });

  it('建议的名字不和列表里任何一个重（包括当年手动起过的带序号名）', () => {
    const existing = ['作业', '作业(2)', '作业(4)'];
    expect(suggestRename('作业', existing)).toBe('作业(3)');
    expect(suggestRename('作业', [...existing, '作业(3)'])).toBe('作业(5)');
  });

  it('原名快到 60 字时截短原名，保证「原名(2)」整体还在限内，至少留 1 个字', () => {
    const long = '甲'.repeat(60);
    const s = suggestRename(long, [long]);
    expect(Array.from(s).length).toBeLessThanOrEqual(60);
    expect(s.startsWith('甲')).toBe(true);
    expect(s.endsWith('(2)')).toBe(true);
    // 60 个字全是 emoji 也一样（按字符数截，不劈开半个 emoji）
    const emoji = '😀'.repeat(60);
    const s2 = suggestRename(emoji, [emoji]);
    expect(Array.from(s2).length).toBeLessThanOrEqual(60);
    expect([...s2].every((ch) => /[\ud800-\udfff]/.test(ch) || /[()2]/.test(ch))).toBe(true);
  });

  it('原名两边带空格先去掉；空的原名回空串（调用方不该走到这一步）', () => {
    expect(suggestRename('  流水灯  ', ['流水灯'])).toBe('流水灯(2)');
    expect(suggestRename('   ', ['x'])).toBe('');
  });
});
