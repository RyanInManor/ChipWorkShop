/**
 * A2（2026-12-16，R05 审核 #3 / #4 的回归测试）：
 * - SDCC 的 \U0000xxxx 转义还原（decodeSdccEscapes）
 * - 语法错列号钉回源码字符（pinSyntaxColumns）——列号来源是本机 SDCC 4.4.0 的实测输出，
 *   见本文件里 LINE_WITH_ESCAPE 常量（采集命令见 work/A2/summary.md）
 * - 不间断空格等“看不见的字符”的检测文案（detectFullwidthPunctuation，和编辑器共用同一套）
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { decodeSdccEscapes, detectFullwidthPunctuation, parseSdccOutput, pinSyntaxColumns } from '../src/sdcc-messages';

/** 本机 SDCC 4.4.0 对 `void main(void) { printf("温度")； }` 的原始输出（work/A2/tmp-build 实测） */
const LINE_WITH_ESCAPE = "main.c:1: syntax error: token -> '\\U0000ff1b' ; column 44";
/** 同一份源码，全角分号在第 31 个字符（1 起） */
const SOURCE = 'void main(void) { printf("温度")； }\n';

describe('decodeSdccEscapes', () => {
  it('把 \\U0000xxxx 还原成真字符', () => {
    expect(decodeSdccEscapes("token -> '\\U0000ff1b'")).toBe("token -> '；'");
  });
  it('支持小写十六进制与 \\uxxxx 形式', () => {
    expect(decodeSdccEscapes('\\u0041\\U0000FF1B')).toBe('A；');
  });
  it('没有转义的文本原样返回；坏码点不崩', () => {
    expect(decodeSdccEscapes('column 44')).toBe('column 44');
    expect(decodeSdccEscapes('\\U110000xx')).toBe('\\U110000xx');
  });
});

describe('detectFullwidthPunctuation · 看不见的字符（R05 #4）', () => {
  it('不间断空格报“不间断空格”并附码点，不再叫“中文字”', () => {
    const hits = detectFullwidthPunctuation('void main(void)\n{\u00a0\u00a0while (1)\u00a0{}\n}\n');
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(hits[0].label).toBe('不间断空格');
    expect(hits[0].message).toContain('U+00A0');
    expect(hits[0].message).toContain('Word');
  });
  it('零宽空格同样有码点说明', () => {
    const hits = detectFullwidthPunctuation('int\u200ba = 1;\n');
    expect(hits).toHaveLength(1);
    expect(hits[0].label).toBe('零宽空格');
    expect(hits[0].message).toContain('U+200B');
  });
  it('字符串和注释里的中文不误报（老行为不能丢）', () => {
    expect(detectFullwidthPunctuation('char s[] = "你好"; // 注释；也正常\n')).toHaveLength(0);
  });
});

describe('pinSyntaxColumns（R05 #3）', () => {
  it('把全角分号的语法错列号从 SDCC 的 44 钉到第 31 个字符，中文说明跟着更新', () => {
    const parsed = parseSdccOutput(LINE_WITH_ESCAPE, 'main.c');
    expect(parsed).toHaveLength(1);
    // parseSdccOutput 本身已把 \U 转义还原（原文不再带 \U 乱码）
    expect(parsed[0].message).toContain('；');
    const pinned = pinSyntaxColumns(parsed, SOURCE);
    expect(pinned[0].column).toBe(31);
    expect(pinned[0].zh).toContain('第 31 列');
    expect(pinned[0].zh).toContain('中文全角字符');
    expect(pinned[0].message).toContain('column 31');
  });
  it('ASCII token 的语法错不改动', () => {
    const parsed = parseSdccOutput("main.c:1: syntax error: token -> '}' ; column 1", 'main.c');
    const pinned = pinSyntaxColumns(parsed, 'void main(void)\n{\n');
    expect(pinned[0].column).toBe(1);
  });
  it('行里找不到那颗字符时原样返回（不硬造列号）', () => {
    const parsed = parseSdccOutput(LINE_WITH_ESCAPE, 'main.c');
    const pinned = pinSyntaxColumns(parsed, 'int a = 1;\n');
    expect(pinned[0].column).toBe(44);
  });
});

describe('真 SDCC 端到端：全角分号的 \U 转义 + 列号钉位（有本机 SDCC 才跑）', () => {
  // 工程自带的 SDCC 优先，其次 platformio 那份（compile.test.ts 用的）
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const candidates = [join(pkgRoot, 'tools', 'sdcc', 'bin'), resolve(process.env['USERPROFILE'] ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin')];
  const sdccBin = candidates.find((p) => existsSync(join(p, process.platform === 'win32' ? 'sdcc.exe' : 'sdcc')));
  it.skipIf(!sdccBin)('真实输出上：token 还原成「；」、列号从 SDCC 的值钉到第 31 个字符', () => {
    const source = 'void main(void) { printf("温度")； }\n';
    // 用系统临时目录：compile.test.ts 的 beforeAll 会整删 tmp/build，和它并行跑会互相踩（Windows 下报 EPERM）
    const dir = join(tmpdir(), `sncc-a2-pin-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'probe.c');
    writeFileSync(file, source, 'utf8');
    try {
      const run = spawnSync(join(sdccBin!, process.platform === 'win32' ? 'sdcc.exe' : 'sdcc'), [
        '-mmcs51', '--std-sdcc99', '--model-small', '--iram-size', '256', '--code-size', '8192', '--disable-warning', '182', 'probe.c',
      ], {
        cwd: dir,
        env: { ...process.env, PATH: `${sdccBin}${delimiter}${process.env['PATH'] ?? ''}` },
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60000,
      });
      const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
      expect(output).toContain("token -> '\\U0000ff1b'"); // 原始输出确实带着 \U 转义（字面反斜杠）
      const parsed = parseSdccOutput(output, 'probe.c');
      const syntax = parsed.find((d) => d.code === '1');
      expect(syntax).toBeTruthy();
      expect(syntax!.message).toContain('；'); // 已经还原成真字符
      const pinned = pinSyntaxColumns(parsed, source);
      const fixed = pinned.find((d) => d.code === '1')!;
      expect(fixed.column).toBe(31);
      expect(fixed.zh).toContain('第 31 列');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
