/**
 * frame（风景画框）主界面：左边约 58% 是一张圆角大「画框」里的今日风景，
 * 标题「芯工坊」、每日一景、标语、日期时间压在画的左下角；右边约 42% 是一条通高的深色玻璃栏——
 * 从上到下：开始（进入仿真平台 / 继续上次的实验 / 例程速开）→ 每日几卡（每日一题 / 今日一句 / 知识卡 / AI 资讯）
 * → 功能卡片两列网格（按组分段，HOME_PANELS 插座）→ 底部一行学习小数据，右下角是播放器的固定位置。
 *
 * 和原启动页保持一样的行为：Enter 进平台（焦点在控件上不抢）、右上角窗口按钮、小窗口时给全屏按钮、
 * 风景没到 / 加载失败给深色底 + 居中品牌字、时钟对整分、音乐播放器照常。
 * 数据全部从 props / 现成模块进；面板底色、描边、光晕都跟着今天的风景调色板走（frame/frame-color.ts）。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from 'react';
import type { LaunchPageProps } from '../LaunchPage';
import { sceneryCredit } from '../../sceneryCredit';
import { PlayerDock } from '../../player';
import { FullscreenButton } from '../../components/WindowButtons';
import { useScenePalette } from '../../home/palette';
import { learnStats, subscribeLearn } from '../../home/learnEvents';
import { frameTone, toneVars } from './frame/frame-color';
import { FrameQuiz } from './frame/frame-quiz';
import { FramePhilosophy, FrameTip, FrameNews } from './frame/frame-daily';
import { FramePanels } from './frame/frame-panels';
import { FrameExamples } from './frame/frame-examples';
import './LaunchFrame.css';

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

/* ───────── 底部学习小数据 ───────── */

function StatLine(): JSX.Element {
  const [stats, setStats] = useState(learnStats);
  useEffect(() => subscribeLearn(() => setStats(learnStats())), []);
  return (
    <p className="fr-stats">
      <span className="fr-stat">
        已做 <b>{stats.quizDone}</b> 题
      </span>
      <span className="fr-stat">
        连对 <b>{stats.streakDays}</b> 天
      </span>
      <span className="fr-stat">
        跑过 <b>{stats.examplesRun.length}</b> 个例程
      </span>
      {stats.flashOk > 0 ? (
        <span className="fr-stat">
          烧录成功 <b>{stats.flashOk}</b> 次
        </span>
      ) : null}
    </p>
  );
}

/* ───────── 组件 ───────── */

export default function LaunchFrame(props: LaunchPageProps): JSX.Element {
  const { scenery, onEnter, projectName, lastEditedAt, onResume, onOpenExample, windowButtons } = props;
  const [now, setNow] = useState(() => new Date());
  const [imgReady, setImgReady] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const palette = useScenePalette();

  // 时钟对整分：分钟一变马上翻字（跟原启动页同一个写法）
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

  // 挂载即算就绪：给启动耗时测量留一个明确的点（performance.getEntriesByName('fr-ready')）
  useEffect(() => {
    try {
      performance.mark('fr-ready');
    } catch {
      // 没有performance API的环境忽略
    }
  }, []);

  // 右栏整套颜色跟着今天的风景走；调色板没算出来时 frameTone 内部有兜底
  const toneStyle = useMemo(() => toneVars(frameTone(palette)) as CSSProperties, [palette]);

  const dateLabel = fmtDate(now);
  const showCenterBrand = !imgReady; // 还没取到 / 加载中 / 加载失败：画框位置给深色底 + 居中品牌字
  const showLoader = scenery != null && !imgReady && !imgFailed;

  return (
    <div className="fr" style={toneStyle} data-ready={imgReady || undefined}>
      {/* 右栏背后的图景回声：同一张图放大压暗糊掉，给玻璃当底（没有它右栏就是一块死灰） */}
      {scenery && !imgFailed ? (
        <div className="fr-echo" aria-hidden="true">
          <img src={scenery.url} alt="" decoding="async" draggable={false} />
          <span className="fr-echo-veil" />
        </div>
      ) : null}

      {/* 画框：圆角 28、离边 24，像一幅挂着的画 */}
      <section className={`fr-frame${imgReady ? ' is-ready' : ''}`}>
        {scenery && !imgFailed ? (
          <div className={`fr-frame-img${imgReady ? ' is-ready' : ''}`} aria-hidden="true">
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
        <div className="fr-frame-veil" aria-hidden="true" />

        <span className="fr-brand">芯工坊 SNCC</span>

        <div className={`fr-caption${imgReady ? '' : ' is-waiting'}`}>
          <h1 className="fr-title">芯工坊</h1>
          <p className="fr-sub">SNCC · 单片机仿真平台</p>

          {scenery ? (
            <p className="fr-scene">
              <span className="fr-scene-kicker">每日一景</span>
              <span className="fr-scene-title">{scenery.title}</span>
              {sceneryCredit(scenery) ? <span className="fr-scene-credit">· {sceneryCredit(scenery)}</span> : null}
              {scenery.link ? (
                <a className="fr-scene-link" href={scenery.link} target="_blank" rel="noopener noreferrer">
                  了解详情
                </a>
              ) : null}
            </p>
          ) : null}

          <p className="fr-slogan">仿真的目的在于贴近现实，同时认清世界依旧有美好</p>

          <p className="fr-clock">
            <span className="fr-time">{fmtTime(now)}</span>
            <span className="fr-date">{dateLabel}</span>
          </p>
        </div>

        {showCenterBrand ? (
          <div className="fr-center" aria-hidden="true">
            <span>芯工坊</span>
          </div>
        ) : null}
        {showLoader ? (
          <div className="fr-loader" aria-hidden="true">
            <i />
          </div>
        ) : null}
      </section>

      {/* 右栏：通高，深色玻璃 */}
      <aside className="fr-rail">
        <div className="fr-start">
          <button type="button" className="fr-enter" onClick={onEnter}>
            进入仿真平台
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="M2.8 8h10" />
              <path d="m9 4.2 3.8 3.8L9 11.8" />
            </svg>
          </button>
          <div className="fr-sub-row">
            {onResume ? (
              <button
                type="button"
                className="fr-resume"
                onClick={onResume}
                title={lastEditedAt ? `上次编辑：${fmtStamp(lastEditedAt)}` : undefined}
              >
                继续上次的实验{projectName ? `：${projectName}` : ''}
              </button>
            ) : null}
            {/* 小窗口时才有：带标题栏的小窗口里右上角是系统自己的按钮，「全屏」放在这里 */}
            <FullscreenButton className="fr-fullscreen" />
          </div>
          <FrameExamples onOpen={onOpenExample} />
        </div>

        <div className="fr-scroll">
          <FrameQuiz />
          <FramePhilosophy />
          <FrameTip />
          <FrameNews />
          <FramePanels />
        </div>

        <div className="fr-foot">
          <StatLine />
          {/* 播放器（PlayerDock，fixed 右下 约360×104）的固定位置：内容不往这里伸 */}
          <div className="fr-player-zone" aria-hidden="true" />
        </div>
      </aside>

      {/* 右上角窗口按钮（全屏时窗口没有标题栏）：浮在最上面，鼠标移过去才出现 */}
      {windowButtons}

      {/* 右下角播放条：自带 fixed 定位，卸载了音乐也不停 */}
      <PlayerDock variant="launch" />
    </div>
  );
}
