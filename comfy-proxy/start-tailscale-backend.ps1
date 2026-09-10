Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSCommandPath
$comfyRoot = 'H:\AI_Backup\ComfyUI_windows_portable'
$comfyReadyUrl = 'http://127.0.0.1:8188/system_stats'
$tailscale = Get-Command tailscale.exe -ErrorAction SilentlyContinue
if (-not $tailscale -and (Test-Path -LiteralPath 'H:\Tailscale\tailscale.exe')) {
  $tailscaleExe = 'H:\Tailscale\tailscale.exe'
}
elseif ($tailscale) {
  $tailscaleExe = $tailscale.Source
}
else {
  throw 'Tailscale is not installed. Install it, sign in, then run this file again.'
}

$status = & $tailscaleExe status --json | ConvertFrom-Json
if ($status.BackendState -ne 'Running' -or -not $status.Self.DNSName) {
  throw 'Tailscale is not signed in or ready. Open Tailscale, sign in, then run this file again.'
}

$comfyListener = Get-NetTCPConnection -State Listen -LocalPort 8188 -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $comfyListener) {
  if (-not (Test-Path -LiteralPath (Join-Path $comfyRoot 'run_nvidia_gpu.bat'))) {
    throw "ComfyUI launcher was not found at $comfyRoot."
  }
  Write-Host 'Starting ComfyUI AI engine...' -ForegroundColor Cyan
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'run_nvidia_gpu.bat' -WorkingDirectory $comfyRoot -WindowStyle Hidden

  $ready = $false
  for ($attempt = 1; $attempt -le 60; $attempt++) {
    Start-Sleep -Seconds 3
    try {
      Invoke-WebRequest -Uri $comfyReadyUrl -UseBasicParsing -TimeoutSec 2 | Out-Null
      $ready = $true
      break
    } catch {}
  }
  if (-not $ready) {
    throw 'ComfyUI did not become ready within 3 minutes. Check its startup log or GPU memory.'
  }
  Write-Host 'ComfyUI AI engine is ready.' -ForegroundColor Green
}
else {
  Write-Host 'ComfyUI AI engine is already running.' -ForegroundColor Green
}

$listener = Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $running = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
  if ($running.CommandLine -notmatch 'server\.js') {
    throw "Cong 3000 dang duoc tien trinh khac su dung: $($running.Name). Khong tu dong dung tien trinh nay."
  }
  Stop-Process -Id $listener.OwningProcess -Force
  Start-Sleep -Milliseconds 600
}

$previousBindHost = $env:BIND_HOST
$env:BIND_HOST = '127.0.0.1'
Start-Process -FilePath 'node.exe' -ArgumentList 'server.js' -WorkingDirectory $projectRoot -WindowStyle Hidden
$env:BIND_HOST = $previousBindHost
Start-Sleep -Seconds 2
Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/models' -UseBasicParsing -TimeoutSec 8 | Out-Null

& $tailscaleExe serve --bg http://127.0.0.1:3000

$url = "https://$($status.Self.DNSName.TrimEnd('.'))"
Write-Host ''
Write-Host 'May AI rieng tu da san sang.' -ForegroundColor Green
Write-Host "URL de nhap vao app: $url" -ForegroundColor Cyan
Write-Host 'Tren dien thoai: cai Tailscale, dang nhap cung tai khoan, mo app va chon Ket noi may AI.' -ForegroundColor Yellow
