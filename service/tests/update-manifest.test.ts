/**
 * 清单校验的测试：update.json（包内清单）、latest.json（网上清单）、update-sources.json（源配置）。
 * 从严校验是故意的：坏数据宁可整个拒绝，也不能带进更新流程。
 */
import { describe, expect, it } from 'vitest';
import {
  isAllowedManifestUrl,
  normalizePackagePath,
  parseLatestManifest,
  parseSources,
  parseUpdateManifest,
} from '../src/update/manifest';

const sha = (text: string): string => {
  // 测试里随手算一个合法形状的 64 位十六进制（内容不重要，得是十六进制）
  return text.charCodeAt(0).toString(16).padStart(2, '0').repeat(32);
};

const validUpdate = () => ({
  format: 1,
  version: '0.3.0',
  releasedAt: '2026-12-17',
  notes: ['修了几个问题'],
  minFrom: '0.1.0',
  files: [{ path: 'app/dist/index.html', sha256: sha('a'), size: 123 }],
});

describe('包内路径校验 normalizePackagePath', () => {
  it('正常的包内路径放行', () => {
    expect(normalizePackagePath('app/dist/index.html')).toBe('app/dist/index.html');
    expect(normalizePackagePath('service\\dist\\main.js')).toBe('service/dist/main.js');   // 反斜杠统一成 /
    expect(normalizePackagePath('版本.txt')).toBe('版本.txt');
    expect(normalizePackagePath('升级.bat')).toBe('升级.bat');
    expect(normalizePackagePath('update.json')).toBe('update.json');
    expect(normalizePackagePath('packaging/apply-update.ps1')).toBe('packaging/apply-update.ps1');
  });

  it('zip-slip（.. 跳出包）和绝对路径一律拒绝', () => {
    expect(normalizePackagePath('../evil.txt')).toBeNull();
    expect(normalizePackagePath('app/../../evil.txt')).toBeNull();
    expect(normalizePackagePath('app/..\\..\\evil.txt')).toBeNull();
    expect(normalizePackagePath('/etc/passwd')).toBeNull();
    expect(normalizePackagePath('C:/Windows/evil.txt')).toBeNull();
    expect(normalizePackagePath('C:\\evil.txt')).toBeNull();
    expect(normalizePackagePath('\\\\server\\share\\x')).toBeNull();
    expect(normalizePackagePath('app/./x')).toBeNull();
    expect(normalizePackagePath('app//x')).toBeNull();
  });

  it('Windows 保留设备名拒绝（写到盘上会变成设备而不是文件）', () => {
    expect(normalizePackagePath('app/CON')).toBeNull();
    expect(normalizePackagePath('app/NUL.txt')).toBeNull();
    expect(normalizePackagePath('app/COM1')).toBeNull();
  });

  it('不认识的顶层目录 / 文件拒绝（包里只有软件本体）', () => {
    expect(normalizePackagePath('tools/node/node.exe')).toBeNull();
    expect(normalizePackagePath('evil/x.txt')).toBeNull();
    expect(normalizePackagePath('random.txt')).toBeNull();
  });
});

describe('update.json 校验', () => {
  it('合法的清单通过，字段都带回来', () => {
    const r = parseUpdateManifest(validUpdate());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.version).toBe('0.3.0');
      expect(r.value.releasedAt).toBe('2026-12-17');
      expect(r.value.minFrom).toBe('0.1.0');
      expect(r.value.notes).toEqual(['修了几个问题']);
      expect(r.value.files).toHaveLength(1);
    }
  });

  it('格式 / 版本号 / files 不对就拒绝', () => {
    expect(parseUpdateManifest({ ...validUpdate(), format: 2 }).ok).toBe(false);
    expect(parseUpdateManifest({ ...validUpdate(), version: '0.2' }).ok).toBe(false);
    expect(parseUpdateManifest({ ...validUpdate(), files: [] }).ok).toBe(false);
    expect(parseUpdateManifest({ ...validUpdate(), files: 'x' }).ok).toBe(false);
    expect(parseUpdateManifest(null).ok).toBe(false);
    expect(parseUpdateManifest('x').ok).toBe(false);
  });

  it('路径不合法 / 重复的条目拒绝（zip-slip 从清单这层也挡一道）', () => {
    expect(parseUpdateManifest({ ...validUpdate(), files: [{ path: '../x', sha256: sha('a'), size: 1 }] }).ok).toBe(false);
    const dup = validUpdate();
    dup.files.push({ path: 'app/dist/index.html', sha256: sha('b'), size: 5 });
    expect(parseUpdateManifest(dup).ok).toBe(false);
  });

  it('SHA-256 必须是 64 位小写十六进制', () => {
    expect(parseUpdateManifest({ ...validUpdate(), files: [{ path: 'app/x', sha256: 'ABC', size: 1 }] }).ok).toBe(false);
    expect(parseUpdateManifest({ ...validUpdate(), files: [{ path: 'app/x', sha256: 'A'.repeat(64), size: 1 }] }).ok).toBe(false);
  });

  it('大小为负 / 总量超过 400MB 拒绝', () => {
    expect(parseUpdateManifest({ ...validUpdate(), files: [{ path: 'app/x', sha256: sha('a'), size: -1 }] }).ok).toBe(false);
    const big = validUpdate();
    big.files.push({ path: 'app/y', sha256: sha('b'), size: 400 * 1024 * 1024 });
    expect(parseUpdateManifest(big).ok).toBe(false);
  });
});

