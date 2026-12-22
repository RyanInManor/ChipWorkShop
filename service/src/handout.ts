/**
 * 作业文件的存取（12-18「布置作业化繁为简」第一档）。
 * 老师发的作业（.sncctask.json）和学生交的作业（.sncchomework.json）不再掉进浏览器的「下载」文件夹，
 * 由本机服务直接写进「U 盘」或「桌面」上的「芯工坊作业」文件夹；老师收作业时能列出 U 盘上的作业文件，
 * 还能帮着在资源管理器里打开那个文件夹。
 *
 * 安全的关键和 projects.ts 一样：文件名一律清洗（\ / : * ? " < > | 和控制字符全换成 _，后缀由服务补上），
 * 文件夹由服务自己拼，界面只说「存到 U 盘还是桌面」，不收任何路径；U 盘只认 Windows 报的「可移动磁盘」
 * （U 盘模式下就是软件自己所在的那个盘），别的固定硬盘一律不碰。
 * 写文件是原子的（先写临时文件再改名）；所有错误都转成返回值里的中文 error，不往上抛。
 * 学生重交作业靠文件里的提交编号（sid）认人：编号相同才替换旧的那份，同名同班的两个人互不覆盖。
 *
 * 「桌面」可以用环境变量 SNCC_HANDOUT_DESKTOP 换到别的文件夹——只给界面冒烟用，别真往桌面写。
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  HandoutFile,
  HandoutListResponse,
  HandoutRevealRequest,
  HandoutRevealResponse,
  HandoutSaveRequest,
  HandoutSaveResponse,
  HandoutTargets,
} from '@sncc/protocol';
import { isPortableMode } from './profile';
import { projectRoot } from './toolchain';

/** 单个作业文件的大小上限（一份作业 = 一份实验的代码和电路，远用不了这么多） */
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
/** 文件名主体最长多少个字符（按字符数算，中文 emoji 都算一个） */
const MAX_NAME_CHARS = 80;
/** 列 U 盘上的作业最多收多少个文件 */
const MAX_FILES = 400;
/** 列表时每个文件最多读多少字节的内容（和能存的上限一样大：软件自己存进去的就一定读得回来） */
const MAX_READ_BYTES = DEFAULT_MAX_BYTES;
/** 列表时所有文件的内容加起来最多读多少字节（再多就不读内容了，只列名字）：防止 U 盘上塞满大文件把界面卡死 */
const MAX_TOTAL_READ = 32 * 1024 * 1024;
/** 列表时最多走多少个目录项（U 盘上文件很多时别转个没完） */
const MAX_WALK = 30000;
/** 写了一半的临时文件放了多久算垃圾（正常只活几毫秒；别的实例正在写的不会这么老） */
const STALE_TMP_MS = 60 * 1000;
/** 文件夹名（U 盘根目录下 / 桌面下） */
export const HANDOUT_FOLDER = '芯工坊作业';
const SUFFIX: Record<'task' | 'homework', string> = { task: '.sncctask.json', homework: '.sncchomework.json' };
/** 收作业时认的两种文件：学生交的作业、学生导出的学习记录 */
export const COLLECT_SUFFIXES = ['.sncchomework.json', '.snccreport.json'];
/** Windows 不许文件名里出现的字符，连同控制字符一起换成 _（路径分隔符也在里面，堵死拼接逃逸）；
 *  零宽字符和「从右往左」那类控制符也换掉——留着的话资源管理器里的文件名会倒着显示，后缀都能伪装 */
