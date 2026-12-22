@echo off
chcp 65001 >nul
rem 芯工坊 SNCC 备用启动脚本（收在「更多」文件夹里）。
rem 平时不用它：双击软件文件夹里的「芯工坊 SNCC」图标就能打开。
rem 图标打不开的时候（比如被安全软件拦了）再用这个：上一级文件夹才是软件文件夹。
setlocal
cd /d "%~dp0.."

rem 1) 优先用自己的桌面窗口（有自己的图标和名字；它会自己把后台服务拉起来，关窗时一并退出）
if exist "desktop\bin\SNCC.exe" (
  start "" "desktop\bin\SNCC.exe"
  exit /b 0
)

rem 2) 没有桌面窗口时（比如只想用浏览器）：后台起服务，服务会自己开一个 Edge 应用窗口
set "NODE=node"
if exist "tools\node\node.exe" set "NODE=%~dp0..\tools\node\node.exe"
if "%NODE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo 没找到运行环境。请重新解压完整的芯工坊 SNCC 文件夹（里面自带运行环境），或者安装 Node.js。
    pause
    exit /b 1
  )
)

if not exist "service\dist\main.js" (
  echo 这个文件夹不完整（找不到 service\dist\main.js）。请重新解压完整的芯工坊 SNCC 压缩包。
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%NODE%' -ArgumentList 'service\dist\main.js' -WorkingDirectory '%~dp0..' -WindowStyle Hidden"
endlocal
