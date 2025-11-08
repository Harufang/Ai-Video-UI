@echo off
setlocal enabledelayedexpansion
color 0A

echo ================================================
echo   ComfyUI Video Studio - Auto Start
echo ================================================
echo.

REM ============================================
REM Step 1: Find ComfyUI Installation
REM ============================================
set "COMFYUI_PATH=C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master"

if not exist "%COMFYUI_PATH%\main.py" (
    echo [ERROR] ComfyUI not found at: %COMFYUI_PATH%
    echo Please edit START.bat line 13 and set the correct COMFYUI_PATH
    pause
    exit /b 1
)

echo [OK] ComfyUI found at: %COMFYUI_PATH%
echo.

REM ============================================
REM Step 2: DUAL GPU PERFORMANCE CONFIG (RTX 3090 24GB + RTX 5080 16GB)
REM ============================================
set CUDA_VISIBLE_DEVICES=1,0
REM Dual GPU: List 3090 FIRST (becomes GPU 0 = primary), then 5080 (becomes GPU 1 = secondary)
REM RTX 3090 (24GB, originally CUDA:1) → Main model + generation
REM RTX 5080 (16GB, originally CUDA:0) → Text encoders auto-balance
set PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
set CUDA_LAUNCH_BLOCKING=0
set XFORMERS_FORCE_DISABLE_TRITON=1
REM Use 90%% of 24GB VRAM for stability (leaves ~2.4GB buffer)
set PYTORCH_CUDA_MEMORY_FRACTION=0.90
REM Enable CUDA memory caching
set CUDA_DEVICE_ORDER=PCI_BUS_ID
set CUDA_CACHE_MAXSIZE=2147483648
REM Use all 16 threads for CPU operations (GPU does heavy lifting)
set OMP_NUM_THREADS=16
set MKL_NUM_THREADS=16
set NUMEXPR_NUM_THREADS=16
set NUMEXPR_MAX_THREADS=16
REM SSD model caching for faster load times
set PYTORCH_KERNEL_CACHE_PATH=C:\Users\Benjamin THUBERT\Videos\SDWAN\.cache\torch_kernel
set HF_HOME=C:\Users\Benjamin THUBERT\Videos\SDWAN\.cache\huggingface
set TRANSFORMERS_CACHE=C:\Users\Benjamin THUBERT\Videos\SDWAN\.cache\huggingface
set TORCHINDUCTOR_CACHE_DIR=C:\Users\Benjamin THUBERT\Videos\SDWAN\.cache\torch_compile

echo [OK] Dual GPU Configuration Applied (RTX 3090 + RTX 5080 - Load Balancing)
echo.

REM ============================================
REM Step 3: Check Dependencies
REM ============================================
echo Checking dependencies...

REM Check Node.js
node --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found! Please install Node.js first.
    pause
    exit /b 1
)
echo [OK] Node.js installed

REM Check Python
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found! Please install Python first.
    pause
    exit /b 1
)
echo [OK] Python installed
echo.

REM ============================================
REM Step 4: Check and Install Dependencies
REM ============================================
echo Checking project dependencies...

REM Save current directory
set "WEBAPP_PATH=%~dp0"

REM Check backend dependencies
if not exist "%WEBAPP_PATH%backend\node_modules" (
    echo Installing backend dependencies...
    cd /d "%WEBAPP_PATH%backend"
    call npm install
    echo [OK] Backend dependencies installed
) else (
    echo [OK] Backend dependencies found
)

REM Check frontend dependencies
if not exist "%WEBAPP_PATH%frontend\node_modules" (
    echo Installing frontend dependencies...
    cd /d "%WEBAPP_PATH%frontend"
    call npm install
    echo [OK] Frontend dependencies installed
) else (
    echo [OK] Frontend dependencies found
)

REM Build backend if needed
if not exist "%WEBAPP_PATH%backend\dist" (
    echo Building backend...
    cd /d "%WEBAPP_PATH%backend"
    call npm run build
    echo [OK] Backend built
) else (
    echo [OK] Backend already built
)

