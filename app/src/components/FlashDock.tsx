/**
 * 烧录舱卡片：锚在顶栏「烧录」按钮正下方（右缘对齐按钮），一键烧录的全程都在这张卡里——
 * 准备 / 没板子 / 选板子 / 等上电 / 烧录进度 / 完成 / 失败。
 * 逻辑全在 ../flashDock（纯 TS，可测）：这里只渲染 getDockSnapshot() 的快照，不自己推状态。
 * 卡片挂到页面根节点上（顶栏会把超出的部分裁掉，见 SettingsPopover 同款做法）；
 * 点别处不关（不挡操作），Esc / 再点按钮收起，收起后按钮上还有进度环。
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { appStore, useApp } from '../store';
import { currentExampleInfo } from '../actions';
import { EXAMPLES } from '../examples';
import {
  cancelDock,
  choosePort,
  closeDock,
  collapseDock,
  dockButtonClick,
  getDockSnapshot,
  loadFlashLastPort,
  retryDock,
  subscribeDock,
  usePortAnyway,
  type DockSnapshot,
} from '../flashDock';
import { boardPrepLine } from '../flashText';
import { ChipArt, CelebrateBurst, FlashSteps } from './flashArt';
import './flashDock.css';

/** 顶栏按钮和卡片共用的订阅；快照对象只在真的变了才换引用 */
export function useDockSnapshot(): DockSnapshot {
  return useSyncExternalStore(subscribeDock, getDockSnapshot);
}

/** 顶栏「烧录」按钮里面的内容：平时「烧录」；写入时一圈细进度环 + 百分比；完成几秒内「✓ 已烧录」 */
export function FlashButtonLabel({ snap }: { snap: DockSnapshot }) {
  if (snap.state === 'run') {
    const pct = snap.progress !== null ? Math.round(snap.progress * 100) : null;
    // 进度环用 SVG 圆环（缩放 150% 下依旧清晰，conic-gradient 在有些缩放档会糊）
    const R = 7.5;
    const C = 2 * Math.PI * R;
    const indet = pct === null;
    return (
      <span className="flash-btn-inner">
        <svg className={`flash-btn-ring ${indet ? 'indet' : ''}`} viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
          <circle cx="10" cy="10" r={R} className="flash-btn-ring-bg" />
          <circle cx="10" cy="10" r={R} className="flash-btn-ring-fg" strokeDasharray={C} strokeDashoffset={C * (1 - (snap.progress ?? 0))} />
        </svg>
        <span>{pct !== null ? `${pct}%` : '…'}</span>
      </span>
    );
  }
  if (snap.state === 'done') return <span className="flash-btn-inner">✓ 已烧录</span>;
  return <span>烧录</span>;
}

const ART_STATE = { prep: 'prep', noboard: 'noboard', wait: 'wait', run: 'run', done: 'done', fail: 'fail', pick: 'noboard' } as const;

