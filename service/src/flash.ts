/**
 * 烧录：调本机的 stcgal，把 HEX 写进 STC 单片机。
 *
 * 流程和提示语全部按本机装的 stcgal 1.10 的源码核对过（--help 输出 + protocols.py / frontend.py）：
 * - STC89C52RC 用 `-P stc89`（stcgal 的型号库里有它，magic=0xf002，程序空间 8192 字节；
 *   auto 也能探测出来，但显式写省一次探测、行为确定；`stc89a` 是另一个协议，不能用于这块芯片）。
 * - `-b` 是"传输波特率"（握手成功切高速后的下载速度），19200 在 11.0592MHz 下可以整除、误差为 0；
 *   `-l` 握手波特率 stcgal 默认就是 2400，STC89 正好用它，不用传。
 * - stcgal 在"等待上电"阶段自己不会超时（connect() 里死等），所以服务的超时是唯一的停表。
 * - 超容量时 stcgal 只打 WARNING 然后截断烧进去，所以服务端必须先自己拒绝。
 * - STC 的板子要先点"烧录"、再断电重上电才会进下载模式（stcgal 会打印
 *   "Waiting for MCU, please cycle power: "，然后死等），这句话要原样转成中文给学生看。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { FlashJobInfo, FlashRequest } from '@sncc/protocol';
import { findStcgal as realFindStcgal, projectRoot, type StcgalTool } from './toolchain';

/** 等板子重新上电最多等多久（stcgal 自己不等，得靠我们掐表） */
const FLASH_TIMEOUT_MS = 3 * 60 * 1000;
const DEFAULT_PROTOCOL = 'stc89';
/** 传输波特率：11.0592MHz 晶振下能整除，比默认 115200 稳 */
const HANDSHAKE_BAUD = '19200';
/** STC89C52RC 的程序空间（字节） */
export const DEFAULT_CODE_CAPACITY = 8192;
/** stcgal 1.10 认识的全部协议名（来自本机 --help 实测输出），提前挡掉拼错的，免得它跑到一半才报错 */
const KNOWN_PROTOCOLS = [
  'stc89', 'stc89a', 'stc12a', 'stc12b', 'stc12', 'stc15a', 'stc15',
  'stc8', 'stc8d', 'stc8g', 'usb15', 'auto',
];

/** stcgal 子进程的抽象：真进程或测试里的假进程都长这样 */
export interface FlashProcessLike {
  pid?: number;
  kill(): void;
  on(event: 'stdout' | 'stderr', cb: (chunk: Buffer | string) => void): void;
  on(event: 'error', cb: (err: Error) => void): void;
  on(event: 'close', cb: (code: number | null) => void): void;
}

/** 启动 stcgal 的方式（可注入，测试用假进程，不碰串口） */
export type FlashRunner = (exe: string, args: string[]) => FlashProcessLike;
/** 结束进程树的方式（可注入；真实现用 taskkill /T /F） */
export type FlashKill = (pid: number) => void;

export interface FlashDeps {
  runner?: FlashRunner;
  kill?: FlashKill;
  findStcgal?: () => StcgalTool;
  /** 等待总超时（毫秒） */
  timeoutMs?: number;
  /** 芯片程序空间（字节），超了直接拒绝 */
  capacityBytes?: number;
}

const defaultRunner: FlashRunner = (exe, args) => {
  const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const proc = {
    pid: child.pid,
    kill: () => child.kill(),
    // 一个实现对应不了接口那组重载（TS 会把回调类型并成交集），先按宽签名写、整体断言回接口
    on: ((event: string, cb: unknown) => {
      const listener = cb as (...a: never[]) => void;
      if (event === 'stdout') child.stdout?.on('data', listener as (chunk: Buffer) => void);
      else if (event === 'stderr') child.stderr?.on('data', listener as (chunk: Buffer) => void);
      else if (event === 'error') child.on('error', listener as (err: Error) => void);
      else child.on('close', listener as (code: number | null) => void);
    }) as FlashProcessLike['on'],
  };
  return proc;
};

