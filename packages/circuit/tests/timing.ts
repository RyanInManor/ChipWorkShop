/**
 * 掐墙钟时间的测试用的小工具（0.4.5，2026-12-20）。
 *
 * 全量测试几个进程一起跑、机器又忙的时候，量墙钟时间的守卫会被挤过线（12-17 晚量出过 412ms / 466ms，
 * 单独跑是 190ms 级）。做法：第一次没过就等一下再量一次，两次都没过才报。阈值不动。
 * 重试才过的会打一行「[重试才过]」，在全量测试的输出里搜这四个字就知道哪条是重试才过的。
 *
 * 为什么不用 vitest 自带的 `{ retry: 1 }`：它重试成功了以后，默认报告和详细报告里都只打一个 ✓，
 * 看不出这条是重试才过的（vitest 3.2.7 实测，见 work\Q\q62-fix\summary.md），没法照实报。
 */

/** 两次量之间的等待，让挤着它的那个进程先跑完 */
const WAIT_MS = 300;

/**
 * 量一次；没过线就算过。过了线：等 WAIT_MS 再量一次，第二次没过 → 打一行「[重试才过]」当过；
 * 第二次也没过 → 抛错（两次的数都在错话里）。
 *
 * @param measure 量一次，返回毫秒数。会被调用 1~2 次，每次都要从头量（不能拿缓存的结果）
 * @param limitMs 线（毫秒）
 * @param label 写进日志和错话里的名字
 * @param waitMs 两次之间等多久（默认 300 毫秒；给自测用）
 */
export async function expectWithinLimit(measure: () => number, limitMs: number, label: string, waitMs: number = WAIT_MS): Promise<void> {
  const first = measure();
  if (first < limitMs) return;
  await new Promise((r) => setTimeout(r, waitMs));
  const second = measure();
  if (second < limitMs) {
    console.log(`[重试才过] ${label}：第一次 ${first.toFixed(1)}ms，等 ${waitMs}ms 再量 ${second.toFixed(1)}ms（线是 ${limitMs}ms）`);
    return;
  }
  throw new Error(`${label}：两次都超过 ${limitMs}ms（第一次 ${first.toFixed(1)}ms，等 ${waitMs}ms 再量 ${second.toFixed(1)}ms）。机器不忙的时候单独跑一遍这条，还红才是真慢了`);
}
