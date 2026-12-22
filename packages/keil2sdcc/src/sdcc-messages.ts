/**
 * SDCC 输出 → 结构化诊断 + 中文解释。
 * 规则全部对着本机 SDCC 4.4.0 的真实输出写的（采集过程见 tmp/corpus 与 work/k1 的
 * fixtures/k1-e01~e30 逐个实测），不是凭空猜的；每条规则给中文解释和“怎么改”。
 * 翻不出的返回 null（parseSdccOutput 里 zh 置空，界面显示原文）。
 */
import type { SdccDiagnostic } from './types';
import { COMPAT_HEADER_SYMBOLS } from './compat-headers';

// ---------------------------------------------------------------------------
// 全角标点检测：学生从课本 PDF / 网页复制代码时最容易混进中文标点。
// SDCC 对不同全角字符的行为不一样（都实测过，见 work/k1/corpus）：
//   ；：会被当成一个怪 token 报 syntax error（k1-e24）；
//   （）：会连着数字一起被当成标识符名，报 error 20（k1-e26）；
//   “ ”：会被编译器静默吞掉，然后在别的名字上误报（k1-e25：报“A 没有定义”）。
// 所以除了翻译报错，还导出 detectFullwidthPunctuation 在编译前直接扫源码。
// ---------------------------------------------------------------------------

/** 一个全角标点的位置和说明 */
export interface FullwidthHit {
  /** 行号（1 起） */
  line: number;
  /** 该行第几个字符（1 起，按字符数，和编辑器一致） */
  column: number;
  /** 那个全角字符 */
  char: string;
  /** 中文名，如“中文分号” */
  label: string;
  /** 要换成什么，如“英文分号「;」” */
  suggest: string;
  /** 成品提示句，可直接展示给学生 */
  message: string;
}

const FULLWIDTH_MAP: Readonly<Record<string, { label: string; suggest: string }>> = {
  '，': { label: '中文逗号', suggest: '英文逗号「,」' },
  '、': { label: '顿号', suggest: '英文逗号「,」' },
  '；': { label: '中文分号', suggest: '英文分号「;」' },
  '：': { label: '中文冒号', suggest: '英文冒号「:」' },
  '？': { label: '中文问号', suggest: '英文问号「?」或删掉' },
  '！': { label: '中文叹号', suggest: '英文叹号「!」或删掉' },
  '（': { label: '中文左括号', suggest: '英文左括号「(」' },
  '）': { label: '中文右括号', suggest: '英文右括号「)」' },
  '“': { label: '中文左双引号', suggest: '英文双引号「"」' },
  '”': { label: '中文右双引号', suggest: '英文双引号「"」' },
  '‘': { label: "中文左单引号", suggest: "英文单引号「'」" },
  '’': { label: "中文右单引号", suggest: "英文单引号「'」" },
  '【': { label: '中文中括号', suggest: '英文中括号「[」' },
  '】': { label: '中文右中括号', suggest: '英文中括号「]」' },
  '《': { label: '书名号', suggest: '英文小于号「<」或删掉' },
  '》': { label: '书名号', suggest: '英文大于号「>」或删掉' },
  '〈': { label: '单书名号', suggest: '英文小于号「<」或删掉' },
  '〉': { label: '单书名号', suggest: '英文大于号「>」或删掉' },
  '＋': { label: '全角加号', suggest: '英文加号「+」' },
  '－': { label: '全角减号', suggest: '英文减号「-」' },
  '＊': { label: '全角星号', suggest: '英文星号「*」' },
  '／': { label: '全角斜杠', suggest: '英文斜杠「/」' },
  '＼': { label: '全角反斜杠', suggest: '英文反斜杠「\\」' },
  '＝': { label: '全角等号', suggest: '英文等号「=」' },
  '％': { label: '全角百分号', suggest: '英文百分号「%」' },
  '＃': { label: '全角井号', suggest: '英文井号「#」' },
  '＆': { label: '全角 & 符号', suggest: '英文「&」' },
  '～': { label: '全角波浪号', suggest: '英文波浪号「~」' },
  '＜': { label: '全角小于号', suggest: '英文小于号「<」' },
  '＞': { label: '全角大于号', suggest: '英文大于号「>」' },
  '　': { label: '全角空格', suggest: '普通空格' },
  // 从 Word / WPS / 网页复制代码时最容易混进来的“看不见的字符”（R05 审核 #4）：
  // 它们在提示里显示出来也是空的，所以 message 里会附上码点（如 U+00A0），见 detectFullwidthPunctuation
  '\u00a0': { label: '不间断空格', suggest: '普通空格。多半是从 Word / 网页带进来的，删掉再敲一个' },
  '\u200b': { label: '零宽空格', suggest: '删掉（它本来就不该出现在代码里）' },
  '\ufeff': { label: '零宽不换行空格', suggest: '删掉（多半是从网页复制时带进来的）' },
};

/** 这些字符在提示文本里显示不出来（看着像空格），message 里要用码点把名字说清 */
const INVISIBLE_CHARS: ReadonlySet<string> = new Set(['\u00a0', '\u200b', '\ufeff']);

/** 是不是会找麻烦的全角/中文字符（含全角字母数字等 U+FF01~U+FF5E 与全角空格） */
function isFullwidthChar(ch: string): boolean {
  if (ch === '　') return true;
  const cp = ch.codePointAt(0) ?? 0;
  return cp >= 0xff01 && cp <= 0xff5e;
}

/** 查表给出中文说明；表里没有的按全角区算半角（全角区字符减 0xFEE0 就是半角） */
function fullwidthInfo(ch: string): { label: string; suggest: string } {
  const hit = FULLWIDTH_MAP[ch];
  if (hit) return hit;
  const half = String.fromCharCode((ch.codePointAt(0) ?? 0) - 0xfee0);
  return { label: '全角字符', suggest: `半角「${half}」` };
}

/** 判断一个字符串（token/标识符名）里有没有非 ASCII 字符 */
function hasNonAscii(s: string): boolean {
  return /[^\x00-\x7F]/.test(s);
}

/** 把字符串里查到的全角字符拼成中文列举，如“中文括号「（」、中文右括号「）」” */
function listFullwidthIn(s: string): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const ch of s) {
    if (seen.has(ch)) continue;
    if (isFullwidthChar(ch)) {
      seen.add(ch);
      const info = fullwidthInfo(ch);
      parts.push(`${info.label}「${ch}」`);
    } else if (hasNonAscii(ch)) {
      seen.add(ch);
      parts.push(`中文字「${ch}」`);
    }
  }
  return parts.join('、');
}

