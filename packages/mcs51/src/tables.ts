/**
 * 8051/8052 静态表：操作码字节数 / 机器周期数、SFR 存在集合、复位值、反汇编用名字。
 */

/** 每个操作码占用的机器周期数（1 / 2 / 4；MUL=0xA4、DIV=0x84 是 4）。0xA5 未定义，按 NOP 处理（1 周期）。 */
export const OPCODE_CYCLES: Uint8Array = new Uint8Array(256);
/** 每个操作码的字节数 */
export const OPCODE_LEN: Uint8Array = new Uint8Array(256);

// ---- 程序化填表（一条家族一个调用，避免手抄 256 项出错）----
const put = (op: number, cycles: number, len: number): void => {
  OPCODE_CYCLES[op] = cycles;
  OPCODE_LEN[op] = len;
};
const putRange = (from: number, to: number, cycles: number, len: number): void => {
  for (let op = from; op <= to; op++) put(op, cycles, len);
};
/** @Ri 一对操作码：base=R0 版本、base+1=R1 版本 */
const putPair = (base: number, cycles: number, len: number): void => {
  put(base, cycles, len);
  put(base + 1, cycles, len);
};

put(0x00, 1, 1); // NOP
put(0x01, 2, 2); // ACALL page0
put(0x02, 2, 3); // LJMP addr16
put(0x03, 1, 1); // RR A
put(0x04, 1, 1); // INC A
put(0x05, 1, 2); // INC direct
putPair(0x06, 1, 1); // INC @Ri
putRange(0x08, 0x0f, 1, 1); // INC Rn
put(0x10, 2, 3); // JBC bit,rel
put(0x11, 2, 2); // ACALL page1
put(0x12, 2, 3); // LCALL addr16
put(0x13, 1, 1); // RRC A
put(0x14, 1, 1); // DEC A
put(0x15, 1, 2); // DEC direct
putPair(0x16, 1, 1); // DEC @Ri
putRange(0x18, 0x1f, 1, 1); // DEC Rn

put(0x20, 2, 3); // JB bit,rel
put(0x21, 2, 2); // AJMP page1
put(0x22, 2, 1); // RET
put(0x23, 1, 1); // RL A
put(0x24, 1, 2); // ADD A,#imm
put(0x25, 1, 2); // ADD A,direct
putPair(0x26, 1, 1); // ADD A,@Ri
putRange(0x28, 0x2f, 1, 1); // ADD A,Rn

put(0x30, 2, 3); // JNB bit,rel
put(0x31, 2, 2); // ACALL page2
put(0x32, 2, 1); // RETI
put(0x33, 1, 1); // RLC A
put(0x34, 1, 2); // ADDC A,#imm
put(0x35, 1, 2); // ADDC A,direct
putPair(0x36, 1, 1); // ADDC A,@Ri
putRange(0x38, 0x3f, 1, 1); // ADDC A,Rn

put(0x40, 2, 2); // JC rel
put(0x41, 2, 2); // AJMP page2
put(0x42, 1, 2); // ORL direct,A
put(0x43, 2, 3); // ORL direct,#imm
put(0x44, 1, 2); // ORL A,#imm
put(0x45, 1, 2); // ORL A,direct
putPair(0x46, 1, 1); // ORL A,@Ri
putRange(0x48, 0x4f, 1, 1); // ORL A,Rn

put(0x50, 2, 2); // JNC rel
put(0x51, 2, 2); // ACALL page3
put(0x52, 1, 2); // ANL direct,A
put(0x53, 2, 3); // ANL direct,#imm
put(0x54, 1, 2); // ANL A,#imm
put(0x55, 1, 2); // ANL A,direct
putPair(0x56, 1, 1); // ANL A,@Ri
putRange(0x58, 0x5f, 1, 1); // ANL A,Rn

put(0x60, 2, 2); // JZ rel
put(0x61, 2, 2); // AJMP page3
put(0x62, 1, 2); // XRL direct,A
put(0x63, 2, 3); // XRL direct,#imm
put(0x64, 1, 2); // XRL A,#imm
put(0x65, 1, 2); // XRL A,direct
putPair(0x66, 1, 1); // XRL A,@Ri
putRange(0x68, 0x6f, 1, 1); // XRL A,Rn

