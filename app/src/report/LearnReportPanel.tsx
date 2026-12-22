/**
 * 学情报告（learn-report）面板：两个页签。
 * - 「我的记录」：学生自己看——做过几题、答对率、连对几天、跑过哪些例程、编译 / 烧录、小游戏、
 *   最近 30 天活动条；能导出一份 .snccreport.json 交给老师，也能清掉记录。
 * - 「收作业汇总」：老师的——收学生交来的文件汇成一张成绩单（见 TeacherCollect.tsx）。
 *   有人把作业 / 学习记录拖进芯工坊窗口时（collectDrop.ts），面板打开并且页签直接停在这。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { clearLearnLog, dayKey, learnLog, learnStats, subscribeLearn } from '../home/learnEvents';
import { askConfirm, notify } from '../store';
import { triggerDownload } from '../actions';
import { loadStudentIdentity, saveStudentIdentity } from '../studentIdentity';
import { loadReportTab, saveReportTab, useDroppedHandins } from './collectDrop';
import { buildReport, rateOf } from './model';
import { exampleName, gameName } from './names';
import { TeacherCollect } from './TeacherCollect';
import './report.css';

/** 学生填的名字 / 班级（导出的报告里带上）——和交作业用的是同一份（studentIdentity.ts），只填一遍 */
function loadIdentity(): { student: string; className: string } {
  const v = loadStudentIdentity();
  return { student: v.name, className: v.className };
}

function saveIdentity(v: { student: string; className: string }): void {
  saveStudentIdentity({ name: v.student, className: v.className });
}

export default function LearnReportPanel() {
  // 有人把作业 / 学习记录拖进了芯工坊窗口（collectDrop 排队，并把这块面板打开）→ 页签要停在「收作业汇总」：
  // 挂出来时已经有排队的文件，初始页签就直接是它，别让人看见面板先闪一下「我的记录」再跳走；
  // 之后每来新的一批（n 变了）也切过去。注意 n 是累计计数、收走的文件会清队：
  // 挂出来时队列空着（n 只是以前的旧数）就不切，学生看自己的记录不受影响。
  // 平时打开落在「上次看的页签」（记在 sncc.report.tab.v1）：老师收作业老是要点第二下才到汇总，记住就不用了。
  const dropped = useDroppedHandins();
  const [tab, setTab] = useState<'mine' | 'collect'>(() => (dropped.files.length > 0 ? 'collect' : loadReportTab()));
  const seenDroppedN = useRef(dropped.n);
  useEffect(() => {
    if (dropped.n !== seenDroppedN.current) {
      seenDroppedN.current = dropped.n;
      setTab('collect');
    }
  }, [dropped.n]);
  useEffect(() => {
    saveReportTab(tab);
  }, [tab]);
  return (
    <div className="rp-wrap">
      <div className="rp-tabs" role="tablist" aria-label="学情报告">
        <button type="button" role="tab" aria-selected={tab === 'mine'} className={`rp-tab${tab === 'mine' ? ' active' : ''}`} onClick={() => setTab('mine')}>
          我的记录
        </button>
        <button type="button" role="tab" aria-selected={tab === 'collect'} className={`rp-tab${tab === 'collect' ? ' active' : ''}`} onClick={() => setTab('collect')}>
          收作业汇总
        </button>
      </div>
      {tab === 'mine' ? <MyRecord /> : <TeacherCollect />}
    </div>
  );
}

/* ───────────── 学生侧：我的学习记录 ───────────── */

