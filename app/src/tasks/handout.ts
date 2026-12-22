/**
 * 作业文件落到哪里（12-18「布置作业化繁为简」第一档）。
 * 老师发的作业（.sncctask.json）和学生交的作业（.sncchomework.json）不再掉进浏览器的「下载」文件夹：
 * 优先让本机服务直接存进 U 盘 / 桌面上的「芯工坊作业」文件夹（路径全由服务定，这里只说存到哪）；
 * 本机服务连不上、或者碰上没有这个接口的旧版服务 → 退回浏览器下载，文件照样拿得到。
 * 文件名规则、存到哪的选择和记忆、存完怎么说，都定在这里；界面（ClassTaskPanel / TeacherCollect）只管调用。
 * 挑存法、起文件名、提示语这些纯逻辑不碰网络和界面，测试直接测（app/tests/handout.test.ts）。
 */
import type { HandoutFile, HandoutSaveResponse, HandoutTarget, HandoutTargets } from '@sncc/protocol';
import { fetchHandoutTargets, listHandoutOnUsb, revealHandout, saveHandoutFile } from '../api';
import { triggerDownload } from '../actions';
import { sanitizeFileName } from './types';

export type { HandoutTarget };
export type HandoutKind = 'task' | 'homework';

/** 本机服务说的「现在有哪些地方能存」；服务连不上时是 null */
export type HandoutPlaces = Omit<HandoutTargets, 'ok'>;

export interface HandoutResult {
  ok: boolean;
  /** direct = 本机服务存进了 U 盘 / 桌面；download = 服务帮不上，退回了浏览器下载 */
  how: 'direct' | 'download';
  target: HandoutTarget | null;
  /** 实际用的文件名（老师的作业重名时会变成「名字 (2)」） */
  name: string;
  /** 学生重交：把原来那份换成了这一次的 */
  replaced: boolean;
  /** 没存成的原因（中文，能直接显示） */
  error?: string;
}

/** 存完以后弹给用户看的那条提示（notify 的四个参数原样） */
export interface HandoutNotice {
  kind: 'info' | 'warn' | 'error';
  text: string;
  cue?: 'success';
  action?: { label: string; run: () => void };
}

/** 「存到哪」记在本机存储里（下次沿用） */
const LS_CHOICE = 'sncc.handout.v1';
const SUFFIX: Record<HandoutKind, string> = { task: '.sncctask.json', homework: '.sncchomework.json' };
/** 老师收作业时认的两种文件：学生交的作业、学生导出的学习记录（和 service/src/handout.ts 的 COLLECT_SUFFIXES 一致） */
const COLLECT_SUFFIXES = ['.sncchomework.json', '.snccreport.json'];

export function isHandoutCollectable(name: string): boolean {
  const low = name.toLowerCase();
  return COLLECT_SUFFIXES.some((s) => low.endsWith(s));
}

export function loadHandoutChoice(): HandoutTarget | null {
  try {
    const v = localStorage.getItem(LS_CHOICE);
    return v === 'usb' || v === 'desktop' ? v : null;
  } catch {
    return null;
  }
}

export function saveHandoutChoice(target: HandoutTarget): void {
  try {
    localStorage.setItem(LS_CHOICE, target);
  } catch {
    // 存不下就每次重新挑
  }
}

/** 默认存到哪：上次选过的还能用就沿用；否则 U 盘优先（带着走最稳），再否则桌面；两处都没有 = null（退回浏览器下载） */
export function pickHandoutTarget(places: HandoutPlaces | null, remembered: HandoutTarget | null): HandoutTarget | null {
  if (!places) return null;
  const usable = (t: HandoutTarget): boolean => (t === 'usb' ? !!places.usb : !!places.desktop);
  if (remembered && usable(remembered)) return remembered;
  if (places.usb) return 'usb';
  if (places.desktop) return 'desktop';
  return null;
}

/** 「U 盘（E: 我的U盘）」「桌面」这样的说法，提示语里用 */
export function handoutPlaceLabel(target: HandoutTarget, places: HandoutPlaces | null): string {
  if (target === 'desktop') return '桌面';
  const usb = places?.usb;
  if (!usb) return 'U 盘';
  const note = places?.portable ? '软件所在的这个盘' : usb.label;
  return `U 盘（${usb.drive}${note ? ` ${note}` : ''}）`;
}

