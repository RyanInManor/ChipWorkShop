/**
 * 把更新包 zip 解到暂存目录（pending），并在解之前把包校验一遍。
 * 校验顺序：结构（readZipIndex）→ 逐条路径（zip-slip / 绝对路径 / 未知顶层目录，一条不对整个包拒绝）
 * → 先看 update.json（包里没有清单就拒绝）→ 再解其余文件 → 逐文件核对 SHA-256 和大小 →
 * 目录里的文件和清单必须一一对应（多的少的多不行）。
 * 全部过了才算「更新已准备好」。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { ZipError, extractZipEntry, readZipIndex, type ZipEntry } from './zipReader';
import { PACKAGE_TOP_DIRS, PACKAGE_TOP_FILES, normalizePackagePath, parseUpdateManifest, MAX_PACKAGE_BYTES, MAX_PACKAGE_FILES, type UpdateManifest } from './manifest';

/** zip 文件本身的大小上限（解压后内容的上限是 400MB；zip 本体给一点余量） */
const MAX_ZIP_FILE_BYTES = MAX_PACKAGE_BYTES + 16 * 1024 * 1024;

const inflate = (data: Uint8Array): Uint8Array => zlib.inflateRawSync(data);

export interface ExtractResult {
  manifest: UpdateManifest;
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function walkFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...walkFiles(path.join(dir, ent.name), rel));
    else if (ent.isFile()) out.push(rel);
  }
  return out.sort();
}

/**
 * 把 zip 条目名归一成「包内相对路径」。
 * 发版脚本压的包外面套着一层文件夹（「芯工坊 SNCC 更新包/app/…」，和压缩时给的目录名一致），
 * 别人重新压缩也可能套一层。规则：所有条目都在同一个未知顶层下面 → 把这层剥掉；
 * 一部分在内层一部分在外层（说不清哪个是包根）→ 整个包不要。
 */
function listPackageEntries(index: ReturnType<typeof readZipIndex>): Array<{ entry: ZipEntry; rel: string }> {
  const fileEntries = index.entries.filter((e) => !e.name.endsWith('/'));
  const names = fileEntries.map((e) => e.name.replace(/\\/g, '/'));
  const known = new Set<string>([...PACKAGE_TOP_DIRS, ...PACKAGE_TOP_FILES]);
  const tops = new Set(names.map((n) => n.split('/')[0]));
  const unknownTops = [...tops].filter((t) => !known.has(t));
  let prefix = '';
  if (unknownTops.length === 1 && tops.size === 1) {
    prefix = `${unknownTops[0]}/`;
  } else if (unknownTops.length > 0) {
    throw new BadPackageError('包里有更新包用不到的内容（这不像是芯工坊的更新包，或者压得不对）');
  }
  return fileEntries.map((e) => {
    let rel = e.name.replace(/\\/g, '/');
    if (prefix) {
      if (!rel.startsWith(prefix)) throw new BadPackageError('压缩包一层里一层外，认不出哪边是包根');
      rel = rel.slice(prefix.length);
    }
    return { entry: e, rel };
  });
}

/** 从 zip 字节里找 update.json 并解析（不解到磁盘）。找不到、坏了都返回 null */
export async function peekManifestFromBytes(buf: Uint8Array): Promise<UpdateManifest | null> {
  try {
    const index = readZipIndex(buf);
    const items = listPackageEntries(index);
    const entry = items.find((i) => i.rel === 'update.json');
    if (!entry) return null;
    const data = await extractZipEntry(buf, entry.entry, inflate);
    const parsed = parseUpdateManifest(JSON.parse(new TextDecoder().decode(data)));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/** 从 zip 文件里偷看 update.json（U 盘扫描用它比版本号，不用整个解开） */
export async function peekManifest(zipPath: string): Promise<UpdateManifest | null> {
  try {
    const st = fs.statSync(zipPath);
    if (!st.isFile() || st.size > MAX_ZIP_FILE_BYTES) return null;
    return await peekManifestFromBytes(fs.readFileSync(zipPath));
  } catch {
    return null;
  }
}

/** 条目路径校验不过、内容对不上这类「包不好」的错误：消息学生能看懂 */
export class BadPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadPackageError';
  }
}

