/**
 * 找本机上的单片机工具链：SDCC 编译器、stcgal 烧录工具。
 * 只找、不装。找不到时给出一句学生能看懂的提示。
 *
 * 两个工具都随软件自带（tools\sdcc、tools\python），所以正常情况下第一顺位就能找到；
 * 本机另外装的（PlatformIO、pip）只作为退路。
 *
 * 「怎么找」只写一遍（findSdccSteps / findStcgalSteps：一步一步说出要跑哪个命令），跑法有两种：
 * 同步（编译 / 烧录 / 健康检查要当场拿结果）和异步（服务一起来就在后台预热缓存，见 warmToolchain）。
 */
import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ToolStatus } from '@sncc/protocol';

/** 工程根目录（service/dist/main.js 往上两级） */
export const projectRoot = path.resolve(import.meta.dirname, '..', '..');

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 一条要跑的命令（env 不填就用服务自己的环境变量） */
interface Cmd {
  exe: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}
/** 一条命令跑完拿到的东西：stdout 单独给（Windows 的 where 找不到时会在 stderr 里写一句“没找到”，不能当成路径），all 是 stdout + stderr（问版本用） */
interface CmdOut {
  stdout: string;
  all: string;
}
/** 「怎么找」：一步一步交出要跑的命令，上一步的输出从 next() 传回来 */
type Steps<T> = Generator<Cmd, T, CmdOut>;

/** 同步跑完：每条命令都等它结束（这期间整个服务的水龙头是关着的——所以只在结果没现成的时候才走这条路） */
function runStepsSync<T>(steps: Steps<T>): T {
  let r = steps.next();
  while (!r.done) {
    const c: Cmd = r.value;
    let out: CmdOut = { stdout: '', all: '' };
    try {
      const res = spawnSync(c.exe, c.args, { encoding: 'utf8', env: c.env ?? process.env, windowsHide: true, timeout: 20000 });
      out = { stdout: res.stdout ?? '', all: `${res.stdout ?? ''}${res.stderr ?? ''}` };
    } catch {
      out = { stdout: '', all: '' };
    }
    r = steps.next(out);
  }
  return r.value;
}

/** 异步跑完：等子进程的时候别的请求照常处理 */
async function runStepsAsync<T>(steps: Steps<T>): Promise<T> {
  let r = steps.next();
  while (!r.done) {
    const c: Cmd = r.value;
    r = steps.next(
      await new Promise<CmdOut>((resolve) => {
        try {
          execFile(
            c.exe,
            c.args,
            { encoding: 'utf8', env: c.env ?? process.env, windowsHide: true, timeout: 20000 },
            (_err, stdout, stderr) => {
              resolve({ stdout: stdout ?? '', all: `${stdout ?? ''}${stderr ?? ''}` });
            },
          );
        } catch {
          resolve({ stdout: '', all: '' });
        }
      }),
    );
  }
  return r.value;
}

/** Windows 的 where 的输出里第一个命中（没有就 undefined） */
function firstHit(out: string): string | undefined {
  return out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
}

/* 查找结果先记一小会儿：每找一次都要启动子进程问版本，而界面的健康检查、每次编译都会来问，
 * 不缓存的话一次健康检查要白等几百毫秒（编译期间还会把别的请求堵住）。
 * 找到了的记 30 秒；没找到的只记 2 秒——学生刚把工具装好，不能让他干等半分钟。 */
const CACHE_TTL_FOUND_MS = 30_000;
const CACHE_TTL_MISSING_MS = 2_000;
const cacheResetters: Array<() => void> = [];

/** 带缓存的查找：直接调用 = 同步查（缓存里有就当场回）；.async() = 后台查，写同一份缓存 */
function memoizeTool<T extends { status: ToolStatus }>(makeSteps: () => Steps<T>): (() => T) & { async: () => Promise<T> } {
  let value: T | undefined;
  let expires = 0;
  const fresh = (): boolean => value !== undefined && Date.now() < expires;
  const store = (v: T): void => {
    value = v;
    expires = Date.now() + (v.status.found ? CACHE_TTL_FOUND_MS : CACHE_TTL_MISSING_MS);
  };
  cacheResetters.push(() => {
    value = undefined;
    expires = 0;
  });
  const get = (): T => {
    if (fresh()) return value as T;
    const v = runStepsSync(makeSteps());
    store(v);
    return v;
  };
  get.async = async (): Promise<T> => {
    if (fresh()) return value as T;
    const v = await runStepsAsync(makeSteps());
    if (fresh()) return value as T; // 等子进程的这会儿有人已经同步查过了：以那份为准（结果一样）
    store(v);
    return v;
  };
  return get;
}

