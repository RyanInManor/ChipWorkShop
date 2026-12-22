/**
 * 指令语义单元测试：易错点全覆盖。
 */
import { describe, expect, it } from 'vitest';
import { MCS51 } from '../src/index';
import { makeHexSegments, makeMcu, TestIo } from './helpers';

describe('DA A（十进制调整）', () => {
  it('低半字节进位路径：45+45=8A → 90', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x45, 0x24, 0x45, 0xd4]);
    mcu.step(); // MOV
    mcu.step(); // ADD
    expect(mcu.acc).toBe(0x8a);
    mcu.step(); // DA
    expect(mcu.acc).toBe(0x90);
    expect((mcu.psw & 0x80) !== 0).toBe(false); // CY=0
    expect((mcu.psw & 0x40) !== 0).toBe(false); // AC=0（5+5=0xA 没到 0xF，不置半进位；DA 走的是“低半字节>9”路径）
  });
  it('99+01=9A → 00 且 CY=1', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x99, 0x24, 0x01, 0xd4]);
    mcu.step();
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x00);
    expect((mcu.psw & 0x80) !== 0).toBe(true);
  });
  it('高半字节 >9：30+70=A0 → 00', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x30, 0x24, 0x70, 0xd4]);
    mcu.step();
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x00);
    expect((mcu.psw & 0x80) !== 0).toBe(true);
  });
  it('非法 BCD 角落（≥0xFA）：第一次 +6 的位 7 进位进 CY（对齐真芯片/ucsim）', () => {
    // MOV A,#0FA; DA → A=60h CY=1；MOV A,#0FF; DA → A=65h CY=1
    const mk = (v: number) => {
      const mcu = makeMcu(new TestIo(), [0x74, v, 0xd4]);
      mcu.step();
      mcu.step();
      return mcu;
    };
    const m1 = mk(0xfa);
    expect(m1.acc).toBe(0x60);
    expect((m1.psw & 0x80) !== 0).toBe(true);
    const m2 = mk(0xff);
    expect(m2.acc).toBe(0x65);
    expect((m2.psw & 0x80) !== 0).toBe(true);
    const m3 = mk(0xfe);
    expect(m3.acc).toBe(0x64);
    expect((m3.psw & 0x80) !== 0).toBe(true);
  });
  it('合法 BCD 不调整：12+34=46 保持', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x12, 0x24, 0x34, 0xd4]);
    mcu.step();
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x46);
  });
  it('带旧 CY 的 ADDC：58+44+1=9D → 03 CY=1', () => {
    const mcu = makeMcu(new TestIo(), [0xd3, 0x74, 0x58, 0x34, 0x44, 0xd4]);
    mcu.step(); // SETB C
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x9d);
    mcu.step();
    expect(mcu.acc).toBe(0x03);
    expect((mcu.psw & 0x80) !== 0).toBe(true);
  });
});

describe('CJNE / DJNZ', () => {
  it('CJNE A,#imm：不等跳、CY 方向正确', () => {
    // 0: MOV A,#3 (74 03)  2: CJNE A,#5,+3 → 下一指令地址 5 + 3 = 8
    const mcu = makeMcu(new TestIo(), [0x74, 0x03, 0xb4, 0x05, 0x03, 0x74, 0x11, 0x74, 0x22]);
    mcu.step();
    mcu.step();
    expect(mcu.pc).toBe(0x08); // 不等 → 跳
    expect((mcu.psw & 0x80) !== 0).toBe(true); // 3 < 5 → CY=1
  });
  it('CJNE 相等不跳、CY=0', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x05, 0xb4, 0x05, 0x03, 0x74, 0x11, 0x74, 0x22]);
    mcu.step();
    mcu.step();
    expect(mcu.pc).toBe(0x05); // 相等 → 顺序执行
    expect((mcu.psw & 0x80) !== 0).toBe(false);
  });
  it('CJNE Rn,#imm 大于时不置 CY', () => {
    // 0: MOV R2,#9 (7A 09) 2: CJNE R2,#5,ret
    const mcu = makeMcu(new TestIo(), [0x7a, 0x09, 0xba, 0x05, 0x02, 0x74, 0x11]);
    mcu.step();
    mcu.step();
    expect(mcu.pc).toBe(0x07);
    expect((mcu.psw & 0x80) !== 0).toBe(false); // 9 > 5 → CY=0
  });
  it('DJNZ Rn 减到 0 退出', () => {
    // 0: MOV R0,#3  2: DJNZ R0,-1(→2)
    const mcu = makeMcu(new TestIo(), [0x78, 0x03, 0xd8, 0xfe, 0x74, 0x99]);
    for (let i = 0; i < 5; i++) mcu.step();
    expect(mcu.acc).toBe(0x99); // 走出来了
  });
  it('DJNZ direct（读锁存器路径）', () => {
    // 0: MOV 30h,#2 (75 30 02) 3: DJNZ 30h,-3（自己跳自己）
    const mcu = makeMcu(new TestIo(), [0x75, 0x30, 0x02, 0xd5, 0x30, 0xfd, 0x74, 0x55]);
    mcu.step();
    mcu.step();
    expect(mcu.pc).toBe(0x03); // 2→1 还跳
    mcu.step();
    expect(mcu.pc).toBe(0x06); // 1→0 退出
    expect(mcu.iram[0x30]).toBe(0);
  });
});