/**
 * 扫描源码里“代码位置”的全角标点（注释和字符串、字符常量里不算——那里写中文是正常的）。
 * 编译前调用它能把“从课本复制进来的中文标点”直接指到行和列，比等 SDCC 报一堆怪错误清楚得多。
 */
export function detectFullwidthPunctuation(source: string): FullwidthHit[] {
  const hits: FullwidthHit[] = [];
  let state: 'code' | 'line-comment' | 'block-comment' | 'string' | 'char' = 'code';
  let line = 1;
  let col = 0;
  let prev = '';
  let escaped = false; // 字符串/字符常量里的反斜杠转义
  for (const ch of source) {
    if (ch === '\n') {
      line++;
      col = 0;
      prev = ch;
      if (state === 'line-comment') state = 'code';
      continue;
    }
    col++;
    if (state === 'line-comment') {
      prev = ch;
      continue;
    }
    if (state === 'block-comment') {
      if (prev === '*' && ch === '/') state = 'code';
      prev = ch;
      continue;
    }
    if (state === 'string' || state === 'char') {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if ((state === 'string' && ch === '"') || (state === 'char' && ch === "'")) {
        state = 'code';
      }
      prev = ch;
      continue;
    }
    // —— 代码位置 ——
    if (prev === '/' && ch === '/') {
      state = 'line-comment';
      prev = ch;
      continue;
    }
    if (prev === '/' && ch === '*') {
      state = 'block-comment';
      prev = ch;
      continue;
    }
    if (ch === '"') {
      state = 'string';
      prev = ch;
      continue;
    }
    if (ch === "'") {
      state = 'char';
      prev = ch;
      continue;
    }
    if (isFullwidthChar(ch) || hasNonAscii(ch)) {
      // 代码位置的中文一律是错的：能查到表的按表说（弯引号“”也在表里），汉字单独说明
      const known = isFullwidthChar(ch) || FULLWIDTH_MAP[ch] !== undefined;
      const info = known ? fullwidthInfo(ch) : { label: '中文字', suggest: '删掉或改成英文' };
      // 看不见的字符（不间断空格这类）在「」里显示不出来，补上码点让学生知道要删的是什么
      const shown = INVISIBLE_CHARS.has(ch)
        ? `${info.label}（一个看不见的空字符，码点 U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}）`
        : `${info.label}「${ch}」`;
      hits.push({
        line,
        column: col,
        char: ch,
        label: info.label,
        suggest: info.suggest,
        message: `第 ${line} 行第 ${col} 个字符是${shown}，要换成${info.suggest}。`,
      });
    }
    prev = ch;
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Keil 写法漏网的识别：报错里出现 Keil 关键字，说明转换器漏了，提醒用户反馈
// ---------------------------------------------------------------------------

const KEIL_KEYWORD_TOKEN_RE =
  /(?:declaration ignored at|token ->|declaration omitted at)\s*'(\?{0,2}(?:code|data|idata|pdata|xdata|bdata|sbit|sfr|sfr16|bit|interrupt|using))'/;

/** Keil 写法没转换成功时的提示（Q48：以前让学生「把文件反馈给我们」，这句话对学生没有用，撤了） */
const KEIL_LEAK_HINT =
  '这一行的 Keil 写法（课本写法）这次没有转换成功，编译器把它跳过了。这一行多半还有一条更具体的报错，先按那条改。';

// ---------------------------------------------------------------------------
// intrins.h 的内建函数家族（Q52）：_nop_ / _crol_ / _cror_ / _irol_ / _iror_ /
// _lrol_ / _lror_ / _testbit_，和内置 intrins.h 里的函数一一核对过。
// 忘了 #include <intrins.h> 时，编译器报 warning 112（名字照抄学生写的）、链接器报
// Undefined Global（符号比 C 名字多一条前导下划线：_nop_ → __nop_）。
// 以前规则写成 `_*nop_?`，把学生自己写的 nop 函数也当成了 _nop_，合法程序被拦（R5 N1）；
// _crol_ 这些又没特判，还在教「加原型」——照做编不过（R5 N3）。
// ---------------------------------------------------------------------------
const INTRINSIC_NAMES = 'nop|crol|cror|irol|iror|lrol|lror|testbit';
const INTRINSIC_112_RE = new RegExp(`\\bwarning\\s+112:\\s*function '(_(?:${INTRINSIC_NAMES})_)' implicit declaration`);
const INTRINSIC_ASLINK_RE = new RegExp(`\\??ASlink-Warning-Undefined Global '(__(?:${INTRINSIC_NAMES})_)' referenced by module`);

/** 链接器符号转回 C 名字：__nop_ → _nop_ */
function intrinsicCName(symbol: string): string {
  return `_${symbol.replace(/^_+/, '')}`;
}

/** 这条 warning 112 / ASlink Undefined Global 是不是 intrins.h 内建函数家族的。
 *  服务层升 severity 前用它判断（Q52 N1：学生自己的 nop 函数不算） */
export function isIntrinsicMissingDecl(message: string): boolean {
  return INTRINSIC_112_RE.test(message) || INTRINSIC_ASLINK_RE.test(message);
}

// ---------------------------------------------------------------------------
// 翻译规则表（按顺序匹配，前面的优先）
// ---------------------------------------------------------------------------

interface MsgRule {
  re: RegExp;
  zh: string | ((m: RegExpExecArray) => string);
  hint?: string | ((m: RegExpExecArray) => string);
}

/** 语法错行的 token 提取（翻译“token 里有全角字符”的专门文案用） */
const SYNTAX_TOKEN_RE = /syntax error:\s*token -> '([^']*)'\s*;\s*column\s*(\d+)/;