/** 清掉缓存，下一次查找真的去问（测试和排查用） */
export function resetToolchainCache(): void {
  for (const reset of cacheResetters) reset();
}

export interface SdccTool {
  status: ToolStatus;
  /** sdcc.exe 所在目录；找不到时为 null */
  binDir: string | null;
  /** 给子进程用的 PATH（带上了 SDCC 的目录） */
  path: string;
}

const hasWhitespace = (p: string): boolean => /\s/.test(p);

/**
 * SDCC 的目录路径里有空格时，给它一个不带空格的入口。
 * SDCC 内部拼命令行调自己的子工具（sdcpp、sdas8051、sdld）时不给路径加引号——它自己的目录路径里一有空格，
 * 命令就断在空格处（实测 '...\芯工坊' is not recognized → 什么都不编、只报一句「空的编译单元」）。
 * 软件包解压出来就叫「芯工坊 SNCC」，所以只要学生照默认名字解压，每个人都会编不了。
 * 中文不要紧，只有空格要紧（12-17 两种都实测过）。
 *
 * 做法：在 <联接根>\<这个安装的哈希>\sdcc 建一个目录联接（junction，普通用户就能建），指向 <安装>\tools\sdcc
 * （bin、lib、include 都在里面），从那儿去调。联接根默认是 %ProgramData%\SNCC（不带空格）；
 * 环境变量 SNCC_SDCC_LINK_DIR 可以改（测试用，别往真的 ProgramData 里写）。
 * 联接建一次就行；安装文件夹挪走、U 盘换了盘符以后联接指过去是空的，这时删掉重建。建不了就原样返回。
 */
function spaceFreeSdccBin(binDir: string): string {
  if (!hasWhitespace(binDir)) return binDir;
  const linkRoot = process.env.SNCC_SDCC_LINK_DIR ?? (process.env.ProgramData ? path.join(process.env.ProgramData, 'SNCC') : '');
  if (!linkRoot) return binDir;
  try {
    const realBin = path.resolve(binDir);
    const linkDir = path.join(linkRoot, crypto.createHash('sha1').update(realBin.toLowerCase()).digest('hex').slice(0, 12), 'sdcc');
    const linkBin = path.join(linkDir, 'bin');
    if (!isFile(path.join(linkBin, 'sdcc.exe'))) {
      // 旧联接指的东西已经不在了：只摘掉联接本身（unlink 碰不到它指向的真目录），再重建
      try {
        fs.unlinkSync(linkDir);
      } catch {
        /* 没有旧联接 */
      }
      fs.mkdirSync(path.dirname(linkDir), { recursive: true });
      fs.symlinkSync(path.dirname(realBin), linkDir, 'junction');
    }
    // 联接根自己要是也带空格（不常见的环境），那就没法用，原样返回
    return !hasWhitespace(linkBin) && isFile(path.join(linkBin, 'sdcc.exe')) ? linkBin : binDir;
  } catch {
    return binDir;
  }
}

function* findSdccSteps(): Steps<SdccTool> {
  const candidates = [
    process.env.SNCC_SDCC_BIN,
    path.join(projectRoot, 'tools', 'sdcc', 'bin'),
    path.join(process.env.USERPROFILE ?? '', '.platformio', 'packages', 'toolchain-sdcc', 'bin'),
  ].filter((p): p is string => !!p);
  let binDir = candidates.find((d) => isFile(path.join(d, 'sdcc.exe'))) ?? null;
  if (!binDir) {
    const hit = firstHit((yield { exe: 'where', args: ['sdcc'] }).stdout);
    if (hit) binDir = path.dirname(hit);
  }
  const fail = (hint: string): SdccTool => ({
    status: { found: false, hint },
    binDir: null,
    path: process.env.PATH ?? '',
  });
  if (!binDir) {
    return fail('没找到编译器。它随软件自带，在 tools\\sdcc 文件夹。这个文件夹被删过或拷贝不全的话，重新解压完整的芯工坊 SNCC 文件夹再打开。');
  }
  const realBinDir = binDir;
  binDir = spaceFreeSdccBin(binDir);
  // 没能给它换到不带空格的入口：那就明说用不了、该怎么办（别让人对着「空的编译单元」猜）
  if (binDir === realBinDir && hasWhitespace(realBinDir)) {
    return fail(`找到了 ${realBinDir}\\sdcc.exe，但它的路径里有空格，编译器在这样的路径下用不了：把「芯工坊 SNCC」文件夹挪到一个路径里没有空格的地方（比如 D:\\sncc\\）再打开。`);
  }
  const pathEnv = `${binDir}${path.delimiter}${process.env.PATH ?? ''}`;
  const out = (yield { exe: path.join(binDir, 'sdcc.exe'), args: ['--version'], env: { ...process.env, PATH: pathEnv } }).all;
  const m = /\b(\d+\.\d+\.\d+)\s+#\d+/.exec(out);
  if (!m) {
    return fail(`找到了 ${binDir}\\sdcc.exe，但它跑不起来（--version 没有正常输出）。`);
  }
  return {
    status: { found: true, path: path.join(binDir, 'sdcc.exe'), version: m[1] },
    binDir,
    path: pathEnv,
  };
}

