/**
 * A+ = 原来的启动页 A（全屏风景 + 左下标题区 + 今日速览 + 右下播放条）+ 几块「继续优化」的东西。
 * 骨架、文案、样式类和 A 一模一样（复用 launch.css 的 .launch-*），只是多了几个插槽给各块住：
 * 插座和规矩见 ../aplus/index.ts，插槽的位置和层级见 ./LaunchAPlus.css。
 * 预览：网址 ?launch=aplus&aplus=<编号>,<编号>（不写 aplus = 全开；none = 只有原来的 A）。
 *
 * 纯展示：数据全部从 props 进，点「进入仿真平台」回调 onEnter。
 * 键盘：Enter 直接进平台；焦点在按钮 / 链接 / 输入框上时不抢（和 A 一样）。
 */
import { Component, useEffect, useRef, useState, type CSSProperties, type JSX, type ReactNode } from 'react';
import type { SceneryInfo } from '@sncc/protocol';
import type { LaunchPageProps } from '../LaunchPage';
import { sceneryCredit } from '../../sceneryCredit';
import { PlayerDock } from '../../player';
import { FullscreenButton } from '../../components/WindowButtons';
import { APLUS_PIECES, aplusEnabled, aplusSelected, type APlusSlot } from '../aplus';
import '../launch.css';
import './LaunchAPlus.css';

/* ───────── 时间 ───────── */

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function fmtDate(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日 · 星期${WEEK[d.getDay()]}`;
}

function fmtTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtStamp(t: number): string {
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* ───────── 图标：16px 线性，描边 1.6，圆头 ───────── */

function IconArrowRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.8 8h10" />
      <path d="m9 4.2 3.8 3.8L9 11.8" />
    </svg>
  );
}

/** 一块出错只少这一块，整页照常（不引 App.tsx 的那个：那是主会话的地盘，这里只要「出错就不画」） */
class PieceBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/* ───────── 组件 ───────── */

export function LaunchAPlus(props: LaunchPageProps): JSX.Element {
  const { scenery, onEnter, projectName, lastEditedAt, onResume, daily, windowButtons } = props;
  const [now, setNow] = useState(() => new Date());
  const [imgReady, setImgReady] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [selected] = useState(aplusSelected);
  const dailyRef = useRef<HTMLDivElement>(null);
  const [dailyH, setDailyH] = useState(0);
  const hasDaily = daily != null;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = (): void => {
      setNow(new Date());
      const d = new Date();
      timer = setTimeout(tick, 60_000 - d.getSeconds() * 1000 - d.getMilliseconds() + 60);
    };
    tick();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, []);

  const bgUrl = scenery?.url ?? '';
  useEffect(() => {
    setImgReady(false);
    setImgFailed(false);
  }, [bgUrl]);

  useEffect(() => {
    if (!hasDaily) {
      setDailyH(0);
      return undefined;
    }
    const el = dailyRef.current;
    if (!el) return undefined;
    const measure = () => {
      const h = el.offsetHeight;
      setDailyH((prev) => (prev === h ? prev : h));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasDaily]);

  const rootStyle = { '--launch-daily-h': `${dailyH || 272}px` } as CSSProperties;

  const dateLabel = fmtDate(now);
  const showCenterBrand = !imgReady;
  const showLoader = scenery != null && !imgReady && !imgFailed;

  /** 某个插槽里开着的块，一块一个自己的插槽盒子（互不影响，谁都不接鼠标，除非块自己要） */
  const slot = (name: APlusSlot): JSX.Element[] =>
    APLUS_PIECES.filter((p) => p.slot === name && aplusEnabled(selected, p.id)).map((p) => (
      <PieceBoundary key={p.id} name={p.id}>
        <div className={`aplus-slot aplus-${name}`} data-piece={p.id}>
          <p.Component {...props} />
        </div>
      </PieceBoundary>
    ));

  return (
    <div className="launch aplus" style={rootStyle} data-has-daily={hasDaily || undefined}>
      {scenery && !imgFailed ? (
        <div className={`launch-bg${imgReady ? ' is-ready' : ''}`} aria-hidden="true">
          <img src={scenery.url} alt="" decoding="async" draggable={false} onLoad={() => setImgReady(true)} onError={() => setImgFailed(true)} />
        </div>
      ) : null}
      <div className="launch-veil" aria-hidden="true" />
      <div className="launch-grain" aria-hidden="true" />

      {slot('layer')}
      {slot('hero')}

      <div className={`launch-center${imgReady ? ' is-hidden' : ''}`} aria-hidden="true">
        <span>芯工坊</span>
      </div>
      {showLoader ? (
        <div className="launch-loader" aria-hidden="true">
          <i />
        </div>
      ) : null}

      <header className="launch-top" style={{ '--i': 1 } as CSSProperties}>
        <span className="launch-brand">芯工坊 SNCC</span>
        {slot('brand')}
        <div className="launch-clock">
          <span className="launch-time">{fmtTime(now)}</span>
          <span className="launch-date-sm">{dateLabel}</span>
        </div>
        {windowButtons}
      </header>

      <main className="launch-main" style={{ '--i': 2 } as CSSProperties}>
        <p className="launch-kicker">每日一景</p>
        <h1 className="launch-title">芯工坊</h1>
        <p className="launch-sub">SNCC · 单片机仿真平台</p>
        <p className="launch-tag">写代码、搭电路、烧进真板子，都在这一个软件里</p>

        {scenery ? (
          <p className="launch-scene">
            <span className="launch-scene-title">{scenery.title}</span>
            {sceneryCredit(scenery) ? <span className="launch-scene-credit">· {sceneryCredit(scenery)}</span> : null}
            {scenery.link ? (
              <a className="launch-scene-link" href={scenery.link} target="_blank" rel="noopener noreferrer">
                了解详情
              </a>
            ) : null}
          </p>
        ) : null}

        <div className="launch-actions">
          <button type="button" className="launch-enter" onClick={onEnter}>
            进入仿真平台
            <IconArrowRight />
          </button>
          {onResume ? (
            <button type="button" className="launch-resume" onClick={onResume} title={lastEditedAt ? `上次编辑：${fmtStamp(lastEditedAt)}` : undefined}>
              继续上次的实验{projectName ? `：${projectName}` : ''}
            </button>
          ) : null}
          <FullscreenButton className="launch-fullscreen" />
        </div>
      </main>

      {hasDaily ? (
        <div className="launch-daily" ref={dailyRef} style={{ '--i': 3 } as CSSProperties}>
          {daily}
        </div>
      ) : null}

      {slot('right')}
      {slot('foot')}

      <PlayerDock variant="launch" />
    </div>
  );
}

export default LaunchAPlus;
