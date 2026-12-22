/**
 * 老师工具三「题库例程」（编号 custom-bank）的数据层：本机存储的读写、文件的校验、编号去重、容量把关。
 *
 * 两份本机存储（键名见下面常量）：
 * - sncc.custombank.v1     = { kind:'sncc-bank', version:1, title, questions:[…] }，和导出的 .snccbank.json 同一形状；
 * - sncc.customexamples.v1 = { kind:'sncc-examples', version:1, examples:[{ id, name, desc, project }] }。
 *
 * 题目字段和 app/src/daily/quiz.ts 的 QuizQuestion 对齐（id / stem / options[4] / answer / explain / difficulty / tags），
 * 只把 tags 放宽成任意字符串：老师可以打自己的标签。全工程没有按具体标签值做分支的地方（查过，标签只被当文字显示），
 * 所以交给插座（allQuestions）时按 QuizQuestion 用是安全的。
 */
import { QUIZ } from '../daily/quiz';
import type { Project } from '../store';

/** 老师的一道题（= QuizQuestion，tags 放宽成 string） */
export interface BankQuestion {
  id: string;
  stem: string;
  options: [string, string, string, string];
  /** 正确答案的下标 */
  answer: 0 | 1 | 2 | 3;
  explain: string;
  /** 1 入门 / 2 进阶 / 3 挑战 */
  difficulty: 1 | 2 | 3;
  tags: string[];
}

/** 老师导入的一个例程。project 的形状和 .sncc.json 实验文件里的一样 */
export interface CustomExample {
  id: string;
  name: string;
  desc: string;
  project: Project;
}

export const BANK_KEY = 'sncc.custombank.v1';
export const EXAMPLES_KEY = 'sncc.customexamples.v1';
/** 题目总量上限：超了要提示，别让学生本机的存储悄悄爆掉 */
export const MAX_QUESTIONS = 300;
/** 例程存本机的大小上限（JSON 文本长度，字节）。浏览器给每个网站的本地存储一般 5MB，留出余量 */
export const EXAMPLES_BYTES_LIMIT = 4 * 1024 * 1024;

export interface BankData {
  title: string;
  questions: BankQuestion[];
}

interface BankFile extends BankData {
  kind: 'sncc-bank';
  version: 1;
}

// ───────────── 题库 ─────────────

/** 一道题长得对不对。对回 null，不对回一句能看懂的话（导入校验、导出前的“没写完”提醒都用它） */
export function questionProblem(q: unknown): string | null {
  if (!q || typeof q !== 'object' || Array.isArray(q)) return '整道题不是正常的样子';
  const o = q as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id.trim()) return '题目编号（id）缺了或是空的';
  if (typeof o.stem !== 'string' || !o.stem.trim()) return '题干是空的';
  if (!Array.isArray(o.options) || o.options.length !== 4 || o.options.some((s) => typeof s !== 'string' || !s.trim()))
    return '选项要正好 4 个，每个都得有内容';
  if (typeof o.answer !== 'number' || !Number.isInteger(o.answer) || o.answer < 0 || o.answer > 3)
    return '正确答案得是 A、B、C、D 里的一个';
  return null;
}

function normalizeQuestion(q: unknown): BankQuestion | null {
  if (questionProblem(q) !== null) return null;
  const o = q as Record<string, unknown>;
  const tags = Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === 'string') : [];
  const difficulty = o.difficulty === 1 || o.difficulty === 2 || o.difficulty === 3 ? o.difficulty : 2;
  return {
    id: (o.id as string).trim(),
    stem: o.stem as string,
    options: (o.options as string[]).slice(0, 4) as [string, string, string, string],
    answer: o.answer as 0 | 1 | 2 | 3,
    explain: typeof o.explain === 'string' ? o.explain : '',
    difficulty,
    tags,
  };
}

/** 读老师的题库。存档坏掉就当没有（不让软件带停）；导入进来的题一定先过校验，所以这里放宽些也兜得住 */
export function loadBank(): BankData {
  try {
    const raw = localStorage.getItem(BANK_KEY);
    if (!raw) return { title: '', questions: [] };
    const parsed = JSON.parse(raw) as { title?: unknown; questions?: unknown };
    const questions = Array.isArray(parsed.questions) ? parsed.questions.map(normalizeQuestion).filter((q): q is BankQuestion => q !== null) : [];
    return { title: typeof parsed.title === 'string' ? parsed.title : '', questions };
  } catch {
    return { title: '', questions: [] };
  }
}

/** 把老师的题库存回本机。题目超量 / 存储写不进都给一句人话，不抛错 */
export function saveBank(title: string, questions: BankQuestion[]): { ok: true } | { ok: false; error: string } {
  if (questions.length > MAX_QUESTIONS) {
    return { ok: false, error: `题库最多存 ${MAX_QUESTIONS} 道题，现在有 ${questions.length} 道：删掉一些再保存` };
  }
  const payload: BankFile = { kind: 'sncc-bank', version: 1, title, questions };
  try {
    localStorage.setItem(BANK_KEY, JSON.stringify(payload));
    return { ok: true };
  } catch {
    return { ok: false, error: '题库没能存进本机（存储空间可能满了）：改动只在当前窗口里，重启软件会丢' };
  }
}

/** 导出用的题库文件内容（和本机存的同一形状，导入回去分毫不差） */
export function bankToJson(title: string, questions: BankQuestion[]): string {
  const payload: BankFile = { kind: 'sncc-bank', version: 1, title, questions };
  return JSON.stringify(payload, null, 2);
}

export type ParsedBank = { ok: true; title: string; questions: BankQuestion[]; renamed: number } | { ok: false; error: string };

