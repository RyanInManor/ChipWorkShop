# 编译 SNCC 桌面窗口。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 [-OutDir stage]
# 产物：desktop\bin\SNCC.exe（+ WebView2 运行库、exe 配置）
#       -OutDir <文件夹>：编到 desktop\<文件夹> 里，不动 desktop\bin（软件正开着、exe 被占着的时候用；
#                         编完先跑 SNCC.exe --startup-probe 验证，再把 desktop\bin\SNCC.exe 改名让位、新的拷进去）
# 依赖：desktop\lib\ 下的 Microsoft.Web.WebView2.Core.dll / Microsoft.Web.WebView2.WinForms.dll / WebView2Loader.dll
#       desktop\sncc.ico
#       desktop\app.manifest（声明“懂高分辨率”，4K 屏上不糊；原因写在那份文件里）
param(
    [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
$desktop = $PSScriptRoot
if (-not $desktop) { $desktop = Split-Path -Parent $MyInvocation.MyCommand.Path }
$bin = if ($OutDir) { [IO.Path]::GetFullPath((Join-Path $desktop $OutDir)) } else { Join-Path $desktop 'bin' }
$lib = Join-Path $desktop 'lib'

# 系统自带的 C# 编译器（64 位目录优先，32 位系统退回 32 位目录）
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw '没找到系统自带的 C# 编译器（csc.exe）。' }

New-Item -ItemType Directory -Force -Path $bin | Out-Null

$coreDll = Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'
$winformsDll = Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll'
if (-not (Test-Path $coreDll)) { throw "缺 $coreDll（解包 NuGet 包 Microsoft.Web.WebView2 的 lib/net462 后放进来）" }
if (-not (Test-Path $winformsDll)) { throw "缺 $winformsDll" }

& $csc -nologo `
    -target:winexe `
    -platform:anycpu `
    -out:(Join-Path $bin 'SNCC.exe') `
    -win32icon:(Join-Path $desktop 'sncc.ico') `
    -win32manifest:(Join-Path $desktop 'app.manifest') `
    -r:System.dll `
    -r:System.Core.dll `
    -r:System.Drawing.dll `
    -r:System.Windows.Forms.dll `
    -r:$coreDll `
    -r:$winformsDll `
    (Join-Path $desktop 'SnccWindow.cs') `
    (Join-Path $desktop 'WindowPlacement.cs')
if ($LASTEXITCODE -ne 0) { throw "编译失败（csc 退出码 $LASTEXITCODE）" }

# WebView2 的运行库复制到 exe 旁边（托管 DLL 和原生 loader）
foreach ($name in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
    $src = Join-Path $lib $name
    if (Test-Path $src) { Copy-Item -Force $src (Join-Path $bin $name) }
}

# exe 配置：声明用 .NET Framework 4.x 运行时。
# sku 写“最低能跑的版本”，别照抄 4.8：电脑上的 .NET 低于 sku 时程序直接不运行（只弹“请安装”）。
# 这里的下限跟着 WebView2 运行库走 = 4.6.2（Win10 1607 起系统自带）；窗口代码本身只用了 4.0 就有的东西。
$config = @'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <startup>
    <supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.6.2" />
  </startup>
</configuration>
'@
[IO.File]::WriteAllText((Join-Path $bin 'SNCC.exe.config'), $config.Replace("`n", "`r`n"), (New-Object System.Text.UTF8Encoding($false)))

Write-Host ("编译完成：" + (Join-Path $bin 'SNCC.exe'))
