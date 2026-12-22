/**
 * 设置弹层里的「存档与 U 盘」一块（TopBar 的设置区放它）。
 *
 * 便携模式：一句话说清进度存在哪（U 盘拔了数据也跟着走，不用合并）。
 * 普通模式：找 U 盘上的存档 → 一行一份（芯芯几级、几个成就、几个实验、什么时候存的）→
 *   「合并进来」（两边的成就并起来、等级经验取高的、实验同名不覆盖；名字 / 班级两边不一样时让学生挑）
 *   或「把我的进度存过去」（这台电脑的进度整体写进 U 盘，实验拷过去，同名不一样的不覆盖）。
 * 文案给中职学生看：不弹窗、不出现权利类字眼，出错说人话。
 */
import { useEffect, useRef, useState } from 'react';
import type { ArchiveInfo } from '@sncc/protocol';
import { applyConflictChoice, mergeKeys, MILESTONES_KEY, PET_KEY, type MergeConflict, type MergeResult } from './merge';
import { collectKeys, describeArchiveKeys, takeFoundArchives } from './boot';
import { decodeAchievementCode, encodeAchievementCode, mergeAchievementCode, petProgress } from './progressCode';
import { notify } from '../store';
import './sync.css';

interface Row {
  info: ArchiveInfo;
  /** 「芯芯 N 级 · M 个成就」这类一句话 */
  desc: string;
  experiments: number;
  updatedAt: number;
  /** 这个盘上还没有存档，只是一处「可以新建」的位置：只能往里存，不能合并进来 */
  fresh: boolean;
}

/** 一处「可以新建存档」的盘怎么称呼：「我的U盘（E:）」「E:」 */
function driveName(info: ArchiveInfo): string {
  const label = info.label ? `「${info.label}」` : '';
  return `${label}${info.drive ?? ''}${info.removable ? '（U 盘）' : ''}`;
}

/** 合并前的准备材料：选完名字 / 班级就执行 */
interface Pending {
  row: Row;
  merged: Record<string, string>;
  conflicts: MergeConflict[];
  /** 每个冲突挑了哪边；没挑 = 用现在这台电脑的 */
  picks: Record<number, 'mine' | 'theirs'>;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  return (await r.json()) as T;
}

