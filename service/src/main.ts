/**
 * SNCC 本机服务入口。只监听 127.0.0.1，外网访问不到，不要任何云服务器。
 * 干三件事：编译（调本机 SDCC）、烧录（调本机 stcgal）、把界面网页发给浏览器。
 * 启动后会弹出一个独立窗口（Edge 的应用模式，看起来就是普通软件）。
 *
 * 安全模型：浏览器里任何网页都会向 127.0.0.1 发请求（CSRF），DNS 重绑定还能把坏域名指到本机，
 * 所以除了只读接口，有副作用的写接口（/api/compile、/api/flash、/api/flash/cancel、/api/projects/*、/api/shutdown、/api/handout/*）
 * 要同时过三道闸：
 *   ① Host 头必须是本机（防 DNS 重绑定：坏页面发来的请求 Host 还是它自己的域名）；
 *   ② Content-Type 必须是 application/json（HTML 表单只能发三种简单类型，表单偷偷提交到不了这里）；
 *   ③ Origin / Sec-Fetch-Site 头存在时必须本机同源（跨站脚本 fetch 带着跨站 Origin，直接挡下）。
 * 全程不发任何 CORS 头：就算哪道闸漏了，跨站脚本也读不到响应。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { FlashRequest, HandoutRevealRequest, HandoutSaveRequest, HealthInfo, ProjectSaveRequest } from '@sncc/protocol';
import { compile } from './compile';
import { listPorts } from './ports';
import { cancelFlash, getJob, listJobs, startFlash } from './flash';
import { findSdcc, findStcgal, projectRoot, warmToolchain } from './toolchain';
import { getScenery, sceneryDir } from './scenery';
import { ensureMusicLocalHint, getPlaylist, sendMusic } from './music';
import { getNews } from './news';
import { migrateLegacyProjectsDir, projects as defaultProjects, type ProjectsStore } from './projects';
import { createProfileStore, resolveDataDir, type ProfileStore } from './profile';
import { handout as defaultHandout, type HandoutStore } from './handout';
import { initLog, logError, logInfo } from './log';
import { createUpdateController, type UpdateController, UpdateActionError, type UpdateStatus } from './update/controller';
import { updateBaseDir } from './update/paths';
import { MAX_PACKAGE_BYTES } from './update/manifest';

const VERSION = '0.4.5';
const HOST = '127.0.0.1';
const START_PORT = Number(process.env.SNCC_PORT) || 47851;
/** 最多往后试几个端口 */
const PORT_TRIES = 20;
const MAX_BODY = 4 * 1024 * 1024;
const defaultAppDist = path.join(projectRoot, 'app', 'dist');
/** 内置风景包（断网时每日风景的备用图） */
const defaultPackDir = path.join(projectRoot, 'assets', 'scenery', 'pack');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

/** 测试要替换的实现都从这里注入；不传就用真身。 */
export interface AppDeps {
  compileImpl?: typeof compile;
  startFlashImpl?: typeof startFlash;
  getJobImpl?: typeof getJob;
  listJobsImpl?: typeof listJobs;
  cancelFlashImpl?: typeof cancelFlash;
  listPortsImpl?: typeof listPorts;
  getSceneryImpl?: typeof getScenery;
  getPlaylistImpl?: typeof getPlaylist;
  getNewsImpl?: typeof getNews;
  /** 实验文件（默认存「文档\芯工坊\实验」；测试用临时目录的 store） */
  projectsStore?: ProjectsStore;
  /** 存档（便携模式 / U 盘；默认按环境变量建，测试注入自己的） */
  profileStore?: ProfileStore;
  /** 作业文件（U 盘 / 桌面上的「芯工坊作业」文件夹；测试注入临时目录的） */
  handoutStore?: HandoutStore;
  healthImpl?: () => HealthInfo;
  /** 「设置 → 退出」的收尾（默认停烧录、关服务、进程退出）；测试注入空实现以免真的退出 */
  shutdownImpl?: () => void;
  /** 静态文件目录（默认 app/dist；测试指向自己的临时目录） */
  appDist?: string;
  /** 内置风景包目录（默认 <工程>/assets/scenery/pack；测试指向自己的临时目录） */
  sceneryPackDir?: string;
  /** 日志出口（默认写 build/logs 文件；测试注入收集器） */
  logImpl?: (line: string) => void;
  /** 更新调度（默认建真的；测试注入假的以免碰 %LOCALAPPDATA% 和定时器） */
  updateController?: UpdateController;
  /** 「重启并更新」成功后安排本服务退出（默认 500ms 后走真退出；测试注入空实现） */
  scheduleExitImpl?: () => void;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(text);
}

