/**
 * 外设定点测试：定时器 T0/T1/T2、串口时序、中断响应延迟与嵌套、GATE、计数器模式、空闲/掉电。
 * 所有周期数都是精确断言。
 *
 * 周期基准：程序统一是 LJMP 0x0040（2 拍）→ 0x40 处的代码从第 3 拍开始执行
 * （中间的 NOP 雪道只是地址填充，LJMP 直接跳过去，不耗时）。
 */
import { describe, expect, it } from 'vitest';
import { makeHexSegments, makeMcu, TestIo } from './helpers';
import type { MCS51 } from '../src/index';

const FOSC = 11059200; // 默认晶振

/** 单步到指定周期为止（NOP 每条 1 拍，能落在精确周期上） */
function stepTo(mcu: MCS51, cycle: number): void {
  while (mcu.cycles < cycle) mcu.step();
}

/** LJMP 0x0040 + 填充到 0x40 */
function jumpPad(): number[] {
  return [0x02, 0x00, 0x40, ...Array(0x40 - 3).fill(0)];
}

describe('定时器 T0 方式1：溢出周期精确', () => {
  it('初值 0xFC18 → 恰好 1000 个机器周期后 TF0 置位', () => {
    // TMOD 3-4；TH0 5-6；TL0 7-8；SETB TR0 第 9 拍生效 → 第 10~1009 拍共 1000 次加 1
    const mcu = makeMcu(
      new TestIo(),
      [
        ...jumpPad(),
        0x75, 0x89, 0x01, // 40: MOV TMOD,#01（方式1）
        0x75, 0x8c, 0xfc, // 43: MOV TH0,#0FCh
        0x75, 0x8a, 0x18, // 46: MOV TL0,#18h
        0xd2, 0x8c, // 49: SETB TR0（1 拍，第 9 拍结束生效）
        0x30, 0x8d, 0xfa, // 4b: JNB TF0,-6
        0x80, 0xfe, // 4e: SJMP
      ],
    );
    while ((mcu.sfr[0x88] & 0x20) === 0) mcu.step();
    expect(mcu.cycles).toBe(1009);
    expect(mcu.sfr[0x8c]).toBe(0); // 16 位计数器溢出后整体回 0
    expect(mcu.sfr[0x8a]).toBe(0); // TL0 也是 0
  });
});

