/**
 * SDCC 报错翻译与输出解析的单测。
 * 测试里用的报错原文全部是本机 SDCC 4.4.0 实跑采集的（采集脚本见 tmp/corpus），不是编的。
 */
import { describe, it, expect } from 'vitest';
import { translateSdccMessage, parseSdccOutput } from '../src/index';

describe('translateSdccMessage：实测原文逐条翻译', () => {
  const cases: Array<[string, RegExp, RegExp?]> = [
    // —— SDCC 编译器 ——
    ["error 1: Syntax error, declaration ignored at 'code'", /不认识.*code/, /Keil 写法/],
    ["error 1: Syntax error, declaration ignored at 'sbit'", /不认识.*sbit/, /Keil 写法/],
    ["error 1: Syntax error, declaration ignored at 'bit'", /不认识.*bit/, /Keil 写法/],
    ["syntax error: token -> 't' ; column 20", /语法错.*第 20 列/],
    ["syntax error: token -> 'code' ; column 20", /语法错/, /Keil 写法/],
    ['error 1: parse error before ";" token', /语法错/],
    ['error 20: Undefined identifier \'P1\'', /P1.*没有定义/, /reg51\.h/],
    ['error 20: Undefined identifier \'x\'', /x.*没有定义/],
    ["error 0: Duplicate symbol 'a', symbol IGNORED", /定义了两次/],
    ['error 177: previously defined here', /第一次定义/],
    ["error 65: function 'f' already has body", /两个函数体/],
    ["error 74: function 'main' undefined", /没有 main/],
    ["error 66: attempt to allocate variable of unknown size 'a'", /大小未知/],
    ['error 2: Initializer element is not a constant expression', /固定常数/],
    ['warning 158: overflow in implicit constant conversion', /超出.*范围/],
    ["warning 147: excess elements in array initializer after 'a'", /初始值比它能装的多/],
    ["warning 147: excess elements in string initializer after 's'", /初始值比它能装的多/],
    ["error 63: 'break/continue' statement out of context", /循环（或 switch）外面/],
    ['error 12: called object is not a function', /不是一个函数/],
    ['error 33: Attempt to assign value to a constant variable (=)', /常量赋值/],
    ["error 26: '_y' not a structure/union member", /没有成员/],
    ['error 23: Array index not an integer', /下标必须是整数/],
    ["error 56: Duplicate label 'case'", /case 的值一样/],
    ["error 57: Label undefined 'nowhere'", /标签没有定义/],
    ['error 58: void function returning value', /void.*return.*值/],
    ["warning 59: function 'f' must return value", /没有 return/],
    ['error 172: storage class not allowed here', /存储类/],
    ['error 102: too few parameters', /实参太少/],
    ['error 101: too many parameters', /实参太多/],
    ['error 47: indirections to different types assignment   from type', /不同类型的指针/],
    ["warning 88: cast of LITERAL value to 'generic' pointer", /数字直接当地址/],
    ['warning 155: converting pointer to integral without a cast', /指针.*赋给.*整数/],
    ["warning 112: function 'foo' implicit declaration", /没声明就用/],
    ["warning 84: 'auto' variable 'foo' may be used before initialization", /没赋初值/],
    ['warning 122: dividing by 0', /除以 0/],
    ['warning 278: return type of function omitted, assuming int', /没写返回类型/],
    ['warning 283: function declarator with no prototype', /\(void\)/],
    ["warning 182: absolute address for sfr 'DPTR2' probably out of range.", /误报/],
    ['warning 180: using ~ on bit/bool/unsigned char, result can be unexpected', /按位取反/],
    ['warning 120: cannot compile more than one source file. file', /一次只编译一个/],
    ['warning 190: ISO C forbids an empty translation unit', /什么都没有/],
    // —— 预处理器（sdcpp）——
    ['fatal error: nosuch.h: No such file or directory', /找不到文件.*nosuch\.h/],
    ['error: unterminated #ifdef', /#endif/],
    ['warning: "X" redefined', /定义了两次/],
    ['error: unterminated comment', /少了结尾的/],
    ['warning: missing terminating " character', /右边的引号/],
    // —— 链接器（ASlink）——
    [
      "?ASlink-Warning-Undefined Global '_missing_fn' referenced by module 'main'",
      /链接时找不到.*missing_fn/,
    ],
    ['?ASlink-Error-Could not get 150 consecutive bytes in internal RAM for area DSEG.', /RAM 放不下.*150/],
    ['?ASlink-Error-Insufficient ROM/EPROM/FLASH memory.', /ROM/],
    ['?ASlink-Message-RAM/ROM/FLASH/... sizes', /链接器提示/],
  ];

  it.each(cases)('翻出来：%s', (raw, zhRe, hintRe) => {
    const t = translateSdccMessage(raw);
    expect(t, '应能翻译：' + raw).not.toBeNull();
    expect(t!.zh).toMatch(zhRe);
    if (hintRe !== undefined) {
      expect(t!.hint ?? '').toMatch(hintRe);
    }
  });

  it('翻不出的返回 null', () => {
    expect(translateSdccMessage('totally unrecognized gibberish here')).toBeNull();
    expect(translateSdccMessage('')).toBeNull();
  });

  it('Keil 漏网的报错：提示改成对学生有用的（Q48：不再叫学生把文件反馈给我们）', () => {
    const t = translateSdccMessage("error 1: Syntax error, declaration ignored at 'xdata'");
    expect(t).not.toBeNull();
    expect(t!.hint).toContain('没有转换成功');
    expect(t!.hint).not.toContain('反馈');
    expect(t!.zh).toContain('xdata');
  });
});

describe('parseSdccOutput：一次完整运行的输出解析', () => {
  it('编译器 + 预处理器 + 链接器混合输出，全部抽成结构化诊断', () => {
    const output = [
      'C:\\Users\\X\\AppData\\Local\\Temp\\sncc-build-1\\main.c:2: error 20: Undefined identifier \'x\'',
      'C:\\Users\\X\\AppData\\Local\\Temp\\sncc-build-1\\main.c:5: syntax error: token -> \';\' ; column 30',
      'C:\\Users\\X\\AppData\\Local\\Temp\\sncc-build-1\\main.c:1:10: fatal error: nosuch.h: No such file or directory',
      '    1 | #include <nosuch.h>',
      '      |          ^~~~~~~~~~~~~~~~~',
      'compilation terminated.',
      '',
      '?ASlink-Warning-Undefined Global \'_foo\' referenced by module \'main\'',
      '?ASlink-Error-Could not get 150 consecutive bytes in internal RAM for area DSEG.',
    ].join('\n');
    const diags = parseSdccOutput(output, 'main.c');
    expect(diags).toHaveLength(5);
    // 临时目录被抹掉，只留显示名
    expect(diags[0].file).toBe('main.c');
    expect(diags[0].line).toBe(2);
    expect(diags[0].code).toBe('20');
    expect(diags[0].severity).toBe('error');
    expect(diags[0].zh).toContain('没有定义');
    expect(diags[1].column).toBe(30);
    expect(diags[2].severity).toBe('error');
    expect(diags[2].zh).toContain('找不到文件');
    // 链接器没有文件和行号
    expect(diags[3].file).toBe('');
    expect(diags[3].line).toBe(0);
    expect(diags[3].zh).toContain('foo'); // 内部符号名 _foo 的前导下划线在中文里去掉
    expect(diags[3].severity).toBe('warning');
    expect(diags[4].severity).toBe('error');
  });

  it('主文件以绝对路径给出时也能抹掉临时目录', () => {
    const dir = 'C:\\Temp\\b2';
    const output = `${dir}\\main.c:3: error 74: function 'main' undefined\n`;
    const diags = parseSdccOutput(output, `${dir}\\main.c`);
    expect(diags).toHaveLength(1);
    expect(diags[0].file).toBe('main.c');
  });

  it('别的头文件路径只留文件名；同一诊断只出现一次', () => {
    const output = [
      'C:\\sdcc\\include\\stdio.h:12: warning 59: function \'f\' must return value',
      'C:\\sdcc\\include\\stdio.h:12: warning 59: function \'f\' must return value',
    ].join('\n');
    const diags = parseSdccOutput(output, 'main.c');
    expect(diags).toHaveLength(1);
    expect(diags[0].file).toBe('stdio.h');
    expect(diags[0].severity).toBe('warning');
  });

  it('不认识的行不硬造诊断', () => {
    const diags = parseSdccOutput('hello world\nASxxxx assembler random line\n', 'main.c');
    expect(diags).toHaveLength(0);
  });
});
