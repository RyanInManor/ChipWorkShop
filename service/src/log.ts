/**
 * 文件日志：服务的黑窗口是隐藏启动的（启动 SNCC.bat 用 WindowStyle Hidden），
 * 控制台输出根本没人看得到，所以落到 build/logs/ 下。
 * 规矩：写日志本身绝不能抛（坏了就静默放弃，日志问题不能影响服务）；
 * 一天一个文件，只留最近 7 天；只记“发生了什么”（方法、路径、状态码、耗时、错误摘要），
 * 不记请求体（里面有学生写的源码）和任何密钥。
 */
import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from './toolchain';

const LOG_DIR = path.join(projectRoot, 'build', 'logs');
/** 日志留几天 */
const KEEP_DAYS = 7;
/** 单条日志最长多少字符（错误堆栈也别把文件写爆） */
const MAX_LINE = 4000;

let dirReady = false;
/** 把并发追加排成队，防止两行交错 */
let queue: Promise<void> = Promise.resolve();

function two(n: number): string {
  return String(n).padStart(2, '0');
}

function stamp(): string {
  const d = new Date();
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function fileName(d: Date): string {
  return `service-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.log`;
}

/** 删掉 7 天前的旧日志；删不掉的跳过 */
function pruneOld(): void {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const f of fs.readdirSync(LOG_DIR)) {
    if (!/^service-\d{4}-\d{2}-\d{2}\.log$/.test(f)) continue;
    const full = path.join(LOG_DIR, f);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true });
    } catch {
      // 单个文件删不掉就算了
    }
  }
}

function ensureDir(): void {
  if (dirReady) return;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  pruneOld();
  dirReady = true;
}

function append(line: string): void {
  const file = path.join(LOG_DIR, fileName(new Date()));
  queue = queue.then(
    () =>
      new Promise<void>((done) => {
        try {
          ensureDir();
          fs.appendFile(file, line, () => done());
        } catch {
          done();
        }
      }),
  );
  // 队列后面不能挂着被拒绝的承诺，否则每写一条都会多一个 unhandledRejection
  queue.catch(() => {});
}

function clamp(s: string): string {
  return s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}…(截断)` : s;
}

/** 记一行信息；永不抛 */
export function logInfo(line: string): void {
  try {
    append(`[${stamp()}] ${clamp(line)}\n`);
  } catch {
    // 日志坏了不能影响服务
  }
}

/** 记一条错误（带堆栈）；永不抛 */
export function logError(what: string, err: unknown): void {
  const detail = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
  logInfo(`${what}：${clamp(detail)}`);
}

/** 服务启动时调用一次：建目录、清旧日志、写启动行 */
export function initLog(): void {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    pruneOld();
    dirReady = true;
    logInfo('---- SNCC 服务启动 ----');
  } catch {
    // 目录建不出来（比如磁盘只读）就静默：没有文件日志也比崩了强
  }
}
