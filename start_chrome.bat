@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "ROOT=%~dp0."
set "URL=http://127.0.0.1:8765/"
set "STATE_DIR=%LocalAppData%\GarmentDetailDesignerPortable"
set "SERVER_LOG=%STATE_DIR%\portable-server.log"
set "CHROME_EXE="

call :CHECK_BROWSER "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
call :CHECK_BROWSER "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
call :CHECK_BROWSER "%LocalAppData%\Google\Chrome\Application\chrome.exe"

if not defined CHROME_EXE (
  echo [BLOCKED] Google Chrome was not found.
  echo [ACTION] Install Google Chrome, then run this file again.
  pause
  exit /b 1
)

where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo [BLOCKED] Windows PowerShell was not found.
  pause
  exit /b 1
)

call :IS_READY
if not errorlevel 1 goto OPEN_BROWSER

echo [INFO] Starting the local server...
start "Garment Designer Portable Server" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0portable_server.ps1" -Port 8765 -Root "%ROOT%"

for /L %%I in (1,1,20) do (
  call :IS_READY
  if not errorlevel 1 goto OPEN_BROWSER
  timeout /t 1 /nobreak >nul
)

echo.
echo [BLOCKED] The local server did not start on 127.0.0.1:8765.
echo [ACTION] Run diagnose_chrome.bat and send the displayed result.
if exist "%SERVER_LOG%" powershell.exe -NoProfile -Command "Get-Content -LiteralPath '%SERVER_LOG%' -Tail 30"
pause
exit /b 1

:OPEN_BROWSER
echo [READY] Local server: %URL%
start "" "%CHROME_EXE%" --proxy-bypass-list="127.0.0.1;localhost" "%URL%"
exit /b 0

:IS_READY
powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -TimeoutSec 1; if ($r.StatusCode -eq 200 -and $r.Content -match 'id=.newTaskTemplateSelect.') { exit 0 } } catch {}; exit 1" >nul 2>nul
exit /b %errorlevel%

:CHECK_BROWSER
if not defined CHROME_EXE if exist "%~1" set "CHROME_EXE=%~1"
exit /b 0
