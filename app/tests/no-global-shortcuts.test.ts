/**
 * 守卫：界面不许再有电路图以外的全局快捷键（作者 2026-12-17：「不要搞任何快捷键误触，电路图的快捷就可以」）。
 * 静态扫描 app/src 下全部 .ts / .tsx，发现下面任何一条就报红：
 *  1. 面板登记里的 hotkey 字段、matchHotkey 函数（原来 Ctrl+K / Ctrl+Shift+R 的挂法）
 *  2. F1 / F5 / F9 / F10 / F11 出现在会做动作的分支里。允许的例外（写死在这里，别处出现就红）：
 *     - App.tsx 里只 e.preventDefault() 的那几行（拦浏览器默认行为，不做动作）
 *     - fun-milestones.tsx 那句「只记一笔」的单行 `if (e.key === 'F10') fire('step');`
 *  3. app/src/launch/ 下面出现 e.key === 'Enter'（启动页按回车进工作台已停用，入口只有按钮）
 *  4. Ctrl+Shift+P 的两种原写法：'ctrl+shift+p' 字符串；shiftKey 搭配「key 和 'p' 比大小 / code 比 'KeyP'」
 * 把 F1 切换帮助那段加回 App.tsx 必然报红：分支里出现 showHelp / appStore.set 就算动作。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(import.meta.url);
const SRC = join(HERE, '..', '..', 'src');

type Finding = { file: string; line: number; why: string; text: string };

/** 递归收 src 下全部源码文件 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** App.tsx 的 F 键分支里不许出现的动作（出现 = 又把功能挂回按键上了） */
const ACTION_TOKENS = ['toggleFullscreen', 'showHelp', 'run(', 'build(', 'step(', 'toggleBreakpoint', 'requestSave', 'openHomePanel', 'appStore.set'];

function scanFile(path: string, rel: string): Finding[] {
  const src = readFileSync(path, 'utf8');
  const lines = src.split(/\r?\n/);
  const found: Finding[] = [];
  const inLaunch = rel.startsWith('launch\\') || rel.startsWith('launch/');
  const hasShiftKey = /shiftKey/.test(src);
  const push = (line: number, why: string): void => {
    found.push({ file: rel, line: line + 1, why, text: (lines[line] ?? '').trim() });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 1. hotkey 字段 / matchHotkey（函数定义和调用都算）
    if (/hotkey\??\s*:/.test(line)) push(i, '面板登记又有 hotkey 字段了');
    if (/matchHotkey\s*\(/.test(line)) push(i, 'matchHotkey 又回来了');

    // 2. F 键
    const m = line.match(/e\.key === '(F1|F5|F9|F10|F11)'/);
    if (m) {
      if (rel.includes('fun-milestones')) {
        // 只放行「只记一笔」的那一句原样（单行、只调 fire）
        if (!/^\s*if \(e\.key === 'F10'\) fire\('step'\);?\s*$/.test(line)) {
          push(i, 'fun-milestones 里 F10 的写法变了（超出「只记一笔」的放行范围）');
        }
      } else if (rel === 'App.tsx' || rel.endsWith('\\App.tsx') || rel.endsWith('/App.tsx')) {
        // App.tsx：从这一行往后取到第一个 return; 为止的分支体，出现动作词就红
        let body = '';
        for (let j = i; j < Math.min(i + 12, lines.length); j++) {
          body += lines[j] + '\n';
          if (j > i && /return;/.test(lines[j])) break;
        }
        const act = ACTION_TOKENS.find((t) => body.includes(t));
        if (act) push(i, `App.tsx 的 ${m[1]} 分支里又有动作了（${act}）`);
      } else {
        push(i, `${m[1]} 的按键判断出现在不该出现的地方`);
      }
    }

    // 3. 启动页按回车进工作台（原写法是 e.key !== 'Enter' 的早退判断，=== 和 !== 都算）
    if (inLaunch && /e\.key [!=]== 'Enter'/.test(line)) push(i, 'launch 下不许再听 Enter');

    // 4. Ctrl+Shift+P 的两种原写法
    if (/['"]ctrl\+shift\+p['"]/i.test(line)) push(i, 'Ctrl+Shift+P 字符串又出现了');
    if (hasShiftKey && /toLowerCase\(\)\s*[!=]==?\s*['"]p['"]|['"]KeyP['"]/.test(line)) {
      push(i, 'shiftKey + 「key 比 p / code 比 KeyP」的写法（原来的 Ctrl+Shift+P）');
    }
  }
  return found;
}

describe('守卫：电路图以外的全局快捷键不许再回来', () => {
  it('源码扫描（hotkey / F 键动作 / 启动页回车 / Ctrl+Shift+P）', () => {
    const files = walk(SRC);
    const findings = files.flatMap((p) => scanFile(p, p.slice(SRC.length + 1)));
    const msg = findings.map((f) => `${f.file}:${f.line}  ${f.why}\n    ${f.text}`).join('\n');
    expect(findings, msg || '（没有发现）').toEqual([]);
  });
});
