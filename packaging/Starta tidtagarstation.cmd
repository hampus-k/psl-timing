@echo off
chcp 65001 >nul
title AlpinTiming - tidtagarstation
cd /d "%~dp0"
echo Tidtagarstation: klocka och skylt på den här datorn, tävlingen på webbplatsen.
echo Använd "Starta AlpinTiming.cmd" i stället om den här datorn ska vara server (utan internet).
echo.
"%~dp0node\node.exe" --no-warnings "%~dp0app\server.mjs" --station --data "%~dp0data\tavling.db" --bridge "%~dp0app\bridge.mjs"
echo.
echo Tidtagarstationen har stoppats.
pause
