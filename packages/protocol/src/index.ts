/**
 * SNCC 界面 ↔ 本机服务之间收发的数据形状。
 * 界面（app/）和服务（service/）都从这里拿类型，免得两边各写一套对不上。
 */
import type { Dialect, Finding, SdccDiagnostic } from '@sncc/keil2sdcc';

export interface CompileRequest {
  /** 编辑器里的源码（原样，Keil 写法或 SDCC 写法都行） */
  source: string;
  /** 显示用文件名，默认 main.c */
  filename?: string;
  /** 存储模式：small（默认，变量放片内 RAM，和 Keil 默认一致）/ large（变量放片外 RAM） */
  model?: 'small' | 'large';
}

export interface CompileLineEntry {
  /** 源码行号（1 起） */
  line: number;
  /** 这一行生成的第一句机器码所在地址 */
  addr: number;
}

export interface FunctionEntry {
  /** 函数名（不带 SDCC 加的前导下划线） */
  name: string;
  addr: number;
}

export interface CompileResponse {
  ok: boolean;
  /** Intel HEX 文本，ok 时才有 */
  hex?: string;
  /** 程序占用的字节数 */
  codeBytes: number;
  /** 程序空间上限（STC89C52RC 是 8192） */
  codeLimit: number;
  dialect: Dialect;
  /** 转换器有没有改动源码 */
  changed: boolean;
  /** 转换器做的改动（逐条） */
  findings: Finding[];
  /** 编译诊断（含转换器自己发现的问题），按严重程度排 */
  diagnostics: SdccDiagnostic[];
  /** 给 SDCC 的实际源码（排错用） */
  convertedSource?: string;
  /** 源码行 → 第一个机器码地址 */
  lines?: CompileLineEntry[];
  /** [地址, 源码行]，按地址升序；查“PC 现在对应哪一行”用 */
  addrLines?: Array<[number, number]>;
  functions?: FunctionEntry[];
  /** 编译符号表（全局变量 / 函数的名字和地址），调试面板“看变量”用；ok 时才有 */
  symbols?: SymbolEntry[];
  /** SDCC 的完整输出（排错用） */
  rawOutput: string;
  sdccVersion?: string;
  durationMs: number;
}

export interface SerialPortInfo {
  port: string;
  description: string;
  /** 设备标识（硬件 ID，比如 "USB\VID_1A86&PID_7523"）；同一块板子拔插后不变，拿不到时不填 */
  hwid?: string;
  /** USB 设备的厂商 ID（4 位十六进制字符串，比如 "1A86"，CH340 就是它）；不是 USB 转串口时不填 */
  vid?: string;
  /** USB 设备的产品 ID（4 位十六进制字符串，比如 "7523"）；不是 USB 转串口时不填 */
  pid?: string;
}

export interface ToolStatus {
  found: boolean;
  path?: string;
  version?: string;
  /** 没找到时给学生看的一句话 */
  hint?: string;
}

export interface HealthInfo {
  app: 'sncc';
  version: string;
  sdcc: ToolStatus;
  stcgal: ToolStatus;
  /** 便携模式（存档跟着软件走）：U 盘 / 指定了数据目录时为 true */
  portable?: boolean;
  /** 存档数据目录（profile.json 所在的文件夹）；普通模式为 null */
  dataDir?: string | null;
}

export interface FlashRequest {
  hex: string;
  /** 串口名，比如 COM5 */
  port: string;
  /** STC 系列协议，默认 stc89 */
  protocol?: string;
}

export interface FlashJobInfo {
  id: string;
  running: boolean;
  /** 退出码；还在跑时为 null */
  exitCode: number | null;
  ok: boolean | null;
  /** 到目前为止的输出 */
  log: string;
  /** 烧录工具在等板子重新上电 */
  needPowerCycle: boolean;
  startedAt: number;
  finishedAt?: number;
  /** 当前阶段（中文，直接显示给学生）：启动烧录工具 / 等待上电 / 已连上板子 / 切换高速模式 / 正在擦除 / 正在写入 / 写入芯片配置 / 收尾 / 拒绝 */
  phase?: string;
  /** 写入进度 0~1；还没到写入阶段（或者失败）时为 null */
  progress?: number | null;
  /** 失败原因代号：serial（串口打不开）/ handshake（板子没进下载模式）/ link（连上后中断）/ hexread / interrupted /
   *  hex-empty / hex-invalid / hex-capacity / port / protocol / busy / timeout / cancel / tool / tool-missing / unknown */
  failReason?: string;
}

