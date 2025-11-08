# Quick Troubleshooting Guide - Hybrid I2V Workflow

## Error: "Missing I2V nodes for WAN sequential processing"

### Symptoms
```
❌ CRITICAL: Missing I2V nodes for WAN: WanImageToVideo, VaceExt4fLatentPatcher
📦 Install ComfyUI_ExtraModels: https://github.com/city96/ComfyUI_ExtraModels
```

### Solution
1. Install ComfyUI_ExtraModels:
   ```bash
   cd C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\custom_nodes
   git clone https://github.com/city96/ComfyUI_ExtraModels.git
   ```

2. Restart ComfyUI:
   - Close all ComfyUI processes
   - Start ComfyUI fresh

3. Restart backend:
   - Stop the backend server (Ctrl+C)
   - Start it again: `npm start`

4. Verify installation:
   - Open ComfyUI
   - Right-click → Add Node → Search for "WanImageToVideo"
   - If found, installation successful!

---

## Error: "HYBRID MODE FAILED: Missing latent from previous chunk"

### Symptoms
```
❌ HYBRID MODE FAILED: No latent saved from chunk 1!
   chunkLatents.length = 0
   Expected: At least 1 latent files
```

### Causes
- SaveLatent node not working
- Latent file not being saved to correct location
- Permissions issue preventing file write

### Solution
1. Check ComfyUI output directory:
   ```
   C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\output\latents\
   ```

2. Verify SaveLatent node in workflow:
   - Look for node 91 in workflow logs
   - Should be connected directly to KSampler output

3. Check write permissions:
   ```powershell
   # Check if directory exists and is writable
   Test-Path "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\output\latents\"
   ```

---

## Error: "HYBRID MODE FAILED: Missing I2V frame from previous chunk"

### Symptoms
```
❌ HYBRID MODE FAILED: No I2V frame extracted from chunk 1!
   lastFrameImage = undefined
   Expected: PNG filename in ComfyUI input directory
```

### Causes
- FFmpeg not available
- Frame extraction failed
- Video file not found

### Solution
1. Verify FFmpeg is installed:
   ```powershell
   ffmpeg -version
   ```
   If not found, install: https://ffmpeg.org/download.html

2. Check video output exists:
   ```
   C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\output\video\
   ```

3. Check input directory permissions:
   ```
   C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\input\
   ```

---

## Error: "Missing ComfyUI node: WanImageToVideo"

### Symptoms
```
Missing ComfyUI node: WanImageToVideo (node 106)
❌ CRITICAL: I2V nodes missing! Sequential/hybrid workflow requires these nodes.
```

### Solution
Same as first error - install ComfyUI_ExtraModels

---

## I2V Not Being Used (Silent Fallback to T2V)

### Symptoms
- No I2V logs in console
- All chunks use same prompt
- No "HYBRID MODE ACTIVATED" messages

### Check
1. Look for these logs:
   ```
   [Sequential] ✅ HYBRID MODE ACTIVATED for chunk 2
   [WAN] 🎨 CREATING I2V NODES
   ```

2. If NOT present, check:
   - Is `enable_sequential_processing` enabled?
   - Is `frames` > `maxFramesPerChunk` (120)?
   - Are I2V nodes installed? (see first error)

### Force Hybrid Mode
Set in request:
```json
{
  "enable_sequential_processing": true,
  "max_frames_per_chunk": 32,
  "frames": 64
}
```
This forces 2 chunks (32+32), triggering I2V on chunk 2.

---

## LoadImage Error: "Image not found"

### Symptoms
```
Error in node 100 (LoadImage): Image file not found: "C:\path\to\frame.png"
```

### Cause
LoadImage expects **filename only**, not full path

### Solution
File MUST be in `ComfyUI-master/input/` directory

Backend automatically copies file there, but if it fails:
```powershell
# Manually copy frame
copy "C:\path\to\last_frame_123456.png" "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\input\"
```

---

## Debug Checklist

Before starting generation, verify:

- [ ] ComfyUI_ExtraModels installed
- [ ] ComfyUI restarted after installation
- [ ] Backend restarted after installation
- [ ] WanImageToVideo node available in ComfyUI
- [ ] VaceExt4fLatentPatcher node available in ComfyUI
- [ ] FFmpeg installed and in PATH
- [ ] ComfyUI output directory writable
- [ ] ComfyUI input directory writable
- [ ] Sequential processing enabled
- [ ] Frame count > max_frames_per_chunk

---

## Quick Test

Test hybrid mode with minimal generation:

```json
{
  "model": "wan2.2_14b_t2v.safetensors",
  "prompt": "A cat playing with a ball",
  "width": 640,
  "height": 640,
  "frames": 64,
  "fps": 16,
  "steps": 20,
  "cfg_scale": 1.3,
  "enable_sequential_processing": true,
  "max_frames_per_chunk": 32
}
```

Expected output:
```
[Sequential] ⚠️ CALCULATED 2 CHUNKS
[Sequential]   Chunk 1: frames 0-32 (32 frames)
[Sequential]   Chunk 2: frames 24-64 (40 frames)
[Sequential] ✅ HYBRID MODE ACTIVATED for chunk 2
[WAN] 🎨 CREATING I2V NODES
[WAN]   ✅ Node 100: LoadImage created
[WAN]   ✅ Node 106: WanImageToVideo created
```

If you see this, hybrid mode is working! ✅
