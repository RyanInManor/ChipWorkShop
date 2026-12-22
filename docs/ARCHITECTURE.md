# SNCC 架构说明

> 生成于 2026-12-16。**之后可能有出入，以代码为准**。
> 接口描述以下列「约定文件」为准，别的文件只当实现细节看：
> `packages/mcs51/src/types.ts`、`packages/circuit/src/types.ts`、`packages/keil2sdcc/src/types.ts`、
> `packages/protocol/src/index.ts`、`app/src/sim/protocol.ts`、`service/src/main.ts`（路由表）。
> 给以后的维护者：先看本文，再看代码。

## 1. 总览

```
                    双击「启动 SNCC.bat」
                     │
        ┌────────────▼─────────────┐
        │ desktop/bin/SNCC.exe      │  WebView2 独立窗口（可选；没有就走 Edge --app）
        │ 扫端口→拉起服务→开界面    │
        └────────────┬─────────────┘
                     │ http://127.0.0.1:47851（被占往后试，最多 20 个）
        ┌────────────▼─────────────┐        ┌──────────────────────────┐
        │ service/  本机 Node 服务 │        │ 外部依赖（唯一的联网点）  │
        │ 只听 127.0.0.1           │        │ Bing 每日壁纸（风景）     │
        │  ├ compile.ts → SDCC     │        │ RSS/JSON 新闻源（新闻）   │
        │  ├ flash.ts   → stcgal   │        └──────────────────────────┘
        │  ├ scenery / news / music│
        │  └ 托管 app/dist 静态文件│
        └────────────┬─────────────┘
                     │ HTTP（JSON）+ 静态文件
        ┌────────────▼──────────────────────────────────────┐
        │ app/  界面（Vite + React + Monaco）                │
        │  store/actions/api ── 组件（顶栏/元件库/画布/      │
        │  编辑器/调试/属性/底部面板）                        │
        │        │ postMessage                              │
        │  ┌─────▼───────────────────────────────┐          │
        │  │ Web Worker（app/src/sim/worker.ts） │          │
        │  │  SimEngine = 内核 + 电路            │          │
        │  │   ├ @sncc/mcs51   8051/8052 内核    │          │
        │  │   └ @sncc/circuit 电路引擎+23 种元件│          │
        │  └─────────────────────────────────────┘          │
        └───────────────────────────────────────────────────┘
```

三条主要链路：

- **编译**：编辑器里的源码 → `POST /api/compile` → `packages/keil2sdcc` 把 Keil 写法转成 SDCC 写法（行数守恒）→ 落盘独立构建目录 → 调本机 SDCC 4.4.0 → `packihx` 整理成规范 Intel HEX → 解析 `main.rst` 得到「源码行 ↔ 地址」表 → `CompileResponse`（HEX + 行号表 + 中文诊断）。
- **仿真**：界面把 HEX + 电路 + 行号表发给 Web Worker → `SimEngine.load()` 建 `MCS51` + `CircuitSim` → `tick()` 按真实时间限速跑（或 `runToCycle()` 不限速）→ 每帧回传 `SimFrame`（寄存器快照、元件运行态、电路诊断、当前源码行）。
- **烧录**：`POST /api/flash` → 服务端先自己验 HEX / 容量 → 写临时 .hex → 起 stcgal（`-P stc89 -p COMx -b 19200`）→ 等板子断电重上电进下载模式 → 轮询 `GET /api/flash/<id>` 看进度和中文阶段提示。

时间约定贯穿全系统：**1 个机器周期 = 12 个时钟**（12T 单片机）。内核和电路都用「机器周期序号」计时（复位起算）。

## 2. 目录树