function MyRecord() {
  // 学习记录每记一笔重算一次（subscribeLearn 叫我们）
  const [ver, setVer] = useState(0);
  useEffect(() => subscribeLearn(() => setVer((v) => v + 1)), []);
  const [identity, setIdentity] = useState(loadIdentity);
  const log = useMemo(() => learnLog(), [ver]);
  const stats = useMemo(() => learnStats(log), [log]);

  const patchIdentity = (patch: Partial<{ student: string; className: string }>): void => {
    setIdentity((prev) => {
      const next = { ...prev, ...patch };
      saveIdentity(next);
      return next;
    });
  };

  /** 最近 30 天每天做了几件事（今天在前） */
  const days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of log) {
      const k = dayKey(e.at);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const today = new Date();
    const out: Array<{ key: string; n: number; level: 0 | 1 | 2 | 3; title: string }> = [];
    for (let i = 0; i < 30; i += 1) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const key = dayKey(d.getTime());
      const n = counts.get(key) ?? 0;
      out.push({ key, n, level: n <= 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : 3, title: `${key}：${n > 0 ? `做了 ${n} 件事` : '没动'}` });
    }
    return out;
  }, [log]);

  /** 交过的任务名字（统计里只有编号，名字从记录里捞） */
  const taskNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of log) {
      if (e.t === 'task' && e.phase === 'submit') m.set(e.id, e.name);
    }
    return m;
  }, [log]);

  const gamePlays = Object.values(stats.games).reduce((n, g) => n + g.played, 0);
  const rate = rateOf(stats.quizOk, stats.quizDone);

  const exportReport = (): void => {
    const file = buildReport(learnLog(), learnStats(), identity.student, identity.className, Date.now());
    const safe = (identity.student.trim() || '我的').replace(/[\\/:*?"<>|]/g, '_');
    triggerDownload(`学习记录_${safe}.snccreport.json`, new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    notify('info', '学习记录导出好了。把文件交给老师，收作业汇成绩单用。', 'success');
  };

  const clearAll = async (): Promise<void> => {
    const yes = await askConfirm({
      title: '清掉学习记录？',
      body: '做题、跑例程、烧板子、玩游戏的记录都会清空，清掉就找不回来了。\n想留一份的话，先点「导出我的学习记录」。',
      okText: '清掉',
      cancelText: '先不清',
      danger: true,
    });
    if (!yes) return;
    clearLearnLog();
    notify('info', '学习记录已经清空。');
  };

  return (
    <div className="rp-body">
      <section className="rp-idrow">
        <div className="rp-field">
          <label htmlFor="rp-student">我的名字</label>
          <input id="rp-student" value={identity.student} maxLength={30} placeholder="写在这，报告里要带" onChange={(e) => patchIdentity({ student: e.target.value })} />
        </div>
        <div className="rp-field">
          <label htmlFor="rp-class">班级</label>
          <input id="rp-class" value={identity.className} maxLength={30} placeholder="比如：单片机 1 班" onChange={(e) => patchIdentity({ className: e.target.value })} />
        </div>
        <div className="rp-idhint">导出报告时写进文件里，老师才知道是谁的。</div>
      </section>

      <section>
        <h3 className="rp-sec-title">这一路学下来</h3>
        <div className="rp-stats">
          <div className="rp-stat">
            <b>{stats.quizDone}</b>
            <span>做过的题</span>
          </div>
          <div className="rp-stat">
            <b>{rate === null ? '—' : `${Math.round(rate * 100)}%`}</b>
            <span>答对率（对 {stats.quizOk}）</span>
          </div>
          <div className="rp-stat">
            <b>{stats.streakDays}<small> 天</small></b>
            <span>连对天数{stats.todayOk ? '，今天已答对' : ''}</span>
          </div>
          <div className="rp-stat">
            <b>{stats.activeDays}<small> 天</small></b>
            <span>用软件的天数</span>
          </div>
          <div className="rp-stat">
            <b>{stats.buildOk}{stats.buildFail > 0 && <small> ·错 {stats.buildFail}</small>}</b>
            <span>编译成功</span>
          </div>
          <div className="rp-stat">
            <b>{stats.flashOk}<small> / {stats.flashCount}</small></b>
            <span>烧录成功 / 次数</span>
          </div>
          <div className="rp-stat">
            <b>{stats.examplesRun.length}<small> 个</small></b>
            <span>跑过的例程</span>
          </div>
          <div className="rp-stat">
            <b>{gamePlays}<small> 局</small></b>
            <span>小游戏</span>
          </div>
        </div>
      </section>

      <section>
        <h3 className="rp-sec-title">最近 30 天</h3>
        <div className="rp-cal">
          {days.map((d) => (
            <span key={d.key} className="rp-day" data-level={d.level} title={d.title} />
          ))}
        </div>
        <div className="rp-cal-note">右边的格子是今天。颜色越深，那天做的事越多；把鼠标放上去看是哪天。</div>
      </section>

      <section>
        <h3 className="rp-sec-title">跑过的例程</h3>
        {stats.examplesRun.length ? (
          <div className="rp-chips">
            {stats.examplesRun.map((id) => (
              <span key={id} className="rp-chip" title={id}>
                {exampleName(id)}
              </span>
            ))}
          </div>
        ) : (
          <div className="rp-empty">还没跑过例程。从顶栏「例程」里挑一个，点「编译并运行」试试。</div>
        )}
      </section>

      {Object.keys(stats.games).length > 0 && (
        <section>
          <h3 className="rp-sec-title">玩过的小游戏</h3>
          <div className="rp-chips">
            {Object.entries(stats.games).map(([id, g]) => (
              <span key={id} className="rp-chip">
                {gameName(id)} <span className="rp-dim">{g.played} 局{g.win > 0 ? ` · 赢 ${g.win}` : ''}{g.best > 0 ? ` · 最高 ${g.best}` : ''}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {stats.tasksSubmitted.length > 0 && (
        <section>
          <h3 className="rp-sec-title">交过的任务</h3>
          <div className="rp-chips">
            {stats.tasksSubmitted.map((id) => (
              <span key={id} className="rp-chip" title={id}>
                {taskNames.get(id) ?? id}
              </span>
            ))}
          </div>
        </section>
      )}

      <div className="rp-actions">
        <button type="button" className="btn primary" onClick={exportReport}>
          导出我的学习记录
        </button>
        <button type="button" className="btn" onClick={clearAll} disabled={log.length === 0}>
          清掉学习记录
        </button>
        <span className="rp-spacer" />
        <span className="rp-count">记录里一共 {log.length} 条</span>
      </div>
    </div>
  );
}
