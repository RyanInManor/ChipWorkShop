/**
 * 音乐播放条，两种形态：
 * - variant="launch"：启动页右下角的大播放条（唱片 + 曲名 + 进度 + 控件），自带定位；
 * - variant="bar"：工作台顶栏里的紧凑条（播放 / 跑马灯曲名 / 2px 进度线 / 音量）。
 * 数据全部来自 engine 里的模块级单例，组件只是它的壳，卸载了音乐也不停。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { player, PLAY_MODES, PLAY_MODE_DESC, PLAY_MODE_NAMES, type PlayMode, type PlayerState } from './engine';
import { shownTitle } from './shownTitle';
import { notify } from '../store';
import './playerDock.css';

export type PlayerDockVariant = 'launch' | 'bar';

/* ───────── 图标：16px 线性，描边 1.6，圆头 ───────── */

function Glyph({ children }: { children: ReactNode }) {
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
      {children}
    </svg>
  );
}

function IconPlay() {
  return (
    <Glyph>
      <path d="M5.5 3.2 12.4 8l-6.9 4.8Z" />
    </Glyph>
  );
}

function IconPause() {
  return (
    <Glyph>
      <path d="M5.6 3.4v9.2M10.4 3.4v9.2" />
    </Glyph>
  );
}

function IconPrev() {
  return (
    <Glyph>
      <path d="M4.2 3.4v9.2" />
      <path d="M12.2 4 7.2 8l5 4Z" />
    </Glyph>
  );
}

function IconNext() {
  return (
    <Glyph>
      <path d="M11.8 3.4v9.2" />
      <path d="M3.8 4l5 4-5 4Z" />
    </Glyph>
  );
}

/** level：0 不画声波弧，0~0.5 一道，>0.5 两道 */
function IconVolume({ level }: { level: number }) {
  return (
    <Glyph>
      <path d="M2.6 6.3h2.1L8 3.6v8.8L4.7 9.7H2.6Z" />
      {level > 0 ? <path d="M10.3 5.7a3.3 3.3 0 0 1 0 4.6" /> : null}
      {level > 0.5 ? <path d="M12.5 3.8a5.8 5.8 0 0 1 0 8.4" /> : null}
    </Glyph>
  );
}

function IconMute() {
  return (
    <Glyph>
      <path d="M2.6 6.3h2.1L8 3.6v8.8L4.7 9.7H2.6Z" />
      <path d="m10.7 6.3 3.2 3.4M13.9 6.3l-3.2 3.4" />
    </Glyph>
  );
}

/** 正在播放表的图标（Q36 备选）：三行清单，最后一行短一点，像“下面还有内容” */
function IconList() {
  return (
    <Glyph>
      <path d="M2.8 4.4h10.4" />
      <path d="M2.8 8h10.4" />
      <path d="M2.8 11.6h6.2" />
    </Glyph>
  );
}

/** 播放方式的图标：默认 = 上下两条回头箭头（整张循环）；单曲循环 = 同一对箭头中间一个“1”；随机 = 交叉的两条线 */
function IconMode({ mode }: { mode: PlayMode }) {
  return (
    <Glyph>
      {mode === 'shuffle' ? (
        <>
          <path d="M2.4 4.6h2.5l6.2 6.8h2.5" />
          <path d="M11.6 9.4l2 2-2 2" />
          <path d="M2.4 11.4h2.5l1.7-1.9" />
          <path d="M9.4 6.5l1.7-1.9h2.5" />
          <path d="M11.6 2.6l2 2-2 2" />
        </>
      ) : (
        <>
          <path d="M3.2 9.8V11a1.8 1.8 0 0 0 1.8 1.8h6.6" />
          <path d="M9.8 14.4l1.8-1.6-1.8-1.6" />
          <path d="M12.8 6.2V5a1.8 1.8 0 0 0-1.8-1.8H4.4" />
          <path d="M6.2 1.6 4.4 3.2l1.8 1.6" />
          {mode === 'repeat' ? <path d="M7.3 7.2l1-.6v3.2" /> : null}
        </>
      )}
    </Glyph>
  );
}

