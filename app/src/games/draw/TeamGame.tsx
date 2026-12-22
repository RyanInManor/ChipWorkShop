/**
 * 你画我猜 · 同屏轮流「跟同学一起玩」：
 * 2~4 队轮流上台：把电脑转给画手 → 按住空格偷看词（3 秒，别让旁人看见）→ 60 秒内画出来，
 * 旁边的人喊答案，画手点「猜对了」或「跳过」→ 换下一队。都画完后结算记分板。
 * 一局从看词到结算期间按住待机风景（holdIdle），结束 / 关面板松开。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { play } from '../../sfx';
import { holdIdle, releaseIdle } from '../../home/shared';
import { recordLearn } from '../../home/learnEvents';
import { DrawBoard } from './DrawBoard';
import { TIER_NAME, TIER_POINTS, buildWordQueue, tierOf, type WordTier } from './words';
import {
  TEAM_MAX,
  TEAM_MIN,
  createTeamGame,
  currentRoundNo,
  currentTeam,
  currentWord,
  finishTurn,
  gameFinished,
  scoreboard,
  totalTurns,
  winners,
  wordPoints,
  type TeamGame as Game,
} from './team';

/** 一题画多久（毫秒） */
const DRAW_SECONDS = 60;
/** 偷看词多久（毫秒） */
const PEEK_SECONDS = 3;
const DEFAULT_TEAMS = ['红队', '蓝队', '绿队', '黄队'];

type Screen = 'setup' | 'pass' | 'peek' | 'draw' | 'score';
type TierPick = 'all' | WordTier;

