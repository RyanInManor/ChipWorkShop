/**
 * 老师侧：收作业 / 汇总。
 * 收法有三种（殊途同归，都汇成一张成绩单）：① U 盘插上点「收 U 盘里的作业」（本机服务把 U 盘
 * 「芯工坊作业」文件夹里的文件列出来）；② 把学生交来的文件或整个文件夹拖到这（拖进芯工坊窗口
 * 任何地方也行，见 collectDrop.ts）；③ 点「选择文件」一次挑多个。
 * .snccreport.json 和 .sncchomework.json 都认；同一个学生一行，点行展开明细 → 下面两张小统计
 * （按学生看 / 按题看）→ 导出两张 CSV（Excel 双击直接是中文）。作业里带的工程能「打开看看这个学生的实验」。
 * 同一份文件（内容完全一样）在这块面板开着期间只收一遍：重复的跳过，提示里说明跳了几份。
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { QUIZ } from '../daily/quiz';
import { confirmReplace, openProjectContent, triggerDownload } from '../actions';
import { appStore, notify } from '../store';
import { setSavedProject } from '../projectSaved';
import { closeHomePanel } from '../home/panels';
import { handout, isHandoutCollectable } from '../tasks/handout';
import { takeDroppedHandins, useDroppedHandins } from './collectDrop';
import { mergeEntries, parseReportFile, questionStats, type HomeworkInfo, type ReportEntry } from './model';
import { buildQuestionCsv, buildStudentCsv, rateText, timeText } from './csv';
import { exampleName, gameName } from './names';

/** 自带题库：题号 → 题干（学生答过的题都在里面；老师自己导题库之前，明细里显示编号） */
const QUIZ_BY_ID = new Map(QUIZ.map((q) => [q.id, q]));

/** 拖文件夹时的上限：目录最深 8 层、文件最多 3000 个，到了就不再往下（防止拖个整盘进来把界面卡死） */
const MAX_DIR_DEPTH = 8;
const MAX_COLLECT_FILES = 3000;

function todayStamp(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* ───────────── 拖整个文件夹：把拖进来的目录递归读成文件列表 ───────────── */

/** entry.file() 包成 Promise；取不到（权限 / 文件没了）回 null，不抛错 */
function entryToFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    try {
      entry.file(resolve, () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

/**
 * 把一个目录里的子项读全。一次 readEntries 最多回 100 条，要反复读到返回空数组为止；
 * 读不动了（权限 / 目录没了）就把已经读到的交回去，不抛错。
 */
function readDirEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    const all: FileSystemEntry[] = [];
    let reader: FileSystemDirectoryReader;
    try {
      reader = dir.createReader();
    } catch {
      resolve(all);
      return;
    }
    const step = (): void => {
      try {
        reader.readEntries(
          (batch) => {
            if (!batch.length) resolve(all);
            else {
              all.push(...batch);
              step();
            }
          },
          () => resolve(all),
        );
      } catch {
        resolve(all);
      }
    };
    step();
  });
}

/**
 * 递归读拖进来的东西：文件直接取，目录一层层往下翻。
 * 只收作业 / 学习记录两种后缀（isHandoutCollectable），其余一律跳过——文件夹里混着别的很正常。
 * 深度超过 MAX_DIR_DEPTH、总数到 MAX_COLLECT_FILES 就停；中途出错安静地停手，把已经读到的交回去。
 */
async function readHandinEntries(entries: FileSystemEntry[], depth: number): Promise<File[]> {
  const out: File[] = [];
  for (const entry of entries) {
    if (out.length >= MAX_COLLECT_FILES) break;
    if (entry.isFile) {
      const f = await entryToFile(entry as FileSystemFileEntry);
      if (f && isHandoutCollectable(f.name)) out.push(f);
    } else if (entry.isDirectory && depth < MAX_DIR_DEPTH) {
      const kids = await readDirEntries(entry as FileSystemDirectoryEntry);
      if (kids.length) out.push(...(await readHandinEntries(kids, depth + 1)));
    }
  }
  return out;
}

