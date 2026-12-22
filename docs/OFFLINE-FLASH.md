# 烧录工具离线化（tools\python）——维护者说明

SNCC 随软件自带一套**精简 Python 运行时 + stcgal 烧录工具**，放在 `tools\python\`。
目的：学生电脑没装 Python、完全断网，烧录功能照样能用。

日常使用不需要读这篇；这篇写给**要重新打包或升级**的维护者。

## 目录结构

```
tools\python\
├── python.exe / pythonw.exe        ← Python 3.12.10 官方 embeddable (64-bit) 运行时
├── python312.dll / python3.dll     ←   （以及 vcruntime、libcrypto/libssl/libffi 等 dll）
├── python312.zip                   ←   标准库（压缩存放）
├── *.pyd / sqlite3.dll 等          ←   标准库的扩展模块
├── python.cat                      ←   微软编目签名文件
├── python312._pth                  ← ★ 改过：默认只有 python312.zip 和 .，我们加了
│                                      Lib\site-packages 一行；这个文件同时让解释器进入
│                                      隔离模式（不读注册表、不理会 PYTHONPATH）
├── LICENSE.txt                     ← Python 的 PSF 许可证（zip 自带）
├── Lib\site-packages\
│   ├── stcgal\  + stcgal-1.10.dist-info
│   ├── serial\  + pyserial-3.5.dist-info      （pyserial 的 import 名叫 serial）
│   └── tqdm\    + tqdm-4.70.1.dist-info
└── licenses\
    ├── README.txt                  ← 各文本的出处说明
    ├── python-LICENSE.txt          （PSF，zip 内原样拷贝）
    ├── stcgal-LICENSE.txt          （MIT；上游没有独立 LICENSE 文件，取自源码文件头）
    ├── pyserial-LICENSE.txt        （BSD-3-Clause，取自上游 v3.5 仓库）
    └── tqdm-LICENCE.txt            （MPL-2.0/MIT，取自安装目录 dist-info）
```

服务端怎么用它：`service/src/toolchain.ts` 的 `findStcgal()` 会优先找
`tools\python\python.exe -m stcgal`，找到就不再找系统里的 Python。实际启动参数形如：

```
tools\python\python.exe -m stcgal -P stc89 -p COM5 -b 19200 <hex 路径>
```

## 怎么重新打包

前置条件：一台装了 Python 3.12.x + `pip install stcgal` 的电脑（stcgal 会把
pyserial、tqdm 一起装上）；Windows 10 1803 以后（自带 tar.exe，脚本用它解包）。

1. 下载 Python 官方 **Windows embeddable package (64-bit)**（版本要 3.12.x，与本机
   Python 一致），放进 `work\o3\dl\`：
   - 官方：`https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip`
     （下载页 https://www.python.org/downloads/windows/ ）
   - 备用镜像（当前这次官方直连成功，没用镜像）：
     `https://registry.npmmirror.com/-/binary/python/3.12.10/python-3.12.10-embed-amd64.zip`
     `https://mirrors.huaweicloud.com/python/3.12.10/python-3.12.10-embed-amd64.zip`
2. 验证 zip 解出来的 `python.exe` 数字签名（zip 是外来文件，发布前必须验）：

   ```powershell
   Expand-Archive work\o3\dl\python-3.12.10-embed-amd64.zip work\o3\pkg\verify -Force
   Get-AuthenticodeSignature work\o3\pkg\verify\python.exe
   ```

   状态必须是 **Valid**、签名者含 **Python Software Foundation**。验完把 verify 目录删掉。
3. 打包（幂等，可重复执行；已存在的内容会先按已知清单清掉再重建）：

   ```
   node scripts/bundle-stcgal.mjs [--zip <zip 路径>] [--site-packages <本机 site-packages 路径>]
   ```

   脚本从本机 site-packages 拷 `stcgal`、`serial`、`tqdm` 三个纯 Python 包
   （不带 `__pycache__`），改 `python312._pth`，写 `licenses\`。
   包版本和期望不一致时脚本会警告——升级了包就要顺带核对许可证文本是否仍然适用。
4. 自检（清空 PATH，换个工作目录，模拟没装 Python 的电脑）：

   ```
   set PATH=C:\Windows\System32;C:\Windows
   cd /d %TEMP%
   <仓库目录>\tools\python\python.exe -m stcgal --help
   <仓库目录>\tools\python\python.exe -m stcgal --version
   ```

   输出应与本机 `python -m stcgal` 一致（help 全文相同，version 是 `stcgal 1.10`）。

## 本次打包的版本与来源（2026-12-16）

| 组件 | 版本 | 来源 | SHA256 |
| --- | --- | --- | --- |
| Python embeddable (64-bit) | 3.12.10 | https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip | `4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3` |
| stcgal | 1.10 | 本机 pip 安装目录原样拷贝（PyPI wheel） | — |
| pyserial | 3.5 | 同上 | — |
| tqdm | 4.70.1 | 同上 | — |

`python.exe` 数字签名：Valid，`CN=Python Software Foundation, O=Python Software Foundation`（已实测）。

## 体积

`tools\python` 总大小约 **24 MB**（脚本按文件字节数报 22.3 MB），远小于完整 Python
安装（100 MB 以上）。

## 断网依据（读过源码确认）

- stcgal、pyserial、tqdm 的源码里**没有任何网络调用**：没有 import `socket` /
  `urllib` / `requests`，没有注册表（winreg）、环境变量、临时文件的**写**操作。
- 实测导入全部依赖模块后，加载清单里出现的 `socket`/`urllib` 来自 stdlib 内部链
  （tqdm 查版本号用 `importlib.metadata`，它会带进 `email`/`socket` 等），但
  `ssl`/`http`/`urllib.request` 都没有加载，也没有任何代码会发起连接——只是模块
  被装进来，不发请求。
- 解释器本身（embeddable 包）不联网；`python312._pth` 让它进入隔离模式，不读注册表
  和用户的 `PYTHONPATH`（已实测：设一个恶意的 `PYTHONPATH` 指向假 `json.py`，
  自带解释器不受影响）。

## stcgal 1.10 的依赖清单（stc89 协议路径全核对过）

- 标准库：`sys` `os` `time` `struct` `re` `errno` `argparse` `abc` `functools`
  `collections` `codecs`（全部在 embeddable 包里，已实测逐个可导入）
- 第三方：`serial`（pyserial，Windows 下走 `serialwin32`，只用 `ctypes`，纯 Python）、
  `tqdm`（进度条；它 import 时还会带 `logging` `ast` `threading` 等标准库，全都在）
- 可选：`usb.core`/`usb.util`（pyusb）——stcgal 用 try/except 包着，缺了只是
  `usb15` 协议不可用；stc89 路径不碰它，**所以没打包 pyusb**

## 已知限制

- 不含 `tkinter`、`pip`、idle 等桌面组件（embeddable 包本来就没有，stcgal 用不到）。
- 没打 pyusb：`-P usb15` 协议不可用。SNCC 首发只支持 STC89C52RC（`-P stc89`），无影响。
- 这套运行时是**内部专用**的：别把它加进 PATH、别拿来跑别的 Python 程序
  （它是隔离模式，标准库以外只有 stcgal 三件套）。
- 升级 stcgal/pyserial/tqdm 版本时：重跑 `scripts/bundle-stcgal.mjs`，并核对
  `licenses\` 里的许可文本是否仍然适用（脚本会对版本不符给警告）。
- `tools\python\python.exe` 换个目录（比如整个 SNCC 文件夹挪到别处）也能跑——
  `_pth` 里的路径全是相对路径（已实测拷到 %TEMP% 下运行正常）。