describe('定时器 T0 方式2：自动重装', () => {
  it('溢出后 TL0 重装 TH0，重装周期精确', () => {
    // TMOD 3-4；TH0 5-6；TL0 7-8；SETB TR0 第 9 拍 → 第 10 拍 FF→00 溢出重装 37h
    const mcu = makeMcu(
      new TestIo(),
      [
        ...jumpPad(),
        0x75, 0x89, 0x02, // 40: MOV TMOD,#02
        0x75, 0x8c, 0x37, // 43: MOV TH0,#37h
        0x75, 0x8a, 0xff, // 46: MOV TL0,#FFh
        0xd2, 0x8c, // 49: SETB TR0
        ...Array(0x30).fill(0), // NOP 雪道（每拍 1 条，方便按拍观察）
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 9);
    expect(mcu.sfr[0x8a]).toBe(0xff); // 还没走
    stepTo(mcu, 10); // 第 10 拍：溢出 → 重装 37h、TF0
    expect(mcu.sfr[0x8a]).toBe(0x37);
    expect((mcu.sfr[0x88] & 0x20) !== 0).toBe(true);
    stepTo(mcu, 209); // 第 209 拍：TL0=0xFE（第 210 拍是 FF，但 SJMP 自旋 2 拍一步，落在 211）
    expect(mcu.sfr[0x8a]).toBe(0xfe);
    stepTo(mcu, 211); // 第 210 拍 FF → 第 211 拍溢出重装（首次溢出后恰 201 拍）
    expect(mcu.sfr[0x8a]).toBe(0x37);
    expect((mcu.sfr[0x88] & 0x20) !== 0).toBe(true);
  });
});

describe('定时器 T0 方式0（13 位）与方式3（拆分）', () => {
  it('方式0：13 位回绕，TL 只用低 5 位', () => {
    // TMOD 3-4；TH0 5-6；TL0 7-8；SETB TR0 第 9 拍 → 第 10 拍 13 位回绕
    const mcu = makeMcu(
      new TestIo(),
      [
        ...jumpPad(),
        0x75, 0x89, 0x00, // MOV TMOD,#00
        0x75, 0x8c, 0xff, // TH0=FF
        0x75, 0x8a, 0x1f, // TL0=1F（13 位值 0x1FFF）
        0xd2, 0x8c, // SETB TR0
        0x00,
        0x00,
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 10);
    expect(mcu.sfr[0x8a]).toBe(0); // TL 低 5 位归 0
    expect(mcu.sfr[0x8c]).toBe(0); // TH0 回 0
    expect((mcu.sfr[0x88] & 0x20) !== 0).toBe(true);
  });
  it('方式3：TL0 用 TR0/TF0，TH0 用 TR1/TF1，各自独立计数', () => {
    // TMOD 3-4；TL0 5-6；TH0 7-8；MOV TCON,#50 第 9-10 拍 → 第 11 拍起计数
    const mcu = makeMcu(
      new TestIo(),
      [
        ...jumpPad(),
        0x75, 0x89, 0x03, // MOV TMOD,#03（T0 方式3）
        0x75, 0x8a, 0xff, // TL0=FF
        0x75, 0x8c, 0xfd, // TH0=FD
        0x75, 0x88, 0x50, // MOV TCON,#50h（TR0=TR1=1）
        0x00,
        0x00,
        0x00,
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 11);
    expect(mcu.sfr[0x8a]).toBe(0); // TL0 FF→00 溢出
    expect((mcu.sfr[0x88] & 0x20) !== 0).toBe(true); // TF0
    expect(mcu.sfr[0x8c]).toBe(0xfe); // TH0 加了 1
    stepTo(mcu, 13);
    expect(mcu.sfr[0x8c]).toBe(0); // TH0 FD→FE→FF→00 第 13 拍溢出
    expect((mcu.sfr[0x88] & 0x80) !== 0).toBe(true); // TF1
  });
});

describe('GATE 门控与计数器模式', () => {
  it('GATE=1：INT0（P3.2）低电平时 T0 停止计数', () => {
    const io = new TestIo({
      pinOverride: (port, cycle) => {
        if (port !== 3) return 0xff;
        const int0 = cycle < 8 || cycle >= 18 ? 1 : 0; // P3.2：8~17 拍为低
        return (0xff & ~(1 << 2)) | (int0 << 2);
      },
    });
    // SETB TR0 第 9 拍生效；INT0 在 8~17 拍为低 → 从第 18 拍起计数
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x89, 0x09, // MOV TMOD,#09（方式1+GATE）
        0x75, 0x8c, 0x00,
        0x75, 0x8a, 0x00,
        0xd2, 0x8c, // SETB TR0
        ...Array(0x30).fill(0),
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 17);
    expect(mcu.sfr[0x8a]).toBe(0);
    stepTo(mcu, 18);
    expect(mcu.sfr[0x8a]).toBe(1);
    stepTo(mcu, 27);
    expect(mcu.sfr[0x8a]).toBe(10);
  });
  it('C/T=1：T0 引脚（P3.4）1→0 跳变后下一周期加 1', () => {
    const io = new TestIo({
      pinOverride: (port, cycle) => {
        if (port !== 3) return 0xff;
        const t0pin = cycle % 4 < 2 ? 1 : 0; // 每 4 拍：高高低低
        return (0xff & ~(1 << 4)) | (t0pin << 4);
      },
    });
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x89, 0x05, // MOV TMOD,#05（方式1+C/T）
        0x75, 0x8c, 0x00,
        0x75, 0x8a, 0x00,
        0xd2, 0x8c, // SETB TR0 第 9 拍生效
        ...Array(0x30).fill(0),
        0x80, 0xfe,
      ],
    );
    // 引脚 c%4<2 为高：第 7 拍识别 6→7 跳变（挂起），第 10 拍（TR0 生效后第一个可加拍的下一拍）加 1；
    // 第 10 拍识别 9→10 跳变 → 第 11 拍加 1；第 14 拍识别 → 第 15 拍加 1……
    stepTo(mcu, 10);
    expect(mcu.sfr[0x8a]).toBe(1);
    stepTo(mcu, 11);
    expect(mcu.sfr[0x8a]).toBe(2);
    stepTo(mcu, 15);
    expect(mcu.sfr[0x8a]).toBe(3);
    stepTo(mcu, 19);
    expect(mcu.sfr[0x8a]).toBe(4);
  });
});

