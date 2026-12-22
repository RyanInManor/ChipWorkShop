/**
 * AI 资讯（stage 右栏第三格）：最近 3 条标题。断网时显示离线状态和缓存取的时间；
 * 一条都没有时给一句实话，不留空块。取数用 useNews（6 秒超时，不拖启动）。
 */
import { useMemo } from 'react';
import { useNews, formatFetchedAt } from '../../../daily/useNews';

/** 发布时间 → “N 小时前”这种说法（和 DailyPanel 里同一套） */
function relativeTime(ts: number | undefined, now: number): string {
  if (!ts || ts > now + 60000) return '';
  const diff = now - ts;
  if (diff < 10 * 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 172800000) return '昨天';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function StageNews() {
  const news = useNews('ai');
  const now = useMemo(() => Date.now(), []);
  const { items, loading, offline, fetchedAt } = news;
  const top = items.slice(0, 3);

  return (
    <section className="stage-sec" aria-label="AI 资讯">
      <div className="stage-sec-name">
        AI 资讯
        <span className="stage-sec-status" role="status">
          {offline && fetchedAt ? (
            <>
              <i className="stage-dot stage-dot-off" aria-hidden="true" />
              离线 · 取于 {formatFetchedAt(fetchedAt)}
            </>
          ) : fetchedAt ? (
            <>
              <i className="stage-dot stage-dot-ok" aria-hidden="true" />
              取于 {formatFetchedAt(fetchedAt)}
            </>
          ) : null}
        </span>
      </div>
      {loading && top.length === 0 ? (
        <div className="stage-skel" aria-label="正在取资讯">
          <i style={{ width: '86%' }} />
          <i style={{ width: '64%' }} />
          <i style={{ width: '74%' }} />
        </div>
      ) : top.length === 0 ? (
        <div className="stage-news-empty">
          {offline
            ? '现在没联网，本地也没存过资讯。连上网后这里会有最近的人工智能新闻。'
            : '联网后这里会显示最近的人工智能新闻。'}
        </div>
      ) : (
        <ul className="stage-news-list">
          {top.map((it) => (
            <li key={it.url}>
              <a className="stage-news-item" href={it.url} target="_blank" rel="noopener noreferrer" title={it.title}>
                <span className="stage-news-t">{it.title}</span>
                <span className="stage-news-m">
                  {it.source}
                  {it.source && relativeTime(it.time, now) ? ' · ' : ''}
                  {relativeTime(it.time, now)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
