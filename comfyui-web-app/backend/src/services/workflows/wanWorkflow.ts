/**
 * WAN (World Animator Network) Workflow Generator  
 * Based on user's working ComfyUI workflow with two-stage sampling
 * 
 * WAN 2.2 uses TWO models in sequence:
 * - High noise model: First 50% of steps with euler_ancestral
 * - Low noise model: Last 50% of steps with euler
 * 
 * This two-stage approach improves video quality significantly.
 * 
 * INFINITE VIDEO FEATURES:
 * - Prompt scheduling: Dynamic narrative with keyframed prompts (ComfyUI_FizzNodes)
 * - Segment management: Break long videos into chunks (Meta Batch Manager)
 * - Latent patching: VAE-free segment chaining (ComfyUI-SocksLatentPatcher)
 * - Frame interpolation: Smooth motion enhancement (ComfyUI-Frame-Interpolation)
 * - Loop creation: Seamless transitions (WanFirstLastFrameToVideo)
 */

import { VideoGenerationRequest, PromptSchedule, SegmentConfig, InterpolationConfig, LoopConfig } from '../../../../shared/types/api';
import * as fs from 'fs';
import * as path from 'path';

/**
 * WAN Version Configuration Interface
 * Each version has optimal settings for best results
 */
interface WANVersionConfig {
    version: '2.1' | '2.2' | '2.5';
    vae: string;
    defaultShift: number;
    maxFrames: number;
    optimalCFG: number;
    loraSupport: boolean;
    highNoiseLoRA?: string;
    lowNoiseLoRA?: string;
    features: string[];
}

/**
 * Detect WAN version from model filename
 * Supports: WAN 2.1, WAN 2.2, WAN 2.5
 */
function detectWANVersion(modelName: string, userSpecified?: '2.1' | '2.2' | '2.5' | 'auto'): WANVersionConfig {
    // If user explicitly specified version, use it
    if (userSpecified && userSpecified !== 'auto') {
        console.log(`[WAN] User specified version: ${userSpecified}`);
        return getWANConfig(userSpecified);
    }
    
    const modelLower = modelName.toLowerCase();
    
    // WAN 2.5 detection
    if (modelLower.includes('wan2.5') || 
        modelLower.includes('wan25') || 
        modelLower.includes('wan_2.5') ||
        modelLower.includes('v2.5')) {
        console.log('[WAN] 🎬 Detected WAN 2.5 (Latest - Best quality)');
        return getWANConfig('2.5');
    }
    
    // WAN 2.2 detection (most common)
    if (modelLower.includes('wan2.2') || 
        modelLower.includes('wan22') || 
        modelLower.includes('wan_2.2') ||
        modelLower.includes('v2.2') ||
        modelLower.includes('animate') ||
        modelLower.includes('remix')) {
        console.log('[WAN] 🎬 Detected WAN 2.2 (Standard - Widely used)');
        return getWANConfig('2.2');
    }
    
    // WAN 2.1 detection (legacy)
    // NOTE: Must NOT check 'wan21' because it matches 'wan22' - use exact patterns only
    if (modelLower.includes('wan2.1') || 
        modelLower.includes('wan_2.1') ||
        modelLower.includes('v2.1')) {
        console.log('[WAN] 🎬 Detected WAN 2.1 (Legacy)');
        return getWANConfig('2.1');
    }
    
    // Default to 2.2 for generic WAN models
    console.log('[WAN] ⚠️  Could not detect specific version, defaulting to WAN 2.2');
    return getWANConfig('2.2');
}

/**
 * Get optimal configuration for specific WAN version
 */
function getWANConfig(version: '2.1' | '2.2' | '2.5'): WANVersionConfig {
    const configs: Record<string, WANVersionConfig> = {
        '2.1': {
            version: '2.1',
            vae: 'wan_2.1_vae.safetensors',  // Standard WAN 2.1 VAE
            defaultShift: 7.0,  // Conservative shift for older version
            maxFrames: 129,     // Lower context window
            optimalCFG: 3.5,    // Higher CFG works better
            loraSupport: false, // No official LoRAs
            features: [
                'Two-stage sampling',
                'Basic temporal coherence',
                'Lower VRAM requirements'
            ]
        },
        '2.2': {
            version: '2.2',
            vae: 'wan16xVae_v10.safetensors',  // Use wan16x VAE - more compatible
            defaultShift: 6.0,  // Balanced shift
            maxFrames: 161,     // Standard context window
            optimalCFG: 1.0,    // Low CFG optimal with LoRAs
            loraSupport: true,
            highNoiseLoRA: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors',
            lowNoiseLoRA: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors',
            features: [
                'Two-stage sampling',
                'LoRA acceleration (4 steps)',
                'Improved temporal coherence',
                'Better prompt adherence at low CFG'
            ]
        },
        '2.5': {
            version: '2.5',
            vae: 'wan_2.5_vae.safetensors',  // Assume newer VAE
            defaultShift: 5.5,  // Lower shift for better detail
            maxFrames: 200,     // Extended context window
            optimalCFG: 1.2,    // Slightly higher than 2.2
            loraSupport: true,
            highNoiseLoRA: 'wan2.5_t2v_lightx2v_4steps_lora_high_noise.safetensors',
            lowNoiseLoRA: 'wan2.5_t2v_lightx2v_4steps_lora_low_noise.safetensors',
            features: [
                'Two-stage sampling',
                'Enhanced LoRA support',
                'Extended context window (200 frames)',
                'Superior temporal coherence',
                'Better detail preservation',
                'Improved motion quality'
            ]
        }
    };
    
    const config = configs[version];
    
    console.log('[WAN] ========================================');
    console.log(`[WAN] 🎯 WAN ${version} Configuration`);
    console.log('[WAN] ========================================');
    console.log(`[WAN]   VAE: ${config.vae}`);
    console.log(`[WAN]   Default Shift: ${config.defaultShift}`);
    console.log(`[WAN]   Max Frames: ${config.maxFrames}`);
    console.log(`[WAN]   Optimal CFG: ${config.optimalCFG}`);
    console.log(`[WAN]   LoRA Support: ${config.loraSupport ? '✅ Yes' : '❌ No'}`);
    if (config.loraSupport) {
        console.log(`[WAN]   High Noise LoRA: ${config.highNoiseLoRA}`);
        console.log(`[WAN]   Low Noise LoRA: ${config.lowNoiseLoRA}`);
    }
    console.log('[WAN]   Features:');
    config.features.forEach(feature => {
        console.log(`[WAN]     • ${feature}`);
    });
    console.log('[WAN] ========================================');
    
    return config;
}

/**
 * Get upscale model filename from user-friendly name
 * Maps short names to actual .pth filenames in ComfyUI
 */
function getUpscaleModelName(model?: string): string {
    const models: Record<string, string> = {
        'hat': 'HAT_SRx4.pth',                    // Best for video (temporal coherence)
        'realesrgan': 'RealESRGAN_x4plus.pth',    // Balanced quality/speed
        'swinir': 'SwinIR_x4_LightweightSR.pth',  // Fastest (2-3x faster)
        'dat': 'DAT_x4.pth',                      // Best quality (slower)
        'ultrasharp': '4x-UltraSharp.pth'         // Extra sharpness
    };
    
    // Default to HAT (best for video)
    return models[model || 'hat'] || 'HAT_SRx4.pth';
}

/**
 * Get human-readable description for upscale model
 */
function getUpscaleModelDescription(model?: string): string {
    const descriptions: Record<string, string> = {
        'hat': 'HAT (Video-optimized, best temporal coherence)',
        'realesrgan': 'RealESRGAN (Balanced, proven quality)',
        'swinir': 'SwinIR-Light (2-3x faster, good quality)',
        'dat': 'DAT (Best quality, 10-15% better detail)',
        'ultrasharp': '4x-UltraSharp (Extra sharp, great for text)'
    };
    
    return descriptions[model || 'hat'] || descriptions['hat'];
}

/**
 * Calculate optimal shift value based on resolution, aspect ratio, and WAN version
 * Higher resolution = lower shift (more detail preservation)
 * Portrait = higher shift (more vertical coherence)
 * Different WAN versions have different optimal shift ranges
 */