const RULES: MsgRule[] = [
  // —— 语法错：读到文件尾还没等到 }（k1-e03 实测：token -> '' ; column 0）——
  {
    re: /syntax error:\s*token -> ''\s*;\s*column 0/,
    zh: '文件读完了还差一个右花括号 }，有一处 { 没闭合。报错的位置不是真错的位置，往前找没配对的 {。',
    hint: '从后往前数 { 和 }，数不对的地方就是漏 } 的位置。常见在 for / if / while 的大括号和函数结尾。先改这一处再编译。',
  },
  // —— 语法错：行首的 {（k1-e16 实测：前面声明被跳过后，连锁报在几行之后）——
  {
    re: /syntax error:\s*token -> '\{'\s*;\s*column 1/,
    zh: '编译器在行首的 { 读不下去了。真正的错多半在上面，某一行写错被整个跳过，把后面的结构带乱了。',
    hint: '看这条报错上面被报“不认识 / 被跳过”的那几行。常见是 unsigned 等关键字拼错、__xdata 写错位置。改好上面，这个 { 的错往往就没了。',
  },
  // —— 语法错 token（含全角字符时走全角专项文案，k1-e24 实测：token -> '；'）——
  {
    re: SYNTAX_TOKEN_RE,
    zh: (m) => {
      const token = m[1];
      if (!hasNonAscii(token)) {
        return `语法错：编译器在“${token}”这里读不下去了（第 ${m[2]} 列附近）。多半是上一行少了分号，或括号没配对、引号没闭合。`;
      }
      return `语法错：这一行（第 ${m[2]} 列附近）混进了中文全角字符：${listFullwidthIn(token)}。中文标点编译器不认识。`;
    },
    hint: (m) =>
      hasNonAscii(m[1])
        ? '从课本或网页复制代码时最容易带进中文标点。把那一行的标点全部换成英文半角：分号 ; 逗号 , 引号 " 括号 ()。'
        : '多半是上一行少了分号、括号没配对、字符串引号没闭合。SDCC 常把上一行的错报到下一行，先对照上一行和本行。',
  },

  // —— SDCC 编译器：语法错 ——
  {
    re: /Syntax error, declaration ignored at '(\w+)'/,
    zh: (m) => `语法错：编译器不认识“${m[1]}”开头的这个声明，跳过了。`,
    hint: (m) =>
      `多半是关键字拼错，比如 unsigned 写成 unsiged，或 __xdata 位置放错。这一行被跳过后，后面还会跟着别的错。先检查“${m[1]}”的拼写和位置。`,
  },
  {
    re: /\berror\s+1:\s*parse error/,
    zh: '语法错：这里不是合法的 C 写法。检查分号、括号、大括号配没配对。',
  },
  {
    re: /\berror\s+177:\s*previously defined here/,
    zh: '第一次定义在这里。重复定义的那一行，看和它一起出现的那条“重复”错误。',
  },
  {
    re: /\berror\s+0:\s*Duplicate symbol '(\w+)'.*symbol IGNORED/,
    zh: (m) => {
      // Q48：putchar 的说明只对 putchar 说。别的撞名（多半是和头文件里的名字撞了，转换器那条诊断排在前面）不再跟着一句无关的 stdio 话
      if (m[1] === 'putchar') {
        return `“putchar”定义了两次。同名变量和函数只能有一个。是你写的和内置 stdio.h 里的撞了。在 #include <stdio.h> 的前面加一行 #define SNCC_NO_STDIO_UART 就能解决。`;
      }
      return `“${m[1]}”定义了两次。同名变量和函数只能有一个。撞名的两处只留一处。名字是头文件先占的（比如 B、F0），就换一个。`;
    },
  },

  // —— 未定义 / 重定义 ——
  {
    re: /\berror\s+20:\s*Undefined identifier '(.+?)'/,
    zh: (m) => {
      const name = m[1];
      if (hasNonAscii(name)) {
        return `“${name}”不是一个能认的名字：里面混进了${listFullwidthIn(name)}，多半是从课本或网页复制时带进来的中文标点。`;
      }
      return `“${name}”没有定义。变量要先声明，函数要先有原型，SFR 名字要来自头文件。`;
    },
      hint: (m) => {
      const name = m[1];
      if (hasNonAscii(name)) {
        return '把那一行的标点全部换成英文半角：分号 ; 逗号 , 引号 " 括号 ()。中文标点编译器不认识，会连着数字被当成一个怪名字。';
      }
      // Q48：补「区分大小写」。只差大小写的名字（是不是 P1？）在 parseSdccOutput 里能拿到源码时再补，那里才知道源码和头文件里有哪些名字
      return `先查“${name}”是不是拼错了。它是 P0/P1/EA 这类名字的话，确认 #include 了 reg51.h / reg52.h。是自己写的函数，就把原型放在调用之前。C 语言区分大小写，大小写不一样也算没定义。`;
    },
  },
  {
    re: /\berror\s+22:\s*Array or pointer required for '\[\]' operation/,
    zh: '对不是数组/指针的东西用了 [ ] 下标。多半是方括号前的数组名拼错了，编译器把它当成了一个没定义的变量。',
    hint: '看同一次编译里有没有“某某没有定义”的错误。名字写对了，[ ] 才能用。',
  },
  {
    re: /\berror\s+65:\s*function '(\w+)' already has body/,
    zh: (m) => `函数“${m[1]}”写了两个函数体，只能定义一次。`,
  },
  {
    re: /\berror\s+74:\s*function 'main' undefined/,
    zh: '没有 main 函数，程序从它开始跑。报错的行号常落在文件末尾，不用管。多半是 main 拼错或大小写写错（比如写成 Main），或者整个函数没写。',
    hint: '补上 void main(void) { … }，或检查 main 的拼写和大小写。',
  },
  {
    re: /\berror\s+66:\s*attempt to allocate variable of unknown size '(\w+)'/,
    zh: (m) => `“${m[1]}”大小未知。数组没写长度也没有初值，编译器不知道要留多少空间。`,
    hint: (m) => `给 ${m[1]} 写上长度，比如 unsigned char ${m[1]}[10];`,
  },

  // —— 初始化 / 常量 ——
  {
    re: /\berror\s+2:\s*Initializer element is not a constant expression/,
    zh: '这里要一个固定常数。全局变量的初始值必须是常数，__interrupt(…) 的中断号也必须是数字。',
    hint: '全局变量的初始化挪到 main 开头用赋值语句做。__interrupt(n) 的 n 用 0~5 的数字（定时器0 是 1，外部中断0 是 0），不能拿变量。',
  },
  {
    re: /\bwarning\s+158:\s*overflow in implicit constant conversion/,
    zh: '常数超出变量能装的范围。比如把 300 存进 unsigned char，它最大只到 255。',
    hint: '换更大的类型比如 unsigned int，或把常数改小。',
  },
  {
    re: /\bwarning\s+147:\s*excess elements in (?:array|string) initializer after '(\w+)'/,
    zh: (m) => `“${m[1]}”的初始值比它能装的多。数组格子不够，或字符串连结尾的 \\0 放不下。`,
    hint: '把数组开大一点，或减少初始值。',
  },
  {
    // Q28 补翻译：数组下标越界（corpus 实测原文 “index 4 is outside of the array bounds (array size is 4)”）。
    // 以前走兜底，中文栏里是英文原文
    re: /\bwarning\s+24:\s*index (\d+) is outside of the array bounds \(array size is (\d+)\)/,
    zh: (m) =>
      `数组下标越界。这个数组只有 ${m[2]} 个格子，下标要写 0 ~ ${Number(m[2]) - 1}，现在的下标 ${m[1]} 超出去了。`,
    hint: (m) =>
      `下标从 0 开始数。把越界的那处下标改小。写在循环里的话，把循环条件改成 i < ${m[2]}。`,
  },

  // —— 语句 / 表达式 ——
  {
    re: /\berror\s+63:\s*'break\/continue' statement out of context/,
    zh: 'break / continue 用在了循环（或 switch）外面。',
  },
  {
    re: /\berror\s+12:\s*called object is not a function/,
    zh: '调用的不是一个函数，这个名字指到的是普通变量。',
  },
  {
    re: /\berror\s+33:\s*Attempt to assign value to a constant variable/,
    // Q28 改文案：以前只说「const 的变量」，但学生代码里几乎全是给 code 表赋值引起的，原文对不上（q04 审计 #4）
    zh: '给常量赋值了。code 的数组放在程序存储器里，是只读的，改不了。学生代码里最常见的就是给段码表这种 code 表赋值。声明成 const 的变量也一样不能再改。',
    hint: '想让表里的数能改，把数组声明里的 code 去掉，放进 RAM，比如 unsigned char tab[4];。赋值语句本来就多余的话，直接删掉那一行。',
  },
  {
    re: /\berror\s+26:\s*'(\w+)' not a structure\/union member/,
    zh: (m) => `结构体/共用体里没有成员“${m[1]}”。多半是拼错了，或点错了变量。`,
  },
  {
    re: /\berror\s+23:\s*Array index not an integer/,
    zh: '数组下标必须是整数，不能是小数。',
  },
  {
    re: /\berror\s+56:\s*Duplicate label 'case'/,
    zh: '两个 case 的值一样。switch 里每个 case 只能出现一次。',
  },
  {
    re: /\berror\s+57:\s*Label undefined '(\w+)'/,
    zh: (m) => `goto 想跳到“${m[1]}”，但这个标签没有定义。`,
  },
  {
    re: /\berror\s+58:\s*void function returning value/,
    zh: '这个函数声明成 void，没有返回值，却在 return 后面带了值。',
    hint: '把返回类型改成 int 等，或者 return 后面不带值。',
  },
  {
    re: /\bwarning\s+59:\s*function '(\w+)' must return value/,
    zh: (m) => `函数“${m[1]}”声明了有返回值，但有的路径没有 return 值。比如只写了 return; 没带值。`,
    hint: (m) => `把 return; 改成 return 值;，和声明的类型一致。不需要返回值就把返回类型改成 void。`,
  },
  {
    re: /\bwarning\s+94:\s*comparison is always (?:false|true) due to limited range of data type/,
    zh: '这个比较永远不成立（或永远成立）。变量的类型装不下拿来比的数。比如 unsigned char 最大 255，写 i > 255 就永远是“假”，里面的代码执行不到。',
    hint: '要存更大的数就把变量改成 unsigned int。比较值写错就改正。',
  },
  {
    re: /\bwarning\s+126:\s*unreachable code/,
    zh: '这里的代码永远执行不到，前面有 return、break 或永远不成立的条件把它挡住了。',
    hint: '检查上面的 return，或 if / while 的条件是不是永远不成立。删掉这段死代码，或改正条件。',
  },
  {
    re: /\berror\s+72:\s*interrupt routine cannot have arguments/,
    zh: '中断函数不能带参数。__interrupt 中断函数的参数表必须是 (void)，写了会被忽略。',
    hint: '把参数删掉，写成 void 函数名(void) __interrupt(中断号)。要把数据传给主程序就用全局变量。',
  },
  {
    re: /\berror\s+172:\s*storage class not allowed here/,
    zh: '这里不能放这个存储类。例如 SDCC 不允许 __bit 做结构体成员。',
    hint: '把该成员改成 unsigned char，用 0/1 当真假。',
  },

  // —— 参数 ——
  {
    re: /\berror\s+102:\s*too few parameters/,
    zh: '实参太少，调用时给的参数比函数定义的少。',
    hint: '对着函数定义的那一行数一数参数，每个都要给，顺序要一致。',
  },
  {
    re: /\berror\s+101:\s*too many parameters/,
    zh: '实参太多，调用时给的参数比函数定义的多。',
    hint: '如果同一次编译里还有“某某 implicit declaration（隐式声明）”的警告，多半是函数名拼错了，编译器才把参数数目对错。先检查拼写。',
  },

  // —— 指针 ——
  {
    re: /\berror\s+47:\s*indirections to different types assignment/,
    zh: '两种不同类型的指针（或指针和普通变量）在互相赋值。最常见的情形是把字符串 "A" 赋给了单个字符变量，c = "A";。',
    hint: '存一个字符用单引号，c = \'A\';。双引号 "A" 是字符串，不是单个字符。真是指针互赋就统一两边类型，或强转 (unsigned char __xdata *)p。',
  },
  {
    re: /\bwarning\s+88:\s*cast of LITERAL value to 'generic' pointer/,
    zh: '把数字直接当地址（指针）用。',
    hint: '常见于给“参数是指针”的函数直接传了数字，比如 sum(32, 4) 的 32。传数组就写数组名。确实要访问绝对地址的话，片外 RAM 用 XBYTE[地址]（含 absacc.h），或写 (unsigned char __xdata *)0x1234。',
  },
  {
    // Q48 补翻译（R9 c16）+ Q52 改措辞（R5 j01）：这条不光是「函数要的是指针」，
    // 把普通变量的值赋给指针变量（p = x;）也报它，而且不一定有别的错连带
    re: /\bwarning\s+127:\s*non-pointer type cast to generic pointer/,
    zh: '把一个数字当成地址（指针）用了：要么该传字符串的参数传了个数字，要么把普通变量的值赋给了指针变量。同一行有别的报错时先改那条，这条多半跟着消失。',
    hint: '没有别的报错时：该传字符串就写成 "…"，该传地址就用数组名，或者 p = &x;。',
  },
  {
    re: /\bwarning\s+155:\s*converting pointer to integral without a cast/,
    zh: '指针直接赋给了整数。',
    hint: '确实要存地址的话写 i = (unsigned int)p;',
  },

  // —— 声明风格警告 ——
  {
    // Q48（R9 第 1 条）+ Q52（R5 N1/N3）：只有内建函数家族才算忘了 intrins.h。
    // 以前 `_*nop_?` 把学生自己的 nop 函数也算进去（R5 j14：合法程序被拦）；
    // 让学生照旧话术加原型照做也编不过（c29b 实证），所以直说补头文件
    re: INTRINSIC_112_RE,
    zh: (m) => `用了 ${m[1]}() 却没有 #include <intrins.h>。在文件开头加上这一行。`,
    hint: (m) => `#include <intrins.h> 加在 #include <reg52.h> 的下一行，${m[1]}() 就能用了。`,
  },
  {
    re: /\bwarning\s+112:\s*function '(\w+)' implicit declaration/,
    zh: (m) => `函数“${m[1]}”没声明就用了。多半是函数名拼错，或函数定义在调用的后面。`,
    hint: (m) => `先查“${m[1]}”是不是拼错了。没拼错就在调用前加原型，比如 int ${m[1]}(void);，或把函数挪到调用之前。`,
  },
  {
    // Q52（R5 N3）：内建函数没声明时编译器把它当成变量，84 的旧文案教人
    // `unsigned char _nop_ = 0;`——照做更糟（c29 第 3 条实测）。指回真正的改法
    re: new RegExp(`\\bwarning\\s+84:\\s*'auto' variable '(_(?:${INTRINSIC_NAMES})_)' may be used before initialization`),
    zh: (m) => `这条是上面的 ${m[1]} 连带出来的：编译器没认出它。在文件开头加 #include <intrins.h>，这条就没了。`,
    hint: (m) => `不用给 ${m[1]} 赋值，也不用自己声明。`,
  },
  {
    re: /\bwarning\s+84:\s*'auto' variable '(\w+)' may be used before initialization/,
    zh: (m) => `变量“${m[1]}”可能没赋初值就用，第一次读到的数不确定。指针的话更危险，会写到随机地址，程序可能跑飞。`,
    hint: (m) => `声明时顺手赋初值，指针要先指到一个确定的地方，比如 unsigned char ${m[1]} = 0; 或 unsigned char *p = &x;。`,
  },
  {
    re: /\bwarning\s+122:\s*dividing by 0/,
    zh: '除以 0，结果没有意义。',
  },
  {
    re: /\bwarning\s+278:\s*return type of function omitted, assuming int/,
    zh: '函数没写返回类型，默认按 int 处理。',
    hint: '补上返回类型，比如 void f(void)。',
  },
  {
    re: /\bwarning\s+283:\s*function declarator with no prototype/,
    zh: '函数参数表写成了空的 ()，建议写成 (void)。',
    hint: '比如 void main() 改成 void main(void)。',
  },
  {
    re: /\bwarning\s+182:\s*absolute address for sfr '(\w+)' probably out of range/,
    zh: (m) =>
      `SDCC 对 sfr16“${m[1]}”的地址检查会误报，合法地址也提示。地址确实在 0x80~0xFF 的话这条警告不用管。`,
  },
  {
    re: /\bwarning\s+180:\s*using ~ on bit/,
    zh: '对 bit（布尔量）用了按位取反 ~。取反前会先提升成整数，结果和课本预期可能不一样。',
    hint: '翻转标志位用 ! 或写成 flag = !flag;。想按位取反就用 unsigned char 变量。',
  },
  {
    re: /\bwarning\s+120:\s*cannot compile more than one source file/,
    zh: 'SDCC 一次只编译一个 .c 文件，多给的文件被忽略了。',
  },
  {
    re: /\bwarning\s+190:\s*ISO C forbids an empty translation unit/,
    zh: '这个文件编译后什么都没有。常见于内容全被 #ifdef 跳过。',
  },

  // —— 预处理器（sdcpp）——
  {
    // parseSdccOutput 会把 “fatal error:” 统一成 “error:”，所以两种前缀都要认
    re: /(?:fatal\s+)?error:\s*([\w.\\\/-]+):\s*No such file or directory/,
    zh: (m) => `找不到文件“${m[1]}”。头文件名拼错了，或这个自定义头文件没放进工程。`,
    hint: (m) =>
      `reg51.h / reg52.h / intrins.h / absacc.h / at89x52.h 是 SNCC 内置的，直接 include 就行。自己的头文件要和 .c 放在一起。`,
  },
  {
    re: /error:\s*unterminated #if(?:def|ndef)?/,
    zh: '#if / #ifdef 少了配对的 #endif。',
  },
  {
    re: /warning:\s*"(\w+)" redefined/,
    zh: (m) => `宏“${m[1]}”定义了两次，第二次覆盖第一次。`,
  },
  {
    re: /error:\s*unterminated comment/,
    zh: '块注释没写完，少了结尾的 */。报错的行是 /* 开始的那一行。',
    hint: '找到开头的 /*，在注释结束的地方补上 */。没闭合的话，中间一大段代码都被当成注释吞掉。',
  },
  {
    re: /missing terminating " character/,
    zh: '字符串少了右边的引号 "。',
  },
  {
    re: /error:\s*expected (.+?) before (.+)/,
    zh: (m) => `这里缺了 ${m[1]}，在 ${m[2]} 前面。`,
  },

  // —— 链接器（ASlink）——
  {
    // Q48（R9 第 1 条，高频）+ Q52（R5 N1）：只有内建函数家族的符号才算忘了 intrins.h。
    // 以前 `_*nop_?` 把学生自己的 nop（链接符号 _nop）也当成 _nop_（R5 j19）。
    // 链接器看到的符号是 __nop_（SDCC 给 C 名字加前导下划线）
    re: INTRINSIC_ASLINK_RE,
    zh: (m) => `用了 ${intrinsicCName(m[1])}() 却没有 #include <intrins.h>。在文件开头加上这一行。`,
    hint: (m) => `#include <intrins.h> 加在 #include <reg52.h> 的下一行，${intrinsicCName(m[1])}() 就能用了。`,
  },
  {
    re: /\??ASlink-Warning-Undefined Global '(_?\w+)' referenced by module '(\w+)'/,
    zh: (m) => {
      const sym = m[1].replace(/^_+/, '');
      return `链接时找不到“${sym}”。代码里调用了它，但没找到定义。函数没写、名字拼错，或没一起编译。`;
    },
    hint: (m) => `检查“${m[1]}”的拼写。是自己写的函数，就确认函数体在这个工程里。`,
  },
  {
    re: /\??ASlink-Error-Could not get (\d+) consecutive bytes in internal RAM for area (\w+)/,
    zh: (m) =>
      `片内 RAM 放不下了。${m[2]} 区需要连续 ${m[1]} 字节。一般是全局变量和数组太多太大，片内 RAM 只有 128~256 字节。`,
    hint: '把大数组改小，或挪到片外，写成 unsigned char xdata buf[…];',
  },
  {
    re: /\??ASlink-Error-Insufficient ROM/,
    zh: '程序太长，超过芯片的 ROM。本机型是 8KB。',
    hint: '删掉没用到的表和大函数。code 表能用 unsigned char 就别用 int。',
  },
  {
    re: /\??ASlink-Error-(.+)/,
    zh: (m) => `链接器报错：${m[1]}`,
  },
  {
    re: /\??ASlink-Warning-(.+)/,
    zh: (m) => `链接器警告：${m[1]}`,
  },
  {
    re: /\??ASlink-Message-(.+)/,
    zh: (m) => `链接器提示：${m[1]}`,
  },

  {
    // Q48 补翻译（R9 第 2 条）：bit 不能做成数组（以前整句英文兜底）。改法照 cases-fix/c33 真编译验证过的那条路
    re: /\berror\s+50:\s*Array or [Pp]ointer to bit\|sbit\|sfr not allowed\.\s*'?(\w+)?/,
    zh: (m) => {
      const name = m[1];
      // Q52（R5 N4）：原文是 Array or Pointer，bit 指针（bit *p）也一样报这条，别只说数组
      return `bit 类型的变量${name ? `（比如这里的 ${name}）` : ''}不能做成数组，也不能做成指针：bit 一次只能管一个位。`;
    },
    hint: '想存一组位标志：写 unsigned char bdata flags; 再用 sbit f0 = flags^0; 一位一位地取，用到几个就定义几个。',
  },

  // —— 兜底 ——
  {
    re: /No such file or directory/,
    zh: '找不到文件。',
  },
  {
    // Q48：兜底不再说「可将此文件反馈给我们补翻译」——那是说给我们自己的话，不该给学生看。
    // 原文本来就在「编译器原文」小字里，中文栏照抄编号和原文，学生至少能拿去问老师 / 搜一下
    re: /\berror\s+(\d+):\s*(.+)/,
    zh: (m) => `SDCC 报错（${m[1]} 号）：${m[2]}。这条还没有中文说明。`,
  },
  {
    re: /\bwarning\s+(\d+):\s*(.+)/,
    zh: (m) => `SDCC 警告（${m[1]} 号）：${m[2]}`,
  },
];