describe('串口方式1 发送：9600 波特逐位时序', () => {
  it('T1 方式2 TH1=FD、SMOD=0：每位 96 个机器周期（=1152 时钟），TI 在停止位发完后置位', () => {
    const io = new TestIo();
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x89, 0x20, // 40: MOV TMOD,#20（T1 方式2）
        0x75, 0x8d, 0xfd, // 43: MOV TH1,#FDh
        0x75, 0x98, 0x40, // 46: MOV SCON,#40h（方式1）
        0xd2, 0x8e, // 49: SETB TR1
        0x75, 0x99, 0x55, // 4b: MOV SBUF,#55h
        0x80, 0xfe, // 4e: SJMP
      ],
    );
    while ((io.tx.length < 10 || (mcu.sfr[0x98] & 2) === 0) && mcu.cycles < 100_000) mcu.step();
    expect(FOSC / 96 / 12).toBe(9600); // 96 拍 × 12 时钟 = 1152 时钟/位
    expect(io.tx.length).toBe(10); // 起始位 + 8 数据位（0x55 逐位翻转）+ 停止位
    const want = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1]; // 起始位 + 0x55 低位先发 + 停止位
    io.tx.forEach((e, i) => expect(e.level).toBe(want[i]));
    expect(io.tx[0].level).toBe(0);
    for (let i = 1; i < io.tx.length; i++) {
      expect(io.tx[i].cycle - io.tx[i - 1].cycle).toBe(96);
    }
    expect(io.tx[9].cycle - io.tx[0].cycle).toBe(9 * 96); // 整帧 10 位
    // TI 在停止位时段结束（最后边沿 + 96 拍，允许所在指令 ≤2 拍误差）
    while ((mcu.sfr[0x98] & 2) === 0 && mcu.cycles < 200_000) mcu.step();
    expect(mcu.cycles - io.tx[9].cycle).toBeGreaterThanOrEqual(96);
    expect(mcu.cycles - io.tx[9].cycle).toBeLessThanOrEqual(98);
  });
});

describe('串口方式1 接收：按位中心采样', () => {
  it('RXD 收到 0xA5 → SBUF=0xA5、RI 在停止位中心置位', () => {
    const BIT = 96; // 9600 波特（T1 方式2、TH1=FD）
    const S0 = 5000; // 起始位下降沿周期
    const io = new TestIo({
      serialRx: (c) => {
        if (c < S0) return 1;
        const t = c - S0;
        if (t < BIT) return 0; // 起始位
        const bit = Math.floor(t / BIT) - 1;
        if (bit >= 8) return 1; // 停止位
        return ((0xa5 >> bit) & 1) as 0 | 1; // 数据位，低位先发
      },
    });
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x89, 0x20, // 40: MOV TMOD,#20（T1 方式2）
        0x75, 0x8d, 0xfd, // 43: MOV TH1,#FDh（9600）
        0x75, 0x98, 0x50, // 46: MOV SCON,#50h（方式1+REN）
        0x80, 0xfe, // 49: SJMP
      ],
    );
    while ((mcu.sfr[0x98] & 1) === 0 && mcu.cycles < 60_000) mcu.step();
    expect(mcu.sfr[0x99]).toBe(0xa5);
    // RI 在停止位中心（S0 + 9.5×96 = S0+912）置位，允许所在指令 2 拍误差
    expect(mcu.cycles).toBeGreaterThanOrEqual(S0 + 912);
    expect(mcu.cycles).toBeLessThanOrEqual(S0 + 913);
  });
});