export interface FlashListResponse {
  jobs: FlashJobInfo[];
}

export interface PortsResponse {
  ports: SerialPortInfo[];
  /** 列不出来时的原因 */
  error?: string;
}

// ───────────── 实验文件：存在「文档\SNCC\实验」文件夹里（清浏览器缓存、换窗口都不丢） ─────────────

export interface ProjectFileInfo {
  /** 实验名（文件名，不含扩展名） */
  name: string;
  /** 最后保存的时间（毫秒时间戳） */
  savedAt: number;
  /** 文件大小（字节） */
  size: number;
}

export interface ProjectListResponse {
  /** 实验文件夹在本机的完整路径（给用户看的） */
  dir: string;
  /** 实验列表，最近保存的在前 */
  projects: ProjectFileInfo[];
  /** 列不出来时的原因（中文，一句话） */
  error?: string;
}

export interface ProjectSaveRequest {
  /** 实验名（不带扩展名）；其中的 \ / : * ? " < > | 会被换成 _ */
  name: string;
  /** 工程内容（{ sncc: '1', project } 整个对象），原样存进文件 */
  project: unknown;
  /** 已有同名实验时是否覆盖；不传 = 不覆盖，返回 conflict */
  overwrite?: boolean;
}

export interface ProjectSaveResponse {
  ok: boolean;
  /** 已有同名实验，且这次没让覆盖 */
  conflict?: boolean;
  /** 实际保存用的名字（非法字符已替换） */
  name?: string;
  savedAt?: number;
  /** 没存成的原因（中文） */
  error?: string;
}

export interface ProjectOpenResponse {
  ok: boolean;
  /** 文件里的完整内容（{ sncc, project }） */
  content?: unknown;
  /** 没打开的原因（中文） */
  error?: string;
}

export interface ProjectDeleteResponse {
  ok: boolean;
  error?: string;
}

export interface SceneryInfo {
  /** 这张风景是哪一天的，YYYY-MM-DD */
  date: string;
  /** 标题（比如 Bing 每日壁纸的说明文字） */
  title: string;
  /** 图片在本机服务上的地址（/scenery/xxx.jpg），界面直接拿来当背景 */
  url: string;
  /** 主色调（#rrggbb），界面“跟风景取色”用；算不出来给空串 */
  color: string;
  /** 来源：bing 每日壁纸 / picsum 备用图 / pack 内置风景包（断网时按日期轮换）/ none 没有图 */
  source: 'bing' | 'picsum' | 'pack' | 'none';
  /** 是不是今天的新图（断网时会用上一次缓存的） */
  fresh: boolean;
  /** 风景的说明或版权署名（来源给了才有），显示在标题旁边的小字 */
  credit?: string;
  /** 详情链接（来源给了才有） */
  link?: string;
}

export type NewsCategory = 'tech' | 'game' | 'ai' | 'hot';

export interface NewsItem {
  title: string;
  url: string;
  /** 来源名字，比如“IT之家” */
  source: string;
  /** 发布时间（毫秒时间戳），来源没给就不填 */
  time?: number;
  /** 一两句摘要，来源没给就不填 */
  summary?: string;
  /** 配图地址，来源没给就不填 */
  img?: string;
}