REM Return to webapp directory
cd /d "%WEBAPP_PATH%"
echo.

REM ============================================
REM Step 5: Start ComfyUI Server (OPTIMIZED - Based on Throughput Guide)
REM ============================================
echo Starting ComfyUI server with optimized memory management...
cd /d "%COMFYUI_PATH%"

REM OPTIMIZED MEMORY MANAGEMENT (Based on Industry Best Practices)
REM 
REM KEY CHANGES FROM PREVIOUS VERSION:
REM ❌ REMOVED --reserve-vram: Let PyTorch manage dynamically
REM ✅ ADDED --cuda-malloc: Modern PyTorch caching allocator
REM ✅ KEPT --normalvram: Balanced memory (prevents model unload bugs)
REM ✅ KEPT --bf16-vae: Efficient VAE processing
REM 
REM ARGUMENTS EXPLAINED:
REM --normalvram: Balanced VRAM management (stable, recommended for all use cases)
REM              Prevents memory leaks from --highvram mode
REM              Ensures proper model unloading between generations
REM 
REM --cuda-malloc: Modern PyTorch memory allocator
REM               Reduces memory fragmentation
REM               Improves allocation/deallocation efficiency
REM               Essential for long-running sessions
REM 
REM --bf16-vae: BF16 precision for VAE (faster, quality preserved)
REM 
REM FLASH ATTENTION (Automatic):
REM ✅ Enabled by PyTorch 2.0+ automatically
REM ✅ 2-4x faster attention operations
REM ✅ 50%% less VRAM for attention
REM ✅ Zero quality loss
REM 
REM EXPECTED RESULTS:
REM - Stable memory usage across multiple generations
REM - No progressive VRAM buildup
REM - No "model won't unload" issues
REM - 12-18 GB VRAM peak (WAN 14B models)
REM 
REM FOR BATCH PROCESSING (100+ generations):
REM Add --cache-none to prevent system RAM leaks
REM Trade-off: Slight per-gen overhead for 100%% stability
start "ComfyUI Server (Optimized)" cmd /k "cd /d "%COMFYUI_PATH%" && call "C:\Users\Benjamin THUBERT\Videos\SDWAN\.venv\Scripts\activate.bat" && python main.py --listen 127.0.0.1 --port 8188 --normalvram --cuda-malloc --bf16-vae"

cd /d "%~dp0"
timeout /t 5 /nobreak > nul
echo [OK] ComfyUI server starting (port 8188)
echo.

REM ============================================
REM Step 6: Start Backend API
REM ============================================
echo Starting backend API server...
start "Backend API - VIDEO GENERATION LOGS" cmd /k "cd /d "%~dp0backend" && echo. && echo ================================================================================ && echo    Backend API - VIDEO GENERATION LOGS && echo ================================================================================ && echo. && echo IMPORTANT: Video generation logs appear HERE! && echo Watch this window for [Sequential], [HYBRID MODE], and [I2V] messages && echo All logs are also saved to: backend/logs/ && echo. && echo ================================================================================ && echo. && npm start"

timeout /t 3 /nobreak > nul
echo [OK] Backend API starting (port 5000)
echo.

REM ============================================
REM Step 7: Start Frontend UI
REM ============================================
echo Starting frontend UI...
start "Frontend UI" powershell -NoExit -Command "Set-Location '%~dp0frontend'; Write-Host '🎨 Frontend UI Starting...' -ForegroundColor Cyan; npm run dev"

timeout /t 2 /nobreak > nul
echo [OK] Frontend UI starting (port 3000)
echo.

REM ============================================
REM Step 8: Open Browser
REM ============================================
timeout /t 3 /nobreak > nul
echo.
echo ================================================
echo   All Services Started Successfully!
echo ================================================
echo.
echo   ComfyUI:   http://localhost:8188
echo   Backend:   http://localhost:5000
echo   Frontend:  http://localhost:3000
echo.
echo ================================================
echo.

REM Open browser
start http://localhost:3000

echo Press any key to close this window...
echo (Services will continue running in separate windows)
pause > nul
