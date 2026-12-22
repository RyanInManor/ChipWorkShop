@echo off
chcp 65001 >nul
rem 芯工坊 SNCC 启动器：双击后打开芯工坊自己的窗口（后台服务藏在后面，不显示黑窗口）。
rem 后台服务只监听本机 127.0.0.1，不需要任何服务器。要退出：关掉窗口，或软件里“设置 → 退出芯工坊”。
setlocal
cd /d "%~dp0"

rem 1) 优先用自己的桌面窗口（有自己的图标和名字；它会自己把后台服务拉起来，关窗时一并退出）
if exist "desktop\bin\SNCC.exe" (
  start "" "desktop\bin\SNCC.exe"
  exit /b 0
)

rem 2) 没有桌面窗口时（比如只想用浏览器）：后台起服务，服务会自己开一个 Edge 应用窗口
set "NODE=node"
if exist "tools\node\node.exe" set "NODE=%~dp0tools\node\node.exe"
if "%NODE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo 没找到运行环境。请重新解压完整的芯工坊 SNCC 文件夹（里面自带运行环境），或者安装 Node.js。
    pause
    exit /b 1
  )
)

if not exist "service\dist\main.js" (
  echo 第一次运行，正在打包芯工坊，请稍等……
  call "%NODE%" scripts\build.mjs
  if errorlevel 1 (
    echo 打包没成功。把这个窗口截图保存下来，交给老师。
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%NODE%' -ArgumentList 'service\dist\main.js' -WorkingDirectory '%~dp0.' -WindowStyle Hidden"
endlocal
