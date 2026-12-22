# SNCC 开发指南

> 生成于 2026-12-16。之后代码可能有出入，以代码为准；架构全貌看 `docs/ARCHITECTURE.md`，界面长相看 `docs/DESIGN.md`。
> 本文只讲「怎么干活」。

## 1. 环境

| 工具 | 位置 / 安装 | 备注 |
| --- | --- | --- |
| Node.js | PATH 里的 `node`（工程自带运行环境 `tools/node/node.exe` 时优先用它） | workspaces 单仓：`npm install` 一次装全 |
| SDCC 4.4.0 | `%USERPROFILE%\.platformio\packages\toolchain-sdcc\bin` | ★调用前把该目录加进 PATH（否则 sdcpp 找不到 cc1）；★**产物写「当前工作目录」**，给绝对路径也一样，子进程必须设 cwd 到构建目录。服务会按 `SNCC_SDCC_BIN` → `<工程>/tools/sdcc/bin` → platformio → `where sdcc` 的顺序找（`service/src/toolchain.ts`） |
| stcgal | pip 装的（`pip install stcgal`） | `findStcgal()` 依次试 `where stcgal` → `python -m stcgal` → `py -3 -m stcgal`；版本号是两段式（如 1.10） |
| Python | `%LOCALAPPDATA%\Programs\Python\Python312\python.exe` | 跑脚本带 `-I`；入口写 `if __name__ == "__main__":` |
| ucsim（对拍用） | 同 SDCC 目录的 `ucsim_51.exe`（0.8.2） | 见 §4 |
| 浏览器 | Edge（服务开 `--app` 模式窗口）；桌面窗口要 WebView2 运行时 + .NET Framework 4.6.2+ | 自动检查**不许自己开窗口** |

## 2. 常用命令（都在工程根 `<仓库目录>\` 下跑）

| 命令 | 干什么 |
| --- | --- |
| `npm install` | 装 workspaces 依赖（packages/* + service + app 一次装全） |
| `npm run typecheck` | 根 tsconfig（packages+service）和 `app/tsconfig.json` 各跑一遍 `tsc --noEmit`。只要求**你的文件** 0 错误 |
| `npm run test` | vitest，只收三个目录：`packages/*/tests/`、`service/tests/`、`app/tests/`；超时 120 秒 |
| `npx vitest run packages/<包名>` | 单跑一个包的测试 |
| `npm run build` ＝ `node scripts/build.mjs` | 打包：app 用 Vite 出 `app/dist/`，service 用 esbuild 出 `service/dist/main.js`（esm + node22，banner 注入 createRequire） |
| `node scripts/build.mjs app` / `… service` | 只打包一边 |
| `npm start` ＝ `node service/dist/main.js` | 起本机服务（托管 app/dist + 开窗口；调试时加 `--no-open`） |
| `cd app && npx vite` | 界面开发模式：端口 5180（strictPort），`/api` 代理到 `http://127.0.0.1:47851`——先起服务再起这个 |
| `node tools/run-example.mjs --id flow-led` | 例程自测：编译（直接调 `service/src/compile.ts`，不依赖服务）→ SimEngine 不限速跑 → 打印元件状态时间线。参数：`--ms 4000`（跑多久仿真时间）、`--sample 250`（取样间隔 ms）、`--steps "300:KEY1:press:true;600:KEY1:press:false"`（按键/拨码操作，时间是仿真 ms，元件用标号）、`--serial "500:USB1:hi"`、`--brief`、`--list`；还没登记进 index.ts 的新例程用 `--file app/src/examples/<文件>.ts --export <导出名>` |
| `powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1` | 重编桌面窗口 SNCC.exe（C# 用系统 csc） |

烧录真机不用命令行：软件里点「烧录」→ 给板子**断电再上电**（stcgal 在等上电，自己不会超时，服务的 3 分钟超时是唯一的停表）。

## 3. 改哪里找哪里