const defaultKill: FlashKill = (pid) => {
  // 只打我们自己 spawn 出来的那个 PID 及其子进程，不按窗口或映像名扫杀
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' });
};

interface Job extends FlashJobInfo {
  child?: FlashProcessLike;
  timer?: ReturnType<typeof setTimeout>;
  /** stcgal 原始输出（未去进度条刷新；显示时才整理） */
  raw: string;
  /** 已经给学生看过的阶段提示（[SNCC] 开头），拼在日志尾部 */
  hints: string[];
  /** 当前阶段（中文），phase 变化时往 log 里追加一句提示 */
  phase: string;
  /** 写入进度 0~1，没到写入阶段为 null */
  progress: number | null;
  /** 失败原因代号（全部取值见 packages/protocol 的 FlashJobInfo.failReason） */
  failReason: string;
  done: boolean;
  cancelReason?: 'timeout' | 'user';
  hexPath?: string;
}

/** 阶段 → 给学生的一句话（出现新阶段时往日志里追加） */
const PHASE_HINT: Record<string, string> = {
  启动烧录工具: '正在启动烧录工具……',
  等待上电: '正在等板子进下载模式：请给板子断电、再重新上电（冷启动）。',
  已连上板子: '连上板子了，正在核对芯片型号。',
  切换高速模式: '正在把串口切到更快的速度……',
  正在擦除: '正在擦除芯片里原来的程序……',
  正在写入: '正在把程序写进芯片……',
  写入芯片配置: '正在写芯片配置……',
  收尾: '烧录工具收尾中……',
};

/** 按 stcgal 源码的打印顺序排的阶段标记，从后往前找（找到的就是最新阶段） */
const PHASE_MARKERS: Array<[RegExp, string]> = [
  [/Disconnected!/, '收尾'],
  [/Setting options:/, '写入芯片配置'],
  [/Writing flash:/, '正在写入'],
  [/Erasing \d+ blocks:/, '正在擦除'],
  [/Switching to \d+ baud:/, '切换高速模式'],
  [/Target model:/, '已连上板子'],
  [/Waiting for MCU/, '等待上电'],
];

function detectPhase(raw: string): string {
  for (const [re, phase] of PHASE_MARKERS) {
    if (re.test(raw)) return phase;
  }
  return '启动烧录工具';
}

/** 解析 stcgal 的进度条（tqdm 在 stderr 打：Writing flash:  NN%|██| a/b [...]），取最后一次 */
function parseProgress(raw: string): number | null {
  const re = /Writing flash:\s*(\d+)%\|[^|]*\|\s*(\d+)\/(\d+)/g;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) last = m;
  if (!last) return null;
  const total = Number(last[3]);
  if (!total) return null;
  return Math.min(1, Number(last[2]) / total);
}

