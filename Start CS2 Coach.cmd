@echo off
title CS2 Coach
cd /d "%~dp0"
echo.
echo   ==============================
echo      CS2 COACH  -  starting up
echo   ==============================
echo.

rem Already running? Then just open it.
curl -s -o nul -m 3 http://localhost:3100/ && goto warm

echo   Starting the coach server...
start "CS2 Coach server" /min cmd /c "cd /d "%~dp0web" && npm run dev"

set /a tries=0
:wait
set /a tries+=1
if %tries% gtr 90 (
  echo   The server did not start. Look at the "CS2 Coach server" window.
  pause
  exit /b 1
)
ping -n 3 127.0.0.1 >nul
curl -s -o nul -m 3 http://localhost:3100/ || goto wait

:warm
rem Load every page once, so nothing is slow on camera.
echo   Getting the pages ready...
for %%p in (/ /setup /config /train /matches /progress) do curl -s -o nul -m 120 http://localhost:3100%%p

echo   Ready.
if not "%COACH_NO_OPEN%"=="1" start "" http://localhost:3100
ping -n 3 127.0.0.1 >nul
exit /b 0
