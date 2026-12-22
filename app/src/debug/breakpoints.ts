/**
 * 断点的“行 → 会不会生效”分堆（A2，2026-12-16，R05 #5 / R06 #5 的配套）。
 * 放在独立文件里是为了测试不用拉起 Monaco（Editor.tsx 顶层会建 worker，Node 下跑不了）。
 */

/** 编译结果里的“源码行 → 第一条机器码地址”（CompileResponse.lines 的形状，这里只关心行号） */
export interface CompiledLine {
  line: number;
  addr: number;
}

/**
 * 断点分堆：dead = 这一行编译后没有对应的机器码（空行、注释行、只有花括号的行），
 * 程序跑到这里不会停——编辑器把它画成空心灰点并提示，不再静默丢弃。
 * @param breakpointLines 编辑器里打了断点的行号
 * @param lines 编译结果的行→地址表；undefined = 没有可用的编译结果
 * @param compiled 这次编译是否成功（失败时行→地址表不可信，断点都按“待生效”画）
 */
export function classifyBreakpoints(
  breakpointLines: number[],
  lines: CompiledLine[] | undefined,
  compiled: boolean,
): { dead: number[] } {
  const withCode = new Set((lines ?? []).map((l) => l.line));
  return { dead: compiled ? breakpointLines.filter((l) => !withCode.has(l)) : [] };
}
