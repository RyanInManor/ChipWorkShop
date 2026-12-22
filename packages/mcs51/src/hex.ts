/**
 * Intel HEX 装载（SDCC 输出的格式）。
 */

/**
 * 把 Intel HEX 文本写进 code 存储区。支持记录类型 00（数据）、01（结束）、
 * 02（扩展段地址，基地址×16）、04（扩展线性地址）。
 * @returns 装入的字节数。装入前 code 区全部清 0。
 * @throws 格式非法 / 校验和不对时抛中文错误。
 */
export function loadIntelHex(text: string, code: Uint8Array): number {
  code.fill(0);
  let upper = 0; // 扩展地址（段基地址或线性高 16 位）
  let count = 0;
  let sawEof = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || !line.startsWith(':')) continue;
    if (line.length < 11 || line.length % 2 !== 1) {
      throw new Error(`HEX 行格式不对（长度应为偶数个十六进制字符）: ${line.slice(0, 20)}`);
    }
    const byteAt = (i: number): number => parseInt(line.slice(1 + i * 2, 3 + i * 2), 16);
    if (Number.isNaN(byteAt(0))) throw new Error(`HEX 行有非十六进制字符: ${line.slice(0, 20)}`);
    const len = byteAt(0);
    const offset = (byteAt(1) << 8) | byteAt(2);
    const type = byteAt(3);
    if (line.length !== 11 + len * 2) throw new Error(`HEX 行长度与声明的数据长度不符: ${line.slice(0, 20)}`);
    // 校验和：所有字节相加的低 8 位应为 0
    let sum = 0;
    for (let i = 0; i < line.length - 1; i += 2) sum += parseInt(line.slice(1 + i, 3 + i), 16);
    if ((sum & 0xff) !== 0) throw new Error(`HEX 行校验和不对: ${line.slice(0, 20)}`);
    switch (type) {
      case 0x00: {
        for (let i = 0; i < len; i++) {
          const v = byteAt(4 + i);
          const addr = (upper + offset + i) & 0xffff;
          code[addr] = v;
          count++;
        }
        break;
      }
      case 0x01:
        sawEof = true;
        break;
      case 0x02:
        upper = ((byteAt(4) << 8) | byteAt(5)) << 4;
        break;
      case 0x04:
        upper = ((byteAt(4) << 8) | byteAt(5)) << 16;
        break;
      default:
        // 其它类型（03 开始段地址、05 等）忽略
        break;
    }
    if (sawEof) break;
  }
  return count;
}