describe('串口方式2 发送：固定波特率 fosc/64', () => {
  it('SMOD=0：起始位到 TI 恰 54 拍（10 个位时段 × 64/12）', () => {
    const io = new TestIo();
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x98, 0x80, // 40: MOV SCON,#80h（方式2）3-4 拍
        0x75, 0x99, 0x00, // 43: MOV SBUF,#00 → 写完于第 6 拍（W=6）
        0x80, 0xfe,
      ],
    );
    let w = -1;
    mcu.onInstruction = (info) => {
      if (info.pc === 0x43) w = mcu.cycles;
    };
    while ((mcu.sfr[0x98] & 2) === 0 && mcu.cycles < 5000) mcu.step();
    expect(w).toBe(6);
    expect(io.tx.length).toBe(2); // 0x00：起始位 0、停止位 1（数据全 0 无新边沿）
    expect(io.tx[0].level).toBe(0);
    expect(io.tx[0].cycle).toBe(w + 6); // 相位累加 12/拍，第 6 拍累计 72 ≥ 64 → 起始位
    expect(io.tx[1].cycle).toBe(w + 59); // 停止位（11 个时段中的第 11 个）
    expect(mcu.sfr[0x98] & 2).not.toBe(0); // TI
    expect(mcu.cycles).toBeGreaterThanOrEqual(w + 64); // 11×64/12 → 第 64 拍计满
    expect(mcu.cycles).toBeLessThanOrEqual(w + 65);
  });
});

describe('串口方式0：移位时钟与 TI', () => {
  it('TI 在 16 个时钟边沿（每拍 1 个）后置位', () => {
    const io = new TestIo();
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0x98, 0x00, // 40: MOV SCON,#00（方式0）3-4 拍
        0x75, 0x99, 0xaa, // 43: MOV SBUF,#AA → 写完 W=6
        0x80, 0xfe,
      ],
    );
    let w = -1;
    mcu.onInstruction = (info) => {
      if (info.pc === 0x43) w = mcu.cycles;
    };
    while ((mcu.sfr[0x98] & 2) === 0 && mcu.cycles < 2000) mcu.step();
    expect(w).toBe(6);
    expect(io.tx.length).toBe(16); // 每拍翻转（近似移位时钟）
    expect(mcu.cycles).toBeGreaterThanOrEqual(w + 16);
    expect(mcu.cycles).toBeLessThanOrEqual(w + 17);
  });
});

describe('中断响应延迟', () => {
  /** 配 T0 方式1 计 2 拍（TH=FF TL=FE）；before=SETB 前的指令，after=SETB 后、NOP 雪道前的指令 */
  function latencyCase(before: number[], after: number[]): { tf0: number; isr: number } {
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      makeHexSegments([
        [0x00, [0x02, 0x00, 0x40]],
        [0x0b, [0x32]], // T0 向量：RETI
        [
          0x40,
          [
            0x75, 0x89, 0x01, // MOV TMOD,#01（3-4）
            0x75, 0x8c, 0xff, // MOV TH0,#FF（5-6）
            0x75, 0x8a, 0xfe, // MOV TL0,#FE（7-8）
            0x75, 0xa8, 0x82, // MOV IE,#82h（9-10）
            ...before,
            0xd2, 0x8c, // SETB TR0
            ...after,
            0x00, 0x00, 0x00, 0x00, // NOP ×4
            0x80, 0xfe, // SJMP
          ],
        ],
      ]),
    );
    mcu.reset();
    let setbEnd = -1;
    let isr = -1;
    mcu.onInstruction = (info) => {
      if (info.op === 0xd2 && setbEnd < 0) setbEnd = mcu.cycles; // SETB TR0 的结束拍
      // 钩子在指令结束后触发；ISR 首条（RETI，2 拍）的起始拍 = 结束拍 - 拍数 + 1
      if (info.pc === 0x0b && isr < 0) isr = mcu.cycles - info.cycles + 1;
    };
    while (isr < 0 && mcu.cycles < 5000) mcu.step();
    return { tf0: setbEnd + 2, isr }; // TF0 在 SETB 结束后第 2 拍置位
  }

  it('最快路径：溢出后指令边界 → 3 个机器周期', () => {
    const { tf0, isr } = latencyCase([], []);
    expect(isr - tf0).toBe(3);
  });

  it('溢出发生在 MUL（4 周期）内：延迟 5 个机器周期，落在 3~8 内', () => {
    // MOV A 11-12；MOV B 13-14；SETB TR0 第 15 拍结束 → 溢出于第 17 拍（MUL 16~19 的第 2 拍内）
    // 边界在 19 → LCALL 20-21 → ISR 首条在 22 → 22-17 = 5
    const { tf0, isr } = latencyCase(
      [0x74, 0x01, 0x75, 0xf0, 0x01], // MOV A,#1; MOV B,#1
      [0xa4], // MUL AB（4 拍）
    );
    expect(isr - tf0).toBe(5);
  });
});

