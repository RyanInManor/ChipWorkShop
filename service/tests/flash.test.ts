/**
 * 烧录流程测试：用假进程对象模拟 stcgal 的各种输出序列（按 stcgal 1.10 源码里的打印原文写的）。
 * 不真的调 stcgal、不碰串口。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cancelFlash,
  createFlashManager,
  getJob,
  listJobs,
  resetFlashForTests,
  setFlashRunnerForTests,
  startFlash,
  type FlashDeps,
  type FlashProcessLike,
  DEFAULT_CODE_CAPACITY,
} from '../src/flash';

type OutCb = (chunk: Buffer | string) => void;
type ErrCb = (err: Error) => void;
type CloseCb = (code: number | null) => void;

/** 假的 stcgal 进程：记录回调，测试代码手动"吐"输出 */
class FakeProc implements FlashProcessLike {
  pid = 4321;
  killed = false;
  stdoutCbs: OutCb[] = [];
  stderrCbs: OutCb[] = [];
  errorCbs: ErrCb[] = [];
  closeCbs: CloseCb[] = [];

  kill(): void {
    this.killed = true;
  }

  on(event: 'stdout' | 'stderr', cb: OutCb): void;
  on(event: 'error', cb: ErrCb): void;
  on(event: 'close', cb: CloseCb): void;
  on(event: string, cb: (arg: never) => void): void {
    if (event === 'stdout') this.stdoutCbs.push(cb as OutCb);
    else if (event === 'stderr') this.stderrCbs.push(cb as OutCb);
    else if (event === 'error') this.errorCbs.push(cb as ErrCb);
    else this.closeCbs.push(cb as CloseCb);
  }

  emitStdout(text: string): void {
    for (const cb of this.stdoutCbs) cb(text);
  }

  emitStderr(text: string): void {
    for (const cb of this.stderrCbs) cb(text);
  }

  emitError(err: Error): void {
    for (const cb of this.errorCbs) cb(err);
  }

  emitClose(code: number | null): void {
    for (const cb of this.closeCbs) cb(code);
  }
}

/** 注入假 runner，返回句柄供测试驱动输出、检查参数和杀进程调用 */
function fakeSetup(opts: { timeoutMs?: number } = {}) {
  const procs: FakeProc[] = [];
  const calls: Array<{ exe: string; args: string[] }> = [];
  const killed: number[] = [];
  const inject: FlashDeps = {
    kill: (pid) => killed.push(pid),
    findStcgal: () => ({
      status: { found: true, path: 'python -m stcgal', version: '1.10' },
      command: ['python', '-m', 'stcgal'],
    }),
  };
  if (opts.timeoutMs !== undefined) inject.timeoutMs = opts.timeoutMs;
  setFlashRunnerForTests((exe, args) => {
    calls.push({ exe, args });
    const proc = new FakeProc();
    procs.push(proc);
    return proc;
  }, inject);
  return { procs, calls, killed };
}

/** 带正确校验和的一条 Intel HEX 记录（跟 stcgal 的 ihex.py 同一算法） */
function hexLine(type: number, addr: number, data: number[]): string {
  const bytes = [data.length, (addr >> 8) & 0xff, addr & 0xff, type, ...data];
  let sum = 0;
  for (const b of bytes) sum += b;
  const cs = (-sum) & 0xff;
  const body = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `:${body}${cs.toString(16).padStart(2, '0')}`;
}

/** 生成 total 字节的合法 HEX（数据全 0x90，无关紧要） */
function makeHex(total: number, rowBytes = 32): string {
  const lines: string[] = [];
  for (let i = 0; i < total; i += rowBytes) {
    const chunk = Array.from({ length: Math.min(rowBytes, total - i) }, () => 0x90);
    lines.push(hexLine(0x00, i, chunk));
  }
  lines.push(hexLine(0x01, 0, []));
  return `${lines.join('\n')}\n`;
}

/** stcgal stc89 协议一条龙的真实输出（protocols.py / frontend.py 的打印原文） */
function fullSuccessOutput(tqdmUpdates: string[]): { stdout: string[]; stderr: string } {
  return {
    stdout: [
      'Waiting for MCU, please cycle power: ',
      'done\r\n',
      'Target model:\r\n  Name: STC89C52RC/LE52RC\r\n  Magic: F002\r\n  Code flash: 8.0 KB\r\n  EEPROM flash: 6.0 KB\r\n',
      'Target frequency: 11.059 MHz\r\nTarget BSL version: 6.6I\r\n',
      'Target options:\r\n  cpu_6t_enabled=True\r\n  bsl_pindetect_enabled=False\r\n',
      'Loading flash: 512 bytes (Intel HEX)\r\n',
      'Switching to 19200 baud: checking setting testing done\r\n',
      'Erasing 1 blocks: done\r\n',
      'Setting options: done\r\nDisconnected!\r\n',
    ],
    // tqdm 的进度条走 stderr，\r 分隔多次刷新
    stderr: `${tqdmUpdates.join('\r')}\r\n`,
  };
}

