#!/usr/bin/env node
/**
 * 把窗口程序的启动画面（desktop/SnccWindow.cs 的 SplashHtml()）按页面里的正本重新生成。
 *
 * 启动画面只有一副：app/index.html 里标记 @sncc-splash 的几段（样式、结构、对光带位置的小脚本）是正本；
 * 窗口程序在后台服务起来之前先显示自己那份，两份必须一字不差，切到正式页面时才看不出换过
 *（2026-12-17 以前两份各长各样，打开时文字跳一回）。app/tests/splashMatch.test.ts 管着两处别走散。
 *
 * 用法（工程根目录）：node scripts/gen-splash-cs.mjs
 *   1. 读 app/index.html，取出标记里的样式 / 结构 / 脚本，压成一行；
 *   2. 拼成 SplashHtml() 方法（比页面那份多一样：中间那块 .32 秒淡入）；
 *   3. 把 SnccWindow.cs 里「启动画面」那段换成它（按两个锚点定位，跑多少次结果都一样）。
 * 改启动画面的样子：先改 app/index.html，再跑这个，再跑 npx vitest run app/tests/splashMatch.test.ts。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const csPath = path.join(root, 'desktop', 'SnccWindow.cs');
const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');

const between = (src, a, b) => {
  const i = src.indexOf(a);
  const j = src.indexOf(b, i + a.length);
  if (i < 0 || j < 0) throw new Error('app/index.html 里找不到标记：' + a + ' … ' + b);
  return src.slice(i + a.length, j);
};
const cssRaw = between(html, '/* @sncc-splash:start */', '/* @sncc-splash:end */');
const scriptRaw = between(html, '<!-- @sncc-splash-phase:start -->', '<!-- @sncc-splash-phase:end -->')
  .replace(/<script>/, '')
  .replace(/<\/script>/, '')
  .replace(/^\s*\/\/.*$/m, '');
const markupRaw = between(html, '<!-- @sncc-splash:start -->', '<!-- @sncc-splash:end -->');

/** 样式：空白压成一个空格、{} ; : , 两边不留空白；引号里的原样（字体名里有空格） */
const minCss = (s) =>
  s
    .trim()
    .replace(/"[^"]*"|'[^']*'/g, (m) => m.replace(/ /g, '\u0000'))
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};:,])\s*/g, '$1')
    .replace(/\u0000/g, ' ');
/** 脚本：引号外不留空白 */
const minJs = (s) => s.replace(/'[^']*'/g, (m) => m.replace(/ /g, '\u0000')).replace(/\s+/g, '').replace(/\u0000/g, ' ');
/** 结构：标签之间的空白去掉 */
const minHtml = (s) => s.replace(/\r?\n\s*/g, '').trim();

/** 按规则边界切成不超过 96 字符的小段（每段都以分隔符结尾，拼回来和原串一字不差） */
const chunk = (s, sep) => {
  const pieces = s.split(sep);
  if (pieces[pieces.length - 1] === '') pieces.pop();
  const parts = [];
  let cur = '';
  for (const piece of pieces) {
    const add = piece + sep;
    if (cur.length + add.length > 96 && cur) {
      parts.push(cur);
      cur = '';
    }
    cur += add;
  }
  if (cur) parts.push(cur);
  return parts;
};
const lit = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

const css = minCss(cssRaw);
const js = minJs(scriptRaw);
const markup = minHtml(markupRaw);
const lines = [];
const push = (s) => lines.push('                ' + lit(s) + ' +');
push('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>芯工坊</title>');
push('<style>html,body{margin:0;height:100%;background:#101316}');
for (const c of chunk(css, '}')) push(c);
push('#splash .wrap{animation:sncc-fadein .32s ease both}@keyframes sncc-fadein{from{opacity:0}to{opacity:1}}</style>');
push('<script>' + js + '</script></head><body>');
for (const c of chunk(markup, '>')) push(c);
push('</body></html>');
lines[lines.length - 1] = lines[lines.length - 1].replace(/ \+$/, ';');

const region = [
  '        /** 启动画面：一张自带的小网页，不用等后台服务。深色底 + 名字 + 来回扫的细光带（作者 12-17 挑的「极简光带」）。',
  '            ★和 app/index.html 里标记 @sncc-splash 的那几段是同一副样子（样式、结构、对光带位置的那段脚本），',
  '            两处必须一致——app/tests/splashMatch.test.ts 会逐项比；这个方法由 scripts/gen-splash-cs.mjs 从 index.html 生成，',
  '            别手改：要换样子先改 index.html，再跑一遍那个脚本。两份一致，服务起来后从这张切到正式页面时',
  '            才看不出换过（以前这里和页面里的启动画面各长各样，零点三秒、一秒半各跳一回）。',
  '            这里只多一样：中间那块淡入（.32 秒）——上一瞬窗口上只有一块深色底和一行小字 */',
  '        private static string SplashHtml()',
  '        {',
  '            return',
  ...lines,
  '        }',
  '',
].join('\n');

const src = fs.readFileSync(csPath, 'utf8');
const nl = src.includes('\r\n') ? '\r\n' : '\n';
const a = '        /** 启动画面：一张自带的小网页';
const b = '        // ---------- 不开窗口的启动验证';
const i = src.indexOf(a);
const j = src.indexOf(b);
if (i < 0 || j < 0 || j < i) throw new Error('SnccWindow.cs 里找不到锚点（有人挪动过这两段注释？）：' + i + ' / ' + j);
const out = src.slice(0, i) + region.replace(/\n/g, nl) + nl + src.slice(j);
if (out === src) {
  console.log('SplashHtml() 已经是最新，没动');
} else {
  fs.writeFileSync(csPath, out, 'utf8');
  console.log(`SplashHtml() 已按 app/index.html 重新生成（样式 ${css.length} 字符、结构 ${markup.length} 字符、脚本 ${js.length} 字符）。接着跑：npx vitest run app/tests/splashMatch.test.ts，再 desktop\\build.ps1 -OutDir stage 重编`);
}