```
<仓库目录>\
├─ package.json             workspaces：packages/* + service + app
├─ vitest.config.ts         收三个测试目录（见 §7）
├─ tsconfig.json / .base    根类型检查范围：packages/*/src+tests、service/src
├─ 启动 SNCC.bat            双击入口：优先 SNCC.exe，否则隐藏起服务
├─ packages/
│  ├─ protocol/             界面↔服务的数据形状（纯类型，无实现）
│  ├─ mcs51/                8051/8052 内核仿真器
│  ├─ keil2sdcc/            Keil→SDCC 转换 + 兼容头文件 + 中文报错
│  └─ circuit/              电路引擎 + 元件库
├─ service/                 本机服务（编译/串口/烧录/氛围/托管界面）
├─ app/                     界面 + 仿真工作线程
├─ desktop/                 WebView2 桌面窗口（C# 源码 + 编译产物）
├─ scripts/build.mjs        打包：app 用 Vite，service 用 esbuild
├─ tools/run-example.mjs    例程自测（编译+不限速仿真+时间线打印）
├─ music/                   内置音乐（sncc-<编号>.mp3 + playlist.json；可为空）
├─ assets/scenery/pack/     内置离线风景包（01.jpg…+index.json；可为空）
├─ build/                   运行产物与缓存（不进仓库）：见 §8
└─ docs/                    本文档、DEV.md、DESIGN.md、HOME.md、UPDATE.md、OFFLINE.md、OFFLINE-FLASH.md
```

## 3. 各包 / 目录

### packages/protocol —— 界面↔服务的数据形状

纯 TS 类型，两端共用避免各写一套对不上。主要类型：`CompileRequest/Response`（含 `lines`、`addrLines`、`functions` 三张表）、`FlashRequest/FlashJobInfo`、`PortsResponse`、`ToolStatus`、`HealthInfo`、`SceneryInfo`、`NewsItem/NewsResponse`、`MusicTrack/MusicPlaylist`。依赖：`@sncc/keil2sdcc` 的诊断类型（`Finding`、`SdccDiagnostic`）。

### packages/mcs51 —— 8051/8052 内核

- 职责：指令集（含 8052 的 T2）、定时器 0/1/2、串口（4 种方式）、中断（两优先级）、Intel HEX 装载、课本风格反汇编。
- 文件：`mcs51.ts`（内核主体 ~1600 行）、`tables.ts`（周期/字节数/SFR 名表，程序化填表）、`hex.ts`（`loadIntelHex`）、`disasm.ts`、`index.ts`（薄导出）、`gen.mjs`（对拍程序生成器的打包产物）。
- 对外接口（`src/types.ts` + `index.ts`）：

| 导出 | 一句话 |
| --- | --- |
| `class MCS51` | 内核本体：`loadHex/reset/step/run/stop/snapshot/iram`，属性 `cycles/pc/halted/breakpoints/acc/b/psw/sp/dptr` |
| `McuIo` | 内核↔电路的桥（见 §4.1） |
| `McuConfig` | `{ clockHz?=11059200, xramSize?=0, iramSize?=256 }` |
| `McuSnapshot` | 调试面板用的一次性快照（寄存器+四口线锁存/引脚+状态位） |
| `McuWarning` / `McuWarningType` | 未定义操作码 / 未建模 SFR / 无 XRAM 的 MOVX / 空闲 / 掉电 |
| `RunStopReason` | `'budget' \| 'breakpoint' \| 'stop' \| 'halted'` |
| `StepInfo` | `{ pc, op, cycles }` |
| `OPCODE_CYCLES` | 每操作码的参考机器周期数（Uint8Array） |
| `DisasmLine` | `{ length, text }`，Intel 语法、`h` 后缀、跳转给绝对目标 |

- 依赖谁：无（零依赖包）。

### packages/keil2sdcc —— 编译前端

- 职责：`detectDialect`（认 Keil/SDCC 方言）、`convertKeilToSdcc`（**行数守恒**的行内转换：sbit/sfr/sfr16/interrupt/using/storage/bdata/_at_/pragma/include）、`COMPAT_HEADERS`（reg51/reg52/at89x51/at89x52/intrins/absacc/stdio 七个兼容头文件的全文，含走串口的默认 putchar）、`translateSdccMessage`（50+ 条中文翻译）、`parseSdccOutput`（编译器/sdcpp/ASlink 三类输出→结构化 `SdccDiagnostic`）、`detectFullwidthPunctuation`（全角标点检测，编辑器画黄波浪线用）。
- 关键不变量：**转换前后行数一一对应，同一条语句转换前后在同一行**（界面靠它把报错对回编辑器）；注释/字符串/字符字面量先遮罩再替换。
- 依赖：无。