/**
 * 播放方式：一个按钮轮着切 默认 → 单曲循环 → 随机（作者 12-16 晚选的样子）。
 * 图标跟着变，不在“默认”时亮成强调色；切完弹一条提示说出切到了什么。内置轻音乐（生成式）没有曲单，这颗按钮不亮。
 */
function ModeButton({ s, small }: { s: PlayerState; small?: boolean }) {
  const nextMode = PLAY_MODES[(PLAY_MODES.indexOf(s.mode) + 1) % PLAY_MODES.length];
  return (
    <button
      type="button"
      className={`pd-btn pd-mode pd-btn-ghost${small ? ' pd-btn-sm' : ''}${s.mode !== 'default' ? ' pd-on' : ''}`}
      onClick={() => {
        const m = player.cycleMode();
        notify('info', `播放方式：${PLAY_MODE_NAMES[m]}（${PLAY_MODE_DESC[m]}）`);
      }}
      disabled={s.virtual || s.tracks.length === 0}
      aria-label={`播放方式：${PLAY_MODE_NAMES[s.mode]}。点一下换成${PLAY_MODE_NAMES[nextMode]}`}
      title={`播放方式：${PLAY_MODE_NAMES[s.mode]}，${PLAY_MODE_DESC[s.mode]}。点一下换成「${PLAY_MODE_NAMES[nextMode]}」`}
    >
      <IconMode mode={s.mode} />
    </button>
  );
}

/* ───────── 小工具 ───────── */

