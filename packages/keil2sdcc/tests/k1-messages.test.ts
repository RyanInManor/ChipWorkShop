/**
 * K1（SDCC 报错中文化增强）的测试。
 * 表驱动里的每一条“SDCC 原文”都是本机 SDCC 4.4.0 对 fixtures/k1-e01~e30（及 work/k1/probe
 * 的 p16/p19/p20 探针）真跑出来的原样输出，不是编的；采集脚本见 work/k1/collect.mjs，
 * 语料原文存 work/k1/corpus/*.out.txt。
 *
 * 三个部分：
 *  1) 真实原文逐条：解析 → 行号（含修正）→ 中文关键词 → hint 关键词；
 *  2) 全角标点检测 detectFullwidthPunctuation（位置、中文名、成句提示）；
 *  3) 真 SDCC 全量扫描：把 30 个 k1- fixtures 全部编译一遍，断言每条 error/warning 都被翻译。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSdccOutput, translateSdccMessage, detectFullwidthPunctuation, COMPAT_HEADERS } from '../src/index';

// ---------------------------------------------------------------------------
// 1) 真实原文逐条（原文 → 期望行号/中文/hint）
// ---------------------------------------------------------------------------

interface CorpusCase {
  /** 用例名（fixture 名） */
  name: string;
  /** SDCC 原样输出的一行（文件名就是 fixture 名，路径前缀在服务里会被抹掉） */
  raw: string;
  /** SDCC 报的行号 */
  reported: number;
  /** 修正后期望的行号；缺省 = 不修正（等于 reported） */
  fixed?: number;
  zhRe: RegExp;
  hintRe?: RegExp;
}

