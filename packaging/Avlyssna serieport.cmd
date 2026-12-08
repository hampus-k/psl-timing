@echo off
chcp 65001 >nul
title AlpinTiming - avlyssna serieport
cd /d "%~dp0"
echo Avlyssnar en serieport och sparar allt som kommer in i en textfil.
echo Anvands t.ex. for att se vad SSF Timing skickar till EMIT-skylten.
echo.
"%~dp0node\node.exe" --no-warnings "%~dp0app\bridge.mjs" --list
echo.
set /p PORT=Vilken port ska avlyssnas (t.ex. COM9)? 
set BAUD=4800
set /p BAUD=Baud [4800]: 
set FIL=avlyssning-%PORT%.txt
echo.
"%~dp0node\node.exe" --no-warnings "%~dp0app\bridge.mjs" --sniff --port %PORT% --baud %BAUD% --out "%~dp0%FIL%"
echo.
echo Sparat i %FIL%
pause
