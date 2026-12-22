# 芯工坊 SNCC · ChipWorkShop

51 单片机仿真软件。在电脑上写代码、搭电路、马上看结果。做好的实验能导出 HEX，烧进真板子。

> 断网也能完整地用。编译、仿真、烧录全在本机完成，不需要服务器。

## 能做什么

- **写代码**：课本上的 Keil 写法直接能编，软件自动转成 SDCC 认的写法。报错用中文讲清楚是哪一种错、怎么改。
- **搭电路**：左边是元件库，按住拖到画布上，点引脚拉线连接。元件画成课本上的符号。
- **实时仿真**：点「编译并运行」。按键、开关、电位器直接在电路图上操作，数码管、液晶、电机马上有反应。能打断点、单步走。
- **烧进真板子**：板子用 USB 线接上电脑，点「烧录」。面向 STC89C52RC。
- **例程和帮助**：几十个现成的例程。帮助中心里写了每种元件、每块芯片怎么用。
- **作业**：老师把实验两步发成作业，学生做完点「交作业」，老师一次收齐。
- **更多**：你画我猜、电路找茬、蜂鸣器作曲、资料速查、芯片养成、每日一题。
- **U 盘模式**：整个文件夹放进 U 盘，进度跟着 U 盘走。学校电脑重启还原也不怕。

## 电脑要求

Windows 10 或 Windows 11，64 位。

## 从源码跑起来

需要 Node.js（开发时用的是 24.19.0）。

    git clone https://github.com/RyanInManor/ChipWorkShop.git
    cd ChipWorkShop
    npm install
    npm run build
    npm start

`npm start` 起本机服务，并用 Edge 开一个应用窗口。

编译单片机程序需要 **SDCC 4.4.0**，烧录需要 **stcgal**（`pip install stcgal`）。
服务会自己找它们：`SNCC_SDCC_BIN` 环境变量 → `tools/sdcc/bin` → PlatformIO → `PATH`。

| 命令 | 干什么 |
| --- | --- |
| `npm run typecheck` | 类型检查 |
| `npm test` | 单元测试 |
| `npm run build` | 打包界面和服务 |
| `npm start` | 起本机服务并打开窗口 |
| `powershell -File desktop\build.ps1` | 编出独立的桌面窗口程序 `desktop\bin\SNCC.exe` |

编桌面窗口程序之前要先解包 NuGet 包 `Microsoft.Web.WebView2` 1.0.4402.50，把 `lib/net462` 里的 `Microsoft.Web.WebView2.Core.dll`、`Microsoft.Web.WebView2.WinForms.dll`、`WebView2Loader.dll` 三个文件放进 `desktop\lib\`。仓库里不带这三个文件。

`npm test` 也要先装好 SDCC 和 stcgal。没装的时候，要真编译的那批测试大部分会自动跳过，但有 3 个文件里的 9 条会红（`q25-bench`、`q54-examples`、`toolchain`）。

## 目录

| 目录 | 是什么 |
| --- | --- |
| `app/` | 界面（React + TypeScript + Monaco） |
| `service/` | 本机服务（编译、烧录、文件、更新） |
| `packages/mcs51/` | 51 单片机仿真内核 |
| `packages/circuit/` | 电路引擎 |
| `packages/keil2sdcc/` | Keil 写法 → SDCC 写法转换器 |
| `packages/protocol/` | 前后端的数据约定 |
| `desktop/` | 桌面窗口（C#） |
| `installer/` | 安装程序（C#） |
| `scripts/` | 打包和出包的脚本 |
| `docs/` | 架构、界面设计、更新机制等文档 |
| `releases/notes.md` | 更新说明，编进界面的「更新说明」面板 |

更细的做法看 `docs/DEV.md`，架构看 `docs/ARCHITECTURE.md`。

## 许可证

代码按 [MIT](LICENSE) 开放。用到的第三方程序见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
