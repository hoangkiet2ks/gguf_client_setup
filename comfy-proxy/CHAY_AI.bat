@echo off
setlocal
cd /d "%~dp0"
if not defined IMAGEGEN_21_ROOT title ImageGen - ComfyUI
if /i "%~1"=="--no-browser" set "IMAGEGEN_HEADLESS=1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0chay-ai.ps1"
if not errorlevel 1 exit /b 0
echo Khoi dong that bai. Xem loi phia tren.
if not defined IMAGEGEN_HEADLESS pause
exit /b 1
