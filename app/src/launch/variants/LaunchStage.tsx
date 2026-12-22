/**
 * 「全景舞台」主界面（?launch=stage）：风景铺满全屏 + 左侧大标题区 + 右侧一条从上到下的玻璃栏
 * （每日一题 / 今日知识卡 / AI 资讯 / 学习小数据）+ 底部功能卡片架（例程在最前），右下角是播放条。
 * 标语放主标题下面，是作者的原话：「仿真的目的在于贴近现实，同时认清世界依旧有美好」。
 *
 * 行为照原来的启动页（../LaunchPage.tsx）：Enter 进平台（焦点在控件上、鼠标停在右栏 / 架子上时不抢）、
 * 右上角窗口按钮照摆、小窗口渲染「全屏」按钮、风景没到给深色底 + 中央品牌字、时钟对整分。
 * 面板底色从风景调色板取（useScenePalette），按 --scene-bright 控制玻璃的深浅：越亮的图玻璃越深，
 * 字才压得住（雪景也不发白）。样式都在 ./LaunchStage.css。
 */
import { useEffect, useState, type CSSProperties, type JSX } from 'react';
import type { SceneryInfo } from '@sncc/protocol';
import { sceneryCredit } from '../../sceneryCredit';
import { PlayerDock } from '../../player';
import { FullscreenButton } from '../../components/WindowButtons';
import { useApp } from '../../store';
import { useScenePalette, withAlpha } from '../../home/palette';
import { dailyPhilosophy } from '../../philosophy';
import { dailyTipIndex } from '../../daily/quiz';
import { TIPS, TIP_COUNT } from '../../daily/tips';
import { StageQuiz } from './stage/stage-quiz';
import { StageNews } from './stage/stage-news';
import { StageStats } from './stage/stage-stats';
import { StageShelf } from './stage/stage-shelf';
import { IconBulb } from './stage/stage-icons';
import type { LaunchPageProps } from '../LaunchPage';
import './LaunchStage.css';

/* ───────── 时间（照 LaunchPage 的写法） ───────── */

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

/* ───────── 小图标 ───────── */

function IconArrowRight() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.8 8h10" />
      <path d="m9 4.2 3.8 3.8L9 11.8" />
    </svg>
  );
}

/* ───────── 右栏第二格：今日知识卡 ───────── */