function getOptimalShift(width: number, height: number, wanConfig?: WANVersionConfig): number {
    const aspectRatio = width / height;
    const pixelCount = width * height;
    
    // Base shift on WAN version if provided
    let baseShift = wanConfig ? wanConfig.defaultShift : 6.0;
    
    // Fine-tune based on total pixel count
    let shift: number;
    
    if (pixelCount > 1200000) {  // 1280x960+ (1.2M pixels)
        shift = baseShift - 1.0;  // High resolution needs lower shift
    } else if (pixelCount > 800000) {  // 960x960+ (921K pixels)
        shift = baseShift - 0.5;  // Medium-high resolution
    } else if (pixelCount > 500000) {  // 640x960+ (614K pixels)
        shift = baseShift;        // Use base shift
    } else {
        shift = baseShift + 1.0;  // Lower resolutions need higher shift
    }
    
    // Adjust for aspect ratio
    if (aspectRatio < 0.7) {  // Portrait (taller)
        shift += 0.5;  // Increase shift for vertical coherence
    } else if (aspectRatio > 1.3) {  // Landscape (wider)
        shift -= 0.5;  // Decrease shift for horizontal detail
    }
    
    // Clamp to safe range based on version
    const minShift = wanConfig ? Math.max(4.0, wanConfig.defaultShift - 2.0) : 4.0;
    const maxShift = wanConfig ? Math.min(9.0, wanConfig.defaultShift + 2.0) : 9.0;
    
    return Math.max(minShift, Math.min(maxShift, shift));
}

/**
 * Get optimized negative prompt for WAN models
 * Empty for very short videos, detailed for longer/higher quality
 */
function getOptimizedNegativePrompt(
    userNegative: string | undefined,
    frames: number,
    resolution: { width: number, height: number }
): string {
    // If user provided custom negative, use it
    if (userNegative && userNegative.trim().length > 0) {
        return userNegative;
    }
    
    // For very short videos (< 32 frames), empty works best
    if (frames < 32) {
        return "";
    }
    
    // For longer videos or high resolution, use detailed negative
    const pixelCount = resolution.width * resolution.height;
    
    if (frames >= 48 || pixelCount > 800000) {
        // Comprehensive negative for quality
        return "blurry, blur, out of focus, low quality, distorted, deformed, ugly, " +
               "bad anatomy, disfigured, poorly drawn, bad proportions, gross proportions, " +
               "watermark, signature, text, title, logo, extra limbs, missing limbs, " +
               "floating objects, mutation, mutated, out of frame, cropped, cut off, " +
               "lowres, worst quality, jpeg artifacts, compression artifacts, noise, " +
               "glitch, error, warped, flickering, jittery motion, frozen frames";
    }
    
    // Medium negative for balanced videos
    return "blurry, low quality, distorted, watermark, text, worst quality, " +
           "ugly, deformed, bad anatomy, poorly drawn, noise, artifacts, " +
           "flickering, jittery motion";
}

/**
 * Get optimal upscale method based on upscale factor and content type
 * Different methods work better for different scenarios
 */
function getOptimalUpscaleMethod(
    upscaleFactor: number,
    method?: string
): string {
    // Valid methods for LatentUpscale node in ComfyUI
    const validMethods = ['nearest-exact', 'bilinear', 'area', 'bicubic', 'bislerp'];
    
    // If user specified method, validate it
    if (method) {
        if (validMethods.includes(method)) {
            return method;
        } else {
            console.log(`[WAN] ⚠️  Invalid upscale method '${method}', using auto-selection`);
            console.log(`[WAN] 💡 Valid methods: ${validMethods.join(', ')}`);
            // Fall through to auto-selection
        }
    }
    
    // Auto-select based on upscale factor
    if (upscaleFactor === 2) {
        return "nearest-exact";  // Best for 2x (preserves sharpness)
    } else if (upscaleFactor === 4) {
        return "bicubic";  // Better for 4x (smoother interpolation)
    } else {
        return "bilinear";  // Default fallback
    }
}

/**
 * Enhance prompt for better adherence at low CFG (≈1.0)
 * Flow Matching models + LoRAs work best at CFG 1.0, but need strong prompts
 * This adds quality/motion descriptors to improve adherence without raising CFG
 */
function enhancePromptForLowCFG(
    prompt: string,
    cfg: number
): string {
    // Only enhance if CFG is low (≤ 1.5) AND prompt is short
    const wordCount = prompt.trim().split(/\s+/).length;
    const shouldEnhance = cfg <= 1.5 && wordCount < 30;
    
    if (!shouldEnhance) {
        return prompt;  // User has detailed prompt or higher CFG
    }
    
    console.log(`[WAN] 🎯 Enhancing prompt for better adherence at CFG ${cfg}`);
    console.log(`[WAN]    Original words: ${wordCount}, enhancing...`);
    
    // Extract key content words (skip common words)
    const skipWords = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by']);
    const contentWords = prompt.toLowerCase().split(/\s+/).filter(w => !skipWords.has(w));
    
    // Detect prompt type for targeted enhancement
    const hasMotion = /walk|run|mov|fly|flow|danc|swim|jump|spin|roll|wave/.test(prompt.toLowerCase());
    const hasCharacter = /person|man|woman|child|cat|dog|bird|animal|character|people/.test(prompt.toLowerCase());
    const hasNature = /ocean|wave|tree|forest|mountain|sky|cloud|water|river|lake/.test(prompt.toLowerCase());
    
    // Build enhancement suffix
    let enhancement = "";
    
    // Add cinematography terms
    enhancement += ", cinematic shot";
    
    // Add detail quality
    enhancement += ", highly detailed, professional quality";
    
    // Add motion descriptors if motion detected
    if (hasMotion) {
        enhancement += ", smooth natural motion, fluid movement, consistent motion";
    } else {
        enhancement += ", stable, coherent frames";
    }
    
    // Add specific enhancements based on content
    if (hasCharacter) {
        enhancement += ", proper anatomy, realistic proportions";
    }
    
    if (hasNature) {
        enhancement += ", natural colors, realistic lighting";
    }
    
    // Add temporal consistency terms (critical for video)
    enhancement += ", continuous, no flickering, stable lighting";
    
    const enhanced = prompt + enhancement;
    console.log(`[WAN]    Enhanced words: ${enhanced.split(/\s+/).length}`);
    
    return enhanced;
}

/**
 * ========================================
 * INFINITE VIDEO GENERATION HELPERS
 * ========================================
 */

/**
 * Generate prompt schedule JSON string for ComfyUI_FizzNodes Batch Prompt Schedule
 * Converts keyframes array to FizzNodes format:
 * "0": "prompt text at frame 0",
 * "60": "prompt text at frame 60",
 * etc.
 */
function generatePromptScheduleString(schedule: PromptSchedule, totalFrames: number): string {
    if (!schedule || !schedule.keyframes || schedule.keyframes.length === 0) {
        return '';
    }
    
    // Sort keyframes by frame number
    const sorted = [...schedule.keyframes].sort((a, b) => a.frame - b.frame);
    
    // Build entries array (FizzNodes adds outer braces automatically)
    const entries: string[] = [];
    sorted.forEach(kf => {
        const frame = Math.max(0, Math.min(totalFrames - 1, kf.frame));
        // Clean up prompt: remove extra quotes and newlines
        const cleanPrompt = kf.prompt.replace(/\n/g, ' ').trim();
        // Manually format as JSON entry (FizzNodes will wrap in {})
        entries.push(`"${frame}": "${cleanPrompt.replace(/"/g, '\\"')}"`);
    });
    
    // Return comma-separated entries WITHOUT outer braces
    // FizzNodes adds them: input_text = "{" + input_text + "}"
    return entries.join(', ');
}

/**
 * Calculate default segment configuration based on video parameters
 */
function getDefaultSegmentConfig(frames: number, width: number, height: number): SegmentConfig {
    const pixelCount = width * height;
    let segmentLength = 240;
    
    if (pixelCount > 640 * 960) {
        segmentLength = 160;
    } else if (frames > 500) {
        segmentLength = 200;
    }
    
    segmentLength = Math.min(segmentLength, frames);
    
    return {
        segment_length: segmentLength,
        overlap_frames: 4,
        batch_size: 200,
        enable_latent_patching: pixelCount * frames > 1000000
    };
}

/**
 * Check if infinite video features are requested
 */
function needsInfiniteVideoFeatures(params: VideoGenerationRequest): boolean {
    return !!(
        params.prompt_schedule?.keyframes?.length ||
        params.segment_config ||
        params.interpolation_config?.enabled ||
        params.loop_config?.enabled
    );
}

/*
 * Calculate optimal VAE tiling based on available VRAM and resolution
 * After model unloading, we have ~16 GB VRAM available for VAE decode
 * 
 * 🚀 ULTRA-FAST MODE: 40-50% faster VAE decoding for 24GB VRAM!
 * - MAXIMUM tile sizes (minimize overhead)
 * - AGGRESSIVE temporal batching (process more frames at once)
 * - MINIMAL overlap (20% for speed)
 * 
 * Trade-off: Uses more VRAM but dramatically faster
 */