const ILLEGAL = /[\\/:*?"<>|\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** 写文件用的临时文件的名字样子：xxx.sncctask.json.tmp-<进程号>-<时间>-<序号> */
const TMP_NAME = /\.tmp-\d+-\d+-\d+$/;

/** 收走「芯工坊作业」里写了一半的旧临时文件（存到一半被杀 / 断电 / 拔盘留下的）：只动放了一分钟以上的，别的实例正在写的那么新 */
function removeStaleTmp(folder: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return;
  }
  const now = Date.now();
  for (const e of entries) {
    if (!e.isFile() || !TMP_NAME.test(e.name)) continue;
    try {
      const p = path.join(folder, e.name);
      if (now - fs.statSync(p).mtimeMs > STALE_TMP_MS) fs.rmSync(p, { force: true });
    } catch {
      /* 删不掉就留着，下次再收 */
    }
  }
}
/** Windows 保留的设备名（带不带后缀都算），拿来当文件名会出怪事，后面补个 _ */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..+)?$/i;
/** 列 U 盘时跳过的系统文件夹 */
const SKIP_DIRS = new Set(['system volume information', '$recycle.bin', 'found.000', 'node_modules']);
/** 软件自己的文件夹（U 盘模式时整个软件都在 U 盘上，里面不会有作业） */
const APP_FOLDER_PREFIX = '芯工坊 sncc';

/** 这台电脑现在有哪些地方可以存：各盘的类型和卷标、桌面的真实路径 */
export interface HandoutPlaces {
  drives: { drive: string; removable: boolean; label: string }[];
  desktop: string | null;
}

/** 问一次 Windows（0.3 秒左右）：各盘的类型和卷标 + 桌面文件夹。问不到就当都没有 */
function queryPlaces(): Promise<HandoutPlaces> {
  const none: HandoutPlaces = { drives: [], desktop: null };
  if (process.platform !== 'win32') return Promise.resolve(none);
  const script =
    '$d = Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, DriveType, VolumeName; ' +
    '$o = @{ drives = @(foreach ($x in $d) { @{ drive = [string]$x.DeviceID; type = [int]$x.DriveType; label = [string]$x.VolumeName } }); ' +
    'desktop = [Environment]::GetFolderPath("Desktop") }; ' +
    '$o | ConvertTo-Json -Compress -Depth 4';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
      if (err) return resolve(none);
      try {
        const raw = JSON.parse(String(stdout).replace(/^\uFEFF/, '')) as { drives?: unknown; desktop?: unknown };
        const drives: HandoutPlaces['drives'] = [];
        for (const d of Array.isArray(raw.drives) ? raw.drives : []) {
          const row = d as { drive?: unknown; type?: unknown; label?: unknown } | null;
          if (row && typeof row.drive === 'string' && /^[a-z]:$/i.test(row.drive.trim())) {
            drives.push({ drive: row.drive.trim().toUpperCase(), removable: row.type === 2, label: typeof row.label === 'string' ? row.label.trim() : '' });
          }
        }
        resolve({ drives, desktop: typeof raw.desktop === 'string' && raw.desktop.trim() ? path.resolve(raw.desktop.trim()) : null });
      } catch {
        resolve(none);
      }
    });
  });
}

/**
 * 作业文件名清洗：去首尾空白 → 非法字符换 _ → 保证以这种文件的后缀结尾 → 去末尾点和空格 → 限长 → 保留名补 _。
 * 主体（去掉后缀的那部分）为空回 null（没法当文件名）。
 */
export function sanitizeHandoutName(raw: unknown, kind: 'task' | 'homework'): string | null {
  if (typeof raw !== 'string') return null;
  const suffix = SUFFIX[kind];
  let name = raw.trim().replace(ILLEGAL, '_');
  // 带着哪一种后缀来的都先去掉（老师把学生交的文件名改了改当自己的作业发），下面再补上对的那个
  for (const s of [SUFFIX.task, SUFFIX.homework]) {
    if (name.toLowerCase().endsWith(s)) {
      name = name.slice(0, Math.max(0, name.length - s.length));
      break;
    }
  }
  name = name.replace(/[. ]+$/, '');
  name = Array.from(name).slice(0, MAX_NAME_CHARS).join('').replace(/[. ]+$/, '');
  if (!name) return null;
  const full = `${name}${suffix}`;
  return RESERVED.test(full) ? `_${full}` : full;
}

/** 递增序号：同一毫秒里连存两个文件，临时文件名也不重样 */
let tmpSeq = 0;

/** 作业文件里的提交编号（学生第一次交这份作业时生成、记在他自己电脑上；文件里没有 / 坏文件回 null） */
function submissionId(text: string): string | null {
  try {
    const o = JSON.parse(text) as { sid?: unknown } | null;
    return o && typeof o === 'object' && typeof o.sid === 'string' && o.sid ? o.sid : null;
  } catch {
    return null;
  }
}

