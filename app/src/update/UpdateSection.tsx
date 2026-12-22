/**
 * 设置弹层最上面的「版本 / 更新」一块：版本号、检查更新、有新版时的说明和「更新」、
 * 下载进度、「重启并更新」、从文件更新、自动检查开关。
 * TopBar 的 SettingsPopover 里用它替换掉原来只有版本号的那一小块。
 */
import { useRef } from 'react';
import { useApp } from '../store';
import { formatBytes, useUpdate, applyNow, checkNow, prepare, setAuto, updateDrop } from './updateStore';
import './update.css';

export function UpdateSection() {
  const health = useApp((s) => s.health);
  const status = useUpdate((s) => s.status);
  const manualCheckDone = useUpdate((s) => s.manualCheckDone);
  const netCheckFailed = useUpdate((s) => s.netCheckFailed);
  const fileRef = useRef<HTMLInputElement>(null);

  const phase = status?.phase ?? 'idle';
  const busyChecking = phase === 'checking';
  const avail = status?.available ?? null;
  const progress = status?.progress ?? null;
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null;

  return (
    <>
      <div className="pop-static pop-version upd-version">
        <div className="upd-version-line">
          <b>芯工坊 SNCC</b>
          <span>{health ? `版本 ${health.version}` : '正在连接本机服务…'}</span>
        </div>
        <div className="upd-actions">
          <button className="btn sm" onClick={() => void checkNow()} disabled={!!status?.busy || busyChecking} title="看看有没有新版本（也顺带看看插着的 U 盘里有没有更新包）">
            {busyChecking ? '正在检查…' : '检查更新'}
          </button>
          <button
            className="btn sm"
            onClick={() => fileRef.current?.click()}
            disabled={!!status?.busy}
            title="从群里下载了更新包 zip 的话，在这里选它"
          >
            从文件更新…
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void updateDrop(f);
          }}
        />
      </div>

      {status && (
        // 包一层 div：里面的 <label>（自动检查开关）不要变成 .settings-pop 的直接子元素，
        // 不然冒烟脚本用「第 N 个 label 兄弟」定位外观选项的写法会被我挤偏
        <div className="upd-status">
          {busyChecking && <div className="upd-line">正在检查更新…</div>}

          {avail && phase !== 'staging' && (
            <div className="upd-block">
              <div className="upd-title">
                <b>有新版本 {avail.version}</b>
                {avail.releasedAt && <span className="upd-dim">{avail.releasedAt}</span>}
              </div>
              {avail.notes.map((line, i) => (
                <span key={i} className="upd-note">
                  {line}
                </span>
              ))}
              {avail.minFromBlocked ? (
                <span className="upd-note upd-err">
                  这个更新包要先装过 {avail.minFrom} 以上版本才能直接升。请到群里下载完整包安装（装法和第一次一样）。
                </span>
              ) : (
                <button className="btn sm primary upd-go" onClick={() => void prepare()} disabled={!!status?.busy}>
                  更新
                </button>
              )}
            </div>
          )}

          {phase === 'downloading' && (
            <div className="upd-block">
              <span className="upd-note">
                正在下载新版本{pct !== null ? `（${pct}%，${formatBytes(progress?.loaded ?? 0)}）` : '…'}
              </span>
              {pct !== null && (
                <div className="upd-bar">
                  <i style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>
          )}
          {phase === 'staging' && (
            <div className="upd-block">
              <span className="upd-note">正在核对更新包（逐个文件检查）…</span>
            </div>
          )}

          {status.readyVersion && (
            <div className="upd-block upd-ready">
              <div className="upd-title">
                <b>更新已准备好（{status.readyVersion}）</b>
              </div>
              {status.readyNotes.map((line, i) => (
                <span key={i} className="upd-note">
                  {line}
                </span>
              ))}
              <button className="btn sm primary upd-go" onClick={() => void applyNow()} disabled={!!status?.busy}>
                重启并更新
              </button>
              <span className="upd-note upd-dim">点它会关闭软件，装好以后自动重新打开。实验和设置都不会动。</span>
            </div>
          )}

          {status.error && (
            <div className="upd-block">
              <span className="upd-note upd-err">{status.error}</span>
            </div>
          )}

          {!avail && !status.readyVersion && !status.error && netCheckFailed && !busyChecking && (
            <div className="upd-line">没连上网，查不了。连上以后再点一次。</div>
          )}

          {!avail && !status.readyVersion && !status.error && manualCheckDone && !busyChecking && !netCheckFailed && (
            <div className="upd-line">已经是最新版本。</div>
          )}

          <label className={`pop-item switch ${status.autoCheck ? 'on' : ''} upd-switch`} title="打开软件后过一会儿，自己看看有没有新版本。断了网也没关系，检查不成就当没有">
            <input type="checkbox" checked={status.autoCheck} onChange={(e) => setAuto(e.target.checked)} />
            <span>
              <b>自动检查更新</b>
              <span>只看一眼更新源，不会自动下载，更不会自动安装</span>
            </span>
          </label>
        </div>
      )}
    </>
  );
}
