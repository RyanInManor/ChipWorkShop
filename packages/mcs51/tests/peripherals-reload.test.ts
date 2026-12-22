/**
 * 回归测试（主会话 2026-12-16 报告的场景）：定时器运行中写低位寄存器必须立即生效。
 * - TR0=1 时 MOV TL0,#data 后立刻读回应等于写入值（T0/T1 × 方式1/方式2）；
 * - ISR 里重装 TH0:TL0 之后，从写入值开始计数（方式 1 精确到拍）。
 */
import { describe, expect, it } from 'vitest';
import { makeMcu, TestIo } from './helpers';

/** 运行中写低位：各定时器 × 方式 1/2 */
describe('定时器运行中写入低位寄存器（立即生效）', () => {
  const cases: { name: string; tmod: number; tl: number; th: number; trBit: number; runTl: number; runTh: number }[] = [
    { name: 'T0 方式1', tmod: 0x01, tl: 0x8a, th: 0x8c, trBit: 0x8c, runTl: 0x13, runTh: 0xfe },
    { name: 'T0 方式2', tmod: 0x02, tl: 0x8a, th: 0x8c, trBit: 0x8c, runTl: 0x13, runTh: 0xfe },
    { name: 'T1 方式1', tmod: 0x10, tl: 0x8b, th: 0x8d, trBit: 0x8e, runTl: 0x13, runTh: 0xfe },
    { name: 'T1 方式2', tmod: 0x20, tl: 0x8b, th: 0x8d, trBit: 0x8e, runTl: 0x13, runTh: 0xfe },
  ];
  for (const c of cases) {
    it(`${c.name}：TR 运行中 MOV ${c.tl === 0x8a ? 'TL0' : 'TL1'},#13 立即生效`, () => {
      // MOV TMOD,#tmod; MOV THx,#FE; MOV TLx,#CD; SETB TRx; NOP; NOP; MOV TLx,#13; NOP; NOP
      const mcu = makeMcu(new TestIo(), [
        0x75, 0x89, c.tmod, // 0: MOV TMOD (2 拍)
        0x75, c.th, 0xfe, // 3: MOV THx,#FE (2 拍)
        0x75, c.tl, 0xcd, // 6: MOV TLx,#CD (2 拍)
        0xd2, c.trBit, // 9: SETB TRx (1 拍，第 10 拍生效)
        0x00, 0x00, // 11: NOP ×2
        0x75, c.tl, 0x13, // 13: MOV TLx,#13 (2 拍，第 13~14 拍，写入在第 14 拍结束生效)
        0x00, 0x00, // 16: NOP ×2
        0xe5, c.tl, // 18: MOV A,TLx
        0x80, 0xfe,
      ]);
      // 跑 4 条（到 SETB TRx 结束，第 7 拍）
      for (let i = 0; i < 4; i++) mcu.step();
      expect(mcu.cycles).toBe(7);
      // 中间两条 NOP（第 8、9 拍）：定时器自由计数
      mcu.step();
      mcu.step();
      expect(mcu.cycles).toBe(9);
      // 运行中写 TLx=#13：第 10~11 拍，第 11 拍结束生效
      mcu.step();
      expect(mcu.cycles).toBe(11);
      expect(mcu.sfr[c.tl]).toBe(0x13); // ★ 写入立即生效（曾回归为继续自由计数）
      expect(mcu.sfr[c.th]).toBe(0xfe);
      mcu.step(); // NOP：第 12 拍，从 13 开始 +1
      expect(mcu.sfr[c.tl]).toBe(0x14);
      mcu.step(); // NOP：第 13 拍
      expect(mcu.sfr[c.tl]).toBe(0x15);
      mcu.step(); // MOV A,TLx（指令拍内定时器先递增、再读——ucsim 裁决一致）
      expect(mcu.acc).toBe(0x16);
    });
  }

  it('T0 方式1 ISR 中重装 TH0:TL0 后，精确 1000 拍溢出（写 TL0 生效）', () => {
    // ISR: MOV TH0,#FC; MOV TL0,#18（=1000 拍）; RETI；主程序开 T0 中断后自旋
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      // 用 makeHexSegments 太重，直接平铺
      (() => {
        const img = new Array(0x60).fill(0);
        const put = (addr: number, bs: number[]) => bs.forEach((b, i) => (img[addr + i] = b));
        put(0x0000, [0x02, 0x00, 0x40]); // LJMP 0x40
        put(0x000b, [0x75, 0x8c, 0xfc, 0x75, 0x8a, 0x18, 0x32]); // MOV TH0,#FC; MOV TL0,#18; RETI
        put(0x0040, [0x75, 0x89, 0x01, 0x75, 0x8c, 0xfc, 0x75, 0x8a, 0x18, 0x75, 0xa8, 0x82, 0xd2, 0x8c, 0x80, 0xfe]);
        // 0x40: MOV TMOD,#01; MOV TH0,#FC; MOV TL0,#18; MOV IE,#82; SETB TR0; SJMP
        // HEX
        const out: string[] = [];
        for (let i = 0; i < img.length; i += 16) {
          const chunk = img.slice(i, i + 16);
          const rec = [chunk.length, (i >> 8) & 0xff, i & 0xff, 0, ...chunk];
          const sum = rec.reduce((a, b) => a + b, 0) & 0xff;
          out.push(':' + rec.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('') + ((0x100 - sum) & 0xff).toString(16).padStart(2, '0').toUpperCase());
        }
        out.push(':00000001FF');
        return out.join('\r\n');
      })(),
    );
    mcu.reset();
    // TMOD 3-4；TH0 5-6；TL0 7-8；IE 9-10；SETB TR0 第 11 拍生效 → 第 12~1011 拍计数 1000 次 → 第 1011 拍溢出
    // 响应：LCALL 1012-1013 → ISR 首条（MOV TH0）1014
    const entries: number[] = [];
    mcu.onInstruction = (info) => {
      if (info.pc === 0x0b && info.op === 0x75) entries.push(mcu.cycles - info.cycles + 1);
    };
    let guard = 0;
    while (entries.length < 4 && guard++ < 5000) mcu.step();
    expect(entries.length).toBe(4);
    // 第一次溢出在 1011 拍；最快响应路径：LCALL 2 拍 → ISR 首条（MOV TH0）在溢出后第 3 拍 = 1014
    expect(entries[0]).toBe(1014);
    // 重装发生在 ISR 里（溢出后 +6 拍），之后计数 1000 拍溢出 → 相邻 ISR 间隔 = 1006（恒定）
    expect(entries[1] - entries[0]).toBe(1006);
    expect(entries[2] - entries[1]).toBe(1006);
    expect(entries[3] - entries[2]).toBe(1006);
    // 第 4 次 ISR：走到 RETI（pc=0x11）之前——MOV TL0,#18 已执行完，读回应为初值 18h
    let g2 = 0;
    while (mcu.pc !== 0x11 && g2++ < 20) mcu.step();
    expect(mcu.sfr[0x8a]).toBe(0x18); // ISR 里写 TL0 生效（写低位寄存器回归点）
  });
});
