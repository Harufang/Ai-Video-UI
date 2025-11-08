# I2V Hybrid Process - Complete Rework Plan

## Executive Summary
The current I2V implementation has frames being extracted correctly but fails to generate continuous video. This plan outlines a complete architectural rework to create a robust, maintainable I2V pipeline.

---

## Current State Analysis

### ✅ What's Working
1. **Frame Extraction**: FFmpeg successfully extracts last frames to `ComfyUI/input/`
2. **Workflow Generation**: Direct ComfyUI tests prove nodes 100/106 are created when `image_path` is provided
3. **Custom Node**: `Wan22FirstLastFrameToVideoLatent` encodes images to latent correctly
4. **Basic Infrastructure**: TypeScript types, logging framework, error handling

### ❌ What's Broken
1. **Image Path Propagation**: `params.image_path` may not be reaching workflow generation from backend
2. **No Visual Continuity**: Videos show hard cuts between chunks, suggesting I2V not activating
3. **Noise in Output**: Indicates T2V mode being used instead of I2V
4. **Complex Latent Patching**: VaceExt4fLatentPatcher adds complexity and may interfere
5. **Unclear Failure Point**: Logs don't clearly show where I2V breaks

---

## Root Cause Analysis

### Primary Issue: Image Path Not Reaching Workflow
**Evidence:**
- Frames exist in `ComfyUI/input/` ✅
- Direct ComfyUI test creates nodes 100/106 when image_path provided ✅
- User reports no continuity and noise ❌
- **Conclusion**: Backend not passing `image_path` to workflow generation

**Potential Causes:**
1. Sequential processor not preserving `lastFrameImage` variable between iterations
2. TypeScript type coercion dropping `image_path` field
3. Workflow generator receiving `undefined` but failing silently
4. Race condition: frame extracted but not yet available when next chunk starts

### Secondary Issue: Architecture Complexity
**Problems:**
1. **Too Many Modes**: T2V, I2V, Latent Patching, Hybrid - hard to debug
2. **Tight Coupling**: Frame extraction, chunk generation, video stitching all intertwined
3. **Poor Observability**: Can't verify each step independently
4. **No Rollback**: If one step fails, entire generation lost

---

## Proposed Architecture

### Core Principles
1. **Simplicity First**: Remove latent patching, use pure I2V + FFmpeg
2. **Single Responsibility**: Each module does ONE thing well
3. **Fail-Fast**: Explicit errors, no silent failures
4. **Observable**: Log every state transition clearly
5. **Testable**: Each component independently testable

### New Pipeline Flow

```
┌─────────────────────────────────────────────────────────────┐
│ 1. REQUEST VALIDATION & CHUNKING                           │
│    - Validate params (width, height, frames, etc.)         │
│    - Calculate optimal chunk size (80 frames)              │
│    - Create chunk metadata array                            │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. CHUNK GENERATION LOOP (Sequential)                      │
│    For each chunk:                                          │
│    ┌─────────────────────────────────────────────────┐     │
│    │ 2a. Determine Mode                              │     │
│    │     - Chunk 1: T2V (empty latent)               │     │
│    │     - Chunk 2+: I2V (use conditioning frame)    │     │
│    └─────────────────────────────────────────────────┘     │
│                          ↓                                  │
│    ┌─────────────────────────────────────────────────┐     │
│    │ 2b. Generate Workflow                           │     │
│    │     - T2V: Node 74 (EmptyLatent) → Node 81      │     │
│    │     - I2V: Node 100 (LoadImage) →               │     │
│    │            Node 106 (I2VEncoder) → Node 81      │     │
│    │     - Set add_noise: disable for I2V            │     │
│    └─────────────────────────────────────────────────┘     │
│                          ↓                                  │
│    ┌─────────────────────────────────────────────────┐     │
│    │ 2c. Send to ComfyUI & Wait                      │     │
│    │     - Queue workflow via /prompt                │     │
│    │     - Poll /history until complete              │     │
│    │     - Handle errors with retry logic            │     │
│    └─────────────────────────────────────────────────┘     │
│                          ↓                                  │
│    ┌─────────────────────────────────────────────────┐     │
│    │ 2d. Extract Conditioning Frame (if not last)    │     │
│    │     - FFmpeg: -sseof -1 (last second)           │     │
│    │     - Save to ComfyUI/input/last_frame_XXX.png  │     │
│    │     - Verify file exists                        │     │
│    │     - Store filename for NEXT iteration         │     │
│    └─────────────────────────────────────────────────┘     │
│                          ↓                                  │
│    └─────────────────────────────────────────────────┘     │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. VIDEO STITCHING                                         │
│    - Concatenate all chunk videos with FFmpeg              │
│    - Trim overlap frames (12-24 frames)                    │
│    - Re-encode for frame-accurate trimming                 │
│    - Use -c:v libx264 -preset fast -crf 18                │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 4. CLEANUP & RESPONSE                                      │
│    - Delete temporary chunk videos                         │
│    - Keep extracted frames for debugging                   │
│    - Return final video URL                                │
└─────────────────────────────────────────────────────────────┘
```