| 想做的事 | 改哪些文件 | 注意 |
| --- | --- | --- |
| 加一种元件 | `packages/circuit/src/parts/defs-<类>.ts` 加 `PartDef`（引脚坐标/参数/SVG/hitAreas）+ 对应 `*-dev.ts` 加电气 `Device` + `parts/registry.ts` 登记两处（DEFS 数组定显示顺序、FACTORIES 表定工厂） | 接口是 `packages/circuit/src/types.ts`（三方约定）；SVG 不用 `<defs>`/id |
| 加一个例程 | 新建 `app/src/examples/<名字>.ts`，导出 `<名字>_EXAMPLE: Example`（`{id,name,desc,project}`）；电路用 `shared.ts` + `build.ts` 的 `CircuitBuilder`（`fan()` 给两列引脚自动排线），别硬编码引脚坐标；自测用 `--file --export` | 新例程写在 `app/src/examples/extra/` 下自己的文件里，在 `extra/index.ts` 的总表里加一行；测试可在 `app/tests/examples.test.ts` 加一条 |
| 改善中文报错 | `packages/keil2sdcc/src/sdcc-messages.ts`（`translateSdccMessage` 加规则）+ `tests/k1-messages.test.ts`；新错例放 `fixtures/k1-e*.c` | 规则必须对着本机 SDCC 4.4.0 **实跑采集的原文**写（采集脚本 `packages/keil2sdcc/tmp/corpus/`）；升级 SDCC 版本后要重采 |
| Keil 写法转换不认 | `packages/keil2sdcc/src/converter.ts` + `tests/converter*.test.ts` + fixtures | 铁约束：**行数守恒**；新覆盖加 `k2-*.c` fixture 并真编译验证 |
| 改界面风格 | 看 `docs/DESIGN.md`（颜色变量/字号/间距/动效），样式写在**组件自己的 css**（`<名字>.css`，组件里 `import './<名字>.css'`） | 尽量别往 `app/src/styles.css` 加规则；要覆盖旧选择器就在组件自己的 css 里用同类名重写 |
| 编辑器（补全/主题/断点） | `app/src/components/Editor.tsx`（snacc 主题强调色跟风景走；Monaco 只建一次；打字 300ms 防抖） | |
| 加本机服务接口 | `service/src/main.ts` 路由表加一条 + 数据形状进 `packages/protocol/src/index.ts` + `app/src/api.ts` 加调用 | ★新写接口必须走 `readJson()`（Host 闸在入口已过；Content-Type/Origin/体积/JSON 四道在 readJson 里）；测试在 `service/tests/main.test.ts` 用 `createApp(deps)` 注入假实现 |
| 改编译参数/流程 | `service/src/compile.ts` | 改 SDCC 参数前先跑 `packages/keil2sdcc` 的真编译测试（19+ 个 fixture 全过再动） |
| 改烧录流程/提示 | `service/src/flash.ts` + `service/tests/flash.test.ts`（注入假进程，不碰真串口） | 阶段提示按 stcgal 1.10 的打印顺序识别（`PHASE_MARKERS`），改 stcgal 版本要重对 |
| 仿真内核 | `packages/mcs51/`（types.ts 除外） | 改指令语义必须过 ucsim 对拍（`tests/ucsim-diff.test.ts`），不能自己测自己 |
| 电路引擎 | `packages/circuit/src/internal/` | 二极管的戴维南支路别改回诺顿（NOTES 里的坑 3） |
| 启动方式/窗口 | `启动 SNCC.bat`、`desktop/SnccWindow.cs`、`service/src/main.ts` 的 `openWindow()` | |

## 4. 调试手段

**ucsim 对拍**（内核改动的唯一裁判）：

```text
ucsim_51 -t 8052 x.ihx        # stdin 喂命令，一进程可跑 N 个程序
file "x.hex"    # ★必须带引号；只装载不复位（PC/周期/RAM 全保留）
reset           # PC=0、周期归 0、SFR 复位值；RAM 保留
step N          # 执行 N 条指令
state           # "Total time since last reset= ... (K clks)"，K/12 = 机器周期
info registers
dump iram 0x00 0xff / dump sfr 0x80 0xff    # ★地址必须 0x 前缀，裸 ff 当符号名
```

输出带 ANSI 控制码（先 `stripAnsi`）；★**片内 RAM 初值是随机的**，对拍程序开头必须自己把 256 字节清零；`file` 不清 ROM 未覆盖区（上 program 的残留还在），跳转/MOVC 的目标一律锚定到本程序自己的标签/表。现成封装：`packages/mcs51/tests/diff/ucsim.ts`（`runUcsim()`）和 `generator.ts`（随机程序生成器，全部按上面这些约束写好了）。包内 `tmp/` 是对拍工作目录。