describe('中断嵌套 / RETI / 硬件清标志', () => {
  /** T0 溢出（20 拍周期）先进 ISR（8 个 NOP + RETI），T1（25 拍周期）在其间溢出 */
  function nestCase(ipHigh: boolean): { events: string[]; spAtT1: number; retPcT1: number } {
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      makeHexSegments([
        [0x00, [0x02, 0x00, 0x40]],
        [0x0b, [...Array(8).fill(0), 0x32]], // T0 ISR：8 个 NOP + RETI（0x0B~0x14）
        [0x1b, [0x32]], // T1 ISR：RETI
        [
          0x40,
          [
            0x75, 0x89, 0x11, // MOV TMOD,#11h（3-4）
            0x75, 0x8c, 0xff, // TH0=FF（5-6）
            0x75, 0x8a, 0xec, // TL0=EC（7-8：20 拍周期）
            0x75, 0x8d, 0xff, // TH1=FF（9-10）
            0x75, 0x8b, 0xe7, // TL1=E7（11-12：25 拍周期）
            0x75, 0xa8, 0x8a, // MOV IE,#8Ah（13-14）
            0x75, 0xb8, ipHigh ? 0x08 : 0x00, // MOV IP（15-16）
            0xd2, 0x8c, // SETB TR0（第 17 拍生效 → 溢出于 37）
            0xd2, 0x8e, // SETB TR1（第 18 拍生效 → 溢出于 43）
            0x80, 0xfe, // SJMP
          ],
        ],
      ]),
    );
    mcu.reset();
    const events: string[] = [];
    let spAtT1 = -1;
    let retPcT1 = -1;
    mcu.onInstruction = (info) => {
      if (info.pc === 0x0b && !events.includes('T0enter')) events.push('T0enter');
      if (info.pc === 0x1b && !events.includes('T1enter')) {
        // 钩子在 T1 的 RETI 执行完之后触发：sp 已弹回，栈里残留的 (sp+1, sp+2) 就是返回地址
        events.push('T1enter');
        spAtT1 = mcu.sp;
        retPcT1 = (mcu.iram[mcu.sp + 2] << 8) | mcu.iram[mcu.sp + 1];
      }
      if (info.pc === 0x13 && events.includes('T1enter') && !events.includes('T1done')) events.push('T1done'); // T0 的 RETI（0x13，T1 返回后执行）
      if (info.pc === 0x13 && !events.includes('T1enter') && !events.includes('T0done')) events.push('T0done'); // 没有 T1 打断时
    };
    for (let i = 0; i < 400; i++) mcu.step(); // 固定步数，让嵌套/返回全部发生完
    return { events, spAtT1, retPcT1 };
  }

  it('高优先级 T1 打断低优先级 T0；RETI 逐层返回', () => {
    const { events, spAtT1, retPcT1 } = nestCase(true);
    expect(events[0]).toBe('T0enter');
    expect(events[1]).toBe('T1enter'); // T1 在 T0 ISR 里打断
    expect(events.indexOf('T1done')).toBeGreaterThan(0); // T0 的 RETI 在 T1 返回之后
    expect(spAtT1).toBe(0x09); // T1 的 RETI 弹完两层栈：7+2+2-2
    expect(retPcT1).toBeGreaterThanOrEqual(0x0c); // 返回地址在 T0 ISR 的 NOP 区
    expect(retPcT1).toBeLessThanOrEqual(0x13);
  });

  it('同级不打断：T1 等 T0 的 RETI 结束才响应', () => {
    const { events, spAtT1 } = nestCase(false);
    expect(events[0]).toBe('T0enter');
    // 顺序：T0 进 ISR → T0 的 RETI 退出（T1 一直没进来）→ T1 才被响应
    expect(events.indexOf('T0done')).toBeGreaterThan(0);
    expect(events.indexOf('T1enter')).toBeGreaterThan(events.indexOf('T0done'));
    expect(spAtT1).toBe(0x07); // T1 的 RETI 弹完：只剩基础栈
  });

  it('TF0 响应时被硬件清零（进入 ISR 前是 1，进来就是 0）', () => {
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      makeHexSegments([
        [0x00, [0x02, 0x00, 0x40]],
        [0x0b, [0x32]],
        [
          0x40,
          [
            0x75, 0x89, 0x01,
            0x75, 0x8c, 0xff,
            0x75, 0x8a, 0xfe,
            0x75, 0xa8, 0x82,
            0xd2, 0x8c, // SETB TR0（第 11 拍）→ 溢出于 13
            0x80, 0xfe,
          ],
        ],
      ]),
    );
    mcu.reset();
    let tf0Cycle = -1;
    let isrCycle = -1;
    mcu.onInstruction = (info) => {
      if (info.op === 0xd2 && tf0Cycle < 0) tf0Cycle = mcu.cycles + 2; // 溢出拍
      if (info.pc === 0x0b && isrCycle < 0) isrCycle = mcu.cycles - info.cycles + 1;
    };
    let guard = 0;
    while ((isrCycle < 0 || tf0Cycle < 0) && guard++ < 200) mcu.step();
    expect(tf0Cycle).toBe(13);
    expect(isrCycle - tf0Cycle).toBe(3); // 响应延迟
    expect((mcu.sfr[0x88] & 0x20) === 0).toBe(true); // 进 ISR 后 TF0 已被硬件清掉
  });
});

