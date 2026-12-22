/**
 * 你画我猜 · 个人模式「看画猜元件」：
 * 软件像有人在你面前画画一样，一笔一笔把一个元件画出来；越早选对分越高。
 * 答完讲清它是什么、干什么用，再送一句这个元件的哲理。5 题一轮，轮末总结、能再来一轮。
 * 一轮玩到一半关掉面板也不丢：进度在本机存储 sncc.drawguess.v1 里，回来接着画。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { PART_DEFS } from '@sncc/circuit';
import { play } from '../../sfx';
import { recordLearn } from '../../home/learnEvents';
import { partPhilosophy } from '../../philosophy/philosophy';
import { StrokeFigure } from './StrokeFigure';
import {
  SOLO_DRAW_MS,
  SOLO_GRACE_MS,
  SOLO_ROUND_SIZE,
  applyAnswer,
  loadSolo,
  newRound,
  optionsFor,
  pointsFor,
  roundFinished,
  roundVerdict,
  saveSolo,
  type SoloRound,
} from './solo';

type Screen = 'intro' | 'q' | 'reveal' | 'summary';

export function SoloGame({ onBack }: { onBack: () => void }) {
  const [screen, setScreen] = useState<Screen>('intro');
  const [round, setRound] = useState<SoloRound>(() => newRound());
  const [startedAt, setStartedAt] = useState(0);
  /** 这一题选了谁；'' 是超时没选。没答过是 null */
  const [choice, setChoice] = useState<string | null>(null);
  const [best, setBest] = useState(0);
  const saved = useRef<SoloRound | null>(null);

  // 开面板：看看存档里有没有玩到一半的一轮、最佳成绩是多少
  useEffect(() => {
    const s = loadSolo();
    setBest(s.best);
    saved.current = s.round && s.round.idx > 0 && s.round.idx < s.round.types.length ? s.round : null;
  }, []);

  const persist = (next: SoloRound | null, score: number): number => {
    const b = Math.max(best, score);
    setBest(b);
    saveSolo({ v: 1, best: b, round: next ?? undefined });
    return b;
  };

  const startRound = (resume?: SoloRound): void => {
    const r = resume ?? newRound();
    saved.current = null;
    setRound(r);
    setChoice(null);
    setStartedAt(Date.now());
    setScreen('q');
  };

  const currentType = round.types[round.idx];
  const options = useMemo(() => (currentType ? optionsFor(currentType) : []), [currentType]);

  /** 记一题的答案（超时 choice=''），存进度，翻到揭晓 */
  const answer = (pick: string): void => {
    if (choice !== null || !currentType) return;
    const elapsed = Date.now() - startedAt;
    const correct = pick === currentType;
    const points = correct ? pointsFor(elapsed) : 0;
    if (correct) play('quiz-ok');
    else play('quiz-no');
    const next = applyAnswer(round, { type: currentType, choice: pick, points });
    setRound(next);
    setChoice(pick);
    persist(roundFinished(next) ? null : next, next.score);
    setScreen('reveal');
  };

  /** 这一题的画完 + 想的时间用完了：当没猜出来 */
  useEffect(() => {
    if (screen !== 'q') return;
    const left = SOLO_DRAW_MS + SOLO_GRACE_MS - (Date.now() - startedAt);
    const t = setTimeout(() => answer(''), Math.max(200, left));
    return () => clearTimeout(t);
    // answer 只在 choice 为空时动手，依赖里不用带它
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, startedAt]);

  const reveal = () => {
    // 最后一题答完时 currentType 已经越界（idx 到头了），揭晓用的谜底从作答记录里拿
    const last = round.answers[round.answers.length - 1];
    const revealedType = last?.type ?? currentType;
    const def = PART_DEFS[revealedType];
    if (!def) return null;
    return (
      <div className="dg-solo-reveal">
        <div className="dg-solo-figwrap">
          <StrokeFigure type={revealedType} revealed />
        </div>
        <div className="dg-solo-answer">
          <div className="dg-solo-verdict">
            {last && last.choice === revealedType ? (
              <span className="dg-good">猜对了，+{last.points} 分</span>
            ) : last && last.choice ? (
              <span className="dg-bad">猜错了，这是 {def.name}</span>
            ) : (
              <span className="dg-bad">时间到没猜出来，这是 {def.name}</span>
            )}
          </div>
          <h3 className="dg-solo-name">{def.name}</h3>
          <p className="dg-solo-desc">{def.description}</p>
          <p className="dg-solo-philosophy">{partPhilosophy(revealedType)}</p>
          {roundFinished(round) ? (
            <button type="button" className="dg-btn dg-btn-primary" onClick={finish}>
              看这一轮的成绩
            </button>
          ) : (
            <button type="button" className="dg-btn dg-btn-primary" onClick={next}>
              下一题
            </button>
          )}
        </div>
      </div>
    );
  };

  const next = (): void => {
    setChoice(null);
    setStartedAt(Date.now());
    setScreen('q');
  };

  const finish = (): void => {
    recordLearn({ t: 'game', id: 'draw-guess', result: roundVerdict(round), score: round.score });
    persist(null, round.score);
    setScreen('summary');
  };

  if (screen === 'intro') {
    return (
      <div className="dg-modepage">
        <div className="dg-intro">
          <h3 className="dg-h">看画猜元件</h3>
          <p className="dg-dim">一笔一笔画出一个元件，猜它是什么。越早答对分越高，答完听一句它的道理。</p>
          <p className="dg-dim">一轮 {SOLO_ROUND_SIZE} 题，满分 {SOLO_ROUND_SIZE * 100} 分，过半算赢。{best > 0 ? `你最好的成绩是 ${best} 分。` : ''}</p>
          <div className="dg-actions">
            <button type="button" className="dg-btn dg-btn-primary" onClick={() => startRound()}>
              开始一轮
            </button>
            {saved.current ? (
              <button type="button" className="dg-btn" onClick={() => startRound(saved.current!)}>
                接着上次玩（第 {saved.current.idx + 1} 题）
              </button>
            ) : null}
            <button type="button" className="dg-btn" onClick={onBack}>
              返回
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === 'q') {
    const drawn = choice !== null;
    return (
      <div className="dg-solo-q">
        <div className="dg-solo-top">
          <button type="button" className="dg-back" onClick={onBack} aria-label="返回">
            ←
          </button>
          <span className="dg-progress">
            第 {round.idx + 1} / {round.types.length} 题
          </span>
          <span className="dg-solo-score">本轮 {round.score} 分</span>
        </div>
        <div className="dg-solo-figwrap">
          <StrokeFigure type={currentType} />
        </div>
        <div className="dg-solo-choose">
          {options.map((t) => (
            <button key={t} type="button" className="dg-opt" onClick={() => answer(t)}>
              {PART_DEFS[t]?.name ?? t}
            </button>
          ))}
        </div>
        {drawn ? null : <p className="dg-dim dg-solo-hint">画的过程中就能选，越早选对分越高</p>}
      </div>
    );
  }

  if (screen === 'reveal') return reveal();

  // 总结
  const verdict = roundVerdict(round);
  return (
    <div className="dg-modepage">
      <div className="dg-intro">
        <h3 className="dg-h">这一轮 {verdict === 'win' ? '赢了' : '差一点'}</h3>
        <p className="dg-dim">
          {round.score} / {SOLO_ROUND_SIZE * 100} 分{verdict === 'win' ? '，过半了，稳。' : '，过半算赢，再来一把。'}
        </p>
        <ul className="dg-summary">
          {round.answers.map((a, i) => (
            <li key={i}>
              <span className={a.points > 0 ? 'dg-good' : 'dg-bad'}>{a.points > 0 ? `+${a.points}` : '0'}</span>
              <span className="dg-summary-name">{PART_DEFS[a.type]?.name ?? a.type}</span>
            </li>
          ))}
        </ul>
        <div className="dg-actions">
          <button type="button" className="dg-btn dg-btn-primary" onClick={() => startRound()}>
            再来一轮
          </button>
          <button type="button" className="dg-btn" onClick={onBack}>
            返回
          </button>
        </div>
      </div>
    </div>
  );
}
