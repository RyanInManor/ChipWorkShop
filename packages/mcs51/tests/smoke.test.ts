/**
 * 冒烟测试：用真实 SDCC 编译「T0 中断翻转 P1.0」C 程序 → 装进内核 → 核对 P1.0 翻转周期与定时器周期一致。
 * SDCC 不存在时跳过。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { MCS51 } from '../src/index';
import { TestIo } from './helpers';

const SDCC = join(homedir(), '.platformio', 'packages', 'toolchain-sdcc', 'bin', 'sdcc.exe');
const PACKIHX = join(homedir(), '.platformio', 'packages', 'toolchain-sdcc', 'bin', 'packihx.exe');
const HAVE_SDCC = existsSync(SDCC);
const WORK = join(import.meta.dirname, '..', 'tmp', 'smoke');

const C_SOURCE = `#include <8052.h>

volatile unsigned char flag = 0;

void timer0_isr(void) __interrupt(1)
{
    TH0 = 0xFC;
    TL0 = 0x18;      /* 1000 个机器周期 */
    P1_0 = !P1_0;    /* 翻转 P1.0 */
    flag = 1;
}

void main(void)
{
    TMOD = 0x01;
    TH0 = 0xFC;
    TL0 = 0x18;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
    while (1) { ; }
}
`;

describe.skipIf(!HAVE_SDCC)('冒烟：SDCC 编译 + 内核运行（T0 中断翻转 P1.0）', () => {
  it('P1.0 翻转周期 = 定时器重装周期（1000 拍）', () => {
    mkdirSync(WORK, { recursive: true });
    writeFileSync(join(WORK, 'blink.c'), C_SOURCE);
    // SDCC 产物写「当前工作目录」→ cwd 固定在 tmp/smoke
    const r = spawnSync(SDCC, ['-mmcs51', '--model-small', '--iram-size', '256', '--xram-size', '0', '--nooverlay', 'blink.c'], {
      cwd: WORK,
      encoding: 'latin1',
      timeout: 120_000,
      env: { ...process.env, PATH: `${join(homedir(), '.platformio', 'packages', 'toolchain-sdcc', 'bin')};${process.env.PATH ?? ''}` },
    });
    expect(r.status, `SDCC 编译失败：${(r.stderr ?? '').slice(0, 400)}`).toBe(0);
    if (!existsSync(join(WORK, 'blink.ihx'))) {
      // 有的版本直接出 .hex
      expect(existsSync(join(WORK, 'blink.hex')), '没有 ihx/hex 产物').toBe(true);
    }
    const ihx = existsSync(join(WORK, 'blink.ihx')) ? join(WORK, 'blink.ihx') : join(WORK, 'blink.hex');
    const hex = readFileSync(ihx, 'latin1');
    if (!hex.includes(':00000001FF')) {
      const pk = spawnSync(PACKIHX, [ihx], { cwd: WORK, encoding: 'latin1' });
      writeFileSync(join(WORK, 'blink_hex.hex'), pk.stdout);
    }
    const hexText = hex.includes(':00000001FF') ? hex : readFileSync(join(WORK, 'blink_hex.hex'), 'latin1');

    const io = new TestIo();
    const mcu = new MCS51(io, { iramSize: 256, xramSize: 0 });
    const bytes = mcu.loadHex(hexText);
    expect(bytes).toBeGreaterThan(20);
    mcu.reset();

    // 收集 P1.0 锁存器翻转时刻（位 0 = P1.0）
    const toggles: { value: number; cycle: number }[] = [];
    let lastLatch = 0xff;
    let guard = 0;
    mcu.onInstruction = () => {
      if (io.writes.length > 0 && io.writes[io.writes.length - 1] !== undefined) {
        const w = io.writes[io.writes.length - 1];
        if (w.port === 1 && w.value !== lastLatch && toggles.length < 8) {
          // 只记 bit0 的翻转（SDCC 可能整字节写）
          toggles.push({ value: w.value & 1, cycle: w.cycle });
          lastLatch = w.value;
        }
      }
      void guard;
    };
    mcu.run(30_000);

    // 至少 4 次翻转
    expect(toggles.length).toBeGreaterThanOrEqual(4);
    // ISR 重装式设计：翻转间隔 = 重装周期(1000) + 响应与重装前的 ISR 前导（常数）。
    // 核对点：①全部间隔恒定 ②间隔 = 1000 + 常数（实测 1009：响应 3~4 + PUSH×2/MOV TH0 5~6）
    const deltas = toggles.slice(1).map((t, i) => t.cycle - toggles[i].cycle);
    for (let i = 1; i < deltas.length; i++) {
      expect(deltas[i], `第 ${i} 个间隔漂移`).toBe(deltas[0]);
    }
    expect(deltas[0]).toBeGreaterThanOrEqual(1000);
    expect(deltas[0]).toBeLessThanOrEqual(1012);
    console.log(`冒烟：P1.0 翻转时刻 ${toggles.map((t) => t.cycle).join(', ')}；间隔恒定 ${deltas[0]} 拍 = 重装 1000 + ISR 延迟 ${deltas[0] - 1000}`);
  });
});
