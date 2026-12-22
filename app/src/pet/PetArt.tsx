/**
 * 芯片宠物「芯芯」的六个成长阶段，全部 SVG 手绘（原创，不引用任何外部图）。
 * 形象：一颗奶白色的小芯片——晶圆蛋里睡 → 破壳冒芽 → 圆身子 → 长腿会跑 → 引脚发光 → 头顶光环的芯灵。
 * 用料色不随主题换（和画布 mcu / 烧录舱 ChipArt 同一个思路：深灰金属引脚 + 奶白本体，深浅主题都压得住），
 * 发光、电路纹用 --accent（带兜底色），跟着界面强调色走。
 * 待机动画全在 CSS（pet.css）：呼吸、眨眼、蛋壳摇晃、小腿摆动、光环浮动；prefers-reduced-motion 全关。
 */
import type { CSSProperties } from 'react';
import { STAGES } from './rules';
import './pet.css';

const BODY_1 = '#f4f1e8';
const BODY_2 = '#e6e1d3';
const EDGE = '#7d7668';
const EYE = '#3b3f45';
const PIN = '#b6bcc4';
const PIN_EDGE = '#6d737c';

/** 电路纹：一小段走线 + 焊点，画在壳上 */
function Trace({ d, dot }: { d: string; dot: [number, number] }) {
  return (
    <g fill="none" className="pet-trace">
      <path d={d} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx={dot[0]} cy={dot[1]} r="1.8" className="pet-trace-dot" />
    </g>
  );
}

/** 圆眼睛（带高光）；stage 1 的蛋闭着眼不画这组 */
function Eyes({ cx, cy, gap = 9, r = 4.4 }: { cx: number; cy: number; gap?: number; r?: number }) {
  return (
    <g className="pet-anim-blink">
      <circle cx={cx - gap} cy={cy} r={r} fill={EYE} />
      <circle cx={cx + gap} cy={cy} r={r} fill={EYE} />
      <circle cx={cx - gap + 1.4} cy={cy - 1.4} r={1.3} fill="#fff" opacity="0.9" />
      <circle cx={cx + gap + 1.4} cy={cy - 1.4} r={1.3} fill="#fff" opacity="0.9" />
    </g>
  );
}

function Blush({ cx, cy, gap = 16 }: { cx: number; cy: number; gap?: number }) {
  return (
    <g fill="#ef8fa4" opacity="0.4">
      <ellipse cx={cx - gap} cy={cy} rx="3.4" ry="2.2" />
      <ellipse cx={cx + gap} cy={cy} rx="3.4" ry="2.2" />
    </g>
  );
}

/** 金属小引脚（竖直的小短棒 + 圆脚） */
function Leg({ x, y, lift = false, anim }: { x: number; y: number; lift?: boolean; anim?: string }) {
  return (
    <g className={anim} transform={lift ? `translate(${x} ${y - 2})` : `translate(${x} ${y})`}>
      <rect x="-2" y="0" width="4" height="9" rx="1.6" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
      <circle cx="0" cy="10.5" r="2.6" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
    </g>
  );
}

function Egg({ sleeping = true }: { sleeping?: boolean }) {
  return (
    <g className="pet-anim-sway">
      {/* 蛋壳 */}
      <rect x="36" y="26" width="48" height="66" rx="23" fill={`url(#pet-egg-g)`} stroke={EDGE} strokeWidth="1.6" />
      <ellipse cx="52" cy="40" rx="8" ry="5" fill="#fff" opacity="0.4" />
      {/* 壳上的电路纹 */}
      <Trace d="M46 62 h10 l6 -6 h8" dot={[72, 56]} />
      <Trace d="M44 76 h14" dot={[60, 76]} />
      {sleeping ? (
        <g fill="none" stroke={EYE} strokeWidth="1.8" strokeLinecap="round">
          <path d="M50 56 q3 3 6 0" />
          <path d="M64 56 q3 3 6 0" />
          <path d="M58 63 q2 2 4 0" />
        </g>
      ) : null}
      {sleeping ? <Blush cx={60} cy={62} gap={17} /> : null}
      <text x="60" y="88" textAnchor="middle" className="pet-art-hint">
        呼——呼——
      </text>
    </g>
  );
}

