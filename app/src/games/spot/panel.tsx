/**
 * 电路找茬（spot-fault）的面板：给一张有毛病的电路，90 秒内点出毛病的地方、选对修法。
 * 左边是引擎真跑出来的电路图（灯亮不亮、蜂鸣器响不响都是仿真结果，不是画出来的装饰）；
 * 代码题的程序用本机服务真编译、真仿真（SDCC 在本机，断网也能用）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CircuitDoc, PartStateMap } from '@sncc/circuit';
import { compileSource } from '../../api';
import type { HomePanelProps } from '../../home/panels';
import { recordLearn } from '../../home/learnEvents';
import { holdIdle, releaseIdle } from '../../home/shared';
import {
  LEVEL_TIME_MS,
  WRONG_PENALTY_MS,
  finalScore,
  loadSpotProgress,
  mergeProgress,
  saveSpotProgress,
  shuffledFixOrder,
  type QuestionResult,
  type SpotProgress,
} from './game';
import { SPOT_QUESTIONS, TIER_NAME, phenomenonOf, type SpotQuestion } from './questions';
import { renderScene } from './render';
import { runPureCircuit, runWithCode, type CodeRunResult, type CompileFn, type PureRunResult } from './run';
import './spot.css';

/** 面板里跑完一份电路后真正要用的字段（纯电路和代码题同型） */
interface Outcome {
  states: PartStateMap;
  serial: string;
  transitions: number;
  /** 编译没跑成时的原因（正常情况下不会有，测试守着） */
  error?: string;
}

function fromPure(r: PureRunResult): Outcome {
  return { states: r.states, serial: r.serial, transitions: 0 };
}

function fromCode(r: CodeRunResult): Outcome {
  return { states: r.states, serial: r.serial, transitions: r.transitions, error: r.ok ? undefined : r.error };
}

/** 面板运行时走本机服务的编译（service 在本机，断网可用） */
const httpCompile: CompileFn = (source, model) => compileSource({ source, model });

type Phase = 'home' | 'play' | 'summary';

/** 开发辅助（只认网址参数，平时没人碰得到）：?panel=spot-fault&sfq=<关号> 进面板直接到那一关；
 *  sfauto=1 自动通关走到总结页，sfauto=solve 只自动解开当前关不前进（截图检查用） */
function readDevParams(): { jump: number | null; auto: '' | '1' | 'solve' } {
  try {
    const sp = new URLSearchParams(location.search);
    const n = Number(sp.get('sfq') ?? '');
    const a = sp.get('sfauto') ?? '';
    return {
      jump: Number.isInteger(n) && n >= 1 && n <= SPOT_QUESTIONS.length ? n : null,
      auto: a === '1' || a === 'solve' ? a : '',
    };
  } catch {
    return { jump: null, auto: '' };
  }
}

