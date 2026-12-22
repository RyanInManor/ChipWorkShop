/**
 * 两份启动画面必须长得一模一样：窗口程序自己那份（desktop/SnccWindow.cs 的 SplashHtml()）和
 * 界面页面里的那份（app/index.html 里标记 @sncc-splash 的几段）。
 *
 * 背景（2026-12-17）：打开软件时先后出现三块启动画面，各长各样——窗口上一块居中大字、
 * 窗口程序自带的一张小网页、页面里又一份——零点三秒、一秒半各跳一回。
 * 作者：「你先整好这开关是否流畅」。现在统一成他挑的「极简光带」，页面里是正本，
 * C# 那份由 scripts\gen-splash-cs.mjs 生成；这个测试管着两处别走散。
 */
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../', import.meta.url);
const read = (rel: string): string => fs.readFileSync(new URL(rel, root), 'utf8');
const between = (src: string, a: string, b: string): string => {
  const i = src.indexOf(a);
  const j = src.indexOf(b, i + a.length);
  if (i < 0 || j < 0) throw new Error(`没找到标记：${a} … ${b}`);
  return src.slice(i + a.length, j);
};

/** 样式：空白压成一个空格，{} ; : , 两边的空白去掉；引号里的原样（字体名里有空格） */
const normCss = (s: string): string =>
  s
    .replace(/"[^"]*"|'[^']*'/g, (m) => m.replace(/\s+/g, '\u0000'))
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};:,])\s*/g, '$1')
    .replace(/\u0000/g, ' ')
    .trim();
/** 脚本：去掉行注释，引号外不留空白 */
const normJs = (s: string): string =>
  s
    .replace(/\/\/[^\n]*/g, '')
    .replace(/'[^']*'/g, (m) => m.replace(/\s+/g, '\u0000'))
    .replace(/\s+/g, '')
    .replace(/\u0000/g, ' ');
/** 结构：标签之间的空白去掉 */
const normHtml = (s: string): string => s.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();

/** 把 C# 里 SplashHtml() 的字符串字面量拼回一份 HTML（和浏览器拿到的一样） */
const splashHtmlFromCs = (cs: string): string => {
  const i = cs.indexOf('private static string SplashHtml()');
  if (i < 0) throw new Error('SnccWindow.cs 里没有 SplashHtml()');
  const j = cs.indexOf('\n        }', i);
  const body = cs.slice(i, j);
  return [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1')).join('');
};

const index = read('app/index.html');
const cs = read('desktop/SnccWindow.cs');

describe('两份启动画面一致（窗口程序 SplashHtml ⇄ 页面 index.html）', () => {
  const pageCss = between(index, '/* @sncc-splash:start */', '/* @sncc-splash:end */');
  const pageScript = between(index, '<!-- @sncc-splash-phase:start -->', '<!-- @sncc-splash-phase:end -->');
  const pageMarkup = between(index, '<!-- @sncc-splash:start -->', '<!-- @sncc-splash:end -->');
  const winHtml = splashHtmlFromCs(cs);

  it('页面里三段标记都在，而且内容不是空的', () => {
    expect(pageCss).toMatch(/#splash\s*\{/);
    expect(pageMarkup).toMatch(/<div id="splash"/);
    expect(pageScript).toMatch(/--sncc-t0/);
  });

  it('样式一字不差（深色底、名字、光带、小字、减少动态时的样子）', () => {
    const want = normCss(pageCss);
    expect(want.length).toBeGreaterThan(200);
    expect(normCss(winHtml)).toContain(want);
  });

  it('结构一字不差（名字、光带、「正在启动……」）', () => {
    const want = normHtml(pageMarkup);
    expect(want).toContain('芯工坊');
    expect(want).toContain('正在启动……');
    expect(normHtml(winHtml)).toContain(want);
  });

  it('对光带位置的那段脚本一字不差（两份的光带都按墙上时钟走，换文档不跳）', () => {
    const want = normJs(pageScript);
    expect(want).toContain('Date.now()%1300');
    expect(normJs(winHtml)).toContain(want);
  });

  it('光带扫一趟的时间和脚本里取模的数是同一个（都是 1.3 秒）', () => {
    expect(pageCss).toMatch(/animation:\s*sncc-sweep 1\.3s/);
    expect(pageScript).toContain('% 1300');
  });

  it('窗口那份只比页面多一样：中间那块淡入；页面那份管淡出（界面挂载后加 gone）', () => {
    expect(winHtml).toContain('sncc-fadein');
    expect(pageMarkup).not.toContain('sncc-fadein');
    expect(index).toMatch(/#splash\.gone\s*\{[^}]*opacity:\s*0/);
  });
});
