/**
 * 两份清单的校验：
 * - update.json 在更新包里：这次更新是哪些文件、各自的 SHA-256 和大小。装的时候逐个核对。
 * - latest.json 在网上（更新源指向它）：有新版本时告诉界面「版本号、更新说明、更新包在哪、多大、SHA-256」。
 * - update-sources.json 在软件文件夹里：列几个清单地址。
 * 三份都是小 JSON，校验从严：字段不对、类型不对、路径越界一律当没有这份清单，别把坏数据带进更新流程。
 */
import { parseVersion } from './version';

/** 更新包里允许出现的顶层目录（包里只有「软件本体」：界面、服务、桌面窗口、打包附带的脚本） */
export const PACKAGE_TOP_DIRS = ['app', 'service', 'desktop', 'packaging', 'music'] as const; // music：可随包发的曲子（music-local 私有层任何包都不带）
/** 更新包里允许出现的顶层文件 */
export const PACKAGE_TOP_FILES = ['update.json', '版本.txt', '升级.bat', '使用说明.txt', 'update-sources.json'] as const;

/** 单个更新包文件的总上限（解压后全部内容加起来） */
export const MAX_PACKAGE_BYTES = 400 * 1024 * 1024;
/** 单个更新包的文件数上限（正常更新包不到一百个文件；防「解压炸弹」式的海量小文件） */
export const MAX_PACKAGE_FILES = 20000;

export interface UpdateFileEntry {
  /** 用 / 分隔的包内路径（相对包根） */
  path: string;
  /** 小写 64 位十六进制 SHA-256 */
  sha256: string;
  /** 字节数 */
  size: number;
}

export interface UpdateManifest {
  format: 1;
  version: string;
  /** 发布日期 YYYY-MM-DD（可选；没有显示时不写日期） */
  releasedAt?: string;
  /** 更新说明，一行一条（给学生看） */
  notes?: string[];
  /** 最低能从哪个版本直接升上来；现在的版本比它老就别用这个包（去下完整包） */
  minFrom?: string;
  files: UpdateFileEntry[];
}

export interface LatestManifest {
  format: 1;
  version: string;
  releasedAt?: string;
  notes?: string[];
  minFrom?: string;
  /** 更新包 zip 的下载地址 */
  url: string;
  /** zip 的字节数 */
  bytes: number;
  /** zip 的 SHA-256 */
  sha256: string;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const err = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** SHA-256 是不是 64 位小写十六进制（生成清单的一方统一用小写） */
function isSha256(text: unknown): text is string {
  return typeof text === 'string' && /^[0-9a-f]{64}$/.test(text);
}

/**
 * 校验一条包内路径。返回用 / 分隔的规范路径；不合法返回 null。
 * 防的是 zip-slip（路径里带 .. 跳出包）和绝对路径（写到你电脑别的地方去）：
 * - 盘符（C:）、UNC（\\机器）、以 / 开头 → 拒绝
 * - 任何一段是 .. → 拒绝（.. 混在中间、结尾都一样）
 * - Windows 保留设备名（CON、NUL、COM1…）→ 拒绝（这类名字写盘会写到设备上而不是文件里）
 * - 顶层必须是已知目录 / 已知文件：包里不该出现别的东西，看到了就整个包不要
 */
export function normalizePackagePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500) return null;
  if (raw.includes('\0')) return null;
  // 控制字符一律不要（正常路径不会有）
  if (/[\u0001-\u001f\u007f]/.test(raw)) return null;
  let text = raw.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(text)) return null;      // 盘符
  if (text.startsWith('/')) return null;          // 绝对路径
  const segments = text.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') return null;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(seg)) return null;
  }
  const top = segments[0];
  if (segments.length === 1) {
    return (PACKAGE_TOP_FILES as readonly string[]).includes(top) ? text : null;
  }
  return (PACKAGE_TOP_DIRS as readonly string[]).includes(top) ? text : null;
}

/** 更新说明的行数和每行长度上限：这是给学生看的几行话，不是公告栏 */
function parseNotes(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return undefined;
  if (raw.length > 12) return undefined;
  const lines: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.length > 200 || item.length === 0) return undefined;
    lines.push(item);
  }
  return lines;
}

function parseReleasedAt(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined;
}

function parseMinFrom(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  return parseVersion(raw) !== null ? (raw as string) : undefined;
}

/**
 * 校验包内清单 update.json。
 * files 里不许有重复路径；大小总和超上限、文件数超上限都拒绝。
 */
