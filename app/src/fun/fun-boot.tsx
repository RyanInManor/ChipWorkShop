/**
 * 趣味功能 · 开机自检
 *
 * 启动页右上角一条紧凑的自检清单，开机时逐行“打”出来（全程两秒左右）：
 *   编译器 · 就绪 / 烧录工具 · 就绪 / 串口 · 就绪 / 音乐 · N 首 / 今日风景 · 就绪
 * 每行就绪后补一个小对勾。数据全部来自现有的状态和本机服务接口：
 *   - 编译器 / 烧录工具：appStore.health（App.tsx 一进来就在取）
 *   - 今日风景：appStore.scenery（同上）
 *   - 串口 / 音乐：自己补两枪 /api/ports、/api/music（各只问一次）
 * 拿不到就停在「检查中…」，装上以后自动换成结果；一直拿不到（本机服务没起来）就落成「未就绪」，
 * 不报错、不挡任何事。整个过程不出声。
 *
 * 规矩：
 *   - 只在启动页出现（view === 'launch'），进工作台就收起来，不占一帧渲染。
 *   - 第二次回到启动页不再重演，直接显示结果（模块级 played 记号）。
 *   - prefers-reduced-motion：不打字，整个清单一次出现。
 *   - 走完以后清单压暗留在角落（悬停恢复）——全淡掉等于白演一遍；压暗的小清单不挡视线，
 *     也给启动页留一点“这台软件开机会检查自己”的痕迹。
 */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { appStore, useApp } from '../store';
import './fun-boot.css';

/** 一行的状态：pending = 还没查到（检查中…）；ok = 就绪；miss = 一直没查到 / 工具不在 */
type RowState = 'pending' | 'ok' | 'miss';

interface RowView {
  label: string;
  /** 就绪后要显示的话（ok 状态用）；pending 时显示「检查中…」 */
  note: string;
  state: RowState;
}

/** 数据一直不来就落「未就绪」的时限（比打字全程长，正常情况根本碰不到） */
const GIVE_UP_MS = 8000;
/** 每行开始打字的时间点（毫秒），共 5 行，总长两秒左右 */
const ROW_START = [0, 340, 680, 1020, 1360];
/** 每个字 32 毫秒 */
const CHAR_MS = 32;
/** 打完字到补对勾的间隔 */
const MARK_DELAY = 150;
const TOTAL_MS = ROW_START[ROW_START.length - 1] + 5 * CHAR_MS + MARK_DELAY + 200;

/** 本页面打开以来演过一遍没有（第二次进启动页只显示结果） */
let played = false;

async function fetchCount(url: string, pick: (d: unknown) => number): Promise<number | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return pick(await r.json());
  } catch {
    return null;
  }
}

