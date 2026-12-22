/**
 * 保存对话框里那几条小交互的纯逻辑（R08 #5 #11 #12 #13 #14）：
 * 不碰 React、不碰本地存储，方便在 vitest 里直接测；界面只管把返回值摆上去。
 * 服务端对实验名的限制在 service/src/projects.ts（限 60 字、非法字符换 _），
 * 这边的规则要和它保持一致：最长字符数用同一个数，超长按字符数算（emoji 算一个字）。
 */
import type { ProjectFileInfo } from '@sncc/protocol';
import { formatSavedAt } from './time';

/** 实验名最长多少个字。和本机服务的 MAX_NAME_CHARS 一致（超长它会在保存时悄悄截掉） */
export const NAME_MAX_CHARS = 60;

/** 实验名一个字都没填（清空了、或全是空格）时的行内提示 */
export const EMPTY_NAME_HINT = '先给实验起个名字，再点保存';

/** 「从文件导入」选择器旁的说明：微信 / QQ 转存过的文件扩展名可能变了，默认过滤里看不到 */
export const IMPORT_FILE_HINT = '找不到文件就把文件类型选成“所有文件”';

/** 名字到了上限时输入框下面给的那句提示 */
export function nameLengthHint(name: string): string | null {
  return name.length >= NAME_MAX_CHARS ? `名字最长 ${NAME_MAX_CHARS} 个字，再长就存不下了` : null;
}

/** 文件大小怎么说（列表和覆盖确认里都用）：不到 1KB 按字节，1KB~1MB 一位小数，再大两位小数 */
export function formatSize(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * 同名「覆盖」确认里对旧文件的说明（R08 #5）：机房共用电脑时学生最怕覆盖了别人的作业，
 * 把旧文件“上次保存是什么时候、多大”摆出来，帮他对一对这到底是不是自己的那份。
 */
export function conflictFileText(info: Pick<ProjectFileInfo, 'savedAt' | 'size'>, now = Date.now()): string {
  const time = formatSavedAt(info.savedAt, now);
  const size = formatSize(info.size);
  const parts = [time ? `上次保存：${time}` : '', size ? `大小 ${size}` : ''].filter(Boolean);
  return parts.join('，');
}

/**
 * 「换个名字」的自动建议（R08 #14）：原名后面加 (2)，重了继续往后数 (3)、(4)……
 * - existing = 实验文件夹里已有的名字（含那个撞名的），建议的名字不能和它们任何一个重
 * - 服务端限 60 个字：原名太长就先截短，保证「原名(2)」整体还在限内（至少留 1 个字）
 * 返回的建议一定带序号后缀，调用方照返回值末尾的 (n) 做全选。
 */
export function suggestRename(base: string, existing: string[]): string {
  const taken = new Set(existing);
  const raw = Array.from(base.trim());
  if (raw.length === 0) return '';
  for (let n = 2; n < 1000; n++) {
    const suffix = `(${n})`;
    const room = Math.max(1, NAME_MAX_CHARS - suffix.length);
    const stem = raw.slice(0, room).join('');
    const candidate = stem + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  return `${raw.slice(0, NAME_MAX_CHARS - 4).join('')}(?)`;
}
