/**
 * 作业（以前叫课堂任务卡）的动作：打开老师发的作业（选文件 / 主会话拖文件进来调）、开始做（载入基础实验进工作台）、
 * 老师把作业发出去、学生交作业。组件只管调用，文件格式的校验在 types.ts，文件落到哪里在 handout.ts。
 */
import { EXAMPLES } from '../examples';
import { allExamples } from '../home/shared';
import { closeHomePanel, openHomePanel } from '../home/panels';
import { learnLog, learnStats, recordLearn } from '../home/learnEvents';
import { askConfirm, appStore, notify } from '../store';
import type { Project } from '../store';
import { loadExample, parseProjectContent } from '../actions';
import { getTask, loadStudent, requestTaskTab, saveStudent, setCurrentTask, loadSubmissionId, type TaskTab } from './store';
import { buildHomeworkFile, isTaskFile, parseTaskCard, sanitizeFileName, type HomeworkFile, type TaskFile } from './types';
import { handout, handoutNotice, homeworkFileName, type HandoutResult, type HandoutTarget } from './handout';

/** 打开面板（已经开着就不动），顺手切到某个页签。主会话的工作台任务条调它 */
export function openClassTask(tab: TaskTab = 'do', focusSubmit = false): boolean {
  requestTaskTab(tab, focusSubmit);
  return openHomePanel('class-task');
}

/**
 * 打开一份作业文件（老师发的 .sncctask.json）：校验 → 换成新作业时先「直接开工」（把基础实验载进工作台），
 * 载入成功才记「现在做着的作业」。换不成（学生在确认框里选了「回去保存」/ 基础例程找不到 / 卡里带的实验坏了）
 * 就保持原来那份不动——工作台里是什么实验，作业条就得配什么作业，不然「交作业」会把旧实验配上新作业的编号。
 * 同一份作业已经开着（学生做到一半又把文件拖进来）就只把面板打开，绝不重新载入基础实验盖掉他写了一半的东西。
 * 成功回 null；失败回一句能直接给学生看的人话（主会话把它接进「拖文件进窗口」的流程）。
 */
export async function openTaskFile(file: File): Promise<string | null> {
  if (!isTaskFile(file.name)) {
    return '这不是老师发的作业：作业文件的文件名以 .sncctask.json 结尾';
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return '这个文件读不出来（可能已经被挪走或删了）';
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return '这个文件打不开：内容不是 JSON 文本（可能传的时候被弄坏了）';
  }
  const r = parseTaskCard(raw);
  if ('error' in r) return r.error;
  const sameOpen = getTask()?.id === r.task.id;
  if (!sameOpen) {
    const base = resolveTaskBase(r.task);
    if ('error' in base) {
      // 作业本身的问题（例程找不到 / 带的实验坏了）：提示原因，「现在做着的作业」不动
      notify('error', base.error);
      return null;
    }
    const started = await startTaskWork(r.task);
    if (!started) {
      // 学生在「现在的实验还没保存」的确认框里选了「回去保存」（或载入没成）：什么都不换，留在工作台
      notify('warn', `作业「${r.task.title}」没有打开：现在这份实验还没保存。先点顶栏的「保存」，再把这份作业拖进来`);
      return null;
    }
    setCurrentTask(r.task);
    recordLearn({ t: 'task', id: r.task.id, name: r.task.title, phase: 'open' });
    // 已经进工作台了：面板收起来，让学生直接写代码（要求都在工作台顶栏下面的作业条上）
    closeHomePanel();
    notify('info', `已打开作业「${r.task.title}」：基础实验已经载入，直接改就行。要求看工作台顶栏下面的作业条`, 'success');
    return null;
  }
  recordLearn({ t: 'task', id: r.task.id, name: r.task.title, phase: 'open' });
  requestTaskTab('do');
  openHomePanel('class-task');
  return null;
}

/** 任务「基于」的那份实验长什么样：name 是例程名 / 工程名（载入时提示用） */
export type ResolvedBase = { name: string; project: Project } | { error: string };

/** 把任务的 base 换成能装进编辑器的工程。例程不在了 / 卡里带的实验坏了都回人话 */
export function resolveTaskBase(task: TaskFile): ResolvedBase {
  if (task.base.type === 'example') {
    const baseId = task.base.id; // 先拿出来：回调里 TS 不认 narrowing
    const ex = allExamples(EXAMPLES).find((e) => e.id === baseId);
    if (!ex) return { error: `作业里的基础例程（${baseId}）在这台电脑上找不到。让老师确认一下例程名，或者重新发一份作业` };
    return { name: ex.name, project: ex.project };
  }
  const r = parseProjectContent({ project: task.base.project });
  if ('error' in r) return { error: '作业里带的那份实验不完整，装不进工作台。请让老师重新发一份' };
  return { name: r.project.name, project: r.project };
}

/**
 * 「开始做」：载入任务的基础实验并进工作台。要载入哪份作业不传就取「现在做着的」（面板按钮的用法）；
 * openTaskFile 换作业时把还没接进去的那份传进来——这样载入没成（选了「回去保存」/ 出错）时，
 * 「现在做着的作业」还停在原来那份，不会出现作业条和工作台对不上。
 * 当前实验有没保存的改动时，loadExample 内部会先走现成的确认流程（confirmReplace）；学生选了「回去保存」就什么都不动。
 * 返回 true = 已经进工作台了。
 */
