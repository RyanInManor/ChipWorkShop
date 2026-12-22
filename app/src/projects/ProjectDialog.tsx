/**
 * 实验对话框：打开 / 保存（另存为）。「文档\SNCC\实验」文件夹里的实验列表、
 * 同名覆盖确认、删除的行内二次确认都在这里。数据只走 api.ts 包好的函数。
 * 样式在本目录 projects.css（pj- 前缀），不动 styles.css。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import type { ProjectFileInfo } from '@sncc/protocol';
import {
  deleteProjectFromDisk,
  fetchProjects,
  openProjectFromDisk,
  revealProjects,
  saveProjectToDisk,
} from '../api';
import { notify } from '../store';
import {
  EMPTY_NAME_HINT,
  IMPORT_FILE_HINT,
  NAME_MAX_CHARS,
  conflictFileText,
  formatSize,
  nameLengthHint,
  suggestRename,
} from './naming';
import { formatFullAt, formatSavedAt } from './time';
import './projects.css';

export interface ProjectDialogProps {
  mode: 'open' | 'save';
  /** 现在工程的名字，保存时当默认名 */
  currentName: string;
  /** 打开成功：把 { sncc, project } 交给主会话装载 */
  onOpened: (name: string, content: unknown) => void;
  /** 保存成功 */
  onSaved: (name: string, savedAt: number) => void;
  /** 删除成功（主会话用它判断：删掉的是不是现在开着的这份实验） */
  onDeleted?: (name: string) => void;
  onClose: () => void;
  /** 不传就不显示“导出成文件” */
  onExportFile?: () => void;
  /** 不传就不显示“从文件导入” */
  onImportFile?: () => void;
  /** 保存模式必传：要存下去的工程内容（主会话传 appStore.get().project） */
  project?: unknown;
}

type LoadState = 'loading' | 'ready' | 'error';

/** 淡入淡出时长，跟 css 里的动画保持一致 */
const CLOSE_MS = 160;

