/**
 * Q37 守卫：浅色主题文字对比度 + 矮窗口布局修复（2026-12-18 晚视觉审计后修的一批，防回退）。
 * 背景：q08 只读审计量出浅色主题下语义色当文字看不清（1.9~4.4:1）、1100×640 底部面板占 38% 高
 * 把编辑器压得只剩 2.5 行、元件库缩略图 7px 小字互相压。这里把修法钉成断言（全是读源码的静态检查）：
 *  1. styles.css :root 的 -text 档在深色下必须等于原值（深色一个像素不许变）
 *  2. styles.css [data-theme="light"] 必须给 -text 档配深一档的浅色变体
 *  3. 「当文字用」的语义色一律引用 -text 档（各面板逐个点名）
 *  4. 矮窗口（max-height:700）给底部面板封顶；这条必须写在媒体查询里（大窗口不受影响）
 *  5. 缩略图渲染丢掉渲染后 <8px 的文字；单片机简图不再画叠字的三条小标注
 *  6. 资料速查搜索框撑满左栏（占位符放得下）
 *  7. 帮助正文列宽 56em（原来 72ch 只有 485px，右边 1/3 空白）
 *  8. 提示条浅色给白底深字变体；灭芯片提一档；等宽字体栈统一走 --font-mono
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(import.meta.url);
const APP = join(HERE, '..', '..');
const read = (...p: string[]) => readFileSync(join(APP, ...p), 'utf8');

const styles = read('src', 'styles.css');
const buzzer = read('src', 'games', 'buzzer', 'buzzer-song.css');
const reference = read('src', 'reference', 'reference.css');
const help = read('src', 'help', 'help.css');
const custombank = read('src', 'teacherkit', 'custombank.css');
const pet = read('src', 'pet', 'pet.css');
const daily = read('src', 'daily', 'daily.css');
const changelog = read('src', 'changelog', 'changelog.css');
const search = read('src', 'search', 'search.css');
const debugPanel = read('src', 'components', 'debugPanel.css');
const flashDock = read('src', 'components', 'flashDock.css');
const partsLibrary = read('src', 'components', 'PartsLibrary.tsx');

/** 取 styles.css 里某个块（从 `选择器 {` 到配对的 `}`）的正文 */
function cssBlock(src: string, selector: string): string {
  const at = src.indexOf(selector);
  expect(at, `styles.css 里要有 ${selector}`).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return '';
}