---

## Detailed Component Design

### 1. ChunkPlanner (NEW)
**Purpose**: Calculate optimal chunk breakdown
**Input**: Total frames, max chunk size
**Output**: Array of chunk metadata

```typescript
interface ChunkMetadata {
    chunkIndex: number;
    startFrame: number;
    endFrame: number;
    frameCount: number;
    mode: 'T2V' | 'I2V';
    conditioningFrame?: string;  // Set during generation
}

class ChunkPlanner {
    static plan(totalFrames: number, maxChunkSize: number = 80): ChunkMetadata[];
}
```

### 2. WorkflowBuilder (REFACTOR)
**Purpose**: Generate ComfyUI workflow JSON
**Modes**: T2V or I2V (no hybrid)

```typescript
interface WorkflowParams {
    mode: 'T2V' | 'I2V';
    conditioningImage?: string;  // Required for I2V
    prompt: string;
    negative_prompt: string;
    width: number;
    height: number;
    frames: number;
    steps: number;
    cfg_scale: number;
    seed: number;
}

class WorkflowBuilder {
    static buildT2V(params: WorkflowParams): ComfyUIWorkflow;
    static buildI2V(params: WorkflowParams): ComfyUIWorkflow;
    
    // Validation
    private static validateT2V(params: WorkflowParams): void;
    private static validateI2V(params: WorkflowParams): void;
}
```

### 3. FrameExtractor (REFACTOR)
**Purpose**: Extract conditioning frames
**Isolation**: Completely independent of generation

```typescript
class FrameExtractor {
    static async extractLastFrame(
        videoPath: string,
        outputDir: string = 'ComfyUI/input'
    ): Promise<string> {
        // 1. Validate video exists
        // 2. Run FFmpeg with -sseof -1
        // 3. Verify output file created
        // 4. Return FILENAME ONLY
        // 5. Throw explicit error on failure
    }
    
    static async verifyFrame(filename: string): Promise<boolean> {
        // Check if frame exists in ComfyUI/input/
    }
}
```

### 4. ChunkGenerator (REFACTOR)
**Purpose**: Generate a single chunk
**State**: Stateless - all inputs explicit

```typescript
interface ChunkGenerationResult {
    chunkIndex: number;
    videoPath: string;
    duration: number;
    extractedFrame?: string;  // If not last chunk
}

class ChunkGenerator {
    static async generate(
        chunk: ChunkMetadata,
        baseParams: VideoGenerationRequest,
        conditioningFrame?: string
    ): Promise<ChunkGenerationResult> {
        // 1. Build workflow (T2V or I2V)
        // 2. Send to ComfyUI
        // 3. Wait for completion
        // 4. Extract frame if needed
        // 5. Return result
    }
}
```

### 5. VideoStitcher (KEEP - Minor fixes)
**Purpose**: Concatenate chunk videos
**Current Issues**: Uses -c copy (keyframe-only)
**Fix**: Use re-encoding for frame-accurate trimming

```typescript
class VideoStitcher {
    static async stitch(
        chunkVideos: string[],
        overlapFrames: number = 12
    ): Promise<string> {
        // 1. Create concat list
        // 2. Trim overlap with -c:v libx264 (re-encode)
        // 3. Concatenate all chunks
        // 4. Return final video path
    }
}
```

### 6. SequentialOrchestrator (NEW)
**Purpose**: Coordinate entire multi-chunk generation
**Replaces**: Current `generateVideoSequential` method

```typescript
class SequentialOrchestrator {
    async orchestrate(params: VideoGenerationRequest): Promise<VideoGenerationResult> {
        // 1. Plan chunks
        const chunks = ChunkPlanner.plan(params.frames);
        
        // 2. Generate chunks sequentially
        const results: ChunkGenerationResult[] = [];
        let conditioningFrame: string | undefined;
        
        for (const chunk of chunks) {
            const result = await ChunkGenerator.generate(
                chunk,
                params,
                conditioningFrame
            );
            results.push(result);
            conditioningFrame = result.extractedFrame;
        }
        
        // 3. Stitch videos
        const finalVideo = await VideoStitcher.stitch(
            results.map(r => r.videoPath)
        );
        
        // 4. Cleanup
        await this.cleanup(results);
        
        return { video_url: finalVideo };
    }
}
```

---

## Critical Fixes

