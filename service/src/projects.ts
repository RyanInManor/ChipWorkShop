/**
 * 实验文件存取：实验存进「文档\芯工坊\实验」文件夹，清浏览器缓存、换窗口都不丢。
 * 五个动作：列表 / 保存 / 打开 / 删除 / 在资源管理器里显示。
 *
 * 安全的关键在实验名清洗：文件名一律取 sanitizeProjectName 之后的名字，
 * \ / : * ? " < > | 和控制字符全换成 _，所以 ..\、绝对路径这类拼接逃逸从源头上就不成立；
 * 文件路径拼好后还要再核一遍确实落在实验文件夹里（双保险）。
 *
 * 「文档」文件夹可能被 OneDrive 重定向，不能直接假定 <用户目录>\Documents：
 * 先读注册表 User Shell Folders 的 Personal（REG_EXPAND_SZ，要自己展开 %VAR%），
 * 读不到再退回 <用户目录>\Documents。默认目录懒解析，第一次用到才查，别拖慢服务启动。
 *
 * 写文件是原子的：先写同目录的临时文件再改名覆盖，写一半断了也不会留下坏掉的实验。
 * 所有错误都转成返回值里的中文 error，不往上抛；文案说清怎么办，不出现权限类字眼。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveDataDir } from './profile';
import type {
  ProjectDeleteResponse,
  ProjectFileInfo,
  ProjectListResponse,
  ProjectOpenResponse,
  ProjectSaveRequest,
  ProjectSaveResponse,
} from '@sncc/protocol';

/** 单个实验文件的大小上限（默认 4MB，一个实验的代码和电路远用不了这么大） */
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
/** 列表最多返回多少个实验 */
const MAX_LIST = 200;
/** 实验名最长多少个字符（按字符数算，中文 emoji 都算一个） */
const MAX_NAME_CHARS = 60;
/** 实验文件的扩展名是固定的 */
const EXT = '.sncc.json';
/** Windows 不许文件名里出现的字符，连同控制字符一起换成 _（路径分隔符也在里面，堵死拼接逃逸） */
const ILLEGAL = /[\\/:*?"<>|\x00-\x1f\x7f]/g;
/** Windows 保留的设备名，拿来当实验名会出怪事，后面补个 _ */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export interface ProjectsDeps {
  /** 实验文件夹；默认按 SNCC_PROJECTS_DIR 环境变量，再默认 = 文档\芯工坊\实验。测试指向自己的临时目录 */
  dir?: string;
  /** 单个实验文件的大小上限（字节） */
  maxBytes?: number;
  /** 「在资源管理器里显示」的实现；默认调 explorer.exe，测试注入假的免得真弹窗口 */
  reveal?: (target: string | null) => void;
}

export interface ProjectsStore {
  list(): ProjectListResponse;
  save(req: ProjectSaveRequest): ProjectSaveResponse;
  open(name: string): ProjectOpenResponse;
  remove(name: string): ProjectDeleteResponse;
  reveal(name?: string): { ok: boolean; error?: string };
  dirPath(): string;
}

/* ---------------- 「文档」文件夹与默认目录 ---------------- */

/** 展开 %VAR% 形式的环境变量（注册表里查出来的是没展开的 REG_EXPAND_SZ） */
export function expandEnvVars(s: string): string {
  return s.replace(/%([^%]+)%/g, (whole, name: string) => process.env[name] ?? whole);
}

/** 从注册表读「文档」的真实路径；读不到回 null（调用方自己退回默认值） */
function readDocumentsDirFromRegistry(): string | null {
  let stdout: string;
  try {
    const r = spawnSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 },
    );
    if (r.status !== 0 || r.error) return null;
    stdout = r.stdout ?? '';
  } catch {
    return null;
  }
  for (const line of stdout.split(/\r?\n/)) {
    // 输出形如 “    Personal    REG_EXPAND_SZ    %USERPROFILE%\Documents”；
    // 值里可能有空格，从类型标记后面整段取，别按空白切开
    const m = /\bPersonal\s+(?:REG_EXPAND_SZ|REG_SZ)\s+(.+)$/.exec(line.trim());
    if (!m) continue;
    const expanded = expandEnvVars(m[1].trim()).trim();
    return expanded || null;
  }
  return null;
}

/** 「文档」文件夹：先查注册表（OneDrive 重定向后真实路径在里面），查不到退回 <用户目录>\Documents */
export function resolveDocumentsDir(): string {
  return readDocumentsDirFromRegistry() ?? path.join(os.homedir(), 'Documents');
}

/** 默认的实验文件夹：SNCC_PROJECTS_DIR 设了就用它；便携模式下用数据目录里的「实验」
 * （存档跟着 U 盘走，实验也是档案的一部分，见 profile.ts）；都没有 = 文档\芯工坊\实验 */
