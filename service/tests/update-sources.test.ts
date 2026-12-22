/**
 * 更新源配置、自动检查开关、本地（U 盘）扫描的测试。
 * 全部用临时目录，不碰 %LOCALAPPDATA% 和真的盘符。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSettings, readSources, writeSettings, DEFAULT_UPDATE_SETTINGS } from '../src/update/sources';
import { looksLikeUpdateZip, scanLocalRoots, windowsDriveRoots } from '../src/update/scanner';
import { parseUpdateManifest, type UpdateManifest } from '../src/update/manifest';
import { peekManifest } from '../src/update/extract';
import { makeTestZip } from './helpers/makeTestZip';

function tmpDir(tag: string): string {
  const dir = path.join(os.tmpdir(), `sncc-u1-src-${tag}-${process.pid}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const manifestFor = (version: string): UpdateManifest =>
  parseUpdateManifest({ format: 1, version, files: [{ path: 'app/dist/index.html', sha256: 'a'.repeat(64), size: 3 }] }).value as UpdateManifest;

describe('更新源配置 readSources', () => {
  it('文件不在 / 坏了 / 空列表 → 空数组（等于没有源，本地源不受影响）', () => {
    const dir = tmpDir('missing');
    expect(readSources(dir)).toEqual([]);
    fs.writeFileSync(path.join(dir, 'update-sources.json'), '{ 坏掉的 json', 'utf8');
    expect(readSources(dir)).toEqual([]);
  });

  it('合法的配置读出来', () => {
    const dir = tmpDir('ok');
    fs.writeFileSync(
      path.join(dir, 'update-sources.json'),
      JSON.stringify({ sources: [{ name: '官方源', url: 'https://example.com/latest.json' }] }),
      'utf8',
    );
    expect(readSources(dir)).toEqual([{ name: '官方源', url: 'https://example.com/latest.json' }]);
  });
});

describe('自动检查开关（settings.json）', () => {
  it('默认开；写什么读什么；坏了回默认', () => {
    const dir = tmpDir('settings');
    expect(readSettings(dir)).toEqual(DEFAULT_UPDATE_SETTINGS);
    expect(DEFAULT_UPDATE_SETTINGS.autoCheck).toBe(true);
    writeSettings(dir, { autoCheck: false });
    expect(readSettings(dir).autoCheck).toBe(false);
    writeSettings(dir, { autoCheck: true });
    expect(readSettings(dir).autoCheck).toBe(true);
    fs.writeFileSync(path.join(dir, 'settings.json'), '[[[', 'utf8');
    expect(readSettings(dir).autoCheck).toBe(true);
  });
});

describe('本地更新包扫描（U 盘那条路）', () => {
  it('名字像更新包的 zip 才认（中英文两种写法）', () => {
    expect(looksLikeUpdateZip('芯工坊 SNCC 更新包-v0.3.0.zip')).toBe(true);
    expect(looksLikeUpdateZip('芯工坊更新包.zip')).toBe(true);
    expect(looksLikeUpdateZip('sncc-update-v0.3.0.zip')).toBe(true);
    expect(looksLikeUpdateZip('sncc-update-v0.3.0.ZIP')).toBe(true);
    expect(looksLikeUpdateZip('别的文件.zip')).toBe(false);
    expect(looksLikeUpdateZip('芯工坊 完整包-v0.3.0.zip')).toBe(false);
    expect(looksLikeUpdateZip('sncc-update-v0.3.0.zip.exe')).toBe(false);
  });

  it('根目录和一层子目录里的都找到；两层深的、不像的、点开头的都不找', () => {
    const root = tmpDir('usb');
    fs.writeFileSync(path.join(root, '芯工坊 SNCC 更新包-v0.3.0.zip'), makeTestZip([{ name: 'update.json', data: JSON.stringify(manifestFor('0.3.0')) }]));
    fs.writeFileSync(path.join(root, 'sncc-update-v0.2.9.zip'), 'not really a zip');
    fs.writeFileSync(path.join(root, 'readme.txt'), 'x');
    const sub = path.join(root, '下载');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'sncc-update-v0.4.0.zip'), makeTestZip([{ name: 'update.json', data: JSON.stringify(manifestFor('0.4.0')) }]));
    const deep = path.join(sub, '更深');
    fs.mkdirSync(deep);
    fs.writeFileSync(path.join(deep, 'sncc-update-v9.9.9.zip'), '太深了不找');

    const found = scanLocalRoots([root]);
    const names = found.map((f) => path.basename(f.path)).sort();
    expect(names).toEqual(['sncc-update-v0.2.9.zip', '芯工坊 SNCC 更新包-v0.3.0.zip', 'sncc-update-v0.4.0.zip'].sort());
  });

  it('不存在的根安静跳过', () => {
    expect(scanLocalRoots([path.join(os.tmpdir(), 'sncc-u1-no-such-drive')])).toEqual([]);
  });

  it('windowsDriveRoots 至少找到系统盘（C:）', () => {
    const roots = windowsDriveRoots();
    expect(roots.some((r) => /^c:\\$/i.test(r))).toBe(true);
  });
});

describe('从 zip 文件偷看包内清单 peekManifest', () => {
  it('能拿到版本和说明；不是包的 zip 返回 null', async () => {
    const zip = makeTestZip([
      { name: 'update.json', data: JSON.stringify({ format: 1, version: '0.4.0', notes: ['一行'], files: [{ path: 'app/dist/index.html', sha256: 'a'.repeat(64), size: 3 }] }) },
      { name: 'app/dist/index.html', data: 'abc' },
    ]);
    const zipPath = path.join(tmpDir('peek'), 'sncc-update-v0.4.0.zip');
    fs.writeFileSync(zipPath, zip);
    const m = await peekManifest(zipPath);
    expect(m?.version).toBe('0.4.0');
    expect(m?.notes).toEqual(['一行']);
    expect(await peekManifest(path.join(tmpDir('peek2'), 'bad.zip'))).toBeNull();   // 文件不存在
    const notZip = path.join(tmpDir('peek3'), 'x.zip');
    fs.writeFileSync(notZip, '随便什么内容');
    expect(await peekManifest(notZip)).toBeNull();
  });
});
