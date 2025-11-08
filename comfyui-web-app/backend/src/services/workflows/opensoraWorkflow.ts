import { VideoGenerationRequest } from '../../../../shared/types/api';

/**
 * Create OpenSora T2V workflow
 * OpenSora is an open-source text-to-video model
 * 
 * Architecture:
 * - Uses UNET-style diffusion model
 * - T5 text encoder (similar to other video models)
 * - Standard VAE for video decoding
 * - Supports various resolutions and durations
 */
export function createOpenSoraWorkflow(params: VideoGenerationRequest): any {
    console.log('[OpenSora] ========================================');
    console.log('[OpenSora] Creating OpenSora T2V workflow');
    console.log('[OpenSora] ========================================');
    console.log(`[OpenSora] Model: ${params.model}`);
    console.log(`[OpenSora] Resolution: ${params.width}x${params.height}`);
    console.log(`[OpenSora] Frames: ${params.frames} (${(params.frames / params.fps).toFixed(1)}s @ ${params.fps}fps)`);
    console.log(`[OpenSora] Steps: ${params.steps}`);
    console.log(`[OpenSora] CFG Scale: ${params.cfg_scale}`);
    console.log(`[OpenSora] Sampler: ${params.sampler_name || 'euler'}`);
    console.log(`[OpenSora] Scheduler: ${params.scheduler || 'normal'}`);
    console.log('[OpenSora] ========================================');

    // OpenSora defaults
    const sampler = params.sampler_name || 'euler';
    const scheduler = params.scheduler || 'normal';
    const vaeFile = params.vae_name || 'vae-ft-mse-840000-ema-pruned.safetensors';
    const clipModel = 't5xxl_fp16.safetensors';

    const workflow: any = {
        // Node 1: UNET Loader - OpenSora model
        "1": {
            "inputs": {
                "unet_name": params.model,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader"
        },
        
        // Node 2: CLIP Loader - T5 text encoder
        "2": {
            "inputs": {
                "clip_name": clipModel,
                "type": "sd3",  // T5 encoder
                "device": "default"
            },
            "class_type": "CLIPLoader"
        },
        
        // Node 3: VAE Loader
        "3": {
            "inputs": {
                "vae_name": vaeFile
            },
            "class_type": "VAELoader"
        },
        
        // Node 4: Empty Latent Video
        "4": {
            "inputs": {
                "width": params.width,
                "height": params.height,
                "length": params.frames,
                "batch_size": 1
            },
            "class_type": "EmptyHunyuanLatentVideo"  // Use generic video latent
        },
        
        // Node 5: Positive prompt encoding
        "5": {
            "inputs": {
                "text": params.prompt,
                "clip": ["2", 0]
            },
            "class_type": "CLIPTextEncode"
        },
        
        // Node 6: Negative prompt encoding
        "6": {
            "inputs": {
                "text": params.negative_prompt || "blurry, low quality, distorted, artifacts",
                "clip": ["2", 0]
            },
            "class_type": "CLIPTextEncode"
        },
        
        // Node 7: KSampler - Main sampling
        "7": {
            "inputs": {
                "model": ["1", 0],
                "positive": ["5", 0],
                "negative": ["6", 0],
                "latent_image": ["4", 0],
                "seed": params.seed || Math.floor(Math.random() * 1000000000000),
                "steps": params.steps,
                "cfg": params.cfg_scale,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0
            },
            "class_type": "KSampler"
        },
        
        // Node 8: VAE Decode (tiled for memory efficiency)
        "8": {
            "inputs": {
                "samples": ["7", 0],
                "vae": ["3", 0],
                "tile_size": 512,
                "overlap": 32
            },
            "class_type": "VAEDecodeTiled"
        },
        
        // Node 9: Video Combine
        "9": {
            "inputs": {
                "images": ["8", 0],
                "frame_rate": params.fps,
                "loop_count": 0,
                "filename_prefix": "opensora/opensora_t2v",
                "format": "video/h264-mp4",
                "pingpong": false,
                "save_output": true
            },
            "class_type": "VHS_VideoCombine"
        }
    };

    console.log('[OpenSora] Workflow created successfully');
    console.log('[OpenSora] ========================================');

    return workflow;
}
