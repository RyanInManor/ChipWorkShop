/**
 * A+ 的一块：foot——底部一行状态条（foot 插槽：今日速览右边、播放器左边空着的那块）。
 * 全是真实数据：learnStats() / learnLog()（本机存储 sncc.learnlog.v1）、props 的 projectName / lastEditedAt、
 * petLevel()（app/src/pet）。某一段是 0 / 没有就不显示那一段；一行放不下省略号截断，不换行。
 * 没有任何记录时只显示「就绪 · 今天还没有开始，先打开一个例程试试」。
 */
import { type JSX } from 'react';
import type { LaunchPageProps } from '../../LaunchPage';
import { dayKey, learnLog, learnStats } from '../../../home/learnEvents';
import { petLevel } from '../../../pet/state';
import type { APlusPiece } from '../index';
import './foot.css';

/** 时间戳 →「12月17日 13:40」（和启动页标题区悬停提示同一个格式） */
function fmtStamp(t: number): string {
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 状态条的几段话。只放真有的：连对 2 天起才说「连续」，今天答对过、上次打开过、芯芯有级才各说各的 */
function footParts(projectName?: string, lastEditedAt?: number): string[] {
  const stats = learnStats();
  // 一件事都没做过（答过题 / 跑过例程 / 烧过板 / 玩过游戏 / 交过作业）就先给一句引导。
  // 只看 activeDays 不行：软件一打开就会记一笔 app-open（App.tsx），那不算“开始学”
  const didAnything =
    stats.quizDone > 0 ||
    stats.runCount > 0 ||
    stats.flashCount > 0 ||
    stats.buildOk + stats.buildFail > 0 ||
    Object.keys(stats.games).length > 0 ||
    stats.tasksSubmitted.length > 0;
  if (!didAnything) {
    return ['今天还没有开始，先打开一个例程试试'];
  }
  const parts: string[] = [];
  if (stats.streakDays >= 2) {
    parts.push(`连续答对 ${stats.streakDays} 天`);
  }
  const today = dayKey(Date.now());
  const todayOkCount = learnLog().reduce(
    (n, e) => (e.t === 'quiz' && e.ok && dayKey(e.at) === today ? n + 1 : n),
    0,
  );
  if (todayOkCount >= 1) {
    parts.push(`今天答对 ${todayOkCount} 题`);
  }
  const stamp = lastEditedAt != null ? fmtStamp(lastEditedAt) : '';
  if (projectName || stamp) {
    const name = projectName ?? '';
    parts.push(`上次打开：${name}${name && stamp ? ' ' : ''}${stamp}`);
  }
  parts.push(`芯芯 ${petLevel()} 级`);
  return parts;
}

function Foot({ projectName, lastEditedAt }: LaunchPageProps): JSX.Element {
  const text = ['就绪', ...footParts(projectName, lastEditedAt)].join(' · ');
  return (
    <div className="ap-foot-root">
      <i className="ap-foot-dot" aria-hidden="true" />
      <span className="ap-foot-text">{text}</span>
    </div>
  );
}

const piece: APlusPiece = { id: 'foot', slot: 'foot', order: 10, Component: Foot };

export default piece;
