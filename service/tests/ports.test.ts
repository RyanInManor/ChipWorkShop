/**
 * 串口列表测试：用假的 spawn 模拟 reg.exe / PowerShell 的输出，
 * 不真的起进程、不碰任何串口。验证：异步返回、两种解析、缓存命中/失效、
 * 并发只跑一份慢查询、出错/超时的中文说明、排序、新旧字段兼容。
 *
 * 2026-12-17（FC 改版）：列串口的快路径从「每次都起 PowerShell」改成
 * 「reg query 拿名单（几十毫秒）+ 名单变化时才起 PowerShell 查描述」，测试跟着分两层：
 * 快路径看 reg.exe 的调用，慢路径（描述/设备标识）才看 powershell.exe 的调用。
 * 原有的每一条测试都留着，个别断言跟着快慢路径挪了位置（挪的地方都写了为什么）。
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { listPorts, parsePortsOutput, parseSerialCommOutput, resetPortsCacheForTests, sortPorts } from '../src/ports';
import type { ChildProcess } from 'node:child_process';

/** 假的子进程：记录调用，测试手动“吐”输出 / 报错 / 挂着不回 */
class FakeChild extends EventEmitter {
  killed = false;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  args: string[] = [];

  kill(): void {
    this.killed = true;
  }
}

/** 组一个能骗过 spawn 类型的假进程（child.stdout 在真 ChildProcess 上一定存在） */
function asChild(p: FakeChild): ChildProcess {
  return p as unknown as ChildProcess;
}

function okOutput(): string {
  return JSON.stringify([
    { port: 'COM3', description: '标准串口蓝牙' },
    { port: 'COM5', description: 'USB-SERIAL CH340 (COM5)' },
  ]);
}

/** reg query SERIALCOMM 的典型输出（缩进、CRLF、键路径行都照真 reg 的版式造） */
function regOutput(...ports: string[]): string {
  const lines = ['', 'HARDWARE\\DEVICEMAP\\SERIALCOMM'];
  for (const p of ports) lines.push(`    \\Device\\Fake${p}    REG_SZ    ${p}`);
  lines.push('');
  return lines.join('\r\n');
}

/** PowerShell 慢查询的输出：新格式（带 hwid/vid/pid），蓝牙口这几个字段是空串 */
function psOutput(...entries: Array<{ port: string; description: string; hwid?: string; vid?: string; pid?: string }>): string {
  return JSON.stringify(entries.map((e) => ({ hwid: '', vid: '', pid: '', ...e })));
}

interface Call {
  exe: string;
  args: string[];
}

interface FakeOpts {
  /** reg.exe 收到调用时吐什么（同步吐完就 close） */
  regOutput: string;
  /** powershell.exe 收到调用时吐什么 */
  psOutput?: string | (() => string);
  /** powershell.exe 延迟多少毫秒再吐（0 = 立刻） */
  psDelayMs?: number;
  /** powershell.exe 不吐、挂着不回（测超时用） */
  psHang?: boolean;
  /** powershell.exe 改报 error 事件 */
  psError?: Error;
  /** reg.exe 改报 error 事件 */
  regError?: Error;
}

/** 按 exe 分流的假 spawn：reg.exe 走快路径，powershell.exe 走慢路径；记录每一次调用 */
function makeFakeSpawner(opts: FakeOpts): { spawn: typeof spawn; calls: Call[]; psChildren: FakeChild[] } {
  const calls: Call[] = [];
  const psChildren: FakeChild[] = [];
  const impl = ((exe: string, args: string[]) => {
    calls.push({ exe, args: [...args] });
    if (exe.startsWith('reg')) {
      const p = new FakeChild();
      if (opts.regError) {
        queueMicrotask(() => p.emit('error', opts.regError));
      } else {
        queueMicrotask(() => {
          p.stdout.emit('data', Buffer.from(opts.regOutput));
          p.emit('close', 0);
        });
      }
      return asChild(p);
    }
    const p = new FakeChild();
    psChildren.push(p);
    queueMicrotask(() => {
      if (opts.psError) {
        p.emit('error', opts.psError);
        return;
      }
      if (opts.psHang) return; // 挂着不回，等超时掐
      const emitIt = () => {
        const out = typeof opts.psOutput === 'function' ? opts.psOutput() : opts.psOutput;
        p.stdout.emit('data', Buffer.from(out ?? '[]'));
        p.emit('close', 0);
      };
      if (opts.psDelayMs) setTimeout(emitIt, opts.psDelayMs);
      else emitIt();
    });
    return asChild(p);
  }) as unknown as typeof spawn;
  return { spawn: impl, calls, psChildren };
}

