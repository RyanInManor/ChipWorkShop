/**
 * 课堂任务卡：文件格式 + 校验（docs/HOME.md §7 的字段一个都不能少）。
 * 纯逻辑、不碰界面和本机存储——导入时的"说人话"报错、截止时间的黄红判断都在这里，测试直接测。
 *
 *  - 任务卡 .sncctask.json：老师出题用（kind: sncc-task）
 *  - 作业   .sncchomework.json：学生交作业用（kind: sncc-homework）
 * 读文件要宽容（少一个可空的字段就补默认值），写文件要严格（字段齐全）。
 */
import type { Project } from '../store';

/** 一条要求：做成什么样算完成（doneHint 给学生一个自查的线索，比如"代码里有 TMOD / TH0"） */
export interface TaskRequirement {
  text: string;
  doneHint: string;
}

/** 任务卡「基于」什么开始做：一个自带例程，或老师当时工作台里的一份实验（整份带进卡里） */
export type TaskBase = { type: 'example'; id: string } | { type: 'project'; project: Project };

/** 任务卡文件（docs/HOME.md §7，字段定死） */
export interface TaskFile {
  kind: 'sncc-task';
  version: 1;
  id: string;
  title: string;
  teacher: string;
  createdAt: number;
  /** 截止时间（毫秒）；老师没定就是 null */
  dueAt: number | null;
  goal: string;
  steps: string[];
  tips: string;
  base: TaskBase;
  requirements: TaskRequirement[];
}

/** 作业文件里的学习数字（取自学情记录 learnStats()）。flashOk 可选：2026-12-18 之前交的作业没有这个字段 */
export interface HomeworkSummary {
  quizOk: number;
  quizDone: number;
  flashCount: number;
  /** 烧录成功的次数（新版交作业一定带；老文件没有，老师那边显示「—」而不是 0） */
  flashOk?: number;
  runCount: number;
  examplesRun: string[];
}

/** 作业文件里带的一道答过的题（取自学习记录里的 quiz 事件） */
export interface QuizDetailItem {
  id: string;
  ok: boolean;
  at: number;
}

/** 作业文件（docs/HOME.md §7，字段定死）。隐私：关于学生的只有自己填的名字 / 班级 / 想说的话 */
export interface HomeworkFile {
  kind: 'sncc-homework';
  version: 1;
  /** 提交编号（12-18 起带上；可选）：学生第一次交这份作业时生成、记在他自己电脑上。存进 U 盘 / 桌面时
   *  服务靠它认出「这是同一个人的重交」→ 新的替换旧的；同名同班的另一个人编号不同 → 另存，谁也不覆盖谁。只是个随机串 */
  sid?: string;
  taskId: string;
  taskTitle: string;
  student: string;
  className: string;
  submittedAt: number;
  project: Project;
  note: string;
  summary: HomeworkSummary;
  quizDetail: QuizDetailItem[];
}

/** 文件名以 .sncctask.json 结尾 = 任务卡（主会话把拖文件进窗口的流程接给它，别当成工程文件导入） */
export function isTaskFile(name: string): boolean {
  return name.toLowerCase().endsWith('.sncctask.json');
}

/** 文件名里 Windows 不认的字符换成下划线（下载的文件名用） */
export function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim();
}

/** 生成一个任务编号：t-20261217-xx（日期 + 两位随机，撞上的概率可忽略） */
export function newTaskId(now: number): string {
  const d = new Date(now);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 4).padEnd(2, '0');
  return `t-${ymd}-${rand}`;
}

// ───────────── 校验 ─────────────

const isStr = (v: unknown): v is string => typeof v === 'string';

/** 任务卡里带的那份实验，至少要有代码和电路（和 actions.parseProjectContent 同一条底线，这里只判形状） */
function looksLikeProject(v: unknown): boolean {
  const p = v as { source?: unknown; circuit?: { parts?: unknown; wires?: unknown } } | null;
  return !!p && isStr(p.source) && !!p.circuit && Array.isArray(p.circuit.parts) && Array.isArray(p.circuit.wires);
}

function parseBase(v: unknown): TaskBase | string {
  if (!v || typeof v !== 'object') return '这份作业不完整：没有写「基于什么开始做」（base 字段缺了）。请让老师重新发一份';
  const b = v as { type?: unknown; id?: unknown; project?: unknown };
  if (b.type === 'example') {
    if (!isStr(b.id) || !b.id.trim()) return '这份作业文件坏了：基础例程的编号是空的。请让老师重新发一份';
    return { type: 'example', id: b.id.trim() };
  }
  if (b.type === 'project') {
    if (!looksLikeProject(b.project)) return '这份作业文件坏了：里面带的那份实验不完整（没有代码和电路）。请让老师重新发一份';
    return { type: 'project', project: b.project as Project };
  }
  return '这份作业文件坏了：「基于什么开始做」写得不对（base.type 不是 example 也不是 project）。请让老师重新发一份';
}

/**
 * 校验并整理一份任务卡内容。错误回一句能直接给学生看的人话，不做第二遍猜测。
 * 读得宽容：可空字段（teacher / tips / dueAt / requirements）缺了就补默认值。
 */
