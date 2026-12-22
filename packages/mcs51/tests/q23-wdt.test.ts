/**
 * 看门狗 WDT_CONTR（STC89C52RC 在 0xE1）的行为测试（Q23）。
 *
 * 依据《STC89C51RC系列单片机指南》官方手册 §2.2.4（出处全文见 work/Q/q23-wdt/summary.md）：
 *  - 使能后每个机器周期计数，数满 32768 × 预分频 个机器周期就复位：
 *    热启动（RAM 不变、寄存器回复位值、PC=0000H），溢出标志 WDT_CONTR.7 置 1；
 *  - 溢出时间 = (12 × Pre-scale × 32768) / 晶振（12 时钟模式）= 32768 × Pre-scale 个机器周期；
 *  - 往 CLR_WDT（bit4）写 1 清计数（喂狗），该位硬件自动清 0；
 *  - 启动后关不掉：EN_WDT 写 0 无效，手动复位 / 看门狗复位都不关，只有冷启动（上电 / 重新装载）才关；
 *  - 空闲模式：IDLE_WDT（bit3）=0 暂停计数，=1 继续计数。
 * 回归：0xC1（STC15 系列的看门狗地址）在本内核仍按「未建模」处理（警告 + 写入丢弃）。
 */
import { describe, expect, it } from 'vitest';
import { makeHexSegments, makeMcu, TestIo } from './helpers';
import type { MCS51 } from '../src/index';

const WDT_CONTR = 0xe1;
/** 预分频档位 → 溢出所需机器周期数 = 32768 × Pre-scale（12 时钟模式） */
const LIMITS = [2, 4, 8, 16, 32, 64, 128, 256].map((p) => 32768 * p);
/** 手册 @11.0592MHz 表格上的溢出时间（毫秒）：71.1 / 142.2 / 284.4 / 568.8 mS、1.1377 / 2.2755 / 4.5511 / 9.1022 S */
const MANUAL_MS = [71.1, 142.2, 284.4, 568.8, 1137.7, 2275.5, 4551.1, 9102.2];

/** LJMP 0x0040 + NOP 雪道填充（0x40 起放主程序，周期从第 3 拍开始算） */
function jumpPad(): number[] {
  return [0x02, 0x00, 0x40, ...Array(0x40 - 3).fill(0)];
}

/** 开看门狗然后原地打转：MOV 30h,#5Ah（标记 RAM）→ MOV WDT_CONTR,#(EN|PS) → SJMP 自旋 */
function enableAndSpin(ps: number): number[] {
  return [
    ...jumpPad(),
    0x75, 0x30, 0x5a, // 40: MOV 30h,#5Ah
    0x75, 0xe1, 0x20 | ps, // 43: MOV WDT_CONTR,#0010 0PS2..0（开看门狗）
    0x80, 0xfe, // 46: SJMP 自旋（2 拍一圈）
  ];
}

describe('看门狗：使能后不喂 → 到点复位（热启动）', () => {
  it('PS=0：恰好 65536 个机器周期后复位，PC=0、标志置 1、RAM 保持', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, enableAndSpin(0));
    // LJMP(1-2 拍) + MOV 30h,#5Ah(3-4) + 使能写(5-6) 在第 6 拍生效，从第 7 拍起计数
    // → 复位落在第 6+65536 拍（自旋指令边界恰在偶数拍）
    while (mcu.wdtResets === 0) mcu.step();
    expect(mcu.cycles).toBe(6 + LIMITS[0]);
    expect(mcu.pc).toBe(0);
    expect(mcu.resetCause).toBe('wdt');
    expect(mcu.sfr[WDT_CONTR] & 0x80).toBe(0x80); // 溢出标志
    expect(mcu.sfr[WDT_CONTR] & 0x20).toBe(0x20); // 还在使能（复位关不掉）
    expect(mcu.sfr[WDT_CONTR] & 0x0f).toBe(0x00); // 分频档原样保留
    expect(mcu.iram[0x30]).toBe(0x5a); // 热启动：RAM 单元内容不变
    expect(mcu.sp).toBe(7); // 寄存器回复位值
    expect(mcu.sfr[0x90]).toBe(0xff); // P1 锁存器回 0xFF
  });

  it('复位后从 0000H 重新跑，标志位能被软件写 0 清掉', () => {
    const mcu = makeMcu(new TestIo(), enableAndSpin(0));
    while (mcu.wdtResets === 0) mcu.step();
    // 复位后重新执行：LJMP（2 拍）→ MOV 30h,#5Ah → MOV WDT_CONTR,#0x20（把标志写 0、重新喂了狗）
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.pc).toBe(0x46);
    expect(mcu.sfr[WDT_CONTR] & 0x80).toBe(0); // 软件清掉了溢出标志
    expect(mcu.wdtResets).toBe(1); // 复位次数只记真实的看门狗复位
  });
});

