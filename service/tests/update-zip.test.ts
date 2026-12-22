/**
 * zip 读取和解包的测试：结构解析、CRC 校验、zip-slip 拒绝、包内清单逐文件核对。
 * zip 用测试造包器（helpers/makeTestZip）现造，不依赖外面的文件。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ZipError, extractZipEntry, readZipIndex } from '../src/update/zipReader';
import { BadPackageError, extractUpdateZip, peekManifestFromBytes } from '../src/update/extract';
import { makeTestZip } from './helpers/makeTestZip';

const inflateRaw = (d: Uint8Array): Uint8Array => new Uint8Array(zlib.inflateRawSync(d));

function tmpDir(tag: string): string {
  const dir = path.join(os.tmpdir(), `sncc-u1-zip-${tag}-${process.pid}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 造一份合法的包内清单（files 的哈希按给定的内容现算，保证能对上；大小按 UTF-8 字节数算） */
function manifestOf(files: Record<string, string | Buffer>): object {
  return {
    format: 1,
    version: '0.3.0',
    notes: ['测试包'],
    files: Object.entries(files).map(([p, data]) => ({
      path: p,
      sha256: crypto.createHash('sha256').update(data).digest('hex'),
      size: Buffer.byteLength(data as string),
    })),
  };
}

describe('zip 结构解析 readZipIndex', () => {
  it('能读出条目表，名字解码正常（含中文 + UTF-8 标志）', () => {
    const zip = makeTestZip([
      { name: 'app/dist/index.html', data: '<html></html>' },
      { name: '版本.txt', data: '芯工坊 SNCC v0.3.0' },
    ]);
    const index = readZipIndex(new Uint8Array(zip));
    expect(index.entries.map((e) => e.name).sort()).toEqual(['app/dist/index.html', '版本.txt']);
  });

  it('store 和 deflate 两种压缩都取得回来，CRC 对得上', async () => {
    const zip = makeTestZip([
      { name: 'a/store.bin', data: Buffer.from([1, 2, 3, 250]), method: 0 },
      { name: 'a/deflate.txt', data: '压缩一点'.repeat(20) },
    ]);
    const buf = new Uint8Array(zip);
    const index = readZipIndex(buf);
    const store = index.entries.find((e) => e.name === 'a/store.bin')!;
    const defl = index.entries.find((e) => e.name === 'a/deflate.txt')!;
    expect(store.method).toBe(0);
    expect(Buffer.from(await extractZipEntry(buf, store, (d) => d)).equals(Buffer.from([1, 2, 3, 250]))).toBe(true);
    expect(new TextDecoder().decode(await extractZipEntry(buf, defl, inflateRaw)).includes('压缩一点')).toBe(true);
  });

  it('GBK 名字（没有 UTF-8 标志的中文）也能读出来', () => {
    // 「版本.txt」的 GBK 字节（Node 的 Buffer 不认 gbk 编码名，手工给字节）
    const gbkName = Buffer.from([0xb0, 0xe6, 0xb1, 0xbe, 0x2e, 0x74, 0x78, 0x74]);
    const zip = makeTestZip([{ name: 'whatever', nameBytes: gbkName, data: 'x' }]);
    const index = readZipIndex(new Uint8Array(zip));
    expect(index.entries[0].name).toBe('版本.txt');
  });

  it('内容损坏（CRC 对不上）明确报错', async () => {
    const zip = makeTestZip([{ name: 'a.txt', data: 'hello', crcOverride: 0xdeadbeef }]);
    const buf = new Uint8Array(zip);
    const entry = readZipIndex(buf).entries[0];
    await expect(extractZipEntry(buf, entry, inflateRaw)).rejects.toBeInstanceOf(ZipError);
  });

  it('不是 zip 的东西明确报错', () => {
    expect(() => readZipIndex(new Uint8Array(Buffer.from('this is not a zip file at all........')))).toThrow(ZipError);
    expect(() => readZipIndex(new Uint8Array(Buffer.alloc(10)))).toThrow(ZipError);
  });
});

