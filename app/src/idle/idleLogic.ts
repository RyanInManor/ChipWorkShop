/**
 * 待机风景的纯逻辑（该不该进、等待时长、轮播图列表）：给什么算什么，
 * 不碰 DOM、不起定时器、不打接口，测试直接喂参数（app/tests/idle.test.ts）。
 * 界面那头（IdleScenery.tsx）只管听事件、起定时器和渲染。
 */

// ───────────── 等待时长（本机存储 sncc.idle.v1） ─────────────

export const IDLE_LS_KEY = 'sncc.idle.v1';
/** 档位：1 / 3 / 5 / 10 分钟，0 = 永不。默认 5 分钟 */
export const IDLE_CHOICES = [1, 3, 5, 10, 0];
export const DEFAULT_IDLE_MINUTES = 5;

const isChoice = (n: number): boolean => IDLE_CHOICES.includes(n);

/** 现在设的等待分钟数（0 = 永不）。没设过 / 存坏了 → 默认 5 分钟 */
export function idleMinutes(): number {
  try {
    const raw = localStorage.getItem(IDLE_LS_KEY);
    if (raw == null || raw.trim() === '') return DEFAULT_IDLE_MINUTES;
    const n = Number(raw);
    return isChoice(n) ? n : DEFAULT_IDLE_MINUTES;
  } catch {
    return DEFAULT_IDLE_MINUTES; // 没有浏览器的环境（测试、自测工具）里也照常能算
  }
}

/** 存等待分钟数。不是档位上的数就不动（别自作主张替人换档） */
export function setIdleMinutes(n: number): void {
  if (!isChoice(n)) return;
  try {
    localStorage.setItem(IDLE_LS_KEY, String(n));
  } catch {
    // 存不下就存不下：这次会话里界面仍按新值走，下次打开回到旧值
  }
}

/**
 * 等待毫秒数。分钟数 0（永不）→ Infinity，`elapsedMs < Infinity` 永远成立，就永远不进。
 * devSeconds 是开发参数 ?idleSec=<秒>（只给开发截图用；平时不传，走正常档位）。
 */
export function idleThresholdMs(minutes: number, devSeconds?: number | null): number {
  if (typeof devSeconds === 'number' && Number.isFinite(devSeconds) && devSeconds > 0) return devSeconds * 1000;
  if (!Number.isFinite(minutes) || minutes <= 0) return Infinity;
  return minutes * 60_000;
}

/** 开发参数：地址问号后面的串里有 idleSec=<正数> 才生效，回秒数；平时回 null，对软件零影响 */
export function devIdleSeconds(search: string): number | null {
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get('idleSec');
  } catch {
    return null;
  }
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ───────────── 活动判定 ─────────────

export interface Pt {
  x: number;
  y: number;
}

/** 手搭在桌上引起的指针抖动，几像素以内不算「动了」 */
export const MOUSE_JITTER_PX = 3;

/**
 * 鼠标移动要不要算「动了」：以最后一次算动的位置为锚，离锚 3 像素开外才算动（锚跟着挪过去）。
 * 第一次见到指针（还没有锚）只立锚、不算动——不然一进来那一动就把计时清了。
 */
export function movedPastJitter(
  anchor: Pt | null,
  x: number,
  y: number,
  thresholdPx: number = MOUSE_JITTER_PX,
): { active: boolean; anchor: Pt } {
  if (!anchor) return { active: false, anchor: { x, y } };
  const d = Math.hypot(x - anchor.x, y - anchor.y);
  return d >= thresholdPx ? { active: true, anchor: { x, y } } : { active: false, anchor };
}

// ───────────── 该不该进 / 该不该立刻出去 ─────────────

export interface IdleGuards {
  /** 有人按着（小游戏一局进行中……见 home/shared.ts 的 holdIdle） */
  held: boolean;
  /** 开着「要学生拿主意」的确认对话框 */
  confirming: boolean;
  /** 烧录舱在等上电 / 写入（或有一笔烧录任务还在跑） */
  flashBusy: boolean;
  /** 演示模式（上课投屏）开着——上课时风景别盖上来。缺省当没开 */
  present?: boolean;
}

/** 到时间了，而且没人按着、没开着对话框、烧录不忙、演示没开 → 进。threshold 是 Infinity（永不）时永远到不了时间 */
export function shouldEnterIdle(elapsedMs: number, threshold: number, guards: IdleGuards): boolean {
  if (!(elapsedMs >= threshold)) return false;
  return !guards.held && !guards.confirming && !guards.flashBusy && !guards.present;
}

/** 已经在待机风景里时，这几种情况一出现就要立刻退出去（不用等下一次操作） */
export function mustLeaveIdle(guards: IdleGuards): boolean {
  return guards.held || guards.confirming || guards.flashBusy || guards.present === true;
}

// ───────────── 退出去 ─────────────

