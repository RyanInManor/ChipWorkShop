@echo off
chcp 65001 >nul
rem 旧名字的启动脚本：软件已经改名「芯工坊 SNCC」，这个文件只是转到新的「启动 芯工坊.bat」。
rem 留着它是因为老的快捷方式、以前发过的说明里可能还写着这个文件名。
call "%~dp0启动 芯工坊.bat"
exit /b %ERRORLEVEL%
