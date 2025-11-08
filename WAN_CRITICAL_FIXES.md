# CRITICAL FIXES: Prompt Offset & Stitching Failure

## Root Causes Found

### Issue 1: prompt_schedule Conflict ❌
**Problem**: Chunk requests were passing the ENTIRE `prompt_schedule` to the workflow generator.

**Code Location**: `sequentialProcessor.ts` line 351
```typescript
// ❌ WRONG - passes entire schedule
prompt_schedule: originalRequest.prompt_schedule,
```

**Impact**:
- Workflow generator saw `prompt_schedule` with all keyframes
- Used FizzNodes prompt scheduling instead of the single `chunkPrompt`
- Each chunk generated ALL scenes, not just its assigned scene
- Result: Prompt offset (chunk 1 showed scene 2, etc.)

**Fix**:
```typescript
// ✅ CORRECT - remove schedule, use chunk-specific prompt
prompt_schedule: undefined,
```

### Issue 2: overlapFrames Mismatch ❌
**Problem**: Stitcher configuration used global `config.overlapFrames: 8` instead of chunk-specific `chunks[].overlapFrames: 0`.

**Code Location**: `comfyuiService.ts` line 1618
```typescript
// ❌ WRONG - uses global config (always 8)
overlapFrames: config.overlapFrames,
```

**Impact**:
- Keyframe-aligned chunks: `overlapFrames = 0` (adjacent, not overlapping)
- Stitcher received: `overlapFrames = 8` (expected overlapping chunks)
- Stitcher tried to trim 8 frames that didn't exist
- Or tried to blend non-overlapping videos
- Result: FFmpeg errors, stitching failure

**Fix**:
```typescript
// ✅ CORRECT - use chunk-specific overlap
const actualOverlap = chunks[0]?.overlapFrames ?? config.overlapFrames;
const isKeyframeAligned = actualOverlap === 0;

const stitchConfig: StitchConfig = {
    overlapFrames: actualOverlap,  // 0 for keyframe-aligned
    useBlending: !isKeyframeAligned,  // Only blend if overlapping
    blendFrames: isKeyframeAligned ? 0 : Math.max(4, Math.floor(actualOverlap / 3))
};
```

## Changes Made

### 1. sequentialProcessor.ts

**Line 342-356** - Remove prompt_schedule from chunk requests:
```typescript
const chunkRequest: VideoGenerationRequest = {
    ...originalRequest,
    model: chunkModel,
    frames: chunkFrames,
    seed: chunkSeed,
    prompt: chunkPrompt,  // ✅ Scene-specific prompt
    cfg_scale: chunkCFG,
    chunk_index: chunk.chunkIndex,
    image_path: conditioningImage,
    prompt_schedule: undefined,  // ✅ REMOVED - prevents FizzNodes override
    previous_chunk_frames: previousChunkFrames
} as any;
```

**Line 358-360** - Add debug logging:
```typescript
console.log(`[SequentialProcessor] 🎲 Chunk ${chunk.chunkIndex + 1} seed: ${chunkSeed}`);
console.log(`[SequentialProcessor] 📝 Chunk ${chunk.chunkIndex + 1} prompt: "${chunkPrompt}"`);
console.log(`[SequentialProcessor] 🎬 Chunk ${chunk.chunkIndex + 1} frames: ${chunk.startFrame}-${chunk.endFrame}`);
```

### 2. comfyuiService.ts

**Line 1605-1630** - Fix stitcher configuration:
```typescript
// Determine overlap: keyframe-aligned chunks have 0 overlap
const actualOverlap = chunks[0]?.overlapFrames ?? config.overlapFrames;
const isKeyframeAligned = actualOverlap === 0;

console.log(`[Sequential] Stitching mode: ${isKeyframeAligned ? 'KEYFRAME-ALIGNED' : 'TRADITIONAL'}`);
console.log(`[Sequential] Overlap frames: ${actualOverlap}`);

const stitchConfig: StitchConfig = {
    overlapFrames: actualOverlap,  // ✅ Use chunk-specific value
    fps: params.fps,
    codec: 'h264',
    quality: 'high',
    deleteChunks: false,
    useBlending: !isKeyframeAligned,  // ✅ Only blend overlapping chunks
    blendFrames: isKeyframeAligned ? 0 : Math.max(4, Math.floor(actualOverlap / 3))
};
```

## How to Test

### 1. Restart Backend
**CRITICAL**: Kill and restart the Node.js backend process:
```powershell
# Find backend process
Get-Process -Name "node" | Where-Object {$_.Path -like "*comfyui-web-app*"} | Stop-Process

# Restart backend
cd C:\Users\Benjamin THUBERT\Videos\SDWAN\comfyui-web-app\backend
npm run dev
```

### 2. Generate Multi-Scene Video
Use a prompt schedule like:
```json
{
  "prompt_schedule": {
    "keyframes": [
      {"frame": 0, "prompt": "A peaceful forest at dawn"},
      {"frame": 100, "prompt": "The forest catches fire"},
      {"frame": 200, "prompt": "Ashes settle at dusk"}
    ]
  },
  "frames": 300,
  "fps": 16,
  "model": "Wan21_I2V_14BFusionx_fusionxImage2video.safetensors"
}
```