export function FlashDock() {
  const snap = useDockSnapshot();
  const visible = snap.state !== 'idle' && !snap.collapsed;
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const logRef = useRef<HTMLPreElement>(null);
  const prevState = useRef<DockSnapshot['state']>('idle');
  const flashJob = useApp((s) => s.flashJob);
  const flashJobId = useApp((s) => s.flashJobId);

  // 状态变化时的收尾：日志详情收回、庆祝只在刚到“完成”那一下放
  useEffect(() => {
    if (snap.state === 'done' && prevState.current !== 'done') setCelebrate(true);
    if (snap.state !== 'done') setCelebrate(false);
    if (!visible) setShowLog(false);
    prevState.current = snap.state;
  }, [snap.state, visible]);

  // 位置：贴着顶栏「烧录」按钮的正下方，右缘和按钮对齐；窗口缩放 / 滚动跟着挪
  useLayoutEffect(() => {
    if (!visible) {
      setPos(null);
      return;
    }
    const place = () => {
      const r = document.querySelector('.flash-btn')?.getBoundingClientRect();
      if (!r) return;
      setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [visible]);

  // Esc 收起（卡片收起了但流程还在跑，按钮上的进度环还在）
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') collapseDock();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [visible]);

  // 等上电的“已等 N 秒”：每秒走一格
  useEffect(() => {
    if (snap.state !== 'wait') return;
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [snap.state]);

  const log = flashJob && flashJob.id === flashJobId ? flashJob.log : '';
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log, showLog]);

  if (!visible) return null;

  const waitSecs = snap.state === 'wait' && snap.waitSince ? Math.max(0, Math.floor((nowTick - snap.waitSince) / 1000)) : 0;
  const lastUsed = loadFlashLastPort();
  const cancelLabel = snap.state === 'run' || snap.state === 'wait' ? '取消' : '先不烧了';
  const pct = snap.progress !== null ? Math.round(snap.progress * 100) : null;
  // 板上准备的一句（Q33）：按当前实验的来源例程取；不是例程 / 例程没写就给通用提醒
  const cur = currentExampleInfo();
  const prep = boardPrepLine(cur ? EXAMPLES.find((e) => e.id === cur.id || e.name === cur.name) : null);

  const body = () => {
    switch (snap.state) {
      case 'prep':
        return (
          <div className="fd-main">
            <span className="fd-art-host">
              <ChipArt progress={snap.progress} state="prep" />
            </span>
            <div className="fd-text">
              <span className="fd-stage">{snap.stage}</span>
              <span className="fd-dim">编好程序就去找板子，找到就自动开烧。</span>
            </div>
          </div>
        );
      case 'noboard':
        return (
          <div className="fd-main">
            <span className="fd-art-host">
              <ChipArt progress={null} state="noboard" />
            </span>
            <div className="fd-text">
              <b className="fd-big">没检测到板子</b>
              <span>用 USB 线把板子接上电脑，接上就自动开始。</span>
              <span className="fd-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
        );
      case 'pick':
        return (
          <div className="fd-text">
            <b className="fd-big">{snap.stage}</b>
            <div className="fd-pick-list">
              {snap.pickPorts.map((p) => (
                <button key={p.port} type="button" className={`fd-port-option ${p.port === snap.pickDefault ? 'on' : ''}`} data-port={p.port} onClick={() => choosePort(p.port)}>
                  <span className="fd-port">
                    {p.port}
                    {p.description ? ` — ${p.description}` : ''}
                  </span>
                  {p.port === lastUsed && <i className="fd-tag">上次</i>}
                </button>
              ))}
            </div>
          </div>
        );
      case 'confirm': {
        const p = snap.confirmPort;
        return (
          <div className="fd-text">
            <b className="fd-big">{snap.stage}</b>
            <span>
              {p?.port}
              {p?.description ? ` — ${p.description}` : ''} 不带常见烧录芯片（CH340 这些）的标识，可能不是板子。
            </span>
            <span className="fd-dim">板子还没插的话，插上就会自动开始。确定这个口就是板子，就点下面的「还是要试试」。</span>
          </div>
        );
      }
      case 'wait':
        return (
          <div className="fd-main">
            <span className="fd-art-host">
              <ChipArt progress={null} state="wait" />
            </span>
            <div className="fd-text">
              <b className="fd-big">请给板子断电、再重新上电</b>
              <span>板子上有电源开关就拨一下开关。没有开关、只靠 USB 线供电的板子，拔掉 USB 线再插上试试。没接着烧就点「再试一次」。</span>
              <span className="fd-dim">板子没接、板子没反应？点下面的「取消」，不用干等。</span>
              <small>已等 {waitSecs} 秒 · 最多等 3 分钟，一直等不到会自动停下。</small>
            </div>
          </div>
        );
      case 'run':
        return (
          <div className="fd-text">
            <div className="fd-run-row">
              <span className="fd-art-host">
                <ChipArt progress={snap.progress} state="run" />
              </span>
              <div className="fd-run-col">
                <span className="fd-stage">{snap.stage}</span>
                <span className={`fd-bar ${pct === null ? 'indet' : ''}`} aria-hidden="true">
                  <i style={pct !== null ? { width: `${pct}%` } : undefined} />
                </span>
                <span className="fd-pct">{pct !== null ? `${pct}%` : ''}</span>
              </div>
            </div>
          </div>
        );
      case 'done':
        return (
          <div className="fd-main">
            {/* CelebrateBurst 要从“宿主中心”撒光点：宿主（.fd-art-host）得有 position:relative */}
            <span className="fd-art-host">
              <ChipArt progress={1} state="done" />
              <CelebrateBurst play={celebrate} onDone={() => setCelebrate(false)} />
            </span>
            <div className="fd-text">
              <b className="fd-big fd-good">✓ 烧录完成{snap.seconds !== null ? ` · ${snap.seconds} 秒` : ''}</b>
              <span>断电再上电，新程序就开始跑了。</span>
              <span className="fd-prep">{prep}</span>
            </div>
          </div>
        );
      case 'fail':
        return (
          <div className="fd-main">
            <span className="fd-art-host">
              <ChipArt progress={null} state="fail" />
            </span>
            <div className="fd-text">
              <b className={`fd-big ${snap.cancelled ? '' : 'fd-bad'}`}>{snap.cancelled ? '已取消烧录' : '这次烧录没有成功'}</b>
              <span>{snap.failText}</span>
              {!snap.cancelled && <span className="fd-prep">{prep}</span>}
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return createPortal(
    <div
      className={`flash-dock fd-${snap.state}`}
      data-cancelled={snap.cancelled ? 'true' : undefined}
      role="status"
      aria-live="polite"
      style={{ position: 'fixed', top: pos?.top ?? 64, right: pos?.right ?? 8 }}
    >
      <div className="fd-head">
        <span className="fd-title">烧录舱</span>
        {snap.port && (
          <span className="fd-port">
            {snap.port}
            <span className="fd-chipname">STC89C52RC</span>
          </span>
        )}
        <button type="button" className="fd-close" aria-label="关闭烧录舱" title="关闭" onClick={closeDock}>
          ×
        </button>
      </div>
      {body()}
      <FlashSteps current={snap.step} />
      <div className="fd-foot">
        {snap.state !== 'done' && snap.state !== 'fail' && (
          <button type="button" className="fd-cancel" onClick={cancelDock}>
            {cancelLabel}
          </button>
        )}
        {snap.state === 'confirm' && (
          <button type="button" className="fd-retry" onClick={usePortAnyway}>
            还是要试试
          </button>
        )}
        {snap.state === 'fail' && (
          <button type="button" className="fd-retry" onClick={retryDock}>
            再试一次
          </button>
        )}
        {log && (
          <button type="button" className="fd-more" aria-expanded={showLog} onClick={() => setShowLog((v) => !v)}>
            {showLog ? '收起详情' : '查看详情'}
          </button>
        )}
        <button type="button" className="fd-history" onClick={() => appStore.set({ bottomTab: 'flash' })}>
          烧录记录
        </button>
      </div>
      {showLog && (
        <pre className="fd-log" ref={logRef}>
          {log}
        </pre>
      )}
    </div>,
    document.body,
  );
}
