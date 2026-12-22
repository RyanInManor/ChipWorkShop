/**
 * 成就码：把芯芯的等级 / 经验 / 成就 / 里程碑打包成一串能手打的短码。
 * 纯函数：不碰本机存储、不碰 DOM、不联网——测试直接测（app/tests/progress-code.test.ts）。
 *
 * 用途：学校电脑一重启就还原，不是每个同学都有 U 盘。把成就码拍照或抄在手机里，
 * 换一台电脑在 设置 →「存档与 U 盘」→「输入成就码」里输进来，进度就回来了。
 * 入口在 SyncSection.tsx；合并的规矩（成就并集、经验取大）和 U 盘那份（merge.ts）是一个思路。
 *
 * 码的样子：大写字母数字（Crockford 32 字母表，去掉了 I、L、O、U 这些容易看错的），
 * 每 5 个字符一段、段间一根横线，最长 30 个字符（含横线）——学生看一眼手机就能敲完。
 * 手打时大小写、空格、横线多少、把 0 打成 O、把 1 打成 I 或 L 都认；抄错位有校验能查出来。
 *
 * 码的位流（高位在前，最后按 5 位一个字符打进字母表）：
 *   [格式版本 8 位，现在 = 1]
 *   [经验 varint：LEB128，每字节 7 位数据 + 最高位续传标志]
 *   [清单指纹 16 位：FNV-1a 压缩「成就编号清单 + 里程碑清单」——两台电脑软件版本一样才对得上，
 *    对不上就说明版本不一样，解码时报「先更新到同一版」]
 *   [成就位图：按 pet/achievements.ts 的 ACHIEVEMENTS 顺序，一位一个成就；
 *    只写到已解锁的最高一位就截短（一个都没解锁 = 0 位）——不按软件里成就总数铺满]
 *   [对齐补零：让「前面所有位 + 里程碑位图 + 校验 8 位」正好凑成 5 的倍数]
 *   [里程碑位图 5 位：MILESTONE_IDS 顺序（fun-milestones.tsx 里 DEFS 的那组固定开关，id 一一对应）]
 *   [校验 CRC-8 8 位：多项式 0x07，对前面整段位流按 8 位打包成字节后计算]
 * 里程碑和校验钉在末尾、长度固定，解码从末尾往回定位；成就位图夹在中间、长短随它。
 *
 * 经验上限：经验再大，码就超过 30 位了——encodeAchievementCode 会抛错。2^49（562 万亿）
 * 以内都装得下；真实进度一天涨几百，离这条线远得很。
 */
import { ACHIEVEMENTS } from '../pet/achievements';
import { levelFromXp } from '../pet/rules';
import type { LearnEvent } from '../home/learnEvents';
import { countersFromLog, LEARN_KEY, MILESTONES_KEY, PET_KEY } from './merge';

/** 里程碑的固定清单（和 fun-milestones.tsx 里 DEFS 的 id 一一对应；那边增减了要同步改这里） */
export const MILESTONE_IDS: readonly string[] = ['compile', 'run', 'breakpoint', 'save', 'step'];

/** 字母表：数字 + 大写字母，去掉容易看错的 I、L、O、U（Crockford 32） */
export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 手打容易错的字符 → 真字符（O 像 0，I 和 L 像 1） */
const ALIASES: Record<string, string> = { O: '0', I: '1', L: '1' };
/** 生成码的最长长度（含横线） */
export const CODE_MAX_LENGTH = 30;
/** 解码认的最短码：版本 8 + 经验 1 字节 8 + 指纹 16 + 里程碑 5 + 校验 8 = 45 位 = 9 个字符 */
const MIN_CHARS = 9;
/** 版本 / 指纹对不上时给人话（两台电脑的软件不一样了） */
const VERSION_MISMATCH = '两台电脑的芯工坊版本不一样：先在两边都把芯工坊更新到同一版，再重新生成一张成就码。';

const FORMAT_VERSION = 1;

/* ───────────── 位流的打包 / 拆包小工具 ───────────── */

/** 往位流里按高位在前的顺序写位；写到哪算哪，字符和字节都从位数组现打 */
class BitWriter {
  private bits: number[] = [];

  get length(): number {
    return this.bits.length;
  }