/**
 * 默认的「打开文件夹」：资源管理器对参数里的空格和引号很挑剔，路径用引号包住、自己拼命令行；
 * detached + unref：资源管理器开它的窗口，服务不等它。只有用户点了「打开文件夹」才会走到这里。
 */
function revealWithExplorer(folder: string): void {
  // 开发实例和界面冒烟用环境变量 SNCC_HANDOUT_DESKTOP 把「桌面」指到了别处——那种实例是给自动化用的，
  // 只把文件夹建出来、不真弹资源管理器（否则跑一遍冒烟就在作者的桌面上弹一个窗口）
  if (process.env.SNCC_HANDOUT_DESKTOP) return;
  const quoted = `"${folder.replace(/"/g, '').replace(/[\\]+$/, '')}"`;
  const child = spawn('explorer.exe', [quoted], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

export interface HandoutDeps {
  /** 问 Windows 各盘和桌面在哪；测试注入假的 */
  places?: () => Promise<HandoutPlaces>;
  /** 「U 盘」目标直接用这个盘符根（测试用） */
  usbRoot?: string;
  /** 桌面文件夹在哪（测试、界面冒烟用）；正式运行问 Windows，或者看环境变量 SNCC_HANDOUT_DESKTOP。存的时候都会再套一层「芯工坊作业」 */
  desktopDir?: string;
  /** 现在是不是 U 盘模式（默认按环境变量判） */
  portable?: boolean;
  /** U 盘模式下软件所在的文件夹（默认工程根目录） */
  appRoot?: string;
  /** 「打开文件夹」的实现；测试注入假的免得真弹窗口 */
  reveal?: (folder: string) => void;
  maxBytes?: number;
  maxFiles?: number;
  /** 列表时所有文件的内容加起来最多读多少字节（测试把它调小，免得真写几十 MB） */
  maxTotalReadBytes?: number;
}

export interface HandoutStore {
  targets(): Promise<HandoutTargets>;
  save(req: HandoutSaveRequest): Promise<HandoutSaveResponse>;
  /** 列出 U 盘上所有的作业 / 学习记录文件（从盘的根目录递归找，跳过系统文件夹和软件自己的文件夹） */
  list(): Promise<HandoutListResponse>;
  reveal(req: HandoutRevealRequest): Promise<HandoutRevealResponse>;
}

/** main.ts 用的单例 */
export const handout: HandoutStore = createHandoutStore();

export function createHandoutStore(deps: HandoutDeps = {}): HandoutStore {
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxFiles = deps.maxFiles ?? MAX_FILES;
  const maxTotalRead = deps.maxTotalReadBytes ?? MAX_TOTAL_READ;
  const getPlaces = deps.places ?? queryPlaces;
  const doReveal = deps.reveal ?? revealWithExplorer;
  const portable = (): boolean => deps.portable ?? isPortableMode();
  const appRoot = (): string => path.resolve(deps.appRoot ?? projectRoot);
  let cache: { at: number; places: HandoutPlaces } | null = null;

  /** 各盘和桌面在哪：问一次留 5 秒（和 profile.ts 的 driveInfo 一样的思路） */
  async function places(): Promise<HandoutPlaces> {
    if (cache && Date.now() - cache.at < 5000) return cache.places;
    const p = await getPlaces();
    cache = { at: Date.now(), places: p };
    return p;
  }

  /** U 盘：测试指定的盘 / U 盘模式下软件所在的盘 / Windows 报的第一块可移动磁盘 */
  async function usb(): Promise<{ root: string; drive: string; label: string } | null> {
    if (deps.usbRoot) {
      // 指定的文件夹就当成整块「U 盘」用（不是它所在的那个盘）——测试才不会写到真的盘根目录去
      const root = path.resolve(deps.usbRoot);
      return { root: root + path.sep, drive: path.parse(root).root.replace(/[\\/]$/, ''), label: '测试盘' };
    }
    if (portable()) {
      const drive = path.parse(appRoot()).root.replace(/[\\/]$/, '');
      return { root: drive + path.sep, drive, label: '' };
    }
    const found = (await places()).drives.find((d) => d.removable);
    return found ? { root: found.drive + path.sep, drive: found.drive, label: found.label } : null;
  }

  /** 桌面文件夹在哪：测试 / 冒烟指定的优先，其次环境变量 SNCC_HANDOUT_DESKTOP（界面冒烟用它换到别处，别真往桌面写），最后问 Windows */
  async function desktopRoot(): Promise<string | null> {
    if (deps.desktopDir) return path.resolve(deps.desktopDir);
    const fromEnv = process.env.SNCC_HANDOUT_DESKTOP;
    if (fromEnv) return path.resolve(fromEnv);
    return (await places()).desktop;
  }

  /** 某个目标的「芯工坊作业」文件夹；U 盘没插 / 找不到桌面回 null（不建） */
  async function folderOf(target: 'usb' | 'desktop'): Promise<string | null> {
    if (target === 'desktop') {
      const desk = await desktopRoot();
      return desk ? path.join(desk, HANDOUT_FOLDER) : null;
    }
    const u = await usb();
    return u ? path.join(u.root, HANDOUT_FOLDER) : null;
  }

  async function targets(): Promise<HandoutTargets> {
    const [u, desk] = await Promise.all([usb(), desktopRoot()]);
    return {
      ok: true,
      usb: u ? { drive: u.drive, label: u.label } : null,
      desktop: desk ? path.join(desk, HANDOUT_FOLDER) : null,
      portable: portable(),
    };
  }

  async function save(req: HandoutSaveRequest): Promise<HandoutSaveResponse> {
    const kind = req?.kind === 'homework' ? 'homework' : req?.kind === 'task' ? 'task' : null;
    if (!kind) return { ok: false, error: '不认识的文件种类，只能是老师发的作业或学生交的作业' };
    if (typeof req.text !== 'string') return { ok: false, error: '文件内容不是文字，没法保存' };
    if (Buffer.byteLength(req.text, 'utf8') > maxBytes) return { ok: false, error: '这份文件太大了（超过 4MB），存不了' };
    const name = sanitizeHandoutName(req.name, kind);
    if (!name) return { ok: false, error: '文件名不能用：换成别的名字再试' };
    const target = req.target === 'desktop' ? 'desktop' : req.target === 'usb' ? 'usb' : null;
    if (!target) return { ok: false, error: '没说存到哪里（U 盘还是桌面）' };
    const folder = await folderOf(target);
    if (!folder) {
      return { ok: false, error: target === 'usb' ? '没找到 U 盘，把 U 盘插上再试，或改选「桌面」' : '找不到桌面文件夹，改选「U 盘」试试' };
    }
    try {
      fs.mkdirSync(folder, { recursive: true });
      const root = path.resolve(folder);
      const pick = (n: string): string => path.resolve(path.join(root, n));
      let file = pick(name);
      if (!file.startsWith(root + path.sep)) return { ok: false, error: '文件名不能用：换成别的名字再试' };
      let finalName = name;
      let replaced = false;
      if (fs.existsSync(file)) {
        let old: string | null = null;
        try {
          old = fs.readFileSync(file, 'utf8');
        } catch {
          old = null;
        }
        if (old === req.text) return { ok: true, path: file, folder: root, name: finalName, replaced: false };
        // 学生重交自己的作业（文件里的提交编号相同）：新的替换旧的，一个人一份。
        // 编号不同（同名同班的两个人）或者文件里没带编号：谁也不覆盖谁，和老师的作业一样另存成「名字 (n)」
        const newSid = kind === 'homework' ? submissionId(req.text) : null;
        const mine = newSid !== null && newSid === (old === null ? null : submissionId(old));
        if (mine) {
          replaced = true;
        } else {
          // 老师的作业重名且内容不一样：不覆盖，另存成「名字 (2)」
          const stem = name.slice(0, name.length - SUFFIX[kind].length);
          let n = 2;
          for (; n <= 99; n += 1) {
            const cand = pick(`${stem} (${n})${SUFFIX[kind]}`);
            if (!fs.existsSync(cand)) {
              finalName = `${stem} (${n})${SUFFIX[kind]}`;
              file = cand;
              break;
            }
          }
          if (n > 99) return { ok: false, error: '同名文件太多了，最多 99 个，换个名字再试' };
        }
      }
      removeStaleTmp(root);
      tmpSeq = (tmpSeq + 1) % 1_000_000;
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${tmpSeq}`;
      try {
        fs.writeFileSync(tmp, req.text, 'utf8');
        fs.renameSync(tmp, file);
      } catch (e) {
        // 没写成（U 盘拔了 / 写保护）：自己刚写的半个临时文件擦掉，再报原因
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          /* 擦不掉就算了，下次存的时候 removeStaleTmp 会收走 */
        }
        throw e;
      }
      return { ok: true, path: file, folder: root, name: finalName, replaced };
    } catch {
      return { ok: false, error: target === 'usb' ? '写不进 U 盘，看看 U 盘是不是被写保护了，或者已经拔掉了' : '写不进桌面上的文件夹，改选「U 盘」试试' };
    }
  }

  async function list(): Promise<HandoutListResponse> {
    const u = await usb();
    if (!u) return { ok: false, error: '没找到 U 盘，把收来的 U 盘插上再点' };
    const files: HandoutFile[] = [];
    const appDir = portable() ? path.resolve(appRoot()).toLowerCase() : null;
    let walked = 0;
    let full = false;
    let readBytes = 0;
    const walk = (dir: string, depth: number): void => {
      if (full || depth > 8) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return; // 系统文件夹、没权限的文件夹：跳过
      }
      for (const e of entries) {
        if (full) return;
        walked += 1;
        if (walked > MAX_WALK) {
          full = true;
          return;
        }
        const p = path.join(dir, e.name);
        // 目录联接 / 符号链接两头都不算（isDirectory、isFile 都是 false），不会被带出 U 盘
        if (e.isDirectory()) {
          const low = e.name.toLowerCase();
          if (SKIP_DIRS.has(low) || low.startsWith(APP_FOLDER_PREFIX) || (appDir !== null && path.resolve(p).toLowerCase() === appDir)) continue;
          walk(p, depth + 1);
        } else if (e.isFile() && COLLECT_SUFFIXES.some((s) => e.name.toLowerCase().endsWith(s))) {
          try {
            const st = fs.statSync(p);
            let text: string | null = null;
            // 单个太大的、或者这次读的内容总量已经到顶的：只列名字不读内容（text 为 null，界面会说明）
            if (st.size <= MAX_READ_BYTES && readBytes + st.size <= maxTotalRead) {
              readBytes += st.size;
              try {
                text = fs.readFileSync(p, 'utf8');
              } catch {
                text = null;
              }
            }
            files.push({ path: p, name: e.name, size: st.size, mtime: st.mtimeMs, text });
          } catch {
            /* 读不了的就跳过 */
          }
          if (files.length >= maxFiles) {
            full = true;
            return;
          }
        }
      }
    };
    try {
      walk(u.root, 0);
    } catch {
      return { ok: false, error: '读 U 盘的时候出了问题，拔了重插一下再试' };
    }
    files.sort((a, b) => b.mtime - a.mtime);
    return { ok: true, files, ...(full ? { truncated: true } : {}) };
  }

  async function reveal(req: HandoutRevealRequest): Promise<HandoutRevealResponse> {
    const target = req?.target === 'desktop' ? 'desktop' : req?.target === 'usb' ? 'usb' : null;
    if (!target) return { ok: false, error: '没说打开哪个文件夹' };
    const folder = await folderOf(target);
    if (!folder) return { ok: false, error: target === 'usb' ? '没找到 U 盘：插上再试' : '找不到桌面文件夹' };
    try {
      fs.mkdirSync(folder, { recursive: true });
      doReveal(folder);
      return { ok: true };
    } catch {
      return { ok: false, error: '文件夹打不开' };
    }
  }

  return { targets, save, list, reveal };
}