/** 文件名补上这种文件的后缀（带着哪一种旧后缀来的都先去掉） */
export function withHandoutSuffix(name: string, kind: HandoutKind): string {
  let stem = name.trim();
  for (const s of Object.values(SUFFIX)) {
    if (stem.toLowerCase().endsWith(s)) {
      stem = stem.slice(0, -s.length);
      break;
    }
  }
  return `${stem}${SUFFIX[kind]}`;
}

/** 学生作业的文件名：班级_姓名_作业名.sncchomework.json（班级没填就是 姓名_作业名；空着的用「学生」「作业」顶上） */
export function homeworkFileName(className: string, student: string, title: string): string {
  const cls = sanitizeFileName(className).trim();
  const who = sanitizeFileName(student).trim() || '学生';
  const name = sanitizeFileName(title).trim() || '作业';
  return `${cls ? `${cls}_` : ''}${who}_${name}${SUFFIX.homework}`;
}

/** 是不是「同名文件已经有一份，这份另存成了名字 (2)」 */
function savedAsCopy(name: string): boolean {
  return /\(\d+\)\.sncc(task|homework)\.json$/i.test(name);
}

/** 存完怎么说：存到哪、文件叫什么、下一步干嘛 */
export function handoutDoneText(kind: HandoutKind, r: HandoutResult, places: HandoutPlaces | null): string {
  if (r.how === 'download') {
    // 走到下载这条退路的原因有好几种（服务没起来 / 是没有这个接口的旧版服务 / 文件太大被服务拒了），话别说死
    return kind === 'task'
      ? `没能直接存进 U 盘 / 桌面（本机服务没接上，或者它的版本太旧），作业改走浏览器下载了：在「下载」文件夹里（${r.name}）。拷给学生就能用`
      : `没能直接存进 U 盘 / 桌面（本机服务没接上，或者它的版本太旧），作业改走浏览器下载了：在「下载」文件夹里（${r.name}），把它交给老师`;
  }
  const where = r.target === 'usb' ? `${handoutPlaceLabel('usb', places)}上的「芯工坊作业」文件夹` : '桌面上的「芯工坊作业」文件夹';
  const file = savedAsCopy(r.name) ? `同名文件已经有一份，这份存成了「${r.name}」` : `「${r.name}」`;
  if (r.replaced) return `作业已更新：${where}里原来那份换成了这一次的（${r.name}）`;
  return kind === 'task' ? `作业已发到${where}：${file}。拷给学生，拖进芯工坊的窗口就能开工` : `作业已交：存进了${where}：${file}`;
}

/** 存完以后那条提示条（存进 U 盘 / 桌面的带一颗「打开文件夹」按钮） */
export function handoutNotice(kind: HandoutKind, r: HandoutResult, places: HandoutPlaces | null, openFolder: (t: HandoutTarget) => void): HandoutNotice {
  if (!r.ok) return { kind: 'error', text: r.error ?? '没存成，再试一次' };
  const text = handoutDoneText(kind, r, places);
  if (r.how === 'download') return { kind: 'warn', text };
  return {
    kind: 'info',
    text,
    cue: 'success',
    ...(r.target ? { action: { label: '打开文件夹', run: () => openFolder(r.target!) } } : {}),
  };
}

/** 列 U 盘的结果：files + 服务没列全（truncated）的标志。老接口只回文件数组，两种都认 */
export interface HandoutUsbListing {
  files: HandoutFile[];
  /** 没列全：文件太多 / 目录太多，到上限就停了——界面要告诉老师「只收了前 N 份，还有没收进来的」 */
  truncated?: boolean;
}

export interface HandoutDeps {
  /** 问本机服务有哪些地方能存；连不上 / 旧版服务回 null */
  targets: () => Promise<HandoutPlaces | null>;
  /** 让本机服务存文件（会抛异常 = 服务连不上 / 没有这个接口） */
  save: (target: HandoutTarget, kind: HandoutKind, name: string, text: string) => Promise<HandoutSaveResponse>;
  /** 列 U 盘上的作业 / 学习记录（会抛异常 = 没插 U 盘、读不了）；新一点的回带 truncated 的对象 */
  list: () => Promise<HandoutFile[] | HandoutUsbListing>;
  reveal: (target: HandoutTarget) => Promise<{ ok: boolean; error?: string }>;
  /** 浏览器下载（退路） */
  download: (name: string, text: string) => void;
  /** 文字包成 File 对象（收 U 盘里的作业时用） */
  toFile: (name: string, text: string) => File;
}

