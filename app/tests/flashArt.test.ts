/**
 * 烧录舱三件纯展示组件（flashArt）的渲染测试。纯 node 环境不渲染 DOM，
 * 用 react-dom/server 的 renderToStaticMarkup 转成字符串断言。
 *
 * 守的几条：
 * 1. 根类名 .chip-art .chip-art-<state>、.celebrate-burst、.fd-step + data-step/data-state 一个不少；
 * 2. 灌光高度和 progress 精确对应：0 / 0.6 / 1 三个值（0.6 就正好是内腔的 60%）；
 * 3. CelebrateBurst play=false 一个光点都不出；
 * 4. reduced-motion 的降级规则在 flashArt.css 里真的存在。
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ChipArt, CHIP_HOLE, CelebrateBurst, FlashSteps } from '../src/components/flashArt';
import type { ChipArtState } from '../src/components/flashArt';

const css = readFileSync(
  fileURLToPath(new URL('../src/components/flashArt/flashArt.css', import.meta.url)),
  'utf8',
);

const renderChip = (state: ChipArtState, progress: number | null = null) =>
  renderToStaticMarkup(createElement(ChipArt, { state, progress }));
const renderSteps = (current: number) => renderToStaticMarkup(createElement(FlashSteps, { current }));
const renderBurst = (play: boolean) => renderToStaticMarkup(createElement(CelebrateBurst, { play }));

/** 找灌光矩形（.chip-art-fill），属性顺序就是组件里写的 x y width height */
function fillRect(markup: string): { x: number; y: number; w: number; hh: number } | null {
  const m = markup.match(/<rect class="chip-art-fill" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/);
  return m ? { x: +m[1], y: +m[2], w: +m[3], hh: +m[4] } : null;
}

