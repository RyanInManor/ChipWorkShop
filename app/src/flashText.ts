/**
 * 烧录文案共用表：阶段代号 → 给学生的一句话、失败原因代号 → 一句话。
 * 底部烧录页（BottomPanel）和顶栏烧录舱卡片（FlashDock）共用这一份，别再复制第二份。
 * （原来只写在 BottomPanel.tsx 里，烧录舱要引用就从这里拿。）
 */

/** 阶段代号 → 给学生的一句话（服务端只给了短语时润色一下） */
export const PHASE_TEXT: Record<string, string> = {
  启动烧录工具: '正在启动烧录工具……',
  等待上电: '等板子进下载模式（断电再上电）',
  已连上板子: '连上板子了，正在核对芯片型号',
  切换高速模式: '正在把串口切到更快的速度……',
  正在擦除: '正在擦除芯片里原来的程序……',
  正在写入: '正在把程序写进芯片……',
  写入芯片配置: '正在写芯片配置……',
  收尾: '烧录工具收尾中……',
};

/** 失败原因代号 → 一句话（只在日志里找不到 [SNCC] 中文说明时兜底；服务端旧版本日志没前缀） */
export const FAIL_TEXT: Record<string, string> = {
  serial: '串口打不开。检查线插好没有，下拉框选的是不是板子的口（名字带 CH340）。占着这个口的别的程序要先关掉。',
  handshake: '板子没有进下载模式。先看下拉框选的是不是板子的口（名字带 CH340）。再试一次，先点「烧录」，马上给板子断电再上电。',
  link: '连上板子之后通信中断了。换一根串口线或换个 USB 口再试。',
  hexread: '烧录工具读 HEX 时出错。回芯工坊重新点一次「编译」，再烧新生成的 HEX。',
  interrupted: '烧录被中途打断了。',
  timeout: '等了很久板子都没进下载模式。照「先点烧录、马上断电再上电」的顺序再试一次，也看看选的是不是板子的口。',
  cancel: '烧录已取消。',
  // ── 服务端“当场拦下”的几类（R09 #5：以前没有中文说明，学生只看得到“退出码 1”）──
  busy: '已经有一个烧录在跑了，一次只能烧一块。等它结束，或先点「停止」再试。',
  port: '串口名不对。在下拉框里选一个 COM 口（比如 COM5）。',
  protocol: '不认识这个芯片系列。课上用的板子（STC89C52RC）用默认设置就行。',
  'hex-empty': '没有可烧录的内容。先点「编译」，编出 HEX 再烧。',
  'hex-invalid': '这不是合法的 HEX。回芯工坊点「编译」，再烧新编出来的。',
  'hex-capacity': '程序太大，超过芯片的 8KB。删掉用不到的部分再试。',
  tool: '烧录工具没能启动。重启芯工坊再试，还不行就看右上角的工具状态提示。',
  'tool-missing': '没找到烧录工具。它随软件自带，在 tools\\python 文件夹里，被删过就重新解压完整的芯工坊文件夹。',
  unknown: '烧录没成功。照口诀再试一次，还不行就换一根串口线。',
};

/**
 * 描述里带这些字样的串口，多半是板子板载的 USB 转串口。
 * 底部烧录页的下拉框自动选中（R09 #4）和烧录舱自动选口用的是同一条判断。
 */
export const BOARD_PORT_RE = /ch340|ch341|usb[- ]?serial|usb serial/i;

// ───────────── 板上准备（Q33）：烧成 / 失败卡上的一句提醒 ─────────────

/** 例程标了 offboard（关键元件不在基础板上）时显示的一句 */
export const OFFBOARD_TEXT = '这个例程的元件不在基础板上，要自己外接。';

/** 例程标了 appBoard（要用叠在基础板上的应用板）又没写具体准备时显示的一句 */
export const APPBOARD_TEXT = '这个例程要用应用板（叠在基础板上的那块）。';

/** 例程没写板上准备（或当前实验不是从例程载入的）时，兜底的通用一句 */
export const GENERIC_BOARD_PREP = '板上的拨码开关、跳线帽要先照例程说明拨好。';

/**
 * 例程的板上准备怎么取：offboard 优先（这句最要紧），有 boardPrep 用例程自己那句，
 * 都没有就给通用提醒。参数故意收 unknown：调用方直接把 Example（或空）传进来，这里不挑类型。
 */
export function boardPrepLine(ex: unknown): string {
  if (ex && typeof ex === 'object') {
    const meta = ex as { offboard?: unknown; appBoard?: unknown; boardPrep?: unknown };
    if (meta.offboard === true) return OFFBOARD_TEXT;
    if (typeof meta.boardPrep === 'string' && meta.boardPrep.trim()) return meta.boardPrep.trim();
    if (meta.appBoard === true) return APPBOARD_TEXT;
  }
  return GENERIC_BOARD_PREP;
}

// ───────────── 唯一的串口像不像板子（Q33）：VID 名单 ─────────────

/** 常见 USB 转串口芯片的厂商号（VID）：1A86=CH340/CH341、067B=PL2303、0403=FTDI、10C4=CP210x */
export const BOARD_VIDS = new Set(['1A86', '067B', '0403', '10C4']);

/**
 * 这个串口带着「不是常见烧录芯片」的厂商号吗？是 → 唯一口时先问一句再开烧（Q33）。
 * 拿不到 VID（服务没报）就返回 false：跳过这一问，照老规矩直接烧。
 */
export function portLooksForeign(p: { vid?: string }): boolean {
  return typeof p.vid === 'string' && p.vid !== '' && !BOARD_VIDS.has(p.vid.toUpperCase());
}
