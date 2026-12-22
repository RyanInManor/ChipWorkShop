/**
 * 老师工具三「题库例程」（编号 custom-bank）的面板。两个标签页：
 *
 * - 题库：左边题目列表（新增 / 删除 / 上下移动），右边编辑（题干、四个选项、正确答案、解析、难度、标签），
 *   「预览」按每日一题的样子显示一道；「导出题库」下载 .snccbank.json，「导入题库」选老师发来的文件
 *   （整份替换——全班打开就是老师那一套）。
 * - 例程：把 .sncc.json 实验文件（可多选、可拖进来）收成「老师的例程」，能改显示名和一句话说明、排序、删除、打开。
 *
 * 所有内容都存在本机（sncc.custombank.v1 / sncc.customexamples.v1）；例程一动就 setExtraExamples，
 * 主界面的例程卡片和全局搜索不用改一行就跟着更新。题库那头是「现问」的 provider（登记文件里），导入新题库立刻生效。
 *
 * 给学生的一句话写在标签页边上：文件从老师那里来，导入一次就行。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseProjectContent, triggerDownload } from '../actions';
import { askConfirm } from '../store';
import { difficultyName } from '../daily/quiz';
import { setExtraExamples } from '../home/shared';
import { openCustomExample } from './index';
import {
  MAX_QUESTIONS,
  addCustomExample,
  bankToJson,
  loadBank,
  loadCustomExamples,
  makeQuestionId,
  parseBankFile,
  questionProblem,
  saveBank,
  saveCustomExamples,
  EXAMPLES_BYTES_LIMIT,
} from './store';
import type { BankQuestion, BankData, CustomExample } from './store';
import './custombank.css';

const LETTERS = ['A', 'B', 'C', 'D'] as const;
type Msg = { kind: 'ok' | 'err'; text: string } | null;

/** 底部的一句话回执：绿色的报平安，红色的说清楚哪里不对 */
function MsgLine({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <div className={`cb-msg cb-msg-${msg.kind}`} role={msg.kind === 'err' ? 'alert' : 'status'}>
      {msg.text}
    </div>
  );
}

export default function CustomBankPanel() {
  const [tab, setTab] = useState<'bank' | 'examples'>('bank');
  return (
    <div className="cb-root">
      <div className="cb-tabs" role="tablist" aria-label="题库例程的两块">
        <button type="button" role="tab" aria-selected={tab === 'bank'} className={`cb-tab${tab === 'bank' ? ' on' : ''}`} onClick={() => setTab('bank')}>
          题库
        </button>
        <button type="button" role="tab" aria-selected={tab === 'examples'} className={`cb-tab${tab === 'examples' ? ' on' : ''}`} onClick={() => setTab('examples')}>
          例程
        </button>
        <span className="cb-tabs-note">文件从老师那里来：把老师发到群里的文件在这里导入一次就行；老师也能在这里自己出一套，导出文件发给大家</span>
      </div>
      {tab === 'bank' ? <BankTab /> : <ExamplesTab />}
    </div>
  );
}

/* ───────────── 题库 ───────────── */

