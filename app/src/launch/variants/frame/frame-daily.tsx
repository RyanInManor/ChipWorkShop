/**
 * frame 的另外三张每日卡：每日哲理（显眼的那张）/ 今日知识卡 / AI 资讯（最近 3 条）。
 * 数据源和今日速览面板同一套：dailyPhilosophy()、TIPS + dailyTipIndex、useNews('ai')。
 * 断网时资讯卡显示离线状态和缓存的时间，不给留一块空的。
 */
import type { JSX } from 'react';
import { dailyPhilosophy } from '../../../philosophy';
import { TIPS, TIP_COUNT } from '../../../daily/tips';
import { dailyTipIndex } from '../../../daily/quiz';
import { useNews, formatFetchedAt } from '../../../daily/useNews';

/** 每日哲理：主界面上显眼的一句（字号比别的卡大，描边里带一点强调） */
export function FramePhilosophy(): JSX.Element {
  const line = dailyPhilosophy();
  return (
    <section className="fr-card fr-philo" aria-label="今日一句">
      <header className="fr-card-head">
        <span className="fr-card-name fr-philo-name">今日一句</span>
        {line.from ? <span className="fr-philo-from">{line.from}</span> : null}
      </header>
      <p className="fr-philo-text">{line.text}</p>
    </section>
  );
}

/** 今日知识卡 */
export function FrameTip(): JSX.Element {
  const tipNo = dailyTipIndex(TIP_COUNT);
  const tip = TIPS[tipNo];
  return (
    <section className="fr-card fr-tip" aria-label="今日知识卡">
      <header className="fr-card-head">
        <span className="fr-card-name">今日知识卡</span>
        <span className="fr-tip-no">
          第 {tipNo + 1} / {TIP_COUNT} 张 · 明天换一张
        </span>
      </header>
      <p className="fr-tip-title">{tip.title}</p>
      <p className="fr-tip-detail">{tip.detail}</p>
    </section>
  );
}

/** AI 资讯：最近 3 条标题；断网给离线状态（有缓存就带着缓存时间），从来没网过给一句实话 */
export function FrameNews(): JSX.Element {
  const news = useNews('ai');
  const { items, loading, offline, fetchedAt } = news;
  return (
    <section className="fr-card fr-news" aria-label="AI 资讯">
      <header className="fr-card-head">
        <span className="fr-card-name">AI 资讯</span>
        <span className="fr-news-status" role="status">
          <i className={`fr-dot${offline ? ' fr-dot-off' : ''}`} aria-hidden="true" />
          {offline && fetchedAt ? `离线 · 内容取于 ${formatFetchedAt(fetchedAt)}` : fetchedAt ? `取于 ${formatFetchedAt(fetchedAt)}` : ''}
        </span>
      </header>
      {loading && items.length === 0 ? (
        <div className="fr-skel" aria-label="正在取资讯">
          <i className="fr-skel-bar" style={{ width: '88%' }} />
          <i className="fr-skel-bar" style={{ width: '72%' }} />
          <i className="fr-skel-bar" style={{ width: '80%' }} />
        </div>
      ) : items.length === 0 ? (
        <p className="fr-news-empty">联网后这里会显示最近的 AI 资讯。不联网也不影响例程和每日一题。</p>
      ) : (
        <ul className="fr-news-list">
          {items.slice(0, 3).map((it) => (
            <li key={it.url}>
              <a className="fr-news-item" href={it.url} target="_blank" rel="noopener noreferrer" title={it.title}>
                <span className="fr-news-t">{it.title}</span>
                <span className="fr-news-m">{it.source}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
