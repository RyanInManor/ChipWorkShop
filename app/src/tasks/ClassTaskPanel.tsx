/**
 * 作业面板（主界面卡片 id = class-task）：两个页签。「布置作业化繁为简」第一档。
 *  - 发作业（老师）：上头一张快捷卡——作业名自动带上现在工作台里的实验名，「要求」一句话可不填，
 *    选好存到哪点「发出去」就完事；署名 / 步骤 / 提示 / 截止时间 / 要求清单收在下面的折叠区，
 *    点开是完整表单（表单里的「任务名」和快捷卡的「作业名」是同一个草稿字段，两边同步）。
 *    作业文件（.sncctask.json）由本机服务直接存进 U 盘 / 桌面的「芯工坊作业」文件夹，
 *    服务连不上退回浏览器下载。也能打开已有的作业文件接着改。
 *  - 做作业（学生）：打开老师发的 .sncctask.json（选文件 / 拖到窗口上，拖进来直接开工）→
 *    看目标、步骤、要求、截止时间；「开始做」载入基础实验进工作台；做到一半关掉面板，
 *    工作台顶栏下面的作业条还在；回来填名字交作业（.sncchomework.json，也存进「芯工坊作业」文件夹）。
 * 文件格式的校验和文件读写都在 ./types.ts 和 ./actions.ts，存到哪、存完的提示在 ./handout.ts，这里只管长什么样。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { EXAMPLES } from '../examples';
import { allExamples } from '../home/shared';
import { appStore, notify, useApp } from '../store';
import type { Project } from '../store';
import type { HomePanelProps } from '../home/panels';
import { exportHomework, openTaskFile, sendTask, startTaskWork } from './actions';
import { handout, handoutPlaceLabel, loadHandoutChoice, pickHandoutTarget, saveHandoutChoice, type HandoutPlaces, type HandoutTarget } from './handout';
import { consumeSubmitFocusRequest, getTask, getTabRequest, loadStudent, saveStudent, stableTaskIdentity, useChecks, useTask, useTabRequest, type TaskTab } from './store';
import { isTaskFile, parseTaskCard, dueStatus, dueText, type TaskBase, type TaskFile, type TaskRequirement } from './types';
import { TaskBar } from './TaskBar';
import './tasks.css';

/* ── 小图标（16px 线性、描边 1.6、圆头） ── */

function ClipboardIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4.5" y="3.5" width="11" height="14" rx="2" />
      <path d="M7.5 3.5v-1h5v1M7.5 8.5h5M7.5 11.5h5M7.5 14.5h3" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3 2.8 16h14.4L10 3z" />
      <path d="M10 8.5v3.5M10 14.4v.1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6.5l2.4 2.4 4.6-5.3" />
    </svg>
  );
}

/* ── 截止时间的角标 ── */

function DueBadge({ dueAt }: { dueAt: number | null }) {
  const due = dueStatus(dueAt, Date.now());
  if (due === 'none' || dueAt === null) return null;
  return (
    <span className={`tk-due tk-due-${due}`} title={due === 'over' ? '已经过了老师定的时间，尽快交' : undefined}>
      {dueText(dueAt, Date.now())}
    </span>
  );
}

/* ── 任务卡的样子（学生看的和老师预览的是同一张卡） ── */

