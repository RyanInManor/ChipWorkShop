/**
 * 学习小数据（stage 右栏末格）：从 learnStats() 里挑三个——已做几题 / 连对几天 / 跑过几个例程。
 * 记一笔学习事件就刷新（subscribeLearn）：右栏上面答完题，这里的数当场就变。
 */
import { useEffect, useState } from 'react';
import { learnStats, subscribeLearn } from '../../../home/learnEvents';
import type { LearnStats } from '../../../home/learnEvents';

export function StageStats() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeLearn(() => setTick((x) => x + 1)), []);
  const s: LearnStats = learnStats();

  const cells = [
    { n: s.quizDone, label: '已做题数' },
    { n: s.streakDays, label: '连对天数' },
    { n: s.examplesRun.length, label: '跑过的例程' },
  ];
  const empty = s.quizDone === 0 && s.streakDays === 0 && s.examplesRun.length === 0;

  return (
    <section className="stage-sec" aria-label="学习小数据">
      <div className="stage-sec-name">学习小数据</div>
      {empty ? (
        <p className="stage-stats-empty">还没开始。答一道上面的题、跑一个例程，这里就有数了。</p>
      ) : (
        <div className="stage-stats-row">
          {cells.map((c) => (
            <div key={c.label} className="stage-stat">
              <span className="stage-stat-n">{c.n}</span>
              <span className="stage-stat-l">{c.label}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
