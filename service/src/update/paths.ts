/**
 * 更新相关文件都放在哪里。
 * 软件文件夹里只放「软件本体」；更新过程要写的东西（暂存的包、应用脚本、日志）一律放用户目录：
 * %LOCALAPPDATA%\SNCC\update\——这样更新覆盖软件文件夹时不会把正在用的脚本、日志一起覆盖掉。
 * 测试和演练用环境变量 SNCC_UPDATE_DIR 把这个位置指到临时目录。
 */
import fs from 'node:fs';
import path from 'node:path';

export function updateBaseDir(): string {
  const env = process.env.SNCC_UPDATE_DIR;
  if (env && path.isAbsolute(env)) return path.resolve(env);
  return path.join(process.env.LOCALAPPDATA ?? '', 'SNCC', 'update');
}

export function pendingDir(base: string): string {
  return path.join(base, 'pending');
}

export function applyDir(base: string): string {
  return path.join(base, 'apply');
}

export function tmpDir(base: string): string {
  return path.join(base, 'tmp');
}

export function settingsFile(base: string): string {
  return path.join(base, 'settings.json');
}

export function doneFile(base: string): string {
  return path.join(base, 'done.json');
}

export function lastUpdateFile(base: string): string {
  return path.join(base, 'last-update.json');
}

export function applyLogFile(base: string): string {
  return path.join(base, 'apply.log');
}

/** 更新清单源文件（软件文件夹根目录，发布时带进去；开发时就是工程根目录） */
export function sourcesFile(installDir: string): string {
  return path.join(installDir, 'update-sources.json');
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}