/** 对勾 / 小圆点：ok 画对勾，miss 画一个橙色的小点 */
function Mark({ state }: { state: RowState }) {
  if (state === 'ok') {
    return (
      <svg className="fun-boot-mark" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.2 6.4 4.8 9 9.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (state === 'miss') {
    return (
      <svg className="fun-boot-mark fun-boot-mark-miss" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
        <circle cx="6" cy="6" r="2.6" fill="currentColor" />
      </svg>
    );
  }
  return (
    <span className="fun-boot-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function BootCard() {
  const view = useApp((s) => s.view);
  const health = useApp((s) => s.health);
  const scenery = useApp((s) => s.scenery);
  const [musicCount, setMusicCount] = useState<number | null>(null);
  const [portsOk, setPortsOk] = useState<boolean | null>(null);
  const [elapsed, setElapsed] = useState(() => (played ? Number.MAX_SAFE_INTEGER : 0));
  const [givenUp, setGivenUp] = useState(played);
  const startedAt = useRef(0);

  // 串口和曲单：装好以后各问一次本机服务，问不到就停在检查中（本机服务没起来时 App 自己会报错，这里不重复报）
  useEffect(() => {
    let dead = false;
    void fetchCount('/api/ports', (d) => ((d as { ports?: unknown[] }).ports ?? []).length).then((n) => {
      if (!dead) setPortsOk(n === null ? null : true);
    });
    void fetchCount('/api/music', (d) => ((d as { tracks?: unknown[] }).tracks ?? []).length).then((n) => {
      if (!dead) setMusicCount(n);
    });
    return () => {
      dead = true;
    };
  }, []);

  // 打字推进。prefers-reduced-motion：不打字，直接 whole 清单出现
  useEffect(() => {
    if (played) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      played = true;
      setElapsed(Number.MAX_SAFE_INTEGER);
      return undefined;
    }
    startedAt.current = performance.now();
    let raf = 0;
    const tick = () => {
      const t = performance.now() - startedAt.current;
      setElapsed(t);
      if (t < TOTAL_MS) raf = requestAnimationFrame(tick);
      else played = true;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // 数据一直不来就落「未就绪」（ played 过的老清单不用再等）
  useEffect(() => {
    if (givenUp) return undefined;
    const t = setTimeout(() => setGivenUp(true), GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [givenUp]);

  const revealed = (i: number): number => {
    if (elapsed >= Number.MAX_SAFE_INTEGER) return 100;
    const into = elapsed - ROW_START[i];
    return Math.max(0, Math.min(100, Math.floor((into / CHAR_MS) * 10) / 10));
  };
  const typingDone = elapsed >= TOTAL_MS;

  const rows: RowView[] = [
    {
      label: '编译器',
      note: health ? (health.sdcc.found ? '就绪' : '没找到') : '检查中…',
      state: health ? (health.sdcc.found ? 'ok' : 'miss') : givenUp ? 'miss' : 'pending',
    },
    {
      label: '烧录工具',
      note: health ? (health.stcgal.found ? '就绪' : '没找到') : '检查中…',
      state: health ? (health.stcgal.found ? 'ok' : 'miss') : givenUp ? 'miss' : 'pending',
    },
    {
      label: '串口',
      note: portsOk === null ? '检查中…' : '就绪',
      state: portsOk === null ? (givenUp ? 'miss' : 'pending') : 'ok',
    },
    {
      label: '音乐',
      note: musicCount === null ? '检查中…' : `${musicCount} 首`,
      state: musicCount === null ? (givenUp ? 'miss' : 'pending') : 'ok',
    },
    {
      label: '今日风景',
      note: scenery ? '就绪' : '检查中…',
      state: scenery ? 'ok' : givenUp ? 'miss' : 'pending',
    },
  ];

  // 不在启动页就什么都不画（容器留着，状态都在，回来接着用）
  if (view !== 'launch') return null;

  return (
    <div className={`fun-boot${typingDone ? ' fun-boot-done' : ''}`} aria-label="开机自检">
      <div className="fun-boot-title">开机自检</div>
      <ul className="fun-boot-list">
        {rows.map((row, i) => {
          const chars = revealed(i);
          const shown = row.label.slice(0, Math.ceil(chars));
          const labelDone = chars >= row.label.length;
          // 这一行还没轮到 / 还在打字：状态区先空着；打完字状态区淡入
          const showStatus = elapsed >= Number.MAX_SAFE_INTEGER || (labelDone && elapsed >= ROW_START[i] + row.label.length * CHAR_MS + MARK_DELAY);
          const markDone = showStatus && row.state !== 'pending';
          return (
            <li key={row.label} className={`fun-boot-row fun-boot-row-${i}${labelDone ? ' is-typed' : ''}`} style={{ opacity: chars > 0 ? 1 : 0 }}>
              <span className="fun-boot-label">
                {shown}
                {!labelDone && chars > 0 ? <span className="fun-boot-caret" /> : null}
              </span>
              {labelDone ? (
                <span className="fun-boot-note" style={{ opacity: showStatus ? 1 : 0 }}>
                  <span>{row.note}</span>
                  {markDone ? <Mark state={row.state} /> : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** install()：挂一个自己的 fixed 容器到 body 上，React 根画清单 */
export default function install(): void {
  const host = document.createElement('div');
  host.className = 'fun-boot-host';
  document.body.appendChild(host);
  createRoot(host).render(<BootCard />);
}