put(0x70, 2, 2); // JNZ rel
put(0x71, 2, 2); // ACALL page4
put(0x72, 2, 2); // ORL C,bit
put(0x73, 2, 1); // JMP @A+DPTR
put(0x74, 1, 2); // MOV A,#imm
put(0x75, 2, 3); // MOV direct,#imm
putPair(0x76, 1, 2); // MOV @Ri,#imm
putRange(0x78, 0x7f, 1, 2); // MOV Rn,#imm

put(0x80, 2, 2); // SJMP rel
put(0x81, 2, 2); // AJMP page4
put(0x82, 2, 2); // ANL C,bit
put(0x83, 2, 1); // MOVC A,@A+PC
put(0x84, 4, 1); // DIV AB
put(0x85, 2, 3); // MOV direct,direct
putPair(0x86, 2, 2); // MOV @Ri,direct
putRange(0x88, 0x8f, 2, 2); // MOV Rn,direct

put(0x90, 2, 3); // MOV DPTR,#imm16
put(0x91, 2, 2); // ACALL page5
put(0x92, 2, 2); // MOV bit,C
put(0x93, 2, 1); // MOVC A,@A+DPTR
put(0x94, 1, 2); // SUBB A,#imm
put(0x95, 1, 2); // SUBB A,direct
putPair(0x96, 1, 1); // SUBB A,@Ri
putRange(0x98, 0x9f, 1, 1); // SUBB A,Rn

put(0xa0, 2, 2); // ORL C,/bit
put(0xa1, 2, 2); // AJMP page5
put(0xa2, 1, 2); // MOV C,bit
put(0xa3, 2, 1); // INC DPTR
put(0xa4, 4, 1); // MUL AB
put(0xa5, 1, 1); // 未定义操作码，按 NOP 处理
putPair(0xa6, 2, 2); // MOV @Ri,direct
putRange(0xa8, 0xaf, 2, 2); // MOV Rn,direct

put(0xb0, 2, 2); // ANL C,/bit
put(0xb1, 2, 2); // ACALL page6
put(0xb2, 1, 2); // CPL bit
put(0xb3, 1, 1); // CPL C
put(0xb4, 2, 3); // CJNE A,#imm,rel
put(0xb5, 2, 3); // CJNE A,direct,rel
putPair(0xb6, 2, 3); // CJNE @Ri,#imm,rel
putRange(0xb8, 0xbf, 2, 3); // CJNE Rn,#imm,rel

put(0xc0, 2, 2); // PUSH direct
put(0xc1, 2, 2); // AJMP page6
put(0xc2, 1, 2); // CLR bit
put(0xc3, 1, 1); // CLR C
put(0xc4, 1, 1); // SWAP A
put(0xc5, 1, 2); // XCH A,direct
putPair(0xc6, 1, 1); // XCH A,@Ri
putRange(0xc8, 0xcf, 1, 1); // XCH A,Rn

put(0xd0, 2, 2); // POP direct
put(0xd1, 2, 2); // AJMP page7
put(0xd2, 1, 2); // SETB bit
put(0xd3, 1, 1); // SETB C
put(0xd4, 1, 1); // DA A
put(0xd5, 2, 3); // DJNZ direct,rel
putPair(0xd6, 1, 1); // XCHD A,@Ri
putRange(0xd8, 0xdf, 2, 2); // DJNZ Rn,rel

put(0xe0, 2, 1); // MOVX A,@DPTR
put(0xe1, 2, 2); // AJMP page7
putPair(0xe2, 2, 1); // MOVX A,@Ri
put(0xe4, 1, 1); // CLR A
put(0xe5, 1, 2); // MOV A,direct
putPair(0xe6, 1, 1); // MOV A,@Ri
putRange(0xe8, 0xef, 1, 1); // MOV A,Rn

put(0xf0, 2, 1); // MOVX @DPTR,A
put(0xf1, 2, 2); // ACALL page7
putPair(0xf2, 2, 1); // MOVX @Ri,A
put(0xf4, 1, 1); // CPL A
put(0xf5, 1, 2); // MOV direct,A
putPair(0xf6, 1, 1); // MOV @Ri,A
putRange(0xf8, 0xff, 1, 1); // MOV Rn,A