/** 找 SDCC。调用它的子进程必须用返回的 path，否则 sdcpp 找不到 cc1 */
export const findSdcc = memoizeTool(findSdccSteps);

export interface StcgalTool {
  status: ToolStatus;
  /** 启动命令：可直接执行的 exe，或 python -m stcgal */
  command: string[];
}

function* findStcgalSteps(): Steps<StcgalTool> {
  function* tryRun(command: string[]): Generator<Cmd, StcgalTool | null, CmdOut> {
    const out = (yield { exe: command[0], args: [...command.slice(1), '--version'] }).all;
    // stcgal 的版本号是两段式（如 1.10），别按三段式去匹配
    const m = /\b(\d+(?:\.\d+)+[^\s]*)/.exec(out);
    if (!m) return null;
    return { status: { found: true, path: command.join(' '), version: m[1] }, command };
  }
  // 1) 显式指定的 stcgal.exe（排查问题时用）
  const fromEnv = process.env.SNCC_STCGAL;
  if (fromEnv && isFile(fromEnv)) {
    const tool = yield* tryRun([fromEnv]);
    if (tool) return tool;
  }
  // 2) 随软件自带的精简 Python 运行时：断网、没装 Python 的电脑靠它烧录。
  //    自带的坏了（比如 Lib 被删）就自然落到后面的候选，不会卡住烧录
  const bundledPy = path.join(projectRoot, 'tools', 'python', 'python.exe');
  if (isFile(bundledPy)) {
    const tool = yield* tryRun([bundledPy, '-m', 'stcgal']);
    if (tool) return tool;
  }
  // 3) 本机 pip 装的 stcgal.exe 垫片；垫片失效时直接找本机 python（stcgal.exe 本体就是个 python 模块）
  const hit = firstHit((yield { exe: 'where', args: ['stcgal'] }).stdout);
  if (hit) {
    const tool = yield* tryRun([hit]);
    if (tool) return tool;
  }
  for (const command of [
    ['python', '-m', 'stcgal'],
    ['py', '-3', '-m', 'stcgal'],
  ]) {
    const tool = yield* tryRun(command);
    if (tool) return tool;
  }
  return {
    status: {
      found: false,
      hint: '没找到烧录工具。它随软件自带，在 tools\\python 文件夹。这个文件夹被删过或拷贝不全的话，重新解压完整的芯工坊 SNCC 文件夹再打开。',
    },
    command: [],
  };
}

/** 找 stcgal（STC 单片机的烧录工具） */
export const findStcgal = memoizeTool(findStcgalSteps);

/** 后台隔多久把两个工具再探一遍（比“找到了”的缓存期 30 秒短一点，缓存就永远不会过期） */
const WARM_EVERY_MS = 25_000;
let warmTimer: ReturnType<typeof setInterval> | null = null;

/**
 * 服务一起来就在后台把两个工具探一遍（异步：等 Python 起来的那一百多毫秒里别的请求照常处理），
 * 之后每隔 WARM_EVERY_MS 再探一次。这样 /api/health、第一次编译拿到的都是现成结果。
 * 同一时刻只探一份：几个请求同时来，等的是同一个结果，不会同时起四五个 Python。
 * 2026-12-17 量过：以前头一次健康检查同步去问版本要 131 毫秒，整个服务在这期间什么都答不了；
 * 窗口程序起软件时等着它回话，从拉起到“就绪”每次 980 毫秒。
 */
let inflight: Promise<void> | null = null;
export function warmToolchain(): Promise<void> {
  if (!inflight) {
    inflight = Promise.all([findSdcc.async(), findStcgal.async()])
      .then(() => undefined)
      .finally(() => {
        inflight = null;
        if (warmTimer === null) {
          warmTimer = setInterval(() => {
            void warmToolchain().catch(() => {});
          }, WARM_EVERY_MS);
          warmTimer.unref(); // 别为了它让进程多活一秒
        }
      });
  }
  return inflight;
}

export type { ToolStatus };