const smallJobExtras = { progress: null as number | null, failReason: '' as string };

beforeEach(() => {
  resetFlashForTests();
});

afterEach(() => {
  resetFlashForTests();
});

describe('烧录成功', () => {
  it('全流程：等上电 → 连上 → 切波特率 → 擦除 → 写入（进度 0~1）→ 完成', () => {
    const { procs, calls } = fakeSetup();
    const job = startFlash({ hex: makeHex(512), port: 'com5' });
    expect(job.running).toBe(true);
    expect(listJobs().length).toBe(1);

    const proc = procs[0];
    const mid = () => getJob(job.id)! as typeof job & typeof smallJobExtras;

    // 等冷启动阶段：needPowerCycle 要亮出来
    proc.emitStdout('Waiting for MCU, please cycle power: ');
    expect(mid().needPowerCycle).toBe(true);

    proc.emitStdout('done\r\nTarget model:\r\n  Name: STC89C52RC/LE52RC\r\n');
    expect(mid().needPowerCycle).toBe(false); // 连上之后就不该再催断电了

    const { stdout, stderr } = fullSuccessOutput([
      'Writing flash:   0%|          | 0/512 [00:00<?, ? Bytes/s]',
      'Writing flash:  25%|██▌       | 128/512 [00:01<00:03, 128.00 Bytes/s]',
      'Writing flash:  60%|██████    | 307/512 [00:02<00:01, 140.00 Bytes/s]',
      'Writing flash: 100%|██████████| 512/512 [00:02<00:00, 205.31 Bytes/s]',
    ]);
    for (const piece of stdout.slice(1)) proc.emitStdout(piece);
    proc.emitStderr(stderr);

    expect(mid().progress).toBe(1);
    proc.emitClose(0);

    const final = mid();
    expect(final.ok).toBe(true);
    expect(final.exitCode).toBe(0);
    expect(final.running).toBe(false);
    expect(final.needPowerCycle).toBe(false);
    expect(final.progress).toBe(1);
    expect(final.failReason).toBe('');
    expect(final.log).toContain('烧录完成');
    expect(final.log).toContain('请给板子断电');
    // 进度条刷新要去重，日志里只留最后一次
    expect((final.log.match(/Writing flash:/g) ?? []).length).toBe(1);

    // 命令行参数和 stcgal 1.10 核对过的结论一致；COM 口统一成大写
    expect(calls.length).toBe(1);
    expect(calls[0].exe).toBe('python');
    expect(calls[0].args.slice(2, 8)).toEqual(['-P', 'stc89', '-p', 'COM5', '-b', '19200']);
    expect(calls[0].args[calls[0].args.length - 1]).toMatch(/\.hex$/);
  });

  it('中途的写入进度也能读出来（0.25）', () => {
    const { procs } = fakeSetup();
    const job = startFlash({ hex: makeHex(512), port: 'COM3' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\nTarget model:\r\n');
    proc.emitStdout('Loading flash: 512 bytes (Intel HEX)\r\nErasing 1 blocks: done\r\n');
    proc.emitStderr('Writing flash:  25%|██▌       | 128/512 [00:01<00:03, 128.00 Bytes/s]\r');
    const mid = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(mid.progress).toBeCloseTo(0.25, 5);
    proc.emitClose(0);
  });
});

describe('等待上电与超时', () => {
  it('3 分钟等不到冷启动：放弃、杀掉自己的进程树、话要说清', async () => {
    const { procs, killed } = fakeSetup({ timeoutMs: 25 });
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    procs[0].emitStdout('Waiting for MCU, please cycle power: ');
    await new Promise((r) => setTimeout(r, 80));
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.ok).toBe(false);
    expect(final.running).toBe(false);
    expect(final.needPowerCycle).toBe(true); // 死在了等上电这一步
    expect(final.failReason).toBe('timeout');
    expect(final.log).toContain('没进下载模式');
    expect(final.log).toContain('CH340'); // R09 #4：多半是口选错了，话里要指路
    expect(killed).toEqual([procs[0].pid]); // 只杀自己 spawn 的那个 PID
    expect(procs[0].killed).toBe(false); // 没有退路时才走 child.kill()
  });
});

describe('失败原因', () => {
  it('握手失败（没等板子进下载模式）', () => {
    const { procs } = fakeSetup();
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\n');
    proc.emitStderr('Protocol error: incorrect magic in handshake packet');
    proc.emitClose(1);
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.ok).toBe(false);
    expect(final.failReason).toBe('handshake');
    expect(final.log).toContain('没有进下载模式');
  });

  it('连上之后通信中断', () => {
    const { procs } = fakeSetup();
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\nTarget model:\r\n');
    proc.emitStderr('Protocol error: incorrect magic in erase packet');
    proc.emitClose(1);
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.failReason).toBe('link');
    expect(final.log).toContain('通信中断');
  });

  it('串口打不开', () => {
    const { procs } = fakeSetup();
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    procs[0].emitStderr("Serial port error: could not open port 'COM5': PermissionError(13, 'Access is denied.', None, 5)");
    procs[0].emitClose(1);
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.failReason).toBe('serial');
    expect(final.log).toContain('串口打不开');
    // R09 #4 #6：口选错 / 口被占是两个最常见原因，话里要都有指路；最后的解法是重启电脑
    expect(final.log).toContain('CH340');
    expect(final.log).toContain('重启电脑');
  });

  it('烧录工具没起来（比如路径不对）', () => {
    const { procs } = fakeSetup();
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    procs[0].emitError(new Error('spawn python ENOENT'));
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.ok).toBe(false);
    expect(final.failReason).toBe('tool');
    expect(final.log).toContain('没能启动');
  });
});

