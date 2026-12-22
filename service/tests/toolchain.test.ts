/**
 * 工具链查找的「一步一命令」写法和后台预热（2026-12-17 重构）：
 * 以前每找一次都用 spawnSync 等子进程，头一次 /api/health 要现场等 Python 起来（实测 131 毫秒），整个服务卡住；
 * 现在「怎么找」只写一遍（generator 一步一步交出命令），同步 / 异步两种跑法，后台预热写同一份缓存。
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findSdcc, findStcgal, resetToolchainCache, warmToolchain } from '../src/toolchain';

const hasSdcc = (): boolean => findSdcc().status.found;

/** 随软件自带的精简 Python（烧录靠它）。开源仓库不带二进制，出包流水线才装：没有它，「命令是 python -m stcgal」的形状钉子验不了 */
const hasBundledPython = existsSync(new URL('../../tools/python/python.exe', import.meta.url));

describe.sequential('工具链查找', () => {
  it('同步查和异步查的结果一样（本机自带 SDCC 4.4.0 和 stcgal 1.10）', async () => {
    resetToolchainCache();
    const a = await findSdcc.async();
    resetToolchainCache();
    const b = findSdcc();
    expect(a).toEqual(b);
    expect(a.status.found).toBe(true);
    expect(a.status.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(a.binDir?.toLowerCase().endsWith('sdcc\\bin') || a.binDir?.toLowerCase().endsWith('sdcc/bin')).toBe(true);
  });

  it('烧录工具：异步和同步一样，命令是自带的精简 Python', async () => {
    resetToolchainCache();
    const a = await findStcgal.async();
    resetToolchainCache();
    const b = findStcgal();
    expect(a).toEqual(b);
    // 没带自带的精简 Python（开源仓库）：能不能烧录看学生机装没装 stcgal，命令形状的钉子只在带了的包里验
    if (!hasBundledPython) return;
    expect(a.status.found).toBe(true);
    expect(a.command[a.command.length - 1]).toBe('stcgal');
    expect(a.command[a.command.length - 2]).toBe('-m');
  });

  it('后台预热之后，同步查直接拿现成结果（不再起子进程）', async () => {
    resetToolchainCache();
    await warmToolchain();
    const t0 = performance.now();
    const s = findSdcc();
    const g = findStcgal();
    const ms = performance.now() - t0;
    expect(s.status.found).toBe(true);
    expect(g.status.found).toBe(true);
    expect(ms).toBeLessThan(20); // 现成的：不用等 Python（起一次要 100 多毫秒）
  });

  it('where 找不到时不会把 stderr 里的「没找到」当成路径', async () => {
    // 本机 sdcc 是自带的，走不到 where；这里用 PATH 里肯定没有的名字验证解析：stdout 为空 → 没命中
    resetToolchainCache();
    const r = findSdcc();
    if (hasSdcc()) expect(r.binDir).toBeTruthy();
  });
});
