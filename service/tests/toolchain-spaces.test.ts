/**
 * SDCC 自己的目录路径里有空格时，它找不到自己的子工具（12-17 发包前实测：软件包解压出来就叫「芯工坊 SNCC」，
 * 谁照默认名字解压谁都编不了）。findSdcc 现在遇到带空格的目录，会在一个不带空格的位置建目录联接，从那儿去调。
 * 这里在临时目录里造一份「带空格的安装」，用真的 SDCC 验。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compile } from '../src/compile';
import { findSdcc, resetToolchainCache } from '../src/toolchain';

const realBin = path.resolve(import.meta.dirname, '..', '..', 'tools', 'sdcc', 'bin');
const hasSdcc = (): boolean => fs.existsSync(path.join(realBin, 'sdcc.exe'));
const SOURCE = '#include <reg52.h>\nvoid main(void) { while (1) { P1 = 0x55; } }';

let tmp = '';
let saved: { bin: string | undefined; link: string | undefined } = { bin: undefined, link: undefined };

/** 临时目录里的「带空格的安装」：<tmp>\芯工坊 SNCC\tools\sdcc 是指向工程自带 tools\sdcc 的联接 */
const spacedBin = (): string => path.join(tmp, '芯工坊 SNCC', 'tools', 'sdcc', 'bin');
const linkRoot = (): string => path.join(tmp, 'links');
const spacedLink = (): string => path.join(tmp, '芯工坊 SNCC', 'tools', 'sdcc');
const makeSpacedInstall = (): void => {
  fs.mkdirSync(path.dirname(spacedLink()), { recursive: true });
  fs.symlinkSync(path.resolve(realBin, '..'), spacedLink(), 'junction');
};
/** 只摘掉联接本身（unlink 碰不到它指向的真目录） */
const unlinkQuiet = (p: string): void => {
  try {
    fs.unlinkSync(p);
  } catch {
    /* 已经不在 / 不是联接 */
  }
};

describe.skipIf(!hasSdcc()).sequential('SDCC 的目录带空格', () => {
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-sdcc-space-'));
    saved = { bin: process.env.SNCC_SDCC_BIN, link: process.env.SNCC_SDCC_LINK_DIR };
    makeSpacedInstall();
    process.env.SNCC_SDCC_BIN = spacedBin();
    process.env.SNCC_SDCC_LINK_DIR = linkRoot();
    resetToolchainCache();
  });
  afterEach(() => {
    if (saved.bin === undefined) delete process.env.SNCC_SDCC_BIN;
    else process.env.SNCC_SDCC_BIN = saved.bin;
    if (saved.link === undefined) delete process.env.SNCC_SDCC_LINK_DIR;
    else process.env.SNCC_SDCC_LINK_DIR = saved.link;
    resetToolchainCache();
    // 先把两处联接都摘掉，再删临时目录（rmSync 对联接只摘不追，这里再保险一道）
    for (const h of fs.existsSync(linkRoot()) && fs.statSync(linkRoot()).isDirectory() ? fs.readdirSync(linkRoot()) : []) unlinkQuiet(path.join(linkRoot(), h, 'sdcc'));
    unlinkQuiet(spacedLink());
    expect(fs.existsSync(path.join(realBin, 'sdcc.exe'))).toBe(true);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // 这个毛病本身（不带修法、直接从带空格的真目录里调 sdcc）12-17 实测过：
  //   'D:\...\芯工坊' is not recognized as an internal or external command → 退出码 1、没有 main.ihx。
  // 这里不重现它：要把 112MB 的 SDCC 真拷进带空格的目录才稳定失败，经联接调的表现还不一致，不值当。
  // 修法有没有生效，看下面这几条就够：修法一去掉，binDir 里就又带空格了。

  it('findSdcc 找到的目录不带空格，指的还是同一份 SDCC，版本号正常', () => {
    const t = findSdcc();
    expect(t.status.found).toBe(true);
    expect(t.binDir).toBeTruthy();
    expect(/\s/.test(t.binDir as string)).toBe(false);
    expect((t.binDir as string).toLowerCase().endsWith(path.join('sdcc', 'bin'))).toBe(true);
    expect(t.status.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fs.realpathSync(path.join(t.binDir as string, 'sdcc.exe')).toLowerCase()).toBe(fs.realpathSync(path.join(realBin, 'sdcc.exe')).toLowerCase());
  });

  it('联接建一次就行：再找一次不重建', () => {
    const a = findSdcc();
    const linkDir = path.resolve(a.binDir as string, '..');
    const before = fs.lstatSync(linkDir).mtimeMs;
    resetToolchainCache();
    const b = findSdcc();
    expect(b.binDir).toBe(a.binDir);
    expect(fs.lstatSync(linkDir).mtimeMs).toBe(before);
  });

  it('用这份「带空格的安装」真的能编出程序', () => {
    const res = compile({ source: SOURCE, model: 'small' });
    // 失败时把编译器原话带出来（12-17 全量并行跑时失败过一次，光看 ok=false 不知道原因）
    expect(res.ok, JSON.stringify(res.diagnostics ?? res.rawOutput ?? res)).toBe(true);
    expect(res.hex ?? '').toMatch(/^:0[0-9A-F]+/);
    expect(res.codeBytes).toBeGreaterThan(0);
  });

  it('上次留下的联接指过去是空的：摘掉重建成新的', () => {
    const normal = findSdcc();
    expect(normal.status.found).toBe(true);
    const linkDir = path.resolve(normal.binDir as string, '..');
    unlinkQuiet(linkDir);
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    fs.symlinkSync(empty, linkDir, 'junction'); // 指过去什么都没有
    resetToolchainCache();
    const rebuilt = findSdcc();
    expect(rebuilt.status.found).toBe(true);
    expect(rebuilt.binDir).toBe(normal.binDir);
    expect(fs.existsSync(path.join(rebuilt.binDir as string, 'sdcc.exe'))).toBe(true);
  });

  it('联接建不了（那个位置被占成一个普通文件）：如实报「路径里有空格」和该怎么办', () => {
    const normal = findSdcc();
    const linkParent = path.resolve(normal.binDir as string, '..', '..');
    unlinkQuiet(path.resolve(normal.binDir as string, '..'));
    fs.rmSync(linkParent, { recursive: true, force: true });
    fs.writeFileSync(linkParent, 'not a directory', 'utf8');
    resetToolchainCache();
    const stuck = findSdcc();
    expect(stuck.status.found).toBe(false);
    expect(stuck.status.hint ?? '').toMatch(/空格/);
    expect(stuck.status.hint ?? '').toMatch(/挪到/);
  });
});
