# Hybrid I2V Workflow Fix

## Problem Summary

The hybrid workflow using latent patching + I2V (Image-to-Video) was not working correctly due to two critical issues:

### Issue 1: Missing Fast-Fail Validation ❌
- The code validated WAN nodes but **did not check for I2V-specific nodes**
- `WanImageToVideo` and `VaceExt4fLatentPatcher` nodes were never validated
- Users would start long generation processes only to have them fail hours later
- No early warning that critical I2V nodes were missing

### Issue 2: I2V Workflow Not Being Used ❌
- The I2V workflow code existed but was **silently failing**
- Even when `image_path` was set correctly, the workflow wouldn't use I2V
- The hybrid mode requires BOTH:
  - `WanImageToVideo` node for I2V conditioning
  - `VaceExt4fLatentPatcher` node for latent carryover
- Without proper validation, the workflow would fall back to T2V silently

## Root Causes

1. **No Pre-Flight Validation**: Node availability wasn't checked before workflow creation
2. **Silent Failures**: Missing nodes caused workflow to fall back to T2V without warning
3. **Incomplete Error Messages**: When workflows failed, error messages didn't explain what nodes were missing
4. **No I2V Confirmation Logging**: No clear indication that I2V mode was actually being used

## Solution Implemented ✅

### 1. Enhanced Node Validation (Fast-Fail)

**File**: `comfyuiService.ts`

```typescript
// Check for WAN nodes
if (modelLower.includes('wan')) {
    const requiredNodes = ['UNETLoader', 'ModelSamplingSD3'];
    const optionalI2VNodes = ['VaceExt4fLatentPatcher', 'WanImageToVideo'];
    
    // Check core WAN nodes
    for (const node of requiredNodes) {
        if (!availableNodes.includes(node)) {
            missingNodes.push(node);
        }
    }
    
    // Check I2V nodes (required for sequential/hybrid mode)
    const missingI2VNodes: string[] = [];
    for (const node of optionalI2VNodes) {
        if (!availableNodes.includes(node)) {
            missingI2VNodes.push(node);
        }
    }
    
    if (missingI2VNodes.length > 0) {
        console.error(`[ValidateNodes] ❌ CRITICAL: Missing I2V nodes for WAN: ${missingI2VNodes.join(', ')}`);
        console.error('[ValidateNodes] 📦 Install ComfyUI_ExtraModels: https://github.com/city96/ComfyUI_ExtraModels');
        throw new Error(`Missing I2V nodes for WAN sequential processing: ${missingI2VNodes.join(', ')}\n` +
                      `📦 Install: https://github.com/city96/ComfyUI_ExtraModels\n` +
                      `These nodes are REQUIRED for hybrid T2V→I2V workflow`);
    }
}
```

**Benefits**:
- ✅ **Fails immediately** if I2V nodes are missing (before any generation starts)
- ✅ **Clear error messages** with installation instructions
- ✅ **No wasted GPU time** on workflows that will fail

### 2. Enhanced Hybrid Mode Validation

**File**: `comfyuiService.ts` (sequential processing)

```typescript
else if (i > 0 && usePureLatentMode) {
    // 🔥 VALIDATE: HYBRID MODE REQUIRES BOTH LATENT AND I2V FRAME
    console.log(`[Sequential] 🔥 HYBRID MODE VALIDATION for chunk ${i + 1}:`);
    
    // Check latent availability
    if (chunkLatents.length < i) {
        throw new Error(`HYBRID MODE FAILED: Missing latent from previous chunk`);
    }
    
    // Check I2V frame availability
    if (!lastFrameImage) {
        throw new Error(`HYBRID MODE FAILED: Missing I2V frame from previous chunk`);
    }
    
    // ✅ Both requirements met - proceed with HYBRID MODE
    console.log(`[Sequential] ✅ HYBRID MODE ACTIVATED for chunk ${i + 1}`);
    console.log(`[Sequential]    ✅ Latent: ${latentPath}`);
    console.log(`[Sequential]    ✅ I2V frame: ${lastFrameImage}`);
    console.log(`[Sequential]    🎬 Workflow will use: VaceExt4fLatentPatcher + WanImageToVideo nodes`);
}
```

**Benefits**:
- ✅ **Validates both requirements** before proceeding (latent + I2V frame)
- ✅ **Clear logging** shows exactly what mode is being used
- ✅ **Fails fast** if requirements aren't met

### 3. Enhanced I2V Workflow Logging

**File**: `wanWorkflow.ts`

```typescript
if (params.image_path) {
    console.log('[WAN] ========================================');
    console.log('[WAN] 🎨 CREATING I2V NODES');
    console.log('[WAN] ========================================');
    
    // Verify image path format
    console.log(`[WAN]   🔍 Image path format: ${params.image_path.includes('\\') ? 'Windows path' : 'filename only'}`);
    if (params.image_path.includes('\\') || params.image_path.includes('/')) {
        console.warn('[WAN]   ⚠️  WARNING: LoadImage expects FILENAME ONLY (no path)');
        console.warn('[WAN]   ⚠️  File must be in ComfyUI/input/ directory');
    }
    
    // LoadImage node
    workflow["100"] = {
        "inputs": {
            "image": params.image_path
        },
        "class_type": "LoadImage"
    };
    console.log('[WAN]   ✅ Node 100: LoadImage created');
    
    // WanImageToVideo node
    workflow["106"] = {
        "inputs": {
            "positive": [positiveCondNode, 0],
            "negative": [negativeCondNode, 0],
            "vae": ["73", 0],
            "width": params.width,
            "height": params.height,
            "length": params.frames,
            "batch_size": 1,
            "start_image": ["100", 0]
        },
        "class_type": "WanImageToVideo"
    };
    console.log('[WAN]   ✅ Node 106: WanImageToVideo created');
    console.log('[WAN]   ✅ I2V inputs:');
    console.log(`[WAN]       dimensions: ${params.width}x${params.height}x${params.frames}`);
}
```

**Benefits**:
- ✅ **Clear confirmation** that I2V nodes are being created
- ✅ **Path validation** warns about common LoadImage issues
- ✅ **Detailed logging** shows exact node configuration

### 4. Enhanced Error Messages

**File**: `comfyuiService.ts`

```typescript
if (className === 'WanImageToVideo' || className === 'VaceExt4fLatentPatcher') {
    errorMessage += '\n\n❌ CRITICAL: I2V nodes missing! Sequential/hybrid workflow requires these nodes.';
    errorMessage += '\n📦 Install ComfyUI_ExtraModels: https://github.com/city96/ComfyUI_ExtraModels';
    errorMessage += '\n📝 After installation:';
    errorMessage += '\n   1. Restart ComfyUI completely';
    errorMessage += '\n   2. Restart this backend server';
    errorMessage += '\n   3. Verify nodes appear in ComfyUI node menu';
}
```

**Benefits**:
- ✅ **Actionable error messages** with step-by-step instructions
- ✅ **Installation links** directly to required repositories
- ✅ **Clear guidance** on what needs to be restarted

## Installation Requirements

To use the hybrid I2V workflow, you MUST install:

### ComfyUI_ExtraModels (Required for I2V)
```bash
cd ComfyUI/custom_nodes
git clone https://github.com/city96/ComfyUI_ExtraModels.git
```

**Provides**:
- `WanImageToVideo` - Image-to-Video conditioning for WAN models
- `VaceExt4fLatentPatcher` - Latent carryover for smooth transitions

**After installation**:
1. Restart ComfyUI completely (close all processes)
2. Restart the backend server
3. Verify nodes appear in ComfyUI's node menu

## How Hybrid Mode Works Now

### Sequential Processing with Hybrid I2V

```
Chunk 1 (T2V):
├─ Empty Latent
├─ Text prompt
└─ Output: Video + Latent

