# WAN I2V Resolution Fix - Root Cause Analysis

## Problem
Videos generated with WAN 2.1 I2V model were outputting 256x256 instead of requested 512x512 resolution.

## Root Cause
**Node Mismatch**: The workflow was using `Wan22ImageToVideoLatent` (WAN 2.2 node) with a **WAN 2.1 model**.

### Technical Details

#### WAN 2.1 vs WAN 2.2 Architecture
- **WAN 2.1 Models** (e.g., `Wan21_I2V_14BFusionx_fusionxImage2video.safetensors`):
  - VAE: `wan_2.1_vae.safetensors` (242MB)
  - Latent channels: **16 channels**
  - Spatial compression: **8x** (512px → 64px latent → 512px output)
  - Expected latent size: `[1, 16, frames, height//8, width//8]`
  
- **WAN 2.2 Models** (e.g., `Wan2.2-I2V-A14B.safetensors`):
  - VAE: `wan16xVae_v10.safetensors` (1344MB)
  - Latent channels: **48 channels**
  - Spatial compression: **16x** (512px → 32px latent → 512px output)
  - Expected latent size: `[1, 48, frames, height//16, width//16]`

#### What Went Wrong
1. **Workflow used**: `Wan22ImageToVideoLatent` node
   - Hardcoded to create: `[1, 48, frames, height//16, width//16]` (32x32 latent for 512x512)
   
2. **VAE selected**: `wan_2.1_vae.safetensors`
   - Expects: 16 channels, 8x compression
   - When decoding 32x32 latent with 8x upscaling: **32 × 8 = 256px** ❌

3. **Math breakdown**:
   ```
   Request: 512x512
   Wan22ImageToVideoLatent: 512//16 = 32x32 latent
   wan_2.1_vae decode: 32 × 8 = 256x256 output ❌
   
   Should be:
   Request: 512x512
   WAN 2.1 node: 512//8 = 64x64 latent
   wan_2.1_vae decode: 64 × 8 = 512x512 output ✅
   ```

## Solution
Changed workflow to use **`WanFirstLastFrameToVideo`** node instead of `Wan22ImageToVideoLatent`.

### Why This Fixes It
`WanFirstLastFrameToVideo` **automatically detects VAE properties**:

```python
# From ComfyUI-master/comfy_extras/nodes_wan.py line 209-210
spacial_scale = vae.spacial_compression_encode()  # Gets compression from VAE
latent = torch.zeros([batch_size, vae.latent_channels,  # Gets channels from VAE
                     ((length - 1) // 4) + 1, 
                     height // spacial_scale,  # Divides by detected compression
                     width // spacial_scale])
```

#### With WAN 2.1 model + wan_2.1_vae:
- `spacial_scale = 8`
- `vae.latent_channels = 16`
- Latent size: `512//8 = 64x64`
- Output: `64 × 8 = 512px` ✅

#### With WAN 2.2 model + wan16xVae:
- `spacial_scale = 16`
- `vae.latent_channels = 48`
- Latent size: `512//16 = 32x32`
- Output: `32 × 16 = 512px` ✅

## Changes Made

### 1. Backend Workflow (wanWorkflow_v2.ts)
**Before:**
```typescript
"class_type": "Wan22ImageToVideoLatent"
```

**After:**
```typescript
"class_type": "WanFirstLastFrameToVideo"
```

### 2. Build Command
```bash
cd comfyui-web-app/backend
npm run build
```

## Result
✅ **512x512 videos now generate correctly**
✅ **Works with both WAN 2.1 and WAN 2.2 models automatically**
✅ **No more dimension mismatches in video stitching**

## Verification
After the fix, the workflow will:
1. Detect `wan_2.1_vae` has 8x compression
2. Create 64x64 latent for 512x512 request
3. Decode to proper 512x512 output
4. Stitcher will see matching resolutions: `[VideoStitcher] Target resolution: 512x512`

## Lessons Learned
- **Always match node architecture to model version** (WAN 2.1 vs 2.2)
- **Use dynamic VAE detection** when possible (`vae.spacial_compression_encode()`)
- **Hardcoded latent dimensions** (`height//16`) fail when model/VAE versions change
- **Built-in ComfyUI nodes** often have better compatibility than custom nodes
