/**
 * 芯片灌光动画（烧录舱卡片里的主角）：一块和电路画布同牌子的 DIP 单片机。
 * - run + progress 有值：芯片内腔从下往上「灌光」，高度 = progress（0.6 就正好亮 60%）；
 *   上面还有一条慢慢下扫的微光扫描线。
 * - run + progress 为 null（擦除这类还没到写入的）：一缕微光在内腔里来回流动。
 * - wait：琥珀光晕、整块轻轻呼吸，旁边「插头 ⇄ 闪电」小图标循环（断电→再上电）。
 * - noboard：虚线芯片影子 + USB 插头一闪一闪（把板子接上）。
 * - prep：芯片暗着，外圈细弧线慢转。
 * - done：全亮成绿，闪一下（一次性约 400ms）后保持柔和的绿。
 * - fail：暗红、轻微抖一下（一次性），不吓人。
 *
 * 纯展示组件：颜色全走 CSS 变量（用料色收成组件局部变量，和 packages/circuit 画布里
 * 那块 mcu 同源），动画全在 flashArt.css（SVG + CSS），不用 JS 定时器。
 * 卡片里建议显示 72~96 CSS 像素：SVG 是矢量的，4K 缩放下也清晰。
 */
import { useId } from 'react';
import './flashArt.css';

export type ChipArtState = 'prep' | 'noboard' | 'wait' | 'run' | 'done' | 'fail';

/** 芯片内腔（可以灌光的那块，viewBox 120×120 里的圆角矩形）。flashArt.test.ts 的灌光断言用它算账 */
export const CHIP_HOLE = { x: 41, y: 19, w: 38, h: 82 } as const;

/** 两侧各 6 根引脚的纵坐标（引脚高 5） */
const PIN_YS = [30, 42, 54, 66, 78, 90];

/** 属性里只留两位小数，渲染出来的标记才稳定（测试按字符串解析） */
const r2 = (v: number): number => Number(v.toFixed(2));

const ARIA: Record<ChipArtState, string> = {
  prep: '正在准备烧录',
  noboard: '等待把板子接上',
  wait: '请给板子断电，再重新上电',
  run: '正在把程序写进芯片',
  done: '烧录完成',
  fail: '烧录没有成功',
};

