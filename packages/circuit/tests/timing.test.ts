/**
 * expectWithinLimit 的自测（0.4.5）：三次都过不了才报、重试才过要打一行、第一次就过不多量。
 * 用假的量法（按调用次数给数），不真量时间。
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { expectWithinLimit } from './timing';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('掐墙钟的测试：忙时自动重试一次', () => {
  test('第一次就过线：只量一次，什么都不打', async () => {
    let calls = 0;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expectWithinLimit(() => ++calls * 10, 400, '样例', 1);
    expect(calls).toBe(1);
    expect(log).not.toHaveBeenCalled();
  });

  test('第一次没过、第二次过了：算过，打一行「[重试才过]」带上两个数', async () => {
    const times = [466, 190];
    let calls = 0;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expectWithinLimit(() => times[calls++], 400, '全部例程走一遍', 1);
    expect(calls).toBe(2);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain('[重试才过] 全部例程走一遍');
    expect(line).toContain('466.0ms');
    expect(line).toContain('190.0ms');
    expect(line).toContain('400ms');
  });

  test('两次都没过：报错，错话里有两次的数，不打「重试才过」', async () => {
    const times = [466, 455];
    let calls = 0;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(expectWithinLimit(() => times[calls++], 400, '全部例程走一遍', 1)).rejects.toThrow('两次都超过 400ms（第一次 466.0ms，等 1ms 再量 455.0ms）');
    expect(calls).toBe(2);
    expect(log).not.toHaveBeenCalled();
  });

  test('正好等于线算没过（线和原来 toBeLessThan 的口径一样）', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(expectWithinLimit(() => 400, 400, '卡在线上', 1)).rejects.toThrow('两次都超过 400ms');
    expect(log).not.toHaveBeenCalled();
  });
});
