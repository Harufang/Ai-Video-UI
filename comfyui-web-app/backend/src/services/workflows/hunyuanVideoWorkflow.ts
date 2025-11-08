import { VideoGenerationRequest } from '../../../../shared/types/api';

export function createHunyuanVideoWorkflow(params: VideoGenerationRequest, clientId: string): any {
    console.log('[HunyuanVideo] Creating workflow (Official ComfyUI Template)');
    console.log('[HunyuanVideo] Model:', params.model);
    console.log('[HunyuanVideo] Resolution:', params.width, 'x', params.height);
    console.log('[HunyuanVideo] Frames:', params.frames);
    console.log('[HunyuanVideo] Steps:', params.steps);
    console.log('[HunyuanVideo] CFG:', params.cfg_scale);

    const sampler = params.sampler_name || 'euler';
    const scheduler = params.scheduler || 'simple';
    const vaeFile = params.vae_name || 'hunyuan_video_vae_bf16.safetensors';
    const clip1 = 'clip_l.safetensors';
    const clip2 = params.llm_model || 'llava_llama3_fp8_scaled.safetensors';
    const shift = 7.0;

    const workflow: any = {
        "12": {
            "inputs": {
                "unet_name": params.model,
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader"
        },
        "11": {
            "inputs": {
                "clip_name1": clip1,
                "clip_name2": clip2,
                "type": "hunyuan_video",
                "device": "default"
            },
            "class_type": "DualCLIPLoader"
        },
        "10": {
            "inputs": {
                "vae_name": vaeFile
            },
            "class_type": "VAELoader"
        },
        "45": {
            "inputs": {
                "width": params.width,
                "height": params.height,
                "length": params.frames,
                "batch_size": 1
            },
            "class_type": "EmptyHunyuanLatentVideo"
        },
        "44": {
            "inputs": {
                "text": params.prompt,
                "clip": ["11", 0]
            },
            "class_type": "CLIPTextEncode"
        },
        "25": {
            "inputs": {
                "noise_seed": params.seed || Math.floor(Math.random() * 1000000000000)
            },
            "class_type": "RandomNoise"
        },
        "67": {
            "inputs": {
                "model": ["12", 0],
                "shift": shift
            },
            "class_type": "ModelSamplingSD3"
        },
        "26": {
            "inputs": {
                "conditioning": ["44", 0],
                "guidance": params.cfg_scale
            },
            "class_type": "FluxGuidance"
        },
        "22": {
            "inputs": {
                "model": ["67", 0],
                "conditioning": ["26", 0]
            },
            "class_type": "BasicGuider"
        },
        "16": {
            "inputs": {
                "sampler_name": sampler
            },
            "class_type": "KSamplerSelect"
        },
        "17": {
            "inputs": {
                "model": ["12", 0],
                "scheduler": scheduler,
                "steps": params.steps,
                "denoise": 1.0
            },
            "class_type": "BasicScheduler"
        },
        "13": {
            "inputs": {
                "noise": ["25", 0],
                "guider": ["22", 0],
                "sampler": ["16", 0],
                "sigmas": ["17", 0],
                "latent_image": ["45", 0]
            },
            "class_type": "SamplerCustomAdvanced"
        },
        "73": {
            "inputs": {
                "samples": ["13", 0],
                "vae": ["10", 0],
                "tile_size": 256,
                "overlap": 64,
                "temporal_size": 64,
                "temporal_overlap": 8
            },
            "class_type": "VAEDecodeTiled"
        },
        "79": {
            "inputs": {
                "images": ["73", 0],
                "fps": params.fps
            },
            "class_type": "CreateVideo"
        },
        "80": {
            "inputs": {
                "video": ["79", 0],
                "filename_prefix": "hunyuan/hunyuan_video",
                "format": "auto",
                "codec": "auto"
            },
            "class_type": "SaveVideo"
        }
    };

    console.log('[HunyuanVideo] Workflow created (Official Template)');
    return { prompt: workflow, client_id: clientId };
}
