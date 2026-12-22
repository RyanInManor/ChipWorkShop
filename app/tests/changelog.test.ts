/**
 * 「更新说明」面板的数据层：releases/notes.md 的解析（scripts/notes-parse.mjs，和出更新包共用）+ 真的那份 notes.md 的体检。
 * 界面组件本身不走这套测试（无头浏览器冒烟 scripts/smoke/changelog-*.js 验）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseNotesMd } from '../../scripts/notes-parse.mjs';
import {
  markReleaseSeen,
  pickRelease,
  RELEASES,
  releaseDateText,
  releaseSeen,
  type ReleaseNotes,
} from '../src/changelog/data';

const SAMPLE = `# 更新说明（按版本记，新的放最上面）

\`\`\`
## 9.9.9
日期：2000-01-01
最低可从：0.0.1
- 例子里的说明，不算数
\`\`\`

## 0.3.0
日期：2026-12-17
最低可从：0.2.0
- 第一条
-   第二条两头有空格  

<!-- 注释不算 -->
随便写的一行也不算

## 0.2.0
日期：2026-12-16
最低可从：0.1.0
- 芯工坊 SNCC 当前版本

## 0.3.0
日期：2026-12-18
- 同一个版本写了两节，取靠下的这节
`;

describe('更新说明：解析 notes.md', () => {
  it('每版一节，新的在前；日期、最低可从、说明各行其是', () => {
    const m = parseNotesMd(SAMPLE);
    expect([...m.keys()]).toEqual(['0.3.0', '0.2.0']);
    const top = m.get('0.3.0')!;
    expect(top.releasedAt).toBe('2026-12-18');
    expect(top.minFrom).toBeUndefined();
    expect(top.notes).toEqual(['同一个版本写了两节，取靠下的这节']);
    const old = m.get('0.2.0')!;
    expect(old.releasedAt).toBe('2026-12-16');
    expect(old.minFrom).toBe('0.1.0');
    expect(old.notes).toEqual(['芯工坊 SNCC 当前版本']);
  });

  it('换行是 CRLF 的也逐版读对（Windows 上默认克隆出来就是 CRLF；以前按「每行多 1 个字符」数位置，行数一多日期就串版）', () => {
    const lf = readFileSync(path.join(fileURLToPath(new URL('../../', import.meta.url)), 'releases', 'notes.md'), 'utf8').replace(/\r\n/g, '\n');
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(lf.split('\n').length).toBeGreaterThan(40); // 这份要够长，位置一点点往后偏才看得出来（上面那份短样例对得上）
    expect([...parseNotesMd(crlf).entries()]).toEqual([...parseNotesMd(lf).entries()]);
  });

  it('代码块里的 ## 不算版本；说明两头的空格去掉；没写「- 」的行不收', () => {
    const m = parseNotesMd(SAMPLE.replace(/\n## 0\.3\.0\n日期：2026-12-18[\s\S]*$/, '\n'));
    expect(m.has('9.9.9')).toBe(false);
    expect(m.get('0.3.0')!.notes).toEqual(['第一条', '第二条两头有空格']);
  });

  it('空文件、CRLF 换行、中文冒号都认', () => {
    expect(parseNotesMd('').size).toBe(0);
    const m = parseNotesMd('## 1.2.3\r\n日期：2030-01-05\r\n- 甲\r\n- 乙\r\n');
    expect([...m.entries()]).toEqual([['1.2.3', { releasedAt: '2030-01-05', minFrom: undefined, notes: ['甲', '乙'] }]]);
  });

  it('版本号那行带尾随空格也认；不是三个数字的标题不认', () => {
    const m = parseNotesMd('## 1.0.0  \n- 甲\n## 1.0\n- 乙\n## v2.0.0\n- 丙\n');
    expect([...m.keys()]).toEqual(['1.0.0']);
  });
});

describe('更新说明：真的 releases/notes.md', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));

  it('带进界面的清单和解析函数读出来的一致，至少有一版', () => {
    expect(RELEASES.length).toBeGreaterThan(0);
    const raw = readFileSync(path.join(root, 'releases/notes.md'), 'utf8');
    expect(RELEASES.map((r) => r.version)).toEqual([...parseNotesMd(raw).keys()]);
  });

  it('每一版都有日期、至少一条说明；说明不是空的', () => {
    for (const r of RELEASES) {
      expect(r.releasedAt, `v${r.version} 没写日期`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.notes.length, `v${r.version} 没写说明`).toBeGreaterThan(0);
      for (const n of r.notes) expect(n.trim()).toBe(n);
    }
  });

  it('清单里最新的那一版 = 服务里写的版本号（改了版本号要记得写更新说明）', () => {
    const main = readFileSync(path.join(root, 'service/src/main.ts'), 'utf8');
    const m = /const VERSION = '(\d+\.\d+\.\d+)'/.exec(main);
    expect(m, 'service/src/main.ts 里找不到 VERSION').not.toBeNull();
    expect(RELEASES[0].version).toBe(m![1]);
  });
});

describe('更新说明：面板用的几个小函数', () => {
  const a: ReleaseNotes = { version: '0.3.0', releasedAt: '2026-12-17', notes: ['甲'] };
  const b: ReleaseNotes = { version: '0.2.0', releasedAt: '2026-12-16', notes: ['乙'] };

  it('默认看正在用的那一版；它不在清单里就看最新的；清单是空的回 null', () => {
    expect(pickRelease([a, b], '0.2.0')).toBe(b);
    expect(pickRelease([a, b], '0.3.0')).toBe(a);
    expect(pickRelease([a, b], '9.9.9')).toBe(a);
    expect(pickRelease([a, b], null)).toBe(a);
    expect(pickRelease([], '0.3.0')).toBeNull();
  });

  it('日期写成「2026年12月17日」；没有日期或不认识的格式回空串', () => {
    expect(releaseDateText('2026-12-17')).toBe('2026年12月17日');
    expect(releaseDateText('2027-01-05')).toBe('2027年1月5日');
    expect(releaseDateText(undefined)).toBe('');
    expect(releaseDateText('昨天')).toBe('');
  });

  it('「看过了」记在存储里；存储用不了（抛错 / 没有）也不崩', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    expect(releaseSeen(storage)).toBeNull();
    markReleaseSeen('0.3.0', storage);
    expect(releaseSeen(storage)).toBe('0.3.0');
    markReleaseSeen(undefined, storage);
    expect(releaseSeen(storage)).toBe('0.3.0');
    expect(releaseSeen(null)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error('禁用了');
      },
      setItem: () => {
        throw new Error('满了');
      },
    };
    expect(releaseSeen(broken)).toBeNull();
    expect(() => markReleaseSeen('0.3.0', broken)).not.toThrow();
  });
});
