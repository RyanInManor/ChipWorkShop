/**
 * 解析 releases/notes.md（每版一节）。出包脚本 scripts/release.mjs 和界面里的「更新说明」面板共用这一份——
 * 两边对格式的理解永远一致（改格式只改这里；app/tests/changelog.test.ts 拿真的 notes.md 跑一遍）。
 *
 * 格式（每版一节，新的放上面；文件头有一段用代码块包着的格式例子）：
 *   ## 0.3.0
 *   日期：2026-12-17
 *   最低可从：0.2.0
 *   - 一行给学生看的更新说明
 *   - 再一行
 *
 * @param {string} text notes.md 全文
 * @returns {Map<string, { releasedAt?: string, minFrom?: string, notes: string[] }>}
 *   版本号 → 这一版的信息；迭代顺序 = 在文件里出现的顺序（新的在前）
 */
export function parseNotesMd(text) {
  // 换行先统一成 LF。下面按「每行多 1 个字符」数每一节在原文里的位置，CRLF 的话每行多 2 个，位置会一行行往后偏，
  // 文件一长日期和说明就串到别的版本（2026-12-22 修：CRLF 的 notes.md 五版里读错四版）
  text = text.replace(/\r\n/g, '\n');
  // 代码块（文件头那个格式例子）里的 ## 不算：例子里的版本号万一和真要发的版本一样，不能拿例子的说明去发版
  const lines = text.split(/\r?\n/);
  const re = /^## (\d+\.\d+\.\d+)[ \t]*$/;
  const marks = [];
  let fenced = false;
  let offset = 0;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    } else {
      const m = fenced ? null : re.exec(line);
      if (m) marks.push({ version: m[1], bodyStart: offset + line.length });
    }
    offset += line.length + 1;
  }
  const map = new Map();
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? text.lastIndexOf('##', marks[i + 1].bodyStart) : text.length;
    const body = text.slice(marks[i].bodyStart, end);
    let releasedAt;
    let minFrom;
    const notes = [];
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('<!--')) continue;
      let mm = /^日期[:：]\s*(\d{4}-\d{2}-\d{2})/.exec(line);
      if (mm) {
        releasedAt = mm[1];
        continue;
      }
      mm = /^最低可从[:：]\s*(\d+\.\d+\.\d+)/.exec(line);
      if (mm) {
        minFrom = mm[1];
        continue;
      }
      if (line.startsWith('- ')) notes.push(line.slice(2).trim());
    }
    // 同一个版本写了两节：后一节盖前一节（取文件里靠下的那节）
    map.set(marks[i].version, { releasedAt, minFrom, notes });
  }
  return map;
}