describe('请求校验（都不启动进程）', () => {
  it('HEX 非法：.c 源码直接拒绝', () => {
    const { calls } = fakeSetup();
    const job = startFlash({ hex: '#include <reg51.h>\nvoid main() {}\n', port: 'COM5' });
    expect(job.ok).toBe(false);
    expect(job.running).toBe(false);
    expect(job.log).toContain('不是合法的 HEX');
    expect(job.log).toContain('编译');
    expect(calls.length).toBe(0);
  });

  it('HEX 校验和不对也拒绝', () => {
    const { calls } = fakeSetup();
    const good = hexLine(0x00, 0, [1, 2, 3]);
    const bad = `${good.slice(0, -2)}00`;
    const job = startFlash({ hex: `${bad}\n${hexLine(0x01, 0, [])}\n`, port: 'COM5' });
    expect(job.ok).toBe(false);
    expect(job.log).toContain('不是合法的 HEX');
    expect(calls.length).toBe(0);
  });

  it('空内容拒绝（空串和纯空白）', () => {
    fakeSetup();
    for (const hex of ['', '   \r\n  ']) {
      const job = startFlash({ hex, port: 'COM5' });
      expect(job.ok).toBe(false);
      expect(job.log).toContain('没有可烧录的内容');
    }
  });

  it('只有文件结束记录、没有数据也算空', () => {
    fakeSetup();
    const job = startFlash({ hex: `${hexLine(0x01, 0, [])}\n`, port: 'COM5' });
    expect(job.ok).toBe(false);
      expect(job.log).toContain('没有任何程序数据');
  });

  it('超过 8192 字节默认容量拒绝', () => {
    const { calls } = fakeSetup();
    const job = startFlash({ hex: makeHex(DEFAULT_CODE_CAPACITY + 1), port: 'COM5' });
    expect(job.ok).toBe(false);
    expect(job.log).toContain('超出了芯片的程序空间');
    expect(job.log).toContain(String(DEFAULT_CODE_CAPACITY));
    expect(calls.length).toBe(0);
  });

  it('容量是参数：小容量管理器对 200 字节也拦', () => {
    const mgr = createFlashManager({ capacityBytes: 128 });
    const job = mgr.startFlash({ hex: makeHex(200), port: 'COM5' });
    expect(job.ok).toBe(false);
    expect(job.log).toContain('128');
    mgr.resetForTests();
  });

  it('非法 COM 口拒绝', () => {
    const { calls } = fakeSetup();
    for (const port of ['COMX', 'USB0', '/dev/ttyUSB0', 'com', 'COM', '']) {
      const job = startFlash({ hex: makeHex(64), port });
      expect(job.ok).toBe(false);
      expect(job.log).toContain('串口名不对');
    }
    expect(calls.length).toBe(0);
  });

  it('不认识的协议名拒绝；auto 是合法的', () => {
    const { calls } = fakeSetup();
    const bad = startFlash({ hex: makeHex(64), port: 'COM5', protocol: 'stc999' });
    expect(bad.ok).toBe(false);
    expect(bad.log).toContain('不认识');
    expect(calls.length).toBe(0);

    const good = startFlash({ hex: makeHex(64), port: 'COM5', protocol: 'auto' });
    expect(good.running).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].args.slice(2, 4)).toEqual(['-P', 'auto']);
  });
});

