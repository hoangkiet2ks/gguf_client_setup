@echo off
setlocal
title ImageGen - Qwen 2.1 Q4_K_M
set "IMAGEGEN_21_ROOT=H:\AI_Backup\ImageGen21\ComfyUI"
call "%~dp0CHAY_AI.bat" %*
exit /b %errorlevel%