function BankTab() {
  const [bank, setBank] = useState<BankData>(() => loadBank());
  const [sel, setSel] = useState(-1);
  const [preview, setPreview] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const { title, questions } = bank;
  const selQ = sel >= 0 && sel < questions.length ? questions[sel] : null;

  // 改动后 500ms 落一次盘（打字不卡）；面板关掉时兜底再存一次，改到一半关面板也不丢
  const latest = useRef(bank);
  useEffect(() => {
    latest.current = bank;
  }, [bank]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const r = saveBank(latest.current.title, latest.current.questions);
      if (r.ok === false) setMsg({ kind: 'err', text: r.error });
    }, 500);
    return () => window.clearTimeout(t);
  }, [bank]);
  useEffect(
    () => () => {
      const r = saveBank(latest.current.title, latest.current.questions);
      if (r.ok === false) console.error('[题库例程] ' + r.error);
    },
    [],
  );

  const patchQ = (patch: Partial<BankQuestion>) => {
    setBank((b) => ({ ...b, questions: b.questions.map((q, i) => (i === sel ? { ...q, ...patch } : q)) }));
  };

  const addQuestion = () => {
    const q: BankQuestion = {
      id: makeQuestionId(questions.map((x) => x.id)),
      stem: '',
      options: ['', '', '', ''],
      answer: 0,
      explain: '',
      difficulty: 1,
      tags: [],
    };
    setBank((b) => ({ ...b, questions: [...b.questions, q] }));
    setSel(questions.length);
    setPreview(false);
    setMsg(null);
  };

  const removeQuestion = () => {
    if (sel < 0 || !selQ) return;
    // 误删一道题挺烦：第一下先问，3 秒内再点一下才真删
    if (!confirmDel) {
      setConfirmDel(true);
      window.setTimeout(() => setConfirmDel(false), 3000);
      return;
    }
    setConfirmDel(false);
    const gone = selQ;
    setBank((b) => ({ ...b, questions: b.questions.filter((_, i) => i !== sel) }));
    setSel(-1);
    setPreview(false);
    setMsg({ kind: 'ok', text: `删掉了第 ${questions.indexOf(gone) + 1} 道题` });
  };

  const move = (dir: -1 | 1) => {
    const j = sel + dir;
    if (sel < 0 || j < 0 || j >= questions.length) return;
    setBank((b) => {
      const qs = b.questions.slice();
      [qs[sel], qs[j]] = [qs[j], qs[sel]];
      return { ...b, questions: qs };
    });
    setSel(j);
  };

  const onBankFile = async (file: File) => {
    const text = await file.text().catch(() => '');
    const r = parseBankFile(text);
    if (r.ok === false) {
      setMsg({ kind: 'err', text: r.error });
      return;
    }
    if (questions.length > 0) {
      const goOn = await askConfirm({
        title: '导入会替换现在的题库',
        body: `这台电脑上现在存着 ${questions.length} 道题，导入后整份换成文件里的 ${r.questions.length} 道（这是照着班级来的：老师那份什么样，打开就什么样）。\n想留底就先点「导出题库」。`,
        okText: '替换导入',
        cancelText: '先不导入',
        danger: true,
      });
      if (!goOn) return;
    }
    setBank({ title: r.title, questions: r.questions });
    setSel(-1);
    setPreview(false);
    const renameNote = r.renamed > 0 ? `；有 ${r.renamed} 道题的编号跟自带题库（或这份文件里的题）重复，自动改成了新编号，不影响答题` : '';
    setMsg({ kind: 'ok', text: `已导入 ${r.questions.length} 道题${renameNote}。每日一题马上会从这些题里出` });
  };

  const exportBank = () => {
    if (!questions.length) {
      setMsg({ kind: 'err', text: '题库还没有题目：先「新增题目」或「导入题库」' });
      return;
    }
    const bad = questions.findIndex((q) => questionProblem(q) !== null);
    if (bad >= 0) {
      const why = questionProblem(questions[bad]) ?? '';
      setMsg({ kind: 'err', text: `第 ${bad + 1} 道题还没写完（${why}）：补全再导出，不然同学的软件导入不了` });
      setSel(bad);
      return;
    }
    const name = (title.trim() || '老师题库').replace(/[\\/:*?"<>|]/g, '_');
    triggerDownload(`${name}.snccbank.json`, new Blob([bankToJson(title, questions)], { type: 'application/json' }));
    setMsg({ kind: 'ok', text: '题库文件已经生成，在浏览器下载里。发到班级群，同学在「导入题库」选它就行' });
  };

  return (
    <div className="cb-bank">
      <div className="cb-bank-main">
        <div className="cb-side">
          <div className="cb-banktitle">
            <label htmlFor="cb-bank-title">题库名字</label>
            <input
              id="cb-bank-title"
              className="input cb-field"
              value={title}
              onChange={(e) => setBank((b) => ({ ...b, title: e.target.value }))}
              placeholder="王老师的期中题库（导出文件用）"
            />
          </div>
          <div className="cb-sidebar">
            <button type="button" className="btn sm primary" onClick={addQuestion} disabled={questions.length >= MAX_QUESTIONS}>
              新增题目
            </button>
            <button type="button" className="btn sm" onClick={() => inputRef.current?.click()}>
              导入题库
            </button>
            <button type="button" className="btn sm" onClick={exportBank}>
              导出题库
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".json,.snccbank.json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onBankFile(f);
                e.target.value = '';
              }}
            />
          </div>
          <div className="cb-qlist" role="list" aria-label="题目列表">
            {questions.length === 0 ? (
              <div className="cb-empty">还没有题目。点「新增题目」自己写，或点「导入题库」用老师发来的 .snccbank.json 文件</div>
            ) : (
              questions.map((q, i) => (
                <button key={q.id} type="button" role="listitem" className={`cb-qitem${i === sel ? ' on' : ''}`} onClick={() => { setSel(i); setPreview(false); }} title={q.stem}>
                  <span className="cb-qno">{i + 1}</span>
                  <span className="cb-qstem">{q.stem || '（题干还空着）'}</span>
                  {questionProblem(q) ? <span className="cb-qwarn">没写完</span> : <span className="cb-qdiff">{difficultyName(q.difficulty)}</span>}
                </button>
              ))
            )}
          </div>
          <div className="cb-sidefoot">
            {questions.length} / {MAX_QUESTIONS} 道
          </div>
        </div>
        <div className="cb-editor">
          {selQ ? (
            <>
              <div className="cb-qtoolbar">
                <button type="button" className="btn sm" onClick={() => move(-1)} disabled={sel <= 0}>
                  上移
                </button>
                <button type="button" className="btn sm" onClick={() => move(1)} disabled={sel < 0 || sel >= questions.length - 1}>
                  下移
                </button>
                <button type="button" className={`btn sm${confirmDel ? ' danger' : ''}`} onClick={removeQuestion}>
                  {confirmDel ? '再点一次，确认删除' : '删除'}
                </button>
                <button type="button" className="btn sm" onClick={() => setPreview(!preview)}>
                  {preview ? '回到编辑' : '预览'}
                </button>
              </div>
              {preview ? <QuestionPreview q={selQ} /> : <QuestionEditor q={selQ} onPatch={patchQ} />}
            </>
          ) : (
            <div className="cb-editor-empty">
              <p>左边点一道题就能改；没有题就先「新增题目」。</p>
              <p>
                导入：选老师发来的 .snccbank.json（整份替换这里的题库）。
                导出：生成同一种文件发到班级群，同学导入一次，每日一题就是这一套。
              </p>
              <p>题目总数最多 {MAX_QUESTIONS} 道；编号和自带题库重复时会自动改名，导入完会告诉你改了几道。</p>
            </div>
          )}
        </div>
      </div>
      <MsgLine msg={msg} />
    </div>
  );
}