describe('parsePortsOutput（纯解析）', () => {
  it('正常 JSON：数组原样收，单个对象也认（PowerShell 单条时不是数组）', () => {
    const r = parsePortsOutput(JSON.stringify([{ port: 'COM5', description: 'USB-SERIAL CH340' }]));
    expect(r.ports).toEqual([{ port: 'COM5', description: 'USB-SERIAL CH340' }]);
    expect(r.error).toBeUndefined();

    const single = parsePortsOutput(JSON.stringify({ port: 'COM7', description: '' }));
    expect(single.ports).toEqual([{ port: 'COM7', description: '' }]);
  });

  it('没有 port 字段的条目丢掉；空输出带 stderr 时给原因', () => {
    const r = parsePortsOutput(JSON.stringify([{ hello: 1 }, { port: 'COM9' }]));
    expect(r.ports).toEqual([{ port: 'COM9', description: '' }]);

    const empty = parsePortsOutput('', 'boom');
    expect(empty.ports).toEqual([]);
    expect(empty.error).toContain('列串口失败');
    expect(empty.error).toContain('boom');
  });

  it('输出不是 JSON：说明是解析失败，不抛异常', () => {
    const r = parsePortsOutput('<html>坏输出</html>');
    expect(r.ports).toEqual([]);
    expect(r.error).toContain('解析失败');
  });

  it('新字段：hwid / vid / pid 带上，小写的 VID/PID 转大写（FC 改版加的，可选）', () => {
    const r = parsePortsOutput(JSON.stringify([
      { port: 'COM5', description: 'USB-SERIAL CH340', hwid: 'USB\\VID_1a86&PID_7523', vid: '1a86', pid: '7523' },
    ]));
    expect(r.ports).toEqual([
      { port: 'COM5', description: 'USB-SERIAL CH340', hwid: 'USB\\VID_1a86&PID_7523', vid: '1A86', pid: '7523' },
    ]);
  });

  it('旧格式兼容：只有 port/description 的输出，结果里不带空的设备标识字段', () => {
    const r = parsePortsOutput(okOutput());
    for (const p of r.ports) {
      expect(Object.keys(p).sort()).toEqual(['description', 'port']);
    }
  });

  it('结果按 COM 号数字排：COM2 在 COM10 前面（FC 改版起服务端保证顺序）', () => {
    const r = parsePortsOutput(JSON.stringify([
      { port: 'COM10', description: 'a' },
      { port: 'COM2', description: 'b' },
      { port: 'COM7', description: 'c' },
    ]));
    expect(r.ports.map((x) => x.port)).toEqual(['COM2', 'COM7', 'COM10']);
  });
});

describe('parseSerialCommOutput（解析 reg query 输出，FC 改版加的）', () => {
  it('典型版式：4 空格缩进 + CRLF + 键路径行，只收 REG_SZ 行的值', () => {
    const out = ['', 'HARDWARE\\DEVICEMAP\\SERIALCOMM', '    \\Device\\Serial009    REG_SZ    COM3', '    \\Device\\VCP0    REG_SZ    COM5', ''].join('\r\n');
    expect(parseSerialCommOutput(out)).toEqual(['COM3', 'COM5']);
  });

  it('REG_DWORD / REG_BINARY 行不认（DEVICEMAP 下别的键混进来也不能当串口）', () => {
    const out = [
      '',
      'HARDWARE\\DEVICEMAP\\OTHER',
      '    \\Device\\Video0    REG_SZ    COM3',
      '    MaxObjectNumber    REG_DWORD    0x17',
      '    Blob    REG_BINARY    00000000',
      '',
    ].join('\r\n');
    expect(parseSerialCommOutput(out)).toEqual(['COM3']);
  });

  it('键不存在 / 一个口都没有：stdout 是空的 → 空数组（reg 会打 ERROR 到 stderr，不管它）', () => {
    expect(parseSerialCommOutput('')).toEqual([]);
    expect(parseSerialCommOutput('\r\n')).toEqual([]);
  });
});