describe('Q37 F1 浅色语义色文字档', () => {
  it(':root 的 -text 档在深色下等于原值（深色一个像素不变）', () => {
    const rootBlock = cssBlock(styles, ':root {');
    expect(rootBlock).toContain('--warn-text: var(--warn);');
    expect(rootBlock).toContain('--ok-text: var(--ok);');
    expect(rootBlock).toContain('--danger-text: var(--danger);');
    expect(rootBlock).toContain('--accent-text: var(--accent);');
    expect(rootBlock).toContain('--dim-text: var(--dim);');
  });

  it('浅色块给 -text 档配了深一档的变体', () => {
    const lightBlock = cssBlock(styles, '[data-theme="light"] {');
    expect(lightBlock).toContain('--warn-text: #7a550d;');
    expect(lightBlock).toContain('--ok-text: #146039;');
    expect(lightBlock).toContain('--danger-text: #a81f24;');
    expect(lightBlock).toContain('--accent-text: color-mix(in srgb, var(--accent) 45%, #000);');
    expect(lightBlock).toContain('--dim-text: #4a525c;');
  });

  it('蜂鸣器警告行引用 --warn-text（浅色 2.06 → 6.48）', () => {
    const block = cssBlock(buzzer, '.bz-circuit-hint.bz-warn {');
    expect(block).toContain('var(--warn-text)');
    expect(block).not.toContain('var(--warn);');
  });

  it('资料速查「小窍门/注意」标签引用 -text 档（浅色 2.41 → 达标）', () => {
    expect(cssBlock(reference, '.ref-note.tip .ref-note-tag {')).toContain('var(--accent-text)');
    expect(cssBlock(reference, '.ref-note.warn .ref-note-tag {')).toContain('var(--warn-text)');
  });

  it('题库选中页签引用 --accent-text（浅色 2.70 → 达标）', () => {
    expect(cssBlock(custombank, '.cb-tab.on {')).toContain('var(--accent-text)');
  });

  it('宠物成就次要文字引用 --dim-text；浅色锁定卡不再整卡减淡（浅色 2.8~3.6 → 达标）', () => {
    expect(cssBlock(pet, '.pet-achv-desc {')).toContain('var(--dim-text)');
    expect(cssBlock(pet, '.pet-achv-when {')).toContain('var(--dim-text)');
    expect(pet).toContain("[data-theme='light'] .pet-achv[data-locked='1'] {\n  opacity: 1;\n}");
  });

  it('今日速览次要文字引用 --dim-text（浅色 2.7~3.8 → 达标）；翻页行浅色不叠透明度', () => {
    expect(cssBlock(daily, '.dp-tab {')).toContain('var(--dim-text)');
    expect(cssBlock(daily, '.dp-news-m {')).toContain('var(--dim-text)');
    expect(cssBlock(daily, '.dp-tip-foot {')).toContain('var(--dim-text)');
    expect(cssBlock(daily, "[data-theme='light'] .dp-tip-foot {")).toContain('opacity: 1');
  });

  it('更新说明日期引用 --dim-text（浅色 4.34 → 达标）', () => {
    expect(cssBlock(changelog, '.cl-item-d {')).toContain('var(--dim-text)');
  });

  it('全局搜索次要文字和来源小牌引用 --dim-text（浅色 4.3 → 达标）', () => {
    expect(cssBlock(search, '.gs-sub {')).toContain('var(--dim-text)');
    expect(cssBlock(search, '.gs-tag {')).toContain('var(--dim-text)');
  });
});

describe('Q37 F2 矮窗口底部面板封顶', () => {
  it('封顶规则必须写在 max-height:700 的媒体查询里（1480×920 / 2560×1440 不受影响）', () => {
    const m = /@media \(max-height: 700px\) \{[\s\S]*?\n\}\n/.exec(styles);
    expect(m, 'styles.css 里要有 max-height:700 的媒体查询').toBeTruthy();
    expect(m![0]).toContain('.panel.bottom');
    expect(m![0]).toContain('max-height: 190px;');
    // 不许泄漏到媒体查询外面对 .panel.bottom 全局生效（大窗口会被误封顶）
    const outside = styles.replace(m![0], '');
    expect(/\.panel\.bottom\s*\{[^}]*max-height/.test(outside)).toBe(false);
  });
});

describe('Q37 F3 缩略图丢小字', () => {
  it('缩略图渲染走 stripTinyText（渲染后 <8px 的文字不画）', () => {
    expect(partsLibrary).toContain('function stripTinyText');
    expect(partsLibrary).toContain('stripTinyText(boostStrokes(def.svg(inst), scale), scale)');
  });

  it('单片机简图不再画叠字的三条小标注（实物尺寸 / 副标题 / 电源）', () => {
    expect(partsLibrary).not.toContain('实物 140 × 400');
    expect(partsLibrary).not.toContain('51 单片机 · 38 个引脚');
    expect(partsLibrary).not.toContain('>电源</text>');
  });
});

