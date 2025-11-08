# Download correct HunyuanVideo models for Kijai's wrapper
# Source: https://huggingface.co/Kijai/HunyuanVideo_comfy

$ErrorActionPreference = "Stop"

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "HUNYUANVIDEO MODEL DOWNLOADER" -ForegroundColor Yellow
Write-Host "========================================`n" -ForegroundColor Cyan

$modelDir = "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\models"
$unetDir = Join-Path $modelDir "unet"
$vaeDir = Join-Path $modelDir "vae"

# Ensure directories exist
if (!(Test-Path $unetDir)) { New-Item -ItemType Directory -Path $unetDir -Force | Out-Null }
if (!(Test-Path $vaeDir)) { New-Item -ItemType Directory -Path $vaeDir -Force | Out-Null }

# Base URL
$baseUrl = "https://huggingface.co/Kijai/HunyuanVideo_comfy/resolve/main"

Write-Host "Available TRANSFORMER models (choose one):`n" -ForegroundColor Yellow
Write-Host "  1. hunyuan_video_720_cfgdistil_fp8_e4m3fn.safetensors (11.4 GB) - RECOMMENDED for 24GB VRAM" -ForegroundColor Green
Write-Host "  2. hunyuan_video_720_fp8_e4m3fn.safetensors (21.2 GB) - Better quality" -ForegroundColor Cyan
Write-Host "  3. hunyuan_video_720_bf16.safetensors (42.4 GB) - Best quality, needs 48GB+ VRAM" -ForegroundColor White

$choice = Read-Host "`nEnter your choice (1-3)"

$transformerFile = switch ($choice) {
    "1" { "hunyuan_video_720_cfgdistil_fp8_e4m3fn.safetensors" }
    "2" { "hunyuan_video_720_fp8_e4m3fn.safetensors" }
    "3" { "hunyuan_video_720_bf16.safetensors" }
    default { 
        Write-Host "Invalid choice. Using recommended model." -ForegroundColor Yellow
        "hunyuan_video_720_cfgdistil_fp8_e4m3fn.safetensors"
    }
}

$vaeFile = "hunyuan_video_vae_bf16.safetensors"

Write-Host "`nWill download:" -ForegroundColor Cyan
Write-Host "  TRANSFORMER: $transformerFile" -ForegroundColor Green
Write-Host "  VAE: $vaeFile (470 MB)" -ForegroundColor Green

Write-Host "`nStarting downloads...`n" -ForegroundColor Yellow

# Download TRANSFORMER
$transformerUrl = "$baseUrl/$transformerFile"
$transformerPath = Join-Path $unetDir $transformerFile

Write-Host "[1/2] Downloading TRANSFORMER: $transformerFile" -ForegroundColor Cyan
Write-Host "      This may take a while..." -ForegroundColor Yellow

try {
    # Use curl for resume support
    $curlPath = "C:\Windows\System32\curl.exe"
    if (Test-Path $curlPath) {
        & $curlPath -L -C - -o $transformerPath "$transformerUrl"
    } else {
        Invoke-WebRequest -Uri $transformerUrl -OutFile $transformerPath -Resume
    }
    Write-Host "      TRANSFORMER downloaded successfully!" -ForegroundColor Green
} catch {
    Write-Host "      ERROR downloading TRANSFORMER: $_" -ForegroundColor Red
    exit 1
}

# Download VAE
$vaeUrl = "$baseUrl/$vaeFile"
$vaePath = Join-Path $vaeDir $vaeFile

Write-Host "`n[2/2] Downloading VAE: $vaeFile" -ForegroundColor Cyan

try {
    if (Test-Path $curlPath) {
        & $curlPath -L -C - -o $vaePath "$vaeUrl"
    } else {
        Invoke-WebRequest -Uri $vaeUrl -OutFile $vaePath
    }
    Write-Host "      VAE downloaded successfully!" -ForegroundColor Green
} catch {
    Write-Host "      ERROR downloading VAE: $_" -ForegroundColor Red
    exit 1
}

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "DOWNLOAD COMPLETE!" -ForegroundColor Green
Write-Host "========================================`n" -ForegroundColor Cyan

Write-Host "Files downloaded to:" -ForegroundColor Yellow
Write-Host "  $transformerPath" -ForegroundColor White
Write-Host "  $vaePath`n" -ForegroundColor White

Write-Host "Next steps:" -ForegroundColor Cyan
Write-Host "  1. Delete the old incompatible model:" -ForegroundColor Yellow
Write-Host "     Remove-Item '$unetDir\hunyuanVideoSafetensors_comfyDiffusionBF16.safetensors'" -ForegroundColor White
Write-Host "  2. Restart ComfyUI" -ForegroundColor Yellow
Write-Host "  3. Restart the web app" -ForegroundColor Yellow
Write-Host "  4. Select the new model in the UI dropdown`n" -ForegroundColor Yellow

Write-Host "Press any key to exit..." -ForegroundColor Gray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