function plainText(res: http.ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(text);
}

type BodyResult = { ok: true; text: string } | { ok: false; tooLarge: boolean };

/** 超限之后最多再排干多少字节；再大就当恶意请求直接断（这时 413 可能送不到，属极限情况） */
const DRAIN_LIMIT = 64 * 1024 * 1024;

function readBody(req: http.IncomingMessage): Promise<BodyResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let discarded = 0;
    let done = false;
    const finish = (r: BodyResult) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size <= MAX_BODY) {
        chunks.push(c);
        return;
      }
      // 超限：不再收内容，把剩下的字节排干再裁决——客户端要发完请求，才能完整收到 413
      discarded += c.length;
      if (discarded > DRAIN_LIMIT) {
        finish({ ok: false, tooLarge: true });
        req.destroy();
      }
    });
    req.on('end', () => {
      finish(size > MAX_BODY ? { ok: false, tooLarge: true } : { ok: true, text: Buffer.concat(chunks).toString('utf8') });
    });
    req.on('error', () => finish({ ok: false, tooLarge: false }));
  });
}

/** 把没读完的请求体排干（发完再回错误，客户端才能收到响应；连接也好复用） */
function drain(req: http.IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    if (req.readableEnded) return resolve();
    req.on('end', () => resolve());
    req.on('error', () => resolve());
    req.on('close', () => resolve()); // 客户端中途断开也算排完
    req.resume();
  });
}

/** 更新动作的统一回话：成了给 { ok:true, status }，失败给 { ok:false, error, status }（都是 200，风格和 projects 一致） */
async function runUpdate(res: http.ServerResponse, update: UpdateController, fn: () => Promise<UpdateStatus> | UpdateStatus): Promise<void> {
  try {
    const status = await fn();
    sendJson(res, 200, { ok: true, status });
  } catch (e) {
    sendJson(res, 200, { ok: false, error: actionError(e), status: update.status() });
  }
}

function actionError(e: unknown): string {
  return e instanceof UpdateActionError || e instanceof Error ? (e as Error).message : String(e);
}

/** 上传的请求体超过上限 */
class BodyTooLargeError extends Error {}

/** 把请求体的原始字节落成一个文件（拖进来的更新包 zip），超限立刻断 */
async function readBodyToFile(req: http.IncomingMessage, destFile: string, maxBytes: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let size = 0;
    let settled = false;
    const done = (e?: Error) => {
      if (settled) return;
      settled = true;
      if (e) reject(e);
      else resolve();
    };
    const out = fs.createWriteStream(destFile);
    out.on('error', done);
    req.on('error', () => done(new Error('请求断了')));
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        out.destroy();
        done(new BodyTooLargeError());
      }
    });
    out.on('finish', () => done());
    req.pipe(out);
  });
}

/** URL 解析不了的怪请求回 400，而不是 500 */
function parseUrl(req: http.IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? '/', `http://${HOST}`);
  } catch {
    return null;
  }
}

/** 解码 URL 里的百分号转义；非法序列（比如 %FF 不是合法 UTF-8）回 null → 400 */
function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** 只认本机发来的请求（防 DNS 重绑定：坏网站把域名解析到 127.0.0.1 时 Host 头还是它自己的域名） */
export function isLocalHost(host: string): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host.toLowerCase());
}

/**
 * Origin / Sec-Fetch-Site 防线：这两个头是浏览器加的，头存在时必须本机同源；
 * 头不存在（curl、脚本直连）不拦——拦了会误伤学生自己写的调用。
 * 返回 null 表示放行，返回数字是要回的状态码。
 */
