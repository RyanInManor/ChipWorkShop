/**
 * 「更新说明」的数据：打包时把 releases/notes.md 原文带进界面，解析用的是和出更新包同一个函数
 * （scripts/notes-parse.mjs）。所以软件里看到的，就是更新包的 update.json 和网上 latest.json 里的那些话，不会两处对不上。
 */
import { parseNotesMd } from '../../../scripts/notes-parse.mjs';
import notesText from '../../../releases/notes.md?raw';

export interface ReleaseNotes {
  version: string;
  /** 发布日期 YYYY-MM-DD（notes.md 里没写就没有） */
  releasedAt?: string;
  /** 最低能直接升上来的版本 */
  minFrom?: string;
  /** 给学生看的更新说明，一行一条 */
  notes: string[];
}

/** 全部版本，新的在前（notes.md 里每版一节） */
export const RELEASES: ReleaseNotes[] = [...parseNotesMd(notesText)].map(([version, s]) => ({
  version,
  releasedAt: s.releasedAt,
  minFrom: s.minFrom,
  notes: s.notes,
}));

/** 打开面板时默认看哪一版：正在用的那一版；它不在清单里（开发中的版本还没写说明）就看最新的 */
export function pickRelease(releases: ReleaseNotes[], current: string | null | undefined): ReleaseNotes | null {
  if (releases.length === 0) return null;
  return releases.find((r) => r.version === current) ?? releases[0];
}

/** 「2026-12-17」→「2026年12月17日」；没有日期回空串 */
export function releaseDateText(releasedAt?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(releasedAt ?? '');
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : '';
}

const SEEN_KEY = 'sncc.changelog.seen.v1';

/** 上一次点开「更新说明」看过的最新版本号（记在这台电脑上；没打开过是 null） */
export function releaseSeen(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string | null {
  try {
    return storage?.getItem(SEEN_KEY) ?? null;
  } catch {
    return null;
  }
}

/** 记下「最新一版已经看过了」——卡片上的「新」角标就靠它收回去。写不进去（存储满了、隐私模式）不算错 */
export function markReleaseSeen(version: string | undefined, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  if (!version || !storage) return;
  try {
    storage.setItem(SEEN_KEY, version);
  } catch {
    /* 记不下就每次都显示「新」，不影响看 */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