export default function SpotFaultPanel({ onClose }: HomePanelProps) {
  const [phase, setPhase] = useState<Phase>('home');
  const [qi, setQi] = useState(0);
  const [timeLeft, setTimeLeft] = useState(LEVEL_TIME_MS);
  const [wrong, setWrong] = useState(0);
  const [results, setResults] = useState<QuestionResult[]>([]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [solved, setSolved] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; good: boolean } | null>(null);
  const [brokenRun, setBrokenRun] = useState<Outcome | null>(null);
  const [fixedRun, setFixedRun] = useState<Outcome | null>(null);
  /** 修法按钮的展示顺序：每次进题洗一次牌（题库不动，fixes[0] 就是对的），同一题里保持稳定 */
  const [fixOrder, setFixOrder] = useState<number[]>([]);
  const [progress, setProgress] = useState<SpotProgress>(() => loadSpotProgress());
  /** 记录学习事件的哨：一局只记一笔 */
  const recorded = useRef(false);

  const q = SPOT_QUESTIONS[Math.min(qi, SPOT_QUESTIONS.length - 1)];

  // 一局进行中按住待机风景；结束 / 关面板（卸载）一定松开
  useEffect(() => {
    if (phase !== 'play') return undefined;
    holdIdle('spot-fault');
    return () => releaseIdle('spot-fault');
  }, [phase]);

  // 开局
  const startRun = (): void => {
    recorded.current = false;
    setResults([]);
    setQi(0);
    resetQuestion(0);
    setPhase('play');
  };

  // 开发辅助：直接进到某一关（截图检查用）
  useEffect(() => {
    const dev = readDevParams();
    if (dev.jump === null) return;
    recorded.current = false;
    setResults([]);
    setQi(dev.jump - 1);
    resetQuestion(dev.jump - 1);
    setPhase('play');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 开发辅助：自动通关（点中目标 → 选对修法 → 下一关）；sfauto=solve 只解当前关
  useEffect(() => {
    const auto = readDevParams().auto;
    if (phase !== 'play' || !auto) return undefined;
    if (solved && auto === 'solve') return undefined;
    const t = window.setTimeout(() => {
      if (solved) {
        passQuestion();
      } else if (pickedId) {
        setSolved(true);
      } else {
        setPickedId(SPOT_QUESTIONS[qi].targetIds[0] ?? null);
      }
    }, brokenRun || solved ? 700 : 1400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, qi, solved, pickedId, brokenRun, fixedRun]);

  const resetQuestion = (nextQi: number): void => {
    setTimeLeft(LEVEL_TIME_MS);
    setWrong(0);
    setPickedId(null);
    setSolved(false);
    setFeedback(null);
    setBrokenRun(null);
    setFixedRun(null);
    setFixOrder(shuffledFixOrder(SPOT_QUESTIONS[nextQi].fixes.length));
  };

  // 毛病版电路：进关就跑（纯电路同步出结果；代码题异步真编译）
  useEffect(() => {
    if (phase !== 'play') return undefined;
    const cur = SPOT_QUESTIONS[qi];
    if (!cur.code) {
      setBrokenRun(fromPure(runPureCircuit(cur.broken, cur.run)));
      return undefined;
    }
    let dead = false;
    const src = cur.code;
    void (async () => {
      const r = await runWithCode(cur.broken, src, { goalPart: cur.goal.part ?? '', ms: cur.codeRun?.ms, sampleMs: cur.codeRun?.sampleMs, controls: cur.run?.controls }, httpCompile);
      if (!dead) setBrokenRun(fromCode(r));
    })();
    return () => {
      dead = true;
    };
  }, [phase, qi]);

  // 选对修法后：把修好的电路也真跑一遍给学生看
  useEffect(() => {
    if (phase !== 'play' || !solved) return undefined;
    const cur = SPOT_QUESTIONS[qi];
    if (!cur.code) {
      setFixedRun(fromPure(runPureCircuit(cur.fixed, cur.run)));
      return undefined;
    }
    let dead = false;
    const src = cur.fixedCode ?? cur.code;
    void (async () => {
      const r = await runWithCode(cur.fixed, src, { goalPart: cur.goal.part ?? '', ms: cur.codeRun?.ms, sampleMs: cur.codeRun?.sampleMs, controls: cur.run?.controls }, httpCompile);
      if (!dead) setFixedRun(fromCode(r));
    })();
    return () => {
      dead = true;
    };
  }, [phase, qi, solved]);

  // 计时
  useEffect(() => {
    if (phase !== 'play') return undefined;
    const iv = window.setInterval(() => {
      setTimeLeft((ms) => Math.max(0, ms - 100));
    }, 100);
    return () => window.clearInterval(iv);
  }, [phase, qi]);

  // 收尾：算分、记学习事件、写进度、进总结
  const finalize = (rs: QuestionResult[]): void => {
    const score = finalScore(rs);
    const win = rs.length === SPOT_QUESTIONS.length && rs.every((r) => r.ok);
    if (!recorded.current) {
      recorded.current = true;
      recordLearn({ t: 'game', id: 'spot-fault', result: win ? 'win' : 'lose', score });
    }
    const next = mergeProgress(loadSpotProgress(), rs, score);
    saveSpotProgress(next);
    setProgress(next);
    setResults(rs);
    setPhase('summary');
  };

  const passQuestion = (): void => {
    const rs = [...results, { id: q.id, ok: true, timeLeftMs: timeLeft, wrong }];
    if (qi + 1 >= SPOT_QUESTIONS.length) {
      finalize(rs);
    } else {
      setResults(rs);
      setQi(qi + 1);
      resetQuestion(qi + 1);
    }
  };

  // 时间耗尽：这一关没过，一局到此为止
  const failOut = (): void => {
    finalize([...results, { id: q.id, ok: false, timeLeftMs: 0, wrong }]);
  };

  useEffect(() => {
    if (phase === 'play' && timeLeft === 0 && !solved) failOut();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, timeLeft, solved]);

  const penalize = (text: string): void => {
    setTimeLeft((ms) => Math.max(0, ms - WRONG_PENALTY_MS));
    setWrong((n) => n + 1);
    setFeedback({ text, good: false });
  };

  const onPick = (id: string): void => {
    if (solved || pickedId) return;
    if (q.targetIds.includes(id)) {
      setPickedId(id);
      setFeedback(null);
    } else {
      penalize('这里看起来没问题，再找找（扣 10 秒）');
    }
  };

  const onFix = (ok: boolean): void => {
    if (ok) {
      setSolved(true);
      setFeedback(null);
    } else {
      penalize('这个修法不对，再想想（扣 10 秒）');
    }
  };

  if (phase === 'home') {
    return (
      <div className="sf-wrap sf-home">
        <div className="sf-title">电路找茬</div>
        <div className="sf-sub">仿真的目的在于贴近现实。板子上会出的毛病，这里也会出。12 关，每关 90 秒。</div>
        <ol className="sf-steps">
          <li>先看现象。左边的电路是引擎真跑出来的，灯不亮、蜂鸣器不响就是真的不亮、不响。</li>
          <li>再找毛病。点你觉得有问题的地方，元件或导线都行，点错扣 10 秒。</li>
          <li>最后选修法。2~3 个里选对的。修好后引擎重新跑，该有的现象出现了才算过关。</li>
        </ol>
        <div className="sf-stats">
          {progress.runs > 0 ? (
            <>最高分 {progress.best} · 过过 {progress.clearedIds.length}/{SPOT_QUESTIONS.length} 关 · 玩过 {progress.runs} 局</>
          ) : (
            <>第一次玩，从入门的 LED 开始，越往后越接近真板子上的排故。</>
          )}
        </div>
        <button type="button" className="sf-btn primary" onClick={startRun}>
          开始挑战
        </button>
      </div>
    );
  }

  if (phase === 'summary') {
    const score = finalScore(results);
    const win = results.length === SPOT_QUESTIONS.length && results.every((r) => r.ok);
    const passed = results.filter((r) => r.ok).length;
    return (
      <div className="sf-wrap">
        <div className="sf-summary-head">
          <div className="sf-verdict" data-win={win}>
            {win ? '全部排除完毕' : passed > 0 ? `找出 ${passed} 处，后面没来得及` : '这一局没找着毛病'}
          </div>
          <div className="sf-score">
            {score} <span className="sf-score-unit">分</span>
          </div>
          <div className="sf-stats">
            最高分 {progress.best} · 过过 {progress.clearedIds.length}/{SPOT_QUESTIONS.length} 关
          </div>
        </div>
        <div className="sf-rows">
          {SPOT_QUESTIONS.map((row) => {
            const r = results.find((x) => x.id === row.id);
            return (
              <div className="sf-row" key={row.id}>
                <span className={`sf-dot ${r?.ok ? 'ok' : 'bad'}`} aria-hidden="true" />
                <span className="sf-row-tier">{TIER_NAME[row.tier]}</span>
                <span className="sf-row-name">{row.title}</span>
                <span className="sf-row-note">
                  {r ? (r.ok ? `剩 ${Math.round(r.timeLeftMs / 1000)} 秒过关` : '没过关') : '没玩到'}
                  {r && r.wrong > 0 ? ` · 点错 ${r.wrong} 次` : ''}
                </span>
              </div>
            );
          })}
        </div>
        <div className="sf-actions">
          <button type="button" className="sf-btn primary" onClick={startRun}>
            再来一局
          </button>
          <button type="button" className="sf-btn" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    );
  }

  // ───────────── play ─────────────
  const showFixed = solved;
  const phen = brokenRun ? phenomenonOf(q, brokenRun) : null;
  const fixedPhen = fixedRun ? phenomenonOf(q, fixedRun) : null;
  const secLeft = Math.ceil(timeLeft / 1000);
  const pct = Math.max(0, Math.min(100, (timeLeft / LEVEL_TIME_MS) * 100));
  const codeShown = showFixed ? q.fixedCode ?? q.code : q.code;
  const codeSame = q.code != null && (q.fixedCode ?? q.code) === q.code;

  return (
    <div className="sf-wrap">
      <div className="sf-head">
        <span className="sf-stage">
          第 {qi + 1}/{SPOT_QUESTIONS.length} 关 · {TIER_NAME[q.tier]}
        </span>
        <span className="sf-qtitle">{q.title}</span>
        <div className="sf-timer" aria-label={`剩余 ${secLeft} 秒`}>
          <div className="sf-timer-track">
            <div className={`sf-timer-fill${secLeft <= 15 ? ' low' : ''}`} style={{ width: `${pct}%` }} />
          </div>
          <span className="sf-sec">剩 {secLeft} 秒</span>
        </div>
      </div>
      <div className="sf-main">
        <div className="sf-paper">
          <CircuitView doc={showFixed ? q.fixed : q.broken} states={showFixed ? fixedRun?.states ?? null : brokenRun?.states ?? null} onPick={showFixed ? undefined : onPick} pickedId={pickedId} />
          <span className="sf-paper-tag" data-fixed={showFixed}>
            {showFixed ? '修好后 · 引擎刚重跑过' : '有毛病的电路 · 点出毛病的地方'}
          </span>
        </div>
        <div className="sf-side">
          <div className="sf-card">
            <div className="sf-label">这台板子</div>
            <p className="sf-scene">{q.scene}</p>
            <p className="sf-goal">目标：{q.goalText}</p>
          </div>
          {q.code ? (
            <div className="sf-card">
              <div className="sf-label">{showFixed && !codeSame ? '修好的程序' : '板子里的程序'}</div>
              {showFixed && codeSame ? <p className="sf-scene">程序没问题，毛病在接线上。</p> : null}
              {!showFixed || !codeSame ? <pre className="sf-code">{codeShown}</pre> : null}
            </div>
          ) : null}
          <div className="sf-card">
            <div className="sf-label">{showFixed ? '修好后的现象 · 引擎真跑' : '现在的现象 · 引擎真跑'}</div>
            {showFixed ? (
              fixedRun ? (
                fixedRun.error ? (
                  <p className="sf-phen bad">修好版的程序没编译过：{fixedRun.error}</p>
                ) : (
                  <p className="sf-phen good">{fixedPhen}</p>
                )
              ) : (
                <p className="sf-phen">正在重新仿真……</p>
              )
            ) : brokenRun ? (
              brokenRun.error ? (
                <p className="sf-phen bad">这道题的参考程序没编译过：{brokenRun.error}</p>
              ) : (
                <p className="sf-phen bad">{phen}</p>
              )
            ) : (
              <p className="sf-phen">{q.code ? '正在编译、仿真……' : '正在仿真……'}</p>
            )}
          </div>
          {pickedId && !solved ? (
            <div className="sf-card">
              <div className="sf-label">怎么修</div>
              <div className="sf-fixes">
                {fixOrder.map((idx) => {
                  const f = q.fixes[idx];
                  if (!f) return null;
                  return (
                    <button type="button" key={f.text} className="sf-fix" onClick={() => onFix(f.ok)}>
                      {f.text}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {solved ? (
            <div className="sf-card">
              <div className="sf-label">为什么</div>
              <p className="sf-scene">{q.explain}</p>
              <button type="button" className="sf-btn primary sf-next" onClick={passQuestion}>
                {qi + 1 >= SPOT_QUESTIONS.length ? '看总结' : '下一关'}
              </button>
            </div>
          ) : null}
          {/* 提示行：没点中目标之前给一句怎么玩；点中了（下面已经列出修法）或已经修好就不占这一行，
              选错修法时的提醒照样在这里出现 */}
          {feedback || (!solved && !pickedId) ? (
            <p className={`sf-feedback${feedback ? (feedback.good ? ' good' : ' bad') : ''}`}>
              {feedback?.text ?? '点你觉得有毛病的地方，元件或导线都行，点错扣 10 秒。'}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 电路题图：元件用元件库的外观（灯亮是引擎状态叠加），线和结点照主画布的画法；不可拖，只能点 */
function CircuitView({
  doc,
  states,
  onPick,
  pickedId,
}: {
  doc: CircuitDoc;
  states: PartStateMap | null;
  onPick?: (id: string) => void;
  pickedId?: string | null;
}) {
  const scene = useMemo(() => renderScene(doc, states), [doc, states]);
  const canPick = !!onPick && !pickedId;
  return (
    <svg className="sf-svg" viewBox={`${scene.vx} ${scene.vy} ${scene.vw} ${scene.vh}`} role="img" aria-label="电路图">
      {scene.wires.map((w) => (
        <g key={w.id} className={`sf-wireg${pickedId === w.id ? ' sf-picked' : ''}`}>
          <path className="sf-wire" d={w.d} />
          {onPick ? (
            <path
              className={`sf-hitline${canPick ? ' sf-canpick' : ''}`}
              d={w.d}
              onClick={() => canPick && onPick(w.id)}
            />
          ) : null}
        </g>
      ))}
      {scene.junctions.map((j, i) => (
        <circle key={`${j.x},${j.y},${i}`} className="sf-junction" cx={j.x} cy={j.y} r={2.6} />
      ))}
      {scene.parts.map((p) => (
        <g key={p.inst.id} className={`sf-partg${pickedId === p.inst.id ? ' sf-picked' : ''}`}>
          <g transform={`translate(${p.x} ${p.y})`} dangerouslySetInnerHTML={{ __html: p.markup }} />
          {pickedId === p.inst.id ? <rect className="sf-picked-box" x={p.x - 5} y={p.y - 5} width={p.w + 10} height={p.h + 10} rx={8} /> : null}
          {onPick ? (
            <rect
              className={`sf-hitbox${canPick ? ' sf-canpick' : ''}`}
              x={p.x}
              y={p.y}
              width={p.w}
              height={p.h}
              rx={4}
              onClick={() => canPick && onPick(p.inst.id)}
            />
          ) : null}
        </g>
      ))}
    </svg>
  );
}