const CORPUS_CASES: CorpusCase[] = [
  // —— 语法错（行号规则见 sdcc-messages.ts 顶部的实测规则表）——
  { name: 'e01缺分号(报下一行)', raw: "k1-e01-missing-semi.c:6: syntax error: token -> 'for' ; column 7", reported: 6, zhRe: /语法错.*“for”.*第 7 列/, hintRe: /上一行/ },
  { name: 'e02缺右括号(同行报;)', raw: "k1-e02-missing-paren.c:13: syntax error: token -> ';' ; column 18", reported: 13, zhRe: /语法错/, hintRe: /上一行/ },
  { name: 'e03缺右花括号(读到EOF)', raw: "k1-e03-missing-brace.c:10: syntax error: token -> '' ; column 0", reported: 10, zhRe: /右花括号.*没闭合|没闭合/, hintRe: /\{ 和 \}/ },
  { name: 'e06 P1^0直接当引脚(同行)', raw: "k1-e06-pin-caret.c:6: syntax error: token -> '=' ; column 10", reported: 6, zhRe: /语法错/ },
  { name: 'e16连锁错(行首{,漂移+3不改)', raw: "k1-e16-keyword-typo.c:6: syntax error: token -> '{' ; column 1", reported: 6, zhRe: /行首的 \{/, hintRe: /被跳过/ },
  { name: 'e24全角分号(token含全角)', raw: "k1-e24-fw-semicolon.c:5: syntax error: token -> '；' ; column 26", reported: 5, zhRe: /中文全角字符.*中文分号「；」/, hintRe: /课本/ },
  // —— 未定义 / 重复定义 ——
  { name: 'e04变量没声明', raw: "k1-e04-undeclared-var.c:7: error 20: Undefined identifier 'led_tab'", reported: 7, zhRe: /led_tab.*没有定义/, hintRe: /led_tab.*拼错/ },
  { name: 'e04连带([]套在没定义的名字上)', raw: "k1-e04-undeclared-var.c:7: error 22: Array or pointer required for '[]' operation", reported: 7, zhRe: /下标/, hintRe: /没有定义/ },
  { name: 'e05函数名拼错(隐式声明)', raw: "k1-e05-typo-call.c:13: warning 112: function 'dely' implicit declaration", reported: 13, zhRe: /dely.*没声明/, hintRe: /dely.*拼错/ },
  { name: 'e05函数名拼错(连带实参数目错)', raw: "k1-e05-typo-call.c:13: error 101: too many parameters", reported: 13, zhRe: /实参太多/, hintRe: /implicit declaration|拼错/ },
  { name: 'e07重复定义(主条目)', raw: "k1-e07-dup-var.c:4: error 0: Duplicate symbol 'count', symbol IGNORED", reported: 4, zhRe: /count.*定义了两次/ },
  { name: 'e07重复定义(177指向第一次)', raw: "k1-e07-dup-var.c:3: error 177: previously defined here", reported: 3, zhRe: /第一次定义/ },
  { name: 'e08函数写了两个体', raw: "k1-e08-dup-func.c:8: error 65: function 'delay' already has body", reported: 8, zhRe: /delay.*两个函数体/ },
  // —— 参数 / 返回值 ——
  { name: 'e09实参太少', raw: "k1-e09-too-few-args.c:11: error 102: too few parameters", reported: 11, zhRe: /实参太少/ },
  { name: 'e10实参太多', raw: "k1-e10-too-many-args.c:11: error 101: too many parameters", reported: 11, zhRe: /实参太多/ },
  { name: 'e11数字传给指针参数', raw: "k1-e11-arg-type-mismatch.c:13: warning 88: cast of LITERAL value to 'generic' pointer", reported: 13, zhRe: /数字直接当地址/, hintRe: /参数是指针/ },
  { name: 'e12 Main写成大写', raw: "k1-e12-main-caps.c:8: error 74: function 'main' undefined", reported: 8, zhRe: /没有 main/, hintRe: /main/ },
  { name: 'e23返回类型不匹配', raw: "k1-e23-ret-mismatch.c:5: warning 59: function 'get_mode' must return value", reported: 5, zhRe: /get_mode.*没有 return/, hintRe: /改成 return/ },
  // —— 预处理 / 注释 / 字符串 ——
  { name: 'e13头文件不存在', raw: 'k1-e13-missing-include.c:2:10: fatal error: atxxxxx.h: No such file or directory', reported: 2, zhRe: /找不到文件.*atxxxxx\.h/, hintRe: /reg52\.h/ },
  { name: 'e14注释没闭合', raw: 'k1-e14-unterminated-comment.c:3:1: error: unterminated comment', reported: 3, zhRe: /块注释/, hintRe: /\*\// },
  { name: 'e15字符常量用双引号', raw: "k1-e15-char-double-quote.c:6: error 47: indirections to different types assignment   from type", reported: 6, zhRe: /不同类型的指针/, hintRe: /单引号/ },
  { name: 'e25全角引号被吞后误报A未定义(误导案例)', raw: "k1-e25-fw-quotes.c:5: error 20: Undefined identifier 'A'", reported: 5, zhRe: /A.*没有定义/ },
  { name: 'e26全角括号连进名字', raw: "k1-e26-fw-paren.c:10: error 20: Undefined identifier 'delay（200）'", reported: 10, zhRe: /混进了中文左括号「（」.*中文右括号「）」/, hintRe: /英文半角/ },
  { name: 'e27全角冒号连进名字', raw: "k1-e27-fw-colon.c:6: error 20: Undefined identifier 'i：0'", reported: 6, zhRe: /中文冒号「：」/, hintRe: /英文半角/ },
  // —— 关键字 / 存储类 / 中断 ——
  { name: 'e16 unsigned拼错(声明被跳过)', raw: "k1-e16-keyword-typo.c:3: error 1: Syntax error, declaration ignored at 'unsiged'", reported: 3, zhRe: /unsiged/, hintRe: /拼错/ },
  { name: 'e16连带(返回类型省略警告)', raw: "k1-e16-keyword-typo.c:3: warning 278: return type of function omitted, assuming int", reported: 3, zhRe: /没写返回类型/ },
  { name: 'e20存储类写错位置', raw: "k1-e20-code-local.c:3: error 1: Syntax error, declaration ignored at 'x'", reported: 3, zhRe: /“x”/, hintRe: /位置/ },
  { name: 'e20连带(同行报;)', raw: "k1-e20-code-local.c:3: syntax error: token -> ';' ; column 24", reported: 3, zhRe: /语法错/ },
  { name: 'e17中断函数带参数', raw: 'k1-e17-interrupt-no-num.c:5: error 72: interrupt routine cannot have arguments, arguments ignored', reported: 5, zhRe: /中断函数不能带参数/, hintRe: /全局变量/ },
  { name: 'e18中断号用了变量', raw: 'k1-e18-interrupt-bad-num.c:5: error 2: Initializer element is not a constant expression', reported: 5, zhRe: /固定常数/, hintRe: /__interrupt/ },
  // —— 指针 / 警告类 ——
  { name: 'e19指针没初始化就赋值', raw: "k1-e19-uninit-ptr.c:6: warning 84: 'auto' variable 'p' may be used before initialization", reported: 6, zhRe: /p.*没赋初值/, hintRe: /&x/ },
  { name: 'e21 return后死代码', raw: 'k1-e21-unreachable.c:6: warning 126: unreachable code', reported: 6, zhRe: /永远执行不到/, hintRe: /return/ },
  { name: 'e22无符号恒假比较', raw: 'k1-e22-unused-static.c:6: warning 94: comparison is always false due to limited range of data type', reported: 6, zhRe: /永远不成立|永远成立/, hintRe: /unsigned int/ },
  { name: 'e22恒假分支里的死代码(+1指向死代码体)', raw: 'k1-e22-unused-static.c:7: warning 126: unreachable code', reported: 7, zhRe: /永远执行不到/ },
  // —— 其它 ——
  { name: 'e28数组没写长度', raw: "k1-e28-arr-nosize.c:3: error 66: attempt to allocate variable of unknown size 'tab'", reported: 3, zhRe: /tab.*大小未知/, hintRe: /tab\[10\]/ },
  { name: 'e29给const赋值', raw: 'k1-e29-const-assign.c:6: error 33: Attempt to assign value to a constant variable (=)', reported: 6, zhRe: /常量赋值/ },
  { name: 'e30除以0', raw: 'k1-e30-div-zero.c:7: warning 122: dividing by 0', reported: 7, zhRe: /除以 0/ },
  // —— 行号修正：探针 p19/p20（work/k1/probe，未入 fixtures）——
  { name: 'p19缺分号遇行首}(唯一减一行形态)', raw: "k1-p19.c:6: syntax error: token -> '}' ; column 1", reported: 6, fixed: 5, zhRe: /语法错/ },
  { name: 'p20行中的}不减一行(反例)', raw: "k1-p20.c:6: syntax error: token -> '}' ; column 25", reported: 6, zhRe: /语法错/ },
];

describe('K1 语料逐条：解析 → 行号(含修正) → 中文 → hint', () => {
  it.each(CORPUS_CASES)('$name', (c: CorpusCase) => {
    const diags = parseSdccOutput(c.raw + '\n', c.raw.replace(/:.*$/, ''));
    expect(diags, '应解析出一条诊断：' + c.raw).toHaveLength(1);
    const d = diags[0];
    expect(d.severity, '错误级别').toBe(/warning/.test(c.raw) ? 'warning' : 'error');
    expect(d.line, '行号（含修正）').toBe(c.fixed ?? c.reported);
    expect(d.zh, '中文翻译不应为空').not.toBe('');
    expect(d.zh).toMatch(c.zhRe);
    if (c.hintRe !== undefined) {
      expect(d.hint ?? '', '应有改法提示：' + c.raw).toMatch(c.hintRe);
    }
  });

  it('同一输出里多条诊断都保留（e16：警告+被跳过+连锁语法错）', () => {
    const raw = [
      "k1-e16-keyword-typo.c:3: warning 278: return type of function omitted, assuming int",
      "k1-e16-keyword-typo.c:3: error 1: Syntax error, declaration ignored at 'unsiged'",
      "k1-e16-keyword-typo.c:6: syntax error: token -> '{' ; column 1",
    ].join('\n');
    const diags = parseSdccOutput(raw, 'k1-e16-keyword-typo.c');
    expect(diags).toHaveLength(3);
    expect(diags.every((d) => d.zh !== '')).toBe(true);
  });

  it('走全角专项的语法错在 Keil 泄漏检查里不被误标', () => {
    const t = translateSdccMessage("syntax error: token -> '；' ; column 26");
    expect(t).not.toBeNull();
    expect(t!.hint).toContain('课本');
  });
});

// ---------------------------------------------------------------------------
// 2) 全角标点检测 detectFullwidthPunctuation
// ---------------------------------------------------------------------------

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
function fixtureSource(name: string): string {
  return readFileSync(join(fixturesDir, name), 'utf8');
}

describe('detectFullwidthPunctuation：代码位置的全角标点（注释/字符串里不算）', () => {
  it('全角分号：定位到第 5 行第 24 个字符', () => {
    const hits = detectFullwidthPunctuation(fixtureSource('k1-e24-fw-semicolon.c'));
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(5);
    expect(hits[0].column).toBe(24);
    expect(hits[0].char).toBe('；');
    expect(hits[0].label).toBe('中文分号');
    expect(hits[0].message).toMatch(/第 5 行第 24 个字符是中文分号「；」.*英文分号「;」/);
  });

  it('中文弯引号（课本复制最常见的坑）：给出英文双引号建议', () => {
    const hits = detectFullwidthPunctuation(fixtureSource('k1-e25-fw-quotes.c'));
    expect(hits).toHaveLength(2);
    expect(hits[0].line).toBe(5);
    expect(hits[0].label).toBe('中文左双引号');
    expect(hits[1].label).toBe('中文右双引号');
    expect(hits[0].suggest).toContain('英文双引号');
  });

  it('全角括号：一行两个都报', () => {
    const hits = detectFullwidthPunctuation(fixtureSource('k1-e26-fw-paren.c'));
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.label).join('+')).toMatch(/左括号.*右括号/);
    expect(hits[0].line).toBe(10);
  });

  it('全角冒号', () => {
    const hits = detectFullwidthPunctuation(fixtureSource('k1-e27-fw-colon.c'));
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(6);
    expect(hits[0].label).toBe('中文冒号');
  });

  it('注释和字符串里的中文/全角不报（那是合法的）', () => {
    const src = [
      '/* 中文注释里有全角标点：；， “” */',
      '// 行注释也有：分号；',
      'void main(void) {',
      '    unsigned char s[] = "你好"；', // 字符串里的中文合法，行尾的全角分号在代码位置要报
      '}',
    ].join('\n');
    const hits = detectFullwidthPunctuation(src);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(4);
    expect(hits[0].label).toBe('中文分号');
  });

  it('全角空格和全角数字也抓', () => {
    const src = 'void main(void)\n{\n\u3000\u3000unsigned char\uFF11x;\n}';
    const hits = detectFullwidthPunctuation(src);
    expect(hits.some((h) => h.label === '全角空格')).toBe(true);
    expect(hits.some((h) => h.char === '１')).toBe(true);
  });

  it('30 个 k1 fixtures 里，只有 4 个全角用例命中，其余干净', () => {
    const names = readdirSync(fixturesDir).filter((f) => /^k1-.*\.c$/.test(f)).sort();
    const withHits = names.filter((n) => detectFullwidthPunctuation(fixtureSource(n)).length > 0);
    expect(withHits).toEqual([
      'k1-e24-fw-semicolon.c',
      'k1-e25-fw-quotes.c',
      'k1-e26-fw-paren.c',
      'k1-e27-fw-colon.c',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 3) 真 SDCC 全量扫描：30 个 fixtures 全部编译，每条 error/warning 都必须被翻译
// ---------------------------------------------------------------------------

const SDCC_BIN = resolve(process.env['USERPROFILE'] ?? process.env['HOME'] ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin');
const SDCC_EXE = join(SDCC_BIN, process.platform === 'win32' ? 'sdcc.exe' : 'sdcc');
const hasSdcc = existsSync(SDCC_EXE);

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildRoot = join(pkgRoot, 'tmp', 'k1-build');

/** 照 service/src/compile.ts 的 COMMON_FLAGS（+ small 模型默认分支） */
const COMMON_FLAGS = ['-mmcs51', '--std-sdcc99', '--model-small', '--iram-size', '256', '--code-size', '8192', '--disable-warning', '182'];

if (!hasSdcc) {
  it('SDCC 未安装，真编译扫描跳过（其余纯逻辑测试照常跑）', () => {
    expect(hasSdcc).toBe(false);
  });
} else {
  describe('真 SDCC 全量扫描（fixtures/k1-*，参数照 compile.ts）', () => {
    beforeAll(() => {
      rmSync(buildRoot, { recursive: true, force: true });
    });

    const names = readdirSync(fixturesDir).filter((f) => /^k1-.*\.c$/.test(f)).sort();

    it.each(names)('%s：编译出诊断且全部有中文', (name: string) => {
      const stem = name.replace(/\.c$/, '');
      const dir = join(buildRoot, stem);
      const inc = join(dir, 'include');
      mkdirSync(inc, { recursive: true });
      for (const [h, body] of Object.entries(COMPAT_HEADERS)) {
        writeFileSync(join(inc, h), body);
      }
      copyFileSync(join(fixturesDir, name), join(dir, name));

      const env = { ...process.env };
      env['PATH'] = SDCC_BIN + delimiter + (env['PATH'] ?? '');
      const res = spawnSync(SDCC_EXE, [...COMMON_FLAGS, '-I', 'include', name], {
        cwd: dir,
        env,
        encoding: 'utf8',
        timeout: 90_000,
        windowsHide: true,
      });
      const output = `${res.stdout ?? ''}${res.stderr ?? ''}`.split(dir).join('');
      const diags = parseSdccOutput(output, name);
      expect(diags.length, '该用例至少应产出一条诊断：\n' + output).toBeGreaterThan(0);
      const untranslated = diags.filter((d) => d.zh === '');
      expect(untranslated, '以下诊断没有翻成中文：\n' + output).toEqual([]);
    });
  });
}