/** 什么时候存的（就到分钟） */
function fmtTime(at: number): string {
  if (!at) return '';
  const d = new Date(at);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function SyncSection() {
  const [portableInfo, setPortableInfo] = useState<{ dataDir: string | null } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  // 成就码（本文件末尾那块）：没有 U 盘时的第二条路，全部在本机倒腾，不走网络
  const [codePanel, setCodePanel] = useState<'none' | 'show' | 'input'>('none');
  const [codeText, setCodeText] = useState('');
  const [codeDesc, setCodeDesc] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [codeResult, setCodeResult] = useState('');
  const [codeMerged, setCodeMerged] = useState(false);
  const codePanelRef = useRef<HTMLDivElement | null>(null);

  // 成就码的面板在弹层最底下：设置弹层比自己高（要滚动）的时候，点完按钮 / 报错出结果
  // 都要把这一块滚进视野，不然学生看着像没反应、按钮也被挡在弹层底下
  useEffect(() => {
    if (codePanel === 'none') return;
    codePanelRef.current?.scrollIntoView({ block: 'nearest' });
  }, [codePanel, codeError, codeResult]);

  useEffect(() => {
    let gone = false;
    void (async () => {
      try {
        const r = await fetch('/api/profile', { cache: 'no-store' });
        if (r.ok) {
          const j = (await r.json()) as { portable?: boolean; dataDir?: string | null };
          if (!j.portable) setPortableInfo({ dataDir: null });
          else setPortableInfo({ dataDir: j.dataDir ?? null });
        }
      } catch {
        if (!gone) setPortableInfo({ dataDir: null });
      }
    })();
    // 启动扫描已经找到的存档直接拿来显示（弹层一打开就有，不用再等一遍）
    const found = takeFoundArchives();
    if (found.length) {
      setScanned(true);
      void describeRows(found).then((rs) => {
        if (!gone) setRows(rs);
      });
    }
    return () => {
      gone = true;
    };
  }, []);

  /** 一份存档长什么样（芯芯几级 · 几个成就 · 几个实验 · 什么时候存的）；「可以新建」的位置不用读 */
  async function describeRows(infos: ArchiveInfo[]): Promise<Row[]> {
    const out: Row[] = [];
    for (const info of infos) {
      if (info.fresh) {
        out.push({ info, desc: '', experiments: 0, updatedAt: 0, fresh: true });
        continue;
      }
      let desc = '';
      let experiments = info.experiments;
      try {
        const d = await post<{ ok?: boolean; keys?: Record<string, string>; experiments?: { length?: number } }>('/api/sync/read', { path: info.path });
        if (d.ok && d.keys) {
          desc = describeArchiveKeys(d.keys);
          if (Array.isArray(d.experiments)) experiments = d.experiments.length;
        }
      } catch {
        /* 读不出细节就只报键数 */
      }
      out.push({ info, desc: desc || `${info.keyCount} 项数据`, experiments, updatedAt: info.updatedAt, fresh: false });
    }
    return out;
  }

  async function scan(): Promise<void> {
    setBusy(true);
    try {
      const r = await fetch('/api/sync/scan', { cache: 'no-store' });
      const j = (await r.json()) as { archives?: ArchiveInfo[] };
      const found = Array.isArray(j.archives) ? j.archives : [];
      setScanned(true);
      setRows(found.length ? await describeRows(found) : []);
      if (!found.length) notify('info', '这一圈没看到 U 盘：把 U 盘插好再点一次「查找」。');
    } catch {
      notify('warn', '查找存档没成功：本机服务可能没在跑，重启一下芯工坊再试。');
    } finally {
      setBusy(false);
    }
  }

  /** 「合并进来」：读存档 → 合并 → （有冲突先让学生挑）→ 写回两边 → 刷新界面 */
  async function mergeIn(row: Row): Promise<void> {
    setBusy(true);
    try {
      const d = await post<{ ok?: boolean; keys?: Record<string, string>; error?: string }>('/api/sync/read', { path: row.info.path });
      if (!d.ok || !d.keys) {
        notify('warn', d.error || '这份存档读不出来，合并不了。');
        return;
      }
      const result: MergeResult = mergeKeys(collectKeys(), d.keys);
      if (result.conflicts.length) {
        setPending({ row, merged: result.merged, conflicts: result.conflicts, picks: {} });
        return;
      }
      await finishMerge(row, result.merged);
    } catch {
      notify('warn', '合并没成功：U 盘可能松了，插稳再试一次。');
    } finally {
      setBusy(false);
    }
  }

  async function finishMerge(row: Row, merged: Record<string, string>): Promise<void> {
    try {
      // 先落本机存储，再把同一份写回存档（两边一样，下次不用再合）
      for (const [k, v] of Object.entries(merged)) localStorage.setItem(k, v);
      await post('/api/sync/write', { path: row.info.path, keys: merged });
      await post('/api/sync/pull', { path: row.info.path });
      // 刷新让所有界面模块按合并后的数据重读
      location.reload();
    } catch {
      notify('warn', '合并到一半没成功：本机的已经合好了，存档那边没写上，再点一次「合并进来」就好。');
    }
  }

  function confirmPending(): void {
    if (!pending) return;
    const merged = { ...pending.merged };
    pending.conflicts.forEach((c, i) => applyConflictChoice(merged, c, pending.picks[i] ?? 'mine'));
    const row = pending.row;
    setPending(null);
    setBusy(true);
    void finishMerge(row, merged).finally(() => setBusy(false));
  }

  /** 「把我的进度存过去」：这台电脑的键值整体写进存档，实验也拷过去 */
  async function pushTo(row: Row): Promise<void> {
    setBusy(true);
    try {
      await post('/api/sync/write', { path: row.info.path, keys: collectKeys() });
      const p = await post<{ ok?: boolean; copied?: number; renamed?: number; skipped?: number; error?: string }>('/api/sync/push', { path: row.info.path });
      if (!p.ok) {
        notify('warn', p.error || '实验没存过去。');
        return;
      }
      const parts: string[] = [`拷过去 ${p.copied ?? 0} 个实验`];
      if (p.renamed) parts.push(`${p.renamed} 个同名的不一样、另存了一份`);
      if (p.skipped) parts.push(`${p.skipped} 个一模一样的没动`);
      notify(
        'info',
        row.fresh
          ? row.info.inApp
            ? `进度已经存进 ${driveName(row.info)} 里的芯工坊了，从 U 盘打开就是这份：${parts.join('，')}。`
            : `已经在 ${driveName(row.info)} 上新建了存档，进度存进去了：${parts.join('，')}。`
          : `进度已经存进 U 盘了：${parts.join('，')}。`,
      );
    } catch {
      notify('warn', '存过去没成功：U 盘可能拔了或者写保护了。');
    } finally {
      setBusy(false);
    }
  }

  /* ───────────── 成就码 ───────────── */

  /** 生成：读本机存储里的芯芯存档和里程碑，打包成一串短码 */
  function generateCode(): void {
    try {
      const petRaw = localStorage.getItem(PET_KEY) ?? '';
      const msRaw = localStorage.getItem(MILESTONES_KEY) ?? undefined;
      const p = petProgress(petRaw, msRaw);
      if (p.xp === 0 && p.achievements === 0 && p.milestones === 0) {
        notify('info', '芯芯还没有什么进度可带：先编译、跑几个例程，攒出成就再来生成。');
        return;
      }
      setCodeText(encodeAchievementCode(petRaw, msRaw));
      setCodeDesc(`芯芯 ${p.level} 级 · ${p.achievements} 项成就`);
      setCodePanel('show');
    } catch {
      notify('warn', '成就码没生成出来：这份存档的数字有点怪。正常玩一会儿再试。');
    }
  }

  /** 复制；剪贴板不给用时让学生点码整串选中再 Ctrl+C */
  async function copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(codeText);
      notify('info', '已复制。到另一台电脑的设置里点「输入成就码」粘进去。');
    } catch {
      notify('warn', '复制没成功：点一下那串码会整串选中，再按 Ctrl+C 手动复制。');
    }
  }

  /** 输错当场说清原因（每敲一下都查一遍） */
  function checkCodeInput(text: string): void {
    setCodeInput(text);
    setCodeMerged(false);
    setCodeResult('');
    if (!text.trim()) {
      setCodeError('');
      return;
    }
    const r = decodeAchievementCode(text);
    setCodeError(r.ok ? '' : r.reason);
  }

  /** 合并进来：成就取并集（本机的不动、新来的记现在）、经验取大者；只动芯芯存档和里程碑两个键 */
  function mergeCodeIn(): void {
    if (codeMerged) return;
    if (!codeInput.trim()) {
      setCodeError('先把成就码粘进来，或照着手机一句一句打进来。');
      return;
    }
    const r = decodeAchievementCode(codeInput);
    if (!r.ok) {
      setCodeError(r.reason);
      return;
    }
    try {
      const res = mergeAchievementCode(collectKeys(), r);
      localStorage.setItem(PET_KEY, res.keys[PET_KEY]);
      if (res.keys[MILESTONES_KEY] !== undefined) localStorage.setItem(MILESTONES_KEY, res.keys[MILESTONES_KEY]);
      setCodeError('');
      setCodeMerged(true);
      if (res.upToDate) {
        setCodeResult('这串码里的进度这台电脑都已经有了，不用合并。');
      } else {
        const parts: string[] = [];
        if (res.newAchievements) parts.push(`带来了 ${res.newAchievements} 项新成就`);
        if (res.xpGain) parts.push(`经验涨了 ${res.xpGain}`);
        if (res.newMilestones) parts.push(`带回来 ${res.newMilestones} 个小里程碑`);
        setCodeResult(`${parts.join('，')}。界面马上刷新，让它们生效。`);
        window.setTimeout(() => location.reload(), 1800);
      }
    } catch {
      setCodeError('合并没成功：这份存档暂时写不进去。把别的窗口关一关，再试一次。');
    }
  }

  if (portableInfo?.dataDir) {
    return (
      <>
        <div className="pop-title">存档与 U 盘</div>
        <div className="pop-static">
          <b>现在是用 U 盘模式在用</b>
          <span>进度都存在：{portableInfo.dataDir}</span>
          <span>换电脑时带上这个 U 盘，芯芯的等级、成就和实验都会跟着走。</span>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="pop-title">存档与 U 盘</div>
      <div className="pop-static">
        <b>进度带去别的电脑</b>
        <span>把 U 盘插上：U 盘里已经有芯工坊存档的，可以把芯芯的等级、成就和实验合并过来；U 盘上还没有的，可以直接新建一份，把这台电脑的进度存进去。</span>
      </div>
      <button className="pop-item" disabled={busy} onClick={() => void scan()}>
        <span>
          <b>{scanned ? '再找一遍 U 盘' : '查找 U 盘'}</b>
          <span>{busy ? '正在找…' : '会找插在电脑上的 U 盘，和各处的「芯工坊存档」文件夹'}</span>
        </span>
      </button>
      {rows.map((row) => (
        <div key={row.info.path} className={`sync-archive${row.fresh ? ' sync-archive-fresh' : ''}`}>
          <div className="sync-archive-line">
            <b>{row.fresh ? (row.info.inApp ? `把进度存进 ${driveName(row.info)} 里的芯工坊` : `在 ${driveName(row.info)} 上新建一份存档`) : row.desc}</b>
            <span>
              {row.fresh
                ? row.info.inApp
                  ? '点「把我的进度存过去」就存好；以后从 U 盘打开芯工坊，用的就是这份进度'
                  : '这个盘上还没有存档，点「把我的进度存过去」就建一个'
                : `${row.experiments} 个实验 · 存于 ${fmtTime(row.updatedAt)}`}
            </span>
            <span className="sync-path" title={row.info.path}>
              {row.fresh ? row.info.path.replace(/[\\/][^\\/]+$/, '') : row.info.path}
            </span>
          </div>
          <div className="sync-archive-actions">
            {!row.fresh && (
              <button className="btn sm" disabled={busy} onClick={() => void mergeIn(row)}>
                合并进来
              </button>
            )}
            <button className="btn sm" disabled={busy} onClick={() => void pushTo(row)}>
              把我的进度存过去
            </button>
          </div>
        </div>
      ))}
      {pending && (
        <div className="sync-conflict">
          <b>名字 / 班级两边写得不一样，用哪边的？</b>
          {pending.conflicts.map((c, i) => (
            <div key={`${c.key}-${c.field}`} className="sync-conflict-row">
              <span>
                {c.label}：存档里是「{c.theirs}」，现在是「{c.mine}」
              </span>
              <label>
                <input type="radio" name={`sync-c-${i}`} defaultChecked onChange={() => setPending({ ...pending, picks: { ...pending.picks, [i]: 'mine' } })} />
                用现在的
              </label>
              <label>
                <input type="radio" name={`sync-c-${i}`} onChange={() => setPending({ ...pending, picks: { ...pending.picks, [i]: 'theirs' } })} />
                用存档里的
              </label>
            </div>
          ))}
          <div className="sync-conflict-actions">
            <button className="btn sm primary" disabled={busy} onClick={confirmPending}>
              就这样，开始合并
            </button>
            <button className="btn sm" disabled={busy} onClick={() => setPending(null)}>
              先不合并
            </button>
          </div>
        </div>
      )}
      <div className="sync-note">合并会把两边的成就都保留、等级和经验取高的；实验同名不一样的不覆盖，会另存一份。</div>
      <div className="pop-title">成就码</div>
      <div className="pop-static">
        <b>没有 U 盘也能带走进度</b>
        <span>把等级和成就变成一小串字母数字：拍照或抄下来，到另一台电脑上再输进来。不用网络，也不用 U 盘。</span>
      </div>
      <div className="sync-code-actions">
        <button className="btn sm sync-code-gen" onClick={generateCode}>
          生成成就码
        </button>
        <button className="btn sm sync-code-enter" onClick={() => setCodePanel(codePanel === 'input' ? 'none' : 'input')}>
          输入成就码
        </button>
      </div>
      {codePanel === 'show' && (
        <div className="sync-code-panel" ref={codePanelRef}>
          <div className="sync-code-value">{codeText}</div>
          <span>这个码里有：{codeDesc}。拍个照或抄在手机里，换电脑后还在这里输进去。</span>
          <div className="sync-code-actions">
            <button className="btn sm primary sync-code-copy" onClick={() => void copyCode()}>
              复制
            </button>
            <button className="btn sm sync-code-hide" onClick={() => setCodePanel('none')}>
              收起来
            </button>
          </div>
        </div>
      )}
      {codePanel === 'input' && (
        <div className="sync-code-panel" ref={codePanelRef}>
          <input
            className="input sync-code-input"
            value={codeInput}
            placeholder="把成就码粘进来，或照着手机打"
            spellCheck={false}
            onChange={(e) => checkCodeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') mergeCodeIn();
            }}
          />
          {codeError && <div className="sync-code-error">{codeError}</div>}
          {codeResult && <div className="sync-code-ok">{codeResult}</div>}
          <div className="sync-code-actions">
            <button className="btn sm primary sync-code-go" disabled={codeMerged} onClick={mergeCodeIn}>
              合并进来
            </button>
          </div>
        </div>
      )}
    </>
  );
}