/** 破壳：下半个壳 + 歪戴的壳盖 + 头顶两根小引脚芽 */
function Sprout() {
  return (
    <g>
      {/* 头 */}
      <circle cx="60" cy="62" r="26" fill={`url(#pet-egg-g)`} stroke={EDGE} strokeWidth="1.6" />
      <Eyes cx={60} cy={58} gap={9.5} r={4.8} />
      <path d="M57 67 q3 3 6 0" fill="none" stroke={EYE} strokeWidth="1.6" strokeLinecap="round" />
      <Blush cx={60} cy={65} gap={17} />
      {/* 头顶两根小引脚芽 */}
      <g className="pet-anim-antenna">
        <rect x="50" y="28" width="4.5" height="12" rx="2" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
        <circle cx="52.2" cy="27" r="3" fill={`url(#pet-glow-g)`} className="pet-anim-glowpulse" />
      </g>
      <g className="pet-anim-antenna pet-anim-antenna-2">
        <rect x="65" y="30" width="4.5" height="10" rx="2" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
        <circle cx="67.2" cy="29" r="2.6" fill={`url(#pet-glow-g)`} className="pet-anim-glowpulse" />
      </g>
      {/* 破壳的蛋，坐底下 */}
      <path
        d="M32 74 q1 18 28 18 q27 0 28 -18 l-7 0 -6 5 -7 -5 -8 6 -7 -5 -6 5 -7 -6 z"
        fill={BODY_2}
        stroke={EDGE}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </g>
  );
}

/** 圆滚滚的芯片身子（3 级起共用），notch = 芯片顶上的缺口印 */
function ChipBody({ glowPins = false }: { glowPins?: boolean }) {
  return (
    <g>
      <rect x="34" y="30" width="52" height="56" rx="14" fill={`url(#pet-egg-g)`} stroke={EDGE} strokeWidth="1.6" />
      {/* 芯片缺口 */}
      <circle cx="60" cy="30" r="4" fill="none" stroke={EDGE} strokeWidth="1.4" />
      {/* 壳上的印字线 */}
      <g stroke={EDGE} strokeWidth="1.3" strokeLinecap="round" opacity="0.55">
        <path d="M42 38 h8" />
        <path d="M42 42 h5" />
      </g>
      <ellipse cx="50" cy="36" rx="7" ry="4" fill="#fff" opacity="0.35" />
      {/* 两侧小手（短引脚）；满级前是金属色，会发光的形态用强调色 */}
      <g className={glowPins ? 'pet-anim-glowpulse' : undefined}>
        <rect x="28" y="52" width="7" height="4.5" rx="2" fill={PIN} stroke={glowPins ? 'var(--accent, #2aa876)' : PIN_EDGE} strokeWidth="0.8" />
        <rect x="85" y="52" width="7" height="4.5" rx="2" fill={PIN} stroke={glowPins ? 'var(--accent, #2aa876)' : PIN_EDGE} strokeWidth="0.8" />
      </g>
    </g>
  );
}

function Sparkles({ points }: { points: Array<[number, number, number]> }) {
  return (
    <g fill="var(--accent, #2aa876)" className="pet-anim-glowpulse">
      {points.map(([x, y, s], i) => (
        <path
          key={i}
          d={`M${x} ${y - s} L${x + s * 0.35} ${y - s * 0.35} L${x + s} ${y} L${x + s * 0.35} ${y + s * 0.35} L${x} ${y + s} L${x - s * 0.35} ${y + s * 0.35} L${x - s} ${y} L${x - s * 0.35} ${y - s * 0.35} Z`}
          opacity={0.75}
        />
      ))}
    </g>
  );
}