/** 把一条 SDCC 的诊断原文翻成中文解释 + 怎么改；翻不了返回 null */
export function translateSdccMessage(message: string): { zh: string; hint?: string } | null {
  const text = message.trim();
  if (text === '') return null;
  const isKeilLeak = KEIL_KEYWORD_TOKEN_RE.test(text);
  for (const rule of RULES) {
    const m = rule.re.exec(text);
    if (!m) continue;
    const zh = typeof rule.zh === 'function' ? rule.zh(m) : rule.zh;
    let hint = rule.hint === undefined ? undefined : typeof rule.hint === 'function' ? rule.hint(m) : rule.hint;
    if (isKeilLeak) hint = KEIL_LEAK_HINT;
    return { zh, hint };
  }
  if (isKeilLeak) return { zh: '语法错：出现了 SDCC 不认识的 Keil 写法。', hint: KEIL_LEAK_HINT };
  return null;
}

// ---------------------------------------------------------------------------
// parseSdccOutput：把一次 SDCC 运行的全部输出解析成结构化诊断
// ---------------------------------------------------------------------------

/**
 * 行号修正规则表（2026-12-16 按 fixtures/k1-e01~e30 与 work/k1/probe 的真 SDCC 4.4.0
 * 输出逐个实测。“真错行”指故意埋的错所在行，见 work/k1/collect.mjs 的 TRUE_LINE）：
 *
 * | 报错 | 实测用例 | 报告行−真错行 | 处理 |
 * |---|---|---|---|
 * | 语法错 token 是下一行首的标识符/关键字（'for'、'P1'、'unsigned'） | e01、p17、p15 | +1 | 不改行号（有同行反例，见下），zh/hint 指路“先看上一行” |
 * | 语法错 token 是 ';'（缺右括号读到分号） | e02、p4 | 0 | 不改 |
 * | 语法错 token 是 '='（P1^0 当引脚用） | e06 | 0 | 不改 |
 * | 语法错 token 是标识符且在同一行（声明少逗号 a b） | p16 | 0 | 不改（这就是“不减一行”的反例） |
 * | 语法错 token 是 '}' 且 column=1（语句没写完就遇到行首的 }） | p19 | +1 | **减一行**：行首 } 只在上一行语句没写完时出现；'}' 在行中时（p20，column=25）错就在本行，列号能把两种形态分开 |
 * | 语法错 token 是 '}' 且在行中 | p20 | 0 | 不改 |
 * | 语法错 token 为空串 column 0（读到文件尾） | e03 | +3 | 不改：花括号没闭合，位置不可知，zh 专门说明 |
 * | 语法错 token 含全角字符 | e24 | 0 | 不改，全角专项文案 |
 * | 语法错 token '{'（前面声明被跳过后的连锁错） | e16 | +3 | 不改：漂移不可预测，zh 专门说明 |
 * | error 1 declaration ignored | e16、e20 | 0 | 不改 |
 * | error 20/22/33/47/65/66/72/101/102/0、warning 59/84/88/94/112/122/147 | e04~e30 | 0 | 不改（全部同行实测） |
 * | error 177 previously defined here | e07 | −1 | 不改：这行的行号天生指向“第一次定义”，zh 已说明语义 |
 * | error 74 main undefined | e12 | +5（文件尾） | 不改：文件级错误，行号无意义，zh 已说明 |
 * | warning 126 unreachable code | e21 | 0（指向死代码本身） | 不改 |
 * | warning 126 unreachable code（恒假条件里的死代码体） | e22 | +1（指向死代码体的行） | 不改：它指的行确实是“执行不到的那行”，zh 指路“检查上面的条件” |
 * | sdcpp（fatal error / unterminated comment） | e13、e14 | 0 | 不改 |
 *
 * 结论：除了上面唯一的“行首 }”形态，没有第二类能只凭输出文本安全地减一行——
 * 每种“差一行”的形态都实测到了同行反例，所以其余一律不改行号，用中文指路。
 */
