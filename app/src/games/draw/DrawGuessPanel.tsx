/**
 * 你画我猜（主界面趣味区面板）：
 *   - 个人模式「看画猜元件」：一笔一笔画出一个元件，越早猜对分越高，答完讲一句这个元件的道理；
 *   - 同屏轮流「跟同学一起玩」：2~4 队轮流上台画词、喊答案，轮完结算。
 * 底下还带一句今日哲理——学累了玩一把，也顺便认清元件和世界。
 */
import { useState } from 'react';
import type { HomePanelProps } from '../../home/panels';
import { dailyPhilosophy } from '../../philosophy/philosophy';
import { SoloGame } from './SoloGame';
import { TeamGame } from './TeamGame';
import './draw.css';

type Mode = 'menu' | 'solo' | 'team';

export default function DrawGuessPanel({ onClose }: HomePanelProps) {
  const [mode, setMode] = useState<Mode>('menu');
  const daily = dailyPhilosophy().text;

  if (mode === 'solo') return <SoloGame onBack={() => setMode('menu')} />;
  if (mode === 'team') return <TeamGame onBack={() => setMode('menu')} />;

  return (
    <div className="dg-root">
      <div className="dg-menu">
        <button type="button" className="dg-card" onClick={() => setMode('solo')}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 17.5 15.5 6a2.1 2.1 0 0 1 3 3L7 20.5l-4 1 1-4Z" />
            <path d="M13 8.5l3 3" />
          </svg>
          <span className="dg-card-title">看画猜元件</span>
          <span className="dg-card-desc">一个人玩。看它一笔一笔画出来，越早猜对分越高，答完听一句元件的道理。</span>
        </button>
        <button type="button" className="dg-card" onClick={() => setMode('team')}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="8.5" cy="8" r="2.6" />
            <circle cx="16.5" cy="9.5" r="2.1" />
            <path d="M3.5 19c.6-3 2.6-4.6 5-4.6s4.4 1.6 5 4.6" />
            <path d="M14.5 15.6c1-.8 2.2-1.2 3.4-1.1 1.5.1 2.7 1 3.4 2.8" />
          </svg>
          <span className="dg-card-title">跟同学一起玩</span>
          <span className="dg-card-desc">2~4 队轮流上台画，其他人喊答案。偷看词只有 3 秒，画完轮下一队。</span>
        </button>
      </div>
      <p className="dg-daily">
        {daily}
        <span className="dg-daily-from">芯工坊 · 今日一句</span>
      </p>
      <div className="dg-footer">
        <button type="button" className="dg-btn" onClick={onClose}>
          完成
        </button>
      </div>
    </div>
  );
}