describe('定时器 T2（8052）', () => {
  it('自动重装：4 拍后首次溢出、TF2 置位、TL2/TH2 重装，之后每 8 拍一次', () => {
    // RCAP2H 3-4；RCAP2L 5-6；TH2 7-8；TL2 9-10；T2CON 11-12 → 第 13 拍起计数
    const mcu = makeMcu(
      new TestIo(),
      [
        ...jumpPad(),
        0x75, 0xcb, 0xff, // MOV RCAP2H,#FF
        0x75, 0xca, 0xf8, // MOV RCAP2L,#F8（8 拍周期）
        0x75, 0xcd, 0xff, // MOV TH2,#FF
        0x75, 0xcc, 0xfc, // MOV TL2,#FC（4 拍后溢出）
        0x75, 0xc8, 0x04, // MOV T2CON,#04（TR2=1，自动重装）
        0x00, 0x00, 0x00, 0x00,
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 15);
    expect((mcu.sfr[0xc8] & 0x80) === 0).toBe(true);
    expect(mcu.sfr[0xcc]).toBe(0xff);
    stepTo(mcu, 16); // 第 16 拍溢出
    expect((mcu.sfr[0xc8] & 0x80) !== 0).toBe(true); // TF2
    expect(mcu.sfr[0xcc]).toBe(0xf8); // 重装
    expect(mcu.sfr[0xcd]).toBe(0xff);
    stepTo(mcu, 24); // 下一次溢出：第 24 拍
    expect(mcu.sfr[0xcc]).toBe(0xf8);
    expect((mcu.sfr[0xc8] & 0x80) !== 0).toBe(true);
  });

  it('捕获：T2EX（P1.1）下降沿 → RCAP2 装入 TH2/TL2、EXF2 置位（TR2=0 也能捕获）', () => {
    const io = new TestIo({
      pinOverride: (port, cycle) => {
        if (port !== 1) return 0xff;
        const t2ex = cycle < 30 ? 1 : 0; // 第 30 拍下降沿
        return (0xff & ~(1 << 1)) | (t2ex << 1);
      },
    });
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0xcd, 0x12, // MOV TH2,#12
        0x75, 0xcc, 0x34, // MOV TL2,#34
        0x75, 0xc8, 0x09, // MOV T2CON,#09h（EXEN2+CP/RL=捕获，TR2=0）
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00,
        0x80, 0xfe,
      ],
    );
    stepTo(mcu, 30);
    expect(mcu.sfr[0xcb]).toBe(0x12); // RCAP2H = TH2
    expect(mcu.sfr[0xca]).toBe(0x34); // RCAP2L = TL2
    expect((mcu.sfr[0xc8] & 0x40) !== 0).toBe(true); // EXF2
    expect((mcu.sfr[0xc8] & 0x80) === 0).toBe(true); // 没有 TF2
  });

  it('波特率发生器：RCAP=FFFB（6 拍溢出）→ 位时长 96 拍（9600 波特），TF2/EXF2 不置位', () => {
    const io = new TestIo();
    const mcu = makeMcu(
      io,
      [
        ...jumpPad(),
        0x75, 0xcb, 0xff, // RCAP2H=FF
        0x75, 0xca, 0xfa, // RCAP2L=FA（65536-65530=6 拍周期）
        0x75, 0xcd, 0xff, // TH2=FF（先装好初值）
        0x75, 0xcc, 0xfa, // TL2=FA
        0x75, 0xc8, 0x34, // T2CON=#34（RCLK+TCLK+TR2）11-12 拍 → 第 13 拍溢出
        0x75, 0x98, 0x40, // SCON=#40（方式1）13-14
        0x75, 0x99, 0x55, // SBUF=#55 → 写完 W=16
        0x80, 0xfe,
      ],
    );
    while (io.tx.length < 10 && mcu.cycles < 5000) mcu.step();
    expect(io.tx.length).toBe(10);
    for (let i = 1; i < io.tx.length; i++) {
      expect(io.tx[i].cycle - io.tx[i - 1].cycle).toBe(96); // 16 × 6 拍
    }
    stepTo(mcu, mcu.cycles + 300);
    expect(mcu.sfr[0xc8] & 0xc0).toBe(0); // 波特率模式不置 TF2/EXF2
    expect(FOSC / 96 / 12).toBe(9600);
  });
});