const MISSING_SEMI_BEFORE_BRACE_RE = /syntax error:\s*token -> '\}'\s*;\s*column 1\b/;

/** 取路径的最后一段（把临时目录和系统头文件的绝对路径都折叠成文件名） */
function basename(p: string): string {
  return p.replace(/.*[\\\/]/, '');
}

// ---------------------------------------------------------------------------
// error 20 的两条特判（Q48，R9 第 6、7 条）。都要拿到学生源码才判得了，
// 所以放在 parseSdccOutput（source 参数给了才启用；旧调用方行为不变）。
// ---------------------------------------------------------------------------

/** 8052 才有、reg51.h 里没有的 T2 那一组寄存器（和 reg52 兼容头里的 T2 段一一核对过） */
const T2_ONLY_SFRS: ReadonlySet<string> = new Set(['t2con', 't2mod', 'rcap2l', 'rcap2h', 'tl2', 'th2']);

const REG51_INCLUDE_RE = /#\s*include\s*[<"]\s*reg51\.h\s*[>"]/i;
const REG52_INCLUDE_RE = /#\s*include\s*[<"]\s*(?:reg52|regx52|at89x52)\.h\s*[>"]/i;

/** 去掉注释只留代码：判「include 了哪个头文件」要看真写出来的 include 行，
 *  注释里提到 reg52.h（R9 的 c25 课件注释就这么写）不算数 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** 去掉字符串/字符常量的内容，只留代码：大小写候选不认 "Temp" 里的 Temp（Q52，R5 i03） */
