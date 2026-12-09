@echo off
chcp 65001 >nul
title AlpinTiming - klocksimulator PSL
cd /d "%~dp0"
echo Klocksimulator för parallellslalom: mål röd bana kanal 1 och blå bana kanal 4.
echo Starta först "Starta AlpinTiming.cmd" eller "Starta tidtagarstation.cmd" på den här datorn,
echo och välj "Ingen klocka" under Klocka och skylt så att bara simulatorn skickar tider.
echo.
echo Tryck Enter för att behålla förvalet inom hakparentes. Tider i sekunder, t.ex. 8 eller 6-10 (slumpat mellan).
set INTERVAL=10
set /p INTERVAL=Tid mellan heat [10]: 
set RUN=4-6
set /p RUN=Åktid [4-6]: 
set DIFF=0.3
set /p DIFF=Största differens mellan banorna [0.3]: 
set REVERSE=3
set /p REVERSE=Var N:e heat kommer målgångarna i omvänd ordning (N), 0 = aldrig [3]: 
set DROP=5
set /p DROP=Var N:e heat tappas en målgång, radiolucka (N), 0 = aldrig [5]: 
set COUNT=0
set /p COUNT=Antal heat, 0 = tills fönstret stängs [0]: 
echo.
"%~dp0node\node.exe" --no-warnings "%~dp0app\bridge.mjs" --protocol sim --server ws://127.0.0.1:8080/ws --clock sim --verbose --interval "%INTERVAL%" --run "%RUN%" --diff "%DIFF%" --reverse "%REVERSE%" --drop "%DROP%" --count "%COUNT%"
echo.
echo Klocksimulatorn har stoppats.
pause