export interface HandoutTool {
  places(): Promise<HandoutPlaces | null>;
  put(kind: HandoutKind, name: string, text: string, target: HandoutTarget | null): Promise<HandoutResult>;
  /** 「打开文件夹」按钮：打不开回一句中文（调用方拿去弹提示） */
  openFolder(target: HandoutTarget): Promise<string | null>;
  /** 老师：把 U 盘上所有的作业 / 学习记录收进来，变成和「选文件」一样的 File 对象。
   *  skipped = 列出来了但没读到内容的份数（太大 / 太多），这时 error 里带一句说明，files 照常给；
   *  truncated = 服务没列全（U 盘上文件太多到上限就停了），界面要提示老师「只收了前 N 份」 */
  collectUsb(): Promise<{ files: File[]; skipped: number; truncated?: boolean; error?: string }>;
}

const defaultDeps: HandoutDeps = {
  targets: async () => {
    try {
      const t = await fetchHandoutTargets();
      return { usb: t.usb ?? null, desktop: t.desktop ?? null, portable: !!t.portable };
    } catch {
      return null;
    }
  },
  save: (target, kind, name, text) => saveHandoutFile({ target, kind, name, text }),
  list: async () => {
    const r = await listHandoutOnUsb();
    if (!r.ok) throw new Error(r.error ?? '读 U 盘的时候出了问题');
    return { files: r.files ?? [], ...(r.truncated ? { truncated: true } : {}) };
  },
  reveal: (target) => revealHandout(target),
  download: (name, text) => triggerDownload(name, new Blob([text], { type: 'application/json' })),
  toFile: (name, text) => new File([text], name, { type: 'application/json' }),
};

export function createHandout(deps: HandoutDeps): HandoutTool {
  async function put(kind: HandoutKind, rawName: string, text: string, target: HandoutTarget | null): Promise<HandoutResult> {
    const name = withHandoutSuffix(rawName, kind);
    const download = (): HandoutResult => {
      deps.download(name, text);
      return { ok: true, how: 'download', target, name, replaced: false };
    };
    // 没说存到哪（这台电脑两处都用不了 / 服务连不上）：直接走浏览器下载
    if (!target) return download();
    try {
      const r = await deps.save(target, kind, name, text);
      if (r.ok) return { ok: true, how: 'direct', target, name: r.name || name, replaced: !!r.replaced };
      return { ok: false, how: 'direct', target, name, replaced: false, error: r.error ?? '没存成，再试一次' };
    } catch {
      // 服务连不上 / 是没有这个接口的旧版服务：退回浏览器下载，文件照样拿得到
      return download();
    }
  }

  /** 「打开文件夹」按钮：打不开回一句中文（调用方拿去弹提示），打得开回 null */
  async function openFolder(target: HandoutTarget): Promise<string | null> {
    try {
      const r = await deps.reveal(target);
      return r.ok ? null : (r.error ?? '文件夹打不开');
    } catch {
      return '文件夹打不开：可以自己去找「芯工坊作业」文件夹';
    }
  }

  async function collectUsb(): Promise<{ files: File[]; skipped: number; truncated?: boolean; error?: string }> {
    try {
      const listed = await deps.list();
      const items = Array.isArray(listed) ? listed : listed.files;
      const truncated = !Array.isArray(listed) && !!listed.truncated;
      // 没读到内容的（文件太大、或者这次读的总量到了顶）不能包成空文件——那会让老师看到一个假的「内容不是 JSON」
      const usable = items.filter((f) => f.text !== null);
      const skipped = items.length - usable.length;
      return {
        files: usable.map((f) => deps.toFile(f.name, f.text ?? '')),
        skipped,
        ...(truncated ? { truncated: true } : {}),
        ...(skipped > 0 ? { error: `有 ${skipped} 份文件太大或者文件太多，没能读进来（可以单独把那几个文件拖进来）` } : {}),
      };
    } catch (e) {
      return { files: [], skipped: 0, error: e instanceof Error ? e.message : '读 U 盘的时候出了问题' };
    }
  }

  return {
    places: () => deps.targets(),
    put,
    openFolder,
    collectUsb,
  };
}

/** 全软件共用的一份 */
export const handout: HandoutTool = createHandout(defaultDeps);
