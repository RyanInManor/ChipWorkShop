/**
 * 惊喜卡片浮层：不占布局，挂在最外层（主会话来挂）。听学习事件给经验，成就解锁 / 升级时
 * 从右下角飘一张小卡片进来，3 秒自己收起，一张放完再放下一张（排队，不叠在一起）。
 * 烧录舱卡片（.flash-dock）在屏幕上时先憋着——等它收起再出，别把学生盯着的烧录进度挡了。
 * 演示模式（上课投屏）开着也憋着——上课时卡片别飘出来，队列留着，退出演示后照常放。
 * 卡片和音效跟着宠物面板里的「小惊喜」开关；音量跟着设置里的操作音效（sfx.play 自己管）。
 *
 * 单例认领：真正往外放卡片的只有先挂上的那一个实例。主界面那层挂一个常驻的；
 * 芯片养成面板里也放了一个兜底的（面板后挂，让位）——谁先在谁干活，绝不会两处一起冒卡片。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CelebrateBurst } from '../components/flashArt/CelebrateBurst';
import { usePresentOn } from '../present/present';
import { ACHIEVEMENTS, type AchvKind } from './achievements';
import { AchvIcon } from './AchvIcon';
import { dismissCard, ensurePetEngine, petCards, subscribeCards, type PetCard } from './state';
import './pet.css';

/** 现在认领浮层的实例（symbol 同一性），null = 还没有实例认领 */
let claimOwner: symbol | null = null;
/** 没抢到的实例在这里排队：现在的主人走了（面板关了），把机会让给下一个 */
const claimWaiters = new Set<() => void>();

function releaseClaim(self: symbol): void {
  if (claimOwner !== self) return;
  claimOwner = null;
  for (const w of [...claimWaiters]) {
    w();
    break; // 一次只让一个
  }
}

/** 卡片停留多久（毫秒） */
const HOLD_MS = 3000;
/** 收起动画多久（和 pet.css 里 pet-card-out 对上） */
const OUT_MS = 400;

function PetCards() {
  const queue = useSyncExternalStore(subscribeCards, petCards);
  const cur: PetCard | null = queue[0] ?? null;
  const [leaving, setLeaving] = useState(false);
  const [dockHold, setDockHold] = useState(false);
  // 演示模式（上课投屏）开着就憋住：上课时卡片别飘出来打断；队列留着，退出演示后照常放
  const presentHold = usePresentOn();

  // 烧录舱卡片在屏上（.flash-dock 存在）就等它：每 400ms 看一眼，收起了再出
  const uid = cur?.uid ?? 0;
  useEffect(() => {
    if (!cur) {
      setDockHold(false);
      setLeaving(false);
      return undefined;
    }
    const check = (): void => {
      setDockHold(!!document.querySelector('.flash-dock'));
    };
    check();
    const t = window.setInterval(check, 400);
    return () => {
      window.clearInterval(t);
    };
  }, [uid]);

  // 停 3 秒 → 收起动画 → 出队，下一张顶上
  useEffect(() => {
    if (!cur || dockHold || presentHold) {
      setLeaving(false);
      return undefined;
    }
    setLeaving(false);
    const t1 = window.setTimeout(() => setLeaving(true), HOLD_MS);
    const t2 = window.setTimeout(() => dismissCard(cur.uid), HOLD_MS + OUT_MS);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [uid, dockHold, presentHold, cur]);

  if (!cur || dockHold || presentHold) return null;

  const isLevel = cur.kind === 'level';
  return createPortal(
    <div className="pet-overlay" aria-live="polite">
      <div className={`pet-card${leaving ? ' pet-card-out' : ''}`} key={cur.uid}>
        <CelebrateBurst play />
        <span className="pet-card-ico" aria-hidden="true">
          <AchvIcon kind={isLevel ? 'level' : achvKindOf(cur.id)} />
        </span>
        <span className="pet-card-txt">
          <span className="pet-card-kind">{isLevel ? '进化啦' : '成就解锁'}</span>
          <span className="pet-card-title">{cur.title}</span>
          <span className="pet-card-desc">{cur.desc}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

function achvKindOf(id: string): AchvKind {
  return ACHIEVEMENTS.find((a) => a.id === id)?.kind ?? 'grow';
}

export function PetOverlay() {
  const self = useRef(Symbol('pet-overlay'));
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    ensurePetEngine();
    if (!claimOwner) {
      claimOwner = self.current;
      setClaimed(true);
      return () => releaseClaim(self.current);
    }
    // 已经有主了（App 最外层那个先挂的）：排进等待队列，它走了我顶上
    const tryClaim = (): void => {
      if (!claimOwner) {
        claimOwner = self.current;
        setClaimed(true);
        claimWaiters.delete(tryClaim);
      }
    };
    claimWaiters.add(tryClaim);
    return () => {
      claimWaiters.delete(tryClaim);
      releaseClaim(self.current);
    };
  }, []);

  if (!claimed) return null;
  return <PetCards />;
}