describe('ChipArt：根类名与图标齐全', () => {
  const states: ChipArtState[] = ['prep', 'noboard', 'wait', 'run', 'done', 'fail'];
  for (const s of states) {
    it(`state=${s}：根类名 .chip-art .chip-art-${s}`, () => {
      const m = renderChip(s);
      expect(m).toContain(`class="chip-art chip-art-${s}"`);
      expect(m).toContain('role="img"');
    });
  }

  it('本体像画布里那块：STC89C52RC 竖排小字、缺口、1 脚圆点、两侧引脚', () => {
    const m = renderChip('run', 0.5);
    expect(m).toContain('STC89C52RC');
    expect(m).toContain('chip-art-notch');
    expect(m).toContain('chip-art-dot1');
    expect(m.match(/class="chip-art-pin"/g)?.length).toBe(12); // 两侧各 6 根
  });

  it('同一棵树里多枚实例的 clipPath 编号不重复（useId 按树分配；分开两次 render 各自从 0 起算属正常）', () => {
    const both = renderToStaticMarkup(
      createElement(
        'g',
        null,
        createElement(ChipArt, { state: 'run', progress: 0.3 }),
        createElement(ChipArt, { state: 'run', progress: 0.6 }),
      ),
    );
    const ids = [...both.matchAll(/clipPath id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBe(2);
    expect(ids[0]).not.toBe('');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('辅助文案是给人看的中性说法，不含权利名词', () => {
    for (const s of states) {
      const m = renderChip(s);
      expect(m).not.toMatch(/OP|管理员|权限/);
    }
  });
});

describe('ChipArt：灌光高度与 progress 精确对应', () => {
  const HOLE = CHIP_HOLE;

  it('progress=0：不亮（高度 0，底边贴着内腔底）', () => {
    const r = fillRect(renderChip('run', 0));
    expect(r).not.toBeNull();
    expect(r!.hh).toBe(0);
    expect(r!.y).toBe(HOLE.y + HOLE.h);
    expect(r!.x).toBe(HOLE.x);
    expect(r!.w).toBe(HOLE.w);
  });

  it('progress=0.6：亮的部分正好是内腔的 60%', () => {
    const r = fillRect(renderChip('run', 0.6));
    expect(r).not.toBeNull();
    expect(Math.abs(r!.hh - HOLE.h * 0.6)).toBeLessThan(0.01);
    expect(Math.abs(r!.y + r!.hh - (HOLE.y + HOLE.h))).toBeLessThan(0.01); // 底边固定
    expect(Math.abs(r!.hh / HOLE.h - 0.6)).toBeLessThan(0.001);
  });

  it('progress=1：全亮', () => {
    const r = fillRect(renderChip('run', 1));
    expect(r).not.toBeNull();
    expect(r!.hh).toBe(HOLE.h);
    expect(r!.y).toBe(HOLE.y);
  });

  it('越界进度钳回 0~1，不溢出内腔', () => {
    expect(fillRect(renderChip('run', 1.4))!.hh).toBe(HOLE.h);
    expect(fillRect(renderChip('run', -0.3))!.hh).toBe(0);
  });

  it('run + progress=null（擦除等）：没有灌光，走流光 + 扫描线', () => {
    const m = renderChip('run', null);
    expect(fillRect(m)).toBeNull();
    expect(m).toContain('chip-art-flow');
    expect(m).toContain('chip-art-scan');
  });

  it('run + progress 有值：也有扫描线', () => {
    expect(renderChip('run', 0.6)).toContain('chip-art-scan');
  });

  it('非 run 状态给了 progress 也不灌光（done 例外走自己的全亮）', () => {
    expect(fillRect(renderChip('done', 0.5))).toBeNull();
    expect(fillRect(renderChip('wait', 0.5))).toBeNull();
  });
});

describe('ChipArt：各状态的专属元素', () => {
  it('prep：外圈弧线', () => {
    expect(renderChip('prep')).toContain('chip-art-orbit');
  });

  it('wait：琥珀光晕 + 插头⇄闪电小图标', () => {
    const m = renderChip('wait');
    expect(m).toContain('chip-art-glow-wait');
    expect(m).toContain('chip-art-hint-bolt');
    expect(m).toContain('chip-art-hint-plug');
    expect(m).toContain('chip-art-hint-arrows');
  });

  it('noboard：虚线影子 + USB 插头，没有实心本体和竖排小字', () => {
    const m = renderChip('noboard');
    expect(m).toContain('chip-art-ghost');
    expect(m).toContain('chip-art-plugghost');
    expect(m).not.toContain('chip-art-chip');
    expect(m).not.toContain('STC89C52RC');
  });

  it('done：全亮绿 + 一次性闪光层', () => {
    const m = renderChip('done');
    expect(m).toContain('chip-art-donefill');
    expect(m).toContain('chip-art-flash');
    const r = m.match(/<rect class="chip-art-donefill" x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/);
    expect(r).not.toBeNull();
    expect(+r![1]).toBe(CHIP_HOLE.y);
    expect(+r![2]).toBe(CHIP_HOLE.h);
  });

  it('fail：暗红层', () => {
    expect(renderChip('fail')).toContain('chip-art-hurt');
  });

  it('非法 progress（NaN / Infinity）按没有进度处理', () => {
    expect(fillRect(renderToStaticMarkup(createElement(ChipArt, { state: 'run', progress: NaN })))).toBeNull();
    expect(
      fillRect(renderToStaticMarkup(createElement(ChipArt, { state: 'run', progress: Number.POSITIVE_INFINITY }))),
    ).toBeNull();
  });
});

describe('FlashSteps：五盏步骤灯', () => {
  const lamps = (m: string) => [...m.matchAll(/data-step="(\d+)" data-state="(past|now|todo)"/g)].map((x) => [x[1], x[2]]);

  it('五个灯、名字齐全、类名对', () => {
    const m = renderSteps(-1);
    for (const label of ['连上', '上电', '擦除', '写入', '完成']) expect(m).toContain(label);
    expect(m.match(/class="fd-step"/g)?.length).toBe(5);
    expect(m).toContain('class="fd-steps"');
  });

  it('current=-1：全部还没到（todo）', () => {
    expect(lamps(renderSteps(-1))).toEqual([
      ['0', 'todo'],
      ['1', 'todo'],
      ['2', 'todo'],
      ['3', 'todo'],
      ['4', 'todo'],
    ]);
  });

  it('current=2：前两盏过去（past）、第 3 盏现在（now）、后两盏 todo', () => {
    expect(lamps(renderSteps(2))).toEqual([
      ['0', 'past'],
      ['1', 'past'],
      ['2', 'now'],
      ['3', 'todo'],
      ['4', 'todo'],
    ]);
  });

  it('current=0 与 current=4 的边界', () => {
    expect(lamps(renderSteps(0))).toEqual([
      ['0', 'now'],
      ['1', 'todo'],
      ['2', 'todo'],
      ['3', 'todo'],
      ['4', 'todo'],
    ]);
    expect(lamps(renderSteps(4))).toEqual([
      ['0', 'past'],
      ['1', 'past'],
      ['2', 'past'],
      ['3', 'past'],
      ['4', 'now'],
    ]);
  });
});

describe('CelebrateBurst', () => {
  it('play=false：什么都不渲染', () => {
    expect(renderBurst(false)).toBe('');
  });

  it('play=true：根类名 + 12 颗光点 + 一颗节拍', () => {
    const m = renderBurst(true);
    expect(m).toContain('class="celebrate-burst"');
    expect(m.match(/class="cb-dot"/g)?.length).toBe(12);
    expect(m.match(/class="cb-clock"/g)?.length).toBe(1);
  });

  it('光点带角度 / 距离 / 尺寸变量，颜色只用强调色和暖白两种', () => {
    const m = renderBurst(true);
    expect(m).toContain('--a:');
    expect(m).toContain('--r:');
    expect(m).toContain('--s:');
    expect(m).toContain('var(--cb-warm)');
    expect(m).toContain('var(--accent)');
  });
});

describe('reduced-motion：降级规则在 css 里真实存在', () => {
  const rm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

  it('有 prefers-reduced-motion 块，且关掉全部循环动画', () => {
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(rm).toContain('animation: none');
    // 动的元素逐个点名：扫描线 / 流光 / 呼吸 / 弧线 / 闪电 / 插头 / 闪一下 / 光点 / 步骤灯光圈
    for (const cls of [
      '.chip-art-scan',
      '.chip-art-flow',
      '.chip-art-glow-wait',
      '.chip-art-orbit',
      '.chip-art-hint-bolt',
      '.chip-art-plugghost',
      '.chip-art-flash',
      '.cb-dot',
      ".fd-step[data-state='now'] .fd-dot",
    ]) {
      expect(rm).toContain(cls);
    }
  });

  it('庆祝在 reduced-motion 下是一次轻微的透明度闪动（cb-pulse），并且会结束（能回调 onDone）', () => {
    expect(rm).toContain('cb-pulse');
    expect(rm).toContain('.cb-clock');
    expect(css).toContain('@keyframes cb-pulse');
  });

  it('reduced-motion 下藏掉半途的光，但保留静态的清晰状态（琥珀光晕 / 插头可见）', () => {
    expect(rm).toContain('.chip-art-glow-wait');
    expect(rm).toContain('opacity: 0.36');
    expect(rm).toContain('.chip-art-plugghost');
  });
});
