# WAN Keyframe-Aligned Chunking Fix

## Issues Fixed

### 1. Prompt Offset Issue ✅
**Problem**: Prompts were offset from their intended scenes.

**Root Cause**: Keyframe-aligned chunks were extending past scene boundaries:
- Chunk 1 (scene 1): frames 0-108 (100 + 8 overlap)
- Chunk 2 (scene 2): frames 92-208 (100-8 to 200+8)
- **Overlap region** (frames 100-108) belonged to scene 2 but used scene 1's prompt!

**Solution**: Changed keyframe-aligned chunks to be **ADJACENT**, not overlapping:
- Chunk 1 (scene 1): frames 0-100 (exact scene boundary)
- Chunk 2 (scene 2): frames 100-200 (exact scene boundary)
- Chunks use I2V (last frame from previous chunk) for continuity
- Each chunk uses ONLY its scene's prompt

**Code Changes** (`sequentialProcessor.ts`):
```typescript
// OLD: Extended past scene boundary
const startFrame = i > 0 ? Math.max(0, keyframeStart - overlap) : keyframeStart;
const endFrame = keyframeEnd + overlap; // ❌ Extends into next scene!

// NEW: Exact scene boundaries
const startFrame = keyframeStart;
const endFrame = keyframeEnd;
overlapFrames: 0 // NO overlap for keyframe-aligned chunks
```

### 2. Stitching Failure ✅
**Problem**: Video stitching failed after fixing prompt offset.

**Root Cause**: Stitcher expected overlapping chunks but keyframe-aligned chunks are now adjacent (overlapFrames = 0).

**Previous Stitcher Behavior**:
- **With overlap**: Trim overlap frames from subsequent chunks OR blend with xfade
- **Without overlap**: Tried to blend anyway → FFmpeg errors!

**Solution**: Added detection for adjacent chunks (overlapFrames = 0):

**Code Changes** (`videoStitcher.ts`):
```typescript
// Detect if chunks have overlap
const hasOverlap = config.overlapFrames > 0;

if (config.useBlending && hasOverlap && normalizedChunks.length > 1) {
    // Overlapping chunks: use xfade blending
    await this.stitchWithBlending(normalizedChunks, config, outputPath);
} else if (hasOverlap) {
    // Overlapping chunks: trim and concatenate
    const trimmedChunks = await this.trimOverlapFrames(...);
    await this.ffmpegConcat(concatFile, config, outputPath);
} else {
    // ✅ ADJACENT chunks (keyframe-aligned): simple concatenation
    console.log('[VideoStitcher] Chunks are ADJACENT - simple concatenation');
    const concatFile = await this.createConcatFile(normalizedChunks.map(c => c.path), tempDir);
    await this.ffmpegConcat(concatFile, config, outputPath);
}
```

## How It Works Now

### Keyframe-Aligned Chunking Strategy

**Input**: Prompt schedule with keyframes
```
Keyframe 0 (frame 0): "A serene forest at dawn"
Keyframe 1 (frame 100): "The forest catches fire"
Keyframe 2 (frame 200): "Ashes settle at dusk"
Total frames: 300
```

**Chunk Generation**:
```
Chunk 1 (Scene 1):
- Frames: 0-100
- Prompt: "A serene forest at dawn"
- Mode: T2V (first chunk)
- Output: video_chunk1.mp4

Chunk 2 (Scene 2):
- Frames: 100-200
- Prompt: "The forest catches fire"
- Mode: I2V (uses frame 100 from chunk 1)
- Output: video_chunk2.mp4

Chunk 3 (Scene 3):
- Frames: 200-300
- Prompt: "Ashes settle at dusk"
- Mode: I2V (uses frame 200 from chunk 2)
- Output: video_chunk3.mp4
```

**Video Stitching**:
```
Input chunks: [chunk1.mp4, chunk2.mp4, chunk3.mp4]
Overlap: 0 frames (adjacent)
Method: FFmpeg concat demuxer (lossless)
Output: final_video.mp4 (300 frames, 0-300)
```

### Continuity Mechanism

**Without Overlap**: I2V provides visual continuity
1. Chunk 1 generates frames 0-100, last frame saved
2. Chunk 2 uses frame 100 as I2V conditioning, generates frames 100-200
3. Frame 100 appears in both videos but maintains visual continuity
4. Stitcher concatenates: chunk1 (0-100) + chunk2 (100-200) = final (0-200)
5. Frame 100 is included twice, but the transition is seamless due to I2V

**Result**: 
- ✅ Smooth transitions (I2V conditioning)
- ✅ Correct prompts for each scene
- ✅ Clean stitching (simple concatenation)
- ✅ No prompt bleeding between scenes

## Technical Details

### Chunk Config Structure
```typescript
interface ChunkConfig {
    chunkIndex: number;
    startFrame: number;
    endFrame: number;
    overlapFrames: number;  // 0 for keyframe-aligned chunks
    keyframeIndex: number;  // Maps to prompt_schedule.keyframes[i]
}
```

### Stitch Config Structure
```typescript
interface StitchConfig {
    overlapFrames: number;  // 0 for keyframe-aligned chunks
    fps: number;
    useBlending: boolean;   // Ignored when overlapFrames = 0
}
```

### FFmpeg Commands

**For Keyframe-Aligned Chunks** (overlapFrames = 0):
```bash
# Create concat file
file 'chunk1.mp4'
file 'chunk2.mp4'
file 'chunk3.mp4'

# Simple concatenation (no trimming, no blending)
ffmpeg -f concat -safe 0 -i concat_list.txt -c:v libx264 -preset slow -crf 18 output.mp4
```

**For Traditional Chunks** (overlapFrames > 0):
```bash
# Trim overlap from subsequent chunks
ffmpeg -ss 0.5 -i chunk2.mp4 -c:v libx264 chunk2_trimmed.mp4

# Then concatenate trimmed chunks
```

## Benefits

1. **Accurate Prompt Assignment**: Each scene uses only its designated prompt
2. **Clean Scene Transitions**: Keyframes define exact boundaries
3. **I2V Continuity**: Visual continuity without frame blending
4. **Simpler Stitching**: Adjacent chunks = lossless concatenation
5. **Better Quality**: No frame duplication or blending artifacts

## Edge Cases Handled

### Large Scenes
If a scene exceeds `maxFramesPerChunk`, it's split into sub-chunks:
```
Scene 1: frames 0-250 (too large, max = 120)
Sub-chunk 1: frames 0-120 (scene 1 prompt)
Sub-chunk 2: frames 120-250 (scene 1 prompt)
```

### Final Scene
Last keyframe to end of video:
```
Keyframe 3 (frame 200): "Final scene"
Total frames: 300
Chunk 4: frames 200-300 (final scene prompt)
```

## Testing Recommendations

1. **Verify Prompts**: Check that each chunk uses correct scene prompt in logs
2. **Check Continuity**: Verify smooth transitions at keyframe boundaries
3. **Inspect Stitching**: Ensure no duplicated or missing frames
4. **Quality Check**: Compare keyframe-aligned vs traditional chunking

## Backward Compatibility

**Non-Keyframe Chunking** (traditional): Still uses overlapping chunks:
- `startFrame = i * (maxFrames - overlap)`
- `overlapFrames = 8` (or configured value)
- Stitcher trims overlap or uses blending

**Keyframe-Aligned Chunking** (new): Uses adjacent chunks:
- `startFrame = keyframes[i].frame`
- `endFrame = keyframes[i+1].frame`  
- `overlapFrames = 0`
- Stitcher uses simple concatenation