export function ChipArt({ progress, state }: { progress: number | null; state: 'prep' | 'noboard' | 'wait' | 'run' | 'done' | 'fail' }) {
  // 演示页同屏摆几十枚芯片，clipPath / 渐变的编号每份实例得不一样，useId 保证
  const uid = 'ca' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `${uid}-hole`;
  const flowId = `${uid}-flow`;
  const blurId = `${uid}-blur`;

  // 只有 run 且 progress 有值才灌光；没值（擦除这类）走「微光来回流动」。
  // 越界的进度钳回 0~1，别让光溢出内腔
  const p =
    state === 'run' && progress !== null && Number.isFinite(progress)
      ? Math.min(1, Math.max(0, progress))
      : null;
  const fillH = p === null ? 0 : r2(CHIP_HOLE.h * p);
  const fillY = r2(CHIP_HOLE.y + CHIP_HOLE.h - fillH);

  const showGlow = state === 'run' || state === 'wait' || state === 'done' || state === 'fail';

  return (
    <svg className={`chip-art chip-art-${state}`} viewBox="0 0 120 120" role="img" aria-label={ARIA[state]}>
      <defs>
        <clipPath id={clipId}>
          <rect x={CHIP_HOLE.x} y={CHIP_HOLE.y} width={CHIP_HOLE.w} height={CHIP_HOLE.h} rx="3" />
        </clipPath>
        <linearGradient id={flowId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0" />
          <stop offset="0.5" stopColor="var(--accent)" stopOpacity="0.75" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
        <filter id={blurId} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>

      {state === 'prep' && <circle className="chip-art-orbit" cx="60" cy="60" r="55" />}

      {showGlow && (
        <rect
          className={`chip-art-glow chip-art-glow-${state}`}
          x="34"
          y="12"
          width="52"
          height="96"
          rx="9"
          filter={`url(#${blurId})`}
        />
      )}

      <g className="chip-art-body-g">
        {state !== 'noboard' &&
          PIN_YS.map((y) => (
            <g key={y}>
              <rect className="chip-art-pin" x="26" y={y} width="12" height="5" rx="1.6" />
              <rect className="chip-art-pin" x="82" y={y} width="12" height="5" rx="1.6" />
            </g>
          ))}

        {/* noboard：整块芯片只剩虚线影子（本体、缺口、引脚都是虚线） */}
        {state === 'noboard' && (
          <g className="chip-art-ghost">
            <rect x="38" y="16" width="44" height="88" rx="4" />
            <path d="M54 16 A6 6 0 0 0 66 16 Z" />
            {PIN_YS.map((y) => (
              <g key={y}>
                <rect x="27" y={y + 0.5} width="10" height="4" rx="1.4" />
                <rect x="83" y={y + 0.5} width="10" height="4" rx="1.4" />
              </g>
            ))}
          </g>
        )}

        {state !== 'noboard' && (
          <g className="chip-art-solid">
            <rect className="chip-art-chip" x="38" y="16" width="44" height="88" rx="4" />
            <rect className="chip-art-sheen" x="38" y="16" width="44" height="10" rx="4" />
            <rect className="chip-art-shade" x="38" y="16" width="5" height="88" rx="2.5" />
            <rect className="chip-art-shade" x="77" y="16" width="5" height="88" rx="2.5" />
            <path className="chip-art-notch" d="M54 16 A6 6 0 0 0 66 16 Z" />
            <circle className="chip-art-dot1" cx="42.5" cy="21.5" r="2.2" />
          </g>
        )}

        {/* 内腔：灌光 / 流光 / 扫描线 / 完成闪 / 失败红，全部裁在内腔里，边界才干净 */}
        <g clipPath={`url(#${clipId})`}>
          {p !== null && (
            <rect className="chip-art-fill" x={CHIP_HOLE.x} y={fillY} width={CHIP_HOLE.w} height={fillH} />
          )}
          {state === 'run' && p === null && (
            <rect
              className="chip-art-flow"
              x={CHIP_HOLE.x - 18}
              y={CHIP_HOLE.y}
              width="18"
              height={CHIP_HOLE.h}
              fill={`url(#${flowId})`}
            />
          )}
          {state === 'run' && (
            <rect className="chip-art-scan" x={CHIP_HOLE.x} y={CHIP_HOLE.y} width={CHIP_HOLE.w} height="2.4" />
          )}
          {state === 'done' && (
            <>
              <rect className="chip-art-donefill" x={CHIP_HOLE.x} y={CHIP_HOLE.y} width={CHIP_HOLE.w} height={CHIP_HOLE.h} />
              <rect className="chip-art-flash" x={CHIP_HOLE.x} y={CHIP_HOLE.y} width={CHIP_HOLE.w} height={CHIP_HOLE.h} />
            </>
          )}
          {state === 'fail' && (
            <rect className="chip-art-hurt" x={CHIP_HOLE.x} y={CHIP_HOLE.y} width={CHIP_HOLE.w} height={CHIP_HOLE.h} />
          )}
        </g>

        {/* 本体上的竖排小字：和电路画布里那块一个牌子 */}
        {state !== 'noboard' && (
          <text className="chip-art-label" x="60" y="60" textAnchor="middle" transform="rotate(90 60 60)">
            STC89C52RC
          </text>
        )}
      </g>

      {/* wait：插头 ⇄ 闪电（拔出→再插上的循环），纯图标不带文字 */}
      {state === 'wait' && (
        <g className="chip-art-hint">
          <rect className="chip-art-hint-bg" x="81" y="1" width="38" height="15" rx="7.5" />
          <g className="chip-art-hint-plug">
            <rect x="84" y="4" width="8.5" height="7" rx="1.4" />
            <rect className="chip-art-hint-tongue" x="86.2" y="6.2" width="4.2" height="2.4" rx="0.8" />
            <path d="M81.5 7.5 h2.5" />
          </g>
          <g className="chip-art-hint-arrows">
            <path d="M96.5 5.4 h6 m0 0 l-2.2 -1.8 m2.2 1.8 l-2.2 1.8" />
            <path d="M102.5 11 h-6 m0 0 l2.2 -1.8 m-2.2 1.8 l2.2 1.8" />
          </g>
          <path className="chip-art-hint-bolt" d="M111.6 1.6 L106.2 8.4 h3 l-1.8 6 5.6 -7.2 h-3 l1.6 -5.6 Z" />
        </g>
      )}

      {/* noboard：USB 插头一闪一闪（把板子接上） */}
      {state === 'noboard' && (
        <g className="chip-art-plugghost">
          <rect x="43" y="52" width="34" height="13" rx="2.5" />
          <rect className="chip-art-plugghost-tongue" x="46.5" y="56.5" width="12" height="4" rx="1" />
          <path d="M77 58.5 h5" />
          <path d="M84 55 v7" />
        </g>
      )}
    </svg>
  );
}