describe('MUL / DIV', () => {
  it('MUL 0F*11=FF：A=FF B=00 OV=0 CY=0', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x0f, 0x75, 0xf0, 0x11, 0xa4]);
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.acc).toBe(0xff);
    expect(mcu.b).toBe(0x00);
    expect(mcu.psw & 0x84).toBe(0);
  });
  it('MUL FF*FF=FE01：A=01 B=FE OV=1', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0xff, 0x75, 0xf0, 0xff, 0xa4]);
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.acc).toBe(0x01);
    expect(mcu.b).toBe(0xfe);
    expect((mcu.psw & 0x04) !== 0).toBe(true);
    expect((mcu.psw & 0x80) !== 0).toBe(false);
  });
  it('DIV FD/0A：商 19 余 03', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0xfd, 0x75, 0xf0, 0x0a, 0x84]);
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.acc).toBe(0x19);
    expect(mcu.b).toBe(0x03);
    expect(mcu.psw & 0x84).toBe(0);
  });
  it('DIV 除零：OV=1、A/B 保持原值、CY=0', () => {
    const mcu = makeMcu(new TestIo(), [0xd3, 0x74, 0x05, 0x75, 0xf0, 0x00, 0x84]);
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.acc).toBe(0x05);
    expect(mcu.b).toBe(0x00);
    expect((mcu.psw & 0x04) !== 0).toBe(true); // OV=1
    expect((mcu.psw & 0x80) !== 0).toBe(false); // CY=0（ucs im 实测一致）
  });
});

describe('PUSH / POP / 栈指针', () => {
  it('PUSH ACC/PSW 再 POP 回来（直接地址 E0/D0）', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0xaa, 0xc0, 0xe0, 0xc0, 0xd0, 0xd0, 0xd0, 0xd0, 0xe0]);
    mcu.step();
    expect(mcu.sp).toBe(7);
    mcu.step(); // PUSH ACC
    expect(mcu.sp).toBe(8);
    expect(mcu.iram[8]).toBe(0xaa);
    mcu.step(); // PUSH PSW
    expect(mcu.sp).toBe(9);
    expect(mcu.iram[9]).toBe(mcu.psw);
    mcu.step(); // POP PSW
    mcu.step(); // POP ACC
    expect(mcu.acc).toBe(0xaa);
    expect(mcu.sp).toBe(7);
  });
  it('SP 从 FF 回绕到 00，POP 回绕回来', () => {
    const mcu = makeMcu(new TestIo(), [0x75, 0x81, 0xff, 0x74, 0xbb, 0xc0, 0xe0, 0xd0, 0xe0]);
    mcu.step(); // MOV SP,#FF
    mcu.step();
    mcu.step(); // PUSH ACC
    expect(mcu.sp).toBe(0x00);
    expect(mcu.iram[0]).toBe(0xbb);
    mcu.step(); // POP ACC
    expect(mcu.acc).toBe(0xbb);
    expect(mcu.sp).toBe(0xff);
  });
});