describe('sortPorts（FC 改版加的）', () => {
  it('COM 号按数字比：COM2 < COM10；不带 COM 号的名字排最后', () => {
    const sorted = sortPorts([
      { port: 'COM10', description: '' },
      { port: 'COM2', description: '' },
      { port: 'COM33', description: '' },
      { port: 'COM3', description: '' },
      { port: 'WeirdPort', description: '' },
    ]);
    expect(sorted.map((x) => x.port)).toEqual(['COM2', 'COM3', 'COM10', 'COM33', 'WeirdPort']);
  });

  it('不动原数组（返回的是排过的新列表）', () => {
    const original = [{ port: 'COM10', description: '' }, { port: 'COM2', description: '' }];
    const sorted = sortPorts(original);
    expect(original.map((x) => x.port)).toEqual(['COM10', 'COM2']);
    expect(sorted.map((x) => x.port)).toEqual(['COM2', 'COM10']);
  });
});

describe('listPorts 快路径（假 spawn，reg query；FC 改版后每次请求都走这条）', () => {
  beforeEach(() => resetPortsCacheForTests());

  it('异步拿到串口列表；第一个调用是 reg query（★这条改过：FC 改版前第一次调用就是 EncodedCommand 的 PowerShell，改版后快路径换成 reg query、PowerShell 只在名单变化时查描述，所以断言挪到了下面的慢路径那条里）', async () => {
    const fake = makeFakeSpawner({
      regOutput: regOutput('COM3', 'COM5'),
      psOutput: psOutput(
        { port: 'COM3', description: '标准串口蓝牙' },
        { port: 'COM5', description: 'USB-SERIAL CH340', hwid: 'USB\\VID_1A86&PID_7523', vid: '1A86', pid: '7523' },
      ),
    });
    const r = await listPorts({ spawnImpl: fake.spawn });
    expect(r.ports.map((x) => x.port)).toEqual(['COM3', 'COM5']);
    expect(r.ports.map((x) => x.description)).toEqual(['标准串口蓝牙', 'USB-SERIAL CH340']);
    expect(r.ports[1].vid).toBe('1A86');
    expect(r.error).toBeUndefined();
    expect(fake.calls.length).toBe(2);
    expect(fake.calls[0].exe).toBe('reg.exe');
    expect(fake.calls[0].args).toEqual(['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM']);
    expect(fake.calls[1].exe).toBe('powershell.exe');
    expect(fake.calls[1].args).toContain('-EncodedCommand');
  });

  it('出现没见过的口才等慢查询；等到了描述和设备标识一起回', async () => {
    const fake = makeFakeSpawner({
      regOutput: regOutput('COM5'),
      psOutput: psOutput({ port: 'COM5', description: 'USB-SERIAL CH341', hwid: 'USB\\VID_1A86&PID_7522', vid: '1A86', pid: '7522' }),
    });
    const r = await listPorts({ spawnImpl: fake.spawn });
    expect(r.ports).toEqual([
      { port: 'COM5', description: 'USB-SERIAL CH341', hwid: 'USB\\VID_1A86&PID_7522', vid: '1A86', pid: '7522' },
    ]);
  });

  it('缓存命中：名单没变时第二次只跑 reg、不再起 PowerShell（典型请求几十毫秒的道理）', async () => {
    const fake = makeFakeSpawner({
      regOutput: regOutput('COM5'),
      psOutput: psOutput({ port: 'COM5', description: 'USB-SERIAL CH340', hwid: 'USB\\VID_1A86&PID_7523', vid: '1A86', pid: '7523' }),
    });
    const first = await listPorts({ spawnImpl: fake.spawn });
    const psCallsAfterFirst = fake.calls.filter((c) => c.exe === 'powershell.exe').length;
    expect(psCallsAfterFirst).toBe(1);

    const second = await listPorts({ spawnImpl: fake.spawn });
    expect(second.ports).toEqual(first.ports);
    expect(fake.calls.filter((c) => c.exe === 'powershell.exe').length).toBe(1); // 还是那一次
    expect(fake.calls.filter((c) => c.exe.startsWith('reg')).length).toBe(2); // reg 每次都跑（名单要新）
  });

  it('名单变了才重查：新口出现时再起一次 PowerShell，旧口的描述还在', async () => {
    let currentReg = regOutput('COM3');
    const calls: Call[] = [];
    const impl = ((exe: string, args: string[]) => {
      calls.push({ exe, args: [...args] });
      const p = new FakeChild();
      queueMicrotask(() => {
        if (exe.startsWith('reg')) {
          p.stdout.emit('data', Buffer.from(currentReg));
        } else {
          // 描述跟着「现在名单上有谁」走：COM7 是后插进来的
          const entries = [{ port: 'COM3', description: '标准串口蓝牙' }];
          if (currentReg.includes('COM7')) entries.push({ port: 'COM7', description: 'USB-SERIAL CH340' });
          p.stdout.emit('data', Buffer.from(psOutput(...entries)));
        }
        p.emit('close', 0);
      });
      return asChild(p);
    }) as unknown as typeof spawn;

    const first = await listPorts({ spawnImpl: impl });
    expect(first.ports.map((x) => x.port)).toEqual(['COM3']);

    currentReg = regOutput('COM3', 'COM7'); // 学生插上了板子
    const second = await listPorts({ spawnImpl: impl });
    expect(second.ports.map((x) => x.port)).toEqual(['COM3', 'COM7']);
    expect(second.ports[1].description).toBe('USB-SERIAL CH340');
    const psCount = calls.filter((c) => c.exe === 'powershell.exe').length;
    expect(psCount).toBe(2); // 每次名单变化各查了一次
  });

  it('拔了又插回（名单变过但口都在缓存里）：不干等、直接回缓存，同时后台补一次查询', async () => {
    let currentReg = regOutput('COM3', 'COM5');
    const calls: Call[] = [];
    const impl = ((exe: string, args: string[]) => {
      calls.push({ exe, args: [...args] });
      const p = new FakeChild();
      queueMicrotask(() => {
        if (exe.startsWith('reg')) {
          p.stdout.emit('data', Buffer.from(currentReg));
          p.emit('close', 0);
          return;
        }
        p.stdout.emit('data', Buffer.from(psOutput(
          { port: 'COM3', description: '标准串口蓝牙' },
          { port: 'COM5', description: 'USB-SERIAL CH340' },
        )));
        p.emit('close', 0);
      });
      return asChild(p);
    }) as unknown as typeof spawn;

    await listPorts({ spawnImpl: impl }); // 第一次：COM3 + COM5 都查到描述
    currentReg = regOutput('COM3'); // 拔掉板子
    await listPorts({ spawnImpl: impl });
    const psAfterUnplug = calls.filter((c) => c.exe === 'powershell.exe').length;

    currentReg = regOutput('COM3', 'COM5'); // 又插回来
    const third = await listPorts({ spawnImpl: impl });
    expect(third.ports.map((x) => x.port)).toEqual(['COM3', 'COM5']);
    expect(third.ports[1].description).toBe('USB-SERIAL CH340'); // 描述来自缓存
    expect(third.error).toBeUndefined();
    // 后台补的那次：同步发起（不等服务），所以拔插回来这一问之后正好多了一次
    const psAfterReplug = calls.filter((c) => c.exe === 'powershell.exe').length;
    expect(psAfterReplug).toBe(psAfterUnplug + 1);
  });

  it('这台机器一个串口都没有（reg 键是空的/不存在）：回空列表、不算出错', async () => {
    const fake = makeFakeSpawner({ regOutput: '' });
    const r = await listPorts({ spawnImpl: fake.spawn });
    expect(r.ports).toEqual([]);
    expect(r.error).toBeUndefined();
    expect(fake.calls.filter((c) => c.exe === 'powershell.exe').length).toBe(0);
  });

  it('并发只跑一份慢查询（单飞）：慢查询进行中再来的请求共用结果，不起第二个 PowerShell', async () => {
    const fake = makeFakeSpawner({
      regOutput: regOutput('COM7'),
      psOutput: psOutput({ port: 'COM7', description: 'USB-SERIAL CH340' }),
      psDelayMs: 20,
    });
    const [a, b] = await Promise.all([
      listPorts({ spawnImpl: fake.spawn }),
      listPorts({ spawnImpl: fake.spawn }),
    ]);
    expect(a.ports[0].description).toBe('USB-SERIAL CH340');
    expect(b.ports[0].description).toBe('USB-SERIAL CH340');
    expect(fake.calls.filter((c) => c.exe === 'powershell.exe').length).toBe(1);
  });

  it('慢查询超时：名单照样回（没查到描述的口描述为空）、给中文原因、假进程被掐掉', async () => {
    const fake = makeFakeSpawner({ regOutput: regOutput('COM7'), psOutput: '', psHang: true });
    const r = await listPorts({ spawnImpl: fake.spawn, descTimeoutMs: 30 });
    expect(r.ports.map((x) => x.port)).toEqual(['COM7']);
    expect(r.ports[0].description).toBe('');
    expect(r.error).toContain('刷新');
    expect(fake.psChildren[0].killed).toBe(true);
  });

  it('慢查询出错（PowerShell 报 error 事件）：名单照样回，原因里带着出错的话', async () => {
    const fake = makeFakeSpawner({ regOutput: regOutput('COM7'), psOutput: '', psError: new Error('完蛋了') });
    const r = await listPorts({ spawnImpl: fake.spawn });
    expect(r.ports.map((x) => x.port)).toEqual(['COM7']);
    expect(r.error).toContain('完蛋了');
  });
});

