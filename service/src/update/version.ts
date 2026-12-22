/**
 * 版本号比较。SNCC 的版本号就是「数字.数字.数字」（service/src/main.ts 的 VERSION），
 * 不搞 semver 的预发布号那套——学生看得懂，比较也简单。
 */

/** 把 "0.2.0" 解析成三个数；格式不对返回 null（调用方当「不认识」处理） */
export function parseVersion(text: unknown): [number, number, number] | null {
  if (typeof text !== 'string') return null;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 超长数字串会丢精度：宁可当不认识，也不能把 1.0.999999999999999999 比错
  if (nums.some((n) => !Number.isSafeInteger(n))) return null;
  return nums as [number, number, number];
}

/**
 * 比较 a 和 b：a 更新返回 1，b 更新返回 -1，一样返回 0。
 * 任一个解析不了返回 null——比较不了就是比较不了，别猜。
 */
export function compareVersions(a: unknown, b: unknown): number | null {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** a 是不是比 b 新。任一版本号不合法都算「不新」：宁可少提示一次更新，也不拿没把握的比较去骗学生 */
export function isNewerVersion(a: unknown, b: unknown): boolean {
  return compareVersions(a, b) === 1;
}
