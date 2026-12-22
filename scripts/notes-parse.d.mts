/** scripts/notes-parse.mjs 的类型声明（给界面工程用；脚本自己是 .mjs，不带类型） */
export interface NotesSection {
  /** 发布日期 YYYY-MM-DD（notes.md 里没写就没有） */
  releasedAt?: string;
  /** 最低能直接升上来的版本 */
  minFrom?: string;
  /** 给学生看的更新说明，一行一条 */
  notes: string[];
}

/** 版本号 → 这一版的信息；迭代顺序 = 在文件里出现的顺序（新的在前） */
export function parseNotesMd(text: string): Map<string, NotesSection>;