function QuestionEditor({ q, onPatch }: { q: BankQuestion; onPatch: (patch: Partial<BankQuestion>) => void }) {
  return (
    <div className="cb-qform">
      <label className="cb-label" htmlFor="cb-stem">
        题干
      </label>
      <textarea id="cb-stem" className="input cb-field cb-grow" value={q.stem} onChange={(e) => onPatch({ stem: e.target.value })} placeholder="问一句话，比如：执行 P1 = 0x00; 之后哪些灯亮？" />

      <span className="cb-label">选项（点圆圈选出正确答案）</span>
      <div className="cb-opts">
        {q.options.map((opt, i) => (
          <div className="cb-optrow" key={i}>
            <label className="cb-radio" title={`把选项 ${LETTERS[i]} 设为正确答案`}>
              <input type="radio" name="cb-answer" checked={q.answer === i} onChange={() => onPatch({ answer: i as 0 | 1 | 2 | 3 })} />
              <span className="cb-optletter">{LETTERS[i]}</span>
            </label>
            <input
              className="input cb-field"
              value={opt}
              onChange={(e) => onPatch({ options: q.options.map((o, k) => (k === i ? e.target.value : o)) as BankQuestion['options'] })}
              placeholder={`选项 ${LETTERS[i]}`}
            />
          </div>
        ))}
      </div>

      <label className="cb-label" htmlFor="cb-explain">
        解析（答完告诉学生为什么）
      </label>
      <textarea id="cb-explain" className="input cb-field cb-grow" value={q.explain} onChange={(e) => onPatch({ explain: e.target.value })} placeholder="一两句话讲清道理，比如：低电平点亮，0x00 八位全是 0，所以全亮。" />

      <div className="cb-labelrow">
        <span className="cb-label">难度</span>
        <div className="cb-chips" role="radiogroup" aria-label="难度">
          {([1, 2, 3] as const).map((d) => (
            <label key={d} className={`cb-chipradio${q.difficulty === d ? ' on' : ''}`}>
              <input type="radio" name="cb-difficulty" checked={q.difficulty === d} onChange={() => onPatch({ difficulty: d })} />
              {difficultyName(d)}
            </label>
          ))}
        </div>
        <span className="cb-label">标签</span>
        <input
          className="input cb-field cb-tags"
          value={q.tags.join('、')}
          onChange={(e) => onPatch({ tags: e.target.value.split(/[,，、;；\s]+/).filter(Boolean) })}
          placeholder="口线、定时器（可自己起）"
        />
      </div>
    </div>
  );
}