export function TeamGame({ onBack }: { onBack: () => void }) {
  const [screen, setScreen] = useState<Screen>('setup');
  const [teamNames, setTeamNames] = useState<string[]>(DEFAULT_TEAMS.slice(0, 3));
  const [roundsPerTeam, setRoundsPerTeam] = useState(2);
  const [tier, setTier] = useState<TierPick>('all');
  const [game, setGame] = useState<Game | null>(null);
  /** 当前这一题开始画的时刻；pass / peek / draw 各自的截止时刻 */
  const [phaseEndsAt, setPhaseEndsAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  /** 画手正按着空格 / 按钮：词只在这个时候给看 */
  const [holding, setHolding] = useState(false);
  const recordedRef = useRef(false);

  // 偷看词：按住空格（或按住按钮）才给看，松手就藏起来
  useEffect(() => {
    if (screen !== 'peek') return undefined;
    const down = (e: KeyboardEvent): void => {
      if (e.key === ' ') {
        e.preventDefault();
        setHolding(true);
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key === ' ') setHolding(false);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      setHolding(false);
    };
  }, [screen]);

  // 一局进行中按住待机风景；收摊 / 关面板松开
  useEffect(() => {
    if (screen === 'setup') releaseIdle('draw-guess');
    else holdIdle('draw-guess');
    return () => releaseIdle('draw-guess');
  }, [screen]);

  // 各阶段的秒针（0.2 秒一格，够顺滑也不折腾）
  useEffect(() => {
    if (screen === 'setup' || screen === 'score') return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [screen]);

  // 偷看词 3 秒到点自动开画（开画时把截止时刻换成画画的 60 秒，别沿用看词的旧deadline）
  useEffect(() => {
    if (screen !== 'peek') return;
    const left = phaseEndsAt - Date.now();
    const t = setTimeout(() => {
      setPhaseEndsAt(Date.now() + DRAW_SECONDS * 1000);
      setScreen('draw');
    }, Math.max(200, left));
    return () => clearTimeout(t);
  }, [screen, phaseEndsAt]);

  // 60 秒到点：这题没猜出来，按跳过算
  useEffect(() => {
    if (screen !== 'draw') return;
    const left = phaseEndsAt - Date.now();
    const t = setTimeout(() => {
      play('quiz-next');
      endTurn(0);
    }, Math.max(200, left));
    return () => clearTimeout(t);
    // endTurn 只在到点那一刻被调用一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, phaseEndsAt]);

  // 结算记一笔（一局只记一次）
  useEffect(() => {
    if (screen === 'score' && !recordedRef.current) {
      recordedRef.current = true;
      recordLearn({ t: 'game', id: 'draw-guess-team', result: 'done' });
    }
  }, [screen]);

  const startGame = (): void => {
    const names = teamNames.map((n, i) => n.trim() || DEFAULT_TEAMS[i]).slice(0, Math.max(TEAM_MIN, Math.min(TEAM_MAX, teamNames.length)));
    const queue = buildWordQueue(tier === 'all' ? undefined : tier);
    setGame(createTeamGame(names, roundsPerTeam, queue));
    recordedRef.current = false;
    setPhaseEndsAt(Date.now() + PEEK_SECONDS * 1000);
    setScreen('pass');
  };

  const toPeek = (): void => {
    setPhaseEndsAt(Date.now() + PEEK_SECONDS * 1000);
    setScreen('peek');
  };

  /** 这一题收尾：猜对加分，跳过 0 分；翻到下一位（或者进结算） */
  const endTurn = (points: number): void => {
    if (!game || gameFinished(game)) return;
    const next = finishTurn(game, points);
    setGame(next);
    if (gameFinished(next)) setScreen('score');
    else {
      setPhaseEndsAt(Date.now() + PEEK_SECONDS * 1000);
      setScreen('pass');
    }
  };

  if (screen === 'setup') {
    const count = teamNames.length;
    return (
      <div className="dg-modepage">
        <div className="dg-intro">
          <h3 className="dg-h">跟同学一起玩</h3>
          <p className="dg-dim">
            一队上台画，其他队喊答案。画手按住空格偷看词，{DRAW_SECONDS} 秒内画出来。猜对加分，好画 +{TIER_POINTS.easy}、
            中等 +{TIER_POINTS.mid}、抽象 +{TIER_POINTS.abstract}。
          </p>
          <div className="dg-setup-row">
            <span className="dg-setup-label">几队</span>
            {[2, 3, 4].map((n) => (
              <button key={n} type="button" className={n === count ? 'dg-chip dg-chip-on' : 'dg-chip'} onClick={() => setTeamNames(DEFAULT_TEAMS.slice(0, n))}>
                {n} 队
              </button>
            ))}
          </div>
          <div className="dg-setup-row">
            <span className="dg-setup-label">队名</span>
            <div className="dg-team-names">
              {teamNames.map((n, i) => (
                <input
                  key={i}
                  className="dg-input"
                  value={n}
                  maxLength={8}
                  aria-label={`第 ${i + 1} 队的队名`}
                  onChange={(e) => setTeamNames((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
                />
              ))}
            </div>
          </div>
          <div className="dg-setup-row">
            <span className="dg-setup-label">每队画几次</span>
            {[1, 2, 3].map((n) => (
              <button key={n} type="button" className={n === roundsPerTeam ? 'dg-chip dg-chip-on' : 'dg-chip'} onClick={() => setRoundsPerTeam(n)}>
                {n} 次
              </button>
            ))}
          </div>
          <div className="dg-setup-row">
            <span className="dg-setup-label">词的难度</span>
            {(
              [
                ['all', '全部'],
                ['easy', '好画'],
                ['mid', '中等'],
                ['abstract', '抽象'],
              ] as Array<[TierPick, string]>
            ).map(([v, label]) => (
              <button key={v} type="button" className={tier === v ? 'dg-chip dg-chip-on' : 'dg-chip'} onClick={() => setTier(v)}>
                {label}
              </button>
            ))}
          </div>
          <div className="dg-actions">
            <button type="button" className="dg-btn dg-btn-primary" onClick={startGame}>
              开始
            </button>
            <button type="button" className="dg-btn" onClick={onBack}>
              返回
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!game) return null;
  const team = game.teams[currentTeam(game)];
  const word = currentWord(game);
  const wordLen = word.length;

  if (screen === 'pass') {
    return (
      <div className="dg-modepage">
        <div className="dg-intro">
          <p className="dg-pass-tag">
            第 {currentRoundNo(game) + 1} / {game.roundsPerTeam} 轮 · 共 {totalTurns(game)} 题
          </p>
          <h3 className="dg-h">把电脑转给「{team}」的画手</h3>
          <p className="dg-dim">其他人先别偷看。画手坐好了再按下面的按钮。</p>
          <div className="dg-actions">
            <button type="button" className="dg-btn dg-btn-primary" onClick={toPeek}>
              我是画手，看词
            </button>
          </div>
          <div className="dg-scores-strip">
            {game.teams.map((n, i) => (
              <span key={n} className="dg-score-chip">
                {n} {game.scores[i]} 分
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (screen === 'peek') {
    const leftMs = Math.max(0, phaseEndsAt - now);
    return (
      <div className="dg-modepage dg-peek">
        <div className="dg-intro">
          <p className="dg-pass-tag">「{team}」的画手 · 别让其他人看到</p>
          <h3 className={holding ? 'dg-word dg-word-held' : 'dg-word'}>{holding ? word : '？？？'}</h3>
          <p className="dg-dim">
            {holding ? `记住它，马上开画（${TIER_NAME[tierOf(word)]}，猜对 +${wordPoints(word)} 分）` : '按住空格（或下面的按钮）看词'}
          </p>
          <div className="dg-peek-ring" aria-hidden="true">
            <div className="dg-peek-fill" style={{ width: `${(leftMs / (PEEK_SECONDS * 1000)) * 100}%` }} />
          </div>
          <button
            type="button"
            className={holding ? 'dg-btn dg-peek-btn dg-btn-primary' : 'dg-btn dg-peek-btn'}
            onPointerDown={(e) => {
              e.preventDefault();
              setHolding(true);
            }}
            onPointerUp={() => setHolding(false)}
            onPointerLeave={() => setHolding(false)}
          >
            按住看词（空格也行）
          </button>
        </div>
      </div>
    );
  }

  if (screen === 'draw') {
    const leftSec = Math.max(0, Math.ceil((phaseEndsAt - now) / 1000));
    const low = leftSec <= 10;
    return (
      <div className="dg-draw">
        <div className="dg-draw-top">
          <span className="dg-draw-team">{team}</span>
          <span className="dg-draw-hint">给旁边的人看，{wordLen} 个字{wordLen >= 4 ? '（有点长）' : ''}</span>
          <span className={low ? 'dg-timer dg-timer-low' : 'dg-timer'}>{leftSec}</span>
        </div>
        <DrawBoard boardId={`${game.turn}-${word}`} />
        <div className="dg-draw-actions">
          <button
            type="button"
            className="dg-btn dg-btn-primary"
            onClick={() => {
              play('quiz-ok');
              endTurn(wordPoints(word));
            }}
          >
            猜对了
          </button>
          <button
            type="button"
            className="dg-btn"
            onClick={() => {
              play('quiz-next');
              endTurn(0);
            }}
          >
            跳过
          </button>
        </div>
      </div>
    );
  }

  // 结算
  const board = scoreboard(game);
  const wins = new Set(winners(game));
  const placeName = ['冠军', '亚军', '季军', '第四'];
  return (
    <div className="dg-modepage">
      <div className="dg-intro">
        <h3 className="dg-h">结算</h3>
        <ol className="dg-scoreboard">
          {board.map((r, i) => (
            <li key={r.team} className={wins.has(r.team) ? 'dg-score-row dg-score-win' : 'dg-score-row'}>
              <span className="dg-score-place">{placeName[i] ?? `第 ${i + 1}`}</span>
              <span className="dg-score-name">{game.teams[r.team]}</span>
              <span className="dg-score-pts">{r.score} 分</span>
            </li>
          ))}
        </ol>
        <p className="dg-dim">
          {wins.size > 1 ? '并列冠军，再来一局分个高下。' : `${game.teams[board[0].team]} 拿了冠军。`}一共画了 {totalTurns(game)} 题。
        </p>
        <div className="dg-actions">
          <button type="button" className="dg-btn dg-btn-primary" onClick={() => setScreen('setup')}>
            再来一局
          </button>
          <button type="button" className="dg-btn" onClick={onBack}>
            返回
          </button>
        </div>
      </div>
    </div>
  );
}
