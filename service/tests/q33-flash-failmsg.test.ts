/**
 * Q33：中途拔线 / 校验失败（连上板子之后断掉）的失败文案要说清
 * 「板子里的程序可能不完整，重新烧一次就好」——别让学生以为板子坏了。
 * 没连上板子的失败（口打不开、握手失败）不补这句话：那时什么都没写，说了就是瞎话。
 * 用假进程模拟 stcgal 输出（原文照 stcgal 1.10），不碰串口。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getJob, resetFlashForTests, setFlashRunnerForTests, startFlash, type FlashDeps, type FlashProcessLike } from '../src/flash';

type OutCb = (chunk: Buffer | string) => void;
type ErrCb = (err: Error) => void;
type CloseCb = (code: number | null) => void;

class FakeProc implements FlashProcessLike {
  pid = 4321;
  stdoutCbs: OutCb[] = [];
  stderrCbs: OutCb[] = [];
  errorCbs: ErrCb[] = [];
  closeCbs: CloseCb[] = [];
  kill(): void {}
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
  emitClose(code: number | null): void {
    for (const cb of this.closeCbs) cb(code);
  }
}

function fakeSetup() {
  const procs: FakeProc[] = [];
  setFlashRunnerForTests(
    () => {
      const proc = new FakeProc();
      procs.push(proc);
      return proc;
    },
    {
      kill: () => undefined,
      findStcgal: () => ({ status: { found: true, path: 'python -m stcgal', version: '1.10' }, command: ['python', '-m', 'stcgal'] }),
    } satisfies FlashDeps,
  );
  return procs;
}

/** 带正确校验和的一条 Intel HEX 记录（和 flash.test.ts 同一算法） */
function hexLine(type: number, addr: number, data: number[]): string {
  const bytes = [data.length, (addr >> 8) & 0xff, addr & 0xff, type, ...data];
  let sum = 0;
  for (const b of bytes) sum += b;
  const cs = (-sum) & 0xff;
  const body = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `:${body}${cs.toString(16).padStart(2, '0')}`;
}

const HEX = `${hexLine(0x00, 0, [1, 2, 3, 4])}\n${hexLine(0x01, 0, [])}\n`;

beforeEach(() => resetFlashForTests());
afterEach(() => resetFlashForTests());

describe('Q33 中途断线 / 校验失败的文案', () => {
  it('写入到一半拔线（Serial port error 在连上、开写之后）：要说「程序可能不完整，重新烧一次就好」', () => {
    const procs = fakeSetup();
    const job = startFlash({ hex: HEX, port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\n');
    proc.emitStdout('Target model:\r\n  Name: STC89C52RC/LE52RC\r\n');
    proc.emitStdout('Erasing 1 blocks: done\r\n');
    proc.emitStderr('Writing flash:  40%|████      | 205/512 [00:01<00:02, 205.31 Bytes/s]\r');
    proc.emitStderr("Serial port error: could not read from port 'COM5'");
    proc.emitClose(1);
    const final = getJob(job.id)!;
    expect(final.failReason).toBe('serial');
    expect(final.log).toContain('板子里的程序可能不完整，重新烧一次就好');
  });

  it('口被占用（Serial port error 但没连上过板子）：不补「程序可能不完整」', () => {
    const procs = fakeSetup();
    const job = startFlash({ hex: HEX, port: 'COM5' });
    procs[0].emitStderr("Serial port error: could not open port 'COM5': PermissionError(13, 'Access is denied.', None, 5)");
    procs[0].emitClose(1);
    const final = getJob(job.id)!;
    expect(final.failReason).toBe('serial');
    expect(final.log).toContain('串口打不开');
    expect(final.log).not.toContain('程序可能不完整');
  });

  it('连上后校验中断（link）：要补「程序可能不完整」', () => {
    const procs = fakeSetup();
    const job = startFlash({ hex: HEX, port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\nTarget model:\r\n');
    proc.emitStderr('Protocol error: incorrect magic in erase packet');
    proc.emitClose(1);
    const final = getJob(job.id)!;
    expect(final.failReason).toBe('link');
    expect(final.log).toContain('通信中断');
    expect(final.log).toContain('板子里的程序可能不完整，重新烧一次就好');
  });

  it('握手失败（没连上板子）：不补「程序可能不完整」', () => {
    const procs = fakeSetup();
    const job = startFlash({ hex: HEX, port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\n');
    proc.emitStderr('Protocol error: incorrect magic in handshake packet');
    proc.emitClose(1);
    const final = getJob(job.id)!;
    expect(final.failReason).toBe('handshake');
    expect(final.log).not.toContain('程序可能不完整');
  });

  it('中途被打断（连上过芯片）：要补「程序可能不完整」', () => {
    const procs = fakeSetup();
    const job = startFlash({ hex: HEX, port: 'COM5' });
    const proc = procs[0];
    proc.emitStdout('Waiting for MCU, please cycle power: done\r\nTarget model:\r\nWriting flash:  10%|█         | 51/512\r');
    // stcgal frontend.py:242 中断时往 stderr 打小写的「interrupted」
    proc.emitStderr('interrupted');
    proc.emitClose(1);
    const final = getJob(job.id)!;
    expect(final.failReason).toBe('interrupted');
    expect(final.log).toContain('板子里的程序可能不完整，重新烧一次就好');
  });
});
