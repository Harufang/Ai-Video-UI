# WAN 2.2 Resolution Bug Fix

## Problem Summary

Videos are being generated at **256x256** resolution instead of the requested **512x512** resolution, causing:
1. ✗ Poor quality output
2. ✗ Stitching failures due to resolution mismatch between chunks

## Root Cause Analysis

The issue is in the `Wan22ImageToVideoLatent` custom node located at:
`ComfyUI-master/custom_nodes/ComfyUI--Wan22FirstLastFrameToVideoLatent/nodes_wan.py`

### The Bug (Line 51-53)

```python
latent = torch.zeros(
    [1, 16, ((length - 1) // 4) + 1, height // 8, width // 8],  ❌ WRONG!
    device=comfy.model_management.intermediate_device()
)
```

### Why It's Wrong

The WAN VAE uses **16x spatial compression**, not 8x:
- WAN VAE: 48 channels, 16x spatial compression
- Standard VAE: 4 channels, 8x spatial compression

### The Math

**Current (WRONG):**
- Input: 512x512
- Latent size: 512/8 = 64x64
- Model processes: 64x64
- Output after 4x internal downsampling: 64/4 = **16x16** in latent space
- Final output: 16 * 16 = **256x256** ❌

**Correct:**
- Input: 512x512
- Latent size: 512/16 = **32x32**
- Model processes: 32x32
- Output: 32 * 16 = **512x512** ✅

## The Fix

Replace `height // 8, width // 8` with `height // 16, width // 16`:

```python
# FILE: ComfyUI-master/custom_nodes/ComfyUI--Wan22FirstLastFrameToVideoLatent/nodes_wan.py
# LINE 51-53

# OLD (WRONG):
latent = torch.zeros(
    [1, 16, ((length - 1) // 4) + 1, height // 8, width // 8],
    device=comfy.model_management.intermediate_device()
)

# NEW (CORRECT):
latent = torch.zeros(
    [1, 16, ((length - 1) // 4) + 1, height // 16, width // 16],  ✅ FIXED!
    device=comfy.model_management.intermediate_device()
)
```

## Additional Fixes Required

The same bug exists in other methods in the same file:

### 1. `Wan22FirstLastFrameToVideoLatent` class (Legacy, Line ~119)

```python
# LINE ~119
latent = torch.zeros([1, 16, ((length - 1) // 4) + 1, height // 16, width // 16], ...)  # Change // 8 to // 16
```

### 2. `Wan22FirstLastFrameToVideoLatentTiledVAE` class (Line ~170)

```python
# LINE ~170
latent = torch.zeros([1, 16, ((length - 1) // 4) + 1, height // 16, width // 16], ...)  # Change // 8 to // 16
```

### 3. Mask creation in TiledVAE (Line ~180)

```python
# LINE ~180
mask = torch.ones([latent.shape[0], 1, ((length - 1) // 4) + 1, height // 16, width // 16], ...)  # Change // 8 to // 16
```

## Verification Steps

After applying the fix:

1. **Check logs** for correct latent sizes:
   ```
   [WAN-V2] Resolution: 512x512 (88 frames)
   [WAN-V2] Latent: 32x32 → VAE 16x → 512x512  ✅ Should be 32x32, not 64x64
   ```

2. **Check video output**:
   ```bash
   ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 output.mp4
   ```
   Should return: `512x512` (not `256x256`)

3. **Check stitcher logs**:
   ```
   [VideoStitcher] Target resolution: 512x512  ✅ Should match request
   [VideoStitcher] ✅ All chunks have matching resolution
   ```

## Impact

- ✅ Videos will be generated at correct resolution
- ✅ Stitching will work properly (no resolution mismatch)
- ✅ Quality will improve significantly
- ✅ All chunks will have consistent dimensions

## Files to Modify

1. `ComfyUI-master/custom_nodes/ComfyUI--Wan22FirstLastFrameToVideoLatent/nodes_wan.py`
   - Line 51: Change `height // 8, width // 8` to `height // 16, width // 16`
   - Line 119: Same change
   - Line 170: Same change
   - Line 180: Same change (in mask creation)

## Testing

After applying the fix, generate a test video with:
- Resolution: 512x512
- Frames: 88
- Model: Any WAN 2.1/2.2 model

Expected output:
```
[WAN-V2] Latent: 32x32 → VAE 16x → 512x512
[VideoStitcher] Target resolution: 512x512
```

Actual video file should be 512x512 pixels.
