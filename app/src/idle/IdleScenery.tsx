/**
 * 待机风景：长时间不动（默认 5 分钟），淡入一幅全屏的风景 + 大时钟 + 每日一句；
 * 动一下鼠标或按任意键，400ms 淡出回到原来的界面——淡出的这 400 毫秒里操作一律拦着
 * （触发退出的那一下、还有紧跟其后的松手和 click 都不传给底下的界面，免得一回来就误点了一个按钮）。
 * 淡出定时器只在开始淡出时起一次，后来的事件不重来：以前鼠标一直在动就一直退不干净，
 * 那一层透明了却还拦着操作（12-20 作者报「待机回来就无法互动」，见 idleLogic 的 shouldStartFade）。
 * 音乐照常放，底层界面原样保留，这层只是盖在上面。
 *
 * 拆分：该不该进 / 等待时长 / 轮播图单在 idleLogic.ts（可测）；这里只管听事件、定时器和渲染。
 * 打开软件不能变慢：挂载时只挂事件监听和一个每秒一次的布尔巡检；图、包列表、时钟都是真要进了才取 / 才走。
 * 平时（没进待机）连 DOM 都不渲染，零开销。
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { appStore } from '../store';
import { getDockSnapshot, subscribeDock } from '../flashDock';
import { idleHeld, subscribeIdleHold } from '../home/shared';
import { presentOn, subscribePresent } from '../present/present';
import { useScenePalette, withAlpha } from '../home/palette';
import { dailyPhilosophy } from '../philosophy';
import { sceneryCredit } from '../sceneryCredit';
import {
  buildIdleImages,
  devIdleSeconds,
  idleMinutes,
  idleThresholdMs,
  isFlashBusy,
  movedPastJitter,
  mustLeaveIdle,
  nextImageIndex,
  shouldEnterIdle,
  shouldStartFade,
  type IdleGuards,
  type IdleImage,
  type IdlePhase,
  type Pt,
} from './idleLogic';
import './idle.css';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

/** 淡入 / 淡出时长（毫秒），idle.css 里是同一个数 */
const FADE_OUT_MS = 400;
/** 有多张图时每 25 秒交叉淡换一张 */
const ROTATE_MS = 25_000;
/** 该不该进的巡检间隔：只做几次布尔读，开销可以忽略；订阅（烧录舱 / 按住 / 对话框）负责更快的「立刻退出」 */
const CHECK_MS = 1000;

type Phase = IdlePhase;

/** 谁在听学生是不是还在动电脑 */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
/** 待机盖着的时候要拦下的操作（连 keyup / click 一起拦，免得松键、弹起那一下漏到界面上） */
const BLOCKED_EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'wheel', 'touchstart', 'touchend'] as const;

function fmtTime(d: Date): string {
  // 和启动页同一个写法：小时补零，「09:05」「23:05」一样宽，跳字时整行不抖
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtDate(d: Date): string {
  return `${d.getMonth() + 1}月${d.getDate()}日 · 星期${WEEK[d.getDay()]}`;
}

/** 把 #rrggbb 往深里掺（k = 留下原色的比例）：调色板里浅色的那张也拿来做深色玻璃，字才压得住 */
function mixDown(hexColor: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hexColor.trim());
  if (!m) return hexColor;
  const n = parseInt(m[1], 16);
  const ch = (v: number): number => Math.round(v * k);
  const r = ch((n >> 16) & 255) + 10;
  const g = ch((n >> 8) & 255) + 12;
  const b = ch(n & 255) + 16;
  return `#${[r, g, b].map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0')).join('')}`;
}