/** 秒数 → m:ss；拿不到时长（0）显示 --:-- */
function fmt(t: number, allowZero = false): string {
  if (!Number.isFinite(t) || t < 0 || (t === 0 && !allowZero)) return '--:--';
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 可拖动的进度条；thin 是顶栏里那条 2px 细线（点击区域大一点） */
function Progress({ s, thin }: { s: PlayerState; thin?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const canDrag = s.tracks.length > 0 && s.duration > 0;
  const ratio = dragRatio ?? (s.duration > 0 ? Math.min(1, Math.max(0, s.time / s.duration)) : 0);

  const posOf = (e: ReactPointerEvent<HTMLDivElement>): number => {
    const el = ref.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
  };
  const endDrag = () => {
    draggingRef.current = false;
    setDragRatio(null);
  };

  return (
    <div
      ref={ref}
      className={`pd-track${thin ? ' pd-track-thin' : ''}`}
      onPointerDown={(e) => {
        if (!canDrag || draggingRef.current) return;
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragRatio(posOf(e));
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) setDragRatio(posOf(e));
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        const p = posOf(e);
        endDrag();
        player.seek(p * s.duration);
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      role="slider"
      aria-label="播放进度"
      aria-valuemin={0}
      aria-valuemax={Math.round(s.duration)}
      aria-valuenow={Math.round(s.time)}
    >
      <div className="pd-rail" />
      <div className="pd-fill" style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

/** 曲名跑马灯：放得下就静置，放不下才滚动；用户开了“减少动态效果”就只截断 */
function Marquee({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} className="pd-marquee" title={text}>
      {overflow ? (
        <span className="pd-marquee-inner">
          <span>{text}</span>
          <span aria-hidden="true">{text}</span>
        </span>
      ) : (
        text
      )}
    </span>
  );
}

function VolumeGlyph({ s }: { s: PlayerState }) {
  return s.muted || s.volume === 0 ? <IconMute /> : <IconVolume level={s.volume} />;
}

/**
 * Q40：「内置轻音乐」小入口——曲单是空的时候的备选，学生自己选，默认不开（作者定的「不要程序合成轻音乐」）。
 * 点一下开始放程序生成的轻音乐；再点一下停掉、回到安静。开了以后曲单还是空的话，下次打开也自动用它。
 * 不显眼：一颗小字按钮，只在「没有曲子（安静）」或「正在放内置轻音乐」时出现。
 */
function VirtualChip({ s, small }: { s: PlayerState; small?: boolean }) {
  const on = s.virtual;
  return (
    <button
      type="button"
      className={`pd-virt${on ? ' pd-virt-on' : ''}${small ? ' pd-virt-sm' : ''}`}
      onClick={() => player.setVirtualWanted(!on)}
      aria-label={on ? '不放内置轻音乐' : '放内置轻音乐'}
      aria-pressed={on}
      title={
        on
          ? '内置轻音乐在放。点一下停掉，播放条回到安静'
          : '现在没有曲子。点一下放程序生成的「内置轻音乐」。想听自己的歌，把 mp3 放进软件文件夹的 music-local 文件夹'
      }
    >
      {/* 「· 开」包在一个格里：启动页那条和最小的窗口里放不下这几个字，样式里把它藏起来，开着靠亮色看出来 */}
      内置轻音乐{on ? <span className="pd-virt-on-txt"> · 开</span> : null}
    </button>
  );
}

/* ───────── 启动页的播放条 ───────── */

function LaunchDock({ s }: { s: PlayerState }) {
  const hint = s.hint;
  const track = s.index >= 0 ? s.tracks[s.index] : null;
  const empty = s.tracks.length === 0;
  return (
    <div className={`pd-launch${s.playing ? ' pd-playing' : ''}${empty ? ' pd-empty' : ''}`}>
      <div className="pd-disc" aria-hidden="true">
        <i className="pd-disc-mark" />
        <i className="pd-disc-hole" />
      </div>
      <div className="pd-main">
        {/* 曲名那一行 */}
        <div className="pd-title-row">
          <div className="pd-title-col">
            {empty ? (
              <div className="pd-title pd-title-hint">{hint || '现在没有曲子可放。'}</div>
            ) : (
              <>
                <div className="pd-title" title={shownTitle(track)}>
                  {shownTitle(track)}
                </div>
                {s.blocked ? <div className="pd-blocked">点一下窗口任意处，音乐就接着放</div> : null}
              </>
            )}
          </div>
        </div>
        <div className="pd-progress-row">
          {s.virtual ? (
            // 内置轻音乐没有总长：只显示已经播了多久
            <span className="pd-time">{fmt(s.time, true)}</span>
          ) : (
            <>
              <Progress s={s} />
              <span className="pd-time">
                {fmt(s.time, true)} / {fmt(s.duration)}
              </span>
            </>
          )}
        </div>
        <div className="pd-ctl">
          <button
            type="button"
            className="pd-btn"
            onClick={player.prev}
            disabled={empty}
            aria-label="上一首"
            title="上一首"
          >
            <IconPrev />
          </button>
          <button
            type="button"
            className="pd-btn pd-btn-main"
            onClick={player.toggle}
            disabled={empty}
            aria-label={s.playing ? '暂停' : '播放'}
            title={s.playing ? '暂停' : '播放'}
          >
            {s.playing ? <IconPause /> : <IconPlay />}
          </button>
          <button
            type="button"
            className="pd-btn"
            onClick={player.next}
            disabled={empty}
            aria-label="下一首"
            title="下一首"
          >
            <IconNext />
          </button>
          <ModeButton s={s} />
          {(empty || s.virtual) && <VirtualChip s={s} />}
          <div className="pd-gap" />
          <button
            type="button"
            className="pd-btn pd-btn-ghost"
            onClick={player.toggleMute}
            disabled={empty}
            aria-label={s.muted ? '取消静音' : '静音'}
            title={s.muted ? '取消静音' : '静音'}
          >
            <VolumeGlyph s={s} />
          </button>
          <input
            className="pd-range"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={s.muted ? 0 : s.volume}
            onChange={(e) => player.setVolume(Number(e.target.value))}
            disabled={empty}
            aria-label="音量"
            title="音量"
          />
        </div>
      </div>
    </div>
  );
}

/* ───────── 顶栏里的紧凑条 ───────── */

function BarDock({ s }: { s: PlayerState }) {
  const empty = s.tracks.length === 0;
  const hint = s.hint;
  const track = s.index >= 0 ? s.tracks[s.index] : null;
  const [volOpen, setVolOpen] = useState(false);
  const volRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Q36 备选：正在播放表。本地存储 sncc.player.list.beta = "1" 才显示（默认不出现——等作者挑过
  // “长什么样”再决定要不要转正；键读不到 / 读坏了都当没开）
  const [listBeta] = useState(() => {
    try {
      return localStorage.getItem('sncc.player.list.beta') === '1';
    } catch {
      return false;
    }
  });
  const [listOpen, setListOpen] = useState(false);
  const listRef = useRef<HTMLButtonElement>(null);
  const listPopRef = useRef<HTMLDivElement>(null);
  // 音量弹层挂在 body 上，不挂在顶栏里面：顶栏是 overflow: hidden（窄窗口时把挤不下的东西裁掉），
  // 挂在里面的话弹层露在顶栏下面的部分全被裁掉，只看得见一条边（12-16 真窗口实测）。位置按音量按钮算。
  // 正在播放表弹层同款挂法（Q36），按它自己按钮的位置算
  const [popPos, setPopPos] = useState<{ top: number; right: number } | null>(null);
  const [listPos, setListPos] = useState<{ top: number; right: number } | null>(null);
  const placePop = () => {
    const r = volRef.current?.getBoundingClientRect();
    if (!r) return;
    setPopPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  };
  const placeList = () => {
    const r = listRef.current?.getBoundingClientRect();
    if (!r) return;
    setListPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  };

  // 点弹层外面 / 按 Esc 关掉开着的那个弹层；窗口大小变了弹层跟着按钮挪
  useEffect(() => {
    if (!volOpen && !listOpen) return undefined;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!volRef.current?.contains(t) && !popRef.current?.contains(t)) setVolOpen(false);
      if (!listRef.current?.contains(t) && !listPopRef.current?.contains(t)) setListOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setVolOpen(false);
        setListOpen(false);
      }
    };
    const onResize = () => {
      if (volOpen) placePop();
      if (listOpen) placeList();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [volOpen, listOpen]);

  return (
    // pd-bar-empty / pd-bar-virt：点不动的键不摆（playerDock.css）；宽度不分状态（styles.css 里 .pd-bar 一档 310px，窄窗口那档另算）
    <div className={`pd-bar${s.playing ? ' pd-playing' : ''}${empty ? ' pd-bar-empty' : ''}${s.virtual ? ' pd-bar-virt' : ''}`}>
      <button type="button" className="pd-btn pd-btn-sm pd-btn-ghost pd-prev" onClick={player.prev} disabled={empty} aria-label="上一首" title="上一首">
        <IconPrev />
      </button>
      <button
        type="button"
        className="pd-btn pd-btn-sm"
        onClick={player.toggle}
        disabled={empty}
        aria-label={s.playing ? '暂停' : '播放'}
        title={s.playing ? '暂停' : '播放'}
      >
        {s.playing ? <IconPause /> : <IconPlay />}
      </button>
      <button type="button" className="pd-btn pd-btn-sm pd-btn-ghost pd-next" onClick={player.next} disabled={empty} aria-label="下一首" title="下一首">
        <IconNext />
      </button>
      <ModeButton s={s} small />
      {(empty || s.virtual) && <VirtualChip s={s} small />}
      <div className="pd-bar-text">
        {empty ? (
          <span className="pd-bar-hint" title={hint}>
            {hint || '现在没有曲子可放。'}
          </span>
        ) : s.blocked ? (
          <span className="pd-bar-hint">点一下窗口任意处，音乐就接着放</span>
        ) : (
          <Marquee text={shownTitle(track)} />
        )}
      </div>
      <div className="pd-bar-vol" ref={volRef}>
        {listBeta ? (
          <button
            type="button"
            ref={listRef}
            className="pd-btn pd-btn-sm pd-btn-ghost"
            onClick={() => {
              if (!listOpen) {
                placeList();
              }
              setListOpen((v) => !v);
              setVolOpen(false);
            }}
            disabled={empty || s.virtual}
            aria-label="正在播放表"
            aria-expanded={listOpen}
            title="正在播放表：这张曲单里都有什么，点一首就切过去（试用功能）"
          >
            <IconList />
          </button>
        ) : null}
        <button
          type="button"
          className="pd-btn pd-btn-sm pd-btn-ghost"
          onClick={() => {
            if (!volOpen) {
              placePop();
            }
            setVolOpen((v) => !v);
            setListOpen(false);
          }}
          disabled={empty}
          aria-label="音量"
          aria-expanded={volOpen}
          title="音量"
        >
          <VolumeGlyph s={s} />
        </button>
        {volOpen && popPos
          ? createPortal(
              <div className="pd-volpop pd-volpop-float" ref={popRef} style={{ top: popPos.top, right: popPos.right }}>
                <input
                  className="pd-range pd-range-wide"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={s.muted ? 0 : s.volume}
                  onChange={(e) => player.setVolume(Number(e.target.value))}
                  aria-label="音量"
                />
                <span className="pd-volnum">{Math.round((s.muted ? 0 : s.volume) * 100)}%</span>
                <button type="button" className="pd-mini" onClick={() => player.setMuted(!s.muted)}>
                  {s.muted ? '取消静音' : '静音'}
                </button>
              </div>,
              document.body,
            )
          : null}
        {/* 正在播放表（Q36 备选）：曲名列表、当前曲高亮、点一首切过去。弹层同款挂 body，不占顶栏 */}
        {listOpen && listPos && !s.virtual
          ? createPortal(
              <div className="pd-listpop" ref={listPopRef} style={{ top: listPos.top, right: listPos.right }}>
                <div className="pd-listcap">正在播放表 · {s.tracks.length} 首</div>
                <div className="pd-list" role="listbox" aria-label="正在播放表">
                  {s.tracks.map((t, i) => (
                    <button
                      key={t.id}
                      type="button"
                      role="option"
                      aria-selected={i === s.index}
                      className={`pd-listrow${i === s.index ? ' pd-on' : ''}`}
                      onClick={() => {
                        player.playAt(i);
                        setListOpen(false);
                      }}
                      title={shownTitle(t)}
                    >
                      <span className="pd-listnum">{i + 1}</span>
                      <span className="pd-listname">{shownTitle(t)}</span>
                      {i === s.index ? <span className="pd-listnow">{s.playing ? '正在放' : '停在这首'}</span> : null}
                    </button>
                  ))}
                </div>
              </div>,
              document.body,
            )
          : null}
      </div>
      {/* 内置轻音乐没有总长，那条 2px 进度线就不摆了 */}
      {s.virtual ? null : (
        <div className="pd-thinwrap">
          <Progress s={s} thin />
        </div>
      )}
    </div>
  );
}

/* ───────── 对外 ───────── */

export function PlayerDock({ variant }: { variant: PlayerDockVariant }) {
  const s = useSyncExternalStore(player.subscribe, player.getSnapshot);
  // 引擎是单例，boot 重复调没用；在这里兜一层，保证播放条一挂上曲单就开始拉。
  // 自动放不放由引擎按设置「打开芯工坊就放音乐」自己决定（Q36：以前这里无条件起播，把设置盖住了）
  useEffect(() => {
    void player.boot();
  }, []);
  return variant === 'launch' ? <LaunchDock s={s} /> : <BarDock s={s} />;
}