### packages/circuit —— 电路引擎 + 元件库

- 职责：原理图网表（`CircuitDoc`）→ 直流电阻网络求解（改进节点法 MNA，Cholesky 分解）→ 元件电气模型 → 运行态/诊断/SVG 外观。
- 文件：`internal/solver.ts`（MNA）、`internal/engine.ts`（`CircuitSim` 实现）、`internal/device.ts`（设备基类/StampSink）、`parts/registry.ts`（23 种元件注册表）、`parts/defs-*.ts`（PartDef：引脚/参数/SVG/可点区域）、`parts/*-dev.ts`（Device 电气模型）。
- 23 种元件（registry 里的显示顺序）：`stc89c52rc`、`vcc`、`gnd`、`resistor`、`pot`、`led`、`npn`、`pnp`、`sevenseg1`、`sevenseg4`、`lcd1602`、`matrix8x8`、`button`、`sw3`、`dip4`、`keypad4x4`、`buzzer_active`、`buzzer_passive`、`dcmotor`、`servo`、`stepper28byj48`、`hc595`、`uart`。
- 对外接口（`src/types.ts` + `index.ts`）：`CircuitSim` 类、`PART_DEFS`、`listParts()`，以及 `CircuitDoc/PartDef/PinDef/HitArea/XxxState/CircuitIssue/PinState` 等类型（见 §4.2/§4.3）。
- 依赖：无。

### service/ —— 本机服务

| 文件 | 职责 / 主要导出 |
| --- | --- |
| `main.ts` | HTTP 入口与路由、Host/Origin/JSON 三道安全闸、静态托管、开窗口、退出；`createApp(deps)` 可注入全部实现（测试用），`isLocalHost` 导出 |
| `compile.ts` | `compile(req)`：转换→落盘→SDCC→packihx→解析 .rst；`parseRst` / `countHexBytes` 导出 |
| `flash.ts` | `startFlash/getJob/listJobs/cancelFlash`（单例 `createFlashManager`）；HEX 逐行验校验和、容量闸、阶段识别、3 分钟超时、taskkill /T 只杀自己的进程树 |
| `ports.ts` | `listPorts()`：PowerShell（.NET SerialPort + WMI PnPEntity）拿 COM 口与友好名 |
| `toolchain.ts` | `projectRoot`；`findSdcc()`（SNCC_SDCC_BIN → `<工程>/tools/sdcc/bin` → `~/.platformio/.../bin` → where，返回带 SDCC 的 PATH）；`findStcgal()`（where stcgal → `python -m stcgal` → `py -3 -m stcgal`） |
| `scenery.ts` | `createScenery()/getScenery()/prefetchScenery()`：Bing UHD→1080p 降级→内置风景包按年积日轮换→上次缓存；先验 JPEG 头再落盘，并发共享同一次下载 |
| `news.ts` | `createNews()/getNews`：四分类各 1~2 个免费源（RSS/Atom/头条/知乎/B站），6 秒超时，10 分钟缓存，全失败用 `stale` 缓存垫 |
| `music.ts` | `getPlaylist()`（读 music/playlist.json）、`sendMusic()`（只放行 `sncc-*` + 认识的音频扩展名，支持 Range/206/416） |
| `log.ts` | `initLog/logInfo/logError`：build/logs/ 按天一个文件，留 7 天，永不抛、不记请求体 |

测试在 `service/tests/`（flash / main / news / scenery 四个 .test.ts）。

### app/ —— 界面与仿真工作线程

