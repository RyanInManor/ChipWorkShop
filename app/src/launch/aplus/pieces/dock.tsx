/**
 * A+ 的一块：dock —— 右侧「功能入口」竖向玻璃条。
 * 收起时只有一列 44px 图标（56px 宽的胶囊，不挡风景）；鼠标悬停 / 键盘聚焦进去展开到 168px，
 * 显示每个功能的名字和分组（趣味区 → 学习区 → 老师工具）。
 * 悬停某一颗时左侧飞出说明卡：卡片绝对定位在包裹层上（right: 100%+14px），永远贴着功能条左缘，
 * 展开 / 收起都跟着走，也不被功能条的圆角和滚动裁掉。
 * 数据全部来自 app/src/home/panels.ts 的 HOME_PANELS（缺哪个自动少哪个，来了新的自动跟上）；
 * 最上面单独一颗是全局搜索。点击 openHomePanel(id)，开着的那个高亮。
 * 窗口矮（≤760px 高）时缩成 36px 图标、一组两列、内部滚动，功能一颗不少（名字收进说明卡）。
 */
import { useRef, useState, type JSX } from 'react';
import type { LaunchPageProps } from '../../LaunchPage';
import type { APlusPiece } from '../index';
import {
  HOME_GROUP_NAME,
  HOME_PANELS,
  findHomePanel,
  openHomePanel,
  useHomePanelOpen,
  type HomePanelDef,
  type HomePanelGroup,
} from '../../../home/panels';
import './dock.css';

/** 组的固定顺序：趣味在前，学习居中，老师工具靠后 */
const GROUP_ORDER: HomePanelGroup[] = ['fun', 'study', 'teacher', 'tool'];

/** 搜索面板在名单里的编号（名单里没有这一颗时搜索就不画，其余照常） */
const SEARCH_ID = 'global-search';

/** 角标要读存档和学习记录：兜一层，别让一颗角标拖垮整条功能条 */
function badgeOf(def: HomePanelDef): string | null {
  if (!def.badge) return null;
  try {
    return def.badge();
  } catch {
    return null;
  }
}

function Dock({ scenery }: LaunchPageProps): JSX.Element | null {
  const openId = useHomePanelOpen();
  const rootRef = useRef<HTMLElement | null>(null);
  const [tip, setTip] = useState<{ def: HomePanelDef; y: number } | null>(null);
  // 还没取到风景就先别画（整页这时是深色底 + 中央品牌字）；钩子都在早退之前
  if (!scenery) return null;

  const searchDef = findHomePanel(SEARCH_ID);
  // 入口在别处的功能（dockHidden）不在功能条里摆卡片
  const rest = HOME_PANELS.filter((p) => p.id !== SEARCH_ID && !p.dockHidden);
  const groups = GROUP_ORDER.map((g) => ({ g, items: rest.filter((p) => p.group === g) })).filter((x) => x.items.length > 0);

  /** 说明卡垂直居中被悬停的那颗；别顶到右上角时钟（y 24~66）也别戳出屏底。y 相对包裹层（= 功能条顶） */
  const showTip = (def: HomePanelDef, el: HTMLElement): void => {
    const root = rootRef.current;
    const r = el.getBoundingClientRect();
    const cy = Math.min(Math.max(r.top + r.height / 2, 120), window.innerHeight - 110);
    const y = root ? cy - root.getBoundingClientRect().top : cy;
    setTip({ def, y });
  };
  const hideTip = (): void => setTip(null);

  const btn = (def: HomePanelDef, key: string): JSX.Element => {
    const Icon = def.icon;
    const active = openId === def.id;
    const badge = badgeOf(def);
    return (
      <button
        key={key}
        type="button"
        data-id={def.id}
        className={`ap-dock-btn${active ? ' is-active' : ''}`}
        aria-label={`${def.title}——${def.desc}`}
        aria-current={active || undefined}
        onClick={() => openHomePanel(def.id)}
        onMouseEnter={(e) => showTip(def, e.currentTarget)}
        onMouseLeave={hideTip}
        onFocus={(e) => showTip(def, e.currentTarget)}
        onBlur={hideTip}
      >
        <span className="ap-dock-ic">
          <Icon />
        </span>
        <span className="ap-dock-name">{def.title}</span>
        {badge ? <span className="ap-dock-badge">{badge}</span> : null}
      </button>
    );
  };

  return (
    <div className="ap-dock-wrap">
      <nav ref={rootRef} className="ap-dock-root" aria-label="功能入口">
        {searchDef ? (
          <>
            {btn(searchDef, 'search')}
            <div className="ap-dock-sep-s" aria-hidden="true" />
          </>
        ) : null}
        {groups.map(({ g, items }) => (
          <div className="ap-dock-group" key={g}>
            <div className="ap-dock-gsep" aria-hidden="true">
              <span className="ap-dock-gname">{HOME_GROUP_NAME[g]}</span>
            </div>
            <div className="ap-dock-items">{items.map((d) => btn(d, d.id))}</div>
          </div>
        ))}
      </nav>
      {tip ? (
        <div key={tip.def.id} className="ap-dock-card" role="tooltip" style={{ top: tip.y }}>
          <strong>{tip.def.title}</strong>
          <p>{tip.def.desc}</p>
        </div>
      ) : null}
    </div>
  );
}

const piece: APlusPiece = { id: 'dock', slot: 'right', order: 10, Component: Dock };

export default piece;
