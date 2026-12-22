/**
 * 每日风景：联网时取 Bing 每日壁纸（有中文说明）；断网/取不到时用随软件内置的风景包按日期轮换；
 * 包也没有就用上一次成功缓存的图；连缓存都没有才给空信息。缓存在 <工程>/build/scenery/，只留最近 14 张。
 *
 * 清晰度（2026-12-16 实测，见 work/s1/measure-result.json）：同一张 Bing 图各分辨率都在同一 CDN，
 * _UHD.jpg 约 3.5MB / 0.4s，_1920x1080.jpg 约 330KB / 0.3s。策略：先下 UHD，超时、太大（>10MB）
 * 或校验不过再退 1920×1080。国际版 www.bing.com 在本机网络返回的是同一张图，不做备份源。
 * 旧版用过的 picsum 备源已下线（断网时它也用不了）；之前缓存的 picsum 图片仍能当“上一次缓存”显示。
 *
 * 稳定性：单请求 8 秒超时；先校验（JPEG 头 FF D8 且 >30KB）再写盘——先写临时文件 .tmp-*.jpg 再改名，
 * 坏图/半截文件不会落到缓存目录，失败不动上一次的好图；并发调用共享同一次下载（同时来 10 个请求只下载一次）。
 *
 * 内置风景包：<工程>/assets/scenery/pack/，01.jpg…30.jpg + index.json（每项 { file, title, author?, license, source? }）。
 * 按“当年第几天 mod 包内张数”选图，每天换一张，完全离线可用。包不存在或 index.json 坏了就当作没有这个包。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SceneryInfo } from '@sncc/protocol';
import { projectRoot } from './toolchain';

export const sceneryDir = path.join(projectRoot, 'build', 'scenery');

/** 内置风景包目录（O2 子智能体往这里放图；没放好时代码要能安全退回别的来源） */
const defaultPackDir = path.join(projectRoot, 'assets', 'scenery', 'pack');

/** 缓存里最多留几张图 */
const KEEP = 14;
/** 单次请求（接口或图片）的超时 */
const DEFAULT_TIMEOUT_MS = 8000;
/** 小于 30KB 的图当坏图（占位图/错误页常常只有几 KB） */
const MIN_JPEG_BYTES = 30 * 1024;
/** UHD 实测约 3.5MB；再大的当异常内容不收 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const BING_API = 'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN&ensearch=0';

interface BingImage {
  url?: string;
  /** 不带域名的地址前缀，如 /th?id=OHR.xxx_ZH-CN123；拼 _UHD.jpg / _1920x1080.jpg 就是各分辨率的图 */
  urlbase?: string;
  copyright?: string;
  copyrightlink?: string;
  title?: string;
}

interface BingImagesResponse {
  images?: BingImage[];
}

interface PackEntry {
  /** 文件名，如 01.jpg（main.ts 的静态路由只放行两位数字.jpg） */
  file: string;
  title?: string;
  author?: string;
  license?: string;
  /** 原图出处链接，放进 SceneryInfo.link */
  source?: string;
}

interface CacheMeta {
  date: string;
  title: string;
  file: string;
  /** 'picsum' 是旧版本写过的缓存，读出来还要能显示 */
  source: 'bing' | 'picsum';
  color: string;
  /** Bing 的版权说明（copyright），界面的 credit 小字用 */
  credit?: string;
  /** Bing 的“了解详情”链接（copyrightlink） */
  link?: string;
}

export interface SceneryService {
  /** 取今天的风景；跨天第一次调用会重新下载，并发调用共享同一次下载 */
  getScenery(): Promise<SceneryInfo>;
  /** 今天还没图就在后台取一张（不抛错）；服务启动时调一次，第一屏就有图。返回今天是否已有一张能用的图 */
  prefetchScenery(): Promise<boolean>;
  /** 图片缓存目录（main.ts 静态托管它里面的文件） */
  sceneryDir: string;
}

export interface SceneryOptions {
  /** 测试注入的 fetch 实现；默认全局 fetch */
  fetchImpl?: typeof fetch;
  /** 缓存目录；默认 <工程>/build/scenery */
  cacheDir?: string;
  /** 内置风景包目录；默认 <工程>/assets/scenery/pack */
  packDir?: string;
  /** “现在”的时间，测试注入；默认系统时钟（本机时区） */
  now?: () => Date;
  /** 单次请求超时（毫秒）；默认 8000 */
  timeoutMs?: number;
}