export function parseTaskCard(raw: unknown): { task: TaskFile } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: '这个文件不是老师发的作业：内容不是一份 JSON 对象' };
  }
  const o = raw as Record<string, unknown>;
  if (o.kind !== 'sncc-task') {
    return { error: '这个文件不是老师发的作业（文件里的 kind 不是 sncc-task）。要打开实验文件，请用顶栏的「打开」' };
  }
  if (o.version !== 1) {
    return { error: '这份作业是新版本芯工坊出的。请先把芯工坊升级到最新版，再打开它' };
  }
  if (!isStr(o.id) || !o.id.trim()) return { error: '这份作业不完整：缺了编号（id）。请让老师重新发一份' };
  if (!isStr(o.title) || !o.title.trim()) return { error: '这份作业不完整：缺了作业名。请让老师重新发一份' };
  if (!isStr(o.goal)) return { error: '这份作业不完整：缺了「目标」这一栏。请让老师重新发一份' };
  const stepsRaw: unknown = o.steps === undefined ? [] : o.steps;
  if (!Array.isArray(stepsRaw) || !stepsRaw.every((s) => isStr(s))) {
    return { error: '这份作业文件坏了：步骤清单的格式不对。请让老师重新发一份' };
  }
  const base = parseBase(o.base);
  if (typeof base === 'string') return { error: base };
  if (o.dueAt !== null && o.dueAt !== undefined && (typeof o.dueAt !== 'number' || !Number.isFinite(o.dueAt))) {
    return { error: '这份作业文件坏了：截止时间写得不对。请让老师重新发一份' };
  }
  const reqRaw: unknown = o.requirements === undefined ? [] : o.requirements;
  if (!Array.isArray(reqRaw) || !reqRaw.every((r) => !!r && typeof r === 'object' && isStr((r as TaskRequirement).text))) {
    return { error: '这份作业文件坏了：要求清单的格式不对（每一项要有一句 text）。请让老师重新发一份' };
  }
  if (typeof o.createdAt !== 'number' || !Number.isFinite(o.createdAt)) {
    return { error: '这份作业不完整：没有创建时间。请让老师重新发一份' };
  }
  const requirements: TaskRequirement[] = (reqRaw as Array<{ text: string; doneHint?: unknown }>).map((r) => ({
    text: r.text.trim(),
    doneHint: isStr(r.doneHint) ? r.doneHint.trim() : '',
  }));
  return {
    task: {
      kind: 'sncc-task',
      version: 1,
      id: o.id.trim(),
      title: o.title.trim(),
      teacher: isStr(o.teacher) ? o.teacher.trim() : '',
      createdAt: o.createdAt,
      dueAt: typeof o.dueAt === 'number' ? o.dueAt : null,
      goal: o.goal.trim(),
      steps: (stepsRaw as string[]).map((s) => s.trim()).filter(Boolean),
      tips: isStr(o.tips) ? o.tips.trim() : '',
      base,
      requirements,
    },
  };
}

/** 组一份作业文件（字段按 docs/HOME.md §7 齐全）。名字 / 班级由调用方先查过非空 */
export function buildHomeworkFile(input: {
  task: Pick<TaskFile, 'id' | 'title'>;
  student: string;
  className: string;
  note: string;
  submittedAt: number;
  project: Project;
  summary: HomeworkSummary;
  quizDetail: QuizDetailItem[];
  /** 提交编号（tasks/store.ts 的 loadSubmissionId）；不传就不写这个字段 */
  sid?: string;
}): HomeworkFile {
  return {
    kind: 'sncc-homework',
    version: 1,
    ...(input.sid ? { sid: input.sid } : {}),
    taskId: input.task.id,
    taskTitle: input.task.title,
    student: input.student,
    className: input.className,
    submittedAt: input.submittedAt,
    project: input.project,
    note: input.note,
    summary: input.summary,
    quizDetail: input.quizDetail,
  };
}

// ───────────── 截止时间 ─────────────

/** 不到一天 = 黄（提醒赶紧做）；过了 = 红 */
export const DUE_SOON_MS = 24 * 60 * 60 * 1000;

export type DueStatus = 'none' | 'ok' | 'soon' | 'over';

export function dueStatus(dueAt: number | null, now: number): DueStatus {
  if (dueAt === null || !Number.isFinite(dueAt)) return 'none';
  if (now > dueAt) return 'over';
  if (dueAt - now <= DUE_SOON_MS) return 'soon';
  return 'ok';
}

/** 截止时间给人看的一句话：'12月20日 23:59 截止' / '…（还剩 3 小时 20 分）' / '…已截止' */
export function dueText(dueAt: number, now: number): string {
  const d = new Date(dueAt);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const dateStr = `${d.getMonth() + 1}月${d.getDate()}日`;
  if (now > dueAt) return `${dateStr} ${hm} 已截止`;
  const left = dueAt - now;
  if (left <= DUE_SOON_MS) {
    const h = Math.floor(left / 3600000);
    const m = Math.floor((left % 3600000) / 60000);
    return h >= 1 ? `${dateStr} ${hm}（还剩 ${h} 小时${m > 0 ? ` ${m} 分` : ''}）` : `${dateStr} ${hm}（还剩 ${m} 分钟）`;
  }
  return `${dateStr} ${hm} 截止`;
}