function stripLiterals(source: string): string {
  return source.replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
}

/** 在源码和头文件符号里找一个和 name 只差大小写的名字（头文件里的优先，那是 P1、TMOD 这类最常见的目标） */
function findCaseVariant(name: string, source: string): string | undefined {
  const key = name.toLowerCase();
  const fromHeader = COMPAT_HEADER_SYMBOLS.get(key)?.[0]?.name;
  if (fromHeader && fromHeader !== name) return fromHeader;
  for (const m of source.matchAll(/[A-Za-z_]\w*/g)) {
    const word = m[0];
    if (word !== name && word.toLowerCase() === key) return word;
  }
  return undefined;
}

/** error 20 的中文/提示按源码补充：T2 特判、大小写建议。返回 null 表示维持原翻译 */
function refineUndefinedIdentifier(
  name: string,
  zh: string,
  hint: string | undefined,
  source: string,
): { zh: string; hint?: string } | null {
  if (hasNonAscii(name)) return null;
  const codeOnly = stripComments(source);
  if (T2_ONLY_SFRS.has(name.toLowerCase()) && REG51_INCLUDE_RE.test(codeOnly) && !REG52_INCLUDE_RE.test(codeOnly)) {
    return {
      zh: `reg51.h 里没有 ${name}。换成 #include <reg52.h>。`,
      hint: `${name} 是 8052 才有的寄存器（定时器 2 那一组）。把 include 那行换成 #include <reg52.h>，这些名字就都有了。`,
    };
  }
  const cand = findCaseVariant(name, stripLiterals(codeOnly));
  if (cand) {
    // Q52（R5 c08）：底下的 hint 本来就带一句「区分大小写」，这里又加一句，同一句话说两遍——去掉那句
    const base = (hint ?? '').replace('C 语言区分大小写，大小写不一样也算没定义。', '').trimEnd();
    return { zh, hint: `“${name}”是不是 ${cand}？C 语言区分大小写。${base ? ` ${base}` : ''}` };
  }
  return null;
}

