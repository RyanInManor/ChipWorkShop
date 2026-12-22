/**
 * SNCC · 编译前端（@sncc/keil2sdcc）对外的接口约定。
 * 使用方：本机编译服务（service/）和界面（app/）。这个文件是约定，改它之前先和主会话说。
 */

export type Dialect = 'keil' | 'sdcc';

export type FindingKind =
  | 'sbit'
  | 'sfr'
  | 'interrupt'
  | 'using'
  | 'storage'
  | 'bdata'
  | 'at'
  | 'pragma'
  | 'include'
  | 'other';

/** 转换器做的一处改动（给界面“转换说明”面板看：课本上的哪一行被改成了什么） */
export interface Finding {
  /** 原始源码行号（1 起） */
  line: number;
  kind: FindingKind;
  /** 中文说明：原来是什么、改成了什么、为什么 */
  detail: string;
}

/** 转换器自己发现的、用户需要知道的问题 */
export interface ConverterDiagnostic {
  line: number;
  column?: number;
  severity: 'error' | 'warning';
  /** 中文：为什么编译一定会失败 / 可能有问题 */
  message: string;
  /** 怎么改 */
  hint?: string;
}

export interface ConvertInput {
  /** 文件名，只用于报错信息；默认 main.c */
  filename?: string;
  /** 用户在编辑器里写的原始源码（UTF-8 文本） */
  source: string;
}

export interface ConvertResult {
  /** 检测到的方言 */
  dialect: Dialect;
  /** 有没有做任何改动 */
  changed: boolean;
  /** 给 SDCC 的源码。必须和输入行数一一对应（同一条语句转换前后在同一行），界面才能把报错对回编辑器 */
  source: string;
  findings: Finding[];
  diagnostics: ConverterDiagnostic[];
}

/** 一条 SDCC 诊断（编译器输出 + 翻好的中文） */
export interface SdccDiagnostic {
  severity: 'error' | 'warning';
  /** 相对文件名（主文件就是用户看到的那个名字） */
  file: string;
  line: number;
  column?: number;
  /** SDCC 的编号，如 "180" */
  code?: string;
  /** SDCC 原文 */
  message: string;
  /** 中文解释 */
  zh: string;
  /** 怎么改 */
  hint?: string;
}

/** 检测源码是哪种方言（看有没有 Keil 专属写法） */
export declare function detectDialect(source: string): Dialect;

/**
 * Keil C51 写法 → SDCC 写法。纯函数、不读写磁盘。
 * 已经是 SDCC 写法的源码必须原样返回（changed=false）；两种写法混着写的只改 Keil 的部分。
 */
export declare function convertKeilToSdcc(input: ConvertInput): ConvertResult;

/**
 * 兼容头文件（给 SDCC 用的 include 目录内容）：键是文件名（reg51.h / reg52.h / at89x51.h /
 * at89x52.h / intrins.h / absacc.h / stdint.h 等），值是文件全文。
 * 学生 #include <reg52.h> 这一行不用改，靠这些头文件让 SDCC 认得 P0、EA、P1_0 这些名字。
 */
export declare const COMPAT_HEADERS: Readonly<Record<string, string>>;

/** 把一条 SDCC 的诊断原文翻成中文解释 + 怎么改；翻不了返回 null */
export declare function translateSdccMessage(message: string): { zh: string; hint?: string } | null;

/**
 * 解析一次 SDCC 运行的完整输出（编译器 + 汇编器 + 链接器），抽成结构化诊断。
 * @param mainFile 主文件名（比如 "main.c"）：它所在的临时目录路径要被抹掉，只留这个显示名
 * @param source 学生写的原始源码（可省）。给了才做两条需要看源码的特判：
 *   reg51.h 里用 T2 寄存器 → 直说换 reg52.h；「是不是 P1？」大小写建议（Q48）
 */
export declare function parseSdccOutput(output: string, mainFile: string, source?: string): SdccDiagnostic[];
