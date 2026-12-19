Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Chay app hang ngay: ComfyUI + backend (phuc vu luon giao dien da build) + Tailscale Serve.
# Khong dung Vite dev server. Giao dien chi build lai khi fe/src co thay doi.
# Script nay KHONG sua hay xoa gi trong thu muc ComfyUI_windows_portable; chi khoi dong no.

$projectRoot = Split-Path -Parent $PSCommandPath
$comfyRoot = if ($env:COMFYUI_PORTABLE_ROOT) { $env:COMFYUI_PORTABLE_ROOT } else { 'H:\AI_Backup\ComfyUI_windows_portable' }
if ($env:IMAGEGEN_21_ROOT) {
  $comfyRoot = Split-Path -Parent $env:IMAGEGEN_21_ROOT
}
$comfyReadyUrl = 'http://127.0.0.1:8188/system_stats'
$frontendRoot = Join-Path $projectRoot 'fe'
$distIndex = Join-Path $frontendRoot 'dist\index.html'

$logDir = Join-Path $projectRoot 'data\launcher'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
function Start-ServiceProcess($name, $exe, $arguments, $dir, $url, $seconds) {
  $errFile = Join-Path $logDir "$name.err.log"
  $outFile = Join-Path $logDir "$name.out.log"
  $proc = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardError $errFile -RedirectStandardOutput $outFile
  Write-Host "      $name PID $($proc.Id) | $errFile"
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline -and !$proc.HasExited) {
    Start-Sleep -Milliseconds 800
    try { Invoke-RestMethod $url -TimeoutSec 2 | Out-Null } catch { continue }
    if (!$proc.HasExited) { return }
  }
  Get-Content $outFile,$errFile -Tail 12
  throw "$name khong san sang. Xem $errFile"
}
$comfyPython = Join-Path $comfyRoot 'python_embeded\python.exe'
Write-Host "ComfyUI: $comfyRoot" -ForegroundColor Cyan
# 1. ComfyUI
$comfyListener = Get-NetTCPConnection -State Listen -LocalPort 8188 -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $comfyListener) {

  if (-not (Test-Path -LiteralPath $comfyPython)) {
    throw "Khong tim thay ComfyUI tai $comfyRoot."
  }
  # Chay ComfyUI truc tiep voi tham so rieng cua app (KHONG sua run_nvidia_gpu.bat).
  # Mac dinh tat pinned memory (giu 13 GB RAM va gay loi 'access violation' cua ComfyUI-GGUF)
  # khi nha model khoi GPU de nap VAE tren card 6 GB). GIU dynamic VRAM: tat no lam model nap het vao RAM. Doi bang dong COMFYUI_ARGS trong .env.
  $comfyArgs = '--windows-standalone-build --normalvram --fp8_e4m3fn-text-enc --fp8_e4m3fn-unet --disable-pinned-memory'
  $envFile = Join-Path $projectRoot '.env'
  if (Test-Path -LiteralPath $envFile) {
    $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^\s*COMFYUI_ARGS\s*=' } | Select-Object -Last 1
    if ($line) { $comfyArgs = ($line -replace '^\s*COMFYUI_ARGS\s*=\s*', '').Trim().Trim('"') }
  }
  if ($env:IMAGEGEN_21_ROOT) {
    $comfyArgs = '--listen 127.0.0.1 --port 8188 --disable-pinned-memory --input-directory H:\AI_Backup\ComfyUI_windows_portable\ComfyUI\input --output-directory H:\AI_Backup\ComfyUI_windows_portable\ComfyUI\output'
  }
  if ($env:IMAGEGEN_21_ROOT) {
    $paths = Join-Path $projectRoot 'be\comfy\paths.yaml'
    $comfyArgs += ' --extra-model-paths-config "' + $paths + '"'
  }
  Write-Host "      Tham so ComfyUI: $comfyArgs" -ForegroundColor DarkGray
  Write-Host '[1/4] Dang khoi dong ComfyUI...' -ForegroundColor Cyan
  Start-ServiceProcess 'ComfyUI' $comfyPython ("-s ComfyUI\main.py " + $comfyArgs) $comfyRoot $comfyReadyUrl 180
}
$engine = Get-NetTCPConnection -State Listen -LocalPort 8188 | Select-Object -First 1
$stats = Invoke-RestMethod $comfyReadyUrl -TimeoutSec 5
if ((Get-Process -Id $engine.OwningProcess).Path -ne $comfyPython) {
  throw 'Cong 8188 dang chay ban khac. Khi het tac vu, chay TAT_TOAN_BO_AI.bat roi mo lai dung ban.'
}
if ($env:IMAGEGEN_21_ROOT -and $stats.system.comfyui_version -ne '0.39.0') { throw 'Can ComfyUI 0.39.0.' }
Write-Host "[1/4] ComfyUI $($stats.system.comfyui_version) | PID $($engine.OwningProcess) | http://127.0.0.1:8188" -ForegroundColor Green
# 1b. Thu vien: chi chay npm install khi package.json moi hon lan cai dat gan nhat
function Update-Dependencies([string]$dir, [string]$label) {
  $package = Join-Path $dir 'package.json'
  $marker = Join-Path $dir 'node_modules\.package-lock.json'
  if ((Test-Path -LiteralPath $marker) -and ((Get-Item -LiteralPath $package).LastWriteTimeUtc -le (Get-Item -LiteralPath $marker).LastWriteTimeUtc)) { return }
  Write-Host "      Cap nhat thu vien $label (npm install)..." -ForegroundColor Cyan
  Push-Location $dir
  try {
    & npm.cmd install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install cho $label that bai. Xem loi o tren." }
  } finally { Pop-Location }
}
Update-Dependencies (Join-Path $projectRoot 'be') 'backend'
Update-Dependencies $frontendRoot 'giao dien'