  /** 写一个数的 count 位（高位在前；count ≤ 24，数都不会太大） */
  write(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i -= 1) this.bits.push(Math.floor(value / 2 ** i) % 2);
  }

  /** 到目前为止的位按 8 位打进字节（末字节低位补零）——算校验用 */
  bytes(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = b * 2 + (this.bits[i + j] ?? 0);
      out.push(b);
    }
    return out;
  }

  /** 每 5 位一个字母表字符（调用前位流长度已经是 5 的倍数；末尾不够也补零，兜一手） */
  chars(): string[] {
    const out: string[] = [];
    for (let i = 0; i < this.bits.length; i += 5) {
      let v = 0;
      for (let j = 0; j < 5; j += 1) v = v * 2 + (this.bits[i + j] ?? 0);
      out.push(ALPHABET[v]);
    }
    return out;
  }
}

/** 从位流里按高位在前读位 */
class BitReader {
  private pos = 0;

  constructor(private readonly bits: readonly number[]) {}

  get position(): number {
    return this.pos;
  }

  read(count: number): number {
    let v = 0;
    for (let i = 0; i < count; i += 1) {
      v = v * 2 + (this.bits[this.pos] ?? 0);
      this.pos += 1;
    }
    return v;
  }
}

/** 非负整数 → LEB128 varint 字节（每字节 7 位数据，最高位 = 还有下一字节） */
function varintEncode(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out: number[] = [];
  do {
    const b = v % 128;
    v = Math.floor(v / 128);
    out.push(v > 0 ? b + 128 : b);
  } while (v > 0);
  return out;
}

/** varint → 非负整数；超过 maxBytes 还没完（或根本不是码的样子）回 null */
function varintDecode(read: (count: number) => number, maxBytes: number): number | null {
  let v = 0;
  for (let i = 0; i < maxBytes; i += 1) {
    const b = read(8);
    v += (b % 128) * 2 ** (7 * i);
    if (b < 128) return v;
  }
  return null;
}

/** CRC-8（多项式 0x07，初值 0）。一位抄错 = 5 个连着的位变了，这种错 CRC-8 一抓一个准 */
function crc8(bytes: number[]): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i += 1) crc = crc & 128 ? ((crc << 1) ^ 7) & 255 : (crc << 1) & 255;
  }
  return crc & 255;
}

/** FNV-1a 32 位：给「成就编号清单 + 里程碑清单」算个指纹用 */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h = (h ^ text.charCodeAt(i)) >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 清单指纹：成就编号清单和里程碑清单哪个变了（= 软件版本不一样），指纹就对不上。取低 16 位进码 */
function listFingerprint(): number {
  const s = `${ACHIEVEMENTS.map((a) => a.id).join(',')}|${MILESTONE_IDS.join(',')}`;
  return fnv1a(s) % 65536;
}

/* ───────────── 读存档原文（坏了缺了都当没有，不抛错） ───────────── */

type AnyObj = Record<string, unknown>;
const isObj = (v: unknown): v is AnyObj => !!v && typeof v === 'object' && !Array.isArray(v);

