# 第三方程序和资源

这个仓库里只有芯工坊 SNCC 自己的代码，按 MIT 许可证开放（见 LICENSE）。
下面这些第三方程序**不在这个仓库里**，打进的软件包会用到它们，许可证归各自的作者。

| 程序 | 用到的版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| Node.js | 24.19.0 | MIT | https://nodejs.org |
| SDCC（Small Device C Compiler） | 4.4.0 | GPL-2.0 / GPL-3.0，运行时库带链接例外 | https://sdcc.sourceforge.net |
| Python | 3.12.10 | PSF-2.0 | https://www.python.org |
| stcgal | 1.10 | MIT | https://pypi.org/project/stcgal/ |
| pyserial | 3.5 | BSD-3-Clause | https://pypi.org/project/pyserial/ |
| tqdm | 4.70.1 | MIT / MPL-2.0 | https://pypi.org/project/tqdm/ |
| Microsoft Edge WebView2 | 运行时随系统 | 微软的许可条款 | https://developer.microsoft.com/microsoft-edge/webview2/ |
| Microsoft.Web.WebView2（NuGet 包，编桌面窗口程序用） | 1.0.4402.50 | BSD-3-Clause | https://www.nuget.org/packages/Microsoft.Web.WebView2 |

## npm 依赖

清单在 `package-lock.json`。声明的许可证只有这几种：MIT、ISC、Apache-2.0、BSD-3-Clause，另有 `caniuse-lite` 是 CC-BY-4.0（一份浏览器兼容数据，只在开发时用）。

## 图片

「每日风景」在联网时取必应（Bing）当天的壁纸，界面会显示它自带的版权说明。断网或取不到时用内置的风景包，按日期轮换。
内置风景包的图片来自 Unsplash，按 Unsplash License 使用。每一张的作者记在 `assets/scenery/pack/CREDITS.md`。