export function createScenery(options: SceneryOptions = {}): SceneryService {
  const doFetch = options.fetchImpl ?? fetch;
  const dir = options.cacheDir ?? sceneryDir;
  const packDir = options.packDir ?? defaultPackDir;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowFn = options.now ?? (() => new Date());

  /** 今天（按本机时区的年月日） */
  const today = (): string => {
    const d = nowFn();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  /** 当年第几天（1..365/366），内置包按它轮换 */
  function dayOfYear(date: string): number {
    const [y, m, d] = date.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
  }

  async function fetchWithTimeout(url: string): Promise<Response> {
    return doFetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  }

  function readMeta(): CacheMeta | null {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8')) as CacheMeta;
      return m && typeof m.file === 'string' && fs.existsSync(path.join(dir, m.file)) ? m : null;
    } catch {
      return null;
    }
  }

  function writeMeta(m: CacheMeta): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(m, null, 2), 'utf8');
  }

  /**
   * 下载一张图：校验通过才写临时文件并改名；失败不覆盖上一次的好图。
   * 临时文件名以 .tmp- 开头，main.ts 的静态托管只认 bing-/picsum- 前缀，不会被误发给浏览器。
   */
  async function downloadImage(url: string, file: string): Promise<boolean> {
    const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}.jpg`);
    try {
      const r = await fetchWithTimeout(url);
      if (!r.ok) return false;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < MIN_JPEG_BYTES || buf.length > MAX_IMAGE_BYTES) return false;
      if (buf[0] !== 0xff || buf[1] !== 0xd8) return false;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, path.join(dir, file));
      return true;
    } catch {
      return false;
    } finally {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // 清理失败无所谓，下次 prune 时它也在保留名单外
      }
    }
  }

  function bingMeta(date: string, img: BingImage, file: string): CacheMeta {
    const copyright = (img.copyright ?? '').trim();
    const title = (copyright || img.title || '今日风景').replace(/\s*\(©.*\)\s*$/, '').trim() || '今日风景';
    return {
      date,
      title,
      file,
      source: 'bing',
      color: '',
      credit: copyright || undefined,
      link: img.copyrightlink || undefined,
    };
  }

  async function fetchBing(date: string): Promise<CacheMeta | null> {
    try {
      const r = await fetchWithTimeout(BING_API);
      if (!r.ok) return null;
      const j = (await r.json()) as BingImagesResponse;
      const img = j.images?.[0];
      if (!img) return null;
      const file = `bing-${date}.jpg`;
      // 实测 _UHD.jpg 约 3.5MB 能秒下；超时/太大/坏图退 1920×1080。两个地址是同一 CDN，只差分辨率
      const candidates: string[] = [];
      if (img.urlbase) {
        candidates.push(`https://cn.bing.com${img.urlbase}_UHD.jpg`, `https://cn.bing.com${img.urlbase}_1920x1080.jpg`);
      } else if (img.url) {
        candidates.push(img.url.startsWith('http') ? img.url : `https://cn.bing.com${img.url}`);
      }
      for (const url of candidates) {
        if (await downloadImage(url, file)) return bingMeta(date, img, file);
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * 内置风景包里按日期选一张：当年第几天 mod 有效张数，每天不一样。
   * 包不存在、index.json 坏了、文件缺失都当作没有这个包（返回 null）。
   */
  function pickPack(date: string): SceneryInfo | null {
    try {
      const list = JSON.parse(fs.readFileSync(path.join(packDir, 'index.json'), 'utf8')) as PackEntry[];
      const entries = Array.isArray(list)
        ? list.filter((e) => !!e && /^\d{2}\.jpg$/.test(e.file ?? '') && fs.existsSync(path.join(packDir, e.file)))
        : [];
      if (!entries.length) return null;
      const entry = entries[dayOfYear(date) % entries.length];
      const parts: string[] = [];
      if (entry.author) parts.push(`摄影：${entry.author}`);
      if (entry.license) parts.push(entry.license);
      return {
        date,
        title: entry.title?.trim() || '今日风景',
        url: `/scenery/pack/${encodeURIComponent(entry.file)}`,
        color: '',
        source: 'pack',
        fresh: true,
        credit: parts.length ? parts.join(' · ') : undefined,
        link: entry.source || undefined,
      };
    } catch {
      return null;
    }
  }

  /** 只留最近 KEEP 张图；隐藏文件（临时文件）不参与也不删自己正在用的 */
  function prune(): void {
    try {
      const files = fs
        .readdirSync(dir)
        .filter((f) => !f.startsWith('.') && /\.(jpg|jpeg|png|webp)$/i.test(f))
        .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const { f } of files.slice(KEEP)) fs.rmSync(path.join(dir, f), { force: true });
    } catch {
      // 清理失败不影响使用
    }
  }

  function toInfo(meta: CacheMeta, fresh: boolean): SceneryInfo {
    return {
      date: meta.date,
      title: meta.title,
      url: `/scenery/${encodeURIComponent(meta.file)}`,
      color: meta.color,
      source: meta.source,
      fresh,
      credit: meta.credit,
      link: meta.link,
    };
  }

  async function refresh(): Promise<SceneryInfo> {
    const date = today();
    const cached = readMeta();
    // 今天已经取到过（联网下载的）就直接用，不再联网
    if (cached && cached.date === date) return toInfo(cached, true);
    // 联网取 Bing；取不到（断网/超时/坏图）用内置包按日期轮换的那张；再不行回退上一次成功缓存的图
    const bing = await fetchBing(date);
    if (bing) {
      writeMeta(bing);
      prune();
      return toInfo(bing, true);
    }
    const pack = pickPack(date);
    if (pack) return pack;
    if (cached) return toInfo(cached, false);
    return { date, title: '', url: '', color: '', source: 'none', fresh: false };
  }

  let inflight: Promise<SceneryInfo> | null = null;

  function getScenery(): Promise<SceneryInfo> {
    if (!inflight) inflight = refresh().finally(() => (inflight = null));
    return inflight;
  }

  async function prefetchScenery(): Promise<boolean> {
    try {
      return (await getScenery()).fresh;
    } catch {
      return false;
    }
  }

  return { getScenery, prefetchScenery, sceneryDir: dir };
}

const defaultService = createScenery();

/** 取每日风景（main.ts 用） */
export function getScenery(): Promise<SceneryInfo> {
  return defaultService.getScenery();
}

/**
 * 启动时后台预取：今天还没图就取一张（离线时落到内置包也算有图），不阻塞启动、不抛错。
 * main.ts 在服务起来后调 `void prefetchScenery()`，用户打开窗口时第一屏就有图。
 */
export function prefetchScenery(): Promise<boolean> {
  return defaultService.prefetchScenery();
}
