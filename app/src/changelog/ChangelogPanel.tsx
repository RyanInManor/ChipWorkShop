/**
 * 「更新说明」面板（主界面功能条「小工具」的卡片点进来的那个，lg 大小）：每一版新增了什么、修了什么。
 * 文字是打包时带进来的 releases/notes.md（见 ./data.ts）。左边版本清单（新的在上，正在用的那一版标出来），
 * 右边是选中那一版的说明；打开时默认停在正在用的那一版。
 */
import { useEffect, useState, type JSX } from 'react';
import type { HomePanelProps } from '../home/panels';
import { useUpdate } from '../update/updateStore';
import { markReleaseSeen, pickRelease, RELEASES, releaseDateText, type ReleaseNotes } from './data';
import './changelog.css';

export default function ChangelogPanel(_: HomePanelProps): JSX.Element | null {
  const current = useUpdate((s) => s.status?.current ?? null);
  const shown = pickRelease(RELEASES, current);
  const [picked, setPicked] = useState<string | null>(shown?.version ?? null);
  // 正在用的版本号是异步取回来的：清单先画出来、版本号后到时，把选中项挪到正在用的那一版
  const active: ReleaseNotes | null = RELEASES.find((r) => r.version === picked) ?? shown;

  // 点开一次就算看过最新一版（卡片上的「新」角标收回去）
  useEffect(() => {
    markReleaseSeen(RELEASES[0]?.version);
  }, []);

  if (RELEASES.length === 0) {
    return <div className="cl-root cl-empty">这个安装包里没有带更新说明。</div>;
  }
  if (!active) return null;

  return (
    <div className="cl-root">
      <nav className="cl-list" aria-label="版本">
        {RELEASES.map((r) => {
          const isActive = r.version === active.version;
          const isCurrent = r.version === current;
          return (
            <button
              key={r.version}
              type="button"
              className={`cl-item${isActive ? ' is-active' : ''}`}
              aria-current={isActive || undefined}
              onClick={() => setPicked(r.version)}
            >
              <span className="cl-item-v">
                v{r.version}
                {isCurrent ? <span className="cl-tag">正在用</span> : null}
              </span>
              {r.releasedAt ? <span className="cl-item-d">{releaseDateText(r.releasedAt)}</span> : null}
            </button>
          );
        })}
      </nav>
      <section className="cl-detail" aria-label={`v${active.version} 的更新说明`}>
        <div className="cl-head">
          <span className="cl-head-v">v{active.version}</span>
          {active.releasedAt ? <span className="cl-head-d">{releaseDateText(active.releasedAt)}</span> : null}
          {active.version === current ? <span className="cl-tag">正在用</span> : null}
        </div>
        {active.notes.length > 0 ? (
          <ul className="cl-notes">
            {active.notes.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="cl-empty">这一版没有写更新说明。</p>
        )}
      </section>
    </div>
  );
}