describe('listPorts（假 spawn，快路径的出错/超时；FC 改版前这些直接打到 PowerShell 上，现在打到 reg 上，语义不变）', () => {
  beforeEach(() => resetPortsCacheForTests());

  it('spawn 失败（比如 reg 不在）：给中文原因，不抛', async () => {
    const r = await listPorts({
      spawnImpl: () => {
        throw new Error('spawn ENOENT');
      },
    });
    expect(r.ports).toEqual([]);
    expect(r.error).toContain('列串口失败');
    expect(r.error).toContain('spawn ENOENT');
  });

  it('进程报 error 事件：给中文原因', async () => {
    const p = new FakeChild();
    const r = await listPorts({
      spawnImpl: () => {
        queueMicrotask(() => p.emit('error', new Error('完蛋了')));
        return asChild(p);
      },
    });
    expect(r.ports).toEqual([]);
    expect(r.error).toContain('完蛋了');
  });

  it('超时：放弃等待并说明可以点「刷新」再试；假进程被掐掉', async () => {
    const p = new FakeChild();
    const r = await listPorts({
      timeoutMs: 30,
      spawnImpl: () => p,
    });
    expect(r.ports).toEqual([]);
    expect(r.error).toContain('刷新');
    expect(p.killed).toBe(true);
  });

  it('超时之后才到的输出不再改结果（一次请求只回一次）', async () => {
    const p = new FakeChild();
    const r = await listPorts({
      timeoutMs: 30,
      spawnImpl: () => {
        setTimeout(() => {
          p.stdout.emit('data', Buffer.from(okOutput()));
          p.emit('close', 0);
        }, 80);
        return p;
      },
    });
    expect(r.ports).toEqual([]);
    expect(r.error).toContain('刷新');
  });
});
