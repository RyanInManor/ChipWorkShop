/**
 * 编译诊断排序测试（A2，2026-12-16，R05 审核 #11 的回归测试）：
 * 全角标点的警告和第一条错误同行（或在它前面）时，要排到那条错误前面，
 * 并且把那条语法错的“怎么改”换成指着警告说的话——学生先看到真凶。
 * 纯函数测试，不需要真的起 SDCC。
 */
import { describe, expect, it } from 'vitest';
import type { SdccDiagnostic } from '@sncc/keil2sdcc';
import { reorderDiagnostics } from '../src/compile';

const fullwidthAt = (line: number, col: number): SdccDiagnostic => ({
  severity: 'warning',
  file: 'main.c',
  line,
  column: col,
  code: 'fullwidth',
  message: `第 ${line} 行第 ${col} 个字符是中文分号「；」，要换成英文分号「;」。`,
  zh: `第 ${line} 行第 ${col} 个字符是中文分号「；」，要换成英文分号「;」。`,
});

const syntaxErrorAt = (line: number): SdccDiagnostic => ({
  severity: 'error',
  file: 'main.c',
  line,
  column: 1,
  code: '1',
  message: "syntax error: token -> '}' ; column 1",
  zh: '语法错：编译器在“}”这里读不下去了。',
  hint: 'SDCC 遇到第一个语法错就停了，报的位置常在真正出错的下一行。先对照上一行。',
});

const otherWarningAt = (line: number): SdccDiagnostic => ({
  severity: 'warning',
  file: 'main.c',
  line,
  message: 'warning 126: unreachable code',
  zh: '这里的代码永远执行不到。',
});

describe('reorderDiagnostics（R05 #11）', () => {
  it('同行：全角警告提到语法错前面，语法错的 hint 换成指警告的话', () => {
    const out = reorderDiagnostics([syntaxErrorAt(3), fullwidthAt(3, 12), otherWarningAt(3)]);
    expect(out[0].code).toBe('fullwidth');
    expect(out[0].line).toBe(3);
    expect(out[1].severity).toBe('error');
    expect(out[1].hint).toContain('黄色警告');
    expect(out[1].hint).not.toContain('先对照上一行');
    expect(out[2].message).toContain('unreachable');
  });
  it('警告在错误前面几行时也提前', () => {
    const out = reorderDiagnostics([syntaxErrorAt(5), fullwidthAt(3, 12)]);
    expect(out[0].code).toBe('fullwidth');
    expect(out[1].severity).toBe('error');
  });
  it('全角警告在错误后面时不提前，顺序保持基本规则（错误在前、行号升序）', () => {
    const out = reorderDiagnostics([fullwidthAt(8, 2), syntaxErrorAt(5)]);
    expect(out[0].severity).toBe('error');
    expect(out[1].code).toBe('fullwidth');
    // hint 没被换（没有提前这回事）
    expect(out[0].hint).toContain('先对照');
  });
  it('没有错误时保持错误优先 + 行号排序，且不动原数组', () => {
    const input = [otherWarningAt(9), fullwidthAt(2, 1), otherWarningAt(1)];
    const out = reorderDiagnostics(input);
    expect(out.map((d) => d.line)).toEqual([1, 2, 9]);
    expect(input).toHaveLength(3);
  });
});