| 文件/目录 | 职责 |
| --- | --- |
| `src/store.ts` | 三个仓库：`appStore`（低频：工程/编译结果/设置/串口行……）、`simStore`（每帧 `SimFrame`）、`memStore`（片内 RAM 转储）；`useApp/useSim/useMem` 钩子；工程 500ms 防抖自动存 localStorage |
| `src/actions.ts` | 界面「做事」的入口（编译/运行/单步/断点/改电路/存取工程/烧录轮询）；组件不直接碰线程和服务 |
| `src/api.ts` | `fetchHealth/fetchPorts/fetchScenery/compileSource/startFlash/getFlashJob/cancelFlash/fetchFlashJobs/shutdownApp` |
| `src/sim/` | 仿真（见 §4.4/§4.5） |
| `src/components/` | `TopBar`（工程/晶振/模式/工具状态/播放条/设置）、`PartsLibrary`（元件库）、`Canvas`（原理图画布）、`Editor`（Monaco：中文补全/断点/全角标点/snacc 主题）、`DebugPanel`（寄存器/口线/RAM）、`PropertiesPanel`、`BottomPanel`（串口终端/编译输出/转换说明/电路诊断/烧录 五个标签）、`Scenery`（风景层）、`icons` |
| `src/examples/` | 内置例程：`types.ts`（`Example = { id, name, desc, project }`）、`basic.ts`（基础例程）、`shared.ts`/`build.ts`（`CircuitBuilder`，按元件库引脚坐标摆元件连线）、`index.ts`（登记表）；`extra\index.ts` 是新例程的总表（各写各的文件，在这里加一行） |
| `src/audio.ts` | 一个 AudioContext 三用：`focusMusic`（生成式轻音乐 4 预设）、`localPlaylist`（本地歌单）、`buzzerSynth`（仿真蜂鸣器）；`unlockAudio()` 解浏览器自动播放限制 |
| `src/player/` | 播放器引擎 `player`（模块级单例，不挂 React 树→切屏音乐不断）+ `PlayerDock`（launch/bar 两种形态）；曲单空时退到「内置轻音乐」虚拟曲目；状态存 `sncc.player.v1` |
| `src/help/` | `HelpPanel` + `content.ts`（新手教程内容） |
| `src/launch/` | 启动页（全屏风景+音乐+今日速览）；`src/launchBridge.tsx` 是接入点 |
| `src/sceneryColor.ts` | `dominantColor()`（从风景算主色调）、`readableAccent()` |
| `src/circuitUtil.ts` | `computeNets()`（并查集算网络）、`labelFor/nextLabel`（R1、LED1 自动编号）、`wirePoints/wireRoute/pathOf`（走线） |
| `tests/` | 例程端到端：`harness.ts`（`runExample()`）+ `examples.test.ts`（每例程断言「看得见的现象」）+ `probe.test.ts` |

### desktop/ —— WebView2 桌面窗口

`SnccWindow.cs`（C#5，系统 csc 编译；单实例 Mutex、扫端口拉服务、WebView2 带自动播放参数、外链转系统浏览器、关窗 POST /api/shutdown、窗口位置记忆）→ `bin/SNCC.exe`；`lib/` 是 WebView2 托管 DLL（NuGet 1.0.4402.50，BSD-3-Clause）；`build.ps1` 一键编译。要求 .NET Framework 4.6.2+ 和 WebView2 运行时。。

## 4. 关键约定（逐条）

### 4.1 `McuIo` —— 内核与电路的桥（mcs51/src/types.ts）

| 成员 | 约定 |
| --- | --- |
| `readPort(port, cycle): number` | 读某口 8 个引脚实际电平（bit=1 高）。内核在「读引脚」指令（MOV A,Px / JB / JNB / CPL C,Px.y…）和每机器周期采样 INT0/INT1/T0/T1/T2/T2EX 时调用。**紧轮询时每秒几十万次，实现必须返回缓存结果，不能每次去解电路**（circuit 的 `readMcuPort` 就是读缓存，实测 0.18µs）。`cycle` = 当前机器周期序号（复位起算） |
| `writePort?(port, latch, cycle)` | 口锁存器被指令改写；`cycle` = 该指令最后一个周期（端口写在最后一拍回调） |
| `serialTx?(level, cycle)` | TXD 电平变化 |
| `serialRx?(cycle): 0\|1` | 查询 RXD 电平 |
| `onWarning?(w)` | 值得告诉用户的事；**同种警告要做去重**（引擎按类型 2 秒报一次） |

内核时序模型：每条指令先把占用的机器周期逐拍走完（每拍：采样引脚→定时器→串口→轮询中断），再应用指令效果，最后在指令边界响应中断（最快 3 周期进中断，已按 ucsim 对拍）。

