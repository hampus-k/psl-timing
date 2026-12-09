@echo off
chcp 65001 >nul
title AlpinTiming - klocksimulator alpint
cd /d "%~dp0"
echo Klocksimulator för alpin tävling: start kanal 1, mellantider kanal 2 och 3, mål kanal 4.
echo Starta först "Starta AlpinTiming.cmd" eller "Starta tidtagarstation.cmd" på den här datorn,
echo och välj "Ingen klocka" under Klocka och skylt så att bara simulatorn skickar tider.
echo.
echo Tryck Enter för att behålla förvalet inom hakparentes. Tider i sekunder, t.ex. 8 eller 6-10 (slumpat mellan).
set INTERVAL=6-10
set /p INTERVAL=Tid mellan starter [6-10]: 
set RUN=7-13
set /p RUN=Åktid [7-13]: 
set SPLITS=2
set /p SPLITS=Antal mellantider, 0-2 [2]: 
set DNF=11
set /p DNF=Var N:e åkare kommer inte i mål (N), 0 = ingen [11]: 
set COUNT=0
set /p COUNT=Antal åkare, 0 = tills fönstret stängs [0]: 
echo.
"%~dp0node\node.exe" --no-warnings "%~dp0app\bridge.mjs" --protocol sim-alpine --server ws://127.0.0.1:8080/ws --clock sim --verbose --interval "%INTERVAL%" --run "%RUN%" --splits "%SPLITS%" --dnf "%DNF%" --count "%COUNT%"
echo.
echo Klocksimulatorn har stoppats.
pause