function TaskCard({ task, preview }: { task: TaskFile; preview?: boolean }) {
  const [checks, toggle] = useChecks(task.id, task.requirements.length);
  return (
    <div className="tk-card">
      <h3 className="tk-title">{task.title}</h3>
      <div className="tk-meta">
        {task.teacher ? <span>出题：{task.teacher}</span> : null}
        <DueBadge dueAt={task.dueAt} />
      </div>
      {task.goal ? (
        <p className="tk-goal">
          <span className="tk-label">目标</span>
          {task.goal}
        </p>
      ) : null}
      {task.steps.length > 0 && (
        <>
          <div className="tk-label tk-label-gap">步骤</div>
          <ol className="tk-steps">
            {task.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </>
      )}
      {task.requirements.length > 0 && (
        <>
          <div className="tk-label tk-label-gap">要求（做完一条勾一条）</div>
          <div className="tk-checks">
            {task.requirements.map((r, i) =>
              preview ? (
                <div key={i} className="tk-reqrow-preview">
                  <span className="tk-reqrow-text">{r.text}</span>
                  {r.doneHint ? <span className="tk-check-hint">怎么算完成：{r.doneHint}</span> : null}
                </div>
              ) : (
                <button key={i} type="button" className="tk-check" data-done={checks[i] ? '1' : '0'} onClick={() => toggle(i)}>
                  <span className="tk-check-box" aria-hidden="true">
                    {checks[i] ? <CheckIcon /> : null}
                  </span>
                  <span className="tk-check-main">
                    <span className="tk-check-text">{r.text}</span>
                    {r.doneHint ? <span className="tk-check-hint">怎么算完成：{r.doneHint}</span> : null}
                  </span>
                </button>
              ),
            )}
          </div>
        </>
      )}
      {task.tips ? (
        <p className="tk-tips">
          <span className="tk-label">提示</span>
          {task.tips}
        </p>
      ) : null}
    </div>
  );
}

/* ── 「存到」单选片（发作业和交作业共用一套；能选的只有本机服务说有的那几处） ── */

function TargetPicker({
  places,
  ready,
  value,
  onChange,
  fallback,
}: {
  /** handout.places() 的结果；null = 服务连不上 */
  places: HandoutPlaces | null;
  /** 有没有问过本机服务（没问完之前不出单选） */
  ready: boolean;
  value: HandoutTarget | null;
  onChange: (t: HandoutTarget) => void;
  /** 服务连不上（或两处都用不了）时显示的一行灰字，发作业和交作业说得不一样 */
  fallback: string;
}) {
  if (!ready) return <div className="tk-picker-note">正在看能存到哪…</div>;
  const hasUsb = !!places?.usb;
  const hasDesktop = !!places?.desktop;
  if (!hasUsb && !hasDesktop) return <div className="tk-picker-note">{fallback}</div>;
  return (
    <div className="tk-chipgroup" role="group" aria-label="存到哪">
      {hasUsb && (
        <button
          type="button"
          className="tk-chip"
          data-target="usb"
          data-on={value === 'usb' ? '1' : '0'}
          aria-pressed={value === 'usb'}
          onClick={() => onChange('usb')}
        >
          {handoutPlaceLabel('usb', places)}
        </button>
      )}
      {hasDesktop && (
        <button
          type="button"
          className="tk-chip"
          data-target="desktop"
          data-on={value === 'desktop' ? '1' : '0'}
          aria-pressed={value === 'desktop'}
          onClick={() => onChange('desktop')}
        >
          桌面
        </button>
      )}
    </div>
  );
}

/* ── 面板 ── */

interface Draft {
  id: string | null;
  createdAt: number | null;
  title: string;
  teacher: string;
  goal: string;
  /** 每行一步 */
  stepsText: string;
  tips: string;
  /** datetime-local 的值；空 = 没定截止时间 */
  dueInput: string;
  baseKind: 'example' | 'project';
  exampleId: string;
  requirements: TaskRequirement[];
}

function blankDraft(): Draft {
  const examples = allExamples(EXAMPLES);
  const first = examples.find((e) => e.id === 'flow-led') ?? examples[0];
  return { id: null, createdAt: null, title: '', teacher: '', goal: '', stepsText: '', tips: '', dueInput: '', baseKind: 'example', exampleId: first?.id ?? '', requirements: [] };
}

function fromTask(task: TaskFile): Draft {
  return {
    id: task.id,
    createdAt: task.createdAt,
    title: task.title,
    teacher: task.teacher,
    goal: task.goal,
    stepsText: task.steps.join('\n'),
    tips: task.tips,
    dueInput: task.dueAt !== null ? toLocalInput(task.dueAt) : '',
    baseKind: task.base.type,
    exampleId: task.base.type === 'example' ? task.base.id : '',
    requirements: task.requirements.map((r) => ({ ...r })),
  };
}

function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 把草稿整理成任务卡（导出和左边的预览共用；字段没填好就先按空的样子显示） */
function draftToTask(draft: Draft): TaskFile {
  const dueAt = draft.dueInput ? new Date(draft.dueInput).getTime() : null;
  const base: TaskBase =
    draft.baseKind === 'project'
      ? { type: 'project', project: JSON.parse(JSON.stringify(appStore.get().project)) as Project }
      : { type: 'example', id: draft.exampleId };
  return {
    kind: 'sncc-task',
    version: 1,
    id: draft.id ?? '（导出时生成）',
    title: draft.title.trim(),
    teacher: draft.teacher.trim(),
    createdAt: draft.createdAt ?? Date.now(),
    dueAt: dueAt !== null && Number.isFinite(dueAt) ? dueAt : null,
    goal: draft.goal.trim(),
    steps: draft.stepsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    tips: draft.tips.trim(),
    base,
    requirements: draft.requirements
      .map((r) => ({ text: r.text.trim(), doneHint: r.doneHint.trim() }))
      .filter((r) => r.text),
  };
}

/** 上次面板挂出来时见过的页签请求号。任务条上的按钮（openClassTask）会先把请求号 +1 再开面板，
 *  从功能条卡片直接开面板则没有新请求——这时第一屏照「有没有开着作业」定：开着落「做作业」，否则落「发作业」。 */
let seenTabReqN = 0;

export default function ClassTaskPanel({ onClose }: HomePanelProps) {
  // 页签：任务条上的按钮点名了哪页就落哪页；从功能条点进来（没有新请求）按有没有开着的作业定
  const [tab, setTab] = useState<TaskTab>(() => {
    const req = getTabRequest();
    // 这里只读不记：带「交作业」的请求要在下面的 effect 里滚到交作业那张卡，记号由它来记
    return req.n !== seenTabReqN ? req.tab : getTask() ? 'do' : 'make';
  });
  const tabReq = useTabRequest();
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [flash, setFlash] = useState(false);
  // 「存到」：本机服务现在能存的地方（U 盘 / 桌面）和选中的那处；发作业、交作业共用一份
  const [places, setPlaces] = useState<HandoutPlaces | null>(null);
  const [placesReady, setPlacesReady] = useState(false);
  const [target, setTarget] = useState<HandoutTarget | null>(null);
  // 发 / 交进行中：按钮禁用，防连点
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // 「更多要求」折叠区，默认收起
  const [moreOpen, setMoreOpen] = useState(false);

  // 学生这头
  const task = useTask();
  const [student, setStudent] = useState(() => loadStudent());
  const [note, setNote] = useState('');
  const doFileRef = useRef<HTMLInputElement>(null);
  const makeFileRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLDivElement>(null);

  // 老师这头
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const draftDirty = useRef(false);
  const projectName = useApp((s) => s.project.name);
  const examples = useMemo(() => allExamples(EXAMPLES), []);

  useEffect(() => {
    // n 为 0 = 从来没人请求过；n 和上次见的一样 = 这次开面板不是因为新请求（功能条卡片）
    if (tabReq.n === 0 || tabReq.n === seenTabReqN) return;
    seenTabReqN = tabReq.n;
    setTab(tabReq.tab);
    if (!consumeSubmitFocusRequest()) return;
    // 「交作业」按钮：切到做作业页签后把交作业那张卡滚进视野、亮一下
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1500);
    requestAnimationFrame(() => submitRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return () => clearTimeout(t);
  }, [tabReq]);

  // 第一次切到「发作业」：如果学生那头已经开着一份作业，把它拿过来接着改（省得老师再选一遍文件）；
  // 没有的话，作业名还空着（用户没打过字）就先填上现在工作台里的实验名
  useEffect(() => {
    if (tab !== 'make' || draftDirty.current) return;
    const cur = getTask();
    if (cur) {
      setDraft(fromTask(cur));
      return;
    }
    setDraft((d) => (d.title.trim() ? d : { ...d, title: projectName }));
    // 只在没打过字时做（setDraftPatch 会记下 draftDirty）
  }, [tab, projectName]);

  // 问本机服务现在能存到哪（U 盘 / 桌面）；连不上回 null，界面改说「会走浏览器下载」
  useEffect(() => {
    let alive = true;
    void handout.places().then((p) => {
      if (!alive) return;
      setPlaces(p);
      setPlacesReady(true);
      setTarget(pickHandoutTarget(p, loadHandoutChoice()));
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ── 文件的打开（做作业：选文件 / 拖进来） ── */

  const onPickFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    void openTaskFile(f)
      .then((err) => {
        if (err) setFileError(err);
        else setFileError(null);
      })
      .catch(() => setFileError('这个文件读不出来（可能已经被挪走或删了）'));
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    // 这块面板自己处理，别再冒到窗口那一层（App.tsx 会把同一个文件再交给 openTaskFile 一遍：
    // 「打开作业」的学习事迹会记两次，面板刚收起来又被那边的 openHomePanel 打开）
    e.stopPropagation();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    if (!isTaskFile(f.name)) {
      setFileError('这不是老师发的作业，作业文件的文件名以 .sncctask.json 结尾。要打开实验请用顶栏的「打开」');
      return;
    }
    void openTaskFile(f)
      .then((err) => {
        if (err) setFileError(err);
        else setFileError(null);
      })
      .catch(() => setFileError('这个文件读不出来（可能已经被挪走或删了）'));
  };

  /* ── 发作业：打开已有作业文件接着改 ── */

  const openForEdit = async (f: File) => {
    let text: string;
    try {
      text = await f.text();
    } catch {
      setFileError('这个文件读不出来（可能已经被挪走或删了）');
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      setFileError('这个文件打不开：内容不是 JSON 文本（可能传的时候被弄坏了）');
      return;
    }
    const r = parseTaskCard(raw);
    if ('error' in r) {
      setFileError(r.error);
      return;
    }
    draftDirty.current = true;
    setDraft(fromTask(r.task));
    setFileError(null);
    notify('info', `已打开作业「${r.task.title}」，改完再发一份新的`);
  };

  /** 快捷卡那颗「发出去」：现在工作台里的实验 + 作业名 + 一句要求，两下完成（存到哪、存完的提示条都由 sendTask 管） */
  const quickSend = () => {
    const t = draft.title.trim();
    if (!t) {
      notify('warn', '先给作业起个名字');
      return;
    }
    const p = appStore.get().project;
    if (!p.source.trim() && p.circuit.parts.length === 0) {
      notify('warn', '现在工作台里是空实验（没有代码也没有元件）。先载入例程或写点代码，再发作业');
      return;
    }
    const dueAt = draft.dueInput ? new Date(draft.dueInput).getTime() : null;
    const now = Date.now();
    // 编号和创建时间按内容定死（stableTaskIdentity）：同一份内容再点一次「发出去」，文件一字不差，
    // 本机服务直接替换，不再冒「名字 (2)」。发完把编号写回草稿，接着改内容再发才会另存新版本。
    const body: TaskFile = {
      kind: 'sncc-task',
      version: 1,
      id: '',
      title: t,
      teacher: draft.teacher.trim(),
      createdAt: 0,
      dueAt: dueAt !== null && Number.isFinite(dueAt) ? dueAt : null,
      goal: draft.goal.trim(),
      steps: [],
      tips: draft.tips.trim(),
      base: { type: 'project', project: JSON.parse(JSON.stringify(appStore.get().project)) as Project },
      requirements: [],
    };
    const ident = stableTaskIdentity(JSON.stringify(body), now, draft.id !== null && draft.createdAt !== null ? { id: draft.id, createdAt: draft.createdAt } : undefined);
    const taskOut: TaskFile = { ...body, id: ident.id, createdAt: ident.createdAt };
    setSending(true);
    void sendTask(taskOut, target).then((ok) => {
      setSending(false);
      if (ok) {
        setDraft((d) => ({ ...d, id: ident.id, createdAt: ident.createdAt }));
        if (target) saveHandoutChoice(target);
      }
    });
  };

  /** 折叠区表单那颗「发出去」：完整表单（可基于例程），和快捷卡共用「存到」和进行中状态 */
  const sendDraft = () => {
    const t = draft.title.trim();
    if (!t) {
      notify('warn', '先给作业起个名字');
      return;
    }
    if (draft.baseKind === 'example' && !draft.exampleId) {
      notify('warn', '在「基于」里选一个基础例程，学生点「开始做」才有实验可载');
      return;
    }
    if (draft.baseKind === 'project') {
      const p = appStore.get().project;
      if (!p.source.trim() && p.circuit.parts.length === 0) {
        notify('warn', '现在工作台里是空实验（没有代码也没有元件）。先载入例程或写点代码，再发作业');
        return;
      }
    }
    if (draft.dueInput) {
      const ts = new Date(draft.dueInput).getTime();
      if (!Number.isFinite(ts)) {
        notify('warn', '截止时间的格式不对，重新选一下时间');
        return;
      }
    }
    const now = Date.now();
    // 编号按内容定死（和快捷卡同一条路）：重发同一份内容不再另存「(2)」；草稿里已有编号（打开已有作业接着改 /
    // 这次开着发过）就沿用，改了内容再发服务照旧另存「(2)」
    const body = draftToTask({ ...draft, title: t, id: '', createdAt: 0 });
    const ident = stableTaskIdentity(JSON.stringify(body), now, draft.id !== null && draft.createdAt !== null ? { id: draft.id, createdAt: draft.createdAt } : undefined);
    const taskOut: TaskFile = { ...body, id: ident.id, createdAt: ident.createdAt };
    setSending(true);
    void sendTask(taskOut, target).then((ok) => {
      setSending(false);
      if (ok) {
        setDraft((d) => ({ ...d, id: ident.id, createdAt: ident.createdAt }));
        if (target) saveHandoutChoice(target);
      }
    });
  };

  const setDraftPatch = (patch: Partial<Draft>) => {
    draftDirty.current = true;
    setDraft((d) => ({ ...d, ...patch }));
  };

  const submit = async () => {
    setSubmitting(true);
    const ok = await exportHomework({ student: student.name, className: student.className, note }, target);
    setSubmitting(false);
    if (ok) {
      if (target) saveHandoutChoice(target);
      setNote('');
    }
  };

  const previewTask = useMemo(() => draftToTask(draft), [draft]);
  const hasCard = !!task;
  const due = task ? dueStatus(task.dueAt, Date.now()) : 'none';

  return (
    // 拖任务卡文件到面板上也能打开（主会话还会把「拖文件进窗口」接给 openTaskFile，两头都能用）
    <div
      className={`tk-panel${dragging ? ' tk-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="tk-tabs" role="tablist">
        <button type="button" role="tab" className="tk-tab" data-active={tab === 'do' ? '1' : '0'} aria-selected={tab === 'do'} onClick={() => setTab('do')}>
          做作业
        </button>
        <button type="button" role="tab" className="tk-tab" data-active={tab === 'make' ? '1' : '0'} aria-selected={tab === 'make'} onClick={() => setTab('make')}>
          发作业
        </button>
      </div>

      {fileError && (
        <div className="tk-error" role="alert">
          <span className="tk-error-icon">
            <WarnIcon />
          </span>
          <span>{fileError}</span>
          <button
            type="button"
            className="tk-error-close"
            aria-label="关掉这条提示"
            onClick={() => setFileError(null)}
          >
            ×
          </button>
        </div>
      )}

      <input ref={doFileRef} type="file" hidden accept=".json,.sncctask.json" onChange={onPickFile} />
      <input
        ref={makeFileRef}
        type="file"
        hidden
        accept=".json,.sncctask.json"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void openForEdit(f);
        }}
      />

      {tab === 'do' ? (
        <div className="tk-body tk-do">
          {!hasCard ? (
            <div className="tk-empty">
              <span className="tk-empty-icon">
                <ClipboardIcon />
              </span>
              <b>还没有打开作业</b>
              <span>
                把老师发的作业文件（.sncctask.json）拖到<b>芯工坊的窗口上</b>，拖进来直接开工，或者点下面的按钮选文件
              </span>
              <button type="button" className="btn" onClick={() => doFileRef.current?.click()}>
                打开作业文件…
              </button>
            </div>
          ) : (
            <>
              <TaskCard task={task as TaskFile} />
              <div className="tk-card tk-actioncard">
                <div className="tk-btnrow">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      void startTaskWork().then((ok) => {
                        // 已经进工作台了就收起面板，让学生直接写代码；没换成（选了回去保存 / 例程找不到）就留在面板里
                        if (ok) onClose();
                      });
                    }}
                  >
                    开始做
                  </button>
                  <span className="tk-dim">
                    {due === 'over'
                      ? '已经过了截止时间，还是可以做，做完尽快交。'
                      : '载入作业的基础实验，进工作台开始改。做到一半回来这里看要求，要求勾选都还在。'}
                  </span>
                </div>
                <div className="tk-barhint">做作业时，工作台顶栏下面会一直挂着这样一根作业条（点要求记下哪条做完了）：</div>
                <div className="tk-barpreview">
                  <TaskBar />
                </div>
              </div>

              <div ref={submitRef} className={`tk-card tk-submit${flash ? ' tk-flash' : ''}`}>
                <h3 className="tk-subtitle">交作业</h3>
                <div className="tk-frow">
                  <span className="tk-flabel">名字</span>
                  <input
                    className="tk-input"
                    value={student.name}
                    placeholder="你的名字"
                    onChange={(e) => {
                      const name = e.target.value;
                      setStudent((s) => ({ ...s, name }));
                    }}
                    onBlur={() => saveStudent(student)}
                  />
                </div>
                <div className="tk-frow">
                  <span className="tk-flabel">班级</span>
                  <input
                    className="tk-input"
                    value={student.className}
                    placeholder="比如：单片机 1 班"
                    onChange={(e) => {
                      const className = e.target.value;
                      setStudent((s) => ({ ...s, className }));
                    }}
                    onBlur={() => saveStudent(student)}
                  />
                </div>
                {!student.className.trim() && (
                  <div className="tk-clshint" role="note">
                    班级没填的话，老师收作业的时候同名同学分不清是哪个班的。建议填上（不填也能交）。
                  </div>
                )}
                <div className="tk-frow tk-frow-top">
                  <span className="tk-flabel">想说的话</span>
                  <textarea
                    className="tk-input"
                    rows={2}
                    value={note}
                    placeholder="有什么想跟老师说的（可以不填）"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
                <div className="tk-frow tk-frow-top">
                  <span className="tk-flabel">存到</span>
                  <TargetPicker
                    places={places}
                    ready={placesReady}
                    value={target}
                    onChange={setTarget}
                    fallback="本机服务没接上：交作业会走浏览器下载（掉进「下载」文件夹），再把它交给老师"
                  />
                </div>
                <div className="tk-btnrow">
                  <button type="button" className="btn primary" disabled={submitting} onClick={() => void submit()}>
                    {submitting ? '正在交…' : '交作业'}
                  </button>
                  <span className="tk-dim">
                    {placesReady && (!places || (!places.usb && !places.desktop))
                      ? '本机服务没接上：交作业会走浏览器下载（掉进「下载」文件夹），再把它交给老师'
                      : '作业会存进所选位置的「芯工坊作业」文件夹，文件名：班级_姓名_作业名.sncchomework.json。里面带：现在工作台里的实验、你在芯工坊里答题和练习的数字。个人信息只有名字和班级。'}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="tk-body tk-make">
          <div className="tk-preview-col">
            <div className="tk-preview-label">学生看到的作业</div>
            <TaskCard task={previewTask} preview />
            <div className="tk-dim">学生点「开始做」会载入作业里带的基础实验进工作台，做完回来交作业。</div>
          </div>
          <div className="tk-form-col">
            <div className="tk-card tk-quick">
              <h3 className="tk-subtitle">把现在的实验发成作业</h3>
              <label className="tk-frow">
                <span className="tk-flabel">作业名</span>
                <input className="tk-input" value={draft.title} placeholder="比如：把流水灯改成呼吸灯" onChange={(e) => setDraftPatch({ title: e.target.value })} />
              </label>
              <div className="tk-hint">发出去的是：现在工作台里的实验「{projectName}」（代码 + 电路）+ 下面这句要求</div>
              <label className="tk-frow tk-frow-wide tk-frow-top">
                <span className="tk-flabel">要求（可不填）</span>
                <input
                  className="tk-input"
                  value={draft.goal}
                  placeholder="一句话，比如：用定时器把流水灯改成呼吸灯"
                  onChange={(e) => setDraftPatch({ goal: e.target.value })}
                />
              </label>
              <div className="tk-frow tk-frow-top">
                <span className="tk-flabel">存到</span>
                <TargetPicker
                  places={places}
                  ready={placesReady}
                  value={target}
                  onChange={setTarget}
                  fallback="本机服务没接上：发出去会走浏览器下载（掉进「下载」文件夹）"
                />
              </div>
              <div className="tk-btnrow">
                <button type="button" className="btn primary" disabled={sending} onClick={quickSend}>
                  {sending ? '正在发…' : '发出去'}
                </button>
              </div>
            </div>

            <div className="tk-fold">
              <button type="button" className="tk-fold-head" data-open={moreOpen ? '1' : '0'} aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
                <span className="tk-fold-chevron" aria-hidden="true">
                  ▸
                </span>
                更多要求（署名、步骤、提示、截止时间、要求清单）
              </button>
              {moreOpen && (
                <div className="tk-fold-body">
                  <label className="tk-frow">
                    <span className="tk-flabel">作业名</span>
                    <input className="tk-input" value={draft.title} placeholder="比如：把流水灯改成呼吸灯" onChange={(e) => setDraftPatch({ title: e.target.value })} />
                  </label>
                  <label className="tk-frow">
                    <span className="tk-flabel">署名</span>
                    <input className="tk-input" value={draft.teacher} placeholder="你的名字（可空）" onChange={(e) => setDraftPatch({ teacher: e.target.value })} />
                  </label>
                  <label className="tk-frow tk-frow-top">
                    <span className="tk-flabel">目标</span>
                    <textarea className="tk-input" rows={2} value={draft.goal} placeholder="一句话：要做成什么样（可空）" onChange={(e) => setDraftPatch({ goal: e.target.value })} />
                  </label>
                  <label className="tk-frow tk-frow-top">
                    <span className="tk-flabel">步骤</span>
                    <textarea
                      className="tk-input"
                      rows={4}
                      value={draft.stepsText}
                      placeholder={'一行一步，比如：\n1. 载入流水灯例程\n2. 把延时 500 改成呼吸效果'}
                      onChange={(e) => setDraftPatch({ stepsText: e.target.value })}
                    />
                  </label>
                  <label className="tk-frow tk-frow-top">
                    <span className="tk-flabel">提示</span>
                    <textarea className="tk-input" rows={2} value={draft.tips} placeholder="卡住了看哪里（可空）" onChange={(e) => setDraftPatch({ tips: e.target.value })} />
                  </label>
                  <label className="tk-frow">
                    <span className="tk-flabel">截止时间</span>
                    <input className="tk-input" type="datetime-local" value={draft.dueInput} onChange={(e) => setDraftPatch({ dueInput: e.target.value })} />
                  </label>
                  <label className="tk-frow">
                    <span className="tk-flabel">基于</span>
                    <select
                      className="tk-input"
                      value={draft.baseKind === 'project' ? '__project' : draft.exampleId}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === '__project') setDraftPatch({ baseKind: 'project' });
                        else setDraftPatch({ baseKind: 'example', exampleId: v });
                      }}
                    >
                      {examples.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          例程：{ex.name}
                        </option>
                      ))}
                      <option value="__project">用当前工作台里的实验</option>
                    </select>
                  </label>
                  {draft.baseKind === 'project' && (
                    <div className="tk-hint">会把现在工作台里的实验「{projectName}」整份放进作业，学生点「开始做」就载入它。</div>
                  )}

                  <div className="tk-label tk-label-gap">要求清单（做完一条勾一条，「怎么算完成」是给学生自查的提示）</div>
                  <div className="tk-reqlist">
                    {draft.requirements.map((r, i) => (
                      <div className="tk-reqrow" key={i}>
                        <input
                          className="tk-input"
                          value={r.text}
                          placeholder="要求，比如：必须用定时器"
                          onChange={(e) => {
                            const text = e.target.value;
                            setDraft((d) => {
                              draftDirty.current = true;
                              const reqs = d.requirements.map((x, j) => (j === i ? { ...x, text } : x));
                              return { ...d, requirements: reqs };
                            });
                          }}
                        />
                        <input
                          className="tk-input"
                          value={r.doneHint}
                          placeholder="怎么算完成（可选），比如：代码里有 TMOD"
                          onChange={(e) => {
                            const doneHint = e.target.value;
                            setDraft((d) => {
                              draftDirty.current = true;
                              const reqs = d.requirements.map((x, j) => (j === i ? { ...x, doneHint } : x));
                              return { ...d, requirements: reqs };
                            });
                          }}
                        />
                        <button
                          type="button"
                          className="btn sm"
                          title="删掉这一条"
                          onClick={() => setDraftPatch({ requirements: draft.requirements.filter((_, j) => j !== i) })}
                        >
                          删
                        </button>
                      </div>
                    ))}
                    <button type="button" className="btn sm" onClick={() => setDraftPatch({ requirements: [...draft.requirements, { text: '', doneHint: '' }] })}>
                      添加一条要求
                    </button>
                  </div>

                  <div className="tk-frow tk-frow-top tk-fold-send">
                    <span className="tk-flabel">存到</span>
                    <TargetPicker
                      places={places}
                      ready={placesReady}
                      value={target}
                      onChange={setTarget}
                      fallback="本机服务没接上：发出去会走浏览器下载（掉进「下载」文件夹）"
                    />
                  </div>
                  <div className="tk-actions">
                    <button type="button" className="btn primary" disabled={sending} onClick={sendDraft}>
                      {sending ? '正在发…' : '发出去'}
                    </button>
                    <button type="button" className="btn" onClick={() => makeFileRef.current?.click()}>
                      打开作业文件，接着改…
                    </button>
                    <span className="tk-dim">发出去的是 .sncctask.json 文件，发到班级群 / 拷给学生。</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