### 4.2 `CircuitSim` 接口（circuit/src/types.ts，`declare class`）

| 方法 | 一句话 |
| --- | --- |
| `load(doc)` | 装入/重建电路；停仿真、清运行态 |
| `start(clockHz)` / `stop()` | 开始（复位元件状态，cycle 从 0）/ 停止（冻结） |
| `setControl(partId, control, value)` | 用户操作：按键 `press`（true/false）、开关 `toggle`、电位器 `drag`（0~1）、矩阵键盘 `key:<键名>`、拨码 `bit:<i>` |
| `onMcuPortWrite(mcuId, port, latch, cycle)` | 对接 `McuIo.writePort`；会先把到点的定时事件处理掉再重解 |
| `readMcuPort(mcuId, port, cycle)` | 对接 `McuIo.readPort`；**必须快**：读最近一次求解缓存；浮空按 `floatingRead` 策略 |
| `peekMcuPort?(…)` | 同上但只「看一眼」（调试快照用），不计「悬空被读」诊断 |
| `setMcuPinDrive(mcuId, pin, level, cycle)` | 片上外设接管引脚（串口发送时 TXD=P3.1 强推挽；null 交还口线） |
| `advance(cycle)` / `nextEventCycle()` | 推进到某周期 / 下一定时事件周期（无则 Infinity）。**仿真循环写法：先跑到 `min(nextEventCycle(), 目标)`，再 `advance()`** |
| `getStates(): PartStateMap` | 每帧取一次全部元件运行态（新对象，可随意持有）；数码管/点阵的 view 已是余辉锁存值，动态扫描程序界面不用自己做持久化 |
| `getIssues()` / `probeAll()` | 电路诊断（error 排前）/ 全部引脚 `{电压, 逻辑电平, 电流}` 快照（键 `${partId}:${pin}`，示波器用） |
| `serialSend(partId, text)` / `serialView(partId)` | 往串口模块塞文本（按测得波特率逐位发到 RXD）/ 查最近测到的波特率 |
| `subscribe(listener)` | 订阅 `{type:'serial-tx'}`、`{type:'issue'}` 事件；返回退订函数 |

构造参数 `CircuitSimOptions`：`{ vcc?=5, floatingRead?='keep'|'0'|'1'|'random' }`。

### 4.3 `CircuitDoc` 存盘格式（version 1）

```ts
{ version: 1,
  parts:  [{ id, type, x, y, rot?: 0, label?, props? }],
  wires:  [{ id, a: {part, pin}, b: {part, pin}, color?, via? }],   // via 只给界面画线用，引擎不看
  notes?: [{ id, x, y, text }] }
```

引脚用 `PinRef{part,pin}` 引用（`pin` 是 `PinDef.name`，元件内唯一）。元件外观 = `PartDef.svg(part)`（静态，无 `<defs>`/id）+ `svgState(part, state)`（运行态叠加）；可点区域 `hitAreas(part, state)` 每帧现算。`rot` v1 一律 0（界面暂不支持旋转）。

### 4.4 `SimEngine`（app/src/sim/engine.ts）——两种跑法

引擎把 `MCS51` 和 `CircuitSim` 对接起来：`io.readPort→circuit.readMcuPort`（取调试快照时走 `peekMcuPort`，免得把调试读算成程序读了悬空脚）、`writePort→onMcuPortWrite`、`serialTx→setMcuPinDrive('P31',…)`（发完约 2.5 位宽无新电平自动交还口线）+ 滑动平均测位宽、`serialRx→readMcuPort(3,…)&1`。电路里的单片机按 `type==='stc89c52rc'` 找 id。

| 跑法 | 用途 | 节奏 |
| --- | --- | --- |
| `tick(): boolean` | 工作线程定时调 | 限速（speed>0）：目标周期 = `cycles0 + (now−t0)·clockHz·speed/12/1000`，每刀 ≤ `MAX_SLICE_CYCLES`(60000 周期 ≈65ms)，留空档给鼠标操作；不限速（speed=0）：每刀固定 `FREE_SLICE_CYCLES`(400000 周期)。每 50ms（`FRAME_INTERVAL_MS`）发一帧。返回 false = 已停住，调用方不用再排 |
| `runToCycle(targetCycle, sampleCycles?)` | 自测工具/端到端测试 | **不限速**跑到目标机器周期，每 sampleCycles 周期发一帧；返回 true = 跑到了 |

