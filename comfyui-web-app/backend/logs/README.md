# Backend Generation Logs

This directory contains detailed logs of all video generation sessions.

## What's in these logs?

Each log file contains:
- **Video generation requests** (model, resolution, frames, etc.)
- **Sequential processing details** (chunks, frame ranges)
- **HYBRID MODE activation** (latent patching + I2V frame conditioning)
- **Frame extraction logs** (for Image-to-Video mode)
- **Error messages and warnings**
- **Performance metrics and timing**

## Log file naming

Logs are named with timestamps: `comfyui-backend-YYYY-MM-DDTHH-MM-SS.log`

Each backend restart creates a new log file.

## How to use these logs

### Debugging "I2V not working"

Look for these key messages:
```
[Sequential] 🔥 HYBRID MODE VALIDATION for chunk X:
[Sequential] ✅ HYBRID MODE ACTIVATED for chunk X
[Sequential] 🖼️ Extracting last frame from chunk X
[Sequential] ✅ lastFrameImage set to: "last_frame_XXXXX.png"
```

If you see these messages, **I2V mode IS working!**

### Debugging frame extraction issues

Look for:
```
[ExtractFrame] 🎬 Extracting frame (8 frames before end) from: ...
[ExtractFrame] ✅ Frame extracted successfully
```

### Debugging latent patching

Look for:
```
[Sequential] 🔍 DEBUG: chunkLatents array now has X items
[WAN] 🧬 MODE: HYBRID I2V + LATENT PATCHING
```

## Common issues

### "I don't see [Sequential] logs in the Backend API window"

The logs ARE appearing - they're just mixed with other messages. Use `Ctrl+F` to search for:
- `[Sequential]`
- `[HYBRID MODE]`
- `[ExtractFrame]`
- `[I2V]`

### "The console scrolls too fast"

All logs are saved to these files! You can review them at any time, even after generation completes.

### "I want to share my logs for debugging"

Just zip this entire `logs/` directory and share it. Each file is a complete session log.

## Need help?

Check the most recent log file (sorted by date) to see what happened in your last generation session.