export function resolveDefaultProjectsDir(): string {
  const fromEnv = process.env.SNCC_PROJECTS_DIR;
  if (fromEnv) return path.resolve(fromEnv);
  const dataDir = resolveDataDir();
  if (dataDir) return path.join(dataDir, '实验');
  return path.join(resolveDocumentsDir(), '芯工坊', '实验');
}

/**
 * 软件改名「芯工坊」之前，实验存在 文档\SNCC\实验。真正启动服务的时候调一次（测试里不调，别去碰真实的「文档」）：
 * 新文件夹还是空的、旧文件夹里有实验，就把它们挪过来（新文件夹里已有的同名文件不覆盖）。旧文件夹本身留着不删。
 * 任何一步出问题都只是“没挪”，不影响使用。
 */
export function migrateLegacyProjectsDir(): void {
  try {
    if (process.env.SNCC_PROJECTS_DIR) return; // 指定了别的文件夹：按指定的来，不碰「文档」
    const docs = resolveDocumentsDir();
    const old = path.join(docs, 'SNCC', '实验');
    const next = path.join(docs, '芯工坊', '实验');
    if (!fs.existsSync(old)) return;
    const names = fs.readdirSync(old).filter((n) => n.endsWith(EXT));
    if (names.length === 0) return;
    fs.mkdirSync(next, { recursive: true });
    if (fs.readdirSync(next).length > 0) return; // 新文件夹里已经有东西：不替学生做决定
    for (const n of names) {
      const dst = path.join(next, n);
      if (!fs.existsSync(dst)) fs.renameSync(path.join(old, n), dst);
    }
  } catch {
    // 挪不动就留在旧文件夹里，学生还能自己拷
  }
}

/* ---------------- 实验名清洗 ---------------- */

/**
 * 实验名清洗：去首尾空白 → 非法字符换 _ → 去末尾点和空格 → 限长（不劈开 emoji）→ 保留名补 _。
 * 返回 null = 清洗完是空的（比如名字只有点和空格，或者本来就是 . / ..），没法当文件名。
 */
export function sanitizeProjectName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let name = raw.trim().replace(ILLEGAL, '_');
  // Windows 不许文件名以点或空格结尾（末尾的点会被系统吃掉，尾随空格各工具处理不一）；. 和 .. 也因此被拦下
  name = name.replace(/[. ]+$/, '');
  name = Array.from(name).slice(0, MAX_NAME_CHARS).join('');
  // 截断可能正好停在点或空格上，补一刀
  name = name.replace(/[. ]+$/, '');
  if (RESERVED.test(name)) name += '_';
  return name || null;
}

/** 大小上限的中文说法（给提示语用） */
function fmtLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))}MB` : `${Math.ceil(bytes / 1024)}KB`;
}

/** 递增序号：同一毫秒里连存两个实验，临时文件名也不重样 */
let tmpSeq = 0;

/**
 * 默认的「在资源管理器里显示」。资源管理器对参数里的空格和引号很挑剔，
 * Node 默认的参数拼法会把带空格的路径拆散，所以 windowsVerbatimArguments 自己拼命令行：
 * 给了文件就 /select,"完整路径" 选中它，没给就打开实验文件夹（路径用引号包住）。
 * detached + unref：资源管理器开它的窗口，服务不等它。路径里的引号在 Windows 文件名里本来就不合法，
 * 这里再剥一道，纯属双保险。
 */
function revealWithExplorer(target: string | null, folder: string): void {
  const quoted = (p: string): string => `"${p.replace(/"/g, '').replace(/[\\]+$/, '')}"`;
  const arg = target === null ? quoted(folder) : `/select,${quoted(target)}`;
  const child = spawn('explorer.exe', [arg], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' });
  // 起不来（极端情况）也不让没人接的 error 事件把进程带崩
  child.on('error', () => {});
  child.unref();
}

/** main.ts 用的单例：默认目录懒解析（第一次用到才查注册表），默认的 reveal 真开资源管理器 */
export const projects: ProjectsStore = createProjectsStore();

