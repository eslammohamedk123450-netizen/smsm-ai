@echo off
rem Double-click this to connect this computer. Needs Node.js 18 or newer.
title Solina
node "%~dp0solina-bridge.mjs" %*
echo.
echo The program stopped. This window can be closed.
pause