function parseJson(text: string | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 从 PET_KEY 原文里挑出能打进码的东西：经验（从 0 起的整数）和已解锁成就的时刻表 */
function readPet(petText: string | undefined): { xp: number; achievements: Record<string, number> } {
  const o = parseJson(petText);
  const out = { xp: 0, achievements: {} as Record<string, number> };
  if (!isObj(o)) return out;
  if (typeof o.xp === 'number' && Number.isFinite(o.xp)) out.xp = Math.max(0, Math.floor(o.xp));
  if (isObj(o.achievements)) {
    for (const [id, at] of Object.entries(o.achievements)) {
      if (typeof at === 'number' && Number.isFinite(at)) out.achievements[id] = at;
    }
  }
  return out;
}

/** 从 MILESTONES_KEY 原文里挑出达成过的固定里程碑 */
function readMilestones(msText: string | undefined): Set<string> {
  const o = parseJson(msText);
  const out = new Set<string>();
  if (!isObj(o)) return out;
  for (const id of MILESTONE_IDS) if (o[id]) out.add(id);
  return out;
}

/** 学习记录原文 → 事件清单（坏了当空；形状的标准和 merge.ts 的 isEvent 一致） */
function parseLog(text: string | undefined): LearnEvent[] {
  const v = parseJson(text);
  if (!Array.isArray(v)) return [];
  return v.filter((e): e is LearnEvent => isObj(e) && typeof e.t === 'string' && typeof e.at === 'number');
}

/* ───────────── 生成 ───────────── */

/**
 * 从 PET_KEY / MILESTONES_KEY 的本机存储原文生成一串成就码。
 * 两段原文传 localStorage 里读出来的 JSON 字符串就行（坏掉、缺着都当没有，不抛错；
 * 只有经验大到装不下——超过 2^49——才抛错，真实进度到不了）。
 */
export function encodeAchievementCode(petText: string, milestonesText?: string): string {
  const pet = readPet(petText);
  const ms = readMilestones(milestonesText);
  const w = new BitWriter();
  w.write(FORMAT_VERSION, 8);
  for (const b of varintEncode(pet.xp)) w.write(b, 8);
  w.write(listFingerprint(), 16);
  // 成就位图：按 ACHIEVEMENTS 顺序，写到已解锁的最高一位就截短（没解锁 = 0 位）
  let highest = -1;
  for (let i = 0; i < ACHIEVEMENTS.length; i += 1) {
    if (pet.achievements[ACHIEVEMENTS[i].id] !== undefined) highest = i;
  }
  for (let i = 0; i <= highest; i += 1) w.write(pet.achievements[ACHIEVEMENTS[i].id] !== undefined ? 1 : 0, 1);
  // 对齐补零：让「现在的位 + 里程碑 5 位 + 校验 8 位」正好凑成 5 的倍数
  const need = (w.length + MILESTONE_IDS.length + 8) % 5;
  for (let i = 0; i < (5 - need) % 5; i += 1) w.write(0, 1);
  let msMask = 0;
  for (let i = 0; i < MILESTONE_IDS.length; i += 1) {
    if (ms.has(MILESTONE_IDS[i])) msMask += 2 ** (MILESTONE_IDS.length - 1 - i);
  }
  w.write(msMask, MILESTONE_IDS.length);
  const crc = crc8(w.bytes());
  w.write(crc, 8);
  const text = w.chars().join('');
  const grouped = (text.match(/.{1,5}/g) ?? []).join('-');
  if (grouped.length > CODE_MAX_LENGTH) {
    throw new Error('这份进度装不进一串成就码：经验数值大到不现实（真实进度到不了这个数）。');
  }
  return grouped;
}

/* ───────────── 解码 ───────────── */

export interface DecodedCode {
  ok: true;
  /** 码里的经验 */
  xp: number;
  /** 码里已解锁的成就编号（按 achievements.ts 的清单顺序） */
  achievements: string[];
  /** 码里达成的里程碑编号；一个都没有就不带这个字段 */
  milestones?: string[];
}

export interface DecodeFailure {
  ok: false;
  /** 给学生看的一句话（说清楚哪里不对、该怎么办） */
  reason: string;
}

export type DecodeResult = DecodedCode | DecodeFailure;

/** 手打容错：去空格和横线、转大写、把 O 归成 0、把 I 和 L 归成 1。认不得的字符单独报出来 */
function normalizeCode(text: string): { chars: string[] } | { bad: string } {
  const chars: string[] = [];
  const bad: string[] = [];
  for (const ch of text.toUpperCase()) {
    if (/\s/.test(ch) || ch === '-' || ch === '–' || ch === '—' || ch === '－' || ch === '_') continue;
    if (ALPHABET.includes(ch)) {
      chars.push(ch);
      continue;
    }
    const alias = ALIASES[ch];
    if (alias) {
      chars.push(alias);
      continue;
    }
    if (!bad.includes(ch)) bad.push(ch);
  }
  return bad.length ? { bad: bad.join(' ') } : { chars };
}

/**
 * 解一串成就码。输入怎么打都行（小写、空格、横线多少、O/I/L 手滑都在容错里）。
 * 校验不过、版本对不上都会给人话原因；码里的东西本机全都要不要合，看 mergeAchievementCode。
 */
export function decodeAchievementCode(text: string): DecodeResult {
  const norm = normalizeCode(text);
  if ('bad' in norm) {
    return { ok: false, reason: `码里有认不得的字符（${norm.bad}）。成就码只有数字和字母，没有别的符号，对着原码再检查一遍。` };
  }
  const { chars } = norm;
  if (chars.length < MIN_CHARS) {
    return { ok: false, reason: '这串码太短了，好像少抄了几位，对着原码再数一遍。' };
  }
  const bits: number[] = [];
  for (const ch of chars) {
    const v = ALPHABET.indexOf(ch);
    for (let i = 4; i >= 0; i -= 1) bits.push(Math.floor(v / 2 ** i) % 2);
  }
  // 末尾 8 位是校验：把前面的位按 8 位打回字节重新算一遍，对不上就是抄错了
  let crc = 0;
  for (let i = bits.length - 8; i < bits.length; i += 1) crc = crc * 2 + bits[i];
  const payloadEnd = bits.length - 8;
  const payload: number[] = [];
  for (let i = 0; i < payloadEnd; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = b * 2 + (i + j < payloadEnd ? bits[i + j] : 0); // 末字节只算校验前的位，低位补零
    payload.push(b);
  }
  if (crc8(payload) !== crc) {
    return { ok: false, reason: '有一位可能抄错了，对着原码再检查一遍。' };
  }
  const r = new BitReader(bits);
  const version = r.read(8);
  const tail = MILESTONE_IDS.length + 8; // 末尾钉死的：里程碑位图 + 校验
  if (version !== FORMAT_VERSION) {
    return { ok: false, reason: VERSION_MISMATCH };
  }
  const xpRaw = varintDecode((n) => r.read(n), 8);
  if (xpRaw === null || r.position + 16 > bits.length - tail) {
    return { ok: false, reason: '这串码不对，可能少抄了几位。' };
  }
  const fp = r.read(16);
  if (fp !== listFingerprint()) {
    return { ok: false, reason: VERSION_MISMATCH };
  }
  // 成就位图：从指纹后面一直读到里程碑位图前面（中间的对齐补零是 0，不影响）
  const unlocked: string[] = [];
  let idx = 0;
  while (r.position < bits.length - tail) {
    const b = r.read(1);
    if (b === 1 && idx < ACHIEVEMENTS.length) unlocked.push(ACHIEVEMENTS[idx].id);
    idx += 1;
  }
  // 里程碑位图：固定在末尾（校验前面那 5 位）
  const milestones: string[] = [];
  const msStart = bits.length - tail;
  for (let i = 0; i < MILESTONE_IDS.length; i += 1) {
    if (bits[msStart + i] === 1) milestones.push(MILESTONE_IDS[i]);
  }
  const xp = xpRaw > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : xpRaw;
  return { ok: true, xp, achievements: unlocked, ...(milestones.length ? { milestones } : {}) };
}

/* ───────────── 合并进本机键值 ───────────── */

export interface CodeMergeResult {
  /** 合并后的完整键值：只有 PET_KEY / MILESTONES_KEY 可能变，别的键原样照抄 */
  keys: Record<string, string>;
  /** 码里带来了几项本机没有的新成就 */
  newAchievements: number;
  /** 新成就的编号清单（界面报数用） */
  newAchievementIds: string[];
  /** 码里带来的新里程碑个数 */
  newMilestones: number;
  /** 经验涨了多少（码里的经验不比本机高就是 0） */
  xpGain: number;
  /** 码里的东西本机全都有了：什么都不用合并 */
  upToDate: boolean;
}

/**
 * 一份全新芯芯存档的形状——照 pet/state.ts 的 freshState 一字不差。
 * 本机的 PET_KEY 缺着或坏了时用它垫底：state.ts 读到坏档会整份丢掉重新补发，
 * 所以写回去的必须是它能原样读回的形状（v / xp / achievements 缺一不可）。
 */
const FRESH_PET: AnyObj = {
  v: 1,
  xp: 0,
  seenExamples: [],
  quizOk: 0,
  quizDone: 0,
  buildOk: 0,
  buildFail: 0,
  runCount: 0,
  ownRuns: 0,
  flashCount: 0,
  flashOk: 0,
  gamesPlayed: 0,
  gamesWon: 0,
  tasksSubmitted: 0,
  visitTotal: 0,
  visitStreak: 0,
  visitBestStreak: 0,
  dailyDay: null,
  quizOkDay: null,
  quizStreak: 0,
  achievements: {},
  surpriseOn: true,
};

/** 像不像一份能用的芯芯存档（和 pet/state.ts 读档的硬条件一致：v、xp、achievements 三个都在） */
function looksLikePet(o: unknown): o is AnyObj {
  return isObj(o) && o.v === 1 && typeof o.xp === 'number' && Number.isFinite(o.xp) && isObj(o.achievements);
}

/**
 * 把解码出来的成就码并进本机键值。只动 PET_KEY 和 MILESTONES_KEY，别的键原样保留：
 *   - 成就取并集：本机已有的解锁时间不动，码里新来的记 now；
 *   - 经验取大者（涨了多少在 xpGain 里）；
 *   - 里程碑取并集（规矩同成就）；
 *   - 本机 PET_KEY 缺着或坏了：照 state.ts 自己的路数先按学习记录补发一遍（countersFromLog），
 *     再把码合上去——学校电脑刚还原、芯芯还没建档时，学习记录里攒的经验不会因此丢掉。
 * decoded 用 decodeAchievementCode 的成功结果；now 传 Date.now()，测试传固定值。
 */
export function mergeAchievementCode(mineKeys: Record<string, string>, decoded: DecodedCode, now: number = Date.now()): CodeMergeResult {
  const keys = { ...mineKeys };

  // —— 芯芯存档（PET_KEY）——
  const local = parseJson(mineKeys[PET_KEY]);
  let base: AnyObj;
  if (looksLikePet(local)) {
    base = { ...local };
  } else {
    const fromLog = countersFromLog(parseLog(mineKeys[LEARN_KEY]), now);
    base = { ...FRESH_PET, ...fromLog.counters, xp: Math.max(0, Math.floor(fromLog.xpFromLog)), achievements: {} };
  }
  const ach: Record<string, number> = {};
  if (isObj(base.achievements)) {
    for (const [id, at] of Object.entries(base.achievements)) {
      if (typeof at === 'number' && Number.isFinite(at)) ach[id] = at;
    }
  }
  const newIds: string[] = [];
  for (const id of decoded.achievements) {
    if (typeof id !== 'string' || ach[id] !== undefined) continue;
    ach[id] = now;
    newIds.push(id);
  }
  const localXp = Math.max(0, Math.floor(typeof base.xp === 'number' && Number.isFinite(base.xp) ? base.xp : 0));
  const xpGain = Math.max(0, decoded.xp - localXp);
  base.xp = Math.max(localXp, Math.floor(decoded.xp));
  base.achievements = ach;
  base.v = 1;
  keys[PET_KEY] = JSON.stringify(base);

  // —— 里程碑（MILESTONES_KEY）——
  const msRaw = parseJson(mineKeys[MILESTONES_KEY]);
  const bringMs = Array.isArray(decoded.milestones) ? decoded.milestones.filter((x): x is string => typeof x === 'string') : [];
  let newMilestones = 0;
  if (isObj(msRaw) || bringMs.length) {
    const out: AnyObj = isObj(msRaw) ? { ...msRaw } : {};
    for (const id of bringMs) {
      if (out[id] === undefined) {
        out[id] = now;
        newMilestones += 1;
      }
    }
    keys[MILESTONES_KEY] = JSON.stringify(out);
  } else {
    delete keys[MILESTONES_KEY]; // 本来就没有、码里也没有：不造一个空键
  }

  return {
    keys,
    newAchievements: newIds.length,
    newAchievementIds: newIds,
    newMilestones,
    xpGain,
    upToDate: newIds.length === 0 && newMilestones === 0 && xpGain === 0,
  };
}

/* ───────────── 给界面报数 ───────────── */

export interface PetProgressInfo {
  xp: number;
  /** 现在几级（1~6，pet/rules.ts 的等级曲线） */
  level: number;
  /** 已解锁成就个数 */
  achievements: number;
  /** 达成的固定里程碑个数 */
  milestones: number;
}

/** 「生成成就码」的弹块里报一句「芯芯几级 · 几项成就」。纯读原文，坏档当没有 */
export function petProgress(petText: string, milestonesText?: string): PetProgressInfo {
  const pet = readPet(petText);
  return {
    xp: pet.xp,
    level: levelFromXp(pet.xp),
    achievements: Object.keys(pet.achievements).length,
    milestones: readMilestones(milestonesText).size,
  };
}