/**
 * 校验一份题库文件（.snccbank.json 的内容）。导入是整份替换：班级里「老师那份什么样，全班就什么样」。
 * 编号（id）和自带题库、或这份文件里别的题重复时自动改成新编号（不然每日一题记「做过的题」会串），
 * renamed 告诉面板改了几道，好跟老师说一声。
 */
export function parseBankFile(text: string): ParsedBank {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { ok: false, error: '这个文件是空的：看看是不是选错了文件' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: '这个文件打不开：内容不是一份完整的题库文件（可能传输时出了错，让老师再发一次）' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '这个文件不是芯工坊的题库文件（开头就不对）' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== 'sncc-bank') {
    return { ok: false, error: '这个文件不是芯工坊的题库文件：题库文件是「导出题库」存的 .snccbank.json' };
  }
  if (obj.version !== 1) {
    return { ok: false, error: `题库文件的版本（${String(obj.version)}）这个软件不认识：让老师用本软件重新导出一份` };
  }
  if (!Array.isArray(obj.questions)) {
    return { ok: false, error: '文件里没有题目列表：请用「导出题库」存出来的 .snccbank.json' };
  }
  const bad = obj.questions.findIndex((q) => questionProblem(q) !== null);
  if (bad >= 0) {
    const why = questionProblem(obj.questions[bad]) ?? '';
    return { ok: false, error: `第 ${bad + 1} 道题有问题：${why}。让老师改一改这份文件再导入` };
  }
  if (obj.questions.length > MAX_QUESTIONS) {
    return {
      ok: false,
      error: `这份文件有 ${obj.questions.length} 道题，题库最多存 ${MAX_QUESTIONS} 道：让老师拆成几份文件，或者删掉一些题`,
    };
  }
  // 编号去重：自带题库占过的、这份文件里已经出现过的，都往后找空位（-2、-3……）
  const taken = new Set(QUIZ.map((q) => q.id));
  let renamed = 0;
  const questions = obj.questions.map((raw) => {
    const q = normalizeQuestion(raw) as BankQuestion;
    let { id } = q;
    if (taken.has(id)) {
      let n = 2;
      while (taken.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
      renamed += 1;
    }
    taken.add(id);
    return { ...q, id };
  });
  const title = typeof obj.title === 'string' ? obj.title : '';
  return { ok: true, title, questions, renamed };
}

/** 给「新增题目」用的一个空位编号：躲开自带题库和现有题目的编号 */
export function makeQuestionId(existing: readonly string[]): string {
  const taken = new Set(existing);
  const base = `t-${Date.now().toString(36)}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

// ───────────── 例程 ─────────────

let exampleSeq = 0;

/** 例程的编号一律 custom- 打头：自带例程的 id 都不是这个样子，永远撞不上 */
export function newExampleId(): string {
  exampleSeq += 1;
  return `custom-${Date.now().toString(36)}-${exampleSeq}${Math.floor(Math.random() * 1296).toString(36)}`;
}

function normalizeExample(raw: unknown): CustomExample | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const pr = o.project;
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return null;
  const p = pr as Record<string, unknown>;
  const circuit = p.circuit;
  if (!circuit || typeof circuit !== 'object' || Array.isArray(circuit)) return null;
  const c = circuit as Record<string, unknown>;
  if (typeof p.source !== 'string' || !Array.isArray(c.parts) || !Array.isArray(c.wires)) return null;
  const parts = (c.parts as Record<string, unknown>[]).map((pt) => ({ props: {}, ...pt }));
  const name =
    typeof o.name === 'string' && o.name.trim() ? o.name : typeof p.name === 'string' && p.name.trim() ? p.name : '老师的例程';
  return {
    id: typeof o.id === 'string' && o.id ? o.id : newExampleId(),
    name,
    desc: typeof o.desc === 'string' ? o.desc : '',
    project: {
      name: name,
      source: p.source,
      circuit: { version: 1, parts, wires: c.wires } as Project['circuit'],
      clockHz: typeof p.clockHz === 'number' && p.clockHz > 0 ? p.clockHz : 11059200,
      model: p.model === 'large' ? 'large' : 'small',
    },
  };
}

/** 读老师导入的例程。坏数据跳过，不让软件带停 */
export function loadCustomExamples(): CustomExample[] {
  try {
    const raw = localStorage.getItem(EXAMPLES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { examples?: unknown };
    if (!Array.isArray(parsed.examples)) return [];
    const out: CustomExample[] = [];
    for (const e of parsed.examples) {
      const ex = normalizeExample(e);
      if (ex) out.push(ex);
    }
    return out;
  } catch {
    return [];
  }
}

/** 把老师的例程清单存回本机。先量大小，存不下给一句人话——绝不把 setItem 的错抛出去带停软件 */
export function saveCustomExamples(list: CustomExample[]): { ok: true } | { ok: false; error: string } {
  const json = JSON.stringify({ kind: 'sncc-examples', version: 1, examples: list });
  if (json.length > EXAMPLES_BYTES_LIMIT) {
    const mb = (json.length / 1024 / 1024).toFixed(1);
    return {
      ok: false,
      error: `例程太大 / 太多了（约 ${mb}MB），本机存不下：删掉几个例程再试。一般是一个例程里带了特别大的电路或很长的代码`,
    };
  }
  try {
    localStorage.setItem(EXAMPLES_KEY, json);
    return { ok: true };
  } catch {
    return { ok: false, error: '例程太大 / 太多了，本机存不下（存储空间满了）：删掉几个例程再试' };
  }
}

/** 从一份校验过的工程做一个老师例程（名字默认用工程自己的名字，之后随时能改） */
export function addCustomExample(project: Project, name?: string, desc = ''): CustomExample {
  return {
    id: newExampleId(),
    name: (name ?? project.name ?? '').trim() || '老师的例程',
    desc,
    project,
  };
}
