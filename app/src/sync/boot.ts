/**
 * 便携模式（存档跟着 U 盘走）的窗口端启动和写回。纯流程，不碰界面组件。
 *
 * 启动（main.tsx 界面模块加载之前调 profileBoot）：
 *   GET /api/profile（5 秒等不到就当普通模式，一切照旧）
 *   便携且有档案 → 把键值逐个写进本机存储（覆盖），然后界面模块才加载——
 *   皮肤、主题、芯芯这些都在模块顶层读本机存储，顺序反了就会先闪一下默认的样子。
 *   普通模式 → 不动本机存储，也不挂写回。
 *
 * 写回（只挂便携模式）：谁往本机存储写 sncc. 开头的键都记下（把 Storage 的两个方法包一层，
 * 不用改每个模块），停 800 毫秒没人再写就整份 PUT /api/profile（全量键值，服务端原子写文件）；
 * 页面要关 / 藏起来（切别的软件）时立刻再写一次。
 *
 * 启动扫描（只普通模式）：自动扫一次各盘的存档，找到了用提示条说一声（不弹窗），
 * 合并的入口在 设置 →「存档与 U 盘」。
 */
import type { ArchiveInfo, ProfileInfo, SyncScanResponse } from '@sncc/protocol';
import { levelFromXp } from '../pet/rules';
import { portableBootKeys } from './merge';

let portable = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let writing = false;
let writeAgain = false;
let warnedTooBig = false;

/** 现在是不是便携模式（profileBoot 之后才准） */
export function isPortable(): boolean {
  return portable;
}

/** 启动扫描找到的存档（新到旧）；设置弹层里的「存档与 U 盘」直接拿来显示 */
let foundArchives: ArchiveInfo[] = [];
export function takeFoundArchives(): ArchiveInfo[] {
  const out = foundArchives;
  foundArchives = [];
  return out;
}

/** 把本机存储里 sncc. 开头的键全收成一组 */
export function collectKeys(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('sncc.')) out[k] = localStorage.getItem(k) ?? '';
    }
  } catch {
    /* 本机存储不让用：就没有档案可写 */
  }
  return out;
}

/** 读启动画面后面那份档案（等不到 = 普通模式）。返回 null = 普通模式。
 *  给 5 秒：这是问已经在跑的本机服务，正常几十毫秒；卡住只可能出现在机器很忙的时候（学校电脑开机那几分钟），宁可多等也别错判成普通模式 */
async function fetchProfile(): Promise<ProfileInfo | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch('/api/profile', { signal: ctrl.signal, cache: 'no-store' });
      if (!r.ok) return null;
      return (await r.json()) as ProfileInfo;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null; // 服务不在 / 超时：当普通模式
  }
}

/**
 * 启动时装档案、挂写回。要在 import 界面模块（App / skins / store 这些一加载就读本机存储的）之前 await。
 * 返回档案信息（便携模式），普通模式回 null。
 */
export async function profileBoot(): Promise<ProfileInfo | null> {
  const info = await fetchProfile();
  if (!info?.portable) return null;
  portable = true;
  const theirs = info.keys ?? {};
  let takeFromLocal = false;
  try {
    // 本机现有的和 U 盘里的合成一份再装（规矩见 merge.ts 的 portableBootKeys）：只写和本机现在不一样的键。
    // 这一步在挂写回之前做，所以不会因为「装档案」自己去写一遍 U 盘
    const mine = collectKeys();
    const target = portableBootKeys(mine, theirs);
    for (const [k, v] of Object.entries(target)) {
      if (mine[k] !== v) localStorage.setItem(k, v);
    }
    // 本机有、U 盘里没有的东西（家里比 U 盘新）：装完模块后写回 U 盘一份，两边就一样了
    takeFromLocal = Object.entries(target).some(([k, v]) => theirs[k] !== v);
  } catch {
    /* 本机存储不让用：这个窗口里就没有档案，照常启动，写回也写不进去 */
  }
  hookStorage();
  const flush = (): void => void flushNow(true);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  if (takeFromLocal) void flushNow();
  return info;
}

/** 把 Storage 的写入两个方法包一层：sncc. 开头的键被谁改了都知道（写回的唯一入口，别处不用改） */
function hookStorage(): void {
  const proto = Storage.prototype;
  const origSet = proto.setItem;
  const origRemove = proto.removeItem;
  const touch = (k: string): void => {
    if (k.startsWith('sncc.')) schedulePut();
  };
  proto.setItem = function (this: Storage, k: string, v: string): void {
    origSet.call(this, k, v);
    try {
      touch(k);
    } catch {
      /* 写回排程出问题不怪存数据的人 */
    }
  };
  proto.removeItem = function (this: Storage, k: string): void {
    origRemove.call(this, k);
    try {
      touch(k);
    } catch {
      /* 同上 */
    }
  };
}