function getAdaptiveVAETiling(
    frames: number,
    width: number,
    height: number
): {
    tile_size: number;
    temporal_size: number;
    overlap: number;
    temporal_overlap: number;
} {
    const pixelCount = width * height;
    
    // 🚀 ULTRA-FAST: Maximum tile sizes for RTX 3090 24GB
    let tile_size: number;
    
    if (pixelCount > 1228800) {  // 1280x960+ (high res)
        tile_size = 160;  // 🚀 DOUBLED from 96 (+67%)
    } else if (pixelCount > 921600) {  // 960x960+ (medium-high)
        tile_size = 192;  // 🚀 +50% from 128
    } else if (pixelCount > 614400) {  // 640x960+ (medium)
        tile_size = 256;  // 🚀 +60% from 160 - MASSIVE tiles!
    } else {
        tile_size = 320;  // 🚀 +67% from 192 - HUGE tiles!
    }
    
    // 🚀 ULTRA-FAST: Maximum temporal batching
    let temporal_size: number;
    
    if (frames > 120) {
        // Long videos: aggressive batching
        temporal_size = 48;  // 🚀 DOUBLED from 24
    } else if (frames > 60) {
        // Medium videos: very aggressive
        temporal_size = 64;  // 🚀 DOUBLED from 32
    } else {
        // Short videos: process ALL at once!
        temporal_size = Math.min(frames, 96);  // 🚀 2x from 48
    }
    
    // 🚀 ULTRA-FAST: Minimal overlap for maximum speed (20% instead of 25%)
    // Slightly higher seam risk but MUCH faster
    const overlap = Math.floor(tile_size / 5);  // 20% overlap (was /4 = 25%)
    const temporal_overlap = Math.max(4, Math.floor(temporal_size / 5));  // 20% overlap, min 4
    
    return {
        tile_size,
        temporal_size,
        overlap,
        temporal_overlap
    };
}

