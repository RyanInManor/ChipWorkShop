/**
 * 一个够用的 zip 读取器（只读）。Node 和浏览器里都要用它——
 * 服务用它解更新包，界面用它偷看拖进来的 zip 里 update.json 写的版本号（好显示「松手，更新到 X.Y.Z」），
 * 所以它是纯函数：给一段字节，吐出条目表；解压这一步由调用方注入
 * （服务用 node:zlib 的 inflateRawSync，浏览器用 DecompressionStream('deflate-raw')）。
 *
 * 只做结构解析，不认路径合法性——zip-slip 的拒绝在 manifest.normalizePackagePath / extract 层。
 * 不支持 zip64（超过 4GB 或 65535 个文件的包本来就不该出现在更新流程里），遇到就明确报错。
 * 加密条目、非 deflate/store 的压缩方法，也明确报错。
 */

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  /** 已按标志位解码好的条目名（含路径，用原始分隔符；路径校验在下一层做） */
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  /** 未压缩大小（zip64 的 0xFFFFFFFF 占位在这里意味着条目不合法，读取时直接抛错） */
  size: number;
  localHeaderOffset: number;
}

export interface ZipIndex {
  entries: ZipEntry[];
}

const SIG_EOCD = 0x06054b50;
const SIG_CD = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

const u16 = (b: Uint8Array, p: number): number => b[p] | (b[p + 1] << 8);
const u32 = (b: Uint8Array, p: number): number => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;

function bytesToText(raw: Uint8Array, utf8Flag: boolean): string {
  // 带 UTF-8 标志（通用位标志第 11 位）的按 UTF-8 解；没有标志的先按 UTF-8 严格试，
  // 不行再按 GBK（Windows 中文系统的资源管理器压缩的 zip 不带标志，名字是 GBK）。
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    if (utf8Flag) {
      // 标志说是 UTF-8 却解不通：按宽松方式取回来，反正后面的路径校验还会拦
      return new TextDecoder('utf-8').decode(raw);
    }
    try {
      return new TextDecoder('gbk').decode(raw);
    } catch {
      return new TextDecoder('utf-8').decode(raw);
    }
  }
}

function findEocd(buf: Uint8Array): number {
  // EOCD 最少 22 字节，注释最多 65535 字节；从文件尾往前找签名
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let p = buf.length - 22; p >= min; p--) {
    if (u32(buf, p) === SIG_EOCD) return p;
  }
  throw new ZipError('这不是一个 zip 文件（或者已经损坏）');
}

/** 解析中央目录。只做结构和边界的校验，路径内容不管 */
export function readZipIndex(buf: Uint8Array): ZipIndex {
  if (buf.length < 22) throw new ZipError('文件太小，不是 zip');
  const eocd = findEocd(buf);
  if (u16(buf, eocd + 4) !== 0 || u16(buf, eocd + 6) !== 0) {
    throw new ZipError('不支持分卷的 zip');
  }
  let count = u16(buf, eocd + 10);
  const cdSize = u32(buf, eocd + 12);
  const cdOffset = u32(buf, eocd + 16);
  const NO_MARKER = 0xffffffff;
  if (count === NO_MARKER || cdSize === NO_MARKER || cdOffset === NO_MARKER) {
    throw new ZipError('压缩包太大（zip64 格式），不支持');
  }
  if (count === 0) throw new ZipError('压缩包里没有内容');
  if (cdSize > buf.length || cdOffset > buf.length - cdSize) {
    throw new ZipError('压缩包已经损坏（目录位置不对）');
  }
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (p + 46 <= cdEnd && entries.length < count) {
    if (u32(buf, p) !== SIG_CD) throw new ZipError('压缩包已经损坏（目录条目不对）');
    const flag = u16(buf, p + 8);
    const method = u16(buf, p + 10);
    const crc = u32(buf, p + 16);
    const csize = u32(buf, p + 20);
    const size = u32(buf, p + 24);
    const nameLen = u16(buf, p + 28);
    const extraLen = u16(buf, p + 30);
    const commentLen = u16(buf, p + 32);
    const diskStart = u16(buf, p + 34);
    const offset = u32(buf, p + 42);
    if (diskStart !== 0) throw new ZipError('不支持分卷的 zip');
    if (csize === NO_MARKER || size === NO_MARKER || offset === NO_MARKER) {
      throw new ZipError('压缩包里有超大条目（zip64 格式），不支持');
    }
    if (p + 46 + nameLen + extraLen + commentLen > cdEnd) {
      throw new ZipError('压缩包已经损坏（条目名越界）');
    }
    const name = bytesToText(buf.subarray(p + 46, p + 46 + nameLen), (flag & 0x800) !== 0);
    entries.push({ name, method, crc32: crc, compressedSize: csize, size, localHeaderOffset: offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (entries.length !== count) throw new ZipError('压缩包已经损坏（条目数对不上）');
  return { entries };
}

/** 解压器的形状：输入压缩字节，输出原始字节（Promise 或直接给都行）。expectedSize 只用来核对 */
export type Inflate = (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** CRC-32（zip 用的多项式），表一次算好。用来核对解出来的内容没有坏（测试造包也用它） */
let crcTable: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    crcTable = t;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 取出并解压一个条目。大小、CRC 都核对；对不上就抛 ZipError。
 * 上限检查（防止解压炸弹）由调用方在遍历条目表时做，这里只防单条目越界读。
 */
export async function extractZipEntry(buf: Uint8Array, entry: ZipEntry, inflate: Inflate): Promise<Uint8Array> {
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || u32(buf, off) !== SIG_LOCAL) {
    throw new ZipError('压缩包已经损坏（本地条目头不对）');
  }
  const nameLen = u16(buf, off + 26);
  const extraLen = u16(buf, off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  if (dataStart + entry.compressedSize > buf.length) {
    throw new ZipError('压缩包已经损坏（条目数据越界）');
  }
  const packed = buf.subarray(dataStart, dataStart + entry.compressedSize);
  let out: Uint8Array;
  if (entry.method === 0) {
    out = packed;
  } else if (entry.method === 8) {
    out = new Uint8Array(await inflate(packed));
  } else {
    throw new ZipError(`压缩包用了不支持的压缩方式（方法号 ${entry.method}）`);
  }
  if (out.length !== entry.size) throw new ZipError('压缩包内容解出来大小对不上（已损坏）');
  if (crc32(out) !== entry.crc32) throw new ZipError('压缩包内容校验不过（CRC 不对，文件已损坏或被改过）');
  return out;
}
