/**
 * A+ 的一块：verlink——启动页左上角品牌字下面的「v0.3.0 · 更新说明 ›」链接。
 * 这是「更新说明」面板（home/panels/changelog）的入口：点它 openHomePanel('changelog')；
 * 面板登记处设了 dockHidden，功能条里不再摆它的卡片。界面不设全局快捷键。
 * 版本号从更新状态里来（服务还没应答就只显示「更新说明 ›」）；最新一版的说明还没看过时带「新」角标，
 * 面板挂上时会把「看过了」记下去（ChangelogPanel），关掉面板时这里跟着重算（订阅 useHomePanelOpen）。
 */
import { type JSX } from 'react';
import type { LaunchPageProps } from '../../LaunchPage';
import type { APlusPiece } from '../index';
import { openHomePanel, useHomePanelOpen } from '../../../home/panels';
import { RELEASES, releaseSeen } from '../../../changelog/data';
import { useUpdate } from '../../../update/updateStore';
import './verlink.css';

function VerLink(_: LaunchPageProps): JSX.Element | null {
  const current = useUpdate((s) => s.status?.current ?? null);
  // 订阅「现在开着哪个面板」：开着时不显示角标，关掉回来（「看过了」已记下）这里重算一次，角标收回去
  const openId = useHomePanelOpen();

  const top = RELEASES[0];
  // 清单是空的（安装包里没带更新说明）：整颗不画
  if (!top) return null;
  const isNew = openId !== 'changelog' && releaseSeen() !== top.version;

  return (
    <button type="button" className="ap-verlink-btn" onClick={() => openHomePanel('changelog')}>
      {current ? (
        <>
          <span className="ap-verlink-v">v{current}</span>
          <span className="ap-verlink-sep" aria-hidden="true">
            ·
          </span>
        </>
      ) : null}
      <span>更新说明</span>
      <span className="ap-verlink-arrow" aria-hidden="true">
        ›
      </span>
      {isNew ? <span className="ap-verlink-badge">新</span> : null}
    </button>
  );
}

const piece: APlusPiece = { id: 'verlink', slot: 'brand', order: 10, Component: VerLink };

export default piece;
