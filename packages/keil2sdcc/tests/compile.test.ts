/**
 * fixtures 真编译测试：把每个课本风格的 Keil 程序转换后用真 SDCC 编到 0 error。
 * SDCC 不在本机时自动跳过（并在输出里说明）；转换器/解析的纯逻辑测试照常跑。
 *
 * 环境铁律：
 * - SDCC 的 bin 目录必须加进子进程 PATH，否则 sdcpp 找不到 cc1；
 * - SDCC 4.4.0 把产物写在“当前工作目录”，必须指定 cwd 到本包 tmp/build/<名字>/ 下。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { dirname, join, resolve, basename, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertKeilToSdcc, parseSdccOutput, COMPAT_HEADERS } from '../src/index';
import type { SdccDiagnostic } from '../src/types';

const SDCC_BIN = resolve(process.env['USERPROFILE'] ?? process.env['HOME'] ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin');
const SDCC_EXE = join(SDCC_BIN, process.platform === 'win32' ? 'sdcc.exe' : 'sdcc');
const hasSdcc = existsSync(SDCC_EXE);

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = join(pkgRoot, 'fixtures');
const buildRoot = join(pkgRoot, 'tmp', 'build');
const includeDir = join(pkgRoot, 'tmp', 'include');

/** 推荐给本机服务的 SDCC 默认参数 */
const DEFAULT_ARGS = [
  '-mmcs51',
  '--std-sdcc99',
  '--model-small',
  '--iram-size',
  '256',
  '--code-size',
  '8192',
  // SDCC 4.4.0 对 __sfr16 的地址检查是误报（任何地址都报），头文件里的 DPTR 会触发，压掉
  '--disable-warning',
  '182',
];

interface FixtureMeta {
  file: string;      // fixtures 目录下的文件名
  label: string;     // 中文名（报告用）
  sdccNative?: boolean;   // 纯 SDCC 源码：不转换直接编
  extraArgs?: string[];   // 需要额外/替换参数的 fixture
}

const FIXTURES: FixtureMeta[] = [
  { file: '01_flow_led.c', label: '流水灯（code 表+延时+intrins）' },
  { file: '02_button_led.c', label: '按键控制 LED（sbit+bit+at89x52.h）' },
  { file: '03_seg_static.c', label: '数码管静态（code 段码+sbit 位选）' },
  { file: '04_seg_dynamic.c', label: '数码管动态（interrupt 1 using 1）' },
  { file: '05_exti_int0.c', label: '外部中断 0（interrupt 0 换行写法）' },
  { file: '06_uart_poll.c', label: '串口查询收发' },
  { file: '07_uart_irq.c', label: '串口中断（interrupt 4 + xdata 缓冲）' },
  { file: '08_lcd1602.c', label: 'LCD1602 忙标志（sbit+_nop_）' },
  { file: '09_dot_matrix_595.c', label: '8x8 点阵 74HC595（sbit 时序+_nop_）' },
  { file: '10_matrix_key.c', label: '4x4 矩阵键盘' },
  { file: '11_buzzer.c', label: '蜂鸣器（code 音调表）' },
  { file: '12_servo_pwm.c', label: '舵机 PWM（定时器中断）' },
  { file: '13_stepper.c', label: '步进电机（code 时序表+bit 参数）' },
  { file: '14_ds18b20.c', label: 'DS18B20 单总线（位操作+bit 返回）' },
  { file: '15_i2c_eeprom.c', label: '软件 I2C EEPROM（sbit+absacc XBYTE）' },
  { file: '16_comprehensive.c', label: '综合（bdata+xdata 指针+中断嵌套+函数指针+结构体）' },
  { file: '17_custom_sfr.c', label: '自定义 sfr/sfr16/_at_/pragma' },
  { file: '18_printf_uart.c', label: 'printf 串口（SNCC stdio 的 putchar）' },
  { file: '19_sdcc_native.c', label: '纯 SDCC 源码（不转换直接编）', sdccNative: true },
];

