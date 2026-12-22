/**
 * 测试用的 zip 造包器（只给测试和演练用）：按条目清单拼出一个真正的 zip 字节流。
 * 存储或 deflate 都支持，名字字节可以故意给错（测编码兜底）、CRC 可以故意给错（测损坏拒绝）。
 * 更新链路的单元测试和端到端演练都用它造「更新包」。
 */
import zlib from 'node:zlib';
import { crc32 } from '../../src/update/zipReader';

export interface ZipEntrySpec {
  name: string;
  data: Uint8Array | string;
  method?: 0 | 8;
  /** 故意给错的 CRC（测损坏检测） */
  crcOverride?: number;
  /** 故意给错的未压缩大小（测「解出来大小对不上」） */
  sizeOverride?: number;
  /** 直接指定名字的原始字节（绕过 UTF-8 编码，比如测 GBK 名字兜底） */
  nameBytes?: Uint8Array;
}

const u16 = (v: number): [number, number] => [v & 0xff, (v >>> 8) & 0xff];
const u32 = (v: number): [number, number, number, number] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

class ByteWriter {
  private parts: number[][] = [];
  write(bytes: number[]): void {
    this.parts.push(bytes);
  }
  get length(): number {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
  toBuffer(): Buffer {
    return Buffer.concat(this.parts.map((p) => Buffer.from(p)));
  }
}

export function makeTestZip(entries: ZipEntrySpec[]): Buffer {
  const local = new ByteWriter();
  const central = new ByteWriter();
  const offsets: number[] = [];
  const metas: Array<{ nameBytes: Uint8Array; method: number; crc: number; csize: number; usize: number; flags: number }> = [];

  for (const spec of entries) {
    const data = typeof spec.data === 'string' ? Buffer.from(spec.data, 'utf8') : Buffer.from(spec.data);
    const method = spec.method ?? (data.length > 0 ? 8 : 0);
    const packed = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = spec.crcOverride ?? crc32(data);
    const usize = spec.sizeOverride ?? data.length;
    const nameBytes = spec.nameBytes ?? Buffer.from(spec.name, 'utf8');
    // 名字里有非 ASCII 就按惯例置 UTF-8 标志（第 11 位）；给了原始字节的听调用方的（不置位，测 GBK 兜底）
    const flags = spec.nameBytes ? 0 : /[\x80-\xff]/.test(spec.name) ? 0x800 : 0;
    offsets.push(local.length);
    // 本地头 30 字节：签名 + 版本 + 标志 + 方法 + 改动时间/日期（给 0）+ CRC + 压缩大小 + 原始大小 + 名字长 + 额外长
    local.write([...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(method), ...u16(0), ...u16(0), ...u32(crc), ...u32(packed.length), ...u32(usize), ...u16(nameBytes.length), ...u16(0), ...Array.from(nameBytes), ...Array.from(packed)]);
    metas.push({ nameBytes, method, crc, csize: packed.length, usize, flags });
  }

  const cdStart = local.length;
  metas.forEach((m, i) => {
    // 中央目录条目 46 字节：签名 + 制作版本 + 需要版本 + 标志 + 方法 + 时间/日期 + CRC + 大小们 + 各长度 + 盘号 + 属性们 + 偏移
    central.write([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(m.flags), ...u16(m.method), ...u16(0), ...u16(0), ...u32(m.crc),
      ...u32(m.csize), ...u32(m.usize), ...u16(m.nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(offsets[i]), ...Array.from(m.nameBytes),
    ]);
  });
  const cdSize = central.length;

  const out = new ByteWriter();
  out.write(Array.from(local.toBuffer()));
  out.write(Array.from(central.toBuffer()));
  out.write([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(cdSize), ...u32(cdStart), ...u16(0)]);
  return out.toBuffer();
}
