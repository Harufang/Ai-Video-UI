@echo off
echo Testing ComfyUI startup...
echo.

cd /d "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master"

echo Activating virtual environment...
call "C:\Users\Benjamin THUBERT\Videos\SDWAN\.venv\Scripts\activate.bat"

echo.
echo Starting ComfyUI...
python main.py --listen 127.0.0.1 --port 8188 --normalvram --cuda-malloc --bf16-vae

pause