beforeAll(() => {
  rmSync(buildRoot, { recursive: true, force: true });
  mkdirSync(includeDir, { recursive: true });
  mkdirSync(buildRoot, { recursive: true });
  // 兼容头文件写进 include 目录，编译时 -I 过去（本机服务上线后也是这么干）
  for (const [name, body] of Object.entries(COMPAT_HEADERS)) {
    writeFileSync(join(includeDir, name), body);
  }
});

function fmtDiags(diags: SdccDiagnostic[]): string {
  return diags
    .map((d) => `  ${d.file}:${d.line}${d.column !== undefined ? ':' + d.column : ''} [${d.severity}${d.code ? ' ' + d.code : ''}] ${d.message}\n    中文：${d.zh}${d.hint ? '\n    改法：' + d.hint : ''}`)
    .join('\n');
}

/** 转换 + 编译一个 fixture，返回（诊断, 转换 findings 汇总） */
function compileFixture(meta: FixtureMeta): { diags: SdccDiagnostic[]; findings: string } {
  const original = readFileSync(join(fixturesDir, meta.file), 'utf8');
  const stem = basename(meta.file, '.c');
  const buildDir = join(buildRoot, stem);
  mkdirSync(buildDir, { recursive: true });

  let source = original;
  let findings = '';
  if (!meta.sdccNative) {
    const r = convertKeilToSdcc({ source: original, filename: meta.file });
    expect(r.diagnostics, '转换器不该报问题：' + meta.file).toEqual([]);
    // 行数守约
    expect(r.source.split('\n').length).toBe(original.split('\n').length);
    source = r.source;
    const byKind: Record<string, number> = {};
    for (const f of r.findings) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
    findings = Object.entries(byKind)
      .map(([k, n]) => `${k}x${n}`)
      .join(' ');
  } else {
    findings = '(纯SDCC，未转换)';
  }

  const srcPath = join(buildDir, stem + '.c');
  writeFileSync(srcPath, source);

  const env = { ...process.env };
  env['PATH'] = SDCC_BIN + delimiter + (env['PATH'] ?? '');
  const res = spawnSync(SDCC_EXE, [...DEFAULT_ARGS, ...(meta.extraArgs ?? []), '-I' + includeDir, stem + '.c'], {
    cwd: buildDir,
    env,
    encoding: 'utf8',
    timeout: 90_000,
  });
  const output = (res.stdout ?? '') + '\n' + (res.stderr ?? '');
  const diags = parseSdccOutput(output, stem + '.c');
  return { diags, findings };
}

if (!hasSdcc) {
  it('SDCC 未安装（%USERPROFILE%\\.platformio\\packages\\toolchain-sdcc 不在），真编译测试跳过；纯逻辑测试照常跑', () => {
    console.log('[跳过说明] 本机没找到 SDCC，fixtures 真编译没跑；其余转换/翻译测试不受影响。');
    expect(hasSdcc).toBe(false);
  });
} else {
  describe('fixtures 真编译', () => {
    it.each(FIXTURES)('$label', (meta: FixtureMeta) => {
      const { diags } = compileFixture(meta);
      const errors = diags.filter((d) => d.severity === 'error');
      expect(errors, `应 0 error，实际：\n${fmtDiags(errors)}\n（全部诊断：\n${fmtDiags(diags)}）`).toEqual([]);
    });

    it('汇总：每个 fixture 转换器动了哪几处（findings 分类计数）', () => {
      const lines: string[] = [];
      for (const meta of FIXTURES) {
        const { findings } = compileFixture(meta);
        lines.push(`${meta.file}  ${meta.label}  → ${findings}`);
      }
      console.log('[转换说明汇总]\n' + lines.join('\n'));
      expect(lines).toHaveLength(FIXTURES.length);
    });
  });
}