function originGuard(req: http.IncomingMessage): number | null {
  const origin = req.headers.origin;
  if (origin !== undefined) {
    try {
      const o = new URL(String(origin));
      const host = String(req.headers.host ?? '').toLowerCase();
      // Host 头在入口已经验过是本机；这里只要 Origin 的协议是 http、端口和 Host 一致即可
      //（127.0.0.1 和 localhost 都算本机，别因为写法不同误伤）
      const hostPort = host.includes(':') ? host.slice(host.lastIndexOf(':') + 1) : '80';
      const okHost = o.protocol === 'http:' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(o.hostname.toLowerCase());
      const okPort = (o.port || '80') === hostPort;
      if (!okHost || !okPort) return 403;
    } catch {
      return 403; // Origin: null（沙箱页面、跳转）也到不了写接口
    }
  }
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) {
    const s = String(site).toLowerCase();
    // none 是地址栏直接发起（用户亲手点的），不是跨站
    if (s !== 'same-origin' && s !== 'none') return 403;
  }
  return null;
}

/**
 * 写接口公共前置：Content-Type 闸 + Origin 闸 + 读体 + JSON 解析。
 * 失败时已经把错误响应写回去了，返回 null，调用方直接 return。
 */
async function readJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  opts: { allowEmpty?: boolean } = {},
): Promise<Record<string, unknown> | null> {
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!ct.includes('application/json')) {
    await drain(req);
    sendJson(res, 415, { ok: false, error: '请求必须是 application/json 格式' });
    return null;
  }
  const guard = originGuard(req);
  if (guard) {
    await drain(req);
    sendJson(res, guard, { ok: false, error: '请求来源不是本机界面' });
    return null;
  }
  const body = await readBody(req);
  if (!body.ok) {
    if (body.tooLarge) {
      sendJson(res, 413, { ok: false, error: '请求内容太大' });
    } else {
      sendJson(res, 400, { ok: false, error: '请求没有读完就断了' });
    }
    return null;
  }
  if (!body.text.trim()) {
    if (opts.allowEmpty) return {};
    sendJson(res, 400, { ok: false, error: '请求体是空的' });
    return null;
  }
  try {
    return JSON.parse(body.text) as Record<string, unknown>;
  } catch {
    sendJson(res, 400, { ok: false, error: '请求不是合法的 JSON' });
    return null;
  }
}

function serveStatic(res: http.ServerResponse, pathname: string, appDist: string): void {
  const decoded = safeDecode(pathname);
  if (decoded === null || decoded.includes('\0')) return plainText(res, 400, '路径不对');
  let rel = decoded;
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(appDist, rel));
  // 不许越出静态目录。Windows 的大小写、8.3 短文件名、ADS（file.txt:stream）都逃不出去：
  // 越界只能靠 ..（或反斜杠写法），normalize 后必然不在这个前缀里；join 也不会把别的盘符引进来
  if (!file.startsWith(appDist + path.sep) && file !== appDist) {
    return plainText(res, 403, '不允许的路径');
  }
  fs.stat(file, (err, st) => {
    const target = !err && st.isDirectory() ? path.join(file, 'index.html') : file;
    fs.readFile(target, (e, data) => {
      if (e) {
        // 找不到的路径一律回首页（单页应用的路由）；连首页都没有 = 界面还没打包
        fs.readFile(path.join(appDist, 'index.html'), (e2, index) => {
          if (e2) {
            plainText(res, 503, '界面还没打包（app/dist 不存在）。先在工程根目录执行 npm run build。');
            return;
          }
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
          res.end(index);
        });
        return;
      }
      const type = MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    });
  });
}

function health(): HealthInfo {
  return { app: 'sncc', version: VERSION, sdcc: findSdcc().status, stcgal: findStcgal().status };
}

/** 健康检查里的便携状态（store 建好之后才有；createApp 里包一层） */
function healthWithProfile(store: ProfileStore): HealthInfo {
  return { ...health(), portable: store.portable(), dataDir: store.dataDir() };
}