/** 解析失败统一抛 BadPackageError（zip 结构错、路径不合法、清单缺失、哈希对不上都算） */
async function assertManifest(buf: Uint8Array): Promise<{
  index: ReturnType<typeof readZipIndex>;
  manifest: UpdateManifest;
  items: Array<{ entry: ZipEntry; rel: string }>;
  manifestEntry: { entry: ZipEntry; rel: string };
}> {
  let index: ReturnType<typeof readZipIndex>;
  try {
    index = readZipIndex(buf);
  } catch (e) {
    throw new BadPackageError(e instanceof ZipError ? e.message : '这不是一个能打开的 zip 文件');
  }
  const items = listPackageEntries(index);
  if (items.length === 0) throw new BadPackageError('压缩包里没有内容');
  if (items.length > MAX_PACKAGE_FILES) throw new BadPackageError('压缩包里的文件数超出上限');
  let total = 0;
  for (const item of items) {
    if (!normalizePackagePath(item.rel)) {
      throw new BadPackageError(`包里有不允许的路径（${item.rel.slice(0, 80)}），这个包不能用`);
    }
    total += item.entry.size;
    if (total > MAX_PACKAGE_BYTES) throw new BadPackageError('更新包解压后超过 400MB 上限');
  }
  const manifestEntry = items.find((i) => i.rel === 'update.json');
  if (!manifestEntry) throw new BadPackageError('包里没有 update.json（清单）。这不是芯工坊的更新包，或者包不完整');
  let manifest: UpdateManifest;
  try {
    const data = await extractZipEntry(buf, manifestEntry.entry, inflate);
    const parsed = parseUpdateManifest(JSON.parse(new TextDecoder().decode(data)));
    if (!parsed.ok) throw new BadPackageError(`包里的 update.json 不对：${parsed.error}`);
    manifest = parsed.value;
  } catch (e) {
    if (e instanceof BadPackageError) throw e;
    throw new BadPackageError('包里的 update.json 读不出来');
  }
  return { index, manifest, items, manifestEntry };
}

/**
 * 解一个更新包 zip 到目标目录（先清空目标）。全过校验才返回清单；任何一步不对抛 BadPackageError，目标目录保持不存在（或被清掉）。
 */
export async function extractUpdateZip(zipPath: string, destDir: string): Promise<ExtractResult> {
  const st = fs.statSync(zipPath);
  if (!st.isFile() || st.size > MAX_ZIP_FILE_BYTES) throw new BadPackageError('更新包文件太大，不能装');
  const buf = fs.readFileSync(zipPath);
  const { manifest, items, manifestEntry } = await assertManifest(buf);

  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  try {
    // 先写 update.json（它不在清单里），再解其余的
    await writeEntry(buf, manifestEntry.entry, manifestEntry.rel, destDir);
    for (const item of items) {
      if (item === manifestEntry) continue;
      await writeEntry(buf, item.entry, item.rel, destDir);
    }
  } catch (e) {
    fs.rmSync(destDir, { recursive: true, force: true });
    if (e instanceof BadPackageError) throw e;
    throw new BadPackageError(`更新包解不开：${e instanceof Error ? e.message : String(e)}`);
  }

  // 逐文件核对：清单里有的必须在、哈希大小都要对；磁盘上多出来的也不行
  const onDisk = walkFiles(destDir).filter((p) => p !== 'update.json');
  const listed = new Set(manifest.files.map((f) => f.path));
  const extra = onDisk.filter((p) => !listed.has(p));
  if (extra.length > 0) throw new BadPackageError(`包里的文件和清单对不上（多了 ${extra[0]}）`);
  for (const f of manifest.files) {
    const file = path.join(destDir, ...f.path.split('/'));
    if (!fs.existsSync(file)) {
      fs.rmSync(destDir, { recursive: true, force: true });
      throw new BadPackageError(`包里缺文件：${f.path}`);
    }
    if (sha256File(file) !== f.sha256) {
      fs.rmSync(destDir, { recursive: true, force: true });
      throw new BadPackageError(`文件核对没过：${f.path}（包可能被改过或下载坏了）`);
    }
    if (fs.statSync(file).size !== f.size) {
      fs.rmSync(destDir, { recursive: true, force: true });
      throw new BadPackageError(`文件大小对不上：${f.path}`);
    }
  }
  return { manifest };
}

/** 写一个条目到目标目录（rel 已经过 listPackageEntries 归一，这里再做一次路径校验当保险） */
async function writeEntry(buf: Uint8Array, entry: ZipEntry, rel: string, destDir: string): Promise<void> {
  const safe = normalizePackagePath(rel);
  if (!safe) throw new BadPackageError(`包里有不允许的路径（${rel.slice(0, 80)}）`);
  let data: Uint8Array;
  try {
    data = await extractZipEntry(buf, entry, inflate);
  } catch (e) {
    throw e instanceof ZipError ? new BadPackageError(e.message) : e;
  }
  const file = path.join(destDir, ...safe.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}