/** 连续的进度条刷新只留最后一次，日志才不至于被刷屏 */
function dedupeProgressLines(raw: string): string {
  const out: string[] = [];
  for (const line of raw.split('\n')) {
    if (/^Writing flash:/.test(line) && out.length > 0 && /^Writing flash:/.test(out[out.length - 1])) {
      out[out.length - 1] = line;
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

interface HexInfo {
  minAddr: number;
  maxAddr: number;
}

/**
 * 自己的 Intel HEX 解析：逐行验校验和（和 stcgal 的 ihex.py 同一标准，免得我们放行、它报错）。
 * stcgal 实际写盘 = 数据覆盖范围 [minAddr, maxAddr)，中间空洞补 0xff（ihex.extract_data 补 0x00，写入时补 0xff），
 * 所以"要写多少字节" = maxAddr - minAddr，SDCC 的 HEX 从 0x0000 开始，正好等于程序字节数。
 */
function parseIntelHex(text: string): HexInfo | { error: string } {
  let base = 0;
  let min = -1;
  let max = -1;
  let sawData = false;
  let sawEof = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (sawEof) break; // stcgal 读到文件结束记录就停，后面有垃圾也不管
    if (!trimmed.startsWith(':')) return { error: '有行不是以冒号开头' };
    const body = trimmed.slice(1);
    if (!/^[0-9A-Fa-f]+$/.test(body) || body.length % 2 !== 0 || body.length < 10) {
      return { error: '有行的字符或长度不对' };
    }
    const bytes: number[] = [];
    for (let i = 0; i < body.length; i += 2) bytes.push(parseInt(body.slice(i, i + 2), 16));
    const count = bytes[0];
    if (bytes.length !== count + 5) return { error: '长度字节和数据对不上' };
    let sum = 0;
    for (let i = 0; i < count + 4; i++) sum += bytes[i];
    if (((-sum) & 0xff) !== bytes[bytes.length - 1]) return { error: '校验和不对' };
    const addr = (bytes[1] << 8) | bytes[2];
    const type = bytes[3];
    if (type === 0x00) {
      if (count > 0) {
        const start = base + addr;
        const end = start + count;
        sawData = true;
        if (min < 0 || start < min) min = start;
        if (end > max) max = end;
      }
    } else if (type === 0x01) {
      sawEof = true;
    } else if (type === 0x02) {
      base = ((bytes[4] << 8) | bytes[5]) << 4;
    } else if (type === 0x04) {
      base = ((bytes[4] << 8) | bytes[5]) << 16;
    } else if (type === 0x03 || type === 0x05) {
      // 起始地址记录，不影响烧录，忽略
    } else {
      return { error: '有行是不认识的记录类型' };
    }
  }
  if (!sawData) return { error: 'empty' };
  return { minAddr: min, maxAddr: max };
}

function cleanupHex(job: Job): void {
  if (job.hexPath) {
    try {
      fs.rmSync(job.hexPath, { force: true });
    } catch {
      // 删不掉就算了，build 目录里多一个临时文件不碍事
    }
    job.hexPath = undefined;
  }
}

function classifyFailure(job: Job): string {
  const raw = job.raw;
  if (/Serial port error/.test(raw)) return 'serial';
  if (/I\/O error/.test(raw)) return 'hexread';
  if (/interrupted/.test(raw)) return 'interrupted';
  if (/Protocol error/.test(raw)) {
    // 连上芯片（打过 Target model）之前失败的，都是没进下载模式
    return /Target model:/.test(raw) ? 'link' : 'handshake';
  }
  return 'unknown';
}

/** 通信进行到芯片那一头过了没有（连上过 / 开始擦除或写入任一出现过）。过了的话中途断掉 = 板子里可能只烧了一半 */
function touchedChip(job: Job): boolean {
  return /Target model:|Erasing \d+ blocks|Writing flash:/.test(job.raw);
}

/** 中途断线 / 通信中断时补的一句：说清板子里的程序现在不算数，重烧就好，别让学生以为板子坏了 */
const INCOMPLETE_NOTE = '板子里的程序可能不完整，重新烧一次就好。';

function failureMessage(job: Job, code: number): string {
  switch (classifyFailure(job)) {
    case 'serial':
      // 学生最常见的两种情况：口选错（蓝牙串口排第一个被默认选中）/ 口被别的程序占着。
      // “重启电脑”是最后的解法——占用杀不掉时它能解开（R09 #4 #6）。
      // 已经连上板子、烧到一半才断的，要补一句“程序可能不完整”——这时的问题不在口，在半截程序
      return `串口打不开。检查串口线插好没有，下拉框选的是不是板子的口（名字里带 CH340 的才是板子）。有别的程序（比如串口调试助手）占着这个口就先关掉。还不行就重启电脑。${touchedChip(job) ? INCOMPLETE_NOTE : ''}`;
    case 'handshake':
      return '板子没有进下载模式（握手失败）。看下拉框选的是不是板子的串口（名字里带 CH340），选错了换过来再试。顺序是先在芯工坊里点「烧录」，马上给板子断电、再上电。反复失败就换一根串口线或换一个 USB 口。';
    case 'link':
      // 连上过芯片才会走到这一类：多半是擦除 / 写入进行到一半断了，板子里的程序不算数
      return `连上板子之后通信中断了，换一根串口线或换一个 USB 口再试。${INCOMPLETE_NOTE}`;
    case 'hexread':
      return '烧录工具读 HEX 文件时出错。回芯工坊重新点一次「编译」，再烧新生成的 HEX。';
    case 'interrupted':
      return `烧录被中途打断了。${touchedChip(job) ? INCOMPLETE_NOTE : ''}`;
    default:
      return `烧录没成功（退出码 ${code}）。照「先点烧录、再给板子断电重新上电」的顺序再试一次，还不行就换一根串口线。`;
  }
}

export interface FlashManager {
  startFlash(req: FlashRequest): FlashJobInfo;
  getJob(id: string): FlashJobInfo | null;
  listJobs(): FlashJobInfo[];
  cancelFlash(id: string): boolean;
  resetForTests(): void;
}

export function createFlashManager(deps: FlashDeps = {}): FlashManager {
  const jobs = new Map<string, Job>();

  const runnerOf = (): FlashRunner => deps.runner ?? defaultRunner;
  const killOf = (): FlashKill => deps.kill ?? defaultKill;
  const findStcgalOf = (): () => StcgalTool => deps.findStcgal ?? realFindStcgal;
  const timeoutOf = (): number => deps.timeoutMs ?? FLASH_TIMEOUT_MS;
  const capacityOf = (): number => deps.capacityBytes ?? DEFAULT_CODE_CAPACITY;

  function publicJob(job: Job): FlashJobInfo {
    const {
      child: _child, timer: _timer, raw: _raw, done: _done,
      cancelReason: _cancelReason, hexPath: _hexPath, hints: _hints, ...rest
    } = job;
    void _child; void _timer; void _raw; void _done; void _cancelReason; void _hexPath; void _hints;
    return { ...rest };
  }

  /** 超时和手动取消都走这里：掐表、只杀自己 spawn 的进程树、收尾 */
  function abortJob(job: Job, reason: 'timeout' | 'user'): void {
    if (job.done) return;
    if (job.timer) clearTimeout(job.timer);
    job.done = true;
    job.cancelReason = reason;
    job.running = false;
    job.ok = false;
    job.exitCode = 1;
    job.finishedAt = Date.now();
    job.failReason = reason === 'timeout' ? 'timeout' : 'cancel';
    const child = job.child;
    if (child) {
      // pid 来自我们自己 spawn 返回的对象，taskkill /T 只会打到这条进程树
      if (typeof child.pid === 'number') killOf()(child.pid);
      else child.kill();
    }
    job.log += reason === 'timeout'
      ? `\n\n[SNCC] 等了 ${Math.max(1, Math.round(timeoutOf() / 60000))} 分钟，板子一直没进下载模式，已放弃。再试的顺序：先点「烧录」，马上给板子断电、再上电。还不行就检查串口线，或看看下拉框选的是不是板子的口（名字带 CH340）。`
      : '\n\n[SNCC] 已取消烧录。';
    cleanupHex(job);
  }

  function refreshView(job: Job): void {
    const raw = job.raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const phase = detectPhase(raw);
    if (phase !== job.phase) {
      job.phase = phase;
      job.hints.push(`[SNCC] ${PHASE_HINT[phase] ?? ''}`);
    }
    job.needPowerCycle = /Waiting for MCU/.test(raw) && !/Target model:/.test(raw);
    job.progress = parseProgress(raw);
    const hints = job.hints.length ? `\n${job.hints.join('\n')}` : '';
    job.log = `${dedupeProgressLines(raw)}${hints}`;
  }

  function rejected(id: string, message: string, reason: string): FlashJobInfo {
    const job: Job = {
      id,
      running: false,
      exitCode: 1,
      ok: false,
      // ★加上 [SNCC] 前缀（R09 #5）：界面靠这个前缀把“真正的原因”提取到失败卡里，
      // 没有前缀的话学生在红色卡上只能看到“退出码 1”，原因藏在日志堆里
      log: `[SNCC] ${message}`,
      needPowerCycle: false,
      startedAt: Date.now(),
      finishedAt: Date.now(),
      raw: '',
      phase: '拒绝',
      hints: [],
      progress: null,
      failReason: reason,
      done: true,
    };
    jobs.set(id, job);
    return publicJob(job);
  }

  function startFlash(req: FlashRequest): FlashJobInfo {
    const id = randomBytes(5).toString('hex');

    // 一次只烧一块板子：串口是独占的，两个 stcgal 同时开一个 COM 口必然互相打架
    const busy = [...jobs.values()].find((j) => j.running);
    if (busy) {
      return rejected(
        id,
        `已经有一个烧录任务在跑（编号 ${busy.id}）。一次只能烧一块板子，等它结束或点「停止」后再试。`,
        'busy',
      );
    }

    const port = String(req.port ?? '').trim().toUpperCase();
    if (!/^COM\d+$/.test(port)) {
      return rejected(id, '串口名不对。请选一个 COM 口（比如 COM5）。', 'port');
    }

    const protocol = String(req.protocol ?? '').trim() || DEFAULT_PROTOCOL;
    if (!KNOWN_PROTOCOLS.includes(protocol)) {
      return rejected(
        id,
        `不认识这个芯片系列（${protocol}）。课上用的板子是 STC89C52RC，直接用默认的就行，不用自己填。`,
        'protocol',
      );
    }

    const hex = String(req.hex ?? '');
    if (!hex.trim()) {
      return rejected(id, '没有可烧录的内容。请先在芯工坊里点「编译」，编译成功后再来烧录。', 'hex-empty');
    }

    // 作者真烧过 .c 源码（现象随机、怎么查都像玄学），这道闸必须有；解析标准和 stcgal 的 ihex.py 一致
    const parsed = parseIntelHex(hex);
    if ('error' in parsed) {
      const detail = parsed.error === 'empty'
        ? '这个 HEX 里没有任何程序数据。'
        : `这个文件不是合法的 HEX（Intel HEX 格式，${parsed.error}）。`;
      return rejected(
        id,
        `${detail}\n只能烧编译出来的 .hex 文件，不能烧 .c 源码或别的文本文件。请先在芯工坊里点「编译」，再烧编译出来的 HEX。`,
        'hex-invalid',
      );
    }

    const capacity = capacityOf();
    const codeBytes = parsed.maxAddr - parsed.minAddr;
    if (codeBytes > capacity) {
      return rejected(
        id,
        `这个 HEX 要写 ${codeBytes} 字节，超出了芯片的程序空间（${capacity} 字节，即 8KB）。烧录工具会把多出来的部分丢掉，烧出残缺的程序，所以先拦下来了。请精简程序再试。`,
        'hex-capacity',
      );
    }

    const stcgal = findStcgalOf()();
    if (!stcgal.command.length) {
      return rejected(id, stcgal.status.hint ?? '没找到 stcgal 烧录工具。', 'tool-missing');
    }

    const flashDir = path.join(projectRoot, 'build', 'flash');
    fs.mkdirSync(flashDir, { recursive: true });
    const hexPath = path.join(flashDir, `${id}.hex`);
    fs.writeFileSync(hexPath, hex.endsWith('\n') ? hex : `${hex}\n`, 'utf8');

    const job: Job = {
      id,
      running: true,
      exitCode: null,
      ok: null,
      log: '',
      needPowerCycle: false,
      startedAt: Date.now(),
      raw: '',
      phase: '',
      hints: [],
      progress: null,
      failReason: '',
      done: false,
      hexPath,
    };
    jobs.set(id, job);

    const [exe, ...prefix] = stcgal.command;
    const args = [...prefix, '-P', protocol, '-p', port, '-b', HANDSHAKE_BAUD, hexPath];
    job.raw = `> ${[exe, ...args].join(' ')}\n\n`;
    refreshView(job);

    const proc = runnerOf()(exe, args);
    job.child = proc;
    const push = (chunk: Buffer | string) => {
      job.raw += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      refreshView(job);
    };
    proc.on('stdout', push);
    proc.on('stderr', push);
    proc.on('error', (err) => {
      if (job.done) return;
      if (job.timer) clearTimeout(job.timer);
      job.done = true;
      job.running = false;
      job.ok = false;
      job.exitCode = 1;
      job.failReason = 'tool';
      job.finishedAt = Date.now();
      job.log += `\n\n[SNCC] 烧录工具没能启动：${err.message}`;
      cleanupHex(job);
    });
    proc.on('close', (code) => {
      if (job.done) {
        // 超时/取消已经收过尾了，这里只兜底删临时文件
        cleanupHex(job);
        return;
      }
      if (job.timer) clearTimeout(job.timer);
      job.done = true;
      job.running = false;
      job.finishedAt = Date.now();
      const exit = code === null ? 1 : code;
      job.exitCode = exit;
      job.ok = exit === 0;
      job.log += exit === 0
        ? '\n\n[SNCC] 烧录完成！程序已经在板子上跑起来了。'
        : `\n\n[SNCC] ${failureMessage(job, exit)}`;
      if (exit !== 0) job.failReason = classifyFailure(job);
      cleanupHex(job);
    });
    job.timer = setTimeout(() => abortJob(job, 'timeout'), timeoutOf());
    return publicJob(job);
  }

  function getJob(id: string): FlashJobInfo | null {
    const job = jobs.get(id);
    return job ? publicJob(job) : null;
  }

  function listJobs(): FlashJobInfo[] {
    return [...jobs.values()].map(publicJob);
  }

  function cancelFlash(id: string): boolean {
    const job = jobs.get(id);
    if (!job || !job.child || !job.running || job.done) return false;
    abortJob(job, 'user');
    return true;
  }

  function resetForTests(): void {
    for (const job of jobs.values()) {
      if (job.timer) clearTimeout(job.timer);
    }
    jobs.clear();
  }

  return { startFlash, getJob, listJobs, cancelFlash, resetForTests };
}

// 对外单例：main.ts 用的就是这四个导出，签名不变
const defaultDeps: FlashDeps = {
  runner: defaultRunner,
  kill: defaultKill,
  findStcgal: realFindStcgal,
  timeoutMs: FLASH_TIMEOUT_MS,
  capacityBytes: DEFAULT_CODE_CAPACITY,
};
const defaultManager = createFlashManager(defaultDeps);

export const startFlash = defaultManager.startFlash;
export const getJob = defaultManager.getJob;
export const listJobs = defaultManager.listJobs;
export const cancelFlash = defaultManager.cancelFlash;

/** 测试注入：换掉"运行 stcgal"和"杀进程"的实现，顺带可以调超时和容量 */
export function setFlashRunnerForTests(runner: FlashRunner, opts: Partial<FlashDeps> = {}): void {
  defaultDeps.runner = runner;
  Object.assign(defaultDeps, opts);
}

/** 测试收尾：清空任务表、恢复真实现 */
export function resetFlashForTests(): void {
  defaultManager.resetForTests();
  defaultDeps.runner = defaultRunner;
  defaultDeps.kill = defaultKill;
  defaultDeps.findStcgal = realFindStcgal;
  defaultDeps.timeoutMs = FLASH_TIMEOUT_MS;
  defaultDeps.capacityBytes = DEFAULT_CODE_CAPACITY;
}
