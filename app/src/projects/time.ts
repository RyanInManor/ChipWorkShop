/**
 * 实验保存时间的显示：列表里用相对时间（hover 看完整时间）。
 * 不依赖第三方库。
 */

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 当天零点的时间戳（本地时区） */
function midnight(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * 列表里显示的相对时间：
 * 刚刚 / 3 分钟前 / 今天 14:20 / 昨天 14:20 / 12月1日（跨年带年份）
 */
export function formatSavedAt(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diff = now - ts;
  if (diff >= 0 && diff < 60_000) return '刚刚';
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const today = midnight(new Date(now));
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (ts >= today) return `今天 ${hm}`;
  if (ts >= today - 86_400_000) return `昨天 ${hm}`;
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}年${md}`;
}

/** hover 提示里的完整时间：2026/12/16 14:20 */
export function formatFullAt(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
