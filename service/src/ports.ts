/**
 * 列出本机的串口（给学生选“烧到哪个口”用）。
 *
 * 2026-12-17 改版（FC，此前是 R09 #3 的异步版）：旧版每问一次都起一个 PowerShell，
 * 里面 Get-CimInstance 枚举全部设备拿 friendly 名，一次要 1.8~2.2 秒（正式实例日志
 * `GET /api/ports → 200 1823ms / 2175ms / 1901ms` 实测），点开烧录页就得干等这么久。
 * 现在分两层：
 * - 名单走 `reg query HKLM\HARDWARE\DEVICEMAP\SERIALCOMM`，reg.exe 很小、几十毫秒。
 *   .NET 的 SerialPort.GetPortNames() 底层读的正是这个键（.NET 文档行为），名单同源；
 *   work/FC/bench_all.mjs 在本机对照过（本机此刻 0 个口，两边都是空名单）。
 * - 描述和设备标识（hwid / VID / PID）要靠 WMI 枚举设备，慢；所以只在“出现了没见过的口”
 *   时才起 PowerShell 查，查到后按端口名缓存。名单没变直接回缓存，典型耗时≈一次 reg query。
 *   曾见过的口重新出现（学生拔插 USB 线）也直接回缓存、不干等，同时后台悄悄刷新一次描述，
 *   万一 Windows 给同一个口换了名字/描述，下一问就拿到新的。
 * - 同一时刻只跑一份慢查询（单飞）：慢查询进行中又有人来问，后来的请求共用它的结果，
 *   不会并发起十个 PowerShell。
 * 超时和出错的处理沿用旧版写法：中文提示、先放弃让学生点「刷新」再试，不干等。
 *
 * ★必须异步（2026-12-16 R09 审核 #3）：等待期间别的请求照常处理，串口列表好了再回这一条。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { PortsResponse, SerialPortInfo } from '@sncc/protocol';

/** 慢路径的 PowerShell 脚本：枚举全部设备，只留名字里带 (COMx) 的，顺带取 PNPDeviceID 里的 hwid/VID/PID */
const PS_SCRIPT = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$names = [System.IO.Ports.SerialPort]::GetPortNames()
$desc = @{}
$hwid = @{}
Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Name -match '\((COM\d+)\)') {
    $p = $matches[1]
    $desc[$p] = ($_.Name -replace '\s*\(COM\d+\)', '')
    $id = [string]$_.PNPDeviceID
    if ($id) {
      $parts = $id -split '\\'
      if ($parts.Count -ge 2) { $hwid[$p] = ($parts[0] + '\' + $parts[1]) }
    }
  }
}
$result = @()
foreach ($n in ($names | Sort-Object)) {
  $h = [string]$hwid[$n]
  $vid = ''
  $pid = ''
  if ($h -match 'VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})') { $vid = $matches[1].ToUpper(); $pid = $matches[2].ToUpper() }
  $result += [pscustomobject]@{ port = $n; description = [string]$desc[$n]; hwid = $h; vid = $vid; pid = $pid }
}
ConvertTo-Json -InputObject $result -Compress
`;

/** 快路径（reg query）最多等多久；reg 几十毫秒就该回来，等久了说明系统出了别的事 */
const REG_TIMEOUT_MS = 10_000;
/** 慢路径（PowerShell 查描述）最多等多久（实测典型 1~2 秒；机器再慢 10 秒也够了） */
const PS_TIMEOUT_MS = 10_000;

const REG_ARGS = ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'];

/** 串口名的排序比较：按 COM 号数字（COM2 在 COM10 前面；旧版按字符串排，插到 COM10 以上会乱序） */
function comNameCompare(a: string, b: string): number {
  const na = /^COM(\d+)$/.exec(a);
  const nb = /^COM(\d+)$/.exec(b);
  if (na && nb) return Number(na[1]) - Number(nb[1]) || a.localeCompare(b);
  return a.localeCompare(b);
}

/** 按 COM 号数字排（COM10 排 COM2 后面）；不带 COM 号的名字排最后，保证顺序稳定 */
export function sortPorts(ports: SerialPortInfo[]): SerialPortInfo[] {
  const comNum = (p: string): number => {
    const m = p.match(/^COM(\d+)$/);
    return m ? Number(m[1]) : Number.NaN;
  };
  return [...ports].sort((a, b) => {
    const na = comNum(a.port);
    const nb = comNum(b.port);
    const aIsCom = !Number.isNaN(na);
    const bIsCom = !Number.isNaN(nb);
    if (aIsCom && bIsCom) return na - nb || a.port.localeCompare(b.port);
    if (aIsCom !== bIsCom) return aIsCom ? -1 : 1;
    return a.port.localeCompare(b.port);
  });
}

/**
 * 解析 `reg query HKLM\HARDWARE\DEVICEMAP\SERIALCOMM` 的输出，回串口名列表
 * （单独导出：测试不用真跑 reg 也能测解析）。
 * 键不存在 / 一个口都没有时输出里没有 REG_SZ 行 → 空数组：这台机器本来就没有串口，不算出错
 * （reg 自己会打一句 ERROR 到 stderr、退出码 1，不管它，就当名单是空的）。
 * 只认 REG_SZ 行（DEVICEMAP 键里还有 REG_DWORD / REG_BINARY 的别混进来）；
 * 值取「REG_SZ 之后剩下的整段」，别按空格切（万一值里有空格）。
 */
export function parseSerialCommOutput(stdout: string): string[] {
  const names: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^\s*(\S+)\s+REG_SZ\s+(.+?)\s*$/);
    if (m) names.push(m[2]);
  }
  return names;
}

/**
 * 解析 PowerShell 输出的那行 JSON（单独导出：测试不用起真进程也能测）。
 * 描述查询的输出比旧版多了可选的 hwid / vid / pid；旧格式的输出（只有 port 和 description）照常收。
 */
export function parsePortsOutput(stdout: string, stderr = ''): PortsResponse {
  const out = stdout.trim();
  if (!out) {
    const err = stderr.trim();
    return { ports: [], error: err ? `列串口失败：${err.slice(0, 300)}` : undefined };
  }
  try {
    const parsed: unknown = JSON.parse(out);
    const arr: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    const ports: SerialPortInfo[] = arr
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).port === 'string')
      .map((x) => {
        const base: SerialPortInfo = { port: String(x.port), description: String(x.description ?? '') };
        const hwid = typeof x.hwid === 'string' ? x.hwid.trim() : '';
        const vid = typeof x.vid === 'string' ? x.vid.trim() : '';
        const pid = typeof x.pid === 'string' ? x.pid.trim() : '';
        // 拿不到就不放空字段，和旧格式的返回形状保持一致（旧测试按旧形状逐字段比对）
        if (hwid) base.hwid = hwid;
        if (vid) base.vid = vid.toUpperCase();
        if (pid) base.pid = pid.toUpperCase();
        return base;
      });
    return { ports: sortPorts(ports) };
  } catch (e) {
    return { ports: [], error: `串口列表解析失败：${(e as Error).message}` };
  }
}

/** 每个口的缓存：描述 + 设备标识（一起查到，一起用） */
interface PortMeta {
  description: string;
  hwid?: string;
  vid?: string;
  pid?: string;
}

// ───────────── 进程级缓存（服务就一份；测试用 resetPortsCacheForTests 清） ─────────────

/** 端口名 → 上次查到的描述/设备标识 */
const descCache = new Map<string, PortMeta>();
/** 上一次见到的串口名单（排序后逗一下），用来判断“名单变没变” */
let lastFingerprint: string | null = null;
/** 正在跑的那份慢查询（单飞）：同一时刻只有一个 PowerShell 在枚举设备 */
let inflight: Promise<{ error?: string }> | null = null;

/** 测试用：清空缓存和单飞状态 */
export function resetPortsCacheForTests(): void {
  descCache.clear();
  lastFingerprint = null;
  inflight = null;
}

export interface PortsDeps {
  /** 注入假的 spawn（测试不真起进程；按 exe 参数区分 reg.exe / powershell.exe） */
  spawnImpl?: typeof spawn;
  /** 快路径（reg query）超时（毫秒），测试里调短 */
  timeoutMs?: number;
  /** 慢路径（PowerShell 查描述）超时（毫秒），测试里调短 */
  descTimeoutMs?: number;
}

/**
 * 起一个进程收完整输出。超时就掐掉并回 timeoutError；出错/非零退出都由调用方看 stdout/stderr 判断。
 * （reg.exe 偶尔带非零退出码但内容没问题——键不存在就是一个口都没有，属于正常情形。）
 */
function runChild(
  sp: typeof spawn,
  exe: string,
  args: string[],
  timeoutMs: number,
  timeoutError: string,
): Promise<{ stdout: string; stderr: string; error?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: { stdout: string; stderr: string; error?: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child: ChildProcess;
    const timer = setTimeout(() => {
      finish({ stdout, stderr, error: timeoutError });
      try {
        child.kill();
      } catch {
        // 进程已经没了就算了
      }
    }, timeoutMs);
    let stdout = '';
    let stderr = '';
    try {
      child = sp(exe, args, { windowsHide: true });
    } catch (e) {
      finish({ stdout, stderr, error: `列串口失败：${(e as Error).message}` });
      return;
    }
    child.stdout?.on('data', (c: Buffer | string) => {
      stdout += typeof c === 'string' ? c : c.toString('utf8');
    });
    child.stderr?.on('data', (c: Buffer | string) => {
      stderr += typeof c === 'string' ? c : c.toString('utf8');
    });
    child.on('error', (err) => finish({ stdout, stderr, error: `列串口失败：${err.message}` }));
    child.on('close', () => finish({ stdout, stderr }));
  });
}

/** 快路径：reg query 拿串口名单。只读注册表，不碰串口本身 */
async function queryPortNames(sp: typeof spawn, timeoutMs: number): Promise<{ names: string[]; error?: string }> {
  const sec = Math.round(timeoutMs / 1000);
  const r = await runChild(
    sp,
    'reg.exe',
    REG_ARGS,
    timeoutMs,
    `列串口等了 ${sec} 秒还没结果，先放弃了。点「刷新」再试一次。`,
  );
  if (r.error) return { names: [], error: r.error };
  // 输出里没有 REG_SZ 行：要么 SERIALCOMM 键是空的、要么这台机器一个串口都没有，都是正常情形
  return { names: parseSerialCommOutput(r.stdout) };
}

/** 慢路径：PowerShell 枚举设备拿描述和设备标识，查到的合进缓存 */
async function runSlowQuery(sp: typeof spawn, timeoutMs: number): Promise<{ error?: string }> {
  const sec = Math.round(timeoutMs / 1000);
  const r = await runChild(
    sp,
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS_SCRIPT, 'utf16le').toString('base64')],
    timeoutMs,
    `串口名字拿到了，但设备信息等了 ${sec} 秒还没查完，先放弃了。点「刷新」再试一次。`,
  );
  if (r.error) return { error: r.error };
  const parsed = parsePortsOutput(r.stdout, r.stderr);
  if (parsed.error && parsed.ports.length === 0) return { error: parsed.error };
  for (const p of parsed.ports) {
    const meta: PortMeta = { description: p.description };
    if (p.hwid) meta.hwid = p.hwid;
    if (p.vid) meta.vid = p.vid;
    if (p.pid) meta.pid = p.pid;
    descCache.set(p.port, meta);
  }
  return {};
}

/** 慢查询的单飞入口：已在跑就共用，没在跑才起新的 */
function slowQueryShared(sp: typeof spawn, timeoutMs: number): Promise<{ error?: string }> {
  if (!inflight) {
    inflight = runSlowQuery(sp, timeoutMs).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** 快路径缓存命中时也要能直接用上设备标识 */
function metaToInfo(name: string): SerialPortInfo {
  const meta = descCache.get(name);
  const info: SerialPortInfo = { port: name, description: meta?.description ?? '' };
  if (meta?.hwid) info.hwid = meta.hwid;
  if (meta?.vid) info.vid = meta.vid;
  if (meta?.pid) info.pid = meta.pid;
  return info;
}

/** 异步列一次串口。名单几十毫秒就有；只有出现没见过的口时才等慢查询（单飞共用一份） */
export async function listPorts(deps: PortsDeps = {}): Promise<PortsResponse> {
  const sp = deps.spawnImpl ?? spawn;
  const regTimeoutMs = deps.timeoutMs ?? REG_TIMEOUT_MS;
  const slowTimeoutMs = deps.descTimeoutMs ?? deps.timeoutMs ?? PS_TIMEOUT_MS;

  const { names, error } = await queryPortNames(sp, regTimeoutMs);
  if (error) return { ports: [], error };
  names.sort(comNameCompare);

  let errorOut: string | undefined;
  const missing = names.filter((p) => !descCache.has(p));
  if (missing.length > 0) {
    // 有没见过的口：必须等描述（自动选板子的口要靠描述里的 CH340/CH341/USB-SERIAL）
    let r = await slowQueryShared(sp, slowTimeoutMs);
    if (r.error) errorOut = r.error;
    // 慢查询枚举的一瞬间新口可能刚好还没报完（插线正好赶在半路上）：再补一次，还是走单飞
    if (!r.error && names.some((p) => !descCache.has(p))) {
      r = await slowQueryShared(sp, slowTimeoutMs);
      if (r.error) errorOut = r.error;
    }
  } else if (names.length > 0 && names.join(',') !== lastFingerprint) {
    // 名单变过但都在缓存里（多半是拔了又插回来）：先回缓存不干等，后台悄悄刷新一次
    void slowQueryShared(sp, slowTimeoutMs).catch(() => { /* 后台刷新失败不拦着这次的回答 */ });
  }
  lastFingerprint = names.join(',');

  return { ports: sortPorts(names.map(metaToInfo)), error: errorOut };
}
