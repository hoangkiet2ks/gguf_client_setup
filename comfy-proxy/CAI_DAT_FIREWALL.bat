@echo off
title Cai dat Firewall - chan cong AI tu mang ngoai
rem Chan ket noi tu may khac vao cong 3000 (proxy), 5174 (Vite), 8188 (ComfyUI).
rem Truy cap tren chinh PC va qua Tailscale Serve van hoat dong binh thuong.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (-not (Get-NetFirewallRule -DisplayName 'Block AI ports' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName 'Block AI ports' -Direction Inbound -Protocol TCP -LocalPort 3000,5174,8188 -Action Block -Profile Any | Out-Null; Write-Host 'Da tao luat Firewall moi.' -ForegroundColor Green } else { Write-Host 'Luat Firewall da ton tai.' -ForegroundColor Yellow }; Get-NetFirewallRule -DisplayName 'Block AI ports' | Format-List DisplayName,Enabled,Direction,Action,Profile; Get-NetFirewallRule -DisplayName 'Block AI ports' | Get-NetFirewallPortFilter | Format-List Protocol,LocalPort"
echo.
pause