describe('XCH / XCHD / SWAP', () => {
  it('XCH A,@Ri', () => {
    const mcu = makeMcu(new TestIo(), [0x78, 0x30, 0x76, 0x12, 0x74, 0x34, 0xc6]);
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.acc).toBe(0x12);
    expect(mcu.iram[0x30]).toBe(0x34);
  });
  it('XCH A,direct', () => {
    const mcu = makeMcu(new TestIo(), [0x75, 0x40, 0x77, 0x74, 0x99, 0xc5, 0x40]);
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.acc).toBe(0x77);
    expect(mcu.iram[0x40]).toBe(0x99);
  });
  it('XCHD 只换低 4 位', () => {
    const mcu = makeMcu(new TestIo(), [0x78, 0x30, 0x76, 0x3a, 0x74, 0xb7, 0xd6]);
    for (let i = 0; i < 4; i++) mcu.step();
    expect(mcu.acc).toBe(0xba);
    expect(mcu.iram[0x30]).toBe(0x37);
  });
  it('SWAP A', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x12, 0xc4]);
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x21);
  });
});

describe('MOV direct,@Ri（86/87）、MOV direct,Rn（88~8F）、MOV Rn,direct（A8~AF）、MOV @Ri,direct（A6/A7）', () => {
  it('88 90：把 R0 送到 P1（MOV direct,Rn）', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x78, 0x5a, 0x88, 0x90, 0x80, 0xfe]); // MOV R0,#5A; MOV P1,R0
    mcu.step();
    mcu.step();
    expect(io.latch[1]).toBe(0x5a); // 端口锁存器被写入
    expect(mcu.acc).toBe(0); // A 没动
  });
  it('86 90：把 @R0 送到 P1（MOV direct,@Ri）', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x78, 0x30, 0x76, 0x2a, 0x86, 0x90, 0x80, 0xfe]); // MOV R0,#30; MOV @R0,#2A; MOV P1,@R0
    for (let i = 0; i < 3; i++) mcu.step();
    expect(io.latch[1]).toBe(0x2a);
  });
  it('A8 30：把 30h 送到 R0（MOV Rn,direct）', () => {
    const mcu = makeMcu(new TestIo(), [0x75, 0x30, 0x77, 0xa8, 0x30]); // MOV 30h,#77; MOV R0,30h
    mcu.step();
    mcu.step();
    expect(mcu.iram[0]).toBe(0x77); // 组 0 的 R0 = iram[0]
  });
  it('A6 30：把 30h 送到 @R0（MOV @Ri,direct）', () => {
    const mcu = makeMcu(new TestIo(), [0x78, 0x40, 0x75, 0x30, 0x99, 0xa6, 0x30]); // MOV R0,#40; MOV 30h,#99; MOV @R0,30h
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.iram[0x40]).toBe(0x99);
  });
});

