/**
 * 网络更新源：取 latest.json、按清单下载更新包。
 * 规矩（任务定死的）：查清单最多等 2 秒，任何失败都静默——断网、被墙、超时不许弹错、不许拖慢启动。
 * 下载由学生主动点「更新」才发生，所以下载失败不算静默（要告诉学生为什么没下成）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseLatestManifest, MAX_PACKAGE_BYTES, type LatestManifest } from './manifest';

/** 查清单的超时：2 秒。断网机器上 connect 要等很久，超时到了就当没有新版 */
export const CHECK_TIMEOUT_MS = 2000;
/** 下载的总超时：包 2MB 左右，慢网也给足；10 分钟还下不完就放弃 */
export const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

/** 取一份 latest.json。任何失败返回 null（静默），绝不抛错拖慢启动 */
export async function fetchLatestManifest(url: string, timeoutMs = CHECK_TIMEOUT_MS): Promise<LatestManifest | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'cache-control': 'no-cache' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    const parsed = parseLatestManifest(JSON.parse(text));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

export interface DownloadProgress {
  loaded: number;
  total: number;
}

/**
 * 按清单下载更新包到 destFile。边下边算 SHA-256，下完核对大小和哈希；
 * 对不上就删掉半成品并抛错（消息给学生看）。下载量超过清单写的 bytes 立刻断（防清单和实际不符）。
 */
export async function downloadPackage(
  url: string,
  expectedBytes: number,
  expectedSha256: string,
  destFile: string,
  onProgress?: (p: DownloadProgress) => void,
): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new Error(`下载没成功（状态 ${res.status}）`);
  const hash = crypto.createHash('sha256');
  let loaded = 0;
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const out = fs.createWriteStream(destFile);
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        loaded += value.byteLength;
        if (loaded > expectedBytes) {
          void reader.cancel();
          throw new Error(`下载下来的包比说明的大（说明 ${expectedBytes} 字节），怕不是被换了包，已停`);
        }
        if (loaded > MAX_PACKAGE_BYTES) throw new Error('包超过 400MB 上限，已停');
        hash.update(value);
        out.write(Buffer.from(value));
        onProgress?.({ loaded, total: expectedBytes });
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on('error', reject);
    });
    // 核对也在 try 里：对不上就把半成品删掉再报错
    if (loaded !== expectedBytes) throw new Error(`下载下来的包大小和说明对不上（说明 ${expectedBytes}，实际 ${loaded}）`);
    const got = hash.digest('hex');
    if (got !== expectedSha256) throw new Error('下载下来的包校验不过（SHA-256 对不上），可能网络把包传坏了，请再试一次');
  } catch (e) {
    out.destroy();
    try {
      fs.rmSync(destFile, { force: true });
    } catch {
      // 删不掉就算了（在 tmp 目录里，之后会清）
    }
    throw e instanceof Error ? e : new Error(String(e));
  }
}