export function createProjectsStore(deps: ProjectsDeps = {}): ProjectsStore {
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;
  const doReveal = deps.reveal ?? ((target: string | null) => revealWithExplorer(target, dir()));
  let cachedDir: string | null = deps.dir ? path.resolve(deps.dir) : null;
  const dir = (): string => (cachedDir ??= resolveDefaultProjectsDir());

  /** 清洗后的名字 → 实验文件夹里的完整路径；再核一遍没跑出文件夹，返回 null 当成名字不合法 */
  function filePath(name: string): string | null {
    const root = path.resolve(dir());
    const file = path.resolve(path.join(root, name + EXT));
    return file === root || file.startsWith(root + path.sep) ? file : null;
  }

  function save(req: ProjectSaveRequest): ProjectSaveResponse {
    const name = sanitizeProjectName((req as ProjectSaveRequest | null | undefined)?.name);
    if (!name) return { ok: false, error: '实验名不能为空' };
    const respond = (r: ProjectSaveResponse): ProjectSaveResponse => ({ ...r, name });
    const project = (req as { project?: unknown }).project;
    if (typeof project !== 'object' || project === null || Array.isArray(project)) {
      return respond({ ok: false, error: '实验内容格式不对，保存不了，回到工作台再试一次' });
    }
    let text: string;
    try {
      text = JSON.stringify(project);
    } catch {
      return respond({ ok: false, error: '实验内容里有存不进去的东西，保存失败' });
    }
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      return respond({ ok: false, error: `实验内容太大了，存不进去（上限 ${fmtLimit(maxBytes)}）` });
    }
    const file = filePath(name);
    if (!file) return respond({ ok: false, error: '实验名不能为空' });
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file) && req.overwrite !== true) {
        return respond({ ok: false, conflict: true, error: '已经有同名的实验了' });
      }
      // 原子写：先写同目录的临时文件，再改名覆盖。就算写一半断掉，实验文件夹里也不会留下坏文件
      const tmp = `${file}.${Date.now()}-${(tmpSeq++).toString(36)}.tmp`;
      let written = false;
      try {
        fs.writeFileSync(tmp, text, 'utf8');
        written = true;
        fs.renameSync(tmp, file);
      } catch (e) {
        // 留下没写完的临时文件会一直躺在列表边上，能删就删掉
        try {
          if (written) fs.unlinkSync(tmp);
        } catch {
          /* 清理失败就算了，别盖住真正的错误 */
        }
        throw e;
      }
      let savedAt = Date.now();
      try {
        savedAt = fs.statSync(file).mtimeMs;
      } catch {
        /* stat 不了就用当前时间，不影响保存成功 */
      }
      return respond({ ok: true, savedAt });
    } catch {
      return respond({ ok: false, error: '实验文件夹写不进去，请检查「文档」文件夹是否可用' });
    }
  }

  function list(): ProjectListResponse {
    const root = dir();
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch (e) {
      // 文件夹还没建（一个实验都没存过）当空的，不算错
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return { dir: root, projects: [] };
      return { dir: root, projects: [], error: '实验文件夹读不了，请检查「文档」文件夹是否可用' };
    }
    const items: ProjectFileInfo[] = [];
    for (const entry of entries) {
      // 只认 .sncc.json 结尾的普通文件；临时文件、别的文件、同名文件夹全跳过
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(EXT)) continue;
      let st: fs.Stats;
      try {
        st = fs.statSync(path.join(root, entry.name));
      } catch {
        continue; // 列的瞬间文件刚好被删了：这一条不算
      }
      items.push({ name: entry.name.slice(0, -EXT.length), savedAt: st.mtimeMs, size: st.size });
      if (items.length >= MAX_LIST) break;
    }
    items.sort((a, b) => b.savedAt - a.savedAt);
    return { dir: root, projects: items };
  }

  function open(name: string): ProjectOpenResponse {
    const clean = sanitizeProjectName(name);
    if (!clean) return { ok: false, error: '实验名不能为空' };
    const file = filePath(clean);
    if (!file) return { ok: false, error: '没有找到这个实验' };
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return { ok: false, error: '没有找到这个实验' };
      return { ok: false, error: '实验读不出来，请检查「文档」文件夹是否可用' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: '这个实验文件坏了，打不开' };
    }
    // 文件的形状必须是 { sncc: '1', project: {...} }：project 字段得是个对象
    const j = parsed as { project?: unknown } | null;
    const badShape =
      typeof j !== 'object' || j === null || Array.isArray(j) ||
      typeof j.project !== 'object' || j.project === null || Array.isArray(j.project);
    if (badShape) return { ok: false, error: '这个文件不是芯工坊的实验文件' };
    return { ok: true, content: j };
  }

  function remove(name: string): ProjectDeleteResponse {
    const clean = sanitizeProjectName(name);
    if (!clean) return { ok: false, error: '实验名不能为空' };
    const file = filePath(clean);
    if (!file) return { ok: false, error: '没有找到这个实验' };
    if (!fs.existsSync(file)) return { ok: false, error: '没有找到这个实验' };
    try {
      fs.unlinkSync(file);
      return { ok: true };
    } catch {
      // Windows 上文件被别的程序占着时删不掉（比如正开着别的软件看这个文件）
      return { ok: false, error: '这个实验现在删不掉，请稍后再试' };
    }
  }

  function reveal(name?: string): { ok: boolean; error?: string } {
    const clean = typeof name === 'string' ? sanitizeProjectName(name) : null;
    const target = clean ? filePath(clean) : null;
    try {
      doReveal(target);
      return { ok: true };
    } catch {
      return { ok: false, error: '打不开实验文件夹' };
    }
  }

  return { list, save, open, remove, reveal, dirPath: () => dir() };
}
