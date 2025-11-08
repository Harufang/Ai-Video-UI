# I2V Diagnostic Checklist

## Current Status: UNCONFIRMED

The I2V implementation has been coded, but we need to verify it's actually working.

## To Verify I2V is Working:

### 1. Check Backend Logs (CRITICAL)
When generating a multi-chunk video, the **backend console** (where you ran `npm start`) MUST show:

**For Chunk 1 (T2V - expected):**
```
[Sequential] 🎬 Chunk 1: Using Text-to-Video (T2V) mode (first chunk)
[WAN]   🎨 I2V Image Path: NONE
[WAN] ❌ Node 100 (LoadImage): NOT PRESENT (T2V mode)
[WAN] ❌ Node 106 (I2V): NOT PRESENT (T2V mode)
[WAN]    add_noise: enable ← T2V: Start from noise
```

**For Chunk 2 (I2V - REQUIRED):**
```
[Sequential] ✅ lastFrameImage set to: "last_frame_XXXXX.png"
[Sequential] ✅ Chunk 2: Using previously extracted frame: last_frame_XXXXX.png
[SequentialProcessor] 🖼️  Chunk 2: I2V frame conditioning
[WAN]   🎨 I2V Image Path: last_frame_XXXXX.png    ← MUST NOT BE "NONE"!
[WAN] 🎨 CREATING I2V NODES
[WAN]   ✅ Node 100 (LoadImage): image="last_frame_XXXXX.png"
[WAN]   ✅ Node 106 (I2V): start_image=[100, 0]
[WAN]    add_noise: disable ← I2V: Start from encoded image    ← MUST BE "disable"!
```

### 2. Check ComfyUI Execution (Secondary)
In ComfyUI console or web UI, nodes 100 and 106 MUST execute for chunk 2+:
- Node 100: LoadImage
- Node 106: Wan22FirstLastFrameToVideoLatent

If these nodes are missing, I2V is NOT being used.

### 3. Visual Check (Final Verification)
- Chunk 1: Can be noisy (T2V from scratch)
- Chunk 2+: Should show clear continuity from previous chunk's last frame
- No hard cuts between chunks
- Consistent scene/composition across chunk boundaries

---

## Known Issues Fixed (In Code, Unverified):

1. ✅ Custom node returns clean latent (no noise_mask)
2. ✅ Workflow sets `add_noise: disable` for I2V
3. ✅ Frame extraction uses `-sseof -1` (works correctly)
4. ✅ Frame extraction throws error if fails (no silent failures)
5. ✅ Video stitching uses re-encoding for precise trimming
6. ✅ Comprehensive logging added throughout pipeline

---

## If I2V Still Not Working:

### Symptoms & Diagnosis:

**Symptom 1:** Backend logs show `I2V Image Path: NONE` for chunk 2
- **Cause:** Frame extraction failing or `lastFrameImage` not being set
- **Check:** Look for `[ExtractFrame] ❌` error messages
- **Fix:** Share the exact error from backend console

**Symptom 2:** Backend logs show image_path but nodes 100/106 not created
- **Cause:** Workflow generation bug
- **Check:** Look at `[WAN] 🔍 FINAL WORKFLOW VERIFICATION` output
- **Fix:** Share the verification output

**Symptom 3:** Nodes 100/106 created but still noisy/no continuity
- **Cause:** Custom node issue or sampler settings
- **Check:** ComfyUI console for custom node errors
- **Fix:** Share ComfyUI console output

**Symptom 4:** Video generation stops after chunk 1
- **Cause:** Frame extraction throwing error (new strict mode)
- **Check:** Look for error in backend console
- **Fix:** Share the exact error message

---

## What You Need to Share:

**DO NOT share** `output.txt` - it only has websocket messages

**DO share:**
1. Backend console output (where you ran `npm start`)
   - Look for the logs listed in section 1 above
   - Copy the entire output for chunk 1 and chunk 2

2. If generation fails, the exact error message

3. Visual description: What exactly are you seeing?
   - "Noise throughout" = T2V being used (I2V broken)
   - "No continuity" = Chunks don't connect (I2V broken)
   - "Hard cut at transition" = Stitching issue (different problem)

---

## Quick Test:

Run a 2-chunk video (e.g., 160 frames @ 80 frames/chunk)
Watch backend console for the critical logs above.

If you see `I2V Image Path: NONE` for chunk 2, I2V is NOT working.
If you see `I2V Image Path: last_frame_XXX.png`, I2V IS configured correctly.

Visual result will confirm if it's actually functioning.
