@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"

call "%~dp0check_env.bat" --no-pause
if errorlevel 1 goto fail

call :find_python
if errorlevel 1 goto fail

echo [TEST] Python tests
"%PY_EXE%" %PY_ARGS% -W error::ResourceWarning -m unittest discover -s tests -p "test_*.py" -v
if errorlevel 1 goto fail

echo [DONE] All tests passed
echo.
pause
exit /b 0

:find_python
where py.exe >nul 2>nul
if not errorlevel 1 goto found_py
where python.exe >nul 2>nul
if not errorlevel 1 goto found_python
exit /b 1

:found_py
set "PY_EXE=py.exe"
set "PY_ARGS=-3"
exit /b 0

:found_python
set "PY_EXE=python.exe"
set "PY_ARGS="
exit /b 0

:fail
echo [ERROR] Tests failed.
echo [LOG] %TEMP%\garment_detail_designer.log
echo.
pause
exit /b 1