function TipCard() {
  const tipNo = dailyTipIndex(TIP_COUNT);
  const tip = TIPS[tipNo];
  return (
    <section className="stage-sec" aria-label="今日知识卡">
      <div className="stage-sec-name">今日知识卡</div>
      <div className="stage-tip">
        <span className="stage-tip-ic" aria-hidden="true">
          <IconBulb />
        </span>
        <div className="stage-tip-main">
          <div className="stage-tip-title">{tip.title}</div>
          <div className="stage-tip-detail">{tip.detail}</div>
          <div className="stage-tip-foot">
            第 {tipNo + 1} / {TIP_COUNT} 张 · 明天换一张
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────── 组件 ───────── */

export default function LaunchStage(props: LaunchPageProps): JSX.Element {
  const { scenery, onEnter, projectName, lastEditedAt, onResume, onOpenExample, windowButtons } = props;
  const [now, setNow] = useState(() => new Date());
  const [imgReady, setImgReady] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const pal = useScenePalette();
  const theme = useApp((s) => s.settings.theme);
  const quote = dailyPhilosophy();

  // 时钟对整分：分钟一变马上翻字（照 LaunchPage 的写法）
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

  // 换了图（跨天 / 重取）要重走「加载 → 淡入」
  const bgUrl = scenery?.url ?? '';
  useEffect(() => {
    setImgReady(false);
    setImgFailed(false);
  }, [bgUrl]);

  /* 玻璃深浅跟主题走：深色主题深玻璃，浅色主题浅玻璃（深字压浅玻璃，自己有近实的底，
     底下是雪原还是夜景都看得清——作者要的「字压得住」；今天雪景这种亮图在深色主题里
     玻璃会自动更深一档，免得面板跟着发白）。调色板还没算出来时按主题的兜底底色。 */
  const glass: 'dark' | 'light' = theme === 'light' ? 'light' : 'dark';

  // 玻璃底色：风景主色做的染色层 + 一层按亮度调深浅的底。样式表里留了同位置的兜底（--g-rail-bg）
  let sceneBg = '';
  if (pal) {
    const c0 = pal.colors[0] || '#2f4a44';
    const c1 = pal.colors[1] || c0;
    if (glass === 'light') {
      const tint = 0.36 - pal.brightness * 0.12; // 图越暗染色越重，浅玻璃不发灰
      sceneBg = `linear-gradient(180deg, ${withAlpha(c0, tint)}, ${withAlpha(c1, tint * 0.8)}), rgba(246, 245, 241, 0.8)`;
    } else {
      const b = pal.brightness;
      const tint = 0.3 - b * 0.14; // 图越亮染色越轻，免得玻璃发白
      sceneBg = `linear-gradient(180deg, ${withAlpha(c0, tint)}, ${withAlpha(c1, tint * 0.8)}), rgba(10, 12, 16, ${(0.62 + b * 0.24).toFixed(3)})`;
    }
  }

  const showLoader = scenery != null && !imgReady && !imgFailed;
  const credit = sceneryCredit(scenery);

  return (
    <div className="stage" data-glass={glass}>
      {/* 背景：加载完成才淡入；失败就不渲染，留深色底 */}
      {scenery && !imgFailed ? (
        <div className={`stage-bg${imgReady ? ' is-ready' : ''}`} aria-hidden="true">
          <img src={scenery.url} alt="" decoding="async" draggable={false} onLoad={() => setImgReady(true)} onError={() => setImgFailed(true)} />
        </div>
      ) : null}
      <div className="stage-veil" aria-hidden="true" />
      <div className="stage-scrim" aria-hidden="true" />
      <div className="stage-grain" aria-hidden="true" />

      <div className={`stage-center${imgReady ? ' is-hidden' : ''}`} aria-hidden="true">
        <span>芯工坊</span>
      </div>
      {showLoader ? (
        <div className="stage-loader" aria-hidden="true">
          <i />
        </div>
      ) : null}

      <header className="stage-top" style={{ '--i': 0 } as CSSProperties}>
        <span className="stage-brand">芯工坊 SNCC</span>
        {windowButtons}
      </header>

      <div className="stage-body">
        <main className="stage-hero" style={{ '--i': 0 } as CSSProperties}>
          <p className="stage-kicker">
            每日一景
            {scenery?.title ? <span className="stage-kicker-scene"> · {scenery.title}</span> : null}
            {credit ? <span className="stage-kicker-credit"> · {credit}</span> : null}
          </p>
          <h1 className="stage-title">芯工坊</h1>
          <p className="stage-tagline">仿真的目的在于贴近现实，同时认清世界依旧有美好</p>
          <figure className="stage-quote">
            <blockquote>{quote.text}</blockquote>
            {quote.from ? <figcaption>{quote.from}</figcaption> : null}
          </figure>
          <div className="stage-clock">
            <span className="stage-time">{fmtTime(now)}</span>
            <span className="stage-date">{fmtDate(now)}</span>
          </div>
          <div className="stage-actions">
            <button type="button" className="launch-enter" onClick={onEnter}>
              进入仿真平台
              <IconArrowRight />
            </button>
            {onResume ? (
              <button
                type="button"
                className="stage-resume"
                onClick={onResume}
                title={lastEditedAt ? `上次编辑：${fmtStamp(lastEditedAt)}` : undefined}
              >
                继续上次的实验{projectName ? `：${projectName}` : ''}
              </button>
            ) : null}
            {/* 小窗口时才有：带标题栏的小窗口里，右上角是系统自己的按钮，「全屏」放在这里 */}
            <FullscreenButton className="stage-fullscreen" />
          </div>
        </main>

        <aside className="stage-rail" style={{ '--i': 1, background: sceneBg || undefined } as CSSProperties}>
          <div className="stage-rail-scroll">
            <StageQuiz />
            <TipCard />
            <StageNews />
            <StageStats />
          </div>
        </aside>
      </div>

      <div className="stage-shelf-wrap" style={{ '--i': 2 } as CSSProperties}>
        <div className="stage-shelf-glass" style={{ background: sceneBg || undefined }}>
          <StageShelf onOpenExample={onOpenExample} />
        </div>
      </div>

      {/* 右下角播放条：自带 fixed 定位，卸载了音乐也不停 */}
      <PlayerDock variant="launch" />
    </div>
  );
}
