/**
 * 课本风格的 Intel 语法反汇编。
 * 数字一律 16 进制加 h 后缀（不足位补前导 0，如 0FEh、0030h）；跳转类给出绝对目标地址。
 */
import { BIT_NAMES, SFR_NAMES } from './tables';
import type { DisasmLine } from './types';

const hex2 = (v: number): string => v.toString(16).toUpperCase().padStart(2, '0') + 'h';
const hex4 = (v: number): string => v.toString(16).toUpperCase().padStart(4, '0') + 'h';

/** 直接寻址字节：有名字的 SFR 用名字，其它用 XXh */
const fmtDir = (v: number): string => SFR_NAMES.get(v) ?? hex2(v);
/** 位地址：有名字用名字（TR0、EA、P1.3…），RAM 位写成 XXh.Y */
const fmtBit = (v: number): string => {
  const named = BIT_NAMES.get(v);
  if (named !== undefined) return named;
  return `${hex2(v & 0x80 ? (v & 0xf8) : (0x20 + (v >> 3)))}.${v & 7}`;
};
const fmtRn = (r: number): string => `R${r}`;
const fmtRi = (r: number): string => `@R${r}`;

/** AJMP/ACALL 的页号（操作码低 5 位为 01/11，页号在操作码高 3 位） */
const ajmpTarget = (op: number, addr: number, lowByte: number): number => (((addr + 2) & 0xf800) | ((op & 0xe0) << 3) | lowByte);