### 3. Check Logs
Look for these messages to confirm fixes:

**Prompt Assignment**:
```
[SequentialProcessor] 📝 Chunk 1 prompt: "A peaceful forest at dawn"
[SequentialProcessor] 🎬 Chunk 1 frames: 0-100 (100 total)

[SequentialProcessor] 📝 Chunk 2 prompt: "The forest catches fire"
[SequentialProcessor] 🎬 Chunk 2 frames: 100-200 (100 total)

[SequentialProcessor] 📝 Chunk 3 prompt: "Ashes settle at dusk"
[SequentialProcessor] 🎬 Chunk 3 frames: 200-300 (100 total)
```

**Stitching Configuration**:
```
[Sequential] Stitching mode: KEYFRAME-ALIGNED (adjacent chunks)
[Sequential] Overlap frames: 0

[VideoStitcher] Chunks are ADJACENT (no overlap) - simple concatenation
[VideoStitcher] ✅ STITCHING COMPLETE
```

### 4. Verify Output
- **Prompt alignment**: Check that scene 1 shows forest at dawn, scene 2 shows fire, etc.
- **Stitching success**: Final video should be 300 frames with smooth transitions
- **No duplicates**: Verify frame 100 and 200 aren't duplicated

## What Should Happen Now

### Keyframe-Aligned Chunking Flow

**Chunk Creation**:
```
Chunk 0: frames 0-100, prompt="forest at dawn", overlapFrames=0
Chunk 1: frames 100-200, prompt="forest on fire", overlapFrames=0
Chunk 2: frames 200-300, prompt="ashes settle", overlapFrames=0
```

**Generation**:
```
Chunk 0: T2V with "forest at dawn" → video_0.mp4 (frames 0-100)
Chunk 1: I2V from frame 100, "forest on fire" → video_1.mp4 (frames 100-200)
Chunk 2: I2V from frame 200, "ashes settle" → video_2.mp4 (frames 200-300)
```

**Stitching**:
```
Input: [video_0.mp4, video_1.mp4, video_2.mp4]
Config: overlapFrames=0, useBlending=false
Method: FFmpeg concat demuxer (lossless)
Output: final.mp4 (0-100-200-300 = 300 frames)
```

## Previous Failures Explained

### Before Fix 1 (prompt_schedule removal)
```
Chunk 0 request:
  prompt: "forest at dawn"  ← Set by sequentialProcessor
  prompt_schedule: {keyframes: [0: "dawn", 100: "fire", 200: "ashes"]}  ← Also set!

Workflow generator:
  Sees prompt_schedule → Uses FizzNodes scheduling
  Ignores single prompt
  Generates frames 0-100 with mixed prompts (dawn + fire + ashes)
  
Result: Prompt offset - wrong scenes in wrong chunks ❌
```

### Before Fix 2 (overlapFrames detection)
```
Chunks created:
  chunk[0].overlapFrames = 0
  chunk[1].overlapFrames = 0
  chunk[2].overlapFrames = 0

Stitcher config:
  overlapFrames = 8  ← From global config, WRONG!
  useBlending = true
  
Stitcher behavior:
  Tries to trim 8 frames from chunk 1 start (but no overlap exists!)
  Or tries to blend with xfade (requires overlapping videos!)
  FFmpeg errors
  
Result: Stitching failure ❌
```

### After Both Fixes ✅
```
Chunk 0:
  prompt: "forest at dawn"
  prompt_schedule: undefined  ← No FizzNodes override!
  overlapFrames: 0

Workflow: Uses single prompt "forest at dawn" ✅

Stitcher:
  overlapFrames: 0  ← Detected from chunks!
  useBlending: false  ← No blending for adjacent chunks!
  Method: Simple concat
  
Result: Correct prompts, successful stitching ✅
```

## Technical Notes

### Why prompt_schedule Must Be Removed
The workflow generator checks for `prompt_schedule` BEFORE using `params.prompt`:
```typescript
// wanWorkflow_v2.ts (conceptual)
if (params.prompt_schedule && params.prompt_schedule.keyframes.length >= 2) {
    // Use FizzNodes scheduling - IGNORES params.prompt!
    return generateWithFizzNodes(params.prompt_schedule);
} else {
    // Use single prompt
    return generateWithPrompt(params.prompt);
}
```

Setting `prompt_schedule: undefined` forces workflow to use `chunkPrompt`.

### Why overlapFrames Detection Is Critical
Chunks store their overlap value:
```typescript
interface ChunkConfig {
    overlapFrames: number;  // 0 for keyframe-aligned, 8+ for traditional
}
```

But stitcher received global config:
```typescript
config.overlapFrames  // Always 8, regardless of chunk type!
```

Must check actual chunk values to determine stitching strategy.

## Rollback Instructions

If issues persist, revert to traditional chunking:
```typescript
// sequentialProcessor.ts line 76
if (params.prompt_schedule && params.prompt_schedule.keyframes.length >= 2 && false) {
    // Disable keyframe-aligned chunking temporarily
```

This forces traditional overlapping chunks with trimming.