describe('LCALL / ACALL / RET / RETI（栈上返回地址）', () => {
  it('LCALL → 子程序 RET 回到下一条指令（高低字节压栈序）', () => {
    // 0: LCALL 0x000A（12 00 0A 00） 4: MOV A,#11  6: SJMP .  A: MOV A,#55  C: RET
    const mcu = makeMcu(new TestIo(), [
      0x12, 0x00, 0x0a,
      0x74, 0x11,
      0x80, 0xfe,
      0x00, 0x00, 0x00,
      0x74, 0x55, // 0x0a: MOV A,#55
      0x22, // 0x0c: RET
    ]);
    mcu.step(); // LCALL：SP=9，栈里 08=0x03（PCL）、09=0x00（PCH）
    expect(mcu.pc).toBe(0x0a);
    expect(mcu.sp).toBe(9);
    expect(mcu.iram[8]).toBe(0x03); // 低字节在前
    expect(mcu.iram[9]).toBe(0x00); // 高字节在后
    mcu.step(); // MOV A,#55
    expect(mcu.acc).toBe(0x55);
    mcu.step(); // RET → 回到 0x0003
    expect(mcu.pc).toBe(0x03);
    expect(mcu.sp).toBe(7);
    mcu.step(); // MOV A,#11（证明回来的是这条，不是跑飞）
    expect(mcu.acc).toBe(0x11);
  });
  it('ACALL（2KB 页内调用）返回正确', () => {
    // 0x40: ACALL 0x0050（41 50 → 页内 11 位地址 0x050）… ACALL 目标 = (PC+2 高 5 位)|a10~0
    const mcu = makeMcu(new TestIo(), [
      ...Array(0x40).fill(0),
      0x11, 0x50, // 0x40: ACALL 0x050（页 0）
      0x74, 0x11, // 0x42: MOV A,#11
      0x80, 0xfe, // 0x44: SJMP
      ...Array(0x50 - 0x46).fill(0),
      0x74, 0x55, // 0x50: MOV A,#55
      0x22, // 0x52: RET
    ]);
    mcu.pc = 0x40;
    mcu.step(); // ACALL
    expect(mcu.pc).toBe(0x50);
    mcu.step(); // MOV A,#55
    mcu.step(); // RET
    expect(mcu.pc).toBe(0x42);
    mcu.step(); // MOV A,#11
    expect(mcu.acc).toBe(0x11);
  });
  it('RETI 返回并允许后续中断（与 RET 的区别是不卡中断级别）', () => {
    const mcu = makeMcu(new TestIo(), []);
    mcu.loadHex(
      makeHexSegments([
        [0x00, [0x02, 0x00, 0x40]],
        [0x0b, [0x74, 0x33, 0x32]], // T0 ISR：MOV A,#33；RETI
        [0x40, [0x80, 0xfe]],
      ]),
    );
    mcu.reset();
    // 手工模拟“中断发生”：直接把返回地址压栈再跳 ISR（等效硬件 LCALL）
    mcu.pc = 0x0b;
    mcu.sp = 9;
    mcu.iram[8] = 0x46; // PCL
    mcu.iram[9] = 0x00; // PCH
    mcu.step(); // MOV A,#33
    expect(mcu.acc).toBe(0x33);
    mcu.step(); // RETI → 回到 0x0046
    expect(mcu.pc).toBe(0x46);
    expect(mcu.sp).toBe(7);
  });
});

describe('MOVC / JMP @A+DPTR', () => {
  it('MOVC A,@A+PC（表紧跟指令后面）', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x02, 0x83, 0x00, 0x00, 0x7b]);
    mcu.step(); // MOV A,#2
    mcu.step(); // MOVC：PC=3，读 code[3+2]=0x7B
    expect(mcu.acc).toBe(0x7b);
  });
  it('MOVC A,@A+DPTR', () => {
    const io = new TestIo();
    const mcu = new MCS51(io);
    mcu.loadHex(makeHexSegments([[0, [0x90, 0x01, 0x00, 0x74, 0x03, 0x93]], [0x100, [0, 0, 0, 0x5a]]]));
    mcu.reset();
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.acc).toBe(0x5a);
  });
  it('JMP @A+DPTR 跳到绝对地址', () => {
    const mcu = makeMcu(new TestIo(), [0x90, 0x00, 0x10, 0x74, 0x00, 0x73, 0x80, 0xfe, 0x80, 0xfe, 0x80, 0xfe, 0x80, 0xfe, 0x80, 0xfe, 0x74, 0x55, 0x80, 0xfe]);
    mcu.step(); // MOV DPTR,#0x0010
    mcu.step(); // MOV A,#0
    mcu.step(); // JMP @A+DPTR → 0x0010
    expect(mcu.pc).toBe(0x10);
    mcu.step(); // MOV A,#55（0x0010 处的指令）
    expect(mcu.acc).toBe(0x55);
  });
});

