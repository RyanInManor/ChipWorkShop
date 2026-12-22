/**
 * q27 ④：收 U 盘被截断时要告诉老师——本机服务在 U 盘上文件太多时回 truncated 标志，
 * collectUsb 要把它读出来带给界面（界面拿它提示「只收了前 N 份，还有没收进来的」）。
 */
import { describe, expect, it } from 'vitest';
import type { HandoutFile } from '@sncc/protocol';
import { createHandout } from '../src/tasks/handout';

const f = (name: string, text: string | null): HandoutFile => ({ path: `E:\\芯工坊作业\\${name}`, name, size: 10, mtime: 1, text });
const toFile = (name: string, text: string) => ({ name, text }) as unknown as File;
const noopDeps = {
  targets: async () => null,
  save: async () => ({ ok: false }),
  reveal: async () => ({ ok: false }),
  download: () => {},
  toFile,
};

describe('q27 ④：collectUsb 带出截断标志', () => {
  it('服务回 truncated: true → collectUsb 带出 truncated（files 照常给，老师那边好说「收了前 N 份」）', async () => {
    const h = createHandout({
      ...noopDeps,
      list: async () => ({ files: [f('a.sncchomework.json', '{}'), f('b.snccreport.json', '{}')], truncated: true }),
    });
    const r = await h.collectUsb();
    expect(r.files.map((x) => x.name)).toEqual(['a.sncchomework.json', 'b.snccreport.json']);
    expect(r.truncated).toBe(true);
    expect(r.skipped).toBe(0);
    expect(r.error).toBeUndefined();
  });

  it('服务没截断（老形状，只回文件数组）→ 结果里不带 truncated 这个键（不吓唬老师）', async () => {
    const h = createHandout({
      ...noopDeps,
      list: async () => [f('a.sncchomework.json', '{}')],
    });
    const r = await h.collectUsb();
    expect(r).toEqual({ files: [{ name: 'a.sncchomework.json', text: '{}' }], skipped: 0 });
  });

  it('截断和「有几份太大没读进来」可以同时发生：两句话都带上', async () => {
    const h = createHandout({
      ...noopDeps,
      list: async () => ({ files: [f('a.sncchomework.json', '{}'), f('大.snccreport.json', null)], truncated: true }),
    });
    const r = await h.collectUsb();
    expect(r.truncated).toBe(true);
    expect(r.skipped).toBe(1);
    expect(r.error).toContain('1 份');
  });
});