describe('看门狗：喂狗就不复位', () => {
  it('主循环里每 4 拍喂一次，跑 30 万拍也不复位；CLR_WDT 位读回 0（硬件自动清 0）', () => {
    // 40: MOV WDT_CONTR,#0x25（开，预分频 64）  43: MOV WDT_CONTR,#0x35（喂）  46: SJMP -5 → 回 43
    const mcu = makeMcu(new TestIo(), [
      ...jumpPad(),
      0x75, 0xe1, 0x25,
      0x75, 0xe1, 0x35,
      0x80, 0xfb,
    ]);
    for (let i = 0; i < 300_000 / 4; i++) mcu.step();
    expect(mcu.wdtResets).toBe(0);
    expect(mcu.resetCause).toBe('power');
    expect(mcu.sfr[WDT_CONTR] & 0x10).toBe(0); // CLR_WDT 写完就被硬件清 0
    expect(mcu.sfr[WDT_CONTR] & 0x20).toBe(0x20);
    expect(mcu.pc).toBe(0x43); // 还在喂狗循环里
  });
});

describe('看门狗：八档预分频的溢出时间', () => {
  for (let ps = 0; ps < 8; ps++) {
    it(`PS2..0=${ps.toString(2).padStart(3, '0')}（预分频 ${2 << ps}）：恰 ${LIMITS[ps]} 拍 = 手册表的 ${MANUAL_MS[ps]}ms`, () => {
      const mcu = makeMcu(new TestIo(), enableAndSpin(ps));
      while (mcu.wdtResets === 0) mcu.step();
      expect(mcu.cycles).toBe(6 + LIMITS[ps]); // 使能写在第 6 拍生效（LJMP 2 拍 + MOV 30h 2 拍 + 使能 2 拍）
      const ms = (mcu.cycles * 12000) / 11059200;
      expect(Math.abs(ms - MANUAL_MS[ps]), `实测 ${ms.toFixed(2)}ms`).toBeLessThan(0.1);
      expect(mcu.sfr[WDT_CONTR] & 0x0f).toBe(ps);
    });
  }
});

describe('看门狗：启动后关不掉', () => {
  it('往 EN_WDT 写 0：使能位读回还是 1，照样到点复位', () => {
    // 40: MOV WDT_CONTR,#0x20（开，PS=0）  43: MOV WDT_CONTR,#0x00（想关，关不掉）  46: SJMP 自旋
    const mcu = makeMcu(new TestIo(), [
      ...jumpPad(),
      0x75, 0xe1, 0x20,
      0x75, 0xe1, 0x00,
      0x80, 0xfe,
    ]);
    mcu.step(); // LJMP
    mcu.step(); // MOV WDT_CONTR,#0x20
    mcu.step(); // MOV WDT_CONTR,#0x00
    expect(mcu.wdtEnabled).toBe(true);
    expect(mcu.sfr[WDT_CONTR] & 0x20).toBe(0x20);
    while (mcu.wdtResets === 0) mcu.step();
    expect(mcu.cycles).toBe(4 + LIMITS[0]); // 想关的那条写没拦住计数
    expect(mcu.resetCause).toBe('wdt');
  });
});

