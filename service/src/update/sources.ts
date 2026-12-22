/**
 * 更新源清单（update-sources.json）和自动检查开关（settings.json）的读写。
 * 两边都要能注入目录（演练、测试不碰真的 %LOCALAPPDATA%）。
 */
import fs from 'node:fs';
import { parseSources, type UpdateSource } from './manifest';
import { ensureDir, settingsFile, sourcesFile } from './paths';

export interface UpdateSettings {
  /** 自动检查更新（启动后过一会儿查一次）。默认开。 */
  autoCheck: boolean;
}

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = { autoCheck: true };

/** 读更新源列表。文件不在、坏了、一条都不合法 → 空列表（等于「没有配源」，本地源不受影响） */
export function readSources(installDir: string): UpdateSource[] {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(sourcesFile(installDir), 'utf8'));
    return parseSources(raw);
  } catch {
    return [];
  }
}

/** 读设置。坏了就给默认值 */
export function readSettings(baseDir: string): UpdateSettings {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(settingsFile(baseDir), 'utf8'));
    if (raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).autoCheck === 'boolean') {
      return { autoCheck: (raw as Record<string, unknown>).autoCheck as boolean };
    }
  } catch {
    // 没有就默认
  }
  return { ...DEFAULT_UPDATE_SETTINGS };
}

export function writeSettings(baseDir: string, settings: UpdateSettings): void {
  ensureDir(baseDir);
  fs.writeFileSync(settingsFile(baseDir), `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
}
