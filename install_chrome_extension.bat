@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "CHROME_EXE="
call :CHECK "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
call :CHECK "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
call :CHECK "%LocalAppData%\Google\Chrome\Application\chrome.exe"

echo.
echo Garment Detail Designer - Chrome GPT Extension
echo =================================================
if not defined CHROME_EXE (
  echo [BLOCKED] Google Chrome was not found.
  pause
  exit /b 1
)
start "" explorer.exe "%~dp0extension"
start "" "%CHROME_EXE%" "chrome://extensions/"
echo.
echo 1. Enable Developer mode.
echo 2. Click Load unpacked.
echo 3. Select this folder:
echo    %~dp0extension
echo 4. Confirm extension version 2.0.0.
echo 5. Pin the extension, then click its icon to open the GPT side panel.
echo.
pause
exit /b 0

:CHECK
if not defined CHROME_EXE if exist "%~1" set "CHROME_EXE=%~1"
exit /b 0