### Fix 1: Image Path Propagation
**Problem**: `lastFrameImage` variable not persisting between loop iterations
**Solution**: Explicitly pass as parameter, not rely on closure

```typescript
// BEFORE (comfyuiService.ts)
let lastFrameImage: string | undefined;
for (const chunk of chunks) {
    // lastFrameImage might be undefined due to closure issues
}

// AFTER (SequentialOrchestrator)
let conditioningFrame: string | undefined;
for (const chunk of chunks) {
    const result = await ChunkGenerator.generate(chunk, params, conditioningFrame);
    conditioningFrame = result.extractedFrame; // Explicit assignment
    
    // Log verification
    console.log(`[Orchestrator] ✅ Conditioning frame for next chunk: ${conditioningFrame || 'NONE'}`);
}
```

### Fix 2: Workflow Add Noise Setting
**Problem**: `add_noise` might not be set correctly
**Solution**: Explicit mode-based setting

```typescript
// In WorkflowBuilder.buildI2V()
workflow["81"] = {
    "inputs": {
        "add_noise": "disable",  // ALWAYS disable for I2V
        "latent_image": ["106", 0]  // From I2V encoder
    }
};

// Add validation
if (mode === 'I2V' && workflow["81"].inputs.add_noise !== "disable") {
    throw new Error('I2V MUST have add_noise: disable');
}
```

### Fix 3: Frame Extraction Timing
**Problem**: Race condition - next chunk starts before frame available
**Solution**: Synchronous verification

```typescript
async extractAndVerify(videoPath: string): Promise<string> {
    const filename = await FrameExtractor.extractLastFrame(videoPath);
    
    // Wait up to 5 seconds for file to be available
    for (let i = 0; i < 50; i++) {
        if (await FrameExtractor.verifyFrame(filename)) {
            return filename;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    
    throw new Error(`Frame extraction timeout: ${filename}`);
}
```

### Fix 4: Remove Latent Patching
**Problem**: VaceExt4fLatentPatcher adds complexity and may interfere
**Solution**: Pure I2V mode only

```typescript
// REMOVE all latent_path logic
// REMOVE VaceExt4fLatentPatcher nodes
// REMOVE hasLatentPatching checks

// Simple decision:
if (chunk.chunkIndex === 0) {
    mode = 'T2V';
} else {
    mode = 'I2V';
    conditioningImage = previousChunkFrame;
}
```

---

## Implementation Plan

### Phase 1: Foundation (Week 1)
**Goal**: Clean separation of concerns

1. **Create new modules** (2 days)
   - `src/services/chunking/ChunkPlanner.ts`
   - `src/services/chunking/ChunkGenerator.ts`
   - `src/services/orchestration/SequentialOrchestrator.ts`

2. **Refactor WorkflowBuilder** (1 day)
   - Split into `buildT2V()` and `buildI2V()`
   - Remove all latent patching logic
   - Add strict validation

3. **Refactor FrameExtractor** (1 day)
   - Make completely independent
   - Add synchronous verification
   - Improve error messages

4. **Add comprehensive logging** (1 day)
   - State machine transitions
   - Parameter validation
   - Clear error messages

### Phase 2: Integration (Week 2)
**Goal**: Wire new components together

1. **Create SequentialOrchestrator** (2 days)
   - Implement orchestrate() method
   - Wire ChunkPlanner → ChunkGenerator → VideoStitcher
   - Add progress callbacks

2. **Update ComfyUIService** (1 day)
   - Replace generateVideoSequential with orchestrator
   - Keep single-chunk generation separate
   - Maintain API compatibility

3. **Fix VideoStitcher** (1 day)
   - Change from -c copy to -c:v libx264
   - Add frame-accurate trimming
   - Test overlap removal

4. **Integration testing** (1 day)
   - Test 2-chunk generation
   - Test 5-chunk generation
   - Verify I2V activation

### Phase 3: Validation (Week 3)
**Goal**: Verify everything works

1. **Unit tests** (2 days)
   - ChunkPlanner tests
   - WorkflowBuilder tests (T2V and I2V)
   - FrameExtractor tests

2. **Integration tests** (2 days)
   - Full 2-chunk pipeline
   - Full 5-chunk pipeline
   - Error recovery

3. **Visual verification** (1 day)
   - Generate test videos
   - Verify frame continuity
   - Check for noise

---

## Testing Strategy

### Unit Tests

