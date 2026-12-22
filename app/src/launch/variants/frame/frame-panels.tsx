/**
 * frame 的功能卡片区：HOME_PANELS 里登记的每一个功能摆成卡片，按组（趣味区 / 学习区 / 老师工具 / 小工具）
 * 分段、组内两列网格。点卡片 = openHomePanel(def.id)，角标 = def.badge?.()。
 * HOME_PANELS 是插座：别的子智能体往 app/src/home/panels/ 放登记文件，这里不用改。
 * 名单现在是空的就收成一句实话；网址 ?panels=preview 用本目录的假名单看摆满的样子。
 */
import { useMemo, type JSX } from 'react';
import { HOME_PANELS, HOME_GROUP_NAME, openHomePanel, type HomePanelDef, type HomePanelGroup } from '../../../home/panels';
import { PREVIEW_PANELS, wantPanelsPreview, PreviewNote } from './frame-preview';

const GROUP_ORDER: HomePanelGroup[] = ['fun', 'study', 'teacher', 'tool'];

function PanelCard({ def }: { def: HomePanelDef }): JSX.Element {
  let badge: string | null = null;
  try {
    badge = def.badge?.() ?? null;
  } catch {
    // 角标算坏了不摆就是了，别影响卡片
    badge = null;
  }
  const open = (): void => {
    // 没登记过的编号（假名单）回 false：点了没面板，不算错
    openHomePanel(def.id);
  };
  return (
    <button type="button" className={`fr-pcard${badge ? ' fr-has-badge' : ''}`} onClick={open} title={`${def.title}——${def.desc}`}>
      <span className="fr-picon" aria-hidden="true">
        <def.icon />
      </span>
      <span className="fr-pmain">
        <span className="fr-pt">{def.title}</span>
        <span className="fr-pd">{def.desc}</span>
      </span>
      {badge ? <span className="fr-badge">{badge}</span> : null}
    </button>
  );
}

export function FramePanels(): JSX.Element {
  const preview = useMemo(wantPanelsPreview, []);
  const defs = preview ? PREVIEW_PANELS : HOME_PANELS;
  const groups = GROUP_ORDER.map((g) => ({ g, list: defs.filter((d) => d.group === g) })).filter((x) => x.list.length > 0);

  return (
    <div className="fr-panels" aria-label="功能卡片">
      {preview ? <PreviewNote /> : null}
      {groups.length === 0 ? (
        <p className="fr-empty">
          功能卡片区还没摆上东西。想先动手，上面那排例程就是现成的起点。进平台后写代码、搭电路、烧板子都在那里。
        </p>
      ) : (
        groups.map(({ g, list }) => (
          <section key={g} className="fr-group">
            <p className="fr-sec-label">{HOME_GROUP_NAME[g]}</p>
            <div className="fr-grid">
              {list.map((d) => (
                <PanelCard key={d.id} def={d} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
