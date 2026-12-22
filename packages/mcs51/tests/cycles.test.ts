/**
 * 机器周期表测试：对照 MCS-51 指令表（独立抄一遍期望值，与 src/tables.ts 互为印证）。
 * 另有 ucsim 对拍在 ucsim-diff.test.ts 里做外部交叉验证。
 */
import { describe, expect, it } from 'vitest';
import { OPCODE_CYCLES } from '../src/index';
import { OPCODE_LEN } from '../src/tables';

// 期望表按指令表逐行抄（行 = 0x_0 ~ 0x_F）
const EXPECTED: number[][] = [
  // 0x0_: NOP=1 ACALL=2 LJMP=2 RR=1 INC=1×12
  [1, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x1_: JBC=2 ACALL=2 LCALL=2 RRC=1 DEC=1×12
  [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x2_: JB=2 AJMP=2 RET=2 RL=1 ADD=1×12
  [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x3_: JNB=2 ACALL=2 RETI=2 RLC=1 ADDC=1×12
  [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x4_: JC=2 AJMP=2 ORL dir,A=1 ORL dir,#=2 ORL=1×12
  [2, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x5_: JNC=2 ACALL=2 ANL dir,A=1 ANL dir,#=2 ANL=1×12
  [2, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x6_: JZ=2 AJMP=2 XRL dir,A=1 XRL dir,#=2 XRL=1×12
  [2, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x7_: JNZ=2 ACALL=2 ORL C=2 JMP=2 MOV A,#=1 MOV dir,#=2 MOV @Ri,#=1 MOV Rn,#=1×8
  [2, 2, 2, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0x8_: SJMP=2 AJMP=2 ANL C=2 MOVC=2 DIV=4 MOV dir,dir=2 MOV @Ri=2 MOV Rn=2×8
  [2, 2, 2, 2, 4, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  // 0x9_: MOV DPTR=2 ACALL=2 MOV bit,C=2 MOVC=2 SUBB=1×12
  [2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0xA_: ORL C,/bit=2 AJMP=2 MOV C,bit=1 INC DPTR=2 MUL=4 未定义=1 MOV @Ri=2 MOV Rn=2×8
  [2, 2, 1, 2, 4, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  // 0xB_: ANL C,/bit=2 ACALL=2 CPL bit=1 CPL C=1 CJNE=2×12
  [2, 2, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  // 0xC_: PUSH=2 AJMP=2 CLR bit=1 CLR C=1 SWAP=1 XCH=1×11
  [2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0xD_: POP=2 AJMP=2 SETB bit=1 SETB C=1 DA=1 DJNZ dir=2 XCHD=1 DJNZ Rn=2×8
  [2, 2, 1, 1, 1, 2, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2],
  // 0xE_: MOVX=2×4 CLR A=1 MOV A=1×12
  [2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  // 0xF_: MOVX=2×4 CPL A=1 MOV=1×12
  [2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
];

describe('OPCODE_CYCLES（对照 MCS-51 指令表）', () => {
  it('256 个操作码的周期数与指令表一致', () => {
    for (let hi = 0; hi < 16; hi++) {
      for (let lo = 0; lo < 16; lo++) {
        const op = hi * 16 + lo;
        expect(OPCODE_CYCLES[op], `操作码 0x${op.toString(16).padStart(2, '0')} 周期数`).toBe(EXPECTED[hi][lo]);
      }
    }
  });

  it('关键锚点', () => {
    expect(OPCODE_CYCLES[0x84]).toBe(4); // DIV AB
    expect(OPCODE_CYCLES[0xa4]).toBe(4); // MUL AB
    expect(OPCODE_CYCLES[0xa5]).toBe(1); // 未定义 → NOP
    expect(OPCODE_CYCLES[0xc5]).toBe(1); // XCH A,direct 是直接寻址里唯一的 1 周期例外
    expect(OPCODE_CYCLES[0x05]).toBe(1); // INC direct
    expect(OPCODE_CYCLES[0x15]).toBe(1); // DEC direct
    expect(OPCODE_CYCLES[0xa2]).toBe(1); // MOV C,bit
  });

  it('字节数抽查', () => {
    expect(OPCODE_LEN[0x00]).toBe(1);
    expect(OPCODE_LEN[0x02]).toBe(3); // LJMP
    expect(OPCODE_LEN[0x75]).toBe(3); // MOV direct,#imm
    expect(OPCODE_LEN[0x85]).toBe(3); // MOV direct,direct
    expect(OPCODE_LEN[0x90]).toBe(3); // MOV DPTR,#imm16
    expect(OPCODE_LEN[0xf6]).toBe(1); // MOV @Ri,A
  });
});