# 2. Giao dien: chi build khi ma nguon moi hon ban build
$needBuild = -not (Test-Path -LiteralPath $distIndex)
if (-not $needBuild) {
  $builtAt = (Get-Item -LiteralPath $distIndex).LastWriteTimeUtc
  $sources = @(Get-ChildItem -LiteralPath (Join-Path $frontendRoot 'src') -Recurse -File) +
    @(Get-Item -LiteralPath (Join-Path $frontendRoot 'index.html'), (Join-Path $frontendRoot 'vite.config.js'), (Join-Path $frontendRoot 'package.json'))
  $needBuild = [bool]($sources | Where-Object { $_.LastWriteTimeUtc -gt $builtAt } | Select-Object -First 1)
}
if ($needBuild) {
  Write-Host '[2/4] Giao dien co thay doi, dang build lai (khoang 10-30 giay)...' -ForegroundColor Cyan
  Push-Location $frontendRoot
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Build giao dien that bai. Xem loi o tren.' }
  } finally { Pop-Location }
} else {
  Write-Host '[2/4] Giao dien khong doi, dung ban build san.' -ForegroundColor Green
}

$tailscaleExe = $null
$tailscale = Get-Command tailscale.exe -ErrorAction SilentlyContinue
if ($tailscale) { $tailscaleExe = $tailscale.Source }
elseif (Test-Path -LiteralPath 'H:\Tailscale\tailscale.exe') { $tailscaleExe = 'H:\Tailscale\tailscale.exe' }

$publicUrl = $null
if ($tailscaleExe) {
  try {
    $status = & $tailscaleExe status --json | ConvertFrom-Json
    if ($status.BackendState -eq 'Running' -and $status.Self.DNSName) {
      $publicUrl = "https://$($status.Self.DNSName.TrimEnd('.'))"
    }
  } catch {}
}

$web = 'http://localhost:5174'
$backend = Get-NetTCPConnection -State Listen -LocalPort 5174 -ErrorAction SilentlyContinue | Select-Object -First 1
if (!$backend) {
  Write-Host '[3/4] Dang khoi dong backend...' -ForegroundColor Cyan
  $env:BIND_HOST = '127.0.0.1'
  if ($publicUrl) { $env:ALLOWED_ORIGINS = (@($env:ALLOWED_ORIGINS, $publicUrl) | Where-Object { $_ }) -join ',' }
  Start-ServiceProcess 'Backend' 'node.exe' ('"' + (Join-Path $projectRoot 'be\server.js') + '"') $projectRoot 'http://127.0.0.1:5174/health' 25
  $backend = Get-NetTCPConnection -State Listen -LocalPort 5174 | Select-Object -First 1
}
$node = Get-CimInstance Win32_Process -Filter "ProcessId=$($backend.OwningProcess)"
if ($node.Name -ne 'node.exe' -or ([string]$node.CommandLine).Trim() -notmatch ([regex]::Escape((Join-Path $projectRoot 'be\server.js')) + '"?$')) {
  throw 'Cong 5174 dang ban hoac dung launcher cu. Kiem tra truoc khi tat backend cu.'
}
$page = Invoke-WebRequest 'http://127.0.0.1:5174/' -UseBasicParsing -TimeoutSec 5
if ($page.Content.Trim() -ne (Get-Content $distIndex -Raw -Encoding UTF8).Trim()) { throw 'Giao dien tren cong 5174 khong khop ban build.' }
Push-Location $projectRoot
try {
  & node.exe be/check-launch.js
  if ($LASTEXITCODE -ne 0) { throw 'Kiem tra model that bai.' }
} finally { Pop-Location }
Write-Host "[3/4] ImageGen | PID $($node.ProcessId) | $web" -ForegroundColor Green
if ($publicUrl) {
  & $tailscaleExe serve --bg http://127.0.0.1:5174 | Out-Null
  if ($LASTEXITCODE -ne 0) { $publicUrl = $null }
}
if ($publicUrl) {
  Write-Host "[4/4] Tailscale Serve: $publicUrl" -ForegroundColor Green
} else {
  Write-Host '[4/4] Tailscale chua san sang. Dung dia chi tren PC.' -ForegroundColor Yellow
}
if ($env:IMAGEGEN_HEADLESS) { exit 0 }
Start-Process $web
do {
  Write-Host '1: Mo ImageGen | 2: Mo ComfyUI | 3: Xem log | Enter: Dong bang dieu khien, giu server chay'
  $choice = Read-Host 'Chon'
  switch ($choice) {
    '1' { Start-Process $web }
    '2' { Start-Process 'http://127.0.0.1:8188/' }
    '3' { Get-Content "$logDir\Backend.out.log","$logDir\Backend.err.log","$logDir\ComfyUI.err.log" -Tail 15 }
  }
} while ($choice)
