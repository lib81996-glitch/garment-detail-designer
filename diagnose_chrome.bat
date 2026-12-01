@echo off
setlocal EnableExtensions
set "URL=http://127.0.0.1:8765/"
set "STATE_DIR=%LocalAppData%\GarmentDetailDesignerPortable"
set "SERVER_LOG=%STATE_DIR%\portable-server.log"
echo ===== Garment Designer Chrome Diagnostics =====
where powershell.exe
where chrome.exe
echo.
echo ===== HTTP check =====
powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -TimeoutSec 3; Write-Host ('HTTP ' + $r.StatusCode) } catch { Write-Host $_.Exception.Message; exit 1 }"
echo.
echo ===== Port 8765 =====
netstat -ano | findstr ":8765"
echo.
if exist "%SERVER_LOG%" (
  echo ===== Last server log lines =====
  powershell.exe -NoProfile -Command "Get-Content -LiteralPath '%SERVER_LOG%' -Tail 40"
) else (
  echo Server log not found: %SERVER_LOG%
)
echo ===============================================
pause
