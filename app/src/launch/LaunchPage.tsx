/**
 * 启动页（全屏沉浸）：今日风景铺满整屏 + 左下标题区 + 今日速览容器 + 右下播放条。
 * 纯展示：数据全部从 props 进，点“进入仿真平台”回调 onEnter。
 * 键盘：Enter 直接进平台；焦点在按钮 / 链接 / 输入框上时不抢（让控件自己响应 Enter）。
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import type { SceneryInfo } from '@sncc/protocol';
import { sceneryCredit } from '../sceneryCredit';
import { PlayerDock } from '../player';
import { FullscreenButton } from '../components/WindowButtons';
import './launch.css';

export interface LaunchPageProps {
  /** 今日风景；null = 还没取到（整页给深色底 + 中央小品牌字） */
  scenery: SceneryInfo | null;
  /** 风景主色调 #rrggbb（空串 = 没算出来） */
  color: string;
  /** 点“进入仿真平台”按钮（界面不设快捷键，回车不再进工作台） */
  onEnter: () => void;
  /** 上次在做的实验名（有才显示“继续上次的实验”按钮的文字） */
  projectName?: string;
  /** 上次编辑时间（毫秒时间戳），用在继续按钮的悬停提示里 */
  lastEditedAt?: number;
  /** 继续上次的实验（进入工作台） */
  onResume?: () => void;
  /** 底部左侧的“今日速览”区域，主会话放 <DailyPanel />；本组件只给容器不管内容 */
  daily?: ReactNode;
  /** 打开一个例程直接进工作台（id 是 EXAMPLES 里的 id）。几套主界面共用的接口；原来的启动页用不上它 */
  onOpenExample?: (id: string) => void;
  /** 右上角的窗口按钮（全屏时窗口没有标题栏）：主会话放 <WindowButtons />；没有就什么都不占 */
  windowButtons?: ReactNode;
}

/* ───────── 时间 ───────── */

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function fmtDate(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日 · 星期${WEEK[d.getDay()]}`;
}

function fmtTime(d: Date): string {
  // 小时也补零：上午「09:05」和晚上「23:05」一样宽，时钟跳字时整行不抖
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtStamp(t: number): string {
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/* ───────── 图标：16px 线性，描边 1.6，圆头 ───────── */

function IconArrowRight() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M2.8 8h10" />
      <path d="m9 4.2 3.8 3.8L9 11.8" />
    </svg>
  );
}

/* ───────── 组件 ───────── */

export function LaunchPage(props: LaunchPageProps): JSX.Element {
  const { scenery, color, onEnter, projectName, lastEditedAt, onResume, daily, windowButtons } = props;
  const [now, setNow] = useState(() => new Date());
  const [imgReady, setImgReady] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const dailyRef = useRef<HTMLDivElement>(null);
  const [dailyH, setDailyH] = useState(0);
  const hasDaily = daily != null;

  // 右上角时钟：分钟级就够。对表对齐到整分——分钟一变马上翻字（以前 10 秒一跳，整分后最多要等 10 秒才变）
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

  // 换了图（跨天 / 重取）要重走“加载 → 淡入”
  const bgUrl = scenery?.url ?? '';
  useEffect(() => {
    setImgReady(false);
    setImgFailed(false);
  }, [bgUrl]);

  // 今日速览面板是别人给的组件、高度不归我定，实测出来再让标题区让位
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

  // 强调色由 App 统一算：从风景色校正后写在 <html> 的 --accent 上，启动页和工作台共用同一个，
  // 也跟着设置里“配色跟风景走”的开关走。这里只需要告诉样式“今日速览”实际有多高
  //（还没量到之前按面板的高度上限 272px 算，和 daily.css 里 .dp 的 max-height 是同一个数）。
  void color;
  const rootStyle = { '--launch-daily-h': `${dailyH || 272}px` } as CSSProperties;

  const dateLabel = fmtDate(now);
  const showCenterBrand = !imgReady; // 还没取到 / 加载中 / 加载失败，都给深色底 + 中央品牌字
  const showLoader = scenery != null && !imgReady && !imgFailed;

  return (
    <div className="launch" style={rootStyle} data-has-daily={hasDaily || undefined}>
      {/* 背景：加载完成才淡入；失败就不渲染，留深色底 */}
      {scenery && !imgFailed ? (
        <div className={`launch-bg${imgReady ? ' is-ready' : ''}`} aria-hidden="true">
          <img
            src={scenery.url}
            alt=""
            decoding="async"
            draggable={false}
            onLoad={() => setImgReady(true)}
            onError={() => setImgFailed(true)}
          />
        </div>
      ) : null}
      <div className="launch-veil" aria-hidden="true" />
      <div className="launch-grain" aria-hidden="true" />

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
            {sceneryCredit(scenery) ? (
              <span className="launch-scene-credit">· {sceneryCredit(scenery)}</span>
            ) : null}
            {scenery.link ? (
              <a
                className="launch-scene-link"
                href={scenery.link}
                target="_blank"
                rel="noopener noreferrer"
              >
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
            <button
              type="button"
              className="launch-resume"
              onClick={onResume}
              title={lastEditedAt ? `上次编辑：${fmtStamp(lastEditedAt)}` : undefined}
            >
              继续上次的实验{projectName ? `：${projectName}` : ''}
            </button>
          ) : null}
          {/* 小窗口时才有：带标题栏的小窗口里，右上角是系统自己的按钮，「全屏」放在这里 */}
          <FullscreenButton className="launch-fullscreen" />
        </div>
      </main>

      {hasDaily ? (
        <div className="launch-daily" ref={dailyRef} style={{ '--i': 3 } as CSSProperties}>
          {daily}
        </div>
      ) : null}

      {/* 右下角播放条：自带 fixed 定位，卸载了音乐也不停 */}
      <PlayerDock variant="launch" />
    </div>
  );
}
