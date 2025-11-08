# Download Upscaling Models - PowerShell Script

$modelsPath = "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\models\upscale_models"
Set-Location $modelsPath

Write-Host "=====================================" -ForegroundColor Cyan
Write-Host "Downloading Upscaling Models" -ForegroundColor Cyan
Write-Host "=====================================" -ForegroundColor Cyan
Write-Host ""

function Download-Model {
    param(
        [string]$Url,
        [string]$OutputFile,
        [string]$Description
    )
    
    Write-Host "Downloading: $Description" -ForegroundColor Yellow
    Write-Host "URL: $Url" -ForegroundColor Gray
    
    try {
        Invoke-WebRequest -Uri $Url -OutFile $OutputFile -UseBasicParsing
        Write-Host "Downloaded successfully!" -ForegroundColor Green
        $fileSize = (Get-Item $OutputFile).Length / 1MB
        Write-Host "File size: $([math]::Round($fileSize, 2)) MB" -ForegroundColor Gray
        Write-Host ""
    }
    catch {
        Write-Host "Failed to download" -ForegroundColor Red
        Write-Host ""
    }
}

# Download models
Write-Host "[1/4] HAT_SRx4 - Best for Video" -ForegroundColor Cyan
if (Test-Path "HAT_SRx4.pth") {
    Write-Host "Already exists, skipping" -ForegroundColor Green
} else {
    Download-Model -Url "https://github.com/XPixelGroup/HAT/releases/download/v1.0/HAT_SRx4_ImageNet-pretrain.pth" -OutputFile "HAT_SRx4.pth" -Description "HAT_SRx4"
}

Write-Host "[2/4] 4x-UltraSharp - Extra Sharpness" -ForegroundColor Cyan
if (Test-Path "4x-UltraSharp.pth") {
    Write-Host "Already exists, skipping" -ForegroundColor Green
} else {
    Download-Model -Url "https://objectstorage.us-phoenix-1.oraclecloud.com/n/ax6ygfvpvn5h/b/open-modeldb-files/o/4x-UltraSharp.pth" -OutputFile "4x-UltraSharp.pth" -Description "4x-UltraSharp"
}

Write-Host ""
Write-Host "Manual downloads needed:" -ForegroundColor Yellow
Write-Host "SwinIR: https://github.com/JingyunLiang/SwinIR/releases" -ForegroundColor Gray
Write-Host "DAT: https://github.com/zhengchen1999/DAT/releases" -ForegroundColor Gray
Write-Host ""

Write-Host "Current models:" -ForegroundColor Cyan
Get-ChildItem -Filter "*.pth" | ForEach-Object {
    $sizeMB = [math]::Round($_.Length / 1MB, 2)
    Write-Host "$($_.Name) - ${sizeMB} MB" -ForegroundColor Green
}

Write-Host ""
Write-Host "Done!" -ForegroundColor Cyan
