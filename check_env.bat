@echo off
setlocal EnableExtensions
set "FAILED=0"
set "CHROME_FOUND=0"
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo [FAIL] Windows PowerShell not found.
  set "FAILED=1"
) else (
  echo [OK] Windows PowerShell found.
)
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if "%CHROME_FOUND%"=="1" (
  echo [OK] Google Chrome found.
) else (
  echo [FAIL] Google Chrome was not found.
  set "FAILED=1"
)
if "%FAILED%"=="1" (
  echo [BLOCKED] Environment check failed.
  if /I not "%~1"=="--no-pause" pause
  exit /b 1
)
echo [DONE] Chrome portable runtime is ready.
if /I not "%~1"=="--no-pause" pause
