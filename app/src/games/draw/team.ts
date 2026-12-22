/**
 * 你画我猜 · 同屏轮流「跟同学一起玩」的纯逻辑：队伍、轮换、记分、结算。
 * 界面层只管摆画面和倒计时，换人、换词、算分都走这里（纯 TS 不碰界面，测试直接测）。
 */
import { TIER_POINTS, tierOf } from './words';

/** 2~4 队 */
export const TEAM_MIN = 2;
export const TEAM_MAX = 4;

/** 同屏轮流一局的完整进度（不进存档，一局玩完就完了） */
export interface TeamGame {
  /** 队名，按出场顺序 */
  teams: string[];
  /** 每队得分（下标和 teams 对齐） */
  scores: number[];
  /** 每队画几次 */
  roundsPerTeam: number;
  /** 现在是第几个出场（0 起；队伍 = turn % 人数，轮次 = turn / 人数 向下取整） */
  turn: number;
  /** 这一局的词堆（洗好的） */
  queue: string[];
  /** 词堆念到第几个 */
  qi: number;
}

/** 开一局。词堆不够就循环用（玩完一遍再从头来，同一局里尽量不重词） */
export function createTeamGame(teams: string[], roundsPerTeam: number, queue: string[]): TeamGame {
  return { teams: teams.slice(), scores: teams.map(() => 0), roundsPerTeam, turn: 0, queue, qi: 0 };
}

export function totalTurns(g: TeamGame): number {
  return g.teams.length * g.roundsPerTeam;
}

/** 现在轮到哪一队（下标） */
export function currentTeam(g: TeamGame): number {
  return g.turn % g.teams.length;
}

/** 这队第几次出场（0 起） */
export function currentRoundNo(g: TeamGame): number {
  return Math.floor(g.turn / g.teams.length);
}

/** 现在这个词 */
export function currentWord(g: TeamGame): string {
  return g.queue[g.qi % Math.max(1, g.queue.length)] ?? '';
}

/** 这一题猜对加几分（按词的档位） */
export function wordPoints(word: string): number {
  return TIER_POINTS[tierOf(word)];
}

/** 一局完了吗 */
export function gameFinished(g: TeamGame): boolean {
  return g.turn >= totalTurns(g);
}

/**
 * 这一题收尾（猜对 points 分，跳过 0 分）：记分、翻到下一个出场。不改传入的那份。
 * 全部出完时 turn 停在总出场数上（用 gameFinished 判断）。
 */
export function finishTurn(g: TeamGame, points: number): TeamGame {
  const scores = g.scores.slice();
  if (g.turn < totalTurns(g)) scores[currentTeam(g)] += points;
  return { ...g, scores, turn: g.turn + 1, qi: g.qi + 1 };
}

/** 结算的名次：按分从高到低，同分按出场顺序。返回 { 队下标, 分 } 的列表 */
export function scoreboard(g: TeamGame): Array<{ team: number; score: number }> {
  return g.scores
    .map((score, team) => ({ team, score }))
    .sort((a, b) => b.score - a.score || a.team - b.team);
}

/** 赢的队伍下标列表（可能并列） */
export function winners(g: TeamGame): number[] {
  const top = scoreboard(g)[0];
  if (!top) return [];
  return scoreboard(g).filter((r) => r.score === top.score).map((r) => r.team);
}
