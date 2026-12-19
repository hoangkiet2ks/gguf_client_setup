@echo off
chcp 65001 >nul
title AI Photo Editor Launcher

echo.
echo  ========================================
echo    AI Photo Editor - Starting Up
echo  ========================================
echo.

echo [1/2] Starting ComfyUI (AI engine)...
start "ComfyUI_AI" cmd /c "cd /d H:\AI_Backup\ComfyUI_windows_portable && run_nvidia_gpu.bat"

echo      Waiting for ComfyUI to be ready...
set attempts=0
:wait_comfy
timeout /t 3 /nobreak >nul
curl -s http://127.0.0.1:8188/system_stats >nul 2>&1
if %errorlevel% neq 0 (
    set /a attempts+=1
    if %attempts% geq 20 (
        echo      WARNING: ComfyUI may not have started. Continuing anyway...
    ) else (
        goto wait_comfy
    )
) else (
    echo      ComfyUI ready!
)

echo [2/2] Starting Proxy Server...
start "Proxy_Server" cmd /c "cd /d H:\AI_Backup\SeverAi\comfy-proxy && node be\server.js"

echo.
echo  ========================================
echo    All services started!
echo    - ComfyUI: http://127.0.0.1:8188
echo    - Proxy:   http://localhost:5174
echo  ========================================
echo.
echo  Press any key to close this window.
echo  (Services will keep running in background)
pause >nul
