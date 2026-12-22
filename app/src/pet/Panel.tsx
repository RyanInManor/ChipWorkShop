/**
 * 芯片养成面板（主界面「学习区」的 chip-pet 卡片点开就是这个）。
 * 左边是宠物舞台（大图 + 等级 + 经验条 + 成长刻度），右边是成就清单，底下是「怎么长经验」和小惊喜开关。
 * 升级那一刻宠物跳一下 + 一阵光点；音效在引擎里跟着设置里的操作音效走。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { HomePanelProps } from '../home/panels';
import { recordLearn } from '../home/learnEvents';
import { CelebrateBurst } from '../components/flashArt/CelebrateBurst';
import { ACHIEVEMENTS } from './achievements';
import { AchvIcon } from './AchvIcon';
import { ensurePetEngine, petSnapshot, setSurpriseOn, subscribePet } from './state';
import { PetOverlay } from './PetOverlay';
import { STAGES, xpProgress, XP_RULES } from './rules';
import { PetArt } from './PetArt';
import { PetMini } from './PetMini';
import './pet.css';

function when(t: number): string {
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日解锁`;
}

export default function ChipPetPanel({ onClose }: HomePanelProps) {
  const snap = useSyncExternalStore(subscribePet, petSnapshot);
  const prog = xpProgress(snap.xp);
  const stage = STAGES[prog.level - 1];

  useEffect(() => {
    ensurePetEngine();
  }, []);

  // 升级 / 进化那一刻：跳一下 + 光点（打开面板时不算）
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

  const list = ACHIEVEMENTS.map((a) => ({ def: a, at: snap.achievements[a.id] }));
  const unlocked = list.filter((x) => x.at !== undefined);
  const shown = [...unlocked.sort((x, y) => (y.at ?? 0) - (x.at ?? 0)), ...list.filter((x) => x.at === undefined)];

  // ── 演示 / 验收用：网址带 &pet-demo=1 时才生效 ──
  // 学生平时打不开这个地址；它只是把几笔示例学习事件灌进真的管道（recordLearn → 引擎 → 惊喜卡片），
  // 好让无头截图能拍到「升级 / 成就卡片长什么样」，也让主会话能当场看看挂件（PetMini）的效果。
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    try {
      if (!new URLSearchParams(location.search).has('pet-demo')) return;
    } catch {
      return;
    }
    setDemo(true);
    const t1 = window.setTimeout(() => {
      recordLearn({ t: 'quiz', id: 'demo-q1', ok: true });
      recordLearn({ t: 'quiz', id: 'demo-q2', ok: true });
      recordLearn({ t: 'quiz', id: 'demo-q3', ok: true });
    }, 600);
    const t2 = window.setTimeout(() => {
      recordLearn({ t: 'flash', ok: true });
    }, 4800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  return (
    <div className="pet-panel" data-demo={demo ? '1' : '0'}>
      {/* 兜底的惊喜卡片浮层：主会话在 App 最外层挂的那一个先到先得，这里这个就自动让位（见 PetOverlay 的单例认领）。
         这样哪怕外层还没挂，学生开着这个面板也能收到卡片 */}
      <PetOverlay />
      <div className="pet-panel-main">
        {/* 左：宠物舞台 */}
        <div className="pet-stage">
          <div className="pet-stage-art">
            <span
              className={pop ? 'pet-pop' : undefined}
              style={{ display: 'block' }}
              onAnimationEnd={() => setPop(false)}
            >
              <PetArt stage={prog.level} />
            </span>
            <CelebrateBurst play={burst} onDone={() => setBurst(false)} />
          </div>
          <div className="pet-stage-name">
            芯芯 · {stage.name}
          </div>
          <div className="pet-stage-blurb">{stage.blurb}</div>
          <div className="pet-stage-xp">
            <div className="pet-xp-label">
              <span>
                {prog.maxed ? <b>已经满级啦</b> : (
                  <>
                    升到 {prog.level + 1} 级还差 <b>{prog.need - prog.into}</b> 经验
                  </>
                )}
              </span>
              <span>
                经验 <b>{snap.xp}</b>
              </span>
            </div>
            <div className="pet-bar" aria-hidden="true">
              <div
                className="pet-bar-fill"
                style={{ width: `${prog.maxed ? 100 : Math.max(4, Math.round((prog.into / prog.need) * 100))}%` }}
              />
            </div>
            <div className="pet-stages" aria-label={`成长刻度：${prog.level} / 6`}>
              {STAGES.map((s) => (
                <span key={s.level} className="pet-stage-dot" data-done={prog.level >= s.level ? '1' : '0'} title={`${s.level} 级 · ${s.name}`} />
              ))}
            </div>
          </div>
        </div>

        {/* 右：成就 */}
        <div className="pet-side">
          <div className="pet-side-head">
            <b>成就</b>
            <span>
              {unlocked.length} / {ACHIEVEMENTS.length} · 只记录你真的做成的事
            </span>
          </div>
          <div className="pet-achv-list">
            {shown.map(({ def, at }) => (
              <div key={def.id} className="pet-achv" data-locked={at === undefined ? '1' : '0'}>
                <span className="pet-achv-ico" aria-hidden="true">
                  <AchvIcon kind={def.kind} />
                </span>
                <span className="pet-achv-txt">
                  <span className="pet-achv-name">{def.title}</span>
                  <span className="pet-achv-desc">{def.desc}</span>
                  {at !== undefined ? <span className="pet-achv-when">{when(at)}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 底：怎么长经验 + 小惊喜开关 */}
      <div className="pet-panel-foot">
        <div className="pet-foot-rules">
          <div className="pet-foot-title">怎么长经验</div>
          <div className="pet-rules">
            {XP_RULES.map((r) => (
              <div key={r.label} className="pet-rule">
                <span>{r.label}</span>
                <b>{r.xp}</b>
              </div>
            ))}
          </div>
        </div>
        <div className="pet-foot-side">
          <div className="pet-foot-title">小惊喜</div>
          <button
            type="button"
            className="pet-toggle"
            data-on={snap.surpriseOn ? '1' : '0'}
            aria-pressed={snap.surpriseOn}
            onClick={() => setSurpriseOn(!snap.surpriseOn)}
          >
            <span className="pet-toggle-dot" aria-hidden="true" />
            小惊喜：{snap.surpriseOn ? '开' : '关'}
          </button>
          <div className="pet-foot-note">
            开着的时候，解锁成就、升级进化会从右下角飘一张小卡片，带一声轻响。关掉就安安静静地长大。
            音量跟着「设置 → 操作音效」走。
          </div>
          <button type="button" className="pet-done" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
      {demo ? (
        <div className="pet-demo">
          <div className="pet-demo-note">下面这块是演示区（网址带 pet-demo 才显示）：小挂件两种规格的样子，和六个成长阶段。</div>
          <div className="pet-demo-row">
            <PetMini size="md" onClick={() => undefined} />
            <PetMini size="sm" />
            {[1, 2, 3, 4, 5, 6].map((s) => (
              <span key={s} className="pet-demo-stage" title={`${STAGES[s - 1].level} 级 · ${STAGES[s - 1].name}`}>
                <PetArt stage={s} />
                <i>{STAGES[s - 1].name}</i>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