export function createApp(deps: AppDeps = {}): http.RequestListener {
  // 界面目录：默认 app/dist；环境变量 SNCC_APP_DIST 可以指到别处（几个人各编各的界面、各起一个服务，互不打扰）
  const appDist = deps.appDist ?? (process.env.SNCC_APP_DIST ? path.resolve(process.env.SNCC_APP_DIST) : defaultAppDist);
  const packDir = deps.sceneryPackDir ?? defaultPackDir;
  const doCompile = deps.compileImpl ?? compile;
  const doStartFlash = deps.startFlashImpl ?? startFlash;
  const doGetJob = deps.getJobImpl ?? getJob;
  const doListJobs = deps.listJobsImpl ?? listJobs;
  const doCancelFlash = deps.cancelFlashImpl ?? cancelFlash;
  const doListPorts = deps.listPortsImpl ?? listPorts;
  const doGetScenery = deps.getSceneryImpl ?? getScenery;
  const doGetPlaylist = deps.getPlaylistImpl ?? getPlaylist;
  const doGetNews = deps.getNewsImpl ?? getNews;
  const store = deps.projectsStore ?? defaultProjects;
  // 存档（便携模式）：本机实验文件夹接 projects store（拉 / 推实验用）；测试可以注入自己的
  const profile = deps.profileStore ?? createProfileStore({ localDir: () => store.dirPath() });
  // 作业文件：老师发的作业 / 学生交的作业直接写进 U 盘或桌面；测试注入自己的
  const handout = deps.handoutStore ?? defaultHandout;
  const doHealth = deps.healthImpl ?? (() => healthWithProfile(profile));
  const doShutdown = deps.shutdownImpl ?? realShutdown;
  const log = deps.logImpl ?? logInfo;
  // 更新调度：检查 / 暂存 / 应用。测试注入假的（updateController），不碰 %LOCALAPPDATA%
  const update = deps.updateController ?? createUpdateController({
    currentVersion: VERSION,
    installDir: projectRoot,
    baseDir: updateBaseDir(),
    log,
    scheduleExit:
      deps.scheduleExitImpl ??
      (() => {
        // 应用脚本已经在等进程退出；界面那边也会走关窗 → /api/shutdown。这里兜底，500ms 后自己收
        setTimeout(() => realShutdown(), 500);
      }),
  });

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = parseUrl(req);
    if (!url) return plainText(res, 400, '请求路径不对');
    const p = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    if (p === '/api/health' && method === 'GET') {
      // 真的健康检查先等后台把工具探完（异步的，等的时候别的请求照常处理；探完了这一步是现成的）。
      // 测试注入的那份（healthImpl）不碰工具，不用等
      if (!deps.healthImpl) await warmToolchain();
      return sendJson(res, 200, doHealth());
    }
    if (p === '/api/ports' && method === 'GET') return sendJson(res, 200, await doListPorts());
    if (p === '/api/scenery' && method === 'GET') return sendJson(res, 200, await doGetScenery());
    if (p === '/api/scenery/pack' && method === 'GET') {
      // 内置风景包的目录（标题、署名给界面）。index.json 是数组；不管文件是数组、还是别的形状，
      // 对外一律回 { items: [...] }，文件没有或坏了就当空包，界面好降级到每日壁纸
      let items: unknown[] = [];
      try {
        const raw: unknown = JSON.parse(fs.readFileSync(path.join(packDir, 'index.json'), 'utf8'));
        if (Array.isArray(raw)) items = raw;
        else if (raw && Array.isArray((raw as { items?: unknown[] }).items)) items = (raw as { items: unknown[] }).items;
      } catch {
        // 读不到就是空包
      }
      return sendJson(res, 200, { items });
    }
    if (p === '/api/music' && method === 'GET') return sendJson(res, 200, doGetPlaylist());
    if (p === '/api/news' && method === 'GET') return sendJson(res, 200, await doGetNews(url.searchParams.get('cat') ?? 'ai'));
    if (p === '/api/compile' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      if (typeof body.source !== 'string') return sendJson(res, 400, { ok: false, diagnostics: [{ severity: 'error', message: '请求里没有源码', zh: '请求里没有源码' }] });
      return sendJson(res, 200, doCompile({ source: body.source, filename: body.filename as string | undefined, model: body.model as 'small' | 'large' | undefined }));
    }
    if (p === '/api/flash' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      // 开发实例 / 界面冒烟实例（起开发实例时带 SNCC_SAFE_MODE=1）永远不真烧。
      // 12-19 凌晨一路复核测烧录舱卡片时守卫失效、真点了烧录，stcgal 对着 COM3 上的板子等上电（没写成）——从这以后实例自己挡住，不靠人记得。
      if (process.env.SNCC_SAFE_MODE === '1') {
        return sendJson(res, 200, {
          id: 'safe-mode',
          running: false,
          exitCode: 1,
          ok: false,
          log: '[SNCC] 这是开发 / 测试用的实例，不烧录。',
          needPowerCycle: false,
          startedAt: Date.now(),
        } as ReturnType<typeof doStartFlash>);
      }
      return sendJson(res, 200, doStartFlash(body as unknown as FlashRequest));
    }
    if (p === '/api/flash' && method === 'GET') return sendJson(res, 200, { jobs: doListJobs() });
    if (p === '/api/flash/cancel' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return sendJson(res, 200, { cancelled: doCancelFlash(String(body.id ?? url.searchParams.get('id') ?? '')) });
    }
    if (p === '/api/shutdown' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      sendJson(res, 200, { ok: true });
      doShutdown();
      return;
    }
    if (p.startsWith('/api/flash/') && method === 'GET') {
      const job = doGetJob(p.slice('/api/flash/'.length));
      return job ? sendJson(res, 200, job) : sendJson(res, 404, { error: '没有这个烧录任务' });
    }
    // 实验文件：存在「文档\芯工坊\实验」文件夹里。业务上的失败（名字非法、同名、找不到）都是 200 + ok:false + 中文 error，
    // 和编译、烧录的风格一致；请求本身不合法由 readJson 回 4xx。写接口过了 readJson 就自动过三道安全闸。
    if (p === '/api/projects' && method === 'GET') return sendJson(res, 200, store.list());
    if (p === '/api/projects/save' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, store.save(body as unknown as ProjectSaveRequest));
    }
    if (p === '/api/projects/open' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, store.open(typeof body.name === 'string' ? body.name : ''));
    }
    if (p === '/api/projects/delete' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, store.remove(typeof body.name === 'string' ? body.name : ''));
    }
    if (p === '/api/projects/reveal' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return sendJson(res, 200, store.reveal(typeof body.name === 'string' ? body.name : undefined));
    }
    // 存档（便携模式 / U 盘）：界面个人数据的数据目录读写 + 找别处的存档、合并。
    // 风格和 projects 一致：业务上的失败是 200 + ok:false + 中文 error；只有「普通模式没有档案」回 400
    if (p === '/api/profile' && method === 'GET') return sendJson(res, 200, profile.info());
    if (p === '/api/profile' && method === 'PUT') {
      const body = await readJson(req, res);
      if (!body) return;
      const r = profile.put(body.keys);
      return sendJson(res, r.ok || r.reason === 'write-failed' ? 200 : 400, r);
    }
    if (p === '/api/sync/scan' && method === 'GET') return sendJson(res, 200, await profile.scan());
    if (p === '/api/sync/read' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, profile.read(typeof body.path === 'string' ? body.path : ''));
    }
    if (p === '/api/sync/pull' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, profile.pull(typeof body.path === 'string' ? body.path : ''));
    }
    if (p === '/api/sync/write' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, profile.write(typeof body.path === 'string' ? body.path : '', body.keys));
    }
    if (p === '/api/sync/push' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, profile.push(typeof body.path === 'string' ? body.path : ''));
    }
    // 作业文件：存到 U 盘 / 桌面的「芯工坊作业」文件夹、列 U 盘上的作业、打开那个文件夹。
    // 风格和 projects 一样：业务上的失败（没插 U 盘、写不进去）是 200 + ok:false + 中文 error；写接口过了 readJson 就过三道安全闸
    if (p === '/api/handout/targets' && method === 'GET') return sendJson(res, 200, await handout.targets());
    if (p === '/api/handout/save' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, await handout.save(body as unknown as HandoutSaveRequest));
    }
    if (p === '/api/handout/list' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return sendJson(res, 200, await handout.list());
    }
    if (p === '/api/handout/reveal' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, await handout.reveal({ target: body.target } as unknown as HandoutRevealRequest));
    }
    // 更新：查状态、检查更新、装拖进来的包、下载网络源的新版、重启并更新、自动检查开关。
    // 风格和 projects 一样：业务上的失败是 200 + ok:false + 中文 error（status 里也带着）；请求不合法才是 4xx
    if (p === '/api/update/status' && method === 'GET') return sendJson(res, 200, { ok: true, status: update.status() });
    if (p === '/api/update/check' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return void (await runUpdate(res, update, () => update.checkNow()));
    }
    if (p === '/api/update/install-file' && method === 'POST') {
      // 拖进来的 zip：请求体就是 zip 的字节（不是 JSON），单独收。安全闸和写接口一样：Origin / Sec-Fetch-Site 过一道
      const guard = originGuard(req);
      if (guard) {
        await drain(req);
        return sendJson(res, guard, { ok: false, error: '请求来源不是本机界面' });
      }
      const ct = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!ct.startsWith('application/zip') && !ct.startsWith('application/octet-stream')) {
        await drain(req);
        return sendJson(res, 415, { ok: false, error: '要装的是 .zip 更新包，别的文件不收' });
      }
      const tempFile = path.join(os.tmpdir(), `sncc-update-upload-${process.pid}-${Date.now()}.zip`);
      try {
        await readBodyToFile(req, tempFile, MAX_PACKAGE_BYTES);
      } catch (e) {
        try { fs.rmSync(tempFile, { force: true }); } catch { /* 已经不在了 */ }
        const tooLarge = e instanceof BodyTooLargeError;
        return sendJson(res, tooLarge ? 413 : 400, { ok: false, error: tooLarge ? '这个文件太大（上限 400MB），不像芯工坊的更新包' : '文件没有读完就断了' });
      }
      try {
        await update.installFile(tempFile);
        return sendJson(res, 200, { ok: true, status: update.status() });
      } catch (e) {
        return sendJson(res, 200, { ok: false, error: actionError(e), status: update.status() });
      }
    }
    if (p === '/api/update/prepare' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return void (await runUpdate(res, update, () => update.prepare()));
    }
    if (p === '/api/update/apply' && method === 'POST') {
      const body = await readJson(req, res, { allowEmpty: true });
      if (!body) return;
      return void (await runUpdate(res, update, () => update.apply()));
    }
    if (p === '/api/update/settings' && method === 'POST') {
      const body = await readJson(req, res);
      if (!body) return;
      return sendJson(res, 200, { ok: true, status: update.setAutoCheck(body.autoCheck === true) });
    }
    if (p.startsWith('/api/')) return sendJson(res, 404, { error: '没有这个接口' });
    if (method !== 'GET' && method !== 'HEAD') {
      return plainText(res, 405, '方法不对');
    }
    // 内置风景包的图片（断网时每日风景的备用图，只读 assets/scenery/pack 里的文件）
    if (p.startsWith('/scenery/pack/')) {
      const decoded = safeDecode(p);
      if (decoded === null) return plainText(res, 400, '路径不对');
      const name = path.basename(decoded);
      // 文件名只认两位数字.jpg：目录遍历、ADS（00.jpg:stream）、别的扩展名全挡在正则这一道
      if (!/^\d{2}\.jpg$/.test(name)) {
        res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return;
      }
      const file = path.join(packDir, name);
      if (!fs.existsSync(file)) {
        res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    // 每日风景的图片缓存（只读 build/scenery 里的图片文件）
    if (p.startsWith('/scenery/')) {
      const decoded = safeDecode(p);
      if (decoded === null) return plainText(res, 400, '路径不对');
      const name = path.basename(decoded);
      if (!/^(bing|picsum)-\d{4}-\d{2}-\d{2}\.jpg$/i.test(name)) {
        res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return;
      }
      const file = path.join(sceneryDir, name);
      if (!fs.existsSync(file)) {
        res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    // 内置音乐（只读 music/ 目录里的音频文件；music.ts 自己还有一道文件名闸）
    if (p.startsWith('/music/')) {
      const name = safeDecode(p.slice('/music/'.length));
      if (name === null) return plainText(res, 400, '路径不对');
      sendMusic(req, res, name);
      return;
    }
    return serveStatic(res, p, appDist);
  };

  return (req, res) => {
    const startedAt = Date.now();
    const host = String(req.headers.host ?? '');
    if (!isLocalHost(host)) {
      // 只记 Host 是什么（帮排查），不记路径；坏 Host 的请求本来就可疑
      log(`拒绝非本机请求：Host=${host.slice(0, 100)}`);
      plainText(res, 403, '芯工坊只允许本机访问');
      return;
    }
    // 客户端中途断开时，流上的 error 事件没人接会把进程带崩——吞掉，业务层自己会发现
    req.on('error', () => {});
    res.on('error', () => {});
    res.on('finish', () => {
      // 只记方法、路径、状态码、耗时；请求体（源码）一个字都不落盘
      log(`${(req.method ?? 'GET').toUpperCase()} ${String(req.url ?? '/').slice(0, 200)} → ${res.statusCode} ${Date.now() - startedAt}ms`);
    });
    void handle(req, res).catch((e) => {
      logError('请求处理出错', e);
      try {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: '服务内部错误' });
        else res.end();
      } catch {
        // 响应发不出去（客户端已断开）就算了
      }
    });
  };
}

