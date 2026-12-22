/**
 * 小庆祝：play 变 true 时从中心放出 12 颗光点（强调色 + 暖白），向外散开并淡出，约 900ms；
 * 放完回调一次 onDone。play 为 false 时不渲染任何东西。
 *
 * 实现：光点动画全在 CSS（cb-fly，带每颗自己的 --a 角度 / --r 距离 / --s 尺寸变量），
 * 结束回调靠一颗隐形「节拍」元素（.cb-clock）的 animationend——不是 JS 定时器。
 * prefers-reduced-motion 下光点不出、节拍元素变成一次轻微的透明度闪动（cb-pulse，0.5s），
 * 照样回调 onDone。
 *
 * 摆法：宿主容器要有 position:relative（或 absolute/fixed），组件 absolute 铺满它、
 * 光点从它的中心放出；pointer-events:none，不挡点击。
 */
import { useCallback } from 'react';
import type { CSSProperties } from 'react';
import './flashArt.css';

interface DotSpec {
  angle: number;
  dist: number;
  size: number;
  warm: boolean;
  delay: number;
}

/** 12 颗光点：黄金角错开角度（散得均匀又不呆板），距离 / 大小 / 起跳时刻各有小差异 */
const DOTS: DotSpec[] = Array.from({ length: 12 }, (_, i) => ({
  angle: Math.round(((i * 137.508) % 360) * 10) / 10,
  dist: 30 + ((i * 7) % 25),
  size: r1(3 + ((i * 5) % 4) * 0.8),
  warm: i % 3 === 1,
  delay: (i % 5) * 16,
}));

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function CelebrateBurst({ play, onDone }: { play: boolean; onDone?: () => void }) {
  const handleClockEnd = useCallback(() => {
    onDone?.();
  }, [onDone]);

  if (!play) return null;

  return (
    <span className="celebrate-burst" aria-hidden="true">
      <span className="cb-clock" onAnimationEnd={handleClockEnd} />
      {DOTS.map((d, i) => (
        <span
          key={i}
          className="cb-dot"
          style={
            {
              '--a': `${d.angle}deg`,
              '--r': `${d.dist}px`,
              '--s': `${d.size}px`,
              '--dl': `${d.delay}ms`,
              '--d': '900ms',
              '--c': d.warm ? 'var(--cb-warm)' : 'var(--accent)',
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