/** 按每日一题的样子显示一道：答题前四个选项平平地摆着，点一个之后亮出对错和解析 */
function QuestionPreview({ q }: { q: BankQuestion }) {
  const [picked, setPicked] = useState<number | null>(null);
  // 换了一道题就复位（按 id 比：正在改同一道题的字不清掉已选的答案）
  useEffect(() => {
    setPicked(null);
  }, [q.id]);
  const answered = picked !== null;
  return (
    <div className="cb-preview">
      <div className="cb-preview-head">
        <span className={`cb-chip cb-chip-d${q.difficulty}`}>{difficultyName(q.difficulty)}</span>
        {q.tags.map((t) => (
          <span key={t} className="cb-chip">
            {t}
          </span>
        ))}
        <span className="cb-preview-note">预览 · 学生做题时看到的样子</span>
      </div>
      <div className="cb-preview-stem">{q.stem || '（题干还空着）'}</div>
      <div className={`cb-preview-opts${answered ? ' answered' : ''}`} role="group" aria-label="选项预览">
        {q.options.map((opt, i) => {
          const cls = answered ? (i === q.answer ? 'cb-popt ok' : i === picked ? 'cb-popt no' : 'cb-popt dim') : 'cb-popt';
          return (
            <button key={i} type="button" className={cls} onClick={() => setPicked(i)} disabled={answered}>
              <span className="cb-popt-letter" aria-hidden="true">
                {LETTERS[i]}
              </span>
              <span className="cb-popt-text">{opt}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`cb-preview-explain${picked === q.answer ? ' ok' : ''}`}>
          <strong>{picked === q.answer ? '答对了！' : `正确答案是 ${LETTERS[q.answer]}。`}</strong>
          {q.explain || '（这道题还没有写解析：回到编辑里补一句，学生答完能知道为什么。）'}
        </div>
      ) : null}
    </div>
  );
}

/* ───────────── 例程 ───────────── */

function ExamplesTab() {
  const [examples, setExamples] = useState<CustomExample[]>(() => loadCustomExamples());
  const [msg, setMsg] = useState<Msg>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const examplesRef = useRef(examples);
  useEffect(() => {
    examplesRef.current = examples;
  }, [examples]);

  /** 存进本机 + 交给插座（主界面例程卡片、全局搜索马上跟着变）。存不进去就把界面拉回存档里真实的那份 */
  const persist = (list: CustomExample[]): boolean => {
    const r = saveCustomExamples(list);
    if (r.ok === false) {
      setMsg({ kind: 'err', text: r.error });
      setExamples(loadCustomExamples());
      return false;
    }
    setExamples(list);
    setExtraExamples(list);
    return true;
  };

  const importFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
    if (!arr.length) {
      setMsg({ kind: 'err', text: '要 .sncc.json 实验文件（JSON 格式）：从工作台「保存」对话框里的「导出成文件」能存出这种文件' });
      return;
    }
    const added: CustomExample[] = [];
    const bad: string[] = [];
    for (const f of arr) {
      const text = await f.text().catch(() => '');
      const r = parseProjectContent(text);
      if ('error' in r) {
        bad.push(`${f.name}：${r.error}`);
        continue;
      }
      added.push(addCustomExample(r.project));
    }
    if (!added.length) {
      setMsg({ kind: 'err', text: `一个例程都没导进来。${bad.slice(0, 2).join('；')}${bad.length > 2 ? `（还有 ${bad.length - 2} 个文件也有问题）` : ''}` });
      return;
    }
    const list = [...examplesRef.current, ...added];
    if (!persist(list)) return;
    setMsg({
      kind: 'ok',
      text: `导入了 ${added.length} 个例程${bad.length ? `；有 ${bad.length} 个文件没成功：${bad.slice(0, 2).join('；')}` : ''}。主界面的例程卡片里马上能看到`,
    });
  };

  const commitRow = (id: string, patch: { name?: string; desc?: string }) => {
    const cur = examplesRef.current;
    let changed = false;
    const next = cur.map((e) => {
      if (e.id !== id) return e;
      const name = patch.name !== undefined ? patch.name.trim() || e.name : e.name;
      const desc = patch.desc !== undefined ? patch.desc : e.desc;
      if (name === e.name && desc === e.desc) return e;
      changed = true;
      return { ...e, name, desc };
    });
    if (changed) persist(next);
  };

  const moveRow = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    const cur = examplesRef.current;
    if (j < 0 || j >= cur.length) return;
    const next = cur.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    persist(next);
  };

  const removeRow = (ex: CustomExample) => {
    if (persist(examplesRef.current.filter((e) => e.id !== ex.id))) {
      setMsg({ kind: 'ok', text: `已删掉例程「${ex.name}」` });
    }
  };

  const usedBytes = useMemo(() => new TextEncoder().encode(JSON.stringify(examples)).length, [examples]);
  const usedText = usedBytes < 1024 ? `${usedBytes} B` : `${(usedBytes / 1024).toFixed(0)} KB`;

  return (
    <div className="cb-ex">
      <div
        className={`cb-drop${dragOver ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void importFiles(e.dataTransfer.files);
        }}
      >
        <div className="cb-drop-main">
          <b>把老师的例程文件拖到这里</b>
          <span>.sncc.json 实验文件，可以一次拖几个；也可以点「选择文件」挑</span>
        </div>
        <button type="button" className="btn sm" onClick={() => inputRef.current?.click()}>
          选择文件
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,.sncc.json,application/json"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {examples.length === 0 ? (
        <div className="cb-empty">还没有老师的例程。导入后它们会排在主界面例程卡片的最前面，全班打开都一样；点「打开」就能直接用</div>
      ) : (
        <div className="cb-exlist" role="list" aria-label="老师的例程">
          {examples.map((ex, idx) => (
            <ExampleRow
              key={ex.id}
              ex={ex}
              idx={idx}
              count={examples.length}
              onCommit={commitRow}
              onMove={moveRow}
              onRemove={removeRow}
              onOpen={() => void openCustomExample(ex.id)}
            />
          ))}
        </div>
      )}
      <div className="cb-exfoot">
        <span>
          存着 {examples.length} 个例程，约 {usedText}（本机存例程的上限约 {Math.floor(EXAMPLES_BYTES_LIMIT / 1024 / 1024)} MB；存不下会提示，删几个就好）
        </span>
      </div>
      <MsgLine msg={msg} />
    </div>
  );
}

/** 一行例程：名字和说明随手改（停手落到旁边再存盘，不打一个字写一次盘），打开 / 排序 / 删除 */
function ExampleRow(props: {
  ex: CustomExample;
  idx: number;
  count: number;
  onCommit: (id: string, patch: { name?: string; desc?: string }) => void;
  onMove: (idx: number, dir: -1 | 1) => void;
  onRemove: (ex: CustomExample) => void;
  onOpen: () => void;
}) {
  const { ex, idx, count, onCommit, onMove, onRemove, onOpen } = props;
  const [draft, setDraft] = useState<{ name: string; desc: string } | null>(null);
  const name = draft?.name ?? ex.name;
  const desc = draft?.desc ?? ex.desc;
  const commit = () => {
    if (draft) {
      onCommit(ex.id, draft);
      setDraft(null);
    }
  };
  return (
    <div className="cb-exrow" role="listitem">
      <span className="cb-exno">{idx + 1}</span>
      <div className="cb-exfields">
        <input
          className="input cb-field"
          value={name}
          aria-label={`例程「${ex.name}」的显示名`}
          onChange={(e) => setDraft({ name: e.target.value, desc })}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          placeholder="显示名"
        />
        <input
          className="input cb-field"
          value={desc}
          aria-label={`例程「${ex.name}」的一句话说明`}
          onChange={(e) => setDraft({ name, desc: e.target.value })}
          onBlur={commit}
          placeholder="一句话说明（学生能在卡片上看到）"
        />
      </div>
      <div className="cb-exbtns">
        <button type="button" className="btn sm primary" onClick={onOpen}>
          打开
        </button>
        <button type="button" className="btn sm" onClick={() => onMove(idx, -1)} disabled={idx <= 0} aria-label="上移">
          ↑
        </button>
        <button type="button" className="btn sm" onClick={() => onMove(idx, 1)} disabled={idx >= count - 1} aria-label="下移">
          ↓
        </button>
        <button type="button" className="btn sm danger" onClick={() => onRemove(ex)}>
          删除
        </button>
      </div>
    </div>
  );
}