```typescript
describe('ChunkPlanner', () => {
    it('should split 160 frames into 2 chunks of 80', () => {
        const chunks = ChunkPlanner.plan(160, 80);
        expect(chunks).toHaveLength(2);
        expect(chunks[0].mode).toBe('T2V');
        expect(chunks[1].mode).toBe('I2V');
    });
});

describe('WorkflowBuilder', () => {
    it('should create I2V workflow with nodes 100 and 106', () => {
        const workflow = WorkflowBuilder.buildI2V({
            mode: 'I2V',
            conditioningImage: 'test.png',
            ...defaultParams
        });
        expect(workflow["100"]).toBeDefined(); // LoadImage
        expect(workflow["106"]).toBeDefined(); // I2V Encoder
        expect(workflow["81"].inputs.add_noise).toBe('disable');
    });
    
    it('should throw if I2V called without conditioning image', () => {
        expect(() => {
            WorkflowBuilder.buildI2V({ mode: 'I2V', ...defaultParams });
        }).toThrow('I2V requires conditioningImage');
    });
});
```

### Integration Tests

```typescript
describe('SequentialOrchestrator', () => {
    it('should generate 2-chunk video with I2V', async () => {
        const result = await orchestrator.orchestrate({
            frames: 160,
            ...defaultParams
        });
        
        expect(result.video_url).toBeDefined();
        
        // Verify frame was extracted
        const frames = fs.readdirSync('ComfyUI/input');
        expect(frames.some(f => f.startsWith('last_frame_'))).toBe(true);
    });
});
```

### Manual Verification Tests

```typescript
// Test scripts in /scripts/
test_2chunk_i2v.js    // Generate 160 frames, verify continuity
test_5chunk_i2v.js    // Generate 400 frames, verify all I2V
test_extraction.js    // Verify frame extraction works
test_stitching.js     // Verify video concatenation works
```

---

## Success Metrics

### Must Have (Phase 1)
- ✅ Frame extraction works 100% of time
- ✅ Workflow generation creates correct nodes (100/106 for I2V)
- ✅ `add_noise: disable` set correctly for I2V

### Should Have (Phase 2)
- ✅ 2-chunk videos show visual continuity
- ✅ No noise in I2V chunks
- ✅ Logs clearly show T2V vs I2V mode for each chunk

### Nice to Have (Phase 3)
- ✅ 5+ chunk videos work reliably
- ✅ Error recovery (retry failed chunks)
- ✅ Parallel chunk generation option

---

## Risk Mitigation

### Risk 1: Breaking Existing Functionality
**Mitigation**: 
- Keep old code in `comfyuiService.ts.backup`
- Feature flag: `USE_NEW_ORCHESTRATOR=true`
- Gradual rollout with A/B testing

### Risk 2: Frame Extraction Failures
**Mitigation**:
- Retry logic (3 attempts)
- Explicit error messages
- Fallback to T2V if extraction fails

### Risk 3: ComfyUI API Changes
**Mitigation**:
- Abstract ComfyUI client into separate class
- Version detection
- Compatibility layer

---

## File Structure (After Rework)

```
backend/src/services/
├── chunking/
│   ├── ChunkPlanner.ts           # NEW: Calculate chunk breakdown
│   ├── ChunkGenerator.ts         # NEW: Generate single chunk
│   └── FrameExtractor.ts         # REFACTOR: Frame extraction only
├── orchestration/
│   └── SequentialOrchestrator.ts # NEW: Coordinate multi-chunk
├── workflows/
│   ├── WorkflowBuilder.ts        # REFACTOR: Simplified T2V/I2V
│   └── wanWorkflow.ts            # DEPRECATED: Remove after migration
├── stitching/
│   └── VideoStitcher.ts          # KEEP: Minor fixes
└── comfyuiService.ts             # REFACTOR: Use orchestrator
```

---

## Rollout Plan

### Stage 1: Beta (1 week)
- Deploy to dev environment
- Test with internal team
- Monitor logs for errors

### Stage 2: Limited Release (1 week)
- 10% of production traffic
- A/B test vs old implementation
- Collect metrics

### Stage 3: Full Release (1 week)
- 100% traffic
- Remove old code
- Update documentation

---

## Open Questions

1. **Overlap Strategy**: Should we trim 12 or 24 frames? (Test both)
2. **CFG Boosting**: Should I2V use higher CFG than T2V? (Current: yes)
3. **Seed Management**: Should chunks share seed or have unique seeds? (Current: unique)
4. **Error Recovery**: Retry chunk or fail entire generation?
5. **Parallel Generation**: Worth the complexity for 2x speedup?

---

## Conclusion

This rework prioritizes **simplicity and reliability** over features. By removing latent patching and focusing on pure I2V + FFmpeg stitching, we create a maintainable pipeline that's easy to debug and verify.

**Key Improvements:**
- ✅ Clear separation of concerns
- ✅ Explicit state management (no closure bugs)
- ✅ Fail-fast error handling
- ✅ Comprehensive logging
- ✅ Testable components

**Estimated Timeline**: 3 weeks
**Risk Level**: Medium (well-tested migration strategy)
**Expected Outcome**: Reliable I2V with visual continuity