describe('位操作', () => {
  it('SETB/MOV C 读回 RAM 位区（0x20~0x2F 的 128 位）', () => {
    const mcu = makeMcu(new TestIo(), [0xd2, 0x7f, 0xa2, 0x7f]); // SETB 7Fh; MOV C,7Fh
    mcu.step();
    expect(mcu.iram[0x2f] & 0x80).toBe(0x80);
    mcu.step();
    expect((mcu.psw & 0x80) !== 0).toBe(true);
  });
  it('JBC：位为 1 时跳转并清零；位为 0 时不跳', () => {
    // 0: SETB 00 (D2 00) 2: JBC 00,+3 (10 00 03) → 下一指令地址 5 + 3 = 8
    const mcu = makeMcu(new TestIo(), [0xd2, 0x00, 0x10, 0x00, 0x03, 0x74, 0x11, 0x74, 0x22]);
    mcu.step();
    expect(mcu.iram[0x20] & 1).toBe(1);
    mcu.step();
    expect(mcu.pc).toBe(0x08);
    expect(mcu.iram[0x20] & 1).toBe(0); // JBC 清了位
    // 位为 0：不跳、不清
    const mcu2 = makeMcu(new TestIo(), [0x10, 0x01, 0x03, 0x74, 0x11, 0x74, 0x22]);
    mcu2.step();
    expect(mcu2.pc).toBe(0x03);
  });
  it('ORL C,/bit：位为 0 时 C 置 1', () => {
    const mcu = makeMcu(new TestIo(), [0xa0, 0x01]); // ORL C,/01h（iram[20h] bit1 = 0）
    mcu.step();
    expect((mcu.psw & 0x80) !== 0).toBe(true);
  });
  it('寄存器组切换（PSW RS1/RS0）', () => {
    // MOV PSW,#10h (RS=组2) ; MOV R0,#AA → 写到 iram[10h]
    const mcu = makeMcu(new TestIo(), [0x75, 0xd0, 0x10, 0x78, 0xaa]);
    mcu.step();
    mcu.step();
    expect(mcu.iram[0x10]).toBe(0xaa);
    expect(mcu.iram[0]).toBe(0); // 组0 的 R0 没动
  });
  it('PSW.P 奇偶校验位', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x07]); // 3 个 1 → P=1
    mcu.step();
    expect((mcu.psw & 1) !== 0).toBe(true);
    const mcu2 = makeMcu(new TestIo(), [0x74, 0x03]); // 2 个 1 → P=0
    mcu2.step();
    expect((mcu2.psw & 1) !== 0).toBe(false);
  });
});

describe('读锁存器 vs 读引脚', () => {
  it('MOV A,Px 读引脚（外部拉低时读到 0）', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0xe5, 0x90]);
    mcu.step();
    expect(mcu.acc).toBe(0x00);
    expect(io.latch[1]).toBe(0xff); // 锁存器没动
  });
  it('ANL Px,#imm 读锁存器（FF & 0F = 0F）', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0x53, 0x90, 0x0f]);
    mcu.step();
    expect(io.latch[1]).toBe(0x0f); // 用锁存器算，不是引脚
  });
  it('ORL Px,A / XRL Px,#imm 读锁存器', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0x74, 0xf0, 0x42, 0x90, 0x63, 0x90, 0xff]);
    mcu.step();
    mcu.step(); // ORL 90,A → FF|F0=FF
    expect(io.latch[1]).toBe(0xff);
    mcu.step(); // XRL 90,#FF → 00
    expect(io.latch[1]).toBe(0x00);
  });
  it('INC/DEC Px、DJNZ Px 读锁存器', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0x05, 0x90, 0x15, 0x90, 0xd5, 0x90, 0x01, 0x74, 0x33]);
    mcu.step(); // INC → FF+1=00
    expect(io.latch[1]).toBe(0x00);
    mcu.step(); // DEC → 00-1=FF
    expect(io.latch[1]).toBe(0xff);
    mcu.step(); // DJNZ → FF-1=FE 且跳（引脚是 00，但 DJNZ 读锁存器所以还减）
    expect(io.latch[1]).toBe(0xfe);
    expect(mcu.pc).toBe(0x08);
  });
  it('SETB/CLR/CPL/MOV Px.y,C 写锁存器；JBC 读锁存器', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0xd2, 0x93, 0xd3, 0x92, 0x93, 0xb2, 0x93]);
    mcu.step(); // SETB P1.3
    expect(io.latch[1] & 8).toBe(8);
    mcu.step(); // SETB C
    mcu.step(); // MOV P1.3,C
    expect(io.latch[1] & 8).toBe(8);
    mcu.step(); // CPL P1.3
    expect(io.latch[1] & 8).toBe(0);
    const mcu2 = makeMcu(io, [0xd2, 0x93, 0x10, 0x93, 0x02, 0x74, 0x11]);
    mcu2.step();
    mcu2.step(); // JBC P1.3：锁存器位是 1 → 跳（引脚是 0 也没关系）
    expect(mcu2.pc).toBe(0x07);
  });
  it('MOV C,Px.y / JB 读引脚', () => {
    // 引脚 P1=0x00 → P1.0=0；锁存器 0xFF（位是 1）
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0xa2, 0x90, 0x20, 0x90, 0x02]);
    mcu.step(); // MOV C,P1.0 → 引脚 0
    expect((mcu.psw & 0x80) !== 0).toBe(false);
    mcu.step(); // JB P1.0：引脚 0 → 不跳
    expect(mcu.pc).toBe(0x05);
  });
  it('ANL C,Px.y 读引脚', () => {
    const io = new TestIo({ pinOverride: (p) => (p === 1 ? 0x00 : 0xff) });
    const mcu = makeMcu(io, [0xd3, 0x82, 0x93]);
    mcu.step(); // SETB C
    mcu.step(); // ANL C,P1.3：引脚位 0 → C=0（锁存器位是 1 但不影响）
    expect((mcu.psw & 0x80) !== 0).toBe(false);
  });
});

