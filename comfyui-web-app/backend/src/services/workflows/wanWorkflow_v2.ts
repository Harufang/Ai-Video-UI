/**
 * WAN (World Animator Network) Workflow Generator - Version 2
 * Simplified architecture based on Hunyuan/Mochi workflow patterns
 * 
 * Key improvements:
 * - Clean, modular structure with clear T2V/I2V separation
 * - Auto-detects VAE compression (works with WAN 2.1 and WAN 2.2)
 * - Two-stage sampling preserved but simplified
 * - Better debugging and maintainability
 * 
 * Architecture:
 * 1. Model Loading (UNET, CLIP, VAE)
 * 2. Conditioning (Positive/Negative prompts)
 * 3. Latent Generation (WanFirstLastFrameToVideo - auto-detects VAE)
 * 4. Two-Stage Sampling (High noise → Low noise)
 * 5. VAE Decode (Tiled for large videos)
 * 6. Video Output
 */

import { VideoGenerationRequest } from '../../../../shared/types/api';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Calculate adaptive VAE tiling parameters based on resolution and frame count
 * Larger tiles = better quality but more VRAM
 * For I2V, quality is critical to avoid blurriness and color issues
 */
function getAdaptiveVAETiling(frames: number, width: number, height: number) {
    const pixelCount = width * height;
    
    // Determine tile size based on resolution
    let tile_size: number;
    if (pixelCount > 1228800) {  // 1280x960+ (high res)
        tile_size = 256;  // Larger tiles for better quality
    } else if (pixelCount > 614400) {  // 640x960+ (medium-high)
        tile_size = 320;  // Even larger for medium res
    } else {
        tile_size = 384;  // Maximum for low res
    }
    
    // Determine temporal batch size
    let temporal_size: number;
    if (frames > 120) {
        temporal_size = 32;  // Conservative for long videos
    } else if (frames > 60) {
        temporal_size = 48;  // Moderate batching
    } else {
        temporal_size = Math.min(frames, 64);  // Process more frames at once for short videos
    }
    
    // Higher overlap for better quality (especially important for I2V)
    const overlap = Math.floor(tile_size / 4);  // 25% overlap
    const temporal_overlap = Math.max(4, Math.floor(temporal_size / 4));  // 25% overlap
    
    return {
        tile_size,
        temporal_size,
        overlap,
        temporal_overlap
    };
}

interface WANWorkflowConfig {
    // Model configuration
    highNoiseModel: string;
    lowNoiseModel: string;
    vae: string;
    clip1: string;
    clip2: string;
    
    // Sampling configuration
    highNoiseSteps: number;
    lowNoiseSteps: number;
    highNoiseSampler: string;
    lowNoiseSampler: string;
    shift: number;
    
    // Resolution & frames
    width: number;
    height: number;
    frames: number;
    
    // Mode
    isI2V: boolean;
    imagePath?: string;
}

/**
 * Create optimized WAN configuration from request parameters
 */
function createWANConfig(params: VideoGenerationRequest): WANWorkflowConfig {
    // Determine if this is I2V mode
    const isI2V = !!params.image_path;
    
    // Model selection
    const highNoiseModel = params.model; // User-selected model (T2V or I2V)
    const lowNoiseModel = params.wan_low_noise_model || params.model; // Use same model if not specified
    
    // VAE: Always use wan16x for WAN 2.2 (48 channels, 16x compression)
    const vae = params.vae_name || 'wan16xVae_v10.safetensors';
    
    // CLIP models for WAN
    const clip1 = 'clip_l.safetensors';
    const clip2 = params.llm_model || 'llava_llama3_fp8_scaled.safetensors';
    
    // Two-stage sampling: 50% high noise, 50% low noise
    const totalSteps = params.steps || 50;
    const highNoiseSteps = Math.floor(totalSteps / 2);
    const lowNoiseSteps = totalSteps;
    
    // Samplers: euler (deterministic) for both stages - prevents wobbling
    const highNoiseSampler = 'euler';
    const lowNoiseSampler = 'euler';
    
    // Shift: Fixed at 6.0 for WAN 2.2 (balanced quality/detail)
    const shift = 6.0;
    
    console.log('[WAN-V2] ========================================');
    console.log('[WAN-V2] 🎬 Creating Simplified WAN Workflow');
    console.log('[WAN-V2] ========================================');
    console.log(`[WAN-V2] Mode: ${isI2V ? 'I2V (Image-to-Video)' : 'T2V (Text-to-Video)'}`);
    console.log(`[WAN-V2] High Noise Model: ${highNoiseModel}`);
    console.log(`[WAN-V2] Low Noise Model: ${lowNoiseModel}`);
    console.log(`[WAN-V2] VAE: ${vae} (48ch, 16x compression)`);
    console.log(`[WAN-V2] Resolution: ${params.width}x${params.height}`);
    console.log(`[WAN-V2] Frames: ${params.frames}`);
    console.log(`[WAN-V2] Steps: ${highNoiseSteps} (high) + ${lowNoiseSteps - highNoiseSteps} (low) = ${totalSteps}`);
    console.log(`[WAN-V2] CFG Scale: ${params.cfg_scale}`);
    console.log(`[WAN-V2] Shift: ${shift}`);
    if (isI2V) {
        console.log(`[WAN-V2] Start Image: ${params.image_path}`);
    }
    console.log('[WAN-V2] ========================================');
    
    return {
        highNoiseModel,
        lowNoiseModel,
        vae,
        clip1,
        clip2,
        highNoiseSteps,
        lowNoiseSteps,
        highNoiseSampler,
        lowNoiseSampler,
        shift,
        width: params.width,
        height: params.height,
        frames: params.frames,
        isI2V,
        imagePath: params.image_path
    };
}