其他要点：`slice(limit)` 每刀跑到 `min(limit, nextEventCycle())`；`step('instruction'|'line')`（「走到下一行」最多 `LOOP_BOUND`=20000 条指令，超过按「这一行在循环」停并发 notice）；断点停在指令前；`frame()` 产出 `SimFrame`；`lineAt()` 二分查 `addrLines`（末条之后偏离 >64 字节视为跑飞，不给行号）。

### 4.5 界面 ↔ 工作线程消息表（app/src/sim/protocol.ts）

主线程 → 工作线程（`ToWorker`）：

| type | 字段 | 作用 |
| --- | --- | --- |
| `load` | `{hex, circuit, clockHz, xramSize, addrLines}` | 装入新程序（复位一切） |
| `setCircuit` | `{circuit, clockHz}` | 改电路（运行态从头来；跑着的接着跑） |
| `run` / `pause` / `reset` | — | 运行 / 暂停 / 复位 |
| `step` | `{mode:'instruction'\|'line'}` | 单步 |
| `setBreakpoints` | `{addrs:number[]}` | 断点（地址集） |
| `control` | `{partId, control, value}` | 用户操作元件 |
| `serialSend` | `{partId, text}` | 往串口模块打字 |
| `setSpeed` | `{speed}` | 倍率；0 = 不限速 |
| `dump` | — | 要一份片内 RAM |

工作线程 → 主线程（`FromWorker`）：

| type | 字段 | 作用 |
| --- | --- | --- |
| `state` | `{snapshot, parts, issues, line, seq}` | 一帧运行态（=SimFrame） |
| `memory` | `{iram: Uint8Array}` | RAM 转储（响应 dump） |
| `serial` | `{text}` | 单片机发来的文字 |
| `stopped` | `{reason, line, pc}` | reason ∈ `'breakpoint'\|'pause'\|'step'\|'halted'\|'error'\|'loop'` |
| `warning` / `notice` | `{text}` | 警告 / 提示（界面右上角气泡） |

`worker.ts` 只做「定时器 + 消息」包装：`tick()` 返回 true 就 `setTimeout` 排下一刀（限速 4ms / 不限速 0ms）。`client.ts` 是单例客户端，把消息分发进 store（串口行同方合并、最多留 400 行）。

### 4.6 本机服务接口表（service/src/main.ts）

所有请求先过 **Host 闸**（必须是 127.0.0.1 / localhost / [::1]，否则 403）。写接口（POST）再过 `readJson`：**Content-Type 必须 application/json**（415）→ **Origin / Sec-Fetch-Site 存在时必须本机同源**（403）→ 请求体 ≤4MB（413）→ 合法 JSON（400）。全程不发 CORS 头。

| 路径 | 方法 | 入参 | 出参 |
| --- | --- | --- | --- |
| `/api/health` | GET | — | `HealthInfo`（版本 + SDCC/stcgal 状态） |
| `/api/ports` | GET | — | `PortsResponse` |
| `/api/scenery` | GET | — | `SceneryInfo` |
| `/api/scenery/pack` | GET | — | 内置风景包 index.json（坏了给 `{items:[]}`） |
| `/api/music` | GET | — | `MusicPlaylist` |
| `/api/news` | GET | `?cat=tech\|game\|ai\|hot`（默认 ai） | `NewsResponse` |
| `/api/compile` | POST | `CompileRequest`（JSON） | `CompileResponse` |
| `/api/flash` | POST | `FlashRequest`（JSON） | `FlashJobInfo`（拒绝也是 200，看 `ok:false` 和 log） |
| `/api/flash` | GET | — | `{jobs: FlashJobInfo[]}` |
| `/api/flash/<id>` | GET | — | `FlashJobInfo`，没有则 404 |
| `/api/flash/cancel` | POST | `{id}`（可空体，也可 `?id=`） | `{cancelled}` |
| `/api/shutdown` | POST | `{}`（JSON） | `{ok:true}`，随后停烧录、关服务、进程退出 |
| `/scenery/pack/NN.jpg` | GET | — | 内置风景包图片（文件名只认两位数字.jpg） |
| `/scenery/<名>.jpg` | GET | — | 风景缓存（只认 `bing-\|picsum-YYYY-MM-DD.jpg`） |
| `/music/<文件>` | GET | 支持 Range | 音频流（只放行 `sncc-` 前缀 + 认识的音频扩展名） |
| 其余 | GET/HEAD | — | app/dist 静态文件 + SPA 回退 index.html（没打包给 503 提示） |