export interface NewsResponse {
  ok: boolean;
  category: NewsCategory;
  items: NewsItem[];
  /** 这份内容是什么时候取到的（毫秒时间戳） */
  fetchedAt: number;
  /** 现在取失败了，给的是上一次缓存的内容 */
  stale: boolean;
  /** 取失败时的原因（给人看的一句话） */
  error?: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  // 曲子的出处不进软件：播放表里不放、界面也不显示（老师也会看到这个软件）
  /** 播放地址（本机服务上的 /music/xxx） */
  src: string;
  /** 时长（秒），不知道就不填 */
  seconds?: number;
  /** 综合响度（LUFS），挑轻音乐用的实测值，没有就不填 */
  loudness?: number;
  /** 速度（BPM），没有就不填 */
  bpm?: number;
}

export interface MusicPlaylist {
  ok: boolean;
  tracks: MusicTrack[];
  /** 一首都没有时给学生看的一句话 */
  hint?: string;
}

export interface SymbolEntry {
  /** 名字（去掉 SDCC 给 C 名字加的前导下划线，_count → count） */
  name: string;
  /** 所在空间的地址（位变量是位地址；pdata 已换算成片外字节地址） */
  addr: number;
  /** 所在地址空间 */
  space: 'data' | 'idata' | 'bit' | 'xdata' | 'code';
  /** 字节数（位变量是 1）；从 .map 推不出来（一般是空间里最后声明的变量）就省略 */
  size?: number;
  /** 是不是函数 */
  isFunction: boolean;
  /** 类型描述（比如 unsigned int）。SDCC 的 .map/.sym 里没有类型信息，目前解析不出来 */
  type?: string;
}

// ───────────── 存档与 U 盘（便携模式）：个人数据存在数据目录的 profile.json 里，跟着软件（U 盘）走 ─────────────

/** 存档数据目录里 profile.json 的读存档信息（GET /api/profile） */
export interface ProfileInfo {
  ok: boolean;
  /** 便携模式（SNCC_PORTABLE=1 或指定了 SNCC_DATA_DIR）；普通模式 false，档案读写接口都不可用 */
  portable: boolean;
  /** 数据目录的完整路径；普通模式为 null */
  dataDir: string | null;
  /** profile.json 最后一次改动的时间（毫秒）；还没有档案为 null */
  updatedAt: number | null;
  /** 档案里有几个键 */
  keyCount: number;
  /** 键值的原文（sncc.xxx → 本机存储里那份文字），启动时装进窗口、合并时用 */
  keys: Record<string, string>;
  /** 档案读不出来（已把坏文件改名留着）这类情况的原因（中文） */
  error?: string;
}

/** 写档案的请求体（PUT /api/profile）：本机存储里 sncc. 开头的全部键值原样 */
export interface ProfilePutRequest {
  keys: Record<string, string>;
}

export interface ProfilePutResponse {
  ok: boolean;
  /** 写进去了几个键 */
  keyCount?: number;
  /** 写完的时间（毫秒） */
  updatedAt?: number;
  /** 没写成的原因代号：not-portable（普通模式没有档案可写） */
  reason?: string;
  /** 没写成的原因（中文） */
  error?: string;
}

/** 一份找得到的存档（U 盘 / 别的电脑带来的「芯工坊存档」文件夹），或者一个「可以新建存档」的位置 */
export interface ArchiveInfo {
  /** 存档的 profile.json 完整路径；sync 读 / 拉 / 写 / 推都认这个路径，别的路径一律不收 */
  path: string;
  /** 档案最后改动的时间（毫秒） */
  updatedAt: number;
  /** 档案里有几个键 */
  keyCount: number;
  /** 存档文件夹「实验」里有几个实验文件 */
  experiments: number;
  /** 这个盘上还没有存档，只是个「新建存档」的位置（全新的 U 盘上什么都没有时，学生得有地方点「存过去」）。
   *  这种条目只能往里写（write / push），读出来是空的 */
  fresh?: boolean;
  /** 盘符，比如 E:（fresh 条目才有） */
  drive?: string;
  /** 盘的卷标（U 盘的名字；没有就不带） */
  label?: string;
  /** 是不是可移动磁盘（U 盘） */
  removable?: boolean;
  /** 新建的位置在「U 盘里那份芯工坊」自己的数据文件夹里（fresh + 这个 = 存过去以后，从 U 盘启动打开就是这份进度） */
  inApp?: boolean;
}