describe('解更新包 extractUpdateZip（zip-slip / 清单核对）', () => {
  it('合法的包解出来，文件都在、内容都对', async () => {
    const files: Record<string, string | Buffer> = {
      'app/dist/index.html': '<html>新版</html>',
      'service/dist/main.js': 'console.log(1)',
      'desktop/bin/SNCC.exe': Buffer.from([0x4d, 0x5a, 1, 2, 3]),
    };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      ...Object.entries(files).map(([name, data]) => ({ name, data })),
    ]);
    const zipPath = path.join(tmpDir('ok'), 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    const dest = path.join(tmpDir('ok-dest'), 'pending');
    const { manifest } = await extractUpdateZip(zipPath, dest);
    expect(manifest.version).toBe('0.3.0');
    expect(fs.readFileSync(path.join(dest, 'app', 'dist', 'index.html'), 'utf8')).toBe('<html>新版</html>');
    expect(fs.readFileSync(path.join(dest, 'desktop', 'bin', 'SNCC.exe')).equals(Buffer.from([0x4d, 0x5a, 1, 2, 3]))).toBe(true);
  });

  it('zip-slip：带 .. 的条目整个包拒绝，什么都不写', async () => {
    const files = { 'app/x.txt': 'x' };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/x.txt', data: 'x' },
      { name: 'app/../../evil.txt', data: 'boom' },
    ]);
    const parent = tmpDir('slip');
    const zipPath = path.join(parent, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    const dest = path.join(parent, 'pending');
    await expect(extractUpdateZip(zipPath, dest)).rejects.toMatchObject({ name: 'BadPackageError' });
    // 暂存目录不该存在；逃跑的文件也不该出现在 parent 里
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(path.join(parent, 'evil.txt'))).toBe(false);
  });

  it('绝对路径 / 盘符条目拒绝', async () => {
    const files = { 'app/x.txt': 'x' };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/x.txt', data: 'x' },
      { name: 'C:/Windows/evil.txt', data: 'boom' },
    ]);
    const dir = tmpDir('abs');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    await expect(extractUpdateZip(zipPath, path.join(dir, 'pending'))).rejects.toBeInstanceOf(BadPackageError);
  });

  it('不认识的顶层目录拒绝（更新包里不该有 tools 这类东西）', async () => {
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf({ 'tools/node/node.exe': 'x' })) },
      { name: 'tools/node/node.exe', data: 'x' },
    ]);
    const dir = tmpDir('topevil');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    await expect(extractUpdateZip(zipPath, path.join(dir, 'pending'))).rejects.toBeInstanceOf(BadPackageError);
  });

  it('包里没有 update.json 拒绝', async () => {
    const zip = makeTestZip([{ name: 'app/x.txt', data: 'x' }]);
    const dir = tmpDir('nomanifest');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    await expect(extractUpdateZip(zipPath, path.join(dir, 'pending'))).rejects.toBeInstanceOf(BadPackageError);
  });

  it('清单和实际文件对不上（多了 / 哈希不对）拒绝', async () => {
    // 包里多了一个清单没写的文件
    const files = { 'app/x.txt': 'x' };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/x.txt', data: 'x' },
      { name: 'app/extra.txt', data: '清单里没有我' },
    ]);
    const dir = tmpDir('extra');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    await expect(extractUpdateZip(zipPath, path.join(dir, 'pending'))).rejects.toBeInstanceOf(BadPackageError);

    // 清单写了，但包里的内容是另一个东西（哈希对不上）
    const zip2 = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/x.txt', data: '被换过的内容' },
    ]);
    const dir2 = tmpDir('badhash');
    const zipPath2 = path.join(dir2, 'pkg.zip');
    fs.writeFileSync(zipPath2, zip2);
    await expect(extractUpdateZip(zipPath2, path.join(dir2, 'pending'))).rejects.toBeInstanceOf(BadPackageError);
    expect(fs.existsSync(path.join(dir2, 'pending'))).toBe(false);
  });

  it('解压总量超过 400MB 上限拒绝（条目谎报大小，不解真 400MB）', async () => {
    // zip 条目的「未压缩大小」字段写成 500MB（数据其实是 10 字节）——中央目录一读就该被拦下
    const files = { 'app/big.bin': Buffer.alloc(10) };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/big.bin', data: Buffer.alloc(10), sizeOverride: 500 * 1024 * 1024 },
    ]);
    const dir = tmpDir('big');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    await expect(extractUpdateZip(zipPath, path.join(dir, 'pending'))).rejects.toBeInstanceOf(BadPackageError);
    expect(fs.existsSync(path.join(dir, 'pending'))).toBe(false);
  });

  it('peekManifestFromBytes：不解包就能拿到版本号；不是包/没有清单返回 null', async () => {
    const files = { 'app/x.txt': 'x' };
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify(manifestOf(files)) },
      { name: 'app/x.txt', data: 'x' },
    ]);
    const m = await peekManifestFromBytes(new Uint8Array(zip));
    expect(m?.version).toBe('0.3.0');
    expect(await peekManifestFromBytes(new Uint8Array(Buffer.from('not a zip')))).toBeNull();
    expect(await peekManifestFromBytes(new Uint8Array(makeTestZip([{ name: 'app/x', data: 'x' }])))).toBeNull();
  });

  it('外面套一层文件夹的包也能装（发版脚本压出来的包就是这样，bsdtar 会把目录名带进去）', async () => {
    const files = { 'app/dist/index.html': '<html>套层</html>' };
    const wrap = '芯工坊 SNCC 更新包';
    const zip = makeTestZip([
      { name: `${wrap}/update.json`, data: JSON.stringify(manifestOf(files)) },
      { name: `${wrap}/app/dist/index.html`, data: '<html>套层</html>' },
    ]);
    const dir = tmpDir('wrapped');
    const zipPath = path.join(dir, 'pkg.zip');
    fs.writeFileSync(zipPath, zip);
    const dest = path.join(dir, 'pending');
    const { manifest } = await extractUpdateZip(zipPath, dest);
    expect(manifest.version).toBe('0.3.0');
    expect(fs.readFileSync(path.join(dest, 'app', 'dist', 'index.html'), 'utf8')).toBe('<html>套层</html>');
    // 套的那层没有被当成一个目录带进暂存
    expect(fs.existsSync(path.join(dest, wrap))).toBe(false);
  });
});