Chunk 2 (I2V + Latent):
├─ LoadImage (last frame from Chunk 1) ✅
├─ VaceExt4fLatentPatcher (latent from Chunk 1) ✅
├─ WanImageToVideo (combines image + prompt) ✅
└─ Output: Video + Latent

Chunk 3 (I2V + Latent):
├─ LoadImage (last frame from Chunk 2) ✅
├─ VaceExt4fLatentPatcher (latent from Chunk 2) ✅
├─ WanImageToVideo (combines image + prompt) ✅
└─ Output: Video + Latent

Final:
└─ Concatenate all latents → Single VAE decode → Complete video
```

### Validation at Each Step

1. **Before generation starts**: Validate I2V nodes are installed
2. **Before each chunk**: Validate latent and I2V frame exist
3. **During workflow creation**: Log I2V node creation
4. **On workflow submission**: Catch missing node errors immediately

## Testing Checklist ✅

- [x] Fast-fail validation catches missing I2V nodes
- [x] Error messages include installation instructions
- [x] Hybrid mode validates both latent and I2V frame
- [x] WAN workflow logs I2V node creation
- [x] LoadImage path warnings are shown
- [x] TypeScript builds without errors

## Expected Output in Logs

### ✅ Success Case (I2V nodes installed)
```
[ValidateNodes] ✅ All required ComfyUI nodes are available
[Sequential] ✅ HYBRID MODE ACTIVATED for chunk 2
[Sequential]    ✅ Latent: chunk_0.latent
[Sequential]    ✅ I2V frame: last_frame_123456.png
[Sequential]    🎬 Workflow will use: VaceExt4fLatentPatcher + WanImageToVideo nodes
[WAN] 🎨 CREATING I2V NODES
[WAN]   ✅ Node 100: LoadImage created
[WAN]   ✅ Node 106: WanImageToVideo created
```

### ❌ Failure Case (I2V nodes missing)
```
[ValidateNodes] ❌ CRITICAL: Missing I2V nodes for WAN: WanImageToVideo, VaceExt4fLatentPatcher
[ValidateNodes] 📦 Install ComfyUI_ExtraModels: https://github.com/city96/ComfyUI_ExtraModels
ERROR: Missing I2V nodes for WAN sequential processing: WanImageToVideo, VaceExt4fLatentPatcher
📦 Install: https://github.com/city96/ComfyUI_ExtraModels
These nodes are REQUIRED for hybrid T2V→I2V workflow
```

## Summary

The hybrid I2V workflow now has:
- ✅ **Pre-flight validation** - Catches missing nodes before any generation
- ✅ **Clear logging** - Shows exactly when I2V mode is being used
- ✅ **Fast-fail behavior** - Stops immediately if requirements aren't met
- ✅ **Helpful error messages** - Tells users exactly what to install and how

**The workflow will now fail immediately and clearly if I2V nodes are missing, rather than silently falling back to T2V or failing hours into generation.**
