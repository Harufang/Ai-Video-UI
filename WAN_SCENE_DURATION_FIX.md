# Scene Duration Fix - Dynamic Narrative Mode

## Issue
User-selected scene durations in the interface were not being respected. The final scene was being cut short or missing entirely.

## Root Cause
The frontend's auto-calculation was setting total video duration to the **last keyframe's START time** instead of the **last keyframe's END time**.

### Example of the Bug
User sets:
```
Scene 1: 0-5s (5 second duration)
Scene 2: 5-10s (5 second duration)
Scene 3: 10-15s (5 second duration)
```

Frontend sent to backend:
```json
{
  "keyframes": [
    {"frame": 0, "prompt": "Scene 1"},
    {"frame": 80, "prompt": "Scene 2"},   // 5s × 16fps
    {"frame": 160, "prompt": "Scene 3"}   // 10s × 16fps
  ],
  "frames": 160  // ❌ Only 10 seconds! Scene 3 gets 0 frames
}
```

Backend chunking:
```
Chunk 0: frames 0-80 (Scene 1) ✅
Chunk 1: frames 80-160 (Scene 2) ✅
Chunk 2: frames 160-160 (Scene 3) ❌ NO FRAMES!
```

## The Fix

### Frontend Change (ParameterControls.tsx)

**Before** (line 111):
```typescript
const calculatedDuration = Math.max(2, maxTime);
// maxTime = 10s (last keyframe start)
// calculatedDuration = 10s
// Scene 3 duration ignored!
```

**After**:
```typescript
const calculatedDuration = maxTime + 5;
// maxTime = 10s (last keyframe start)
// calculatedDuration = 15s (adds 5s default for final scene)
// User can still adjust final scene duration via UI
```

### How It Works Now

1. **User adds keyframes in UI**:
   - Scene 1 at 0s
   - Scene 2 at 5s
   - Scene 3 at 10s

2. **Auto-calculation sets initial total duration**:
   - Last keyframe at 10s
   - Adds 5s default for final scene
   - Total: 15s

3. **User adjusts scene durations** (optional):
   - Change Scene 3 duration to 8s
   - UI updates total frames: (10s + 8s) × 16fps = 288 frames
   - This override is preserved

4. **Backend receives**:
   ```json
   {
     "keyframes": [
       {"frame": 0, "prompt": "Scene 1"},
       {"frame": 80, "prompt": "Scene 2"},
       {"frame": 160, "prompt": "Scene 3"}
     ],
     "frames": 288  // ✅ 18 seconds total
   }
   ```

5. **Backend chunks correctly**:
   ```
   Chunk 0: frames 0-80 (Scene 1: 5s)
   Chunk 1: frames 80-160 (Scene 2: 5s)
   Chunk 2: frames 160-288 (Scene 3: 8s) ✅
   ```

## Changes Made

### File: `frontend/src/components/ParameterControls.tsx`

**Line 105-128** - Fixed auto-duration calculation:

```typescript
// Auto-calculate INITIAL duration from keyframes in Dynamic mode
// Only runs when keyframes change, respects user-set final scene duration
useEffect(() => {
    if (generationMode === 'dynamic' && promptKeyframes.length > 0) {
        // Calculate total duration INCLUDING the last scene
        const maxTime = Math.max(...promptKeyframes.map(kf => kf.time));
        
        // Only auto-set if current duration is less than last keyframe start
        // This preserves user-set final scene durations
        const currentDuration = parameters.frames / parameters.fps;
        
        if (currentDuration < maxTime || duration < maxTime) {
            // Add default 5s for final scene
            const calculatedDuration = maxTime + 5;
            setDuration(calculatedDuration);
            const calculatedFrames = Math.round(calculatedDuration * parameters.fps);
            console.log(`[Dynamic Mode] Auto-calculated total duration: ${calculatedDuration}s = ${calculatedFrames} frames`);
            console.log(`[Dynamic Mode]   Last keyframe at ${maxTime}s, added 5s for final scene`);
            setParameters(prev => ({ 
                ...prev, 
                frames: calculatedFrames 
            }));
        }
    }
}, [generationMode, promptKeyframes.length, parameters.fps]);
```

**Key improvements**:
1. ✅ Adds default 5s duration for final scene
2. ✅ Only auto-updates if current duration is too short
3. ✅ Preserves user-adjusted final scene durations
4. ✅ Changed dependency from `promptKeyframes` to `promptKeyframes.length` to avoid infinite loops

## Testing

### Test Case 1: Default Scene Durations
1. Switch to Dynamic Narrative mode
2. Add 3 keyframes (defaults to 0s, 5s, 10s)
3. **Expected**: Total duration = 15s (10s + 5s default final scene)
4. **Check**: Each scene gets its expected duration

### Test Case 2: Custom Final Scene Duration
1. Add 3 keyframes
2. Change Scene 3 duration to 10s
3. **Expected**: Total duration = 20s (0-5-10 keyframes + 10s final scene)
4. **Check**: Scene 3 gets full 10s, not truncated

### Test Case 3: Many Scenes
1. Add 5 keyframes (0s, 3s, 6s, 9s, 12s)
2. **Expected**: Total = 17s (12s + 5s)
3. **Check**: Final scene (Scene 5) gets at least 5s

### Test Case 4: User Adjustment Preserved
1. Add 2 keyframes
2. Set Scene 2 duration to 15s
3. Add a 3rd keyframe
4. **Expected**: Scene 2's 15s duration is preserved
5. **Check**: Auto-calculation doesn't override user settings

## Verification

Check browser console for these messages:
```
[Dynamic Mode] Auto-calculated total duration: 15s = 240 frames
[Dynamic Mode]   Last keyframe at 10s, added 5s for final scene
```

Check backend logs for correct chunk frames:
```
[Sequential] Chunk 1: frames 0-80 (80 frames) - Scene 1, NO overlap
[Sequential] Chunk 2: frames 80-160 (80 frames) - Scene 2, NO overlap
[Sequential] Chunk 3: frames 160-240 (80 frames) - Scene 3, NO overlap
```

## Related Files

- **Frontend**: `comfyui-web-app/frontend/src/components/ParameterControls.tsx`
- **Backend**: `comfyui-web-app/backend/src/services/sequentialProcessor.ts` (no changes needed)
- **Types**: `comfyui-web-app/shared/types/api.ts` (no changes needed)

## Notes

- The UI shows individual scene durations calculated from keyframe differences
- User can manually adjust any scene duration, which cascades to subsequent scenes
- Final scene duration can be adjusted and updates total video frames
- This fix ensures the auto-calculation includes the final scene's duration
