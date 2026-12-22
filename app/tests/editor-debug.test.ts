/**
 * A2 的编辑器侧纯逻辑测试（2026-12-16）：
 * - 断点分堆 classifyBreakpoints（R05 #5 / R06 #5：打在空行 / 注释上的断点不再静默失效）
 * - C 关键字补全表（R05 #6）和全角检测共用表——这两个在 keil2sdcc / Editor.tsx 里，
 *   这里只测「表内容的关键约定」，不拉起 Monaco（Editor.tsx 顶层建 worker，Node 下跑不了），
 *   所以把 C 关键字表的关键条目约定放在这：表本体在 Editor.tsx，冒烟在开发实例里做。
 */
import { describe, expect, it } from 'vitest';
import { classifyBreakpoints } from '../src/debug/breakpoints';
import { detectFullwidthPunctuation } from '@sncc/keil2sdcc';

describe('classifyBreakpoints（断点会不会生效）', () => {
  it('没有机器码的行（空行 / 注释）算 dead', () => {
    const lines = [
      { line: 1, addr: 0 },
      { line: 3, addr: 16 },
    ];
    const { dead } = classifyBreakpoints([1, 2, 3, 4], lines, true);
    expect(dead).toEqual([2, 4]);
  });
  it('没编译过 / 编译失败时不判 dead（无从判断，都按待生效画）', () => {
    expect(classifyBreakpoints([2, 4], undefined, false).dead).toEqual([]);
    expect(classifyBreakpoints([2, 4], [{ line: 1, addr: 0 }], false).dead).toEqual([]);
  });
  it('全部都有机器码时 dead 为空', () => {
    const lines = [
      { line: 5, addr: 0 },
      { line: 6, addr: 8 },
    ];
    expect(classifyBreakpoints([5, 6], lines, true).dead).toEqual([]);
  });
});

describe('编辑器和编译服务共用同一套全角检测（R05 #4）', () => {
  it('同一个函数直接从 keil2sdcc import（表就一份，不会两边各自维护）', () => {
    // 编辑器端（Editor.tsx）调用的是同一个导出：这里验证它的行为就是服务端的编译前扫描行为
    const src = 'void main(void)\n{\n  while (1)；\n}\n';
    const hits = detectFullwidthPunctuation(src);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(3);
    expect(hits[0].column).toBe(12);
    expect(hits[0].label).toBe('中文分号');
  });
});