/** 一条原始输出的解析结果 */
interface RawDiag {
  file: string;
  line: number;
  column?: number;
  code?: string;
  severity: 'error' | 'warning';
  message: string;
}

/** 解析单行输出；不认识的行返回 null（不硬造诊断） */
function parseLine(line: string): RawDiag | null {
  // SDCC 编译器：文件:行: error N: 原文
  let m = /^(.+?):(\d+):\s*(?:fatal\s+)?(error|warning)\s+(\d+):\s?(.*)$/.exec(line);
  if (m) {
    return {
      file: m[1],
      line: Number(m[2]),
      severity: m[3] === 'error' ? 'error' : 'warning',
      code: m[4],
      message: `${m[3]} ${m[4]}: ${m[5]}`,
    };
  }
  // sdcpp：文件:行[:列]: (fatal) error/warning: 原文（没有编号）
  m = /^(.+?):(\d+):(?:(\d+):)?\s*(?:fatal\s+)?(error|warning):\s?(.*)$/.exec(line);
  if (m) {
    return {
      file: m[1],
      line: Number(m[2]),
      column: m[3] !== undefined ? Number(m[3]) : undefined,
      severity: m[4] === 'error' ? 'error' : 'warning',
      code: 'cpp',
      message: `${m[4]}: ${m[5]}`,
    };
  }
  // SDCC 4.4 语法错：文件:行: syntax error: token -> 'x' ; column N
  m = /^(.+?):(\d+):\s*syntax error:\s*token -> '(.*)'\s*;\s*column\s*(\d+)\s*$/.exec(line);
  if (m) {
    return {
      file: m[1],
      line: Number(m[2]),
      column: Number(m[4]),
      severity: 'error',
      code: '1',
      message: `syntax error: token -> '${m[3]}' ; column ${m[4]}`,
    };
  }
  // 链接器：?ASlink-Warning-... / ASlink-Error-... / ASlink-Message-...（没有文件和行号）
  m = /^\??ASlink-(Warning|Error|Message)-(.*)$/.exec(line);
  if (m) {
    return {
      file: '',
      line: 0,
      severity: m[1] === 'Error' ? 'error' : 'warning',
      code: 'ASlink',
      message: `ASlink-${m[1]}-${m[2]}`,
    };
  }
  // 多文件时的 at N: warning N: 形式
  m = /^at\s+(\d+):\s*(error|warning)\s+(\d+):\s*(.*)$/.exec(line);
  if (m) {
    return {
      file: '',
      line: Number(m[1]),
      severity: m[2] === 'error' ? 'error' : 'warning',
      code: m[3],
      message: `${m[2]} ${m[3]}: ${m[4]}`,
    };
  }
  return null;
}

/**
 * 解析一次 SDCC 运行的完整输出（编译器 + 汇编器 + 链接器），抽成结构化诊断。
 * @param mainFile 主文件名（比如 "main.c"）：它所在的临时目录路径要被抹掉，只留这个显示名
 * @param source 学生写的原始源码（可省）。给了才做两条需要看源码的特判：
 *   reg51.h 里用 T2 寄存器 → 直说换 reg52.h（Q48 第 6 条）；「是不是 P1？」大小写建议（Q48 第 7 条）
 */