function createServer(): http.Server {
  const server = http.createServer(createApp());
  currentServer = server;
  return server;
}

let currentServer: http.Server | null = null;

function realShutdown(): void {
  const server = currentServer;
  if (!server) return;
  // 烧录还在跑就先停掉（只停我们自己启动的那个进程树）
  for (const job of listJobs()) if (job.running) cancelFlash(job.id);
  server.close();
  setTimeout(() => process.exit(0), 300).unref();
}

/**
 * 进程退出的最后一道收尾：把还在跑的烧录任务杀掉，别让 stcgal 占着 COM 口（R09 #6）。
 * 以前只有「设置 → 退出」（HTTP /api/shutdown → realShutdown）这一条路会收尾；
 * 学生直接关黑窗口 / Ctrl+C 时烧录进程没人管，COM 口被占着，重开软件烧不了还查不出原因。
 * 这里全用同步调用（taskkill 是 spawnSync）：'exit' 事件里只许跑同步代码。
 */
function cleanupFlashOnExit(): void {
  try {
    for (const job of listJobs()) {
      if (job.running) cancelFlash(job.id);
    }
  } catch {
    // 收尾失败就算了——进程马上要退了，不能再抛
  }
}

/** 端口上那个 SNCC 和自己是不是「同一种模式」：都是普通模式，或者都是便携模式且是同一个数据目录。
 *  12-17 U 盘模式：U 盘的窗口不能搭在普通模式的服务上（那样它根本不在 U 盘模式里，进度也不会写进 U 盘），反过来也一样——
 *  模式不同的当成「别的程序占的端口」，自己换下一个口。旧版本的服务不报 portable，按普通模式算（和以前一样不重复启动） */
