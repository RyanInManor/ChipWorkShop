/**
 * 底部功能卡片架（stage）：最前一段是例程（自带的 + 老师导入的），后面按组摆 HOME_PANELS 的功能卡片
 * （趣味区 / 学习区 / 老师工具 / 小工具）。点功能卡片 = openHomePanel(def.id)，玻璃大窗由
 * HomePanelHost 盖上来；点例程卡片 = props 传进来的 onOpenExample。
 * 网址带 ?panels=preview 时用 stage-preview-panels.ts 的假名单铺满，看「卡片多的时候」的样子。
 * 一行卡片架横向滚动；右端给播放器留出约 440px，卡片不往它底下钻。
 */
import { useMemo, useState } from 'react';
import { EXAMPLES } from '../../../examples';
import type { Example } from '../../../examples';
import { HOME_GROUP_NAME, HOME_PANELS, openHomePanel } from '../../../home/panels';
import type { HomePanelDef, HomePanelGroup } from '../../../home/panels';
import { useAllExamples } from '../../../home/shared';
import { STAGE_PREVIEW_PANELS } from './stage-preview-panels';
import { IconChip } from './stage-icons';

/** 组的先后就按 HOME_GROUP_NAME 的顺序：趣味区 / 学习区 / 老师工具 / 小工具 */
const GROUP_ORDER: HomePanelGroup[] = ['fun', 'study', 'teacher', 'tool'];

function ExampleCard({ ex, onOpen }: { ex: Example; onOpen?: (id: string) => void }) {
  return (
    <button type="button" className="stage-card" data-example-id={ex.id} onClick={() => onOpen?.(ex.id)} disabled={!onOpen} title={ex.desc}>
      <span className="stage-card-top">
        <span className="stage-card-ic">
          <IconChip size={18} />
        </span>
        <span className="stage-card-name">{ex.name}</span>
      </span>
      <span className="stage-card-desc">{ex.desc}</span>
    </button>
  );
}

function PanelCard({ def, onOpen }: { def: HomePanelDef; onOpen: () => void }) {
  const badge = def.badge ? def.badge() : null;
  return (
    <button type="button" className="stage-card" data-panel-id={def.id} onClick={onOpen} title={def.desc}>
      <span className="stage-card-top">
        <span className="stage-card-ic">
          <def.icon />
        </span>
        <span className="stage-card-name">{def.title}</span>
      </span>
      <span className="stage-card-desc">{def.desc}</span>
      {badge ? <span className="stage-card-badge">{badge}</span> : null}
    </button>
  );
}

export function StageShelf({ onOpenExample }: { onOpenExample?: (id: string) => void }) {
  const examples = useAllExamples(EXAMPLES);
  // 预览开关在挂载时读一次就够（网址不会中途变）
  const preview = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('panels') === 'preview';
    } catch {
      return false;
    }
  }, []);
  const panels = preview ? STAGE_PREVIEW_PANELS : HOME_PANELS;
  // 假名单的卡片点开不了真面板（真名单里没有它）：给一句看得见的话，也当「点得到」的凭证
  const [hint, setHint] = useState('');

  const openCard = (def: HomePanelDef) => {
    const ok = openHomePanel(def.id);
    if (!ok) setHint(`「${def.title}」的面板还没登记——你看到的是预览名单，摆个样子用的。`);
  };

  const byGroup = new Map<HomePanelGroup, HomePanelDef[]>();
  for (const p of panels) {
    const arr = byGroup.get(p.group) ?? [];
    arr.push(p);
    byGroup.set(p.group, arr);
  }
  const groups = GROUP_ORDER.map((g) => ({ g, items: byGroup.get(g) ?? [] })).filter((x) => x.items.length > 0);
  const showNote = !preview && HOME_PANELS.length === 0;

  return (
    <div className="stage-shelf" aria-label="功能架">
      {hint ? (
        <div className="stage-shelf-hint" role="status">
          {hint}
        </div>
      ) : null}
      <div className="stage-shelf-scroll">
        {examples.length > 0 ? (
          <div className="stage-seg">
            <div className="stage-seg-name">例程 · 点一张直接开</div>
            <div className="stage-seg-cards">
              {examples.map((ex) => (
                <ExampleCard key={ex.id} ex={ex} onOpen={onOpenExample} />
              ))}
            </div>
          </div>
        ) : null}
        {groups.map(({ g, items }) => (
          <div key={g} className="stage-seg">
            <div className="stage-seg-name">{HOME_GROUP_NAME[g]}</div>
            <div className="stage-seg-cards">
              {items.map((def) => (
                <PanelCard key={def.id} def={def} onOpen={() => openCard(def)} />
              ))}
            </div>
          </div>
        ))}
        {showNote ? (
          <p className="stage-shelf-note">功能卡片还在一张一张往上摆。现在进平台，编译、烧录、串口都是全的。</p>
        ) : null}
      </div>
    </div>
  );
}
