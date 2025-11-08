import { VideoGenerationRequest } from '../../../../shared/types/api';

/**
 * Create Mochi T2V workflow
 * Based on official Mochi workflow from ComfyUI
 * 
 * Key features:
 * - Uses Mochi Preview model (bf16)
 * - T5XXL text encoder
 * - Native Mochi VAE
 * - Optimized for 1280x960 @ 163 frames (~6.8s at 24fps)
 * - Simple scheduler: steps + cfg
 */
export function createMochiWorkflow(params: VideoGenerationRequest): any {
    console.log('[Mochi] ========================================');
    console.log('[Mochi] Creating Mochi T2V workflow');
    console.log('[Mochi] ========================================');
    console.log(`[Mochi] Model: ${params.model}`);
    console.log(`[Mochi] Resolution: ${params.width}x${params.height}`);
    console.log(`[Mochi] Frames: ${params.frames} (${(params.frames / params.fps).toFixed(1)}s @ ${params.fps}fps)`);
    console.log(`[Mochi] Steps: ${params.steps}`);
    console.log(`[Mochi] CFG Scale: ${params.cfg_scale}`);
    console.log(`[Mochi] Sampler: ${params.sampler_name || 'dpmpp_3m_sde_gpu'}`);
    console.log(`[Mochi] Scheduler: ${params.scheduler || 'simple'}`);
    console.log('[Mochi] ========================================');

    // Mochi-specific defaults
    const sampler = params.sampler_name || 'dpmpp_3m_sde_gpu';
    const scheduler = params.scheduler || 'simple';
    const vaeFile = params.vae_name || 'mochi_vae.safetensors';
    const clipModel = 't5xxl_fp16.safetensors';

    const workflow: any = {
        // Node 37: UNET Loader - Mochi model
        "37": {
            "inputs": {
                "unet_name": params.model,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader"
        },
        
        // Node 38: CLIP Loader - T5XXL text encoder
        "38": {
            "inputs": {
                "clip_name": clipModel,
                "type": "mochi",
                "device": "default"
            },
            "class_type": "CLIPLoader"
        },
        
        // Node 39: VAE Loader
        "39": {
            "inputs": {
                "vae_name": vaeFile
            },
            "class_type": "VAELoader"
        },
        
        // Node 21: Empty Mochi Latent Video
        "21": {
            "inputs": {
                "width": params.width,
                "height": params.height,
                "length": params.frames,
                "batch_size": 1
            },
            "class_type": "EmptyMochiLatentVideo"
        },
        
        // Node 6: Positive prompt encoding
        "6": {
            "inputs": {
                "text": params.prompt,
                "clip": ["38", 0]
            },
            "class_type": "CLIPTextEncode"
        },
        
        // Node 7: Negative prompt encoding
        "7": {
            "inputs": {
                "text": params.negative_prompt || "",
                "clip": ["38", 0]
            },
            "class_type": "CLIPTextEncode"
        },
        
        // Node 3: KSampler - Main sampling
        "3": {
            "inputs": {
                "model": ["37", 0],
                "positive": ["6", 0],
                "negative": ["7", 0],
                "latent_image": ["21", 0],
                "seed": params.seed || Math.floor(Math.random() * 1000000000000),
                "steps": params.steps,
                "cfg": params.cfg_scale,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0
            },
            "class_type": "KSampler"
        },
        
        // Node 8: VAE Decode
        "8": {
            "inputs": {
                "samples": ["3", 0],
                "vae": ["39", 0]
            },
            "class_type": "VAEDecode"
        },
        
        // Node 41: Create Video
        "41": {
            "inputs": {
                "images": ["8", 0],
                "fps": params.fps
            },
            "class_type": "CreateVideo"
        },
        
        // Node 42: Save Video
        "42": {
            "inputs": {
                "video": ["41", 0],
                "filename_prefix": "mochi/mochi_t2v",
                "format": "auto",
                "codec": "auto"
            },
            "class_type": "SaveVideo"
        }
    };

    console.log('[Mochi] Workflow created successfully');
    console.log('[Mochi] ========================================');

    return workflow;
}