**地址 ↔ 行号**：编译目录里的 `main.rst`（SDCC 带地址列表）就是「地址 ↔ 行号」的原始出处；服务端解析成 `CompileResponse.lines / addrLines / functions`。注意 SDCC 遇到第一个语法错就停，且报的位置常在真正出错的**下一行**（`compile.ts` 给这类错加了专门的 hint）。

**例程自测**：`tools/run-example.mjs` 就是「编译 + `runToCycle()` 不限速跑」的最小样板；时间看 `frame.snapshot.cycles`（×12/clockHz = 秒），**不限速时墙钟不可信**。

**工作线程打日志**：Worker 里没有 console 面板直达主界面——把消息往 `FromWorker` 的 `warning`/`notice` 发（`worker.ts` 的 `ctx.postMessage`），界面右上角气泡能看到；或者临时在 `engine.ts` 的 `EngineEvents` 上加回调。

**服务日志**：`build/logs/service-YYYY-MM-DD.log`（服务的黑窗口是隐藏启动的，控制台没人看）。日志只记方法/路径/状态码/耗时和错误摘要，不记源码。

## 5. 踩过的坑（逐条注明出处）

**SDCC / 编译链**

- SDCC 把 .asm/.rel/.ihx/.lst 全写「当前工作目录」→ 子进程必须 cwd 到构建目录，给绝对路径也没用。
- PATH 里没加 SDCC 的 bin 目录，sdcpp 找不到 cc1。
- `--iram-size 256` 必须给，否则 SDCC 默认按 128，`__idata` 放不下；**别给 `--xram-size 0`**，会把 xdata 变量链接卡死（要给就给实数，large 模型是 1024）。
- warning 182 是 `__sfr16` 的无条件误报，任何地址都报 → `--disable-warning 182` 压掉。
- 别把兼容头文件目录里的文件改名成 8051.h/8052.h——会撞 SDCC 自带的。
- 学生写的 `.c` 源码曾被当 HEX 真烧过（现象像玄学）→ `flash.ts` 里逐行验校验和的 HEX 解析这道闸必须有。（`flash.ts` 注释）

**行号 / HEX 装载**

- SDCC 语法错报的位置常在真正出错处**下一行**；遇到第一个语法错就停。（`compile.ts`）
- `mcs51/src/hex.ts` 支持 00/01/02/04 记录类型，装入前 code 区清 0；校验和不对抛中文错。（`hex.ts`）

**周期计数**

- 一切时间 = 机器周期（12 时钟）；限速目标公式里的 `/12` 就是它。ucsim `state` 给的是时钟数，**要除以 12** 才是机器周期。
- 不限速跑测试时墙钟不可信，用内核周期数换算时刻。（`app/tests/harness.ts`）

**ucsim 怪癖**：`file` 带引号、不复位；RAM 随机初值；dump 地址要 0x 前缀；ANSI 码要剥；`Inst` 计数把 `file` 前执行的指令也算上（对拍看 `reset` 之后的周期）。

**电路引擎**：二极管建模用「戴维南支路」，别改回诺顿（幻影电流→数码管假亮振荡）；数码管/点阵的 view 是余辉锁存值（在仿真时间轴 sync 捕获），界面别自己做持久化；调试面板取口线走 `peekMcuPort`，别把调试读算成「程序读了悬空脚」。

**stcgal / 烧录**：stcgal 等上电死等（服务的超时是唯一停表）；超容量只打 WARNING 然后截断烧入（服务端先拒）；`-b 19200` 在 11.0592MHz 下能整除、比默认稳；`stc89a` 是另一个协议，不能用于 STC89C52RC；一次只能烧一块板。（`flash.ts` 头注释）

**Windows 路径 / 编码 / 工具坑**

- 含中文的输出**别接 `cut -c` / `head -c`**（切断多字节字符整段乱码）；截断按行或用 Node/Python 按字符处理。
- 结束进程只杀自己 spawn 的 PID（`taskkill /PID … /T /F`），不按窗口/映像名扫杀（`flash.ts` 也是这么做的）。
- 服务端口从 47851 起被占往后试；端口耗尽（20 个全占）才会启动失败。
