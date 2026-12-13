@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Solina - setup

echo.
echo    Solina  /  solina.suly.cloud
echo    -----------------------------
echo.

set "ROOT=%LOCALAPPDATA%\Solina"
set "APP=%ROOT%\app"
set "NODE=%ROOT%\node"
set "VER=v26.15.0"
set "RAW=https://raw.githubusercontent.com/eslammohamedk123450-netizen/smsm-ai/release/v1/bridge"
set "ZIP=%TEMP%\solina-node.zip"

if not exist "%ROOT%" mkdir "%ROOT%" >nul 2>nul
if not exist "%APP%" mkdir "%APP%" >nul 2>nul
if not exist "%APP%\lib" mkdir "%APP%\lib" >nul 2>nul

where curl >nul 2>nul
if errorlevel 1 (
  echo    This Windows has no curl, so the automatic setup cannot run.
  echo    Install Node.js 18 or newer from https://nodejs.org and run solina-bridge.cmd
  echo.
  pause
  exit /b 1
)

echo    [1/4] Getting the program...
if exist "%~dp0app\solina-bridge.mjs" (
  xcopy "%~dp0app" "%APP%" /E /I /Y >nul
  if errorlevel 1 (
    echo    Could not copy the program next to this file.
    pause
    exit /b 1
  )
) else (
  curl -L --fail --retry 3 --silent --show-error -o "%APP%\solina-bridge.mjs" "%RAW%/solina-bridge.mjs"
  if errorlevel 1 goto :downloadfail
  curl -L --fail --retry 3 --silent --show-error -o "%APP%\lib\exec.mjs" "%RAW%/lib/exec.mjs"
  if errorlevel 1 goto :downloadfail
  curl -L --fail --retry 3 --silent --show-error -o "%APP%\policy.json" "%RAW%/policy.json"
  if errorlevel 1 goto :downloadfail
)
if not exist "%APP%\solina-bridge.mjs" goto :downloadfail
if not exist "%APP%\lib\exec.mjs" goto :downloadfail

echo    [2/4] Checking the Node runtime...
if exist "%NODE%\node.exe" goto :havenode

set "PKG=win-x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "PKG=win-arm64"

where tar >nul 2>nul
if errorlevel 1 (
  echo    This Windows has no tar, so the automatic setup cannot unpack Node.
  echo    Install Node.js 18 or newer from https://nodejs.org and run solina-bridge.cmd
  echo.
  pause
  exit /b 1
)

echo          downloading Node %VER% (%PKG%), about 45 MB, one time only
curl -L --fail --retry 3 --silent --show-error -o "%ZIP%" "https://nodejs.org/dist/%VER%/node-%VER%-%PKG%.zip"
if errorlevel 1 goto :downloadfail

echo          unpacking
if exist "%ROOT%\tmp" rd /s /q "%ROOT%\tmp" >nul 2>nul
mkdir "%ROOT%\tmp" >nul 2>nul
tar -xf "%ZIP%" -C "%ROOT%\tmp"
if errorlevel 1 (
  echo    Could not unpack Node.
  pause
  exit /b 1
)
if exist "%NODE%" rd /s /q "%NODE%" >nul 2>nul
move "%ROOT%\tmp\node-%VER%-%PKG%" "%NODE%" >nul
rd /s /q "%ROOT%\tmp" >nul 2>nul
del "%ZIP%" >nul 2>nul
if not exist "%NODE%\node.exe" (
  echo    Node did not unpack as expected.
  pause
  exit /b 1
)

:havenode

echo    [3/4] Making the launcher...
> "%ROOT%\Solina.cmd" echo @echo off
>>"%ROOT%\Solina.cmd" echo title Solina
>>"%ROOT%\Solina.cmd" echo "%NODE%\node.exe" "%APP%\solina-bridge.mjs" %%*
>>"%ROOT%\Solina.cmd" echo if errorlevel 1 pause

echo    [4/4] Putting a shortcut on the Desktop...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Solina.lnk')); $s.TargetPath='%ROOT%\Solina.cmd'; $s.WorkingDirectory='%ROOT%'; $s.IconLocation='%NODE%\node.exe,0'; $s.Save()" >nul 2>nul
if errorlevel 1 (
  echo          no shortcut, starting from %ROOT%\Solina.cmd instead
)

echo.
echo    Done. Starting Solina now.
echo    Keep the window that opens: closing it disconnects this computer.
echo.
start "" "%ROOT%\Solina.cmd"
exit /b 0

:downloadfail
echo.
echo    A download failed. Check the internet connection and run this file again.
echo    Nothing was changed on this computer.
echo.
pause
exit /b 1
