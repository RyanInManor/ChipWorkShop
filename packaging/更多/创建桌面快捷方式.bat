@echo off
chcp 65001 >nul
rem 在桌面上放一个「芯工坊 SNCC」的快捷方式。收在「更多」文件夹里：上一级文件夹才是软件文件夹。
cd /d "%~dp0.."
if not exist "desktop\bin\SNCC.exe" (
  echo 这个脚本要放在芯工坊的「更多」文件夹里运行，现在这里不对。
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'芯工坊 SNCC.lnk')); $s.TargetPath=(Resolve-Path 'desktop\bin\SNCC.exe').Path; $s.WorkingDirectory=(Get-Location).Path; $s.Save()"
if errorlevel 1 (
  echo 没创建成功。可以手动来：右键 desktop\bin\SNCC.exe → 发送到 → 桌面快捷方式。
  pause
  exit /b 1
)
echo 桌面上已经有一个「芯工坊 SNCC」了，以后双击它就能打开。
pause
