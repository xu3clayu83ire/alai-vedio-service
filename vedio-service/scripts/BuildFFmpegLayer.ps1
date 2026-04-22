# scripts/BuildFFmpegLayer.ps1
# PowerShell script to download FFmpeg static binary for the Lambda Layer
# 下載 FFmpeg 靜態 Binary 至 Lambda Layer 資料夾
#
# Usage (from vedio-service/ root):
#   .\scripts\BuildFFmpegLayer.ps1
#
# Requirements: curl or Invoke-WebRequest (built-in PowerShell)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$LayerBinDir = Join-Path $PSScriptRoot '..\layers\ffmpeg\bin'
$TmpArchive  = Join-Path $env:TEMP 'ffmpeg-static.tar.xz'
$FfmpegUrl   = 'https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz'

Write-Host '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━' -ForegroundColor Cyan
Write-Host '  FFmpeg Lambda Layer — Build Script (PowerShell)'        -ForegroundColor Cyan
Write-Host '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━' -ForegroundColor Cyan

# ── 1. Create output directory ────────────────────────────────────────────────
if (-not (Test-Path $LayerBinDir)) {
    New-Item -ItemType Directory -Path $LayerBinDir -Force | Out-Null
    Write-Host "Created: $LayerBinDir"
}

# ── 2. Download the archive ───────────────────────────────────────────────────
Write-Host "`nDownloading FFmpeg static binary (amd64)..."
Write-Host "Source: $FfmpegUrl"

Invoke-WebRequest -Uri $FfmpegUrl -OutFile $TmpArchive -UseBasicParsing
Write-Host "Downloaded to: $TmpArchive"

# ── 3. Extract ffmpeg binary ──────────────────────────────────────────────────
# .tar.xz requires 7-Zip or tar (available on Windows 10 1803+ / Windows Server 2019+)
# .tar.xz 需要 7-Zip 或 tar（Windows 10 1803+ / Windows Server 2019+ 內建）
Write-Host "`nExtracting ffmpeg binary..."

$FfmpegDest = Join-Path $LayerBinDir 'ffmpeg'

# Use built-in tar (Windows 10+)
# 使用 Windows 內建 tar（Windows 10+）
$ExtractDir = Join-Path $env:TEMP 'ffmpeg-extract'
if (Test-Path $ExtractDir) { Remove-Item $ExtractDir -Recurse -Force }
New-Item -ItemType Directory -Path $ExtractDir -Force | Out-Null

tar -xf $TmpArchive -C $ExtractDir 2>&1 | Out-Null

# Find the ffmpeg binary inside the extracted folder
# 在解壓資料夾中找到 ffmpeg binary
$ExtractedBinary = Get-ChildItem -Path $ExtractDir -Filter 'ffmpeg' -Recurse |
    Where-Object { -not $_.PSIsContainer } |
    Select-Object -First 1

if (-not $ExtractedBinary) {
    Write-Error 'ERROR: ffmpeg binary not found in archive. Verify the download URL.'
}

Copy-Item -Path $ExtractedBinary.FullName -Destination $FfmpegDest -Force
Write-Host "Extracted to: $FfmpegDest"

# ── 4. Verify ─────────────────────────────────────────────────────────────────
if (Test-Path $FfmpegDest) {
    $Size = (Get-Item $FfmpegDest).Length
    Write-Host "`n✅  FFmpeg binary ready: $FfmpegDest ($([math]::Round($Size/1MB, 1)) MB)" -ForegroundColor Green
} else {
    Write-Error 'ERROR: ffmpeg binary not found after extraction.'
}

# ── 5. Cleanup ────────────────────────────────────────────────────────────────
Remove-Item $TmpArchive -Force -ErrorAction SilentlyContinue
Remove-Item $ExtractDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "`nLayer directory contents:"
Get-ChildItem -Path (Join-Path $PSScriptRoot '..\layers\ffmpeg') -Recurse |
    Select-Object FullName, Length

Write-Host "`nNext step: npm test  then  npx cdk deploy --all" -ForegroundColor Yellow