describe('拒绝类任务的理由可见性（R09 #5）', () => {
  it('被拒任务的日志都带 [SNCC] 前缀：界面靠它把中文原因提到失败卡里，不再只显示“退出码 1”', () => {
    fakeSetup();
    const first = startFlash({ hex: makeHex(64), port: 'COM5' });
    const second = startFlash({ hex: makeHex(64), port: 'COM6' });
    expect(second.ok).toBe(false);
    expect(second.failReason).toBe('busy');
    expect(second.log.startsWith('[SNCC] ')).toBe(true);
    expect(second.log).toContain(first.id);
    expect(second.phase).toBe('拒绝');
    cancelFlash(first.id);
  });

  it('每一类拒绝：有代号、日志以 [SNCC] 开头、正文是一句中文原因', () => {
    fakeSetup();
    const cases: Array<{ req: Parameters<typeof startFlash>[0]; code: string; text: string }> = [
      { req: { hex: makeHex(64), port: 'COMX' }, code: 'port', text: '串口名不对' },
      { req: { hex: '', port: 'COM5' }, code: 'hex-empty', text: '没有可烧录的内容' },
      { req: { hex: 'main.c 内容不是 HEX', port: 'COM5' }, code: 'hex-invalid', text: '不是合法的 HEX' },
      { req: { hex: makeHex(DEFAULT_CODE_CAPACITY + 1), port: 'COM5' }, code: 'hex-capacity', text: '程序空间' },
      { req: { hex: makeHex(64), port: 'COM5', protocol: 'stc999' }, code: 'protocol', text: '不认识' },
    ];
    for (const c of cases) {
      const j = startFlash(c.req);
      expect(j.failReason, c.code).toBe(c.code);
      expect(j.log.startsWith('[SNCC] '), c.code).toBe(true);
      expect(j.log).toContain(c.text);
    }
  });
});

describe('并发与取消', () => {
  it('已有任务在跑时再启动：明确拒绝，不动正在跑的', () => {
    const { calls } = fakeSetup();
    const first = startFlash({ hex: makeHex(64), port: 'COM5' });
    const second = startFlash({ hex: makeHex(64), port: 'COM6' });
    expect(second.ok).toBe(false);
    expect(second.running).toBe(false);
    expect(second.log).toContain('一次只能烧一块板子');
    expect(second.log).toContain(first.id);
    expect(calls.length).toBe(1); // 第二次根本没起进程
    expect(getJob(first.id)!.running).toBe(true);
    cancelFlash(first.id);
  });

  it('取消：杀进程、收尾一次；重复取消和未知编号都返回 false', () => {
    const { procs, killed } = fakeSetup({ timeoutMs: 60000 });
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    procs[0].emitStdout('Waiting for MCU, please cycle power: ');

    expect(cancelFlash(job.id)).toBe(true);
    expect(killed).toEqual([procs[0].pid]);
    const final = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(final.ok).toBe(false);
    expect(final.running).toBe(false);
    expect(final.log).toContain('已取消');

    // 进程晚到的 close 不能把"已取消"的收尾冲掉
    procs[0].emitClose(1);
    const after = getJob(job.id)! as typeof job & typeof smallJobExtras;
    expect(after.log).toContain('已取消');
    expect(after.exitCode).toBe(1);
    expect(after.ok).toBe(false);

    expect(cancelFlash(job.id)).toBe(false);
    expect(cancelFlash('没有这个编号')).toBe(false);
  });

  it('已完成（成功）的任务再取消：返回 false', () => {
    const { procs, killed } = fakeSetup();
    const job = startFlash({ hex: makeHex(64), port: 'COM5' });
    procs[0].emitClose(0);
    expect(getJob(job.id)!.ok).toBe(true);
    expect(cancelFlash(job.id)).toBe(false);
    expect(killed.length).toBe(0);
  });
});