export type IdlePhase = 'off' | 'pre' | 'in' | 'out';

/**
 * 要退出了，这一下要不要（重新）开始淡出。淡出（out）的路上那一层还在页面里、还会拦操作，所以：
 * - 在待机里（已经盖上来、或刚挂上还没淡入）→ 开始淡出，从这一下算 400 毫秒后退干净、放行操作；
 * - 已经在淡出的路上 → 不再来过。以前每来一个事件就重置一次淡出定时器，回来以后鼠标一直在动，
 *   每一下都把淡出往后推，那一层透明度早就 0 了却一直拦着操作，看着像回到界面了，点什么都没反应
 *   （12-20 作者报「进待机再回来就无法互动」）。
 */
export function shouldStartFade(phase: IdlePhase): boolean {
  return phase === 'pre' || phase === 'in';
}

/** 舱的这几个状态算「烧录忙」：都在准备 / 等上电 / 正在写入，学生马上要动手（见 flashDock 的七态） */
const DOCK_BUSY_STATES: ReadonlySet<string> = new Set(['prep', 'wait', 'run']);

/**
 * 烧录忙不忙：舱的快照状态（flashDock.getDockSnapshot().state）+ 状态仓库里的任务。
 * 「没检测到板子在等」和「接了多块板子等人选」不算忙——学生可能走开了，板子什么时候插不一定；
 * 状态仓库里那笔任务只要还在跑（不管是谁开的）就算忙。
 */
export function isFlashBusy(
  dockState: string | null | undefined,
  job: { running?: boolean | null } | null | undefined,
): boolean {
  if (job && job.running === true) return true;
  return dockState != null && DOCK_BUSY_STATES.has(dockState);
}

// ───────────── 轮播的图 ─────────────

/** 待机风景里轮播的一张图（今天的打头，内置风景包的跟在后面） */
export interface IdleImage {
  url: string;
  title: string;
  /** 角落的署名小字（原文；展示时过一遍 sceneryCredit 把和标题重复的部分去掉） */
  credit: string;
}

const PACK_FILE_RE = /^\d{2}\.jpg$/; // 和本机服务静态路由同一个名单，别的文件名服务也不会给

/** /api/scenery/pack 回的 { items: [...] } → 图片地址列表。形状不对回空（断网降级到只用今天一张） */
export function packImageUrls(items: unknown, baseUrl = '/scenery/pack/'): string[] {
  if (!Array.isArray(items)) return [];
  const urls: string[] = [];
  for (const it of items) {
    const file = (it as { file?: unknown } | null)?.file;
    if (typeof file === 'string' && PACK_FILE_RE.test(file)) urls.push(baseUrl + encodeURIComponent(file));
  }
  return urls;
}

/** 内置包的一个条目 → 署名小字（照本机服务的拼法：摄影：谁 · 什么许可） */
export function packEntryCredit(entry: { author?: unknown; license?: unknown } | null | undefined): string {
  if (!entry) return '';
  const parts: string[] = [];
  if (typeof entry.author === 'string' && entry.author.trim()) parts.push(`摄影：${entry.author.trim()}`);
  if (typeof entry.license === 'string' && entry.license.trim()) parts.push(entry.license.trim());
  return parts.join(' · ');
}

/**
 * 待机风景的整份图单：今天的风景永远在第一位；内置包的图跟在后面（今天那张就是包里的时不重复排）。
 * scenery 传状态仓库里的那份（可能为 null：还没取到风景）；packItems 传 /api/scenery/pack 回的 items（可能为 null：还没取到 / 断网）。
 */
export function buildIdleImages(
  scenery: { url?: string; title?: string; credit?: string } | null | undefined,
  packItems: unknown,
): IdleImage[] {
  const images: IdleImage[] = [];
  const url = scenery?.url ?? '';
  if (url) {
    images.push({
      url,
      title: scenery?.title?.trim() || '今日风景',
      credit: typeof scenery?.credit === 'string' ? scenery.credit.trim() : '',
    });
  }
  if (Array.isArray(packItems)) {
    for (const it of packItems as { file?: unknown; title?: unknown; author?: unknown; license?: unknown }[]) {
      const file = it?.file;
      if (typeof file !== 'string' || !PACK_FILE_RE.test(file)) continue;
      const u = `/scenery/pack/${encodeURIComponent(file)}`;
      if (u === url) continue;
      images.push({
        url: u,
        title: typeof it.title === 'string' && it.title.trim() ? it.title.trim() : '内置风景',
        credit: packEntryCredit(it),
      });
    }
  }
  return images;
}

/** 下一张的下标（到头回第一张）。只有一张 / 没有图就停在原地 */
export function nextImageIndex(index: number, count: number): number {
  if (count <= 1) return Math.min(Math.max(index, 0), Math.max(count - 1, 0));
  return (index + 1) % count;
}