describe('看门狗与复位原因', () => {
  it('手动复位（复位键 / 外部 RST）关不掉看门狗：保留使能、计数重来，随后照常咬人', () => {
    const mcu = makeMcu(new TestIo(), enableAndSpin(0));
    for (let i = 0; i < 10; i++) mcu.step();
    expect(mcu.wdtEnabled).toBe(true);
    mcu.reset('manual');
    expect(mcu.resetCause).toBe('manual');
    expect(mcu.wdtEnabled).toBe(true); // 外部复位关不掉
    expect(mcu.sfr[WDT_CONTR]).toBe(0x20); // 使能保留、溢出标志清 0、分频档保留
    while (mcu.wdtResets === 0) mcu.step();
    expect(mcu.resetCause).toBe('wdt');
    // 复位那一刻计数清 0，但从复位出来狗就在走（程序开头那几条指令也在计时）：
    // 从头 LJMP+MOV 30h+使能写 共 6 拍吃掉 6 个计数 → 第 65536 拍满格
    expect(mcu.cycles).toBe(LIMITS[0]);
  });

  it('冷启动（上电 / 重新装载）才关得掉：reset() 后看门狗是关着的', () => {
    const mcu = makeMcu(new TestIo(), enableAndSpin(0));
    for (let i = 0; i < 10; i++) mcu.step();
    expect(mcu.wdtEnabled).toBe(true);
    mcu.reset(); // 默认 power（冷启动）
    expect(mcu.resetCause).toBe('power');
    expect(mcu.wdtEnabled).toBe(false);
    expect(mcu.sfr[WDT_CONTR]).toBe(0);
    expect(mcu.wdtResets).toBe(0);
    expect(mcu.iram[0x30]).toBe(0); // 冷启动 RAM 清零（与既有 reset 行为一致）
    mcu.step(); // LJMP
    mcu.step(); // MOV 30h,#5Ah —— 程序还没跑到重开看门狗那条（下一条才开）
    expect(mcu.wdtEnabled).toBe(false); // 冷启动把狗关了（程序要自己再开才会再跑）
  });
});

describe('看门狗与空闲模式', () => {
  it('IDLE_WDT=0：空闲时暂停计数，一直睡着也不复位', () => {
    // 40: 开狗（IDLE=0）  43: ORL PCON,#1（进空闲）  46: SJMP（睡醒后的去处）
    const mcu = makeMcu(new TestIo(), [
      ...jumpPad(),
      0x75, 0xe1, 0x20,
      0x43, 0x87, 0x01,
      0x80, 0xfe,
    ]);
    for (let i = 0; i < 4; i++) mcu.step(); // LJMP + 开狗 + ORL PCON
    expect(mcu.snapshot().idle).toBe(true);
    for (let i = 0; i < 100_000; i++) mcu.step(); // 空闲拍，远超 65536
    expect(mcu.wdtResets).toBe(0);
    expect(mcu.snapshot().idle).toBe(true);
  });

  it('IDLE_WDT=1：空闲时照常计数，到点照样复位唤醒', () => {
    const mcu = makeMcu(new TestIo(), [
      ...jumpPad(),
      0x75, 0xe1, 0x28, // IDLE_WDT=1
      0x43, 0x87, 0x01,
      0x80, 0xfe,
    ]);
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.snapshot().idle).toBe(true);
    while (mcu.wdtResets === 0) mcu.step();
    expect(mcu.cycles).toBe(4 + LIMITS[0]);
    expect(mcu.snapshot().idle).toBe(false); // 复位把空闲也清了
    expect(mcu.pc).toBe(0);
  });
});

describe('看门狗回归：别的地址、别的行为不变', () => {
  it('0xC1（STC15 系列的看门狗地址）仍按未建模处理：警告 + 丢弃，狗没开', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [
      ...jumpPad(),
      0x75, 0xc1, 0x35, // MOV 0C1h,#35h —— 不是本系列的看门狗地址
    ]);
    mcu.step();
    mcu.step();
    expect(mcu.wdtEnabled).toBe(false);
    expect(io.warnings.some((w) => w.type === 'unknown-sfr')).toBe(true);
    for (let i = 0; i < 400_000 / 2; i++) mcu.step();
    expect(mcu.wdtResets).toBe(0);
  });

  it('别的未建模 SFR（如 0xC2 ISP_DATA）依旧警告 + 写入丢弃', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [
      ...jumpPad(),
      0x75, 0xc2, 0x55, // MOV 0C2h,#55h
    ]);
    mcu.step();
    mcu.step();
    expect(io.warnings.some((w) => w.type === 'unknown-sfr')).toBe(true);
  });
});

/** 让类型引用 MCS51，避免只有类型被用到时的告警（断言全部走实例） */
export type McuLike = MCS51;
void makeHexSegments;
