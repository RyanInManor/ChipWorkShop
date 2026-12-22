/**
 * 小挂件：宠物 + 等级 + 经验条（约 120×120；size 'sm' 时收成 76px、只留等级）。
 * 主界面和工作台用，主会话来挂。点它一般去打开 chip-pet 面板（onClick 由挂的人给）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CelebrateBurst } from '../components/flashArt/CelebrateBurst';
import { ensurePetEngine, petSnapshot, subscribePet } from './state';
import { STAGES, xpProgress } from './rules';
import { PetArt } from './PetArt';
import './pet.css';

export function PetMini({ onClick, size = 'md' }: { onClick?: () => void; size?: 'sm' | 'md' }) {
  const snap = useSyncExternalStore(subscribePet, petSnapshot);
  const prog = xpProgress(snap.xp);
  const stage = STAGES[prog.level - 1];

  useEffect(() => {
    ensurePetEngine();
  }, []);

  // 升级那一刻：本体跳一下 + 一小阵光点（挂载时不算升级）
  const prevLevel = useRef(prog.level);
  const [pop, setPop] = useState(false);
  const [burst, setBurst] = useState(false);
  useEffect(() => {
    if (prog.level > prevLevel.current) {
      setPop(true);
      setBurst(true);
    }
    prevLevel.current = prog.level;
  }, [prog.level]);

  const inner = (
    <>
      <span className="pet-mini-art">
        <span className={pop ? 'pet-pop' : undefined} style={{ display: 'block' }} onAnimationEnd={() => setPop(false)}>
          <PetArt stage={prog.level} />
        </span>
        <CelebrateBurst play={burst} onDone={() => setBurst(false)} />
      </span>
      <span className="pet-mini-lv">{prog.level} 级</span>
      <span className="pet-mini-name">
        芯芯 · {stage.name}
      </span>
      <span className="pet-mini-sub">{prog.maxed ? '已经满级啦' : `${prog.into}/${prog.need}`}</span>
      <span className="pet-bar" aria-hidden="true">
        <span
          className="pet-bar-fill"
          style={{ width: `${prog.maxed ? 100 : Math.max(4, Math.round((prog.into / prog.need) * 100))}%` }}
        />
      </span>
    </>
  );

  const tip = prog.maxed ? `芯芯满级了（${stage.name}）` : `芯芯 ${prog.level} 级 · ${stage.name}：升到 ${prog.level + 1} 级还差 ${prog.need - prog.into} 经验`;

  if (onClick) {
    return (
      <button
        type="button"
        className="pet-mini"
        data-size={size}
        onClick={onClick}
        title={tip}
        aria-label={tip}
      >
        {inner}
      </button>
    );
  }
  return (
    <div className="pet-mini" data-size={size} title={tip}>
      {inner}
    </div>
  );
}
