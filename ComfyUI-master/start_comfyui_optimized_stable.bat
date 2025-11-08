@echo off
REM ========================================
REM ComfyUI Optimized Launch (Single GPU)
REM Based on: Text-to-Video Throughput Optimization Guide
REM RTX 3090 Primary (Most Stable for WAN 14B)
REM ========================================

echo ========================================
echo ComfyUI - Optimized Memory Management
echo ========================================
echo.
echo GPU: RTX 3090 (24GB) - Primary
echo Memory Mode: --normalvram (Stable)
echo Allocator: --cuda-malloc (Modern)
echo.
echo [INFO] Optimized for WAN 2.2 workflows
echo [INFO] Prevents VRAM/RAM memory leaks
echo.

REM Use only RTX 3090 for maximum stability
set CUDA_VISIBLE_DEVICES=1

REM Navigate to ComfyUI directory
cd /d "%~dp0"

REM Launch with optimized arguments
python main.py ^
  --listen 0.0.0.0 ^
  --port 8188 ^
  --normalvram ^
  --cuda-malloc ^
  --use-flash-attention ^
  --bf16-vae ^
  --reserve-vram 2

echo.
echo ========================================
echo ComfyUI stopped
echo ========================================
pause
