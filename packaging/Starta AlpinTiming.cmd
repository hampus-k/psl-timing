@echo off
chcp 65001 >nul
title AlpinTiming
cd /d "%~dp0"
echo Startar AlpinTiming ...
"%~dp0node\node.exe" --no-warnings "%~dp0app\server.mjs" --data "%~dp0data\tavling.db" --web "%~dp0web" --bridge "%~dp0app\bridge.mjs" --open
echo.
echo AlpinTiming har stoppats.
pause
