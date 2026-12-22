/**
 * 性能测试：简单程序（NOP 雪道 + SJMP 回绕，每条 1 拍）的指令吞吐。
 * 断言下限 2,000,000 条/秒（保护性下限，留足 CI 波动余量）；
 * 实测值打印在输出里。
 */
import { describe, expect, it } from 'vitest';
import { MCS51 } from '../src/index';
import { makeMcu, TestIo } from './helpers';

describe('性能', () => {
  it('NOP 循环 ≥ 200 万条指令/秒（实测值见输出）', () => {
    // 0x0000..0x007E：126 条 NOP；0x007E：SJMP -128 → 回 0x0000（rel=-126）
    const bytes = new Array(126).fill(0x00);
    bytes.push(0x80, (256 - 128) & 0xff); // SJMP 回 0：126+2=128 → rel = 0-128 = -128
    const mcu = makeMcu(new TestIo(), bytes);
    const io = { readPort: () => 0xff, writePort: () => {}, serialTx: () => {}, serialRx: () => 1 };
    void io;

    // 预热
    mcu.run(2_000_000);
    mcu.reset();

    const targetCycles = 20_000_000; // 2000 万拍 ≈ 2000 万条指令
    const t0 = process.hrtime.bigint();
    const reason = mcu.run(targetCycles);
    const t1 = process.hrtime.bigint();
    const seconds = Number(t1 - t0) / 1e9;
    const ips = mcu.cycles / seconds; // 每条 1 拍 → 拍/秒 = 条/秒
    expect(reason).toBe('budget');
    console.log(`性能实测：${(ips / 1e6).toFixed(1)} 万条指令/秒 → ${(ips / 1e6).toFixed(1)} MIPS（${mcu.cycles} 拍 / ${seconds.toFixed(3)} 秒）`);
    expect(ips).toBeGreaterThan(2_000_000);
  });
});