export function IdleScenery(): JSX.Element {
  const [phase, setPhase] = useState<Phase>('off');
  const [now, setNow] = useState(() => new Date());
  /** 轮播的图单（null = 这次还没取过；取过就留着，下次进来不重取） */
  const [images, setImages] = useState<IdleImage[] | null>(null);
  const [index, setIndex] = useState(0);
  /** 交叉淡换的两层：showA = 现在亮着的是 a 那层 */
  const [layers, setLayers] = useState<{ a: string; b: string; showA: boolean }>({ a: '', b: '', showA: true });
  /** 背景图 onload 了吗（没好之前整块背景是透明的，露出待机层自己的深底，不闪半张） */
  const [bgReady, setBgReady] = useState(false);
  const palette = useScenePalette();

  const phaseRef = useRef<Phase>('off');
  const lastActiveRef = useRef(Date.now());
  const anchorRef = useRef<Pt | null>(null);
  const imagesRef = useRef<IdleImage[] | null>(null);
  const indexRef = useRef(0);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const gotoPhase = (p: Phase): void => {
    phaseRef.current = p;
    setPhase(p);
  };

  /** 现在这几个「别进来」的条件（每次现查，都是几次布尔读） */
  const currentGuards = (): IdleGuards => {
    const st = appStore.get();
    return {
      held: idleHeld(),
      confirming: st.confirm != null,
      flashBusy: isFlashBusy(getDockSnapshot().state, st.flashJob),
      present: presentOn(), // 演示模式（上课投屏）开着不上待机，别打断上课
    };
  };

  /** 真要进了才取包列表，把内置风景包的图并进轮播（断网 / 服务没起就只有今天一张，照样能用） */
  const extendWithPack = async (): Promise<void> => {
    try {
      const r = await fetch('/api/scenery/pack');
      if (!r.ok) return;
      const j = (await r.json()) as { items?: unknown };
      setImages((prev) => {
        const merged = buildIdleImages(appStore.get().scenery, j.items);
        return merged.length > (prev?.length ?? 0) ? merged : prev;
      });
    } catch {
      // 取不到就只用今天这一张
    }
  };

  const enter = (): void => {
    if (phaseRef.current !== 'off') return;
    const first = imagesRef.current ?? buildIdleImages(appStore.get().scenery, null);
    imagesRef.current = first;
    setImages(first);
    indexRef.current = 0;
    setIndex(0);
    setLayers({ a: first[0]?.url ?? '', b: '', showA: true });
    setBgReady(false);
    setNow(new Date());
    void extendWithPack();
    // 先挂上（还是透明的），下一两帧再开始淡入，过渡才会真的走
    gotoPhase('pre');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (phaseRef.current === 'pre') gotoPhase('in');
      });
    });
  };

  /**
   * 退出。byUser = 这是学生的一次操作（时间也从这里重新起算）。
   * 淡出定时器只在这里起一次：已经在淡出的路上就不再重来，不然鼠标一直在动就一直退不干净。
   */
  const leave = (byUser: boolean): void => {
    if (!shouldStartFade(phaseRef.current)) return;
    if (byUser) lastActiveRef.current = Date.now();
    gotoPhase('out');
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = setTimeout(() => {
      fadeTimerRef.current = null;
      gotoPhase('off');
    }, FADE_OUT_MS);
  };

  /** 换下一张：先等那张图 onload（窗口被盖住时 decode 可能一直不回话，规矩 9），才把它放进暗层翻不透明度 */
  const rotateOnce = (): void => {
    const list = imagesRef.current ?? [];
    if (list.length <= 1 || phaseRef.current !== 'in') return;
    const next = nextImageIndex(indexRef.current, list.length);
    const target = list[next];
    const probe = new Image();
    probe.onload = () => {
      if (phaseRef.current !== 'in') return;
      setLayers((cur) => (cur.showA ? { a: cur.a, b: target.url, showA: false } : { a: target.url, b: cur.b, showA: true }));
      indexRef.current = next;
      setIndex(next);
    };
    probe.onerror = () => {
      // 坏图直接剔出图单，下一轮会换再下一张
      setImages((prev) => (prev ?? []).filter((it) => it.url !== target.url));
    };
    probe.src = target.url;
  };

  // 每次渲染刷新给定时器 / 订阅用的最新闭包
  const enterRef = useRef(enter);
  const leaveRef = useRef(leave);
  const rotateRef = useRef(rotateOnce);
  const guardsRef = useRef(currentGuards);
  enterRef.current = enter;
  leaveRef.current = leave;
  rotateRef.current = rotateOnce;
  guardsRef.current = currentGuards;

  // 卸载时把还没走完的淡出定时器收掉（组件被主会话摘掉时别再回头碰状态）
  useEffect(
    () => () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    },
    [],
  );

  // ── 平时：记最后一次操作 + 每秒巡检该不该进 ──
  useEffect(() => {
    const mark = (): void => {
      lastActiveRef.current = Date.now();
    };
    const onMove = (e: PointerEvent): void => {
      const r = movedPastJitter(anchorRef.current, e.clientX, e.clientY);
      anchorRef.current = r.anchor;
      if (r.active) mark();
    };
    const onVis = (): void => {
      // 最小化 / 被整个盖住时不计时：回来那一刻重新起算
      if (!document.hidden) lastActiveRef.current = Date.now();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    for (const t of ACTIVITY_EVENTS) window.addEventListener(t, mark, { passive: true });
    document.addEventListener('visibilitychange', onVis);

    const tick = setInterval(() => {
      if (document.hidden) return;
      const guards = guardsRef.current();
      if (phaseRef.current === 'off') {
        const sec = devIdleSeconds(location.search); // ?idleSec= 只给开发用，平时回 null
        const th = idleThresholdMs(idleMinutes(), sec);
        if (shouldEnterIdle(Date.now() - lastActiveRef.current, th, guards)) enterRef.current();
      } else if (mustLeaveIdle(guards)) {
        // 巡检兜底；订阅（下面那个 effect）负责更快地「立刻退出去」
        leaveRef.current(false);
      }
    }, CHECK_MS);
    return () => {
      clearInterval(tick);
      window.removeEventListener('pointermove', onMove);
      for (const t of ACTIVITY_EVENTS) window.removeEventListener(t, mark);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // ── 待机盖着的时候：拦下所有操作（那一下只用来退出）+ 出现不该进的情况立刻退出去 ──
  useEffect(() => {
    if (phase === 'off') return undefined;

    const onBlock = (e: Event): void => {
      // 挡在 window 的捕获阶段：底下的界面（React、Monaco、画布）一个监听都收不到
      e.stopImmediatePropagation();
      e.preventDefault();
      if (phaseRef.current !== 'off') leaveRef.current(true);
    };
    const onBlockMove = (e: PointerEvent): void => {
      e.stopImmediatePropagation();
      const r = movedPastJitter(anchorRef.current, e.clientX, e.clientY);
      anchorRef.current = r.anchor;
      if (r.active && phaseRef.current !== 'off') leaveRef.current(true);
    };

    window.addEventListener('pointermove', onBlockMove, { capture: true, passive: true });
    for (const t of BLOCKED_EVENTS) window.addEventListener(t, onBlock, { capture: true });

    const check = (): void => {
      if (phaseRef.current !== 'off' && mustLeaveIdle(guardsRef.current())) leaveRef.current(false);
    };
    const unsubs = [appStore.subscribe(check), subscribeDock(check), subscribeIdleHold(check), subscribePresent(check)];

    return () => {
      window.removeEventListener('pointermove', onBlockMove, { capture: true } as EventListenerOptions);
      for (const t of BLOCKED_EVENTS) window.removeEventListener(t, onBlock, { capture: true });
      for (const u of unsubs) u();
    };
  }, [phase === 'off']);

  // ── 待机盖着的时候：时钟对整分（分钟一变马上翻字），淡出路上就停 ──
  useEffect(() => {
    if (phase === 'off' || phase === 'out') return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tickTime = (): void => {
      setNow(new Date());
      const d = new Date();
      timer = setTimeout(tickTime, 60_000 - d.getSeconds() * 1000 - d.getMilliseconds() + 60);
    };
    tickTime();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [phase]);

  // ── 待机盖着的时候：有多张图就每 25 秒换一张（要减少动态时一张看到底） ──
  useEffect(() => {
    if (phase !== 'in') return undefined;
    if ((imagesRef.current?.length ?? 0) <= 1) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => rotateRef.current(), ROTATE_MS);
    return () => clearInterval(t);
  }, [phase, images]);

  if (phase === 'off') return null as unknown as JSX.Element;

  const line = dailyPhilosophy();
  const cur = images && images[index] ? images[index] : null;
  const credit = cur ? sceneryCredit(cur) : '';
  // 每日一句的玻璃底：跟风景调色板走，但先往深里掺一遍——雪原这类亮图上浅色玻璃会兜不住白字
  const philBase = palette ? mixDown(palette.colors[1] ?? palette.colors[0], 0.45) : '#161a21';
  const philBg = withAlpha(philBase, 0.52);
  const philBorder = withAlpha(palette ? palette.colors[0] : '#3a4250', 0.35);

  return createPortal(
    <div className="idle-layer" data-phase={phase}>
      <div className={`idle-bg${bgReady ? ' is-ready' : ''}`} aria-hidden="true">
        {/* 连一张图都没有（风景还没取到、包也没有）就不画 img：src 为空的 img 会被浏览器当成在要当前页面 */}
        {layers.a ? (
          <img
            className={layers.showA ? 'idle-on' : ''}
            src={layers.a}
            alt=""
            draggable={false}
            onLoad={() => setBgReady(true)}
          />
        ) : null}
        {layers.b ? <img className={!layers.showA ? 'idle-on' : ''} src={layers.b} alt="" draggable={false} /> : null}
      </div>
      <div className="idle-veil" aria-hidden="true" />
      <div className="idle-core">
        <div className="idle-clock">{fmtTime(now)}</div>
        <div className="idle-date">{fmtDate(now)}</div>
        <div className="idle-phil" style={{ background: philBg, borderColor: philBorder }}>
          {line.text}
        </div>
      </div>
      <div className="idle-foot" aria-hidden="true">
        <span className="idle-hint">动一下鼠标或按任意键回来</span>
        {cur ? <span className="idle-credit">{cur.title}{credit ? ` · ${credit}` : ''}</span> : null}
      </div>
    </div>,
    document.body,
  );
}