export function PetArt({ stage, title }: { stage: number; title?: string }) {
  const s = Math.min(6, Math.max(1, Math.floor(stage)));
  const name = STAGES[s - 1].name;
  return (
    <svg
      viewBox="0 0 120 120"
      className="pet-art"
      role="img"
      aria-label={`芯片宠物：${name}`}
      style={{ overflow: 'visible' } as CSSProperties}
    >
      <defs>
        <linearGradient id="pet-egg-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={BODY_1} />
          <stop offset="1" stopColor={BODY_2} />
        </linearGradient>
        <radialGradient id="pet-glow-g">
          <stop offset="0" stopColor="var(--accent, #2aa876)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--accent, #2aa876)" stopOpacity="0.25" />
        </radialGradient>
      </defs>
      {/* 影子 */}
      <ellipse cx="60" cy="108" rx="26" ry="5" fill="#000" opacity="0.16" />

      {s === 1 && <Egg />}

      {s === 2 && <Sprout />}

      {s === 3 && (
        <g className="pet-anim-breath">
          <ChipBody />
          <Eyes cx={60} cy={56} gap={10} r={5} />
          <path d="M56 65 q4 4 8 0" fill="none" stroke={EYE} strokeWidth="1.6" strokeLinecap="round" />
          <Blush cx={60} cy={63} gap={18} />
        </g>
      )}

      {s === 4 && (
        <g>
          {/* 四条小短腿：两前两后，走路时前后摆 */}
          <g className="pet-anim-breath">
            <g transform="rotate(-4 60 60)">
              <ChipBody />
              <Eyes cx={60} cy={56} gap={10} r={5} />
              <path d="M56 65 q4 4 8 0" fill="none" stroke={EYE} strokeWidth="1.6" strokeLinecap="round" />
              <Blush cx={60} cy={63} gap={18} />
            </g>
          </g>
          <g className="pet-anim-feet-a">
            <Leg x={44} y={84} />
            <Leg x={76} y={84} lift />
          </g>
          <g className="pet-anim-feet-b">
            <Leg x={52} y={86} lift />
            <Leg x={68} y={86} />
          </g>
          {/* 跑过的小尘点 */}
          <g fill="var(--accent, #2aa876)" opacity="0.5">
            <circle cx="24" cy="102" r="1.6" />
            <circle cx="18" cy="106" r="1.2" />
          </g>
        </g>
      )}

      {s === 5 && (
        <g>
          <g className="pet-anim-breath">
            <g transform="rotate(-2 60 60)">
              <ChipBody glowPins />
              {/* 发光引脚：身下四个亮脚 */}
              <g className="pet-anim-glowpulse">
                <rect x="42" y="84" width="5" height="10" rx="2" fill="var(--accent, #2aa876)" opacity="0.85" />
                <rect x="53" y="86" width="5" height="9" rx="2" fill="var(--accent, #2aa876)" opacity="0.7" />
                <rect x="63" y="86" width="5" height="9" rx="2" fill="var(--accent, #2aa876)" opacity="0.7" />
                <rect x="74" y="84" width="5" height="10" rx="2" fill="var(--accent, #2aa876)" opacity="0.85" />
              </g>
              <Eyes cx={60} cy={56} gap={10} r={5} />
              <path d="M55 64 q5 5 10 0" fill="none" stroke={EYE} strokeWidth="1.6" strokeLinecap="round" />
              <Blush cx={60} cy={62} gap={18} />
              {/* 头顶小天线，顶上一颗会亮的珠 */}
              <g className="pet-anim-antenna">
                <rect x="58" y="14" width="4" height="14" rx="2" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
                <circle cx="60" cy="12" r="5" fill="url(#pet-glow-g)" className="pet-anim-glowpulse" />
                <circle cx="60" cy="12" r="2.2" fill="var(--accent, #2aa876)" />
              </g>
            </g>
          </g>
          <Sparkles points={[[26, 40, 3], [94, 34, 2.6]]} />
        </g>
      )}

      {s === 6 && (
        <g>
          {/* 光环 */}
          <g className="pet-anim-float">
            <ellipse cx="60" cy="16" rx="20" ry="6" fill="none" stroke="var(--accent, #2aa876)" strokeWidth="2.6" opacity="0.9" />
            <ellipse cx="60" cy="16" rx="20" ry="6" fill="none" stroke="var(--accent, #2aa876)" strokeWidth="5" opacity="0.18" />
          </g>
          <g className="pet-anim-breath">
            <ChipBody glowPins />
            <g className="pet-anim-glowpulse">
              <rect x="42" y="84" width="5" height="10" rx="2" fill="var(--accent, #2aa876)" opacity="0.85" />
              <rect x="53" y="86" width="5" height="9" rx="2" fill="var(--accent, #2aa876)" opacity="0.7" />
              <rect x="63" y="86" width="5" height="9" rx="2" fill="var(--accent, #2aa876)" opacity="0.7" />
              <rect x="74" y="84" width="5" height="10" rx="2" fill="var(--accent, #2aa876)" opacity="0.85" />
            </g>
            {/* 胸口的光 */}
            <circle cx="60" cy="70" r="7" fill="url(#pet-glow-g)" opacity="0.6" className="pet-anim-glowpulse" />
            <Eyes cx={60} cy={54} gap={10} r={5.2} />
            <path d="M54 63 q6 6 12 0" fill="none" stroke={EYE} strokeWidth="1.6" strokeLinecap="round" />
            <Blush cx={60} cy={61} gap={19} />
            <g className="pet-anim-antenna">
              <rect x="58" y="12" width="4" height="14" rx="2" fill={PIN} stroke={PIN_EDGE} strokeWidth="0.8" />
              <circle cx="60" cy="10" r="5" fill="url(#pet-glow-g)" className="pet-anim-glowpulse" />
              <circle cx="60" cy="10" r="2.2" fill="var(--accent, #2aa876)" />
            </g>
          </g>
          <Sparkles points={[[24, 44, 3.4], [96, 36, 2.8], [88, 92, 2.4]]} />
        </g>
      )}

      {title ? (
        <text x="60" y="118" textAnchor="middle" className="pet-art-caption">
          {title}
        </text>
      ) : null}
    </svg>
  );
}