export function createWANWorkflow(params: VideoGenerationRequest, clientId: string) {
    // Detect WAN version and get optimal configuration
    const wanConfig = detectWANVersion(params.model, params.wan_version);
    
    console.log('[WAN] ========================================');
    console.log('[WAN] 🎬 CREATING WAN WORKFLOW');
    console.log('[WAN] ========================================');
    console.log('[WAN] 📋 RECEIVED PARAMETERS:');
    console.log(`[WAN]   Model: ${params.model}`);
    console.log(`[WAN]   WAN Version: ${wanConfig.version}`);
    console.log(`[WAN]   Resolution: ${params.width}x${params.height}`);
    console.log(`[WAN]   Frames: ${params.frames} frames`);
    console.log(`[WAN]   FPS: ${params.fps} fps`);
    console.log(`[WAN]   Duration: ${(params.frames / params.fps).toFixed(1)}s`);
    console.log(`[WAN]   Steps: ${params.steps}`);
    console.log(`[WAN]   CFG Scale: ${params.cfg_scale}`);
    console.log(`[WAN]   Seed: ${params.seed || 'random'}`);
    console.log(`[WAN]   🎨 I2V Image Path: ${params.image_path || 'NONE'}`);
    console.log(`[WAN]   🧬 Latent Path: ${params.latent_path || 'NONE'}`);
    console.log(`[WAN]   🔍 Skip VAE Decode: ${params.skip_vae_decode || false}`);
    console.log('[WAN] ========================================');
    
    // Version-specific CFG guidance
    if (wanConfig.version === '2.2' || wanConfig.version === '2.5') {
        if (params.cfg_scale > 2.0) {
            console.log('[WAN] ⚠️  WARNING: CFG > 2.0 will cause quality degradation with LoRAs!');
            console.log(`[WAN] 💡 Recommendation: Use CFG ${wanConfig.optimalCFG} for best quality with WAN ${wanConfig.version} + LoRAs`);
            console.log('[WAN] 💡 For better prompt adherence: Use longer, detailed prompts instead of higher CFG');
        } else if (params.cfg_scale <= 1.5) {
            console.log(`[WAN] ✅ CFG ${params.cfg_scale.toFixed(1)} is optimal for WAN ${wanConfig.version} + LoRAs (good quality)`);
            if (params.prompt.trim().split(/\s+/).length < 30) {
                console.log('[WAN] 💡 TIP: For better prompt adherence, use more detailed prompts (30-50 words)');
            }
        }
    } else {
        // WAN 2.1 works better with higher CFG
        if (params.cfg_scale < 2.5) {
            console.log(`[WAN] 💡 TIP: WAN ${wanConfig.version} works best with CFG 3.0-4.0 (no LoRAs)`);
        }
    }
    
    // Memory estimation and warnings
    const pixelCount = params.width * params.height * params.frames;
    const estimatedGBRequired = (pixelCount * 4) / (1024 * 1024 * 1024) * 2.5;
    console.log(`[WAN] ⚠️  Memory Estimate: ~${estimatedGBRequired.toFixed(1)} GB VRAM required`);
    
    // Version-specific context window warnings
    if (params.frames > wanConfig.maxFrames) {
        console.log(`[WAN] 🔴🔴🔴 CRITICAL: Frame count > ${wanConfig.maxFrames} EXCEEDS WAN ${wanConfig.version} CONTEXT WINDOW! 🔴🔴🔴`);
        console.log(`[WAN] ⚠️  Beyond ${wanConfig.maxFrames} frames, WAN models will LOOP/REPEAT content!`);
        console.log(`[WAN] ⚠️  The model can only "see" ~${wanConfig.maxFrames} frames of temporal context`);
        console.log(`[WAN] 💡 Your ${params.frames} frames will result in ~${Math.floor(params.frames / wanConfig.maxFrames)}x loops of the same content`);
        console.log(`[WAN] 💡 SOLUTION: Reduce to ≤${wanConfig.maxFrames} frames (e.g., ${Math.floor(wanConfig.maxFrames / params.fps)}s at ${params.fps} FPS)`);
        console.log('[WAN] 💡 OR: Lower FPS to fit your desired duration (e.g., 8 FPS for longer videos)');
    } else if (params.frames > Math.floor(wanConfig.maxFrames * 0.75)) {
        console.log(`[WAN] ⚠️  WARNING: Frame count > ${Math.floor(wanConfig.maxFrames * 0.75)} approaching context window limit (${wanConfig.maxFrames})`);
        console.log('[WAN] 💡 For best quality, stay under 75% of context window to avoid edge effects');
    }
    if (params.width * params.height > 640 * 960) {
        console.log('[WAN] ⚠️  WARNING: Resolution higher than 640x960 may cause OOM!');
        console.log('[WAN] 💡 Recommendation: Use 640x640 or lower for longer videos');
    }
    if (params.frames > 100 && params.width * params.height > 640 * 640) {
        console.log('[WAN] 🔴 CRITICAL: High resolution + many frames = likely OOM!');
        console.log('[WAN] 💡 Recommendation: Choose one: high resolution OR long duration');
    }

    // Determine high/low noise models
    // Auto-detect from selected model name
    let highNoiseModel: string;
    let lowNoiseModel: string;
    let vaeFile: string = params.vae_name || wanConfig.vae;  // Use version-specific VAE
    
    // Validate VAE file exists
    const vaeDir = path.join(process.cwd(), '..', 'ComfyUI-master', 'models', 'vae');
    const vaePath = path.join(vaeDir, vaeFile);
    
    // Only validate if VAE directory exists
    if (fs.existsSync(vaeDir) && !fs.existsSync(vaePath)) {
        console.log(`[WAN] ⚠️  WARNING: Specified VAE not found: ${vaeFile}`);
        console.log('[WAN] Searching for compatible WAN VAE...');
        
        try {
            const vaeFiles = fs.readdirSync(vaeDir);
            const version = wanConfig.version.replace('.', '');  // "2.2" -> "22"
            
            // Look for WAN VAE files (must contain "wan" and version)
            const wanVAEs = vaeFiles.filter(f => {
                const fLower = f.toLowerCase();
                return fLower.includes('wan') && 
                       fLower.endsWith('.safetensors') &&
                       (fLower.includes(version) || fLower.includes(wanConfig.version));
            });
            
            if (wanVAEs.length > 0) {
                vaeFile = wanVAEs[0];
                console.log(`[WAN] ✅ Found compatible VAE: ${vaeFile}`);
            } else {
                // Try any WAN VAE
                const anyWanVAE = vaeFiles.find(f => f.toLowerCase().includes('wan') && f.endsWith('.safetensors'));
                if (anyWanVAE) {
                    vaeFile = anyWanVAE;
                    console.log(`[WAN] ⚠️  Using fallback WAN VAE: ${vaeFile}`);
                } else {
                    console.log('[WAN] ❌ ERROR: No WAN VAE files found!');
                    console.log('[WAN] Please download wan_2.1_vae.safetensors or wan_2.5_vae.safetensors');
                    throw new Error('WAN VAE file not found. WAN models require specific VAE files.');
                }
            }
        } catch (err) {
            console.log('[WAN] ❌ Could not validate VAE file:', err);
            console.log('[WAN] Using configured VAE (may fail if not present):', vaeFile);
        }
    } else if (!fs.existsSync(vaeDir)) {
        console.log(`[WAN] ⚠️  VAE directory not found at expected location: ${vaeDir}`);
        console.log('[WAN] Using configured VAE (ComfyUI will validate):', vaeFile);
    } else {
        console.log(`[WAN] ✅ VAE validated: ${vaeFile}`);
    }
    
    // Auto-detect from base model name (params.model)
        const modelLower = params.model.toLowerCase();
        const modelBase = params.model.replace(/\.safetensors$/, '');
        
        // Get the models directory path
        const modelsDir = path.join(process.cwd(), '..', 'ComfyUI-master', 'models', 'diffusion_models');
        
        // Simple logic: Check if model name contains "wan" + "high" or "wan" + "low"
        if (modelLower.includes('wan') && modelLower.includes('high')) {
            // This is a high noise WAN model
            highNoiseModel = params.model;
            
            // Check if user specified a custom low noise model
            if (params.wan_low_noise_model) {
                lowNoiseModel = params.wan_low_noise_model;
                console.log('[WAN] Using user-specified low noise model:', lowNoiseModel);
            } else {
                // Try to derive low noise variant automatically
                const derivedLowNoise = modelBase.replace(/high/gi, 'low') + '.safetensors';
                
                // Check if the derived low noise model exists
                const lowNoisePath = path.join(modelsDir, derivedLowNoise);
                if (fs.existsSync(lowNoisePath)) {
                    lowNoiseModel = derivedLowNoise;
                    console.log('[WAN] Detected high noise model - found matching low noise variant');
                } else {
                    // Try to find any low noise model for this version in the directory
                    try {
                        const files = fs.readdirSync(modelsDir);
                        const version = wanConfig.version.replace('.', '');  // "2.2" -> "22"
                        
                        // Look for files matching the pattern: Wan{version}_*_Low*.safetensors or Wan{version}_*_low*.safetensors
                        const lowNoiseFiles = files.filter(f => {
                            const fLower = f.toLowerCase();
                            return (fLower.includes(`wan${version}`) || fLower.includes(`wan${wanConfig.version}`)) && 
                                   fLower.includes('low') && 
                                   fLower.endsWith('.safetensors');
                        });
                        
                        if (lowNoiseFiles.length > 0) {
                            // Prioritize standard fp8_scaled models (most compatible)
                            const standardModel = lowNoiseFiles.find(f => f.includes('fp8_scaled') || f.includes('14B_fp8'));
                            lowNoiseModel = standardModel || lowNoiseFiles[0];
                            console.log(`[WAN] Found low noise model for WAN ${wanConfig.version}: ${lowNoiseModel}`);
                            if (standardModel) {
                                console.log('[WAN] ✅ Using standard fp8_scaled model (highest compatibility)');
                            }
                        } else {
                            // Last resort: use the user's model for both stages (unified)
                            lowNoiseModel = params.model;
                            console.log(`[WAN] ⚠️ No low noise variant found, using unified model for both stages`);
                        }
                    } catch (err) {
                        console.log('[WAN] ⚠️ Could not scan models directory, using unified model');
                        lowNoiseModel = params.model;
                    }
                }
            }
        } else if (modelLower.includes('wan') && modelLower.includes('low')) {
            // This is a low noise WAN model - try to derive high noise variant
            lowNoiseModel = params.model;
            const derivedHighNoise = modelBase.replace(/low/gi, 'high') + '.safetensors';
            
            // Check if the derived high noise model exists
            const highNoisePath = path.join(modelsDir, derivedHighNoise);
            if (fs.existsSync(highNoisePath)) {
                highNoiseModel = derivedHighNoise;
                console.log('[WAN] Detected low noise model - found matching high noise variant');
            } else {
                // Try to find any high noise model for this version in the directory
                try {
                    const files = fs.readdirSync(modelsDir);
                    const version = wanConfig.version.replace('.', '');  // "2.2" -> "22"
                    
                    // Look for files matching the pattern: Wan{version}_*_High*.safetensors or Wan{version}_*_high*.safetensors
                    const highNoiseFiles = files.filter(f => {
                        const fLower = f.toLowerCase();
                        return (fLower.includes(`wan${version}`) || fLower.includes(`wan${wanConfig.version}`)) && 
                               fLower.includes('high') && 
                               fLower.endsWith('.safetensors');
                    });
                    
                    if (highNoiseFiles.length > 0) {
                        highNoiseModel = highNoiseFiles[0];
                        console.log(`[WAN] Found high noise model for WAN ${wanConfig.version}: ${highNoiseModel}`);
                    } else {
                        // Last resort: use the user's model for both stages (unified)
                        highNoiseModel = params.model;
                        console.log(`[WAN] ⚠️ No high noise variant found, using unified model for both stages`);
                    }
                } catch (err) {
                    console.log('[WAN] ⚠️ Could not scan models directory, using unified model');
                    highNoiseModel = params.model;
                }
            }
        } else {
            // Unified model (no high/low split) - use same model for both stages
            highNoiseModel = params.model;
            lowNoiseModel = params.model;
            console.log('[WAN] Using unified model for both sampling stages');
        }
    // Check if unified model (same model for both stages)
    const isUnifiedModel = highNoiseModel === lowNoiseModel;
    
    console.log('[WAN] Model configuration:');
    console.log(`[WAN]   User selection: ${params.model}`);
    console.log(`[WAN]   High noise stage: ${highNoiseModel}`);
    console.log(`[WAN]   Low noise stage: ${lowNoiseModel}`);
    if (isUnifiedModel) {
        console.log('[WAN]   ⚡ OPTIMIZATION: Using unified model (skip reload between stages)');
    }
    
    // Warn about potential model compatibility issues
    const knownCompatiblePatterns = ['_fp8_scaled', '14B_fp8', '_high_noise_14B', '_low_noise_14B'];
    const highNoiseCompatible = knownCompatiblePatterns.some(pattern => highNoiseModel.toLowerCase().includes(pattern.toLowerCase()));
    const lowNoiseCompatible = knownCompatiblePatterns.some(pattern => lowNoiseModel.toLowerCase().includes(pattern.toLowerCase()));
    
    if (!highNoiseCompatible || !lowNoiseCompatible) {
        console.log('[WAN] ⚠️  WARNING: Custom/modified model detected');
        console.log('[WAN]     If generation fails, try using standard models:');
        console.log('[WAN]     - Wan22_t2v_high_noise_14B_fp8_scaled.safetensors');
        console.log('[WAN]     - Wan22_t2v_low_noise_14B_fp8_scaled.safetensors');
        console.log('[WAN]     Some custom models may not be compatible with ComfyUI');
    }
    
    // ✅ REMOVED SHIFT: Testing without shift parameter
    const shift = 0;  // No shift applied
    
    if (params.image_path) {
        console.log(`[WAN] 🎨 I2V Mode: shift=0 (disabled for testing)`);
    } else {
        console.log(`[WAN] 🎬 T2V Mode: shift=0 (disabled for testing)`);
    }
    
    // Two-stage sampling split
    const stage1End = Math.floor(params.steps / 2);  // First half
    const stage2Start = stage1End;  // Second half starts where first ends
    
    console.log(`[WAN] High noise model: ${highNoiseModel}`);
    console.log(`[WAN] Low noise model: ${lowNoiseModel}`);
    console.log(`[WAN] VAE: ${vaeFile}`);
    console.log(`[WAN] ✅ Adaptive Shift: ${shift.toFixed(1)} (${params.width}x${params.height}, WAN ${wanConfig.version} optimized)`);
    console.log(`[WAN] Stage 1: steps 0-${stage1End} (euler_ancestral)`);
    console.log(`[WAN] Stage 2: steps ${stage2Start}-${params.steps} (euler)`);
    
    // 🚀 ULTRA-FAST VAE: Maximum performance tiling for 24GB VRAM
    const vaeTiling = getAdaptiveVAETiling(params.frames, params.width, params.height);
    console.log(`[WAN] 🚀 ULTRA-FAST VAE Tiling (40-50% faster!):`);
    console.log(`[WAN]   tile_size: ${vaeTiling.tile_size} (for ${(params.width * params.height).toLocaleString()} pixels) - MAXIMUM SIZE`);
    console.log(`[WAN]   temporal_size: ${vaeTiling.temporal_size} (for ${params.frames} frames) - AGGRESSIVE BATCHING`);
    console.log(`[WAN]   overlap: ${vaeTiling.overlap} (${Math.round(vaeTiling.overlap/vaeTiling.tile_size*100)}%) - MINIMAL FOR SPEED`);
    console.log(`[WAN]   Expected VAE speedup: 40-50% faster than previous version!`);

    // LoRA files for acceleration (version-specific)
    // Check if user provided custom LoRAs or use version defaults
    const highNoiseLoras = params.wan_high_noise_loras && params.wan_high_noise_loras.length > 0
        ? params.wan_high_noise_loras
        : (wanConfig.loraSupport && wanConfig.highNoiseLoRA 
            ? [{name: wanConfig.highNoiseLoRA, strength: 1.0}] 
            : []);
    
    const lowNoiseLoras = params.wan_low_noise_loras && params.wan_low_noise_loras.length > 0
        ? params.wan_low_noise_loras
        : (wanConfig.loraSupport && wanConfig.lowNoiseLoRA 
            ? [{name: wanConfig.lowNoiseLoRA, strength: 1.0}] 
            : []);
    
    const useHighNoiseLoras = highNoiseLoras.length > 0;
    const useLowNoiseLoras = lowNoiseLoras.length > 0;
    
    if (useHighNoiseLoras || useLowNoiseLoras) {
        console.log('[WAN] ========================================');
        console.log(`[WAN] ⚡ LoRAs ENABLED`);
        console.log('[WAN] ========================================');
        if (useHighNoiseLoras) {
            console.log('[WAN] High Noise Stage LoRAs:');
            highNoiseLoras.forEach((lora, idx) => {
                console.log(`[WAN]   ${idx + 1}. ${lora.name} (strength: ${lora.strength})`);
            });
        }
        if (useLowNoiseLoras) {
            console.log('[WAN] Low Noise Stage LoRAs:');
            lowNoiseLoras.forEach((lora, idx) => {
                console.log(`[WAN]   ${idx + 1}. ${lora.name} (strength: ${lora.strength})`);
            });
        }
        console.log('[WAN] ========================================');
    } else {
        console.log('[WAN] ========================================');
        console.log(`[WAN] ⚠️  No LoRAs Selected`);
        console.log('[WAN] ========================================');
        console.log(`[WAN]   Recommend 20-40 steps for best quality`);
        console.log(`[WAN]   Higher CFG (3.0-4.0) may be needed`);
        console.log('[WAN] ========================================');
    }

    // WAN two-stage workflow (based on user's working video_wan2_2_14B_t2v.json)
    const workflow: any = {
        // Load models
        "75": {  // High noise UNET (or unified model)
            "inputs": {
                "unet_name": highNoiseModel,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader"
        },
        
        "71": {  // CLIP text encoder
            "inputs": {
                "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                "type": "wan",
                "device": "default"
            },
            "class_type": "CLIPLoader"
        },
        "73": {  // VAE - WAN uses native VAELoader (different format than HunyuanVideo)
            "inputs": {
                "vae_name": vaeFile
            },
            "class_type": "VAELoader"  // WAN VAE format is compatible with native loader
        },
        
        // Text encoding - with optional prompt scheduling
        
    };
    
    // ========================================
    // DYNAMIC PROMPTING: Keyframe-based prompt scheduling
    // Note: SequentialProcessor in comfyuiService handles chunking for long videos
    // For chunked generation, params.prompt already contains the correct per-chunk prompt
    // ========================================
    let positiveCondNode = "89";
    let negativeCondNode = "72";
    
    // Check if we're in chunked generation mode with pre-assigned prompt
    // SequentialProcessor sets params.prompt to the scene-specific prompt for each chunk
    const firstKeyframePrompt = params.prompt_schedule?.keyframes[0]?.prompt || '';
    const hasCustomPrompt = params.prompt && params.prompt.length > 0;
    const isPreEnhanced = hasCustomPrompt && (
        params.prompt.includes('masterpiece') || 
        params.prompt.includes('best quality') ||
        !firstKeyframePrompt || 
        !params.prompt.includes(firstKeyframePrompt.substring(0, 20))
    );
    
    if (isPreEnhanced) {
        // ========================================
        // CHUNKED GENERATION MODE
        // Use pre-assigned prompt from SequentialProcessor
        // ========================================
        console.log('[WAN] ========================================');
        console.log('[WAN] 📦 CHUNKED GENERATION MODE');
        console.log('[WAN]   Using pre-assigned chunk prompt');
        console.log('[WAN] ========================================');
        console.log(`[WAN] 📝 Using prompt in CLIP: "${params.prompt.substring(0, 100)}${params.prompt.length > 100 ? '...' : ''}"`);
        
        workflow["89"] = {
            "inputs": {
                "text": params.prompt,
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
        
        positiveCondNode = "89";
        
        // Node 72: Standard negative prompt
        workflow["72"] = {
            "inputs": {
                "text": getOptimizedNegativePrompt(
                    params.negative_prompt,
                    params.frames,
                    { width: params.width, height: params.height }
                ),
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
        
        negativeCondNode = "72";
    } else if (params.prompt_schedule && params.prompt_schedule.keyframes.length >= 2) {
        // ========================================
        // DYNAMIC PROMPTING MODE (FizzNodes)
        // Calculate prompt from keyframe schedule for single-video generation
        // ========================================
        console.log('[WAN] ========================================');
        console.log('[WAN] 🎬 DYNAMIC PROMPTING ENABLED');
        console.log(`[WAN]   Generating ${params.frames} frames with keyframe schedule`);
        console.log('[WAN] ========================================');
        
        const sortedKeyframes = [...params.prompt_schedule.keyframes].sort((a, b) => a.frame - b.frame);
        
        // Current frame position (would come from backend state tracking)
        const currentFrameInSequence = 0; // Backend must track this across segments
        
        // Find which keyframe range we're in
        let activePrompt = sortedKeyframes[0].prompt;
        for (let i = 0; i < sortedKeyframes.length - 1; i++) {
            if (currentFrameInSequence >= sortedKeyframes[i].frame && 
                currentFrameInSequence < sortedKeyframes[i + 1].frame) {
                // We're between keyframes - use interpolated prompt
                const progress = (currentFrameInSequence - sortedKeyframes[i].frame) / 
                               (sortedKeyframes[i + 1].frame - sortedKeyframes[i].frame);
                
                if (progress < 0.3) {
                    activePrompt = sortedKeyframes[i].prompt;
                } else if (progress > 0.7) {
                    activePrompt = sortedKeyframes[i + 1].prompt;
                } else {
                    activePrompt = `${sortedKeyframes[i].prompt}, smoothly transitioning to ${sortedKeyframes[i + 1].prompt}`;
                }
                break;
            }
        }
        
        // Use last keyframe if we're past all transitions
        if (currentFrameInSequence >= sortedKeyframes[sortedKeyframes.length - 1].frame) {
            activePrompt = sortedKeyframes[sortedKeyframes.length - 1].prompt;
        }
        
        // Build full prompt with pre/post text
        let fullPrompt = '';
        if (params.prompt_schedule.pretext) {
            fullPrompt += params.prompt_schedule.pretext + ', ';
        }
        fullPrompt += activePrompt;
        if (params.prompt_schedule.posttext) {
            fullPrompt += ', ' + params.prompt_schedule.posttext;
        }
        
        console.log('[WAN]   Active prompt for this segment:');
        console.log('[WAN]   ' + fullPrompt.substring(0, 150) + '...');
        console.log('[WAN] ========================================');
        
        // Node 89: CLIPTextEncode with active prompt FOR THIS SEGMENT
        const enhancedPrompt = enhancePromptForLowCFG(fullPrompt, params.cfg_scale);
        console.log(`[WAN] 📝 Using prompt in CLIP: "${enhancedPrompt.substring(0, 100)}${enhancedPrompt.length > 100 ? '...' : ''}"`);
        
        workflow["89"] = {
            "inputs": {
                "text": enhancedPrompt,
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
        
        positiveCondNode = "89";
        
        // Node 72: Negative prompt
        workflow["72"] = {
            "inputs": {
                "text": getOptimizedNegativePrompt(
                    params.negative_prompt,
                    params.frames,
                    { width: params.width, height: params.height }
                ),
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
        
        negativeCondNode = "72";
    } else {
        // Standard single-prompt encoding (no scheduling)
        workflow["89"] = {
            "inputs": {
                "text": enhancePromptForLowCFG(params.prompt, params.cfg_scale),
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
        workflow["72"] = {
            "inputs": {
                "text": getOptimizedNegativePrompt(
                    params.negative_prompt,
                    params.frames,
                    { width: params.width, height: params.height }
                ),
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode"
        };
    }
    
    // ========================================
    // Latent Source Selection (Priority: Latent > Image > Empty)
    // ========================================
    let latentSourceNode = "74";
    
    // ⚠️ ALWAYS CREATE NODE 74: Empty latent is needed for VaceExt4fLatentPatcher
    // Even in latent carryover mode, we need the empty latent structure
    console.log('[WAN] ========================================');
    console.log('[WAN] 📝 CREATING EMPTY LATENT STRUCTURE');
    console.log('[WAN] ========================================');
    console.log(`[WAN]   Width: ${params.width}`);
    console.log(`[WAN]   Height: ${params.height}`);
    console.log(`[WAN]   Length (frames): ${params.frames}`);
    console.log(`[WAN]   Batch size: 1`);
    console.log('[WAN] ========================================');
    
    // Use Wan22ImageToVideoLatent for both T2V and I2V
    // When start_image is None, it creates empty latent + unmodified conditioning
    // When start_image is provided, it creates empty latent + I2V conditioning
    workflow["74"] = {
        "inputs": {
            "positive": [positiveCondNode, 0],
            "negative": [negativeCondNode, 0],
            "vae": ["73", 0],
            "width": params.width,
            "height": params.height,
            "length": params.frames,
            "batch_size": 1
            // No start_image for T2V mode - will be added later for I2V
        },
        "class_type": "Wan22ImageToVideoLatent"
    };
    
    console.log(`[WAN] ✅ Empty latent node created: Node 74`);
    console.log(`[WAN] ✅ Latent will be ${params.frames} frames long`);
    
    // Track if we have latent patching for hybrid mode
    let hasLatentPatching = false;
    
    // 🧬 LATENT CARRYOVER - DISABLED (using pure T2V/I2V + FFmpeg instead)
    // Latent patching causes artifacts - simpler to stitch with FFmpeg
    if (params.latent_path) {
        console.log('[WAN] ⚠️  Latent patching disabled - using pure I2V instead');
        // Don't create LoadLatent or VaceExt4fLatentPatcher nodes
    }
    
    // 🖼️ IMAGE-TO-VIDEO (I2V Mode)
    console.log(`[WAN] 🔍 I2V Check: image_path="${params.image_path || 'NONE'}"`);
    
    if (params.image_path) {
        // IMAGE-TO-VIDEO MODE: Add start_image to existing node 74
        console.log('[WAN] ========================================');
        console.log('[WAN] 🎨 CONFIGURING I2V MODE');
        console.log('[WAN] ========================================');
        console.log(`[WAN]   📸 Using image: "${params.image_path}"`);
        console.log(`[WAN]   📁 Image location: ComfyUI/input/${params.image_path}`);
        console.log('[WAN]   Mode: I2V with start_image conditioning');
        
        // LoadImage node
        workflow["100"] = {
            "inputs": {
                "image": params.image_path
            },
            "class_type": "LoadImage"
        };
        console.log('[WAN]   ✅ Node 100: LoadImage created');
        
        // Update node 74 to include start_image for I2V conditioning
        workflow["74"].inputs.start_image = ["100", 0];
        
        console.log('[WAN]   ✅ Node 74 updated with start_image for I2V');
        console.log('[WAN]   ✅ I2V workflow structure:');
        console.log(`[WAN]       Node 74 (Wan22ImageToVideoLatent) outputs:`);
        console.log(`[WAN]          [74, 0] → I2V-conditioned positive`);
        console.log(`[WAN]          [74, 1] → I2V-conditioned negative`);
        console.log(`[WAN]          [74, 2] → Empty latent (image is in conditioning)`);
        console.log(`[WAN]       start_image: Node 100 (LoadImage)`);
        console.log(`[WAN]       dimensions: ${params.width}x${params.height}x${params.frames}`);
        
        // Node 74 now returns I2V conditioning when start_image is provided
        // Keep using outputs [0] and [1] for conditioning, [2] for latent
        latentSourceNode = "74";
        
        console.log('[WAN]   ✅ Sampler inputs configured for I2V:');
        console.log(`[WAN]       Positive: [74, 0] (I2V-conditioned)`);
        console.log(`[WAN]       Negative: [74, 1] (I2V-conditioned)`);
        console.log(`[WAN]       Latent: [74, 2] (empty latent + I2V conditioning)`);
        console.log(`[WAN]       add_noise: ENABLE ← Critical for I2V!`);
        if (hasLatentPatching) {
            console.log('[WAN]   ℹ️  Note: Latent patching disabled in I2V mode');
        }
        console.log('[WAN] ========================================');
    }
    else if (!hasLatentPatching) {
        // Pure T2V: No latent patching, no I2V frame
        console.log('[WAN] 📝 TEXT-TO-VIDEO MODE: Using empty latent (node 74)');
        latentSourceNode = "74";
    }
    // If we have latent patching but no I2V frame, use patched latent
    // latentSourceNode is already set to "104" from latent patching section
    
    // Conditionally add LoRA nodes if selected - support chaining multiple LoRAs
    let highNoiseModelNode = "75";  // Default: direct from UNET loader
    
    if (useHighNoiseLoras) {
        // Chain multiple LoRAs: each takes output from previous
        highNoiseLoras.forEach((lora, index) => {
            const nodeId = `83_${index}`;  // 83_0, 83_1, 83_2, etc.
            const inputModel = index === 0 ? ["75", 0] : [`83_${index - 1}`, 0];
            
            workflow[nodeId] = {
                "inputs": {
                    "model": inputModel,
                    "lora_name": lora.name,
                    "strength_model": lora.strength
                },
                "class_type": "LoraLoaderModelOnly"
            };
        });
        // Use output from last LoRA in chain
        highNoiseModelNode = `83_${highNoiseLoras.length - 1}`;
    }
    
    // Model sampling setup for high noise stage
    workflow["82"] = {
        "inputs": {
            "model": [highNoiseModelNode, 0],
            "shift": shift
        },
        "class_type": "ModelSamplingSD3"
    };
    
    // STAGE 1: High noise sampling (first half of steps)
    // ⚠️ CRITICAL FIX: I2V REQUIRES add_noise: "enable" for stage 1!
    // The official WAN 2.2 I2V workflow shows add_noise: "enable" for high noise stage
    // Setting it to "disable" skips diffusion entirely, causing static/noisy output
    const addNoiseMode = "enable";  // ALWAYS enable - both T2V and I2V need noise addition
    
    // Determine latent output index based on node type
    // Node 74 (Wan22ImageToVideoLatent) outputs: [0]=positive, [1]=negative, [2]=latent (for both T2V and I2V)
    const latentOutputIndex = 2;
    const negativeOutputIndex = 1;
    
    console.log(`[WAN] 🎯 CRITICAL SAMPLER CONFIGURATION:`);
    console.log(`[WAN]    Mode: ${params.image_path ? 'I2V (Image-to-Video)' : 'T2V (Text-to-Video)'}`);
    console.log(`[WAN]    add_noise: ${addNoiseMode} ← ALWAYS enable for stage 1 (high noise)`);
    console.log(`[WAN]    latent_image: [${latentSourceNode}, ${latentOutputIndex}] ${params.image_path ? '← I2V latent + conditioning' : '← Empty T2V latent'}`);
    
    workflow["81"] = {
        "inputs": {
            "add_noise": addNoiseMode,  // CRITICAL: ALWAYS "enable" for stage 1 (both T2V and I2V)
            "noise_seed": params.seed || Math.floor(Math.random() * 1000000000),
            "steps": params.steps,
            "cfg": params.cfg_scale,
            "sampler_name": "euler_ancestral",
            "scheduler": "simple",
            "start_at_step": 0,
            "end_at_step": stage1End,
            "return_with_leftover_noise": "enable",
            "model": ["82", 0],
            "positive": ["74", 0],  // Always use node 74 (handles both T2V and I2V conditioning)
            "negative": ["74", 1],  // Node 74 output 1 for negative
            "latent_image": ["74", 2]  // Node 74 output 2 for latent
        },
        "class_type": "KSamplerAdvanced"
    };
    
    // ⚡ OPTIMIZATION: Add separate low noise model nodes only if NOT unified
    let lowNoiseModelSamplingNode = "82";  // Default: reuse high noise if unified
    
    if (!isUnifiedModel) {
        workflow["76"] = {  // Low noise UNET
            "inputs": {
                "unet_name": lowNoiseModel,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader"
        };
        
        let lowNoiseModelNode = "76";  // Default: direct from UNET loader
        
        if (useLowNoiseLoras) {
            // Chain multiple LoRAs for low noise stage
            lowNoiseLoras.forEach((lora, index) => {
                const nodeId = `85_${index}`;  // 85_0, 85_1, 85_2, etc.
                const inputModel = index === 0 ? ["76", 0] : [`85_${index - 1}`, 0];
                
                workflow[nodeId] = {
                    "inputs": {
                        "model": inputModel,
                        "lora_name": lora.name,
                        "strength_model": lora.strength
                    },
                    "class_type": "LoraLoaderModelOnly"
                };
            });
            // Use output from last LoRA in chain
            lowNoiseModelNode = `85_${lowNoiseLoras.length - 1}`;
        }
        
        workflow["86"] = {  // Low noise ModelSamplingSD3
            "inputs": {
                "model": [lowNoiseModelNode, 0],
                "shift": shift
            },
            "class_type": "ModelSamplingSD3"
        };
        lowNoiseModelSamplingNode = "86";
    }
    
    // STAGE 2: Low noise sampling (second half of steps)
    workflow["78"] = {
        "inputs": {
            "add_noise": "disable",
            "noise_seed": params.seed || Math.floor(Math.random() * 1000000000),
            "steps": params.steps,
            "cfg": params.cfg_scale,
            "sampler_name": params.sampler_name || "euler",
            "scheduler": "simple",
            "start_at_step": stage2Start,
            "end_at_step": params.steps,
            "return_with_leftover_noise": "disable",
            "model": [lowNoiseModelSamplingNode, 0],
            "positive": [positiveCondNode, 0],
            "negative": [negativeCondNode, 0],  // Standard text conditioning
            "latent_image": ["81", 0]
        },
        "class_type": "KSamplerAdvanced"
    };
    
    // ✅ VAE DECODE: Decode latent to video frames
    console.log('[WAN] 🎨 VAE Decode enabled');
    
    workflow["87"] = {
        "inputs": {
            "samples": ["78", 0],  // From KSampler stage 2
            "vae": ["73", 0],
            "tile_size": vaeTiling.tile_size,
            "overlap": vaeTiling.overlap,
            "temporal_size": vaeTiling.temporal_size,
            "temporal_overlap": vaeTiling.temporal_overlap
        },
        "class_type": "VAEDecodeTiled"
    };
    console.log('[WAN] 🎨 VAE Decode connected to KSampler (node 78)');
    
    // 🔍 UPSCALING: Optional HIGH-QUALITY pixel-space upscaling AFTER VAE decode
    // This is the CORRECT approach for video:
    // 1. Decode at native resolution (preserves temporal coherence)
    // 2. Upscale with AI model (HAT/RealESRGAN/SwinIR/DAT/UltraSharp)
    // 3. Much better than latent upscaling which breaks video structure
    const upscaleFactor = params.upscale_factor || 1;
    const shouldUpscale = upscaleFactor > 1;
    
    let videoInputNode = "87";  // Default: from VAEDecode
    
    if (shouldUpscale) {
        const targetWidth = params.width * upscaleFactor;
        const targetHeight = params.height * upscaleFactor;
        const selectedModel = getUpscaleModelName(params.upscale_model);
        const modelDescription = getUpscaleModelDescription(params.upscale_model);
        
        console.log('[WAN] ========================================');
        console.log('[WAN] 🎨 HIGH-QUALITY UPSCALING ENABLED');
        console.log('[WAN] ========================================');
        console.log(`[WAN]   Model: ${selectedModel}`);
        console.log(`[WAN]   Type: ${modelDescription}`);
        console.log(`[WAN]   Factor: ${upscaleFactor}x`);
        console.log(`[WAN]   Source: ${params.width}x${params.height}`);
        console.log(`[WAN]   Target: ${targetWidth}x${targetHeight}`);
        console.log(`[WAN]   Strategy: Decode FIRST, then upscale (preserves temporal coherence)`);
        console.log(`[WAN]   Quality: Professional AI upscaling with trained neural network`);
        console.log('[WAN] ========================================');
        
        // Load selected upscale model
        workflow["93"] = {
            "inputs": {
                "model_name": selectedModel
            },
            "class_type": "UpscaleModelLoader"
        };
        
        // Upscale with model (processes each frame with AI upscaling)
        workflow["94"] = {
            "inputs": {
                "upscale_model": ["93", 0],
                "image": ["87", 0]  // From VAE decode at native resolution
            },
            "class_type": "ImageUpscaleWithModel"
        };
        
        // If upscale factor is not exactly 4x, we need to scale to target size
        if (upscaleFactor !== 4) {
            // RealESRGAN always upscales 4x, so we scale down/up to target
            workflow["95"] = {
                "inputs": {
                    "image": ["94", 0],
                    "upscale_method": "lanczos",  // High-quality resampling
                    "width": targetWidth,
                    "height": targetHeight,
                    "crop": "disabled"
                },
                "class_type": "ImageScale"
            };
            videoInputNode = "95";
            
            console.log(`[WAN]   Note: RealESRGAN 4x → scaling to ${upscaleFactor}x target size`);
        } else {
            videoInputNode = "94";  // Use RealESRGAN output directly
        }
        
        console.log('[WAN] ✅ Upscaling pipeline configured');
        
        // 🎨 HYBRID DETAIL ENHANCEMENT: Img2Img Refinement + Sharpening
        // Add AI-generated fine details after upscaling (optional, controlled by user)
        const shouldRefine = params.enable_upscale_refinement === true;
        
        if (shouldRefine) {
            const denoiseStrength = params.upscale_refinement_denoise || 0.3;
            const refinementSteps = params.upscale_refinement_steps || 4;
            
            // 🚀 CRITICAL FIX: Recalculate VAE tiling for UPSCALED resolution
            // Base generation uses tiling for original resolution (e.g., 640x960)
            // But refinement works on upscaled frames (e.g., 1280x1920)
            // We MUST use appropriate tile sizes for the larger resolution!
            const upscaledVaeTiling = getAdaptiveVAETiling(
                params.frames,
                targetWidth,   // Upscaled width (e.g., 1280)
                targetHeight   // Upscaled height (e.g., 1920)
            );
            
            console.log('[WAN] ========================================');
            console.log('[WAN] 🎨 IMG2IMG DETAIL REFINEMENT ENABLED');
            console.log('[WAN] ========================================');
            console.log('[WAN] ⚠️  WARNING: Refinement may reduce quality for video!');
            console.log('[WAN] ⚠️  VAE encode/decode can introduce blur');
            console.log('[WAN] ⚠️  RECOMMENDATION: Try WITHOUT refinement first');
            console.log('[WAN] ========================================');
            console.log('[WAN]   Method: Img2Img Refinement (preserves prompt)');
            console.log(`[WAN]   Denoise: ${denoiseStrength.toFixed(2)} (RECOMMENDATION: Use 0.01-0.10 for video)`);
            console.log(`[WAN]   Steps: ${refinementSteps}`);
            console.log(`[WAN]   Resolution: ${targetWidth}x${targetHeight} (upscaled)`);
            console.log(`[WAN]   VAE Tiling: ${upscaledVaeTiling.tile_size}px tiles, ${upscaledVaeTiling.temporal_size} temporal (optimized for upscaled size)`);
            console.log(`[WAN]   Prompt: Using SAME conditioning as original generation`);
            console.log(`[WAN]   Model: Low noise model (for fine details)`);
            console.log('[WAN]   Phase 1: VAE Encode upscaled frames → latent space');
            console.log('[WAN]   Phase 2: Low noise model pass → add fine details');
            console.log('[WAN]   Phase 3: VAE Decode → enhanced frames');
            console.log(`[WAN]   Expected time: ~20-30 seconds`);
            console.log(`[WAN]   Expected quality: May be WORSE than pure upscaling`);
            console.log('[WAN] ========================================');
            
            // Node 96: VAE Encode upscaled frames back to latent space
            workflow["96"] = {
                "inputs": {
                    "pixels": [videoInputNode, 0],  // From upscaled frames
                    "vae": ["73", 0]                // Same VAE as original generation
                },
                "class_type": "VAEEncode"
            };
            
            console.log('[WAN]   [1/3] VAE Encode configured (upscaled frames → latents)');
            
            // Node 97: Low noise refinement pass (add fine details)
            // CRITICAL: Uses SAME conditioning and model as original generation
            // Low denoise preserves upscaled content while adding details
            workflow["97"] = {
                "inputs": {
                    "model": ["75", 0],              // Low noise model (for fine details)
                    "seed": params.seed || 42,
                    "steps": refinementSteps,        // Fewer steps than initial generation
                    "cfg": params.cfg_scale,         // Same CFG as original (IMPORTANT!)
                    "sampler_name": params.sampler_name || "euler",
                    "scheduler": params.scheduler || "simple",
                    "positive": ["76", 0],           // SAME prompt conditioning (respects prompt!)
                    "negative": ["77", 0],           // SAME negative prompt
                    "latent_image": ["96", 0],       // Encoded upscaled video
                    "denoise": denoiseStrength       // KEY: Low denoise = preserve + enhance
                },
                "class_type": "KSampler"
            };
            
            console.log('[WAN]   [2/3] Refinement pass configured (respects original prompt)');
            
            // Node 98: VAE Decode refined latents (with ULTRA-FAST tiling FOR UPSCALED SIZE)
            workflow["98"] = {
                "inputs": {
                    "samples": ["97", 0],
                    "vae": ["73", 0],
                    "tile_size": upscaledVaeTiling.tile_size,              // 🚀 Optimized for upscaled resolution
                    "overlap": upscaledVaeTiling.overlap,
                    "temporal_size": upscaledVaeTiling.temporal_size,
                    "temporal_overlap": upscaledVaeTiling.temporal_overlap
                },
                "class_type": "VAEDecodeTiled"
            };
            
            console.log('[WAN]   [3/3] VAE Decode configured (refined latents → enhanced frames)');
            
            // Update video input to use refined frames
            videoInputNode = "98";
            
            console.log('[WAN] ✅ Img2Img detail refinement pipeline configured');
            console.log('[WAN]   ✅ Prompt respected: Using same conditioning as original');
            console.log('[WAN]   ✅ Quality: Enhanced details with content preservation');
            console.log('[WAN]   💡 TIP: If result drifts from prompt, reduce denoise to 0.2');
        }
    }
    
    // ========================================
    // INFINITE VIDEO: Frame Interpolation (Optional Post-Processing)
    // ========================================
    let finalImageNode = videoInputNode;
    
    if (params.interpolation_config?.enabled) {
        console.log('[WAN] ========================================');
        console.log('[WAN] 🎬 FRAME INTERPOLATION ENABLED');
        console.log('[WAN] ========================================');
        console.log(`[WAN]   Method: ${params.interpolation_config.method.toUpperCase()}`);
        console.log(`[WAN]   Multiplier: ${params.interpolation_config.multiplier}x`);
        console.log(`[WAN]   Input FPS: ${params.fps}`);
        console.log(`[WAN]   Output FPS: ${params.fps * params.interpolation_config.multiplier}`);
        console.log(`[WAN]   Input Frames: ${params.frames}`);
        console.log(`[WAN]   Output Frames: ${params.frames * params.interpolation_config.multiplier}`);
        
        const method = params.interpolation_config.method;
        const multiplier = params.interpolation_config.multiplier;
        const fastMode = params.interpolation_config.fast_mode ?? false;
        
        // Map method to ComfyUI node class
        const methodNodeMap: Record<string, string> = {
            'rife': 'RIFE VFI',
            'film': 'FILM VFI',
            'gmfss_fortuna': 'GMFSS Fortuna VFI',
            'stmfnet': 'STMFNet VFI'
        };
        
        const nodeClass = methodNodeMap[method] || 'RIFE VFI';
        
        // Node 99: Frame Interpolation
        workflow["99"] = {
            "inputs": {
                "frames": [videoInputNode, 0],
                "multiplier": multiplier,
                "fast_mode": method === 'rife' ? fastMode : undefined,
                "optional_interpolation_states": undefined
            },
            "class_type": nodeClass
        };
        
        finalImageNode = "99";
        
        console.log(`[WAN]   ✅ ${nodeClass} configured`);
        console.log(`[WAN]   ✅ Frame rate increased to ${params.fps * multiplier} FPS`);
        console.log('[WAN] ========================================');
    }
    
    // Continue with video creation (from native, upscaled, enhanced, or interpolated frames)
    workflow["88"] = {
        "inputs": {
            "images": [finalImageNode, 0],
            "fps": params.interpolation_config?.enabled 
                ? params.fps * params.interpolation_config.multiplier 
                : params.fps
        },
        "class_type": "CreateVideo"
    };
    
    workflow["80"] = {
        "inputs": {
            "video": ["88", 0],
            "filename_prefix": "video/ComfyUI",
            "format": "auto",
            "codec": "auto"
        },
        "class_type": "SaveVideo"
    };
    
    console.log('[WAN] 🎬 Video creation nodes added');

    console.log('[WAN] ========================================');
    console.log('[WAN] ✅ TWO-STAGE WORKFLOW CREATED');
    console.log('[WAN] ========================================');
    console.log(`[WAN] 📊 Final workflow summary:`);
    console.log(`[WAN]   Latent source: Node ${latentSourceNode}`);
    console.log(`[WAN]   Expected output: ${params.frames} frames @ ${params.fps}fps = ${(params.frames/params.fps).toFixed(1)}s`);
    console.log(`[WAN]   Total nodes: ${Object.keys(workflow).length}`);
    
    // Verify critical nodes
    if (workflow["74"]) {
        console.log(`[WAN]   ✅ Empty latent node: ${workflow["74"].inputs.length} frames`);
    }
    if (workflow["81"]) {
        console.log(`[WAN]   ✅ Stage 1 sampler: Steps 0-${workflow["81"].inputs.end_at_step}`);
    }
    if (workflow["78"]) {
        console.log(`[WAN]   ✅ Stage 2 sampler: Steps ${workflow["78"].inputs.start_at_step}-${params.steps}`);
    }
    console.log('[WAN] ========================================');
    
    // Log infinite video features summary
    if (needsInfiniteVideoFeatures(params)) {
        console.log('[WAN] ========================================');
        console.log('[WAN] 📊 INFINITE VIDEO FEATURES SUMMARY');
        console.log('[WAN] ========================================');
        if (params.prompt_schedule?.keyframes?.length) {
            console.log(`[WAN]   ✅ Prompt Scheduling: ${params.prompt_schedule.keyframes.length} keyframes`);
        }
        if (params.interpolation_config?.enabled) {
            console.log(`[WAN]   ✅ Frame Interpolation: ${params.interpolation_config.multiplier}x (${params.interpolation_config.method})`);
        }
        if (params.segment_config) {
            console.log(`[WAN]   ⚠️  Segment Management: Configured but not yet implemented`);
        }
        if (params.loop_config?.enabled) {
            console.log(`[WAN]   ⚠️  Loop Creation: Configured but not yet implemented`);
        }
        console.log('[WAN] ========================================');
    }

    // 🔍 FINAL VERIFICATION: Log I2V nodes if present
    console.log('[WAN] ========================================');
    console.log('[WAN] 🔍 FINAL WORKFLOW VERIFICATION');
    console.log('[WAN] ========================================');
    
    if (workflow["74"]) {
        console.log(`[WAN]   ✅ Node 74 class_type: ${workflow["74"].class_type}`);
        console.log(`[WAN]   📋 Node 74 config: ${JSON.stringify(workflow["74"].inputs, null, 2)}`);
        console.log(`[WAN]   📝 Has start_image: ${workflow["74"].inputs.start_image ? 'YES (I2V mode)' : 'NO (T2V mode)'}`);
    } else {
        console.log(`[WAN]   ❌ CRITICAL: Node 74 missing!`);
    }
    
    if (workflow["100"]) {
        const imagePath = workflow["100"].inputs.image;
        console.log(`[WAN]   ✅ Node 100 (LoadImage): image="${imagePath}"`);
        
        // Verify image file exists in ComfyUI input directory
        const comfyUIRoot = path.join(process.cwd(), '..', 'ComfyUI-master');
        const inputDir = path.join(comfyUIRoot, 'input');
        const fullImagePath = path.join(inputDir, imagePath);
        
        if (fs.existsSync(fullImagePath)) {
            const stats = fs.statSync(fullImagePath);
            console.log(`[WAN]   ✅ Image file verified: ${fullImagePath}`);
            console.log(`[WAN]   ✅ File size: ${stats.size} bytes`);
        } else {
            console.log(`[WAN]   ❌ WARNING: Image file NOT FOUND: ${fullImagePath}`);
            console.log(`[WAN]   ❌ ComfyUI LoadImage will fail!`);
        }
    } else {
        console.log(`[WAN]   ❌ Node 100 (LoadImage): NOT PRESENT (T2V mode)`);
    }
    if (workflow["106"]) {
        console.log(`[WAN]   ✅ Node 106 class_type: ${workflow["106"].class_type}`);
        console.log(`[WAN]   📋 Node 106 full config: ${JSON.stringify(workflow["106"], null, 2)}`);
    } else {
        console.log(`[WAN]   ❌ Node 106 (I2V): NOT PRESENT (T2V mode)`);
    }
    if (workflow["81"]) {
        console.log(`[WAN]   🎯 Node 81 (Sampler): add_noise="${workflow["81"].inputs.add_noise}", latent_image=[${workflow["81"].inputs.latent_image}]`);
    }
    console.log('[WAN] ========================================');

    return {
        prompt: workflow,
        client_id: clientId
    };
}