/** 内核建模的 SFR 地址集合（经典 8052 的 27 个 + STC89C52RC 的看门狗控制寄存器 WDT_CONTR） */
export const SFR_EXIST: ReadonlySet<number> = new Set([
  0x80, 0x81, 0x82, 0x83, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8d,
  0x90, 0x98, 0x99, 0xa0, 0xa8, 0xb0, 0xb8, 0xc8, 0xca, 0xcb, 0xcc, 0xcd,
  0xd0, 0xe0, 0xe1, 0xf0,
]);

/** 端口锁存器的 SFR 地址（P0~P3） */
export const PORT_ADDRS: readonly number[] = [0x80, 0x90, 0xa0, 0xb0];

/** SFR 复位值（没有列出的都是 0） */
export const SFR_RESET: ReadonlyMap<number, number> = new Map([
  [0x80, 0xff],
  [0x81, 0x07],
  [0x90, 0xff],
  [0xa0, 0xff],
  [0xb0, 0xff],
]);

/** 反汇编用的 SFR 名字（直接寻址字节 0x80~0xFF） */
export const SFR_NAMES: ReadonlyMap<number, string> = new Map([
  [0x80, 'P0'], [0x81, 'SP'], [0x82, 'DPL'], [0x83, 'DPH'], [0x87, 'PCON'],
  [0x88, 'TCON'], [0x89, 'TMOD'], [0x8a, 'TL0'], [0x8b, 'TL1'], [0x8c, 'TH0'], [0x8d, 'TH1'],
  [0x90, 'P1'], [0x98, 'SCON'], [0x99, 'SBUF'], [0xa0, 'P2'], [0xa8, 'IE'], [0xb0, 'P3'],
  [0xb8, 'IP'], [0xc8, 'T2CON'], [0xca, 'RCAP2L'], [0xcb, 'RCAP2H'], [0xcc, 'TL2'],
  [0xcd, 'TH2'], [0xd0, 'PSW'], [0xe0, 'ACC'], [0xe1, 'WDT_CONTR'], [0xf0, 'B'],
]);

/** 反汇编用的位名字（位地址 0x80~0xFF 是 SFR 位；0x00~0x7F 是 RAM 位，不命名） */
export const BIT_NAMES: ReadonlyMap<number, string> = new Map([
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0x80 + i, `P0.${i}`] as [number, string]),
  [0x88, 'IT0'], [0x89, 'IE0'], [0x8a, 'IT1'], [0x8b, 'IE1'], [0x8c, 'TR0'], [0x8d, 'TF0'], [0x8e, 'TR1'], [0x8f, 'TF1'],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0x90 + i, `P1.${i}`] as [number, string]),
  [0x98, 'RI'], [0x99, 'TI'], [0x9a, 'RB8'], [0x9b, 'TB8'], [0x9c, 'REN'], [0x9d, 'SM2'], [0x9e, 'SM1'], [0x9f, 'SM0'],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0xa0 + i, `P2.${i}`] as [number, string]),
  [0xa8, 'EX0'], [0xa9, 'ET0'], [0xaa, 'EX1'], [0xab, 'ET1'], [0xac, 'ES'], [0xad, 'ET2'], [0xaf, 'EA'],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0xb0 + i, `P3.${i}`] as [number, string]),
  [0xb8, 'PX0'], [0xb9, 'PT0'], [0xba, 'PX1'], [0xbb, 'PT1'], [0xbc, 'PS'], [0xbd, 'PT2'],
  [0xc8, 'CPRL2'], [0xc9, 'CT2'], [0xca, 'TR2'], [0xcb, 'EXEN2'], [0xcc, 'TCLK'], [0xcd, 'RCLK'], [0xce, 'EXF2'], [0xcf, 'TF2'],
  [0xd0, 'P'], [0xd2, 'OV'], [0xd3, 'RS0'], [0xd4, 'RS1'], [0xd5, 'F0'], [0xd6, 'AC'], [0xd7, 'CY'],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0xe0 + i, `ACC.${i}`] as [number, string]),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0xf0 + i, `B.${i}`] as [number, string]),
]);

/** 字节中 1 的个数的奇偶表（PSW.P：1 的个数为奇数时 P=1） */
export const PARITY: Uint8Array = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let n = 0;
    for (let b = i; b; b &= b - 1) n ^= 1;
    t[i] = n;
  }
  return t;
})();