describe('Q37 小改组', () => {
  it('F7 资料速查搜索框撑满左栏', () => {
    expect(reference).toMatch(/\.ref-search \.input \{\s*width: 100%;/);
  });

  it('F8 全局搜索 / 更新说明的行悬停底离窗边 14px', () => {
    expect(cssBlock(search, '.gs-list {')).toContain('padding: 4px 14px 10px;');
    expect(cssBlock(changelog, '.cl-list {')).toContain('padding: 10px 14px;');
  });

  it('F11 灭芯片字色比 --dim 亮一档（color-mix 混 --text）', () => {
    expect(cssBlock(debugPanel, '.chip {')).toContain('color: color-mix(in srgb, var(--text) 45%, var(--dim));');
  });

  it('F13 flashDock 等宽字体栈统一走 --font-mono', () => {
    expect(flashDock).not.toContain('font-family: ui-monospace');
    expect(flashDock).toContain('font-family: var(--font-mono);');
  });

  it('F15 提示条浅色给白底深字变体', () => {
    const block = cssBlock(styles, "[data-theme='light'] .notice {");
    expect(block).toContain('background: #ffffff;');
    expect(block).toContain('color: #1d2126;');
  });

  it('F17 帮助正文列不再用 72ch（5 处都改成 56em）', () => {
    expect(help).not.toContain('max-width: 72ch;');
    expect(help.match(/max-width: 56em;/g)?.length).toBe(5);
  });

  it('F18 蜂鸣器卷帘区自己裁、矮窗口格子压矮（根部不再滚出滚动条）', () => {
    expect(cssBlock(buzzer, '.bz-roll {')).toContain('overflow: hidden;');
    const m = /@media \(max-height: 700px\) \{[\s\S]*?\n\}/.exec(buzzer);
    expect(m, 'buzzer-song.css 里要有矮窗口媒体查询').toBeTruthy();
    expect(m![0]).toContain('--bz-cell-h: 20px;');
  });

  it('F6 芯片养成「完成」按钮的底距 ≥8px（面板行距 10 + 脚注上留白 8）', () => {
    expect(cssBlock(pet, '.pet-panel {')).toContain('gap: 10px;');
    expect(cssBlock(pet, '.pet-panel-foot {')).toContain('padding-top: 8px;');
  });

  it('F14 试听高亮列 / 帮助关闭按钮浅色有主题内变体', () => {
    expect(buzzer).toContain("[data-theme='light'] .bz-cell.bz-play");
    expect(styles).toContain("[data-theme='light'] .help-close:hover");
  });
});

describe('Q62 深色主题红胶囊的文字对比度（0.4.5，2026-12-20）', () => {
  // 在真界面上量的：深色主题里编译状态「N 个错误」胶囊，文字 #e5484d 对胶囊底（截图采样 rgb(50,40,38)）只有 3.7:1，不到 4.5:1。
  // 修法：只在深色主题下把这个胶囊的文字往白混一点。浅色主题有自己的实色浅红片（5.5:1），不走这条。
  const editor = read('src', 'components', 'editor.css');
  /** 深色下胶囊底的实测值（1920×1080、12-20 当天的风景）。面板是透景玻璃，换风景会有小幅浮动，所以下面留了余量 */
  const PILL_BG = { r: 50, g: 40, b: 38 };
  const DANGER = { r: 229, g: 72, b: 77 }; // styles.css :root 的 --danger
  const lum = (c: { r: number; g: number; b: number }) => {
    const f = (v: number) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (fg: { r: number; g: number; b: number }, bg: { r: number; g: number; b: number }) => {
    const a = lum(fg);
    const b = lum(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };

  it("深色主题给 .ed-pill.err 单独提亮文字（往白混），对胶囊底留出余量；浅色那条实色浅红片和原文字色不动", () => {
    expect(ratio(DANGER, PILL_BG)).toBeLessThan(4.5); // 先钉住「原来的确实不够」
    const block = cssBlock(editor, "[data-theme='dark'] .ed-pill.err {");
    const m = /color:\s*color-mix\(in srgb,\s*var\(--danger-text\)\s*(\d+)%,\s*white\)/.exec(block);
    expect(m, '深色主题下 .ed-pill.err 的文字要写成 color-mix(in srgb, var(--danger-text) N%, white)').not.toBeNull();
    const keep = Number(m![1]) / 100;
    const text = {
      r: Math.round(DANGER.r * keep + 255 * (1 - keep)),
      g: Math.round(DANGER.g * keep + 255 * (1 - keep)),
      b: Math.round(DANGER.b * keep + 255 * (1 - keep)),
    };
    expect(ratio(text, PILL_BG)).toBeGreaterThanOrEqual(5); // 线是 4.5，留 0.5 给风景浮动
    expect(cssBlock(editor, '.ed-pill.err {')).toContain('color: var(--danger-text);');
    expect(editor).toContain("[data-theme='light'] .ed-pill.err {");
  });
});
