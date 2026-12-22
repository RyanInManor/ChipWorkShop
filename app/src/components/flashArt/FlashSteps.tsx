/**
 * 烧录步骤灯：连上 / 上电 / 擦除 / 写入 / 完成。
 * current = 0~4 是当前进行到哪一步（-1 = 还没开始）；已过的实心、当前的带光圈、没到的空心。
 * 每个灯是 .fd-step，带 data-step="0".."4" 和 data-state="past|now|todo"（主会话要按这个查）。
 * 一行摆得下 380 CSS 像素宽的卡片（样式在 flashArt.css，不许换行）。
 */
import './flashArt.css';

const STEPS = ['连上', '上电', '擦除', '写入', '完成'] as const;

export function FlashSteps({ current }: { current: number }) {
  return (
    <div className="fd-steps" role="list" aria-label="烧录步骤">
      {STEPS.map((label, i) => {
        const st = current < 0 || i > current ? 'todo' : i === current ? 'now' : 'past';
        return (
          <div key={label} className="fd-step" role="listitem" data-step={i} data-state={st}>
            <span className="fd-dot" aria-hidden="true" />
            <span className="fd-label">{label}</span>
          </div>
        );
      })}
    </div>
  );
}