/** 800 毫秒内没人再写就发一份全量的（学生一口气改十个键也只写一次文件） */
function schedulePut(): void {
  if (!portable) return;
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, 800);
}

/** 浏览器对「页面关了也要发完」的那种请求有 64KB 的总限额：档案比这大就得走同步请求（见 flushNow） */
const KEEPALIVE_BYTES = 60 * 1024;

/**
 * 把整份键值写进档案。final = 页面要关 / 藏起来了：立刻发，不和正在写的那份排队（排到队尾页面已经没了）。
 * 档案大过 keepalive 的限额时用同步请求：发完这一份才让页面继续关。
 * 平时（final = false）：一次只发一份，写着的等它写完，期间又有人改了就再补一轮
 */
export function flushNow(final = false): Promise<void> {
  if (!portable) return Promise.resolve();
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const body = JSON.stringify({ keys: collectKeys() });
  if (final) {
    if (byteSize(body) > KEEPALIVE_BYTES) {
      putSync(body);
      return Promise.resolve();
    }
    return send(body, true);
  }
  if (writing) {
    writeAgain = true;
    return Promise.resolve();
  }
  writing = true;
  return send(body, false).finally(() => {
    writing = false;
    if (writeAgain) {
      writeAgain = false;
      schedulePut();
    }
  });
}

const byteSize = (s: string): number => new Blob([s]).size;

function send(body: string, keepalive: boolean): Promise<void> {
  return fetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive,
  })
    .then(async (r) => {
      if (r.status === 413 && !warnedTooBig) {
        warnedTooBig = true;
        try {
          const { notify } = await import('../store');
          notify('warn', '存档比 U 盘能存的大了，这次没存进文件：删掉一些自建的题库 / 例程再试试');
        } catch {
          /* 提示条不在就算了 */
        }
      }
    })
    .catch(() => {
      /* 服务不在（U 盘拔了 / 正在关软件）：这一次不写，下次有人改数据再试 */
    })
    .then(() => undefined);
}

/** 同步请求（老式的 XMLHttpRequest）：页面正在关的那一下也能把这一份发完，没有 64KB 的限额。只在那时候、档案又大的时候用 */
function putSync(body: string): void {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', '/api/profile', false);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(body);
  } catch {
    /* 服务不在（U 盘拔了）：这一次不写 */
  }
}

/** 一份存档的学生看得见的样子：「芯芯 3 级 · 8 个成就」。档案里没有芯芯就只报键数 */
export function describeArchiveKeys(keys: Record<string, string>): string {
  try {
    const raw: unknown = JSON.parse(keys['sncc.pet.v1'] ?? '');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const o = raw as { xp?: unknown; achievements?: unknown };
      const level = levelFromXp(typeof o.xp === 'number' && o.xp > 0 ? Math.floor(o.xp) : 0);
      const achv = o.achievements && typeof o.achievements === 'object' && !Array.isArray(o.achievements) ? Object.keys(o.achievements).length : 0;
      return `芯芯 ${level} 级 · ${achv} 个成就`;
    }
  } catch {
    /* 档案里没有芯芯或坏了 */
  }
  return `${Object.keys(keys).length} 项数据`;
}

/**
 * 启动扫描（普通模式才调）：扫各盘找存档，找到最新的那份就用提示条说一声。
 * 找到的列表留在 takeFoundArchives，设置弹层打开时直接显示。
 */
export async function startupScan(): Promise<void> {
  if (portable) return; // 便携模式自己就在 U 盘上，不用找
  try {
    const r = await fetch('/api/sync/scan', { cache: 'no-store' });
    if (!r.ok) return;
    const j = (await r.json()) as SyncScanResponse;
    // 「可以新建存档的盘」（fresh）不算「发现了存档」：只有 U 盘上真有一份才出提示
    const archives = (Array.isArray(j.archives) ? j.archives : []).filter((a) => !a.fresh);
    if (!archives.length) return;
    foundArchives = archives;
    // 芯芯几级、几个成就得看档案里的键：读最新那份（读不出坏了也不挡提示）
    let desc = '';
    try {
      const rr = await fetch('/api/sync/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: archives[0].path }),
      });
      if (rr.ok) {
        const d = (await rr.json()) as { ok?: boolean; keys?: Record<string, string> };
        if (d.ok && d.keys) desc = describeArchiveKeys(d.keys);
      }
    } catch {
      /* 读不出细节就只说找到了 */
    }
    const { appStore, notify } = await import('../store');
    // 提示条上带一颗「去合并」：点了直接打开设置弹层（「存档与 U 盘」就在里面）；人在启动页的话先进工作台
    notify('info', `发现 U 盘里的芯工坊存档${desc ? `（${desc}）` : ''}，可以合并进来`, undefined, {
      label: '去合并',
      run: () => appStore.set({ showSettings: true, view: 'work' }),
    });
  } catch {
    /* 服务不在：没有扫描这回事 */
  }
}
