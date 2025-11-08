@echo off
REM ========================================
REM ComfyUI Batch Processing Mode
REM Optimized for Long, Unattended Runs
REM ========================================

echo ========================================
echo ComfyUI - Batch Processing Mode
echo ========================================
echo.
echo Mode: BATCH (Unattended)
echo Cache: DISABLED (--cache-none)
echo Memory: ULTRA-STABLE
echo.
echo [INFO] Optimized for 100+ generation batches
echo [INFO] Slight per-generation overhead for maximum stability
echo [INFO] Prevents cumulative RAM leaks
echo.
echo [IMPORTANT] Ensure pagefile is configured:
echo   - Size: 2x your RAM
echo   - Location: Fast NVMe SSD
echo.

REM Use only RTX 3090 for maximum stability
set CUDA_VISIBLE_DEVICES=1

REM Navigate to ComfyUI directory
cd /d "%~dp0"

REM Launch with batch-optimized arguments
python main.py ^
  --listen 0.0.0.0 ^
  --port 8188 ^
  --normalvram ^
  --cuda-malloc ^
  --cache-none ^
  --use-flash-attention ^
  --bf16-vae ^
  --reserve-vram 2

echo.
echo ========================================
echo Batch processing session ended
echo ========================================
pause