function isOurs(port: number): Promise<boolean> {
  const myDir = resolveDataDir();
  return fetch(`http://${HOST}:${port}/api/health`, { signal: AbortSignal.timeout(1500) })
    .then((r) => r.json() as Promise<{ app?: string; portable?: boolean; dataDir?: string | null }>)
    .then((j) => {
      if (j.app !== 'sncc') return false;
      if (Boolean(j.portable) !== Boolean(myDir)) return false;
      return !myDir || sameDir(j.dataDir, myDir);
    })
    .catch(() => false);
}

/** 两个路径是不是同一个文件夹（补全、不分大小写、去掉末尾的斜杠比） */
function sameDir(a: string | null | undefined, b: string): boolean {
  if (!a) return false;
  const norm = (p: string): string => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
  try {
    return norm(a) === norm(b);
  } catch {
    return false;
  }
}

function listen(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      ensureMusicLocalHint(); // music-local\ 不在就建出来（老用户靠更新包升级时，包里没有这个文件夹）
      resolve();
    });
  });
}

function findEdge(): string | null {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function openWindow(url: string): void {
  const edge = findEdge();
  if (edge) {
    // --app：没有地址栏和标签页的独立窗口，看起来就是普通软件
    // --autoplay-policy：一打开就放音乐（浏览器默认要等人点过页面才让出声）
    spawn(edge, [`--app=${url}`, '--window-size=1680,1000', '--autoplay-policy=no-user-gesture-required'], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function main(): Promise<void> {
  initLog();
  // 退出收尾（R09 #6）：黑窗口被直接关掉时 Windows 会给进程 SIGHUP（约 10 秒宽限），
  // Ctrl+C 是 SIGINT，Ctrl+Break 是 SIGBREAK；'exit' 是所有退出路径的最后一道。
  // 顺序无所谓：cancelFlash 对已收尾的任务是空操作，不会杀两遍。
  for (const sig of ['SIGINT', 'SIGBREAK', 'SIGHUP'] as const) {
    process.on(sig, () => {
      cleanupFlashOnExit();
      process.exit(0);
    });
  }
  process.on('exit', cleanupFlashOnExit);
  // 改名之前存在「文档\SNCC\实验」的实验挪到现在这个文件夹；把软件在哪记下来给「升级.bat」用。两件事失败都不要紧
  migrateLegacyProjectsDir();
  recordInstallLocation();
  // 进程级兜底：记录但不退出。服务一退，学生的界面就白屏了；单次出错的请求丢得起，服务丢不起
  process.on('uncaughtException', (err) => {
    logError('未捕获异常（服务继续运行）', err);
    console.error('[SNCC] 内部错误已记录，服务继续运行');
  });
  process.on('unhandledRejection', (reason) => {
    logError('未处理的 Promise 失败（服务继续运行）', reason);
  });
  const noOpen = process.argv.includes('--no-open');
  for (let i = 0; i < PORT_TRIES; i++) {
    const port = START_PORT + i;
    const server = createServer();
    try {
      await listen(server, port);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        // 端口被占要分两种：已开着一个 SNCC → 不起第二个，只多开一个窗口；
        // 别的程序占的 → 换下一个端口，不能一声不吭地退出（学生只会看到软件没反应）
        if (await isOurs(port)) {
          logInfo(`端口 ${port} 上已经是 SNCC，不重复启动`);
          if (!noOpen) openWindow(`http://${HOST}:${port}/`);
          return;
        }
        logInfo(`端口 ${port} 被别的程序占用，换下一个端口`);
        continue;
      }
      throw e;
    }
    const url = `http://${HOST}:${port}/`;
    console.log(`芯工坊 SNCC ${VERSION} 已启动：${url}`);
    console.log('这个黑窗口是芯工坊的后台，用的时候别关它，关掉软件就退出了。');
    logInfo(`芯工坊 SNCC ${VERSION} 已启动：${url}`);
    // 端口一开就有人来问 /api/health（窗口程序、页面）：先在后台把编译器 / 烧录工具探一遍，
    // 别让头一次健康检查现场去等 Python 起来（以前这一下 131 毫秒，整个服务都卡着）
    void warmToolchain().catch(() => {});
    if (!noOpen) openWindow(url);
    return;
  }
  console.error(`从 ${START_PORT} 起的 ${PORT_TRIES} 个端口都被占用了，启动失败。`);
  logError(`从 ${START_PORT} 起的 ${PORT_TRIES} 个端口都被占用了，启动失败`, new Error('端口耗尽'));
  process.exit(1);
}

/** 只有直接跑本文件（node service/dist/main.js）才自动启动；被测试 import 时不能把服务拉起来 */
function isEntryModule(): boolean {
  try {
    const argv1 = process.argv[1];
    return !!argv1 && path.resolve(argv1) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

/** 把软件文件夹的位置记到 %LOCALAPPDATA%\SNCC\install.txt：更新包里的「升级.bat」靠它知道该覆盖到哪儿。
 *  （这个目录是软件自己的内部数据，名字保持 SNCC 不跟着改名——草稿、窗口位置都存在这里，改了名就都丢了） */
function recordInstallLocation(): void {
  // U 盘模式不记：它是插在哪台电脑上就临时用哪台的，记下来会把这台电脑上正式安装的位置冲掉（「升级.bat」就找错地方了）
  if (resolveDataDir()) return;
  try {
    const dir = path.join(process.env.LOCALAPPDATA ?? '', 'SNCC');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'install.txt');
    const text = projectRoot + '\r\n' + `芯工坊 SNCC ${VERSION}\r\n`;
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text, 'utf8');
  } catch {
    // 记不下不影响使用（升级脚本会让学生自己选文件夹）
  }
}

// 启动失败要让学生看得见：main() 自己抛出来的错以前没人接，只会写一行日志然后进程悄悄退出（退出码还是 0），
// 看起来就像“双击了没反应”。这里接住：黑窗口里说清楚原因，并以失败的退出码结束
if (isEntryModule()) {
  main().catch((e: unknown) => {
    console.error(`芯工坊启动失败：${(e as Error)?.message ?? String(e)}`);
    logError('SNCC 启动失败', e);
    process.exit(1);
  });
}