export async function startTaskWork(what: TaskFile | null = getTask()): Promise<boolean> {
  const task = what;
  if (!task) {
    notify('warn', '还没有打开作业。先打开老师发的 .sncctask.json 文件');
    return false;
  }
  const base = resolveTaskBase(task);
  if ('error' in base) {
    notify('error', base.error);
    return false;
  }
  const ok = await loadExample(base.name, base.project);
  if (!ok) return false;
  appStore.set({ view: 'work' });
  return true;
}

/** 把「存完了」的结果变成提示条弹出去；存进 U 盘 / 桌面的那条带一颗「打开文件夹」按钮 */
function announce(kind: 'task' | 'homework', r: HandoutResult): void {
  // 发出去 / 交作业有自己的音（Q61 的 sent）：handoutNotice 给的成功 cue 是 success（handout.test 钉着），
  // 在这里换成 sent——别的 kind（warn/error）照旧
  const sent = (n: ReturnType<typeof handoutNotice>): void =>
    notify(n.kind, n.text, n.cue === 'success' ? 'sent' : n.cue, n.action);
  handout
    .places()
    .then((places) => {
      const n = handoutNotice(kind, r, places, (target) => {
        void handout.openFolder(target).then((err) => {
          if (err) notify('warn', err);
        });
      });
      sent(n);
    })
    .catch(() => {
      // 连「能存到哪」都问不到（提示语里不带盘符就是了），该说的还是要说
      const n = handoutNotice(kind, r, null, () => {});
      sent(n);
    });
}

/**
 * 老师把作业发出去：存进 U 盘 / 桌面上的「芯工坊作业」文件夹（没说存到哪、或者本机服务连不上 → 退回浏览器下载），
 * 存完弹提示条。返回 true = 文件已经到手。
 */
export async function sendTask(task: TaskFile, target: HandoutTarget | null = null): Promise<boolean> {
  const title = task.title.trim();
  const r = await handout.put('task', `${sanitizeFileName(title) || '作业'}${'.sncctask.json'}`, JSON.stringify(task, null, 2), target);
  announce('task', r);
  return r.ok;
}

/** 老的叫法（面板里原来叫「导出任务卡」）：现在就是 sendTask */
export const exportTaskCard = sendTask;

export interface HomeworkForm {
  student: string;
  className: string;
  note: string;
}

/**
 * 「交作业」：带上现在工作台里的工程 + 学情数字 + 答过的题，存成 .sncchomework.json。
 * 存到 U 盘 / 桌面的「芯工坊作业」文件夹（没说存到哪、或者本机服务连不上 → 退回浏览器下载）。
 * 交之前两道检查：代码是空的 / 代码和基础实验一模一样，都先问一句再动。返回 true = 文件已经到手。
 */
export async function exportHomework(form: HomeworkForm, target: HandoutTarget | null = null): Promise<boolean> {
  const task = getTask();
  if (!task) {
    notify('warn', '还没有打开作业，交不了。先打开老师发的 .sncctask.json');
    return false;
  }
  const student = form.student.trim();
  if (!student) {
    notify('warn', '先填上名字，老师才知道这份作业是谁交的');
    return false;
  }
  const className = form.className.trim();
  const project = appStore.get().project;
  if (!project.source.trim()) {
    const go = await askConfirm({
      title: '代码还是空的',
      body: '作业文件里会带上现在工作台里的实验，可现在一行代码都还没有。\n确定就这样交吗？',
      okText: '就这样交',
      cancelText: '回去写代码',
    });
    if (!go) return false;
  } else {
    const base = resolveTaskBase(task);
    if (!('error' in base) && project.source === base.project.source) {
      const go = await askConfirm({
        title: '这和例程一模一样',
        body: '现在工作台里的代码和作业的基础实验一个字都没改，老师一眼就能看出来。\n确定要这样交吗？',
        okText: '确定要交',
        cancelText: '回去改改',
        danger: true,
      });
      if (!go) return false;
    }
  }
  // 只记名字和班级（下次自动带上，和学习记录里的名字是同一份）；「想说的话」是一次性的，不记
  saveStudent({ name: student, className });
  const stats = learnStats();
  const quizDetail = learnLog()
    .filter((e) => e.t === 'quiz')
    .map((e) => ({ id: e.id, ok: e.ok, at: e.at }));
  const hw: HomeworkFile = buildHomeworkFile({
    task,
    student,
    className,
    note: form.note.trim(),
    submittedAt: Date.now(),
    project,
    summary: {
      quizOk: stats.quizOk,
      quizDone: stats.quizDone,
      flashCount: stats.flashCount,
      flashOk: stats.flashOk,
      runCount: stats.runCount,
      examplesRun: stats.examplesRun,
    },
    quizDetail,
    sid: loadSubmissionId(task.id),
  });
  const r = await handout.put('homework', homeworkFileName(className, student, task.title), JSON.stringify(hw, null, 2), target);
  announce('homework', r);
  if (!r.ok) return false;
  recordLearn({ t: 'task', id: task.id, name: task.title, phase: 'submit' });
  return true;
}