启动行为：端口从 `SNCC_PORT` 环境变量或 47851 起，被占往后试最多 20 个；若占用者是自己（`/api/health` 认 `app:'sncc'`）就不起第二个、只再开一个窗口。窗口：优先 `desktop/bin/SNCC.exe`（bat 里判断），服务兜底开 Edge `--app` 模式（带 `--autoplay-policy=no-user-gesture-required`）。

### 4.7 编译 / 烧录细节

- SDCC 参数（`compile.ts` 的 `COMMON_FLAGS`）：`-mmcs51 --std-sdcc99 --iram-size 256 --code-size 8192 --disable-warning 182 -I include`，small 模型默认，large 加 `--model-large --xram-size 1024`（**不给 xram-size 0**，会把 xdata 链接卡死）。warning 182 是 SDCC 对 `__sfr16` 的无条件误报，必须压掉。每次编译用独立子目录 `build/<时间戳>-<pid>-<序号>/` 当 **cwd**（SDCC 产物写当前目录），成功即删、失败留最近 3 个。
- 行号表：从 `main.rst`（SDCC 带地址的列表文件）解析出 `lines`（行→首个机器码地址）、`addrLines`（[地址,行] 按地址升序，断点/当前行用）、`functions`（程序区 `_` 开头全局标号，去前导下划线）。
- HEX：SDCC 的 `main.ihx` 经 `packihx` 整理成规范格式（16 字节一行）；`flash.ts` 里另有一份逐行验校验和的 Intel HEX 解析（标准和 stcgal 的 ihex.py 一致），「要写多少字节」= maxAddr−minAddr，超 8192 先拒（stcgal 遇超容量只打 WARNING 然后截断烧入，必须服务端拦）。烧录一次只允许一个任务（串口独占）；stcgal 等上电会**死等**，服务 3 分钟超时是唯一的停表；杀进程用 `taskkill /PID <自己 spawn 的 pid> /T /F`。

## 5. 安全与隐私

- **只监听 127.0.0.1**，不起任何云服务；除每日风景和新闻这两个只读拉取外不依赖网络（编译、仿真、烧录全离线可用）。
- 三道闸防浏览器 CSRF / DNS 重绑定：Host 校验（所有请求）、Content-Type JSON + Origin/Sec-Fetch-Site 同源（写接口）、无 CORS 头。静态文件和 `/scenery`、`/music` 的文件名都过白名单正则，`path.basename` + 前缀校验挡目录遍历 / Windows ADS / 8.3 短名。
- 隐私：服务日志只记方法/路径/状态码/耗时，**不记请求体**（里面有学生源码），不记任何密钥；日志留 7 天。
- 进程安全：烧录超时/取消只杀自己 spawn 的 PID 树；服务 `uncaughtException`/`unhandledRejection` 记日志不退出（界面不能白屏）。

## 6. 氛围模块

- **每日风景**：优先级 = 当天 Bing（UHD 3.5MB 实测秒下，超时/>10MB/坏图退 1920×1080）→ 内置风景包（年积日 mod 张数）→ 上次缓存 → 空。缓存 `build/scenery/`（latest.json + 图片，留 14 张），临时文件 `.tmp-*` 先写后改名。界面从图算主色调（`sceneryColor.ts`），强调色跟着变。★`SceneryInfo.source` 里的 `'picsum'` 是旧版本遗留（备源已下线），只为还能显示旧缓存。
- **音乐**：曲单 `music/playlist.json`（`{tracks:[{id,title,game,src,seconds?,loudness?,bpm?}]}`），文件 `music/sncc-<编号>.mp3`；曲单空时播放器退到内置生成式轻音乐（WebAudio，四预设）。蜂鸣器仿真声走 `buzzerSynth`，音量在设置里。
- **新闻**：`service/src/news.ts`，四分类（tech/game/ai/hot）各配实测能直连的免费源；10 分钟缓存 `build/news-cache/`，断网给 `stale` 缓存，单源 6 秒超时不拖启动页。
- **帮助**：`app/src/help/`，`HelpPanel` + 内容数组。