/**
 * Create model loading nodes (UNET, CLIP, VAE)
 */
function createModelNodes(config: WANWorkflowConfig): any {
    return {
        // Node 70: High Noise UNET
        "70": {
            "inputs": {
                "unet_name": config.highNoiseModel,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader",
            "_meta": { "title": "High Noise Model" }
        },
        
        // Node 76: Low Noise UNET
        "76": {
            "inputs": {
                "unet_name": config.lowNoiseModel,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader",
            "_meta": { "title": "Low Noise Model" }
        },
        
        // Node 71: CLIP Loader (WAN uses single CLIPLoader, not Dual)
        "71": {
            "inputs": {
                "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                "type": "wan",
                "device": "default"
            },
            "class_type": "CLIPLoader",
            "_meta": { "title": "CLIP Text Encoder" }
        },
        
        // Node 73: VAE Loader
        "73": {
            "inputs": {
                "vae_name": config.vae
            },
            "class_type": "VAELoader",
            "_meta": { "title": "WAN VAE (48ch, 16x)" }
        }
    };
}

/**
 * Create conditioning nodes (positive/negative prompts)
 */
function createConditioningNodes(params: VideoGenerationRequest): any {
    return {
        // Node 89: Positive Prompt
        "89": {
            "inputs": {
                "text": params.prompt,
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode",
            "_meta": { "title": "Positive Prompt" }
        },
        
        // Node 72: Negative Prompt
        "72": {
            "inputs": {
                "text": params.negative_prompt || "",
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode",
            "_meta": { "title": "Negative Prompt" }
        }
    };
}

/**
 * Create latent generation node (WanFirstLastFrameToVideo)
 * This node automatically detects VAE compression and channel count
 * Works with both WAN 2.1 (16ch, 8x) and WAN 2.2 (48ch, 16x) models
 * - T2V: Creates empty latent (no start_image)
 * - I2V: Encodes start_image into conditioning + empty latent
 */
function createLatentNodes(config: WANWorkflowConfig, params: VideoGenerationRequest): any {
    const nodes: any = {
        // Node 74: WanFirstLastFrameToVideo (auto-detects VAE compression for WAN 2.1/2.2)
        "74": {
            "inputs": {
                "positive": ["89", 0],
                "negative": ["72", 0],
                "vae": ["73", 0],
                "width": config.width,
                "height": config.height,
                "length": config.frames,
                "batch_size": 1
            },
            "class_type": "WanFirstLastFrameToVideo",
            "_meta": { 
                "title": config.isI2V ? "I2V Latent + Conditioning" : "T2V Empty Latent" 
            }
        }
    };
    
    // I2V mode: Add LoadImage node and connect to latent node
    if (config.isI2V && config.imagePath) {
        nodes["100"] = {
            "inputs": {
                "image": config.imagePath
            },
            "class_type": "LoadImage",
            "_meta": { "title": "Load Start Image" }
        };
        
        // Add start_image connection for I2V
        nodes["74"].inputs.start_image = ["100", 0];
        
        console.log(`[WAN-V2] ✅ I2V Mode: LoadImage → WanFirstLastFrameToVideo`);
        console.log(`[WAN-V2]    Start image: ${config.imagePath}`);
    } else {
        console.log(`[WAN-V2] ✅ T2V Mode: WanFirstLastFrameToVideo (no start_image)`);
    }
    
    return nodes;
}

/**
 * Create two-stage sampling nodes
 * Stage 1: High noise model (0 → 50%)
 * Stage 2: Low noise model (50% → 100%)
 */
function createSamplingNodes(config: WANWorkflowConfig, params: VideoGenerationRequest): any {
    const seed = params.seed || Math.floor(Math.random() * 1000000000000);
    
    return {
        // Node 82: High Noise Scheduler
        "82": {
            "inputs": {
                "model": ["85", 0], // From ModelSamplingSD3
                "steps": config.lowNoiseSteps,
                "denoise": 1.0,
                "scheduler": "simple"
            },
            "class_type": "BasicScheduler",
            "_meta": { "title": "High Noise Scheduler" }
        },
        
        // Node 85: High Noise ModelSamplingSD3
        "85": {
            "inputs": {
                "model": ["70", 0],
                "shift": config.shift
            },
            "class_type": "ModelSamplingSD3",
            "_meta": { "title": "High Noise Sampling Config" }
        },
        
        // Node 81: High Noise Sampler (Stage 1: 0 → 50%)
        "81": {
            "inputs": {
                "noise_seed": seed,
                "steps": config.lowNoiseSteps,
                "cfg": params.cfg_scale,
                "sampler_name": config.highNoiseSampler,
                "scheduler": "simple",
                "denoise": 1.0,
                "model": ["85", 0],
                "positive": ["74", 0], // From WanFirstLastFrameToVideo
                "negative": ["74", 1], // From WanFirstLastFrameToVideo
                "latent_image": ["74", 2], // Empty latent from WanFirstLastFrameToVideo
                "add_noise": "enable",
                "start_at_step": 0,
                "end_at_step": config.highNoiseSteps,
                "return_with_leftover_noise": "enable"
            },
            "class_type": "KSamplerAdvanced",
            "_meta": { "title": `Stage 1: High Noise (0-${config.highNoiseSteps})` }
        },
        
        // Node 87: Low Noise Scheduler
        "87": {
            "inputs": {
                "model": ["86", 0], // From ModelSamplingSD3
                "steps": config.lowNoiseSteps,
                "denoise": 1.0,
                "scheduler": "simple"
            },
            "class_type": "BasicScheduler",
            "_meta": { "title": "Low Noise Scheduler" }
        },
        
        // Node 86: Low Noise ModelSamplingSD3
        "86": {
            "inputs": {
                "model": ["76", 0],
                "shift": config.shift
            },
            "class_type": "ModelSamplingSD3",
            "_meta": { "title": "Low Noise Sampling Config" }
        },
        
        // Node 78: Low Noise Sampler (Stage 2: 50% → 100%)
        "78": {
            "inputs": {
                "noise_seed": seed,
                "steps": config.lowNoiseSteps,
                "cfg": params.cfg_scale,
                "sampler_name": config.lowNoiseSampler,
                "scheduler": "simple",
                "denoise": 1.0,
                "model": ["86", 0],
                "positive": ["74", 0], // Same conditioning as stage 1
                "negative": ["74", 1], // Same conditioning as stage 1
                "latent_image": ["81", 0], // Output from stage 1
                "add_noise": "disable",
                "start_at_step": config.highNoiseSteps,
                "end_at_step": config.lowNoiseSteps,
                "return_with_leftover_noise": "disable"
            },
            "class_type": "KSamplerAdvanced",
            "_meta": { "title": `Stage 2: Low Noise (${config.highNoiseSteps}-${config.lowNoiseSteps})` }
        }
    };
}

/**
 * Create VAE decode and video output nodes
 */
function createOutputNodes(config: WANWorkflowConfig, params: VideoGenerationRequest): any {
    // Calculate adaptive tiling for optimal quality
    const vaeTiling = getAdaptiveVAETiling(config.frames, config.width, config.height);
    
    console.log(`[WAN-V2] 🎨 VAE Tiling Configuration:`);
    console.log(`[WAN-V2]    Tile size: ${vaeTiling.tile_size}x${vaeTiling.tile_size}`);
    console.log(`[WAN-V2]    Overlap: ${vaeTiling.overlap} (${Math.round(vaeTiling.overlap/vaeTiling.tile_size*100)}%)`);
    console.log(`[WAN-V2]    Temporal size: ${vaeTiling.temporal_size} frames`);
    console.log(`[WAN-V2]    Temporal overlap: ${vaeTiling.temporal_overlap} frames`);
    
    return {
        // Node 88: VAE Decode (Tiled for large videos)
        "88": {
            "inputs": {
                "samples": ["78", 0], // From stage 2 sampler
                "vae": ["73", 0],
                "tile_size": vaeTiling.tile_size,      // Adaptive tile size for quality
                "overlap": vaeTiling.overlap,          // 25% overlap to avoid seams
                "temporal_size": vaeTiling.temporal_size,    // Process multiple frames at once
                "temporal_overlap": vaeTiling.temporal_overlap  // Temporal smoothing
            },
            "class_type": "VAEDecodeTiled",
            "_meta": { "title": "VAE Decode (Tiled, 16x upscale)" }
        },
        
        // Node 79: Create Video
        "79": {
            "inputs": {
                "images": ["88", 0],
                "fps": params.fps || 16
            },
            "class_type": "CreateVideo",
            "_meta": { "title": "Create Video Container" }
        },
        
        // Node 80: Save Video
        "80": {
            "inputs": {
                "video": ["79", 0],
                "filename_prefix": config.isI2V ? "wan/i2v" : "wan/t2v",
                "format": "auto",
                "codec": "auto"
            },
            "class_type": "SaveVideo",
            "_meta": { "title": "Save Video File" }
        }
    };
}

/**
 * Main workflow creation function
 * Combines all node groups into complete workflow
 */
export function createWANWorkflow(params: VideoGenerationRequest, clientId: string) {
    console.log('[WAN-V2] ========================================');
    console.log('[WAN-V2] 🚀 STARTING WAN WORKFLOW CREATION');
    console.log('[WAN-V2] ========================================');
    
    // Create configuration
    const config = createWANConfig(params);
    
    // Build workflow by combining all node groups
    const workflow: any = {
        ...createModelNodes(config),
        ...createConditioningNodes(params),
        ...createLatentNodes(config, params),
        ...createSamplingNodes(config, params),
        ...createOutputNodes(config, params)
    };
    
    // Log workflow summary
    console.log('[WAN-V2] ========================================');
    console.log('[WAN-V2] ✅ WORKFLOW CREATED SUCCESSFULLY');
    console.log('[WAN-V2] ========================================');
    console.log(`[WAN-V2] Total Nodes: ${Object.keys(workflow).length}`);
    console.log(`[WAN-V2] Mode: ${config.isI2V ? 'I2V' : 'T2V'}`);
    console.log(`[WAN-V2] Resolution: ${config.width}x${config.height} (${config.frames} frames)`);
    console.log(`[WAN-V2] Latent: ${config.width / 16}x${config.height / 16} → VAE 16x → ${config.width}x${config.height}`);
    console.log(`[WAN-V2] Sampling: Stage1(${config.highNoiseSteps}) + Stage2(${config.lowNoiseSteps - config.highNoiseSteps}) = ${config.lowNoiseSteps} steps`);
    console.log('[WAN-V2] ========================================');
    
    // Verify critical nodes
    if (!workflow["74"]) {
        console.error('[WAN-V2] ❌ ERROR: Node 74 (WanFirstLastFrameToVideo) missing!');
    } else {
        console.log(`[WAN-V2] ✅ Node 74: ${workflow["74"].class_type}`);
        console.log(`[WAN-V2]    Dimensions: ${workflow["74"].inputs.width}x${workflow["74"].inputs.height}`);
        console.log(`[WAN-V2]    Latent size: ${workflow["74"].inputs.width / 16}x${workflow["74"].inputs.height / 16} (16x compression)`);
        console.log(`[WAN-V2]    Has start_image: ${workflow["74"].inputs.start_image ? 'YES (I2V)' : 'NO (T2V)'}`);
    }
    
    if (!workflow["88"]) {
        console.error('[WAN-V2] ❌ ERROR: Node 88 (VAEDecodeTiled) missing!');
    } else {
        console.log(`[WAN-V2] ✅ Node 88: ${workflow["88"].class_type}`);
        console.log(`[WAN-V2]    VAE decode will upscale: ${config.width / 16}x${config.height / 16} → ${config.width}x${config.height} (16x)`);
    }
    
    console.log('[WAN-V2] ========================================');
    
    return {
        prompt: workflow,
        client_id: clientId
    };
}

/**
 * Export legacy function name for backward compatibility
 */
export { createWANWorkflow as createWANWorkflowV2 };