describe('高 128 字节间接寻址 / 直接寻址落到 SFR', () => {
  it('MOV @Ri 高地址读写（iramSize=256）', () => {
    const mcu = makeMcu(new TestIo(), [0x78, 0x88, 0x74, 0x5a, 0xf6, 0xe6]);
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.iram[0x88]).toBe(0x5a);
    mcu.step(); // MOV A,@R0 读回来
    expect(mcu.acc).toBe(0x5a);
  });
  it('直接寻址 0x80~0xFF 落到 SFR（0x88 = TCON）', () => {
    const mcu = makeMcu(new TestIo(), [0x75, 0x88, 0x33]);
    mcu.step();
    expect(mcu.sfr[0x88]).toBe(0x33); // TCON
    expect(mcu.iram[0x88]).toBe(0); // 高区 RAM 没动
  });
  it('iramSize=128 时高 128 只对直接寻址（SFR）开放，间接读回 FF', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x78, 0x90, 0x74, 0x11, 0xf6, 0xe6, 0x75, 0x90, 0x22], { iramSize: 128 });
    mcu.step();
    mcu.step();
    mcu.step(); // MOV @R0,A → 高区不存在，丢弃
    mcu.step(); // MOV A,@R0 → FF
    expect(mcu.acc).toBe(0xff);
    mcu.step(); // MOV 90h,#22 → P1 锁存器
    expect(io.latch[1]).toBe(0x22);
  });
});

describe('MOVX', () => {
  it('xramSize=0：读回 FF、写丢弃、警告一次', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0xe0, 0xe0, 0xf0]);
    mcu.step();
    expect(mcu.acc).toBe(0xff);
    mcu.step();
    mcu.step(); // 写也警告过一次了
    expect(io.warnings.filter((w) => w.type === 'no-xram').length).toBe(1);
  });
  it('xramSize=512：@DPTR 读写', () => {
    const io = new TestIo();
    // DPTR=0x0100; A=77; 写; A=0; INC DPTR; 写; DPTR=0x0100; 读 → 77
    const mcu = makeMcu(io, [0x90, 0x01, 0x00, 0x74, 0x77, 0xf0, 0x74, 0x00, 0xa3, 0xf0, 0x90, 0x01, 0x00, 0xe0], { xramSize: 512 });
    for (let i = 0; i < 6; i++) mcu.step(); // 写 77 到 0x0100、写 0 到 0x0101
    mcu.step(); // 回 0x0100
    mcu.step();
    expect(mcu.acc).toBe(0x77);
    expect(mcu.xram[0x100]).toBe(0x77);
    expect(mcu.xram[0x101]).toBe(0);
  });
  it('xram 存在但地址越界：读 FF / 写丢弃', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x90, 0x02, 0x00, 0xe0], { xramSize: 512 });
    for (let i = 0; i < 3; i++) mcu.step();
    expect(mcu.acc).toBe(0xff);
  });
  it('MOVX @Ri：高 8 位来自 P2 锁存器', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x75, 0xa0, 0x01, 0x78, 0x00, 0x74, 0x66, 0xf2, 0x74, 0x00, 0xe2], { xramSize: 512 });
    for (let i = 0; i < 4; i++) mcu.step(); // P2=01, R0=00, A=66, MOVX @R0,A → 0x0100
    expect(mcu.xram[0x100]).toBe(0x66);
    mcu.step(); // A=0
    mcu.step(); // MOVX A,@R0
    expect(mcu.acc).toBe(0x66);
  });
});