## 7. 数据存盘

浏览器 localStorage（存坏的值整个丢掉用默认；读回的设置逐项校验）：

| 键 | 内容 |
| --- | --- |
| `sncc.project.v1` | 工程 `{name, source, circuit, clockHz, model}`（改动后 500ms 防抖落盘） |
| `sncc.settings.v1` | `Settings`（主题/面板透明度/音乐/蜂鸣器音量等） |
| `sncc.breakpoints.v1` | 断点行号数组 |
| `sncc.lastEditedAt` | 上次编辑时间（启动页「继续上次的实验」） |
| `sncc.player.v1` | 播放器状态（音量/静音/曲目/进度） |
| `sncc.editor.v1` | 编辑器偏好（字号/小地图/自动换行） |

`build/` 下的缓存（都不进仓库）：

| 目录 | 内容 |
| --- | --- |
| `build/<时间戳-pid-序号>/` | 每次编译的 SDCC 构建目录（成功即删，失败留最近 3 个排错） |
| `build/flash/<jobid>.hex` | 烧录临时 HEX（任务结束即删） |
| `build/scenery/` | 风景缓存：`latest.json` + `bing-YYYY-MM-DD.jpg`，留 14 张 |
| `build/news-cache/<分类>.json` | 新闻缓存（10 分钟 TTL，带 fetchedAt） |
| `build/logs/service-YYYY-MM-DD.log` | 服务日志（黑窗口是隐藏启动的，看日志排障；留 7 天） |
| `build/run-example/` | 例程自测工具的 esbuild 打包产物 |

## 8. 已知简化与边界

**内核**：方式 0 串口 TX 波形按「每拍翻转的移位时钟」近似（RI/TI 时点精确）；发送中写 SBUF 只更新寄存器不重启动新帧；SM2=0 停止位为 0 也收（无帧错误标志）；T2 只有加法计数（T2MOD.DCEN 减计数没建模）；T2 波特率模式 T2EX 边沿只置 EXF2 不重装；未定义操作码按 NOP + 警告。对拍基准 = 本机 ucsim 0.8.2（DIV 除零 A/B 保持、OV=1、CY=0、AC 不变等语义全部对齐）。

**电路**：MNA 是稠密矩阵，几百节点毫秒级（教学电路实测 `onMcuPortWrite` 平均 0.19ms）；无二极管反向击穿、三极管反向放大、MOS、ADC/DAC；INT0/1 的电气只是普通口线（边沿在内核侧采样）；LCD 只测了标准初始化路径；串口模块自动波特率只认「起始位后紧跟 1」的字节（全 0 帧测不出，走 defaultBaud）；uart 电平参考全局地（要共地）。**二极管用戴维南支路建模，别改回「电导+注入」的诺顿**——会出幻影电流让数码管扫描假亮振荡（踩过）。

**转换器**：混写文件里 SDCC 侧把 `data/code/bit` 当标识符用会被误转（这种代码本来不是合法 Keil）；`bit` 做不了结构体成员（SDCC error 172）；bdata 跨行不分配位地址；`small/compact/large` 裸关键字没转；`#pragma` 一律注释掉；翻译规则 50+ 条覆盖实测语料，新报错走兜底（编号+原文）并鼓励反馈。

**其他**：仓库里不带曲子的音频，也不带使用者自己放的 `music-local\`（曲单为空时播放器安静，代码能安全降级）。样式的旧规则在 `app/src/styles.css`，新组件样式写各自的 `<名字>.css` 覆盖，见 `docs/DESIGN.md` 第 8 条。