describe('空闲与掉电', () => {
  it('IDL：CPU 停、定时器继续走，已使能中断唤醒且不跳向量，唤醒后回到下一条指令', () => {
    // TMOD 3-4；TH0 5-6；TL0 7-8；IE 9-10；SETB TR0 11；ORL PCON 12-13 → 第 13 拍进空闲
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      makeHexSegments([
        [0x00, [0x02, 0x00, 0x40]],
        [
          0x40,
          [
            0x75, 0x89, 0x02, // MOV TMOD,#02（T0 方式2）
            0x75, 0x8c, 0xfd, // TH0=FD
            0x75, 0x8a, 0xfd, // TL0=FD（3 拍溢出）
            0x75, 0xa8, 0x02, // MOV IE,#02h（只开 ET0，EA=0 → 不跳向量）
            0xd2, 0x8c, // SETB TR0（第 11 拍生效）
            0x43, 0x87, 0x01, // ORL PCON,#01（12-13 拍 → 进空闲）
            0x80, 0xfe, // 51: SJMP（唤醒后回到这里）
          ],
        ],
      ]),
    );
    mcu.reset();
    while (!mcu.snapshot().idle && mcu.cycles < 100) mcu.step();
    expect(mcu.snapshot().idle).toBe(true);
    const idleStart = mcu.cycles;
    mcu.step(); // 空闲中 step() 推进一拍，外设继续跑
    expect(mcu.cycles).toBe(idleStart + 1);
    let guard = 0;
    while (mcu.snapshot().idle && guard++ < 100) mcu.step();
    expect(mcu.snapshot().idle).toBe(false);
    expect(mcu.cycles).toBe(14); // 第 14 拍 TF0 置位并唤醒
    expect(mcu.pc).toBe(0x51); // 回到 SJMP（没有跳 0x0B）
    expect((mcu.sfr[0x88] & 0x20) !== 0).toBe(true); // TF0 是唤醒源，还挂着
    expect(mcu.sfr[0x8a]).toBe(0xfd); // 方式2 已重装
  });

  it('PD：halted=true，run() 返回 halted，周期冻结', () => {
    const mcu = makeMcu(new TestIo(), [0x43, 0x87, 0x02, 0x00, 0x80, 0xfe]); // ORL PCON,#02
    mcu.step();
    expect(mcu.halted).toBe(true);
    const c = mcu.cycles;
    expect(mcu.run(1000)).toBe('halted');
    expect(mcu.cycles).toBe(c);
    const info = mcu.step();
    expect(info.cycles).toBe(0);
  });
});