describe('未定义操作码 / 未建模 SFR', () => {
  it('0xA5 按 NOP 处理（1 周期）且警告一次', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0xa5, 0xa5, 0x74, 0x33]);
    const info = mcu.step();
    expect(info.cycles).toBe(1);
    expect(mcu.pc).toBe(1);
    mcu.step();
    mcu.step();
    expect(mcu.acc).toBe(0x33);
    expect(io.warnings.filter((w) => w.type === 'undefined-opcode').length).toBe(1);
  });
  it('未建模 SFR 读 0 / 写丢弃，警告一次', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0xe5, 0x9a, 0x75, 0x9a, 0x12, 0xe5, 0x9a]);
    mcu.step();
    expect(mcu.acc).toBe(0);
    expect(io.warnings.filter((w) => w.type === 'unknown-sfr').length).toBe(1);
    mcu.step(); // 写 0x9A（不存在）
    mcu.step();
    expect(mcu.acc).toBe(0); // 还是 0
    expect(io.warnings.length).toBe(1); // 不重复报
  });
});

describe('端口写回调时序', () => {
  it('writePort 在指令最后一个机器周期回调，cycle 数正确', () => {
    const io = new TestIo();
    const mcu = makeMcu(io, [0x75, 0x90, 0x00, 0x00, 0x74, 0x55, 0xf5, 0x90]);
    mcu.step(); // MOV P1,#00 → 2 周期，cycle=2
    expect(io.writes.length).toBe(1);
    expect(io.writes[0]).toEqual({ port: 1, value: 0, cycle: 2 });
    mcu.step(); // NOP → cycle=3
    expect(io.writes.length).toBe(1);
    mcu.step(); // MOV A,#55 → cycle=4
    mcu.step(); // MOV P1,A → cycle=5
    expect(io.writes[1]).toEqual({ port: 1, value: 0x55, cycle: 5 });
  });
});

describe('step/run/stop/断点/PC 写', () => {
  it('run() 在断点前停下，step() 无视断点；stop() 在 run 中途生效', () => {
    const mcu = makeMcu(new TestIo(), [0x00, 0x00, 0x74, 0x11]);
    mcu.breakpoints.add(0x02);
    expect(mcu.run(100)).toBe('breakpoint');
    expect(mcu.pc).toBe(0x02);
    mcu.step(); // step 不受断点影响
    expect(mcu.acc).toBe(0x11);
    expect(mcu.run(100)).toBe('budget');
    // stop() 的语义是「叫停正在 run() 的循环」：不在 run 里调用则无效，run 前调用被清掉
    mcu.stop();
    expect(mcu.run(100)).toBe('budget');
    // 用跟踪钩子在第二条指令后叫停
    let n = 0;
    mcu.onInstruction = () => {
      if (++n >= 2) mcu.stop();
    };
    expect(mcu.run(10_000)).toBe('stop');
    expect(n).toBe(2);
  });
  it('手动改 PC', () => {
    const mcu = makeMcu(new TestIo(), [0x00, 0x00, 0x74, 0x44]);
    mcu.pc = 0x02;
    mcu.step();
    expect(mcu.acc).toBe(0x44);
  });
  it('snapshot 字段齐全', () => {
    const mcu = makeMcu(new TestIo(), [0x74, 0x01]);
    mcu.step();
    const s = mcu.snapshot();
    expect(s.pc).toBe(0x02);
    expect(s.acc).toBe(0x01);
    expect(s.sp).toBe(7);
    expect(s.dptr).toBe(0);
    expect(s.flags.p).toBe(true); // 1 个 1 → 奇 → P=1
    expect(s.halted).toBe(false);
    expect(s.idle).toBe(false);
    expect(s.ports[1].latch).toBe(0xff);
    expect(s.ports[1].pin).toBe(0xff);
    expect(s.tcon).toBe(0);
    expect(s.scon).toBe(0);
    expect(s.pcon).toBe(0);
    expect(s.t2con).toBe(0);
    expect(s.th2).toBe(0);
    expect(s.rcap2h).toBe(0);
  });
});