export function disassembleOne(code: Uint8Array, addr: number): DisasmLine {
  const a = addr & 0xffff;
  const op = code[a] ?? 0;
  const b1 = code[(a + 1) & 0xffff] ?? 0;
  const b2 = code[(a + 2) & 0xffff] ?? 0;
  const rel = (offset: number, len: number): string => hex4((a + len + ((offset << 24) >> 24)) & 0xffff);

  // 组装文本的小工具：prefix + 操作数表
  const t = (mnem: string, ops: string): string => (ops === '' ? mnem : `${mnem} ${ops}`);
  let length = 1;
  let text: string;

  // 低 5 位 = 1 / 9 的两族（AJMP/ACALL，页号在操作码高位）
  if ((op & 0x1f) === 0x01) {
    length = 2;
    text = t('AJMP', hex4(ajmpTarget(op, a, b1)));
  } else if ((op & 0x1f) === 0x11) {
    length = 2;
    text = t('ACALL', hex4(ajmpTarget(op, a, b1)));
  } else {
    switch (op) {
      case 0x00: text = 'NOP'; break;
      case 0x02: length = 3; text = t('LJMP', hex4((b1 << 8) | b2)); break;
      case 0x03: text = 'RR A'; break;
      case 0x04: text = 'INC A'; break;
      case 0x05: length = 2; text = t('INC', fmtDir(b1)); break;
      case 0x06: case 0x07: text = t('INC', fmtRi(op & 1)); break;
      case 0x08: case 0x09: case 0x0a: case 0x0b: case 0x0c: case 0x0d: case 0x0e: case 0x0f:
        text = t('INC', fmtRn(op & 7)); break;
      case 0x10: length = 3; text = t('JBC', `${fmtBit(b1)},${rel(b2, 3)}`); break;
      case 0x12: length = 3; text = t('LCALL', hex4((b1 << 8) | b2)); break;
      case 0x13: text = 'RRC A'; break;
      case 0x14: text = 'DEC A'; break;
      case 0x15: length = 2; text = t('DEC', fmtDir(b1)); break;
      case 0x16: case 0x17: text = t('DEC', fmtRi(op & 1)); break;
      case 0x18: case 0x19: case 0x1a: case 0x1b: case 0x1c: case 0x1d: case 0x1e: case 0x1f:
        text = t('DEC', fmtRn(op & 7)); break;
      case 0x20: length = 3; text = t('JB', `${fmtBit(b1)},${rel(b2, 3)}`); break;
      case 0x22: text = 'RET'; break;
      case 0x23: text = 'RL A'; break;
      case 0x24: length = 2; text = t('ADD', `A,#${hex2(b1)}`); break;
      case 0x25: length = 2; text = t('ADD', `A,${fmtDir(b1)}`); break;
      case 0x26: case 0x27: text = t('ADD', `A,${fmtRi(op & 1)}`); break;
      case 0x28: case 0x29: case 0x2a: case 0x2b: case 0x2c: case 0x2d: case 0x2e: case 0x2f:
        text = t('ADD', `A,${fmtRn(op & 7)}`); break;
      case 0x30: length = 3; text = t('JNB', `${fmtBit(b1)},${rel(b2, 3)}`); break;
      case 0x32: text = 'RETI'; break;
      case 0x33: text = 'RLC A'; break;
      case 0x34: length = 2; text = t('ADDC', `A,#${hex2(b1)}`); break;
      case 0x35: length = 2; text = t('ADDC', `A,${fmtDir(b1)}`); break;
      case 0x36: case 0x37: text = t('ADDC', `A,${fmtRi(op & 1)}`); break;
      case 0x38: case 0x39: case 0x3a: case 0x3b: case 0x3c: case 0x3d: case 0x3e: case 0x3f:
        text = t('ADDC', `A,${fmtRn(op & 7)}`); break;
      case 0x40: length = 2; text = t('JC', rel(b1, 2)); break;
      case 0x42: length = 2; text = t('ORL', `${fmtDir(b1)},A`); break;
      case 0x43: length = 3; text = t('ORL', `${fmtDir(b1)},#${hex2(b2)}`); break;
      case 0x44: length = 2; text = t('ORL', `A,#${hex2(b1)}`); break;
      case 0x45: length = 2; text = t('ORL', `A,${fmtDir(b1)}`); break;
      case 0x46: case 0x47: text = t('ORL', `A,${fmtRi(op & 1)}`); break;
      case 0x48: case 0x49: case 0x4a: case 0x4b: case 0x4c: case 0x4d: case 0x4e: case 0x4f:
        text = t('ORL', `A,${fmtRn(op & 7)}`); break;
      case 0x50: length = 2; text = t('JNC', rel(b1, 2)); break;
      case 0x52: length = 2; text = t('ANL', `${fmtDir(b1)},A`); break;
      case 0x53: length = 3; text = t('ANL', `${fmtDir(b1)},#${hex2(b2)}`); break;
      case 0x54: length = 2; text = t('ANL', `A,#${hex2(b1)}`); break;
      case 0x55: length = 2; text = t('ANL', `A,${fmtDir(b1)}`); break;
      case 0x56: case 0x57: text = t('ANL', `A,${fmtRi(op & 1)}`); break;
      case 0x58: case 0x59: case 0x5a: case 0x5b: case 0x5c: case 0x5d: case 0x5e: case 0x5f:
        text = t('ANL', `A,${fmtRn(op & 7)}`); break;
      case 0x60: length = 2; text = t('JZ', rel(b1, 2)); break;
      case 0x62: length = 2; text = t('XRL', `${fmtDir(b1)},A`); break;
      case 0x63: length = 3; text = t('XRL', `${fmtDir(b1)},#${hex2(b2)}`); break;
      case 0x64: length = 2; text = t('XRL', `A,#${hex2(b1)}`); break;
      case 0x65: length = 2; text = t('XRL', `A,${fmtDir(b1)}`); break;
      case 0x66: case 0x67: text = t('XRL', `A,${fmtRi(op & 1)}`); break;
      case 0x68: case 0x69: case 0x6a: case 0x6b: case 0x6c: case 0x6d: case 0x6e: case 0x6f:
        text = t('XRL', `A,${fmtRn(op & 7)}`); break;
      case 0x70: length = 2; text = t('JNZ', rel(b1, 2)); break;
      case 0x72: length = 2; text = t('ORL', `C,${fmtBit(b1)}`); break;
      case 0x73: text = 'JMP @A+DPTR'; break;
      case 0x74: length = 2; text = t('MOV', `A,#${hex2(b1)}`); break;
      case 0x75: length = 3; text = t('MOV', `${fmtDir(b1)},#${hex2(b2)}`); break;
      case 0x76: case 0x77: length = 2; text = t('MOV', `${fmtRi(op & 1)},#${hex2(b1)}`); break;
      case 0x78: case 0x79: case 0x7a: case 0x7b: case 0x7c: case 0x7d: case 0x7e: case 0x7f:
        length = 2; text = t('MOV', `${fmtRn(op & 7)},#${hex2(b1)}`); break;
      case 0x80: length = 2; text = t('SJMP', rel(b1, 2)); break;
      case 0x82: length = 2; text = t('ANL', `C,${fmtBit(b1)}`); break;
      case 0x83: text = 'MOVC A,@A+PC'; break;
      case 0x84: text = 'DIV AB'; break;
      case 0x85: length = 3; text = t('MOV', `${fmtDir(b2)},${fmtDir(b1)}`); break; // 85 源在前、目的在后
      case 0x86: case 0x87: length = 2; text = t('MOV', `${fmtDir(b1)},${fmtRi(op & 1)}`); break;
      case 0x88: case 0x89: case 0x8a: case 0x8b: case 0x8c: case 0x8d: case 0x8e: case 0x8f:
        length = 2; text = t('MOV', `${fmtDir(b1)},${fmtRn(op & 7)}`); break;
      case 0x90: length = 3; text = t('MOV', `DPTR,#${hex4((b1 << 8) | b2)}`); break;
      case 0x92: length = 2; text = t('MOV', `${fmtBit(b1)},C`); break;
      case 0x93: text = 'MOVC A,@A+DPTR'; break;
      case 0x94: length = 2; text = t('SUBB', `A,#${hex2(b1)}`); break;
      case 0x95: length = 2; text = t('SUBB', `A,${fmtDir(b1)}`); break;
      case 0x96: case 0x97: text = t('SUBB', `A,${fmtRi(op & 1)}`); break;
      case 0x98: case 0x99: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e: case 0x9f:
        text = t('SUBB', `A,${fmtRn(op & 7)}`); break;
      case 0xa0: length = 2; text = t('ORL', `C,/${fmtBit(b1)}`); break;
      case 0xa2: length = 2; text = t('MOV', `C,${fmtBit(b1)}`); break;
      case 0xa3: text = 'INC DPTR'; break;
      case 0xa4: text = 'MUL AB'; break;
      case 0xa5: text = `DB ${hex2(0xa5)}（未定义操作码，按 NOP 处理）`; break;
      case 0xa6: case 0xa7: length = 2; text = t('MOV', `${fmtRi(op & 1)},${fmtDir(b1)}`); break;
      case 0xa8: case 0xa9: case 0xaa: case 0xab: case 0xac: case 0xad: case 0xae: case 0xaf:
        length = 2; text = t('MOV', `${fmtRn(op & 7)},${fmtDir(b1)}`); break;
      case 0xb0: length = 2; text = t('ANL', `C,/${fmtBit(b1)}`); break;
      case 0xb2: length = 2; text = t('CPL', fmtBit(b1)); break;
      case 0xb3: text = 'CPL C'; break;
      case 0xb4: length = 3; text = t('CJNE', `A,#${hex2(b1)},${rel(b2, 3)}`); break;
      case 0xb5: length = 3; text = t('CJNE', `A,${fmtDir(b1)},${rel(b2, 3)}`); break;
      case 0xb6: case 0xb7: length = 3; text = t('CJNE', `${fmtRi(op & 1)},#${hex2(b1)},${rel(b2, 3)}`); break;
      case 0xb8: case 0xb9: case 0xba: case 0xbb: case 0xbc: case 0xbd: case 0xbe: case 0xbf:
        length = 3; text = t('CJNE', `${fmtRn(op & 7)},#${hex2(b1)},${rel(b2, 3)}`); break;
      case 0xc0: length = 2; text = t('PUSH', fmtDir(b1)); break;
      case 0xc2: length = 2; text = t('CLR', fmtBit(b1)); break;
      case 0xc3: text = 'CLR C'; break;
      case 0xc4: text = 'SWAP A'; break;
      case 0xc5: length = 2; text = t('XCH', `A,${fmtDir(b1)}`); break;
      case 0xc6: case 0xc7: text = t('XCH', `A,${fmtRi(op & 1)}`); break;
      case 0xc8: case 0xc9: case 0xca: case 0xcb: case 0xcc: case 0xcd: case 0xce: case 0xcf:
        text = t('XCH', `A,${fmtRn(op & 7)}`); break;
      case 0xd0: length = 2; text = t('POP', fmtDir(b1)); break;
      case 0xd2: length = 2; text = t('SETB', fmtBit(b1)); break;
      case 0xd3: text = 'SETB C'; break;
      case 0xd4: text = 'DA A'; break;
      case 0xd5: length = 3; text = t('DJNZ', `${fmtDir(b1)},${rel(b2, 3)}`); break;
      case 0xd6: case 0xd7: text = t('XCHD', `A,${fmtRi(op & 1)}`); break;
      case 0xd8: case 0xd9: case 0xda: case 0xdb: case 0xdc: case 0xdd: case 0xde: case 0xdf:
        length = 2; text = t('DJNZ', `${fmtRn(op & 7)},${rel(b1, 2)}`); break;
      case 0xe0: text = 'MOVX A,@DPTR'; break;
      case 0xe2: case 0xe3: text = t('MOVX', `A,${fmtRi(op & 1)}`); break;
      case 0xe4: text = 'CLR A'; break;
      case 0xe5: length = 2; text = t('MOV', `A,${fmtDir(b1)}`); break;
      case 0xe6: case 0xe7: text = t('MOV', `A,${fmtRi(op & 1)}`); break;
      case 0xe8: case 0xe9: case 0xea: case 0xeb: case 0xec: case 0xed: case 0xee: case 0xef:
        text = t('MOV', `A,${fmtRn(op & 7)}`); break;
      case 0xf0: text = 'MOVX @DPTR,A'; break;
      case 0xf2: case 0xf3: text = t('MOVX', `${fmtRi(op & 1)},A`); break;
      case 0xf4: text = 'CPL A'; break;
      case 0xf5: length = 2; text = t('MOV', `${fmtDir(b1)},A`); break;
      case 0xf6: case 0xf7: text = t('MOV', `${fmtRi(op & 1)},A`); break;
      case 0xf8: case 0xf9: case 0xfa: case 0xfb: case 0xfc: case 0xfd: case 0xfe: case 0xff:
        text = t('MOV', `${fmtRn(op & 7)},A`); break;
      default:
        // 只剩 0x21/0x41/0x61/0x81/0xa1/0xc1/0xe1（AJMP，前面已处理）之外的空档：0x31/51/71/91/b1/d1/f1 ACALL 也已处理
        text = `DB ${hex2(op)}`;
        break;
    }
  }
  return { length, text };
}