/** 在 drop 事件里同步把 dataTransfer.items 对应的 entry 摸出来（事件一结束 items 就作废，不能等异步再取）；一个都摸不到回空数组 */
function entriesFromDataTransfer(dt: DataTransfer): FileSystemEntry[] {
  const out: FileSystemEntry[] = [];
  if (!dt.items) return out;
  for (const item of Array.from(dt.items)) {
    try {
      const entry = item.webkitGetAsEntry();
      if (entry) out.push(entry);
    } catch {
      // 这一项摸不到 entry，跳过
    }
  }
  return out;
}

export function TeacherCollect() {
  const [entries, setEntries] = useState<ReportEntry[]>([]);
  const [errors, setErrors] = useState<Array<{ name: string; why: string }>>([]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [readingFolder, setReadingFolder] = useState(false);
  const [readingUsb, setReadingUsb] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  /** 这块面板开着期间已经收过的文件内容（整份文本）：同一份被「收 U 盘」和「拖进来」各收一次、或同一个文件夹拖两遍，成绩单不翻倍 */
  const seenTexts = useRef<Set<string>>(new Set());

  /** 主窗口拖进来的作业 / 学习记录在 collectDrop 排队：n 变了就把排队的取走收进来 */
  const { n: droppedN } = useDroppedHandins();
  const seenDroppedN = useRef(0);

  const merged = useMemo(() => mergeEntries(entries), [entries]);
  const byQuestion = useMemo(() => questionStats(merged), [merged]);

  const addFiles = async (files: File[]): Promise<void> => {
    const newEntries: ReportEntry[] = [];
    const newErrors: Array<{ name: string; why: string }> = [];
    let skipped = 0;
    for (const f of files) {
      const text = await f.text().catch(() => '');
      if (seenTexts.current.has(text)) {
        skipped += 1;
        continue;
      }
      seenTexts.current.add(text);
      const r = parseReportFile(text, f.name);
      if (r.ok) newEntries.push(r.entry);
      else newErrors.push({ name: f.name, why: r.error });
    }
    // 函数式更新：两次收文件赶在一起（比如收 U 盘的同时又拖进来一批），后到的也不会把先到的覆盖掉
    if (newEntries.length) setEntries((prev) => [...prev, ...newEntries]);
    if (newErrors.length) setErrors((prev) => [...prev, ...newErrors]);
    const got = newEntries.length;
    const bad = newErrors.length;
    if (got > 0 || bad > 0 || skipped > 0) {
      const skipNote = skipped > 0 ? `，跳过 ${skipped} 份重复的` : '';
      notify('info', bad > 0 ? `收了 ${got} 份，${bad} 份打不开（下面写了原因）${skipNote}。` : `收了 ${got} 份记录${skipNote}。`, bad > 0 ? 'warn' : undefined);
    }
  };

  const reset = (): void => {
    setEntries([]);
    setErrors([]);
    setOpenKey(null);
    seenTexts.current.clear(); // 清空重来以后，同一批文件要能重新收
  };

  /** 收 U 盘里的作业：本机服务把 U 盘「芯工坊作业」文件夹里的文件列出来，当成拖进来的一样收 */
  const collectFromUsb = async (): Promise<void> => {
    if (readingUsb) return;
    setReadingUsb(true);
    try {
      const r = await handout.collectUsb();
      if (r.files.length) await addFiles(r.files);
      if (r.error) notify('warn', r.error);
      if (r.truncated) {
        // 服务没列全（U 盘上文件太多，到上限就停了）：必须告诉老师，别让他以为收齐了
        notify('warn', `U 盘上的文件太多，这次只收了前 ${r.files.length} 份，还有没收进来的。再点一次「收 U 盘里的作业」接着收，或者把 U 盘上的文件夹整个拖进来`);
      } else if (r.files.length === 0 && !r.error) {
        notify('info', 'U 盘上没有找到作业或学习记录文件。学生交作业时选「存到 U 盘」，文件才会进 U 盘上的「芯工坊作业」文件夹');
      }
    } finally {
      setReadingUsb(false);
    }
  };

  // 面板开着 / 刚挂出来时，把主窗口拖进来的排队文件取走收进来。
  // React 开发模式下 effect 会跑两遍：第二遍 n 没变就早退（而且 takeDroppedHandins 取过一次队伍就空了），不会重复收。
  useEffect(() => {
    if (droppedN === seenDroppedN.current) return;
    seenDroppedN.current = droppedN;
    const files = takeDroppedHandins();
    if (files.length) void addFiles(files);
    // addFiles 只用函数式 setState 和自己循环里的局部变量，不依赖渲染时的 entries / errors，闭包旧一点也不会把新状态覆盖回去
  }, [droppedN]);

  /** 打开学生作业里带的工程：先走「有没有没保存的改动」的确认，再装进工作台 */
  const openProject = async (hw: HomeworkInfo, who: string): Promise<void> => {
    if (!hw.project) return;
    if (!(await confirmReplace())) return;
    const r = openProjectContent({ sncc: '1', project: hw.project });
    if ('error' in r) {
      notify('error', `打开失败：${r.error}`);
      return;
    }
    // 和「从文件导入」同一条路：装好的这份算已保存的基线，免得老师看一眼就顶着「没保存」的小点
    setSavedProject(appStore.get().project);
    appStore.set({ view: 'work' });
    closeHomePanel();
    notify('info', `打开了「${r.name}」（${who} 交的作业）。`, 'success');
  };

  const downloadCsv = (name: string, csv: string): void => {
    // BOM：Excel 双击打开才认得出 UTF-8 的中文
    triggerDownload(name, new Blob([`\uFEFF${csv}`], { type: 'text/csv' }));
  };

  const stamp = todayStamp();
  const quizListMax = 400; // 明细最多摆这么多行，再多老师也看不过来（文件都收齐了数字还是全的）

  return (
    <div className="rp-body">
      <section
        className={`rp-drop${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          // 这一块自己收，别再冒到窗口那一层（App.tsx 会把作业文件再排一次队 → 同一批文件被收两遍，提示条最后停在「跳过 N 份重复的」上）
          e.stopPropagation();
          setOver(false);
          // entry 只能在事件这一下同步摸出来（items 一出事件就作废），摸到就递归读，文件夹也能收；
          // 一个都摸不到（浏览器不给 entries）退回普通文件列表
          const droppedEntries = entriesFromDataTransfer(e.dataTransfer);
          if (droppedEntries.length > 0) {
            setReadingFolder(true);
            void readHandinEntries(droppedEntries, 0)
              .catch(() => [] as File[])
              .then((files) => {
                setReadingFolder(false);
                if (files.length) void addFiles(files);
                else notify('info', '拖进来的这里没有作业文件：认的是 .sncchomework.json（作业）和 .snccreport.json（学习记录）');
              });
          } else {
            const list = Array.from(e.dataTransfer.files);
            if (list.length) void addFiles(list);
          }
        }}
      >
        <div className="rp-drop-row">
          <button type="button" className="btn sm primary rp-collect-usb" disabled={readingUsb} onClick={() => void collectFromUsb()}>
            {readingUsb ? '正在读 U 盘…' : '收 U 盘里的作业'}
          </button>
          <button type="button" className="btn sm" onClick={() => fileRef.current?.click()}>
            选择文件
          </button>
          {readingFolder ? (
            <span className="rp-scanning">正在读文件夹…</span>
          ) : (
            <span className="rp-drop-hint">
              ① U 盘插上，点「收 U 盘里的作业」；② 把学生交来的文件或整个文件夹拖到这（拖进芯工坊窗口也行）；③ 点「选择文件」一次挑多个。作业（.sncchomework.json）和学习记录（.snccreport.json）都认。
            </span>
          )}
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept=".json,.snccreport.json,.sncchomework.json"
            onChange={(e) => {
              // 先把文件抓成数组再清输入框：value 一清，files 这个 FileList 就空了，异步循环里只剩第一个
              const list = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = '';
              if (list.length) void addFiles(list);
            }}
          />
        </div>
        {(entries.length > 0 || errors.length > 0) && (
          <div className="rp-drop-row">
            <span className="rp-count">
              收到 {entries.length} 份{errors.length > 0 ? `，${errors.length} 份打不开` : ''}，共 {merged.length} 个学生。
            </span>
            <button type="button" className="btn sm" onClick={reset}>
              清空重来
            </button>
            <span className="rp-spacer" />
            <button type="button" className="btn sm" disabled={!merged.length} onClick={() => downloadCsv(`学情报告_按学生_${stamp}.csv`, buildStudentCsv(merged))}>
              导出按学生的表
            </button>
            <button type="button" className="btn sm" disabled={!byQuestion.length} onClick={() => downloadCsv(`学情报告_按题目_${stamp}.csv`, buildQuestionCsv(byQuestion, (id) => QUIZ_BY_ID.get(id)?.stem ?? '（自带题库里没有这道题）'))}>
              导出按题目的表
            </button>
          </div>
        )}
        {errors.length > 0 && (
          <div className="rp-files">
            {errors.map((e, i) => (
              // e.why 本身就以文件名开头（model.ts 里拼好的），不再重复一遍
              <div key={`${e.name}-${i}`} className="rp-file err">
                <span className="rp-why">{e.why}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {merged.length === 0 ? (
        <div className="rp-empty">还没有收到记录。最省事的收法：把 U 盘插上，点「收 U 盘里的作业」。也可以把学生交来的文件（或整个文件夹）拖到这里、或直接拖进芯工坊的窗口。</div>
      ) : (
        <>
          <section className="rp-table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th>姓名</th>
                  <th>班级</th>
                  <th className="num">做题数</th>
                  <th className="num">答对率</th>
                  <th className="num">连对</th>
                  <th className="num">例程</th>
                  <th className="num">烧录</th>
                  <th className="num">交作业</th>
                  <th>最后一次交作业</th>
                  <th aria-label="展开" />
                </tr>
              </thead>
              <tbody>
                {merged.map((s) => {
                  const rate = s.stats.quizDone > 0 ? s.stats.quizOk / s.stats.quizDone : null;
                  const open = openKey === s.key;
                  return (
                    <Fragment key={s.key}>
                      <tr className={`rp-row${open ? ' rp-open' : ''}`} onClick={() => setOpenKey(open ? null : s.key)} title="点一下看这个学生的明细">
                        <td>{s.student}</td>
                        <td>{s.className || '—'}</td>
                        <td className="num">{s.stats.quizDone}</td>
                        <td className="num">{rateText(rate)}</td>
                        <td className="num">{s.stats.streakDays}</td>
                        <td className="num">{s.stats.examplesRun.length}</td>
                        <td className="num">{s.flashOkKnown ? `${s.stats.flashOk}/${s.stats.flashCount}` : '—'}</td>
                        <td className="num">{s.homeworkCount}</td>
                        <td>{timeText(s.lastHomeworkAt) || '—'}</td>
                        <td>
                          <span className="rp-arrow">›</span>
                        </td>
                      </tr>
                      {open && (
                        <tr className="rp-detail">
                          <td colSpan={10}>
                            <StudentDetail student={s} onOpenProject={openProject} maxQuizLines={quizListMax} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section className="rp-digest">
            <div>
              <h3 className="rp-sec-title">按学生看（答对率低的在前）</h3>
              <div className="rp-barlist">
                {[...merged]
                  .sort((a, b) => (a.stats.quizDone > 0 ? a.stats.quizOk / a.stats.quizDone : 2) - (b.stats.quizDone > 0 ? b.stats.quizOk / b.stats.quizDone : 2))
                  .map((s) => {
                    const rate = s.stats.quizDone > 0 ? s.stats.quizOk / s.stats.quizDone : null;
                    return (
                      <div key={s.key} className="rp-bar-row">
                        <span className="rp-bar-name" title={s.student}>
                          {s.student}
                        </span>
                        <span className="rp-bar" data-low={rate !== null && rate < 0.6}>
                          <i style={{ width: rate === null ? 0 : `${Math.max(3, Math.round(rate * 100))}%` }} />
                        </span>
                        <span className="rp-bar-pct">{rate === null ? '—' : rateText(rate)}</span>
                      </div>
                    );
                  })}
              </div>
            </div>
            <div>
              <h3 className="rp-sec-title">按题看（全班答对率低的在前）</h3>
              <div className="rp-barlist">
                <table className="rp-qtable">
                  <thead>
                    <tr>
                      <th>题号</th>
                      <th>题干</th>
                      <th className="num">答过人数</th>
                      <th className="num">答对率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byQuestion.map((q) => {
                      const meta = QUIZ_BY_ID.get(q.id);
                      return (
                        <tr key={q.id} className={q.rate !== null && q.rate < 0.5 ? 'rp-qworst' : undefined}>
                          <td title={meta ? `难度：${meta.difficulty === 1 ? '入门' : meta.difficulty === 2 ? '进阶' : '挑战'}` : undefined}>{q.id}</td>
                          <td>
                            <span className="rp-qstem" title={meta?.stem ?? q.id}>
                              {meta?.stem ?? '（自带题库里没有这道题）'}
                            </span>
                            {meta && <span className="rp-qtags">{meta.tags.join(' / ')}</span>}
                          </td>
                          <td className="num">{q.students}</td>
                          <td className="num">{rateText(q.rate)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/* ───────────── 展开的学生明细 ───────────── */

function StudentDetail(props: {
  student: { quizDetail: Array<{ id: string; ok: boolean; at: number }>; stats: { examplesRun: string[]; flashCount: number; flashOk: number; lastFlashAt: number | null; games: Record<string, { played: number; win: number; best: number }> }; flashOkKnown: boolean; className: string; student: string; projects: HomeworkInfo[]; homeworkCount: number };
  onOpenProject: (hw: HomeworkInfo, who: string) => void | Promise<void>;
  maxQuizLines: number;
}) {
  const { student: s, onOpenProject, maxQuizLines } = props;
  const quiz = [...s.quizDetail].sort((a, b) => b.at - a.at);
  const shown = quiz.slice(0, maxQuizLines);
  return (
    <div className="rp-detail-grid">
      <div>
        <h3 className="rp-sec-title">答题明细（新的在前，共 {quiz.length} 条）</h3>
        {shown.length ? (
          <div className="rp-quizlist">
            {shown.map((q, i) => {
              const meta = QUIZ_BY_ID.get(q.id);
              return (
                <div key={`${q.id}-${q.at}-${i}`} className="rp-quizline">
                  <span className="rp-when">{timeText(q.at) || '—'}</span>
                  <span className={`rp-mark-${q.ok ? 'ok' : 'no'}`}>{q.ok ? '对' : '错'}</span>
                  <span className="rp-stem" title={meta?.stem ?? q.id}>
                    {meta?.stem ?? q.id}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rp-empty">这个学生还没答过题。</div>
        )}
      </div>
      <div className="rp-kv">
        <h3 className="rp-sec-title">做过什么</h3>
        <span>
          跑过的例程（{s.stats.examplesRun.length}）：
          {s.stats.examplesRun.length ? s.stats.examplesRun.map(exampleName).join('、') : '还没有'}
        </span>
        <span>
          烧录 {s.stats.flashCount} 次{s.flashOkKnown ? `，成功 ${s.stats.flashOk} 次` : ''}
          {s.stats.lastFlashAt ? `，最近一次 ${timeText(s.stats.lastFlashAt)}` : ''}
          {!s.flashOkKnown ? '（这份作业是老版本交的，没记成功数）' : ''}
        </span>
        {Object.keys(s.stats.games).length > 0 && (
          <span>
            小游戏：
            {Object.entries(s.stats.games)
              .map(([id, g]) => `${gameName(id)} ${g.played} 局${g.win > 0 ? `赢 ${g.win}` : ''}${g.best > 0 ? `最高 ${g.best}` : ''}`)
              .join('；')}
          </span>
        )}
        <span>交作业 {s.homeworkCount} 次</span>
        {s.projects.map((hw) => (
          <span key={`${hw.taskId}-${hw.submittedAt}`} className="rp-actions rp-openhw">
            <span>
              作业「{hw.taskTitle || hw.taskId}」{hw.submittedAt > 0 ? `（${timeText(hw.submittedAt)} 交）` : ''}
              {hw.note ? `：${hw.note}` : ''}
            </span>
            <button type="button" className="btn sm" onClick={() => void onOpenProject(hw, s.student)}>
              打开看看这个学生的实验
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