describe('latest.json 校验', () => {
  const validLatest = () => ({
    format: 1,
    version: '0.3.0',
    releasedAt: '2026-12-17',
    notes: ['一行说明'],
    minFrom: '0.2.0',
    url: 'https://example.com/sncc-update-v0.3.0.zip',
    bytes: 2048,
    sha256: sha('z'),
  });

  it('合法的清单通过', () => {
    const r = parseLatestManifest(validLatest());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.bytes).toBe(2048);
  });

  it('公网 http 明文拒绝；https 和局域网 http 放行（校园网自己起的静态服务）', () => {
    expect(isAllowedManifestUrl('http://example.com/a.zip')).toBe(false);
    expect(isAllowedManifestUrl('https://example.com/a.zip')).toBe(true);
    expect(isAllowedManifestUrl('http://192.168.1.10/a.zip')).toBe(true);
    expect(isAllowedManifestUrl('http://10.0.0.5/a.zip')).toBe(true);
    expect(isAllowedManifestUrl('http://172.16.3.4/a.zip')).toBe(true);
    expect(isAllowedManifestUrl('http://172.32.3.4/a.zip')).toBe(false);
    expect(isAllowedManifestUrl('http://127.0.0.1:8000/latest.json')).toBe(true);
    expect(isAllowedManifestUrl('http://fileserver/latest.json')).toBe(true);   // 不带点的局域网机器名
    expect(isAllowedManifestUrl('ftp://x/a.zip')).toBe(false);
    expect(isAllowedManifestUrl('not a url')).toBe(false);
  });

  it('字段不对拒绝', () => {
    expect(parseLatestManifest({ ...validLatest(), format: 1, bytes: 0 }).ok).toBe(false);
    expect(parseLatestManifest({ ...validLatest(), sha256: 'xx' }).ok).toBe(false);
    expect(parseLatestManifest({ ...validLatest(), url: 'http://evil.com/a.zip' }).ok).toBe(false);
    expect(parseLatestManifest({ ...validLatest(), version: 'x' }).ok).toBe(false);
  });
});

describe('update-sources.json 校验', () => {
  it('对象形状和数组形状都认', () => {
    expect(parseSources({ sources: [{ name: '官方源', url: 'https://a/latest.json' }] })).toEqual([
      { name: '官方源', url: 'https://a/latest.json' },
    ]);
    expect(parseSources([{ url: 'https://b/latest.json' }])).toEqual([{ name: '', url: 'https://b/latest.json' }]);
  });

  it('不合法的一条丢掉，不连坐别的；全不合法等于没有源', () => {
    const list = [
      { name: '好源', url: 'https://good/latest.json' },
      { name: '公网明文', url: 'http://bad.example/latest.json' },
      { name: '没地址' },
      '垃圾',
    ];
    expect(parseSources(list)).toEqual([{ name: '好源', url: 'https://good/latest.json' }]);
    expect(parseSources({ sources: [] })).toEqual([]);
    expect(parseSources(null)).toEqual([]);
    expect(parseSources(42)).toEqual([]);
  });

  it('最多认 10 个源（防手滑把清单写成长长的列表拖慢检查）', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ url: `https://host${i}/latest.json` }));
    expect(parseSources(many)).toHaveLength(10);
  });
});
