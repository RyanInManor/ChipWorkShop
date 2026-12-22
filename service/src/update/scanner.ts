/**
 * 本地更新包扫描（U 盘那条路）：扫各个盘符的根目录和一层子目录，
 * 找名字像「芯工坊…更新包….zip」或「sncc-update-….zip」的文件。
 * 只看、只读，不写任何东西；扫到候选再由控制器偷看包里的 update.json 比版本。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 文件名像不像一个芯工坊更新包 */
export function looksLikeUpdateZip(name: string): boolean {
  return /^芯工坊.*更新包.*\.zip$/i.test(name) || /^sncc-update-.*\.zip$/i.test(name);
}

export interface LocalCandidate {
  /** zip 的完整路径 */
  path: string;
  /** 发现时间用来排序（越新越靠前） */
  mtimeMs: number;
}

const MAX_CANDIDATES = 20;

function scanDir(dir: string, out: LocalCandidate[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // 没插好 / 没权限的盘，安静跳过
  }
  for (const ent of entries) {
    if (out.length >= MAX_CANDIDATES) return;
    if (!ent.isFile() || !looksLikeUpdateZip(ent.name)) continue;
    try {
      const st = fs.statSync(path.join(dir, ent.name));
      out.push({ path: path.join(dir, ent.name), mtimeMs: st.mtimeMs });
    } catch {
      // 文件刚好被挪走：跳过
    }
  }
}

/**
 * 扫一组根目录（Windows 盘符 / 传入的目录）。每个根只往下看一层，再多就不看了——
 * 学生把包放在 U 盘根目录或某个文件夹里，翻三四层深去找不现实，也拖慢检查。
 * 不存在的根安静跳过。
 */
export function scanLocalRoots(roots: string[]): LocalCandidate[] {
  const out: LocalCandidate[] = [];
  for (const root of roots) {
    scanDir(root, out);
    let subDirs: fs.Dirent[];
    try {
      subDirs = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of subDirs) {
      if (out.length >= MAX_CANDIDATES) break;
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('$') || ent.name.startsWith('.')) continue; // $RECYCLE.BIN、System Volume Information、.Trash 之类
      scanDir(path.join(root, ent.name), out);
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, MAX_CANDIDATES);
}

/** A~Z 里真实存在的盘符（插着的 U 盘、移动硬盘都会出现） */
export function windowsDriveRoots(): string[] {
  const roots: string[] = [];
  for (let i = 0; i < 26; i++) {
    const letter = String.fromCharCode(65 + i);
    const root = `${letter}:\\`;
    try {
      if (fs.statSync(root).isDirectory()) roots.push(root);
    } catch {
      // 这个盘符不存在
    }
  }
  return roots;
}