export interface SyncScanResponse {
  ok: boolean;
  /** 找到的存档，按更新时间从新到旧；后面跟着还能新建存档的盘（fresh，U 盘排前面） */
  archives: ArchiveInfo[];
  /** 扫的时候出的问题（中文；有它时 archives 可能为空） */
  error?: string;
}

export interface SyncReadRequest {
  /** 存档的 profile.json 路径（必须是 scan 给过的） */
  path: string;
}

export interface SyncReadResponse {
  ok: boolean;
  /** 档案里的全部键值 */
  keys?: Record<string, string>;
  /** 存档里的实验列表 */
  experiments?: ProjectFileInfo[];
  error?: string;
}

export interface SyncPullResponse {
  ok: boolean;
  /** 原样拷进来的实验数 */
  copied?: number;
  /** 同名但不一样、另存了「名字（来自存档 MM-DD）」的实验数 */
  renamed?: number;
  /** 一模一样跳过的实验数 */
  skipped?: number;
  error?: string;
}

export interface SyncWriteRequest {
  /** 存档的 profile.json 路径（必须是 scan 给过的） */
  path: string;
  /** 要写进档案的全部键值（合并完的） */
  keys: Record<string, string>;
}

export interface SyncWriteResponse {
  ok: boolean;
  keyCount?: number;
  error?: string;
}

export interface SyncPushResponse {
  ok: boolean;
  copied?: number;
  renamed?: number;
  skipped?: number;
  error?: string;
}

// ───────────── 作业文件：老师发的作业 / 学生交的作业，直接存进 U 盘或桌面的「芯工坊作业」文件夹 ─────────────
// （12-18「布置作业化繁为简」。路径全由本机服务决定，界面只说「存到 U 盘还是桌面」，不传路径）

/** 存到哪里：U 盘（Windows 报的可移动磁盘；U 盘模式下就是软件自己所在的盘）或桌面 */
export type HandoutTarget = 'usb' | 'desktop';

export interface HandoutTargets {
  ok: true;
  /** 现在插着的 U 盘；没插是 null */
  usb: { drive: string; label: string } | null;
  /** 桌面上「芯工坊作业」文件夹的完整路径（只用来显示给用户看）；取不到是 null */
  desktop: string | null;
  /** 软件是不是在用 U 盘模式跑（这时「U 盘」= 软件所在的那个盘） */
  portable: boolean;
}

export interface HandoutSaveRequest {
  target: HandoutTarget;
  /** task = 老师发的作业（.sncctask.json）；homework = 学生交的作业（.sncchomework.json） */
  kind: 'task' | 'homework';
  /** 文件名（不带后缀也行，服务会补上；非法字符换成 _） */
  name: string;
  text: string;
}

export interface HandoutSaveResponse {
  ok: boolean;
  /** 实际写进去的完整路径 */
  path?: string;
  /** 所在文件夹 */
  folder?: string;
  /** 实际用的文件名（老师的作业重名时会另存成「名字 (2)」） */
  name?: string;
  /** 原来就有同名文件、这次被新内容替换了（学生重交同一份作业：文件里的提交编号 sid 相同才替换；
   *  同名但编号不同的会另存成「名字 (2)」，谁也不覆盖谁） */
  replaced?: boolean;
  error?: string;
}

export interface HandoutFile {
  path: string;
  name: string;
  size: number;
  /** 最后修改时间（毫秒时间戳） */
  mtime: number;
  /** 文件内容（作业和学习记录都是文本）；太大没读的、或者这次读的总量到了顶的，是 null */
  text: string | null;
}

export interface HandoutListResponse {
  ok: boolean;
  /** U 盘上找到的作业 / 学习记录文件，新的在前 */
  files?: HandoutFile[];
  /** 没列全：文件太多 / 目录太多，到上限就停了（界面要说一句「只收了前 N 个」） */
  truncated?: boolean;
  error?: string;
}

export interface HandoutRevealRequest {
  target: HandoutTarget;
}

export interface HandoutRevealResponse {
  ok: boolean;
  error?: string;
}