export function parseUpdateManifest(raw: unknown): ParseResult<UpdateManifest> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return err('update.json 不是一份对象');
  const m = raw as Record<string, unknown>;
  if (m.format !== 1) return err('update.json 的 format 不认识（只认 1）');
  const version = parseVersion(m.version);
  if (!version) return err('update.json 里没有合法的版本号');
  if (!Array.isArray(m.files) || m.files.length === 0) return err('update.json 的 files 是空的');
  if (m.files.length > MAX_PACKAGE_FILES) return err('update.json 的文件数超出上限');
  let total = 0;
  const seen = new Set<string>();
  const files: UpdateFileEntry[] = [];
  for (const item of m.files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return err('files 里有不是对象的条目');
    const f = item as Record<string, unknown>;
    const path = normalizePackagePath(f.path);
    if (!path) return err(`files 里有不允许的路径：${String(f.path).slice(0, 100)}`);
    if (seen.has(path)) return err(`files 里有重复路径：${path}`);
    seen.add(path);
    if (!isSha256(f.sha256)) return err(`files 里 ${path} 的 SHA-256 不是合法的 64 位十六进制`);
    if (typeof f.size !== 'number' || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > MAX_PACKAGE_BYTES) {
      return err(`files 里 ${path} 的大小不对`);
    }
    total += f.size;
    if (total > MAX_PACKAGE_BYTES) return err('更新包解压后超过 400MB 上限');
    files.push({ path, sha256: f.sha256, size: f.size });
  }
  const value: UpdateManifest = { format: 1, version: m.version as string, files };
  const releasedAt = parseReleasedAt(m.releasedAt);
  if (releasedAt) value.releasedAt = releasedAt;
  const notes = parseNotes(m.notes);
  if (notes) value.notes = notes;
  const minFrom = parseMinFrom(m.minFrom);
  if (minFrom) value.minFrom = minFrom;
  return { ok: true, value };
}

/**
 * 网络地址的白名单：https 都放行；http 只放行局域网 / 本机的（校园网里自己起的静态文件服务），
 * 公网 http 明文下载更新包容易被中途换包，不放。
 */
export function isAllowedManifestUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === 'https:') return true;
  if (u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '[::1]' || !h.includes('.')) return true;   // 本机 / 局域网机器名
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

/** 校验网上的清单 latest.json */
export function parseLatestManifest(raw: unknown): ParseResult<LatestManifest> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return err('latest.json 不是一份对象');
  const m = raw as Record<string, unknown>;
  if (m.format !== 1) return err('latest.json 的 format 不认识（只认 1）');
  if (!parseVersion(m.version)) return err('latest.json 里没有合法的版本号');
  if (!isAllowedManifestUrl(m.url)) return err('latest.json 的下载地址不是 https，也不是局域网地址');
  if (!isSha256(m.sha256)) return err('latest.json 的 SHA-256 不是合法的 64 位十六进制');
  if (typeof m.bytes !== 'number' || !Number.isSafeInteger(m.bytes) || m.bytes <= 0 || m.bytes > MAX_PACKAGE_BYTES) {
    return err('latest.json 的包大小不对');
  }
  const value: LatestManifest = {
    format: 1,
    version: m.version as string,
    url: m.url as string,
    bytes: m.bytes as number,
    sha256: m.sha256 as string,
  };
  const releasedAt = parseReleasedAt(m.releasedAt);
  if (releasedAt) value.releasedAt = releasedAt;
  const notes = parseNotes(m.notes);
  if (notes) value.notes = notes;
  const minFrom = parseMinFrom(m.minFrom);
  if (minFrom) value.minFrom = minFrom;
  return { ok: true, value };
}

export interface UpdateSource {
  /** 源的名字（设置里显示，可空） */
  name: string;
  /** 指向 latest.json 的地址 */
  url: string;
}

/**
 * 校验更新源列表 update-sources.json。两种形状都认：
 *   { "sources": [ {"name": "官方源", "url": "…"} ] }
 *   [ {"url": "…"} ]
 * 一条不合法就丢掉那一条（不是整个文件），一个合法的都没有就等于没有源。
 */
export function parseSources(raw: unknown): UpdateSource[] {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).sources)) {
    list = (raw as Record<string, unknown>).sources as unknown[];
  }
  if (!list) return [];
  const out: UpdateSource[] = [];
  for (const item of list.slice(0, 10)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    if (!isAllowedManifestUrl(o.url)) continue;
    const name = typeof o.name === 'string' && o.name.length <= 40 ? o.name : '';
    out.push({ name, url: o.url as string });
  }
  return out;
}