export function ProjectDialog(props: ProjectDialogProps): JSX.Element | null {
  const { mode, currentName, onOpened, onSaved, onClose, onExportFile, onImportFile, project } = props;

  // 列表
  const [load, setLoad] = useState<LoadState>('loading');
  const [projects, setProjects] = useState<ProjectFileInfo[]>([]);
  const [dir, setDir] = useState('');
  const [loadError, setLoadError] = useState('');

  // 打开模式：选中的实验名、正在行内确认删除的实验名
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  // 保存模式：输入的名字、同名冲突提示、保存失败的行内提示
  const [name, setName] = useState(currentName.trim() || '我的实验');
  const [conflict, setConflict] = useState(false);
  // 撞名的那份实验（清洗后的名字）：拿它去列表里找旧文件的时间和大小，摆进「覆盖」确认里
  const [conflictName, setConflictName] = useState('');
  const [saveError, setSaveError] = useState('');

  // 正在等本机服务回话（保存 / 打开 / 删除）：期间挡住重复点击，保存中也不让关框
  const [busy, setBusy] = useState(false);
  // 关闭动画播完再真正 onClose
  const [closing, setClosing] = useState(false);

  const alive = useRef(true);
  const closeTimer = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closingRef = useRef(closing);
  closingRef.current = closing;

  const refresh = useCallback(async (silent = false) => {
    if (!silent) {
      setLoad('loading');
      setLoadError('');
    }
    try {
      const r = await fetchProjects();
      if (!alive.current) return;
      setDir(typeof r.dir === 'string' ? r.dir : '');
      if (r.error) {
        setLoadError(r.error || '实验列表取不到');
        setProjects([]);
        setLoad('error');
        return;
      }
      setProjects(r.projects ?? []);
      setLoad('ready');
    } catch {
      if (!alive.current) return;
      setLoadError('连不上本机服务…');
      setLoad('error');
    }
  }, []);

  // 进框就拉一次列表（打开模式要列表，保存模式要 dir 和“已有的实验”）
  useEffect(() => {
    void refresh();
    return () => {
      alive.current = false;
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, [refresh]);

  // 焦点管理：保存模式焦点进输入框并全选，打开模式焦点进对话框（Tab 在框内循环，见 onKeyDown）
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (mode === 'save') {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.select();
        }
      } else {
        dialogRef.current?.focus();
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [mode]);

  /** 点遮罩 / 关闭按钮 / Esc 都走这里：先播 160ms 淡出再回调 onClose */
  const requestClose = useCallback(() => {
    // 保存进行中不关（输入框里的字和没落盘的工程都不该丢）
    if (busyRef.current || closingRef.current) return;
    setClosing(true);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    closeTimer.current = window.setTimeout(onClose, reduce ? 0 : CLOSE_MS);
  }, [onClose]);

  const onOverlayMouseDown = (e: ReactMouseEvent) => {
    if (e.target === e.currentTarget) requestClose();
  };

  /** Esc 关闭；Tab 在对话框内循环，不跑到底下的工作台 */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // 输入法选字中，按键不是给界面的
    if (e.key === 'Escape') {
      e.stopPropagation();
      requestClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const root = dialogRef.current;
    if (!root) return;
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])'),
    ).filter((el) => !el.hasAttribute('disabled'));
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (active === first || !root.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !root.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  // ───────────── 打开 ─────────────

  const open = useCallback(
    async (projName: string) => {
      if (!projName || busyRef.current) return;
      setBusy(true);
      try {
        const r = await openProjectFromDisk(projName);
        if (!alive.current) return;
        if (r.ok) onOpened(projName, r.content);
        else notify('error', r.error || '打开失败，请再试一次');
      } catch {
        if (alive.current) notify('error', '连不上本机服务，打不开这个实验');
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [onOpened],
  );

  // 列表键盘：上下选择（选中即焦点），Enter 打开
  const onListKeyDown = (e: ReactKeyboardEvent) => {
    if (!projects.length || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      if (selected) {
        e.preventDefault();
        void open(selected);
      }
      return;
    }
    let next: number;
    const idx = projects.findIndex((p) => p.name === selected);
    if (idx < 0) {
      next = e.key === 'ArrowUp' ? projects.length - 1 : 0;
    } else if (e.key === 'ArrowDown') {
      next = Math.min(projects.length - 1, idx + 1);
    } else if (e.key === 'ArrowUp') {
      next = Math.max(0, idx - 1);
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = projects.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    const name2 = projects[next].name;
    setSelected(name2);
    rowRefs.current.get(name2)?.focus();
  };

  const select = (projName: string) => {
    setSelected(projName);
    // 换了选中对象，上一条的删除确认就收起来
    setConfirmDel((c) => (c === projName ? c : null));
  };

  const doDelete = async (projName: string) => {
    try {
      const r = await deleteProjectFromDisk(projName);
      if (!alive.current) return;
      if (r.ok) {
        notify('info', `已删除「${projName}」`);
        props.onDeleted?.(projName);
        setConfirmDel(null);
        if (selected === projName) setSelected(null);
        void refresh(true); // 静默刷新，不闪转圈
      } else {
        notify('error', r.error || '删除失败，请再试一次');
      }
    } catch {
      if (alive.current) notify('error', '连不上本机服务，删不掉这个实验');
    }
  };

  const reveal = useCallback(async (projName?: string) => {
    try {
      const r = await revealProjects(projName);
      if (!alive.current) return;
      if (!r.ok) notify('warn', r.error || '打不开文件夹');
    } catch {
      if (alive.current) notify('error', '连不上本机服务，打不开文件夹');
    }
  }, []);

  // ───────────── 保存 ─────────────

  const doSave = async (overwrite: boolean) => {
    const trimmed = name.trim();
    if (!trimmed) {
      // 名字一个字都没有（清空了或全是空格）：光只把焦点放回输入框，学生会以为按钮坏了，要说清为什么
      setSaveError(EMPTY_NAME_HINT);
      inputRef.current?.focus();
      return;
    }
    if (project === undefined) {
      setSaveError('还没有可保存的工程内容。回到工作台写点东西，再点一次「保存」。');
      return;
    }
    setSaveError('');
    setBusy(true);
    try {
      const r = await saveProjectToDisk({ name: trimmed, project, overwrite });
      if (!alive.current) return;
      if (r.ok) {
        onSaved(r.name ?? trimmed, r.savedAt ?? Date.now());
        return;
      }
      if (r.conflict) {
        setConflict(true);
        setConflictName(r.name ?? trimmed);
        // 静默刷新一遍列表：「覆盖」确认里要摆旧文件的时间 / 大小，拿最新的（对话框开着时别人也可能存过）
        void refresh(true);
        return;
      }
      setSaveError(r.error || '没存成，请再试一次');
    } catch {
      if (alive.current) setSaveError('连不上本机服务，没存成。请确认芯工坊还开着，然后再试一次');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const onNameKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      // 同名提示挂在那里时，先让用户选“覆盖”还是“换个名字”，Enter 不乱存
      if (!conflict) void doSave(false);
    }
    // Esc 不在这里拦：交给外层 onKeyDown 去关框
  };

  /** 同名提示里选「换个名字」：直接把输入框填成「原名(2)」（还重就 (3)、(4) 往后数），并全选加上的那截，
   *  学生按一下回车就能存。原来的做法只是全选原名，得自己想、自己打新名字。 */
  const backToNaming = () => {
    const base = (conflictName || name).trim();
    const suggestion = suggestRename(base, projects.map((p) => p.name));
    setConflict(false);
    setConflictName('');
    if (!suggestion) return;
    setName(suggestion);
    const el = inputRef.current;
    if (el) {
      el.focus();
      // 等这一轮渲染把新名字写进输入框，再只选中加上的「(2)」那截
      window.setTimeout(() => {
        const m = /\(\d+\)$/.exec(suggestion);
        const end = suggestion.length;
        el.setSelectionRange(m ? end - m[0].length : 0, end);
      }, 0);
    }
  };

  // ───────────── 各块 ─────────────

  const listBody =
    load === 'loading' ? (
      <div className="pj-state">
        <span className="pj-spin" aria-hidden="true" />
        <span>正在读取实验列表…</span>
      </div>
    ) : load === 'error' ? (
      <div className="pj-state">
        <span>{loadError}</span>
        <button type="button" className="pj-btn" onClick={() => void refresh()}>
          重试
        </button>
      </div>
    ) : projects.length === 0 ? (
      <div className="pj-state">
        还没有保存过实验。写好代码后点顶栏的「保存」，它就会出现在这里
      </div>
    ) : null;

  const row = (p: ProjectFileInfo, interactive: boolean) => {
    const isSel = interactive && selected === p.name;
    return (
      <div
        key={p.name}
        ref={(el) => {
          if (el) rowRefs.current.set(p.name, el);
          else rowRefs.current.delete(p.name);
        }}
        role={interactive ? 'option' : undefined}
        aria-selected={interactive ? isSel : undefined}
        tabIndex={interactive ? (isSel || (!selected && p === projects[0]) ? 0 : -1) : undefined}
        className={`pj-row ${isSel ? 'sel' : ''} ${confirmDel === p.name ? 'del' : ''}`}
        onClick={interactive ? () => select(p.name) : undefined}
        onDoubleClick={interactive ? () => void open(p.name) : undefined}
        title={`${p.name}.sncc.json`}
      >
        <span className="pj-name">{p.name}</span>
        <span className="pj-time" title={formatFullAt(p.savedAt)}>
          {formatSavedAt(p.savedAt)}
        </span>
        <span className="pj-size">{formatSize(p.size)}</span>
      </div>
    );
  };

  return (
    <div className={`pj-overlay ${closing ? 'out' : ''}`} onMouseDown={onOverlayMouseDown} onKeyDown={onKeyDown}>
      <div
        ref={dialogRef}
        className="pj-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pj-dialog-title"
        tabIndex={-1}
      >
        <header className="pj-head">
          <h2 className="pj-title" id="pj-dialog-title">
            {mode === 'open' ? '打开实验' : '保存实验'}
          </h2>
          <button type="button" className="pj-close" aria-label="关闭" title="关闭（Esc）" onClick={requestClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />
            </svg>
          </button>
        </header>

        {mode === 'open' ? (
          <div className="pj-body">
            {listBody ?? (
              <>
                <div className="pj-list" role="listbox" aria-label="实验列表" onKeyDown={onListKeyDown}>
                  {projects.map((p) => (
                    <div key={p.name} role="presentation" className="pj-item">
                      {row(p, true)}
                      {confirmDel === p.name && (
                        <div className="pj-confirm" role="group" aria-label={`删除「${p.name}」的确认`}>
                          <span className="pj-confirm-text">删除后找不回来，确定删除「{p.name}」吗？</span>
                          <button type="button" className="pj-btn pj-danger" onClick={() => void doDelete(p.name)}>
                            删除
                          </button>
                          <button type="button" className="pj-btn" onClick={() => setConfirmDel(null)}>
                            取消
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="pj-actions">
                  <button
                    type="button"
                    className="pj-btn pj-primary"
                    disabled={!selected || busy}
                    onClick={() => selected && void open(selected)}
                  >
                    打开
                  </button>
                  <button
                    type="button"
                    className="pj-btn pj-danger"
                    disabled={!selected || busy}
                    onClick={() => selected && setConfirmDel(selected)}
                  >
                    删除
                  </button>
                  <button
                    type="button"
                    className="pj-btn"
                    disabled={!selected}
                    title={`在文件夹里选中「${selected ?? ''}.sncc.json」`}
                    onClick={() => selected && void reveal(selected)}
                  >
                    在文件夹中显示
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="pj-body">
            <div className="pj-savepath" title={dir || '文档\\芯工坊\\实验'}>
              保存到：{dir || '文档\\芯工坊\\实验'}
            </div>
            <div className="pj-namerow">
              <input
                ref={inputRef}
                className="pj-input"
                value={name}
                placeholder="我的实验"
                aria-label="实验名"
                spellCheck={false}
                maxLength={NAME_MAX_CHARS}
                onChange={(e) => {
                  setName(e.target.value);
                  if (conflict) setConflict(false);
                  if (saveError) setSaveError('');
                }}
                onKeyDown={onNameKeyDown}
              />
              <button type="button" className="pj-btn pj-primary" disabled={busy} onClick={() => void doSave(false)}>
                保存
              </button>
            </div>
            {nameLengthHint(name) && (
              <div className="pj-savehint">
                {nameLengthHint(name)}
              </div>
            )}
            {conflict &&
              (() => {
                // 机房共用一台电脑时最怕覆盖了别人的作业：把旧文件的时间 / 大小摆出来，帮他对一对是不是自己的那份。
                // 列表刚好取不到（服务没回话）就照旧只说“有同名”，不挡保存
                const old = projects.find((p) => p.name === conflictName);
                const info = old ? conflictFileText(old) : '';
                return (
                  <div className="pj-conflict" role="alert">
                    <span className="pj-confirm-text">
                      {info
                        ? `已经有同名的实验「${conflictName}」了（${info}）。覆盖它，还是换个名字？`
                        : '已经有同名的实验了。覆盖它，还是换个名字？'}
                    </span>
                    <button type="button" className="pj-btn pj-danger" disabled={busy} onClick={() => void doSave(true)}>
                      覆盖
                    </button>
                    <button type="button" className="pj-btn" onClick={backToNaming}>
                      换个名字
                    </button>
                  </div>
                );
              })()}
            {saveError && (
              <div className="pj-saveerr" role="alert">
                {saveError}
              </div>
            )}
            {load === 'ready' && projects.length > 0 && (
              <>
                <div className="pj-listlabel">已有的实验</div>
                <div className="pj-list pj-plain">
                  {projects.map((p) => row(p, false))}
                </div>
              </>
            )}
          </div>
        )}

        <footer className="pj-foot">
          <div className="pj-foot-left">
            {mode === 'open' && onImportFile && (
              <>
                <button type="button" className="pj-btn" onClick={onImportFile} title="从电脑里挑一个 .sncc.json 文件打开。列表里看不到要找的文件，就把文件类型换成「所有文件」">
                  从文件导入…
                </button>
                <span className="pj-importhint">{IMPORT_FILE_HINT}</span>
              </>
            )}
            {mode === 'save' && onExportFile && (
              <button type="button" className="pj-btn" onClick={onExportFile} title="把实验存成单个 .sncc.json 文件，方便发给别人">
                导出成文件…
              </button>
            )}
          </div>
          <button type="button" className="pj-link" onClick={() => void reveal()}>
            打开文件夹
          </button>
        </footer>
      </div>
    </div>
  );
}