export function parseSdccOutput(output: string, mainFile: string, source?: string): SdccDiagnostic[] {
  const display = basename(mainFile);
  // 找出输出里指向主文件的目录前缀（临时构建目录），后面把这些前缀抹掉
  const stripDirs: string[] = [];
  for (const m of output.matchAll(/([A-Za-z]:[\\\/][^\s:\r\n]*[\\\/]|\/[^\s:\r\n]*\/)([\w.\-]+\.(?:c|h)):(\d+)/g)) {
    if (m[2] === display && m[1] !== undefined) stripDirs.push(m[1]);
  }
  if (mainFile.includes('/') || mainFile.includes('\\')) {
    const dir = mainFile.replace(/[^\\\/]+$/, '');
    if (dir !== '') stripDirs.push(dir);
  }

  const seen = new Set<string>();
  const result: SdccDiagnostic[] = [];
  for (const raw of output.split(/\r\n|\n/)) {
    const line = raw.trimEnd();
    if (line === '') continue;
    if (/^\s*\d+\s*\|/.test(line)) continue; // sdcpp 的源码行
    if (/^\s*\|\s*\^/.test(line)) continue; // sdcpp 的指示线
    if (line === 'compilation terminated.') continue;
    let d = parseLine(line);
    if (!d) continue;
    // 行号修正：唯一安全的一处（见上面规则表）。SDCC 报“行首的 }”时，真正的错是上一行少了分号
    if (d.code === '1' && d.column === 1 && MISSING_SEMI_BEFORE_BRACE_RE.test(d.message)) {
      d = { ...d, line: Math.max(1, d.line - 1) };
    }
    // 文件名归一：抹掉临时目录；其余绝对路径只留文件名
    let file = d.file;
    if (file !== '') {
      const base = basename(file);
      for (const dir of stripDirs) {
        if (file.startsWith(dir) && base === display) {
          file = display;
          break;
        }
      }
      if (file.includes('/') || file.includes('\\')) file = base;
    }
    const key = `${file}:${d.line}:${d.column ?? ''}:${d.message}`;
    if (seen.has(key)) continue; // 同一行重复输出只留一条
    seen.add(key);
    // SDCC 对输出里认不出的字符用 \U0000xxxx 转义（2026-12-16 实测：全角分号 → token -> '\U0000ff1b'）。
    // 原样塞进中文说明就是学生看不懂的乱码（R05 审核 #3）：先还原成真字符，再拿去翻译
    d = { ...d, message: decodeSdccEscapes(d.message) };
    const t = translateSdccMessage(d.message);
    let zh = t ? t.zh : '';
    let hint = t ? t.hint : undefined;
    // Q48：error 20 的两条要看源码的特判（reg51.h + T2、大小写建议）
    if (source !== undefined && d.code === '20' && t) {
      const nameM = /error 20: Undefined identifier '([^']+)'/.exec(d.message);
      if (nameM && nameM[1]) {
        const refined = refineUndefinedIdentifier(nameM[1], zh, hint, source);
        if (refined) {
          zh = refined.zh;
          hint = refined.hint;
        }
      }
    }
    // Q48（R9 第 5 条）：error 177 的行号天生指向「第一次定义」。它在头文件里时，原来那句
    // 「第一次定义在这里」会让学生去自己的十几行代码里找一个不存在的行号——直接说名字是头文件占的
    if (d.code === '177' && t && file !== display && file !== '') {
      zh = `${file} 里已经有这个名字（头文件先占的），换个名字。`;
      hint = `第一次定义就在 ${file} 的第 ${d.line} 行。给你自己的变量或位换一个别的名字。`;
    }
    result.push({
      severity: d.severity,
      file,
      line: d.line,
      column: d.column,
      code: d.code,
      message: d.message,
      zh,
      hint,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// SDCC 的 \U0000xxxx 转义 + 语法错列号指位（R05 审核 #3，2026-12-16）
//
// 实测（自带 SDCC 4.4.0，work/A2/tmp-build）：
//   源码 `void main(void) { printf("温度")； }`
//   原始输出 `probe.c:1: syntax error: token -> '\U0000ff1b' ; column 44`
// 两个坑：
//   1. token 是字面的 10 个 ASCII 字符 “\U0000ff1b”，原样嵌进中文文案就是乱码；
//   2. 列 44 既不是字符列（全角分号在第 31 个字符）、也不是 UTF-8 字节列（分号在第 35~37 字节），
//      SDCC 内部按它自己的宽字符折算，没法盲折算。所以对“token 是转义出来的非 ASCII 字符”
//      这一形态，直接拿还原出的字符回源码行里找它的字符位置，把列号钉到那颗字符上。
// ---------------------------------------------------------------------------

/** SDCC 的 \U0000xxxx（以及 \uxxxx）转义 → 真字符。没有转义时原样返回 */
export function decodeSdccEscapes(s: string): string {
  return s.replace(/\\U([0-9a-fA-F]{4,8})|\\u([0-9a-fA-F]{4})/g, (all, h8: string | undefined, h4: string | undefined) => {
    const cp = parseInt((h8 ?? h4) as string, 16);
    if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return all;
    try {
      return String.fromCodePoint(cp);
    } catch {
      return all;
    }
  });
}

/**
 * 把“token 是 \U 转义出来的非 ASCII 字符”的语法错列号，修正为该字符在源码行里的字符位置，
 * 并按新列号重新生成中文说明（zh / hint）。column 本来就对或找不到字符的诊断原样返回。
 * @param diags parseSdccOutput 的结果
 * @param source 给 SDCC 的源码（转换后的那份；行号和列号都是相对它的）
 */
export function pinSyntaxColumns(diags: SdccDiagnostic[], source: string): SdccDiagnostic[] {
  const lines = source.split('\n');
  return diags.map((d) => {
    const m = /syntax error: token -> '(.*)' ; column (\d+)\s*$/.exec(d.message);
    if (!m) return d;
    const token = decodeSdccEscapes(m[1]);
    if (!hasNonAscii(token)) return d; // 只修“token 是还原出来的中文/全角字符”这一形态
    const lineText = lines[d.line - 1] ?? '';
    const idx = lineText.indexOf(token);
    if (idx < 0) return d;
    const col = idx + 1;
    const message = d.message.replace(/column \d+\s*$/, `column ${col}`);
    const t = translateSdccMessage(message);
    return { ...d, column: col, message, zh: t ? t.zh : d.zh, hint: t ? t.hint : d.hint };
  });
}
