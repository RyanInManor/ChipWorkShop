/** 主会话（2026-12-19）：弹层窗的 × 不被右上角窗口按钮区盖住（app/src/components/dodgeWindowButtons.ts）。
 *  框的数字都是改之前用无头浏览器量的（work/Q/smoke-dodge-red.log、wd-*.log）。 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { DODGE_GAP, WINDOW_BUTTON_ZONE, dodgeTopFor, hitsWindowButtons, type Box } from '../src/components/dodgeWindowButtons';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
/** 工作台顶栏的 .win-btns（900~1324 宽量的都一样） */
const ZONE_BENCH = box(938, 19, 145, 56);
/** 启动页右上的 .win-corner（260×84 的悬停区） */
const ZONE_LAUNCH = (vw: number) => box(vw - 260, 0, 260, 84);

const src = (rel: string) => readFileSync(fileURLToPath(new URL('../src/' + rel, import.meta.url)), 'utf8');

describe('hitsWindowButtons（窗的右上角伸没伸进按钮区）', () => {
  test('1100×700 工作台的帮助窗：× 被窗口按钮压住，要让', () => {
    expect(hitsWindowButtons(ZONE_BENCH, box(28, 28, 1044, 644))).toBe(true);
  });
  test('1100×700 启动页的更新说明窗：要让；让到按钮区下面就不碰了', () => {
    expect(hitsWindowButtons(ZONE_LAUNCH(1100), box(33, 42, 1034, 616))).toBe(true);
    expect(hitsWindowButtons(ZONE_LAUNCH(1100), box(33, 92, 1034, 596))).toBe(false);
  });
  test('1700×900 的资料速查（大面板）：宽度断点漏掉的那一档，要让', () => {
    expect(hitsWindowButtons(ZONE_LAUNCH(1700), box(50, 36, 1600, 828))).toBe(true);
  });
  test('1920×1080 的大面板：× 本身没压住，但窗顶离按钮区不到 8px，也让', () => {
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(160, 90, 1600, 900))).toBe(true);
  });
  test('1920×1080 的帮助窗、全局搜索（中面板）：居中、够不着按钮区，不让', () => {
    expect(hitsWindowButtons(ZONE_BENCH, box(420, 160, 1080, 760))).toBe(false);
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(600, 280, 720, 520))).toBe(false);
  });
  test('2560×1440 的大面板：左右都够不着，不让', () => {
    expect(hitsWindowButtons(ZONE_LAUNCH(2560), box(480, 270, 1600, 900))).toBe(false);
  });
  test('1366×768 的帮助窗：居中时右缘伸进按钮区 21px，要让', () => {
    expect(hitsWindowButtons(ZONE_BENCH, box(143, 4, 1080, 760))).toBe(true);
  });
  test('间距 8px 是分界：窗顶正好在按钮区下缘 + 8 不让，差一点就让；右缘同理', () => {
    expect(DODGE_GAP).toBe(8);
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(160, 92, 1600, 900))).toBe(false);
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(160, 91.9, 1600, 900))).toBe(true);
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(252, 36, 1416, 828))).toBe(false);
    expect(hitsWindowButtons(ZONE_LAUNCH(1920), box(252.1, 36, 1416, 828))).toBe(true);
  });
});

describe('dodgeTopFor（让到按钮区下面多少）', () => {
  test('工作台按钮区下缘 75 → 窗顶 83；启动页下缘 84 → 窗顶 92', () => {
    expect(dodgeTopFor(75)).toBe(83);
    expect(dodgeTopFor(84)).toBe(92);
  });
  test('小数往上取整（取下来就差不到 1px，又碰上了）', () => {
    expect(dodgeTopFor(74.4)).toBe(83);
    expect(dodgeTopFor(75.2)).toBe(84);
  });
});

describe('接线（两个弹层都走同一个量法，不再按宽度写断点）', () => {
  test('按钮区选择器：启动页的外框在前面，工作台是顶栏那一条', () => {
    expect(WINDOW_BUTTON_ZONE).toBe('.win-corner, .win-btns');
  });
  test('帮助中心：弹层挂了 ref、用了 useDodgeWindowButtons', () => {
    const app = src('App.tsx');
    expect(app).toContain("import { useDodgeWindowButtons } from './components/dodgeWindowButtons'");
    expect(app).toContain('useDodgeWindowButtons(overlayRef, open)');
    expect(app).toMatch(/className="help-overlay"\s+ref=\{overlayRef\}/);
  });
  test('功能面板：弹层挂了 ref、跟着面板用了 useDodgeWindowButtons', () => {
    const host = src('home/HomePanelHost.tsx');
    expect(host).toContain("import { useDodgeWindowButtons } from '../components/dodgeWindowButtons'");
    expect(host).toContain('useDodgeWindowButtons(layerRef, def)');
    expect(host).toMatch(/className="home-panel-layer" data-size=\{def\.size \?\? 'lg'\} ref=\{layerRef\}/);
  });
  test('样式：data-dodge 时窗顶落下来、面板高度扣掉让出来的那一截；旧的宽度断点删干净', () => {
    const styles = src('styles.css');
    expect(styles).toMatch(/\.help-overlay\[data-dodge='1'\]\s*\{\s*padding-top: var\(--dodge-top, 92px\);\s*\}/);
    expect(styles).not.toContain('min-width: 1325px');
    expect(styles).not.toContain('padding-right: 296px');
    const panel = src('home/homePanel.css');
    expect(panel).toMatch(/\.home-panel-layer\[data-dodge='1'\]\s*\{\s*padding-top: var\(--dodge-top, 92px\);\s*padding-bottom: 12px;\s*\}/);
    for (const sel of [
      ".home-panel-layer[data-dodge='1'] .home-panel-window",
      ".home-panel-layer[data-size='md'][data-dodge='1'] .home-panel-window",
      ".home-panel-layer[data-size='xl'][data-dodge='1'] .home-panel-window",
    ]) {
      const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "\\s*\\{\\s*height: min\\((\\d+)px, calc\\(100vh - var\\(--dodge-top, 92px\\) - 12px\\)\\);");
      expect(panel).toMatch(re);
    }
    expect(panel).not.toContain('min-width: 1325px');
    expect(panel).not.toContain('padding-right: 268px');
  });
});
