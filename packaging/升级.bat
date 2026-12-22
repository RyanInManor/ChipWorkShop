@echo off
chcp 65001 >nul
rem 芯工坊 SNCC 升级脚本（在更新包里）。双击后把新版本覆盖到软件文件夹里。
rem 实验存在「文档\芯工坊\实验」、草稿和设置存在用户目录里，都不在软件文件夹里，升级不会动它们。
rem 找软件文件夹的办法：软件每次启动会把自己的位置记到 %LOCALAPPDATA%\SNCC\install.txt；
rem 没有记录（换过电脑、或者从没打开过）就把“芯工坊 SNCC”文件夹拖进这个窗口，或者手输路径。
setlocal
cd /d "%~dp0"
title 芯工坊 SNCC 升级

set "TARGET=%~1"
if not defined TARGET if exist "%LOCALAPPDATA%\SNCC\install.txt" (
  set /p TARGET=<"%LOCALAPPDATA%\SNCC\install.txt"
)
if defined TARGET if not exist "%TARGET%\desktop\bin\SNCC.exe" set "TARGET="
if not defined TARGET (
  echo 没找到芯工坊装在哪里。
  echo 请把“芯工坊 SNCC”文件夹拖进这个窗口再按回车（或者直接输入它的位置，比如 D:\芯工坊 SNCC）。
  echo.
  set /p TARGET=文件夹位置： 
)
if not defined TARGET (
  echo 没有指定文件夹，升级取消。
  pause
  exit /b 1
)
if not exist "%TARGET%\desktop\bin\SNCC.exe" (
  echo “%TARGET%”里面不是芯工坊（找不到 desktop\bin\SNCC.exe），升级取消。
  pause
  exit /b 1
)
for %%I in ("%TARGET%") do set "TARGET=%%~fI"

set "NEWVER="
if exist "版本.txt" set /p NEWVER=<"版本.txt"
set "OLDVER="
if exist "%TARGET%\版本.txt" set /p OLDVER=<"%TARGET%\版本.txt"

echo.
echo 要把更新装到：%TARGET%
if defined OLDVER echo 现在的版本：%OLDVER%
echo 要升级到：%NEWVER%
echo.
echo 如果芯工坊现在开着，请先退出它（设置 → 退出芯工坊），再按任意键开始升级。
pause >nul

tasklist /FI "IMAGENAME eq SNCC.exe" 2>nul | find /I "SNCC.exe" >nul
if not errorlevel 1 (
  echo.
  echo 芯工坊还开着，先退出它，再双击这个文件。
  pause
  exit /b 1
)

set "RC=0"
for %%D in (app service desktop music) do (
  if exist "%%D" (
    robocopy "%%D" "%TARGET%\%%D" /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP >nul
    if errorlevel 8 set "RC=1"
  )
)
if "%RC%"=="1" (
  echo.
  echo 有文件没覆盖成功（多半是芯工坊还开着，或者杀毒软件拦住了）。
  echo 退出芯工坊、或者把它加进杀毒软件的信任列表以后再试一次。
  pause
  exit /b 1
)
copy /Y "版本.txt" "%TARGET%\版本.txt" >nul
echo.
echo 升级完成：%NEWVER%。双击桌面上的“芯工坊 SNCC”，或者软件文件夹里的“芯工坊 SNCC”图标，就能用。
echo 你的实验还在「文档\芯工坊\实验」里，没有动。
pause
exit /b 0
