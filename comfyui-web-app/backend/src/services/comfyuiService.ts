import axios from 'axios';
import WebSocket from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { VideoGenerationRequest, VideoGenerationResponse, GenerationProgress, ComfyUIWorkflow } from '../../../shared/types/api';
import { createHunyuanVideoWorkflow } from './workflows/hunyuanVideoWorkflow';
import { createWANWorkflow } from './workflows/wanWorkflow_v2';  // 🆕 Using simplified V2 workflow
import { createMochiWorkflow } from './workflows/mochiWorkflow';
import { createOpenSoraWorkflow } from './workflows/opensoraWorkflow';
import { 
    SequentialProcessor, 
    getSafeChunkSize, 
    getDefaultGPUConfig,
    ChunkConfig,
    SequentialProcessingConfig 
} from './sequentialProcessor';
import { videoStitcher, VideoChunk, StitchConfig } from './videoStitcher';
import { promises as fs } from 'fs';
import * as fsSync from 'fs';  // Synchronous fs for existsSync
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

const COMFYUI_API_URL = process.env.COMFYUI_API_URL || 'http://127.0.0.1:8188';
const COMFYUI_WS_URL = process.env.COMFYUI_WS_URL || 'ws://127.0.0.1:8188/ws';
// ComfyUI base directory - the folder containing models/, input/, output/ directories
const COMFYUI_BASE_DIR = process.env.COMFYUI_BASE_DIR || 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master';

export class ComfyUIService {
    private ws: WebSocket | null = null;
    private clientId: string;
    private progressCallbacks: Map<string, (progress: GenerationProgress) => void> = new Map();
    
    // ✅ OPTIMIZATION: Add caching for models list
    private modelsCache: { data: string[], timestamp: number } | null = null;
    private readonly CACHE_DURATION = 5 * 60 * 1000;  // 5 minutes
    
    // ✅ WebSocket reconnection management
    private reconnectAttempts = 0;
    private readonly MAX_RECONNECT_ATTEMPTS = 10;
    private reconnectTimeout: NodeJS.Timeout | null = null;

    constructor() {
        this.clientId = uuidv4();
        this.initWebSocket();
    }

    private initWebSocket() {
        try {
            this.ws = new WebSocket(`${COMFYUI_WS_URL}?clientId=${this.clientId}`);
            
            this.ws.on('message', (data: WebSocket.Data) => {
                const message = JSON.parse(data.toString());
                this.handleWebSocketMessage(message);
            });
            
            this.ws.on('open', () => {
                console.log('✅ ComfyUI WebSocket connected');
                this.reconnectAttempts = 0;  // Reset on successful connection
                if (this.reconnectTimeout) {
                    clearTimeout(this.reconnectTimeout);
                    this.reconnectTimeout = null;
                }
            });

            this.ws.on('error', (error) => {
                console.warn('ComfyUI WebSocket connection failed:', error.message);
                console.warn('Make sure ComfyUI is running on', COMFYUI_API_URL);
                this.ws = null;
            });

            this.ws.on('close', () => {
                console.log('ComfyUI WebSocket connection closed');
                this.ws = null;
                
                // ✅ Reconnection with exponential backoff and max attempts
                if (this.reconnectAttempts >= this.MAX_RECONNECT_ATTEMPTS) {
                    console.error(`❌ Max WebSocket reconnection attempts (${this.MAX_RECONNECT_ATTEMPTS}) reached.`);
                    console.error('ComfyUI may be down. Please restart ComfyUI and the backend.');
                    return;
                }
                
                this.reconnectAttempts++;
                const backoffDelay = Math.min(5000 * Math.pow(2, this.reconnectAttempts - 1), 60000);
                
                console.log(`Attempting to reconnect WebSocket (${this.reconnectAttempts}/${this.MAX_RECONNECT_ATTEMPTS}) in ${Math.floor(backoffDelay / 1000)}s...`);
                
                this.reconnectTimeout = setTimeout(() => {
                    this.initWebSocket();
                }, backoffDelay);
            });
        } catch (error) {
            console.warn('Failed to initialize ComfyUI WebSocket:', error);
            this.ws = null;
        }
    }

    private handleWebSocketMessage(message: any) {
        // Log ALL messages for debugging
        console.log('[WebSocket] Message received:', JSON.stringify(message, null, 2));
        
        if (message.type === 'progress') {
            console.log(`[Progress] Step ${message.data.value}/${message.data.max} for prompt ${message.data.prompt_id}`);
            const callback = this.progressCallbacks.get(message.data.prompt_id);
            if (callback) {
                const percentage = message.data.max > 0 
                    ? Math.round((message.data.value / message.data.max) * 100) 
                    : 0;
                
                console.log(`[Progress] Calling callback with ${percentage}%`);
                callback({
                    current_step: message.data.value,
                    total_steps: message.data.max,
                    eta: 0, // Will be calculated in frontend
                    status: 'processing',
                    percentage
                });
            } else {
                console.log(`[Progress] No callback registered for prompt ${message.data.prompt_id}`);
                console.log(`[Progress] Registered callbacks:`, Array.from(this.progressCallbacks.keys()));
            }
        }
        // Handle preview images from ComfyUI
        else if (message.type === 'executing' && message.data && message.data.node) {
            // ComfyUI sends preview images during execution
            const callback = this.progressCallbacks.get(message.data.prompt_id);
            if (callback && message.data.output && message.data.output.images) {
                // Get the first preview image
                const previewImage = message.data.output.images[0];
                if (previewImage) {
                    callback({
                        current_step: 0,
                        total_steps: 0,
                        eta: 0,
                        status: 'processing',
                        preview_image: previewImage
                    });
                }
            }
        }
        // Log other message types
        else {
            console.log(`[WebSocket] Message type: ${message.type}`);
        }
    }

    private getModelTypeAndMotionModel(modelName: string): { isSD15: boolean, motionModel: string | null, useAnimateDiff: boolean } {
        // Detect model type based on filename
        const modelLower = modelName.toLowerCase();
        
        // HunyuanVideo models - MUST CHECK FIRST! Custom video architecture
        if (modelLower.includes('hunyuan') || modelLower.includes('hunyuanvideo')) {
            return {
                isSD15: false,
                motionModel: null,
                useAnimateDiff: false // HunyuanVideo has built-in video capabilities
            };
        }
        
        // WAN21/WAN22 models - MUST CHECK SECOND! Custom architectures, no AnimateDiff support
        // They already have built-in temporal/video capabilities
        // Includes official models (wan2.1_t2v_14B, wan2.2_t2v, etc.) and CivitAI models
        if (modelLower.includes('wan2.1') ||
            modelLower.includes('wan2.2') ||  // With dot (official models)
            modelLower.includes('wan21') || 
            modelLower.includes('wan22') ||   // Without dot (community models)
            modelLower.includes('wan_') ||
            modelLower.includes('_t2v_') ||   // Official naming pattern
            modelLower.includes('_i2v_') ||   // Official naming pattern
            modelLower.includes('smoothmix')) {  // smoothMixWan22 also needs this
            return {
                isSD15: false,
                motionModel: null,
                useAnimateDiff: false // WAN models don't need AnimateDiff
            };
        }
        
        // SD 1.5 models - can use AnimateDiff with v3_sd15_mm.ckpt
        if (modelLower.includes('v1-5') || 
            modelLower.includes('v1_5') || 
            modelLower.includes('sd15') ||
            modelLower.includes('sd-v1-5')) {
            return {
                isSD15: true,
                motionModel: 'v3_sd15_mm.ckpt',
                useAnimateDiff: true
            };
        }
        
        // SD 2.x models - no AnimateDiff support yet
        if (modelLower.includes('v2-') || 
            modelLower.includes('v2_') ||
            modelLower.includes('sd2') ||
            modelLower.includes('768-v')) {
            return {
                isSD15: false,
                motionModel: null,
                useAnimateDiff: false
            };
        }
        
        // SDXL models - would need different motion model (not implemented)
        if (modelLower.includes('xl') || 
            modelLower.includes('sdxl')) {
            return {
                isSD15: false,
                motionModel: null,
                useAnimateDiff: false
            };
        }
        
        // SVD (Stable Video Diffusion) models - have built-in video capabilities
        if (modelLower.includes('svd')) {
            return {
                isSD15: false,
                motionModel: null,
                useAnimateDiff: false
            };
        }
        
        // Default: DON'T assume AnimateDiff for unknown models
        // Unknown models likely don't support it (SD3, Flux, custom models, etc.)
        return {
            isSD15: false,
            motionModel: null,
            useAnimateDiff: false  // ✅ SAFE DEFAULT: Don't use AnimateDiff unless explicitly detected
        };
    }

    private estimateGenerationTime(params: VideoGenerationRequest): number {
        // Time estimation based on RTX 3090 24GB with --highvram mode
        // Base time per frame at 512x512, 28 steps
        const baseTimePerFrame = 6; // seconds per frame baseline
        
        // Adjust for steps (linear relationship)
        const stepsMultiplier = params.steps / 28;
        
        // Adjust for resolution (quadratic relationship)
        const pixelCount = params.width * params.height;
        const basePixelCount = 512 * 512;
        const resolutionMultiplier = pixelCount / basePixelCount;
        
        // Adjust for upscaling
        let upscaleTimePerFrame = 0;
        if (params.upscale_factor && params.upscale_factor > 1) {
            const upscaledPixels = pixelCount * params.upscale_factor * params.upscale_factor;
            const method = params.upscale_method || 'lanczos';
            
            // Different methods have different processing times (per megapixel)
            const timeMultipliers: Record<string, number> = {
                'lanczos': 0.8,       // High quality, slower (windowed sinc)
                'bicubic': 0.6,       // Good quality, moderate speed
                'nearest-exact': 0.15, // Very fast, precise nearest neighbor
                'bilinear': 0.4,      // Lower quality, faster
                'area': 0.5,          // Good for sharp edges, moderate
                'bislerp': 0.7        // Bi-linear Slerp, high quality smooth
            };
            
            const multiplier = timeMultipliers[method] || 0.8;
            upscaleTimePerFrame = (upscaledPixels / 1000000) * multiplier;
        }
        
        // Calculate total time
        const generationTimePerFrame = baseTimePerFrame * stepsMultiplier * resolutionMultiplier;
        const totalTimePerFrame = generationTimePerFrame + upscaleTimePerFrame;
        const totalTime = totalTimePerFrame * params.frames;
        
        // Add overhead (VAE decode, video encoding)
        const overhead = Math.max(10, params.frames * 0.5); // 10s minimum + 0.5s per frame
        
        return Math.round(totalTime + overhead);
    }

    private createVideoWorkflow(params: VideoGenerationRequest): ComfyUIWorkflow {
        const modelName = params.model.toLowerCase();
        
        // ✅ NEW: Separate workflow routing based on model type
        // HunyuanVideo models: 13B transformer with built-in Flow Matching
        const isHunyuanVideo = modelName.includes('hunyuan');
        
        // WAN models: 14B Flow Matching models requiring ModelSamplingSD3
        const isWAN = modelName.includes('wan') || 
                      modelName.includes('world') ||
                      modelName.includes('animator');
        
        // Mochi models: Genmo's Mochi T2V model
        const isMochi = modelName.includes('mochi');
        
        // OpenSora models: Open-source Sora implementation
        const isOpenSora = modelName.includes('sora') || modelName.includes('opensora');
        
        if (isHunyuanVideo) {
            console.log('[Workflow Routing] Using HunyuanVideo workflow generator');
            return createHunyuanVideoWorkflow(params, this.clientId);
        } else if (isMochi) {
            console.log('[Workflow Routing] Using Mochi workflow generator');
            return createMochiWorkflow(params);
        } else if (isOpenSora) {
            console.log('[Workflow Routing] Using OpenSora workflow generator');
            return createOpenSoraWorkflow(params);
        } else if (isWAN) {
            console.log('[Workflow Routing] Using WAN workflow generator');
            return createWANWorkflow(params, this.clientId);
        }
        
        // Fallback to old logic for other models (AnimateDiff, etc.)
        const modelInfo = this.getModelTypeAndMotionModel(params.model);
        
        if (modelInfo.useAnimateDiff && modelInfo.motionModel) {
            // AnimateDiff workflow for SD1.5 models (8 nodes)
            return this.createAnimateDiffWorkflow(params, modelInfo.motionModel);
        } else {
            // Simple batch generation for non-SD15 models (7 nodes)
            // These models may have built-in video capabilities or work better with simple batch
            return this.createSimpleBatchWorkflow(params);
        }
    }

    private createAnimateDiffWorkflow(params: VideoGenerationRequest, motionModel: string): ComfyUIWorkflow {
        // Full AnimateDiff workflow for SD1.5 models (8 nodes)
        const workflow: any = {
            // Node 1: Load Checkpoint Model (using CheckpointLoaderSimple - outputs MODEL, CLIP, VAE)
            "1": {
                "inputs": {
                    "ckpt_name": params.model
                },
                "class_type": "CheckpointLoaderSimple",
                "_meta": {
                    "title": "Load Checkpoint"
                }
            },
            // Node 10: VAE Loader (use selected VAE or default to EMA version)
            ...(params.vae_name && params.vae_name !== 'checkpoint' ? {
                "10": {
                    "inputs": {
                        "vae_name": params.vae_name
                    },
                    "class_type": "VAELoader",
                    "_meta": {
                        "title": `Load VAE: ${params.vae_name}`
                    }
                }
            } : {}),
            // Node 2: AnimateDiff Loader Gen1 (loads motion model and applies to checkpoint)
            "2": {
                "inputs": {
                    "model_name": motionModel,
                    "beta_schedule": "autoselect",
                    "model": ["1", 0]
                },
                "class_type": "ADE_AnimateDiffLoaderGen1",
                "_meta": {
                    "title": "AnimateDiff Loader"
                }
            },
            // Node 3: Empty Latent (video frames)
            "3": {
                "inputs": {
                    "width": params.width,
                    "height": params.height,
                    "batch_size": params.frames
                },
                "class_type": "EmptyLatentImage",
                "_meta": {
                    "title": "Empty Latent Video"
                }
            },
            // Node 4: Positive Prompt
            "4": {
                "inputs": {
                    "text": params.prompt,
                    "clip": ["1", 1]  // Use checkpoint's built-in CLIP (SD 1.5)
                },
                "class_type": "CLIPTextEncode",
                "_meta": {
                    "title": "Positive Prompt"
                }
            },
            // Node 5: Negative Prompt
            "5": {
                "inputs": {
                    "text": params.negative_prompt || "blurry, low quality, distorted, watermark, text, worst quality, ugly, deformed",
                    "clip": ["1", 1]  // Use checkpoint's built-in CLIP (SD 1.5)
                },
                "class_type": "CLIPTextEncode",
                "_meta": {
                    "title": "Negative Prompt"
                }
            },
            // Node 6: KSampler with AnimateDiff
            "6": {
                "inputs": {
                    "seed": params.seed || Math.floor(Math.random() * 1000000000),
                    "steps": params.steps,
                    "cfg": params.cfg_scale,
                    "sampler_name": params.sampler_name || "euler_ancestral",  // ✅ FIX: Use user selection!
                    "scheduler": params.scheduler,
                    "denoise": 1.0,
                    "model": ["2", 0], // AnimateDiff-enhanced model
                    "positive": ["4", 0],
                    "negative": ["5", 0],
                    "latent_image": ["3", 0]
                },
                "class_type": "KSampler",
                "_meta": {
                    "title": "KSampler (AnimateDiff)"
                }
            },
            // Node 7: VAE Decode frames (use standard VAEDecode - VHS_VideoCombine handles batched images)
            "7": {
                "inputs": {
                    "samples": ["6", 0],
                    "vae": (params.vae_name && params.vae_name !== 'checkpoint') ? ["10", 0] : ["1", 2]  // Use VAE loader if specified, otherwise checkpoint VAE
                },
                "class_type": "VAEDecode",  // Standard VAEDecode works correctly with VHS_VideoCombine
                "_meta": {
                    "title": "VAE Decode"
                }
            },
            // Node 8: Upscale (if enabled) - using ImageScaleBy which supports batched images
            ...(params.upscale_factor && params.upscale_factor > 1 ? {
                "8": {
                    "inputs": {
                        "upscale_method": params.upscale_method || "lanczos",  // User-selected or default to lanczos
                        "scale_by": params.upscale_factor,
                        "image": ["7", 0]
                    },
                    "class_type": "ImageScaleBy",
                    "_meta": {
                        "title": `Upscale ${params.upscale_factor}x (${params.upscale_method || 'Lanczos'})`
                    }
                },
                // Node 9: Video Combine (with upscaled frames)
                "9": {
                    "inputs": {
                        "frame_rate": params.fps,
                        "loop_count": 0,
                        "filename_prefix": "AnimateDiff_Upscaled",
                        "format": "video/h264-mp4",
                        "pix_fmt": "yuv420p",
                        "crf": 15,  // ✅ FIX: High quality (15 = near-lossless, was 19 = compressed)
                        "save_metadata": true,
                        "pingpong": false,
                        "save_output": true,
                        "images": ["8", 0]
                    },
                    "class_type": "VHS_VideoCombine",
                    "_meta": {
                        "title": "Video Combine (Upscaled)"
                    }
                }
            } : {
                // Node 8: Video Combine (no upscaling)
                "8": {
                    "inputs": {
                        "frame_rate": params.fps,
                        "loop_count": 0,
                        "filename_prefix": "AnimateDiff",
                        "format": "video/h264-mp4",
                        "pix_fmt": "yuv420p",
                        "crf": 15,  // ✅ FIX: High quality (15 = near-lossless, was 19 = compressed)
                        "save_metadata": true,
                        "pingpong": false,
                        "save_output": true,
                        "images": ["7", 0]
                    },
                    "class_type": "VHS_VideoCombine",
                    "_meta": {
                        "title": "Video Combine"
                    }
                }
            })
        };

        return {
            prompt: workflow,
            client_id: this.clientId
        };
    }

    private createSimpleBatchWorkflow(params: VideoGenerationRequest): ComfyUIWorkflow {
        // Simple batch workflow for non-SD15 models (WAN, SDXL, etc.)
        // These models may have built-in temporal capabilities
        
        // ✅ CRITICAL FIX: Determine loader type based on actual folder location
        // - Models in diffusion_models/ → UNETLoader (WAN, HunyuanVideo)
        // - Models in checkpoints/ → CheckpointLoaderSimple (SD1.5, SDXL, SVD)
        const useUNETLoader = this.isUNETModel(params.model);
        
        console.log(`[Model Detection] Model: "${params.model}"`);
        console.log(`[Model Detection] Loader: ${useUNETLoader ? 'UNETLoader (diffusion_models/)' : 'CheckpointLoaderSimple (checkpoints/)'}`);
        
        // Model type detection for VAE and parameter optimization
        const modelLower = params.model.toLowerCase();
        
        // HunyuanVideo detection (for VAE and CLIP selection)
        const isHunyuanVideo = modelLower.includes('hunyuan') ||
                              modelLower.includes('hunyuanvideo');
        
        // WAN detection (for VAE and CLIP selection)
        const isWAN = (modelLower.includes('wan2') ||
                      modelLower.includes('wan_2') ||
                      modelLower.includes('_t2v_') ||
                      modelLower.includes('_i2v_') ||
                      modelLower.includes('fusionx') ||
                      modelLower.includes('wananimate') ||
                      modelLower.includes('wanremix')) &&
                      !isHunyuanVideo;
        
    // Models that need separate CLIP loader (UNET models without built-in CLIP)
    const useSeparateCLIP = useUNETLoader;
    const clipSource = useSeparateCLIP ? ["10", 0] : ["1", 1];  // CLIPLoader vs Checkpoint CLIP
        
        // Combined WAN/HunyuanVideo detection for workflow configuration
        const isVideoModel = useUNETLoader && (isHunyuanVideo || isWAN);
        
        console.log(`[Model Detection] isHunyuanVideo: ${isHunyuanVideo}, isWAN: ${isWAN}`);
        console.log(`[Model Detection] useSeparateCLIP: ${useSeparateCLIP}, clipSource: Node ${clipSource[0]}`);
        console.log(`[Model Detection] isVideoModel: ${isVideoModel}`);
        
        // Get selected VAE for logging
        const selectedVAE = this.getSmartVAE(params.model, params.vae_name);
        console.log(`[VAE Selection] Selected VAE: ${selectedVAE}`);
        console.log(`[VAE Selection] User specified: ${params.vae_name || 'none (auto-detect)'}`);
        
        console.log(`[Workflow Generation] Creating workflow for model: ${params.model}`);
        console.log(`[Workflow Generation] Resolution: ${params.width}x${params.height}, Frames: ${params.frames}`);
        console.log(`[Workflow Generation] Sampler: ${params.sampler_name || 'auto'}, Scheduler: ${params.scheduler || 'auto'}`);
        console.log(`[Workflow Generation] Steps: ${params.steps}, CFG: ${params.cfg_scale}`);
        
        const workflow: any = {
            // Node 1: Load Model (UNET or Checkpoint based on folder location)
            "1": useUNETLoader ? {
                "inputs": {
                    "unet_name": params.model,
                    "weight_dtype": "default"
                },
                "class_type": "UNETLoader",
                "_meta": {
                    "title": "Load UNET Model (diffusion_models/)"
                }
            } : {
                "inputs": {
                    "ckpt_name": params.model
                },
                "class_type": "CheckpointLoaderSimple",
                "_meta": {
                    "title": "Load Checkpoint Model (checkpoints/)"
                }
            },
            // Node 9: VAE Loader - Smart VAE selection with fallbacks
            "9": {
                "inputs": {
                    "vae_name": this.getSmartVAE(params.model, params.vae_name)
                },
                "class_type": "VAELoader",
                "_meta": {
                    "title": `Load VAE: ${this.getSmartVAE(params.model, params.vae_name)}`
                }
            },
            // Node 10: CLIPLoader for WAN models
            // Note: WAN models use UMT5-XXL text encoder with type="wan"
            // ComfyUI native requires 3 parameters: clip_name, type, weight_dtype
            ...(useSeparateCLIP ? (() => {
                // choose dual loader for hunyuan if both encoders available
                const node: any = {};
                if (isHunyuanVideo) {
                    // prefer DualCLIPLoader with LLAMA/UMT5 + CLIP-L if available
                    const encs = this.textEncodersCache || [];
                    const hasUMT5 = encs.includes('umt5_xxl_fp8_e4m3fn_scaled.safetensors');
                    const hasCLIPL = encs.includes('clip_l.safetensors');
                    
                    console.log(`[HunyuanVideo CLIP] Available encoders:`, encs);
                    console.log(`[HunyuanVideo CLIP] hasUMT5: ${hasUMT5}, hasCLIPL: ${hasCLIPL}`);
                    
                    if (hasUMT5 && hasCLIPL) {
                        console.log(`[HunyuanVideo CLIP] ✅ Using DualCLIPLoader with both encoders`);
                        node["10"] = {
                            "inputs": {
                                "clip_name1": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                                "clip_name2": "clip_l.safetensors",
                                "type": "hunyuan_video",
                                "device": "default"
                            },
                            "class_type": "DualCLIPLoader",
                            "_meta": { "title": "Load Dual Text Encoders (UMT5 + CLIP-L)" }
                        };
                        return node;
                    }
                    
                    // ✅ CRITICAL FIX: Even in fallback, MUST use type="hunyuan_video"
                    // Otherwise the text encoder won't apply the HunyuanVideo template
                    console.log(`[HunyuanVideo CLIP] ⚠️ Fallback: Using DualCLIPLoader with type=hunyuan_video (missing encoders)`);
                    node["10"] = {
                        "inputs": {
                            "clip_name1": hasUMT5 ? "umt5_xxl_fp8_e4m3fn_scaled.safetensors" : "clip_l.safetensors",
                            "clip_name2": "clip_l.safetensors",
                            "type": "hunyuan_video",  // ✅ MUST be hunyuan_video, not stable_diffusion!
                            "device": "default"
                        },
                        "class_type": "DualCLIPLoader",
                        "_meta": { "title": "Load Text Encoders (HunyuanVideo - fallback)" }
                    };
                    return node;
                } else {
                    // WAN: try to load UMT5-XXL
                    node["10"] = {
                        "inputs": {
                            "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                            "type": "wan",
                            "device": "default"
                        },
                        "class_type": "CLIPLoader",
                        "_meta": { "title": "Load WAN Text Encoder (UMT5-XXL)" }
                    };
                }
                return node;
            })() : {}),
            // Node 11: ModelSamplingSD3 for WAN models ONLY
            // ✅ CRITICAL: HunyuanVideo has built-in Flow Matching (ModelType.FLOW)
            // Using ModelSamplingSD3 on HunyuanVideo may OVERRIDE the built-in settings!
            // WAN models need explicit ModelSamplingSD3, HunyuanVideo does NOT
            ...(isWAN ? {
                "11": {
                    "inputs": {
                        "model": ["1", 0],
                        "shift": params.height >= 720 ? 5.0 : 8.0  // WAN 720p: 5.0, 480p: 8.0
                    },
                    "class_type": "ModelSamplingSD3",  // ComfyUI uses SD3 node for WAN
                    "_meta": {
                        "title": `Flow Matching (WAN shift:${params.height >= 720 ? 5.0 : 8.0})`
                    }
                }
            } : {}),
            // Node 2: Empty Latent - Official WAN uses EmptyHunyuanLatentVideo for ALL WAN models
            "2": isVideoModel ? {
                "inputs": {
                    "width": params.width,
                    "height": params.height,
                    "length": params.frames,  // Number of frames for video
                    "batch_size": 1
                },
                "class_type": "EmptyHunyuanLatentVideo",
                "_meta": {
                    "title": "Empty Latent Video (WAN)"
                }
            } : {
                "inputs": {
                    "width": params.width,
                    "height": params.height,
                    "batch_size": params.frames  // For checkpoint models, batch_size = frames
                },
                "class_type": "EmptyLatentImage",
                "_meta": {
                    "title": "Empty Latent Image (Batched)"
                }
            },
            // Node 3: Positive Prompt
            "3": {
                "inputs": {
                    "text": params.prompt,
                    "clip": clipSource  // ✅ FIX: Use appropriate CLIP source (CLIPLoader or Checkpoint)
                },
                "class_type": "CLIPTextEncode",
                "_meta": {
                    "title": "Positive Prompt"
                }
            },
            // Node 4: Negative Prompt
            "4": {
                "inputs": {
                    "text": params.negative_prompt || "blurry, low quality, distorted, watermark, text, worst quality, ugly, deformed",
                    "clip": clipSource  // ✅ FIX: Use appropriate CLIP source (CLIPLoader or Checkpoint)
                },
                "class_type": "CLIPTextEncode",
                "_meta": {
                    "title": "Negative Prompt"
                }
            },
            // Node 5: KSampler
            "5": {
                "inputs": {
                    "seed": params.seed || Math.floor(Math.random() * 1000000000),
                    "steps": params.steps,
                    "cfg": params.cfg_scale,  // Use standard CFG - HunyuanVideo has embedded CFG
                    // ✅ FIX: Use euler (deterministic) as default for video models
                    // uni_pc might not be available in all ComfyUI installations
                    // euler is stable, deterministic, and widely available
                    // For Flow Matching models (WAN/Hunyuan): euler, dpm_2, dpm++_2m work well
                    "sampler_name": params.sampler_name || (isVideoModel ? "euler" : "euler_ancestral"),
                    "scheduler": params.scheduler || (isVideoModel ? "simple" : "normal"),  // "simple" for Flow Matching, "normal" for others
                    "denoise": 1.0,
                    // ✅ CRITICAL FIX: HunyuanVideo uses direct model (has built-in Flow Matching)
                    // WAN uses ModelSamplingSD3 output (node 11), HunyuanVideo uses direct UNETLoader (node 1)
                    "model": isHunyuanVideo ? ["1", 0] : (isWAN ? ["11", 0] : ["1", 0]),
                    "positive": ["3", 0],  // Standard conditioning for all models
                    "negative": ["4", 0],
                    "latent_image": ["2", 0]
                },
                "class_type": "KSampler",
                "_meta": {
                    "title": "KSampler"
                }
            },
            // Node 6: VAE Decode (standard decode - WAN VAE handles video correctly)
            "6": {
                "inputs": {
                    "samples": ["5", 0],
                    "vae": ["9", 0]  // Use WAN 2.1 VAE (3D video VAE)
                },
                "class_type": "VAEDecode",  // Standard decode - WAN VAE is video-aware
                "_meta": {
                    "title": "VAE Decode"
                }
            },
            // Node 7: Upscale (if enabled) - using ImageScaleBy which supports batched images
            ...(params.upscale_factor && params.upscale_factor > 1 ? {
                "7": {
                    "inputs": {
                        "upscale_method": params.upscale_method || "lanczos",  // User-selected or default to lanczos
                        "scale_by": params.upscale_factor,
                        "image": ["6", 0]
                    },
                    "class_type": "ImageScaleBy",
                    "_meta": {
                        "title": `Upscale ${params.upscale_factor}x (${params.upscale_method || 'Lanczos'})`
                    }
                },
                // Node 8: Video Combine (with upscaled frames)
                "8": {
                    "inputs": {
                        "frame_rate": params.fps,
                        "loop_count": 0,
                        "filename_prefix": "SimpleVideo_Upscaled",
                        "format": "video/h264-mp4",
                        "pix_fmt": "yuv420p",
                        "crf": 15,  // ✅ FIX: High quality (15 = near-lossless, was 19 = compressed)
                        "save_metadata": true,
                        "pingpong": false,
                        "save_output": true,
                        "images": ["7", 0]
                    },
                    "class_type": "VHS_VideoCombine",
                    "_meta": {
                        "title": "Video Combine (Upscaled)"
                    }
                }
            } : {
                // Node 7: Video Combine (no upscaling)
                "7": {
                    "inputs": {
                        "frame_rate": params.fps,
                        "loop_count": 0,
                        "filename_prefix": "SimpleVideo",
                        "format": "video/h264-mp4",
                        "pix_fmt": "yuv420p",
                        "crf": 15,  // ✅ FIX: High quality (15 = near-lossless, was 19 = compressed)
                        "save_metadata": true,
                        "pingpong": false,
                        "save_output": true,
                        "images": ["6", 0]
                    },
                    "class_type": "VHS_VideoCombine",
                    "_meta": {
                        "title": "Video Combine"
                    }
                }
            })
        };

        // Log complete workflow for debugging
        console.log(`[Workflow] === COMPLETE WORKFLOW JSON ===`);
        console.log(JSON.stringify(workflow, null, 2));
        console.log(`[Workflow] === END WORKFLOW JSON ===`);

        return {
            prompt: workflow,
            client_id: this.clientId
        };
    }

    /**
     * Generate video with sequential/parallel chunk processing support
     * Wrapper method that handles chunking if enabled
     */
    async generateVideo(params: VideoGenerationRequest, onProgress?: (progress: GenerationProgress) => void): Promise<VideoGenerationResponse> {
        logger.generation('[Service] 🎬 GENERATE VIDEO ENTRY POINT');
        logger.log(`[Service] Model: ${params.model}`);
        logger.log(`[Service] Resolution: ${params.width}x${params.height}`);
        logger.log(`[Service] Frames: ${params.frames}`);
        logger.log(`[Service] FPS: ${params.fps}`);
        logger.log(`[Service] enable_sequential_processing: ${params.enable_sequential_processing}`);
        logger.log(`[Service] enable_video_extension: ${params.enable_video_extension}`);
        logger.log(`[Service] enable_parallel_chunks: ${params.enable_parallel_chunks}`);
        logger.log(`[Service] max_frames_per_chunk: ${params.max_frames_per_chunk}`);
        
        // Check if video extension is enabled (takes priority over sequential)
        if (params.enable_video_extension && params.extension_count && params.extension_count > 0) {
            console.log('[Service] 🎬 ROUTING TO VIDEO EXTENSION CHAINING');
            return this.generateVideoWithExtension(params, onProgress);
        }
        
        // AUTO-ENABLE sequential processing if frames exceed safe limit
        const safeChunkSize = getSafeChunkSize(params.width, params.height, params.model, params.fps);
        const needsSequential = params.frames > safeChunkSize;
        
        if (needsSequential && !params.enable_sequential_processing) {
            console.log('[Service] ⚠️  AUTO-ENABLING SEQUENTIAL PROCESSING');
            console.log(`[Service]   Requested frames: ${params.frames}`);
            console.log(`[Service]   Safe chunk size: ${safeChunkSize}`);
            console.log(`[Service]   Chunks needed: ${Math.ceil(params.frames / safeChunkSize)}`);
            params.enable_sequential_processing = true;
        }
        
        // Check if sequential processing is enabled
        if (params.enable_sequential_processing) {
            console.log('[Service] 🔄 ROUTING TO SEQUENTIAL PROCESSING');
            return this.generateVideoSequential(params, onProgress);
        }
        
        // Standard single-generation flow
        console.log('[Service] ➡️  ROUTING TO SINGLE GENERATION');
        return this.generateVideoSingle(params, onProgress);
    }

    /**
     * Generate extended video by chaining text2video → image2video → image2video...
     * Uses SINGLE WORKFLOW with image batch concatenation
     */
    private async generateVideoWithExtension(
        params: VideoGenerationRequest,
        onProgress?: (progress: GenerationProgress) => void
    ): Promise<VideoGenerationResponse> {
        console.log('[VideoExtension] ========================================');
        console.log('[VideoExtension] SINGLE WORKFLOW VIDEO EXTENSION');
        console.log('[VideoExtension] ========================================');
        console.log(`[VideoExtension] Base model (T2V): ${params.model}`);
        console.log(`[VideoExtension] I2V model: ${params.i2v_model || 'Using base model'}`);
        console.log(`[VideoExtension] Setup prompt: ${params.extension_setup_prompt || params.prompt}`);
        console.log(`[VideoExtension] Continuation prompt: ${params.extension_continuation_prompt || params.prompt}`);
        console.log(`[VideoExtension] Extension count: ${params.extension_count}`);
        console.log(`[VideoExtension] Frames per segment: ${params.frames}`);
        console.log(`[VideoExtension] Total segments: ${1 + (params.extension_count || 1)}`);
        console.log('[VideoExtension] Using single workflow with ImageBatch concatenation');
        
        const startTime = Date.now();
        
        // Create single workflow with all segments
        const workflow = this.createExtendedVideoWorkflow(params);
        
        // Execute the single workflow
        console.log('[VideoExtension] Executing extended video workflow...');
        const result = await this.executeWorkflowAndWait(workflow, params, onProgress);
        
        const generationTime = Math.floor((Date.now() - startTime) / 1000);
        
        console.log('[VideoExtension] ========================================');
        console.log('[VideoExtension] VIDEO EXTENSION COMPLETE');
        console.log('[VideoExtension] ========================================');
        console.log(`[VideoExtension] Total generation time: ${generationTime}s`);
        console.log(`[VideoExtension] ✅ Single extended video generated successfully`);
        
        return {
            ...result,
            generation_time: generationTime,
            metadata: {
                ...result.metadata,
                extended_video: true
            } as any
        };
    }

    /**
     * Create a single workflow that generates and concatenates all video segments
     */
    private createExtendedVideoWorkflow(params: VideoGenerationRequest): ComfyUIWorkflow {
        const totalSegments = 1 + (params.extension_count || 1);
        const extensionModel = params.i2v_model || params.model;
        
        // Detect model type
        const modelLower = params.model.toLowerCase();
        const isHunyuanVideo = modelLower.includes('hunyuan');
        const isWAN = modelLower.includes('wan');
        
        if (isHunyuanVideo) {
            return this.createHunyuanExtendedWorkflow(params, extensionModel, totalSegments);
        } else if (isWAN) {
            return this.createWANExtendedWorkflow(params, extensionModel, totalSegments);
        }
        
        throw new Error('Video extension only supported for HunyuanVideo and WAN models');
    }

    /**
     * Create HunyuanVideo extended workflow with concatenation
     * SIMPLIFIED: Just concatenate all decoded image batches from segments
     */
    private createHunyuanExtendedWorkflow(params: VideoGenerationRequest, extensionModel: string, totalSegments: number): ComfyUIWorkflow {
        console.log('[HunyuanExtended] Creating single workflow for HunyuanVideo extension');
        console.log(`[HunyuanExtended] ⚠️  LIMITATION: HunyuanVideo I2V requires separate model, using simplified T2V chaining`);
        
        const workflow: any = {};
        let nodeId = 1;
        
        // Calculate adaptive VAE tiling
        const vaeTiling = this.getAdaptiveVAETiling(params.frames, params.width, params.height);
        
        // Shared model loaders (used by all segments)
        const modelLoader = nodeId++;
        workflow[modelLoader] = {
            "inputs": {
                "model": params.model,
                "base_precision": "bf16",
                "quantization": "fp8_e4m3fn",
                "load_device": "offload_device",
                // Use provided attention_mode if available; fallback to 'auto' to avoid
                // forcing 'sdpa' on runtimes with older Torch versions.
                "attention_mode": params.attention_mode || "auto",
                "upcast_rope": true
            },
            "class_type": "HyVideoModelLoader"
        };
        
        const textEncoder = nodeId++;
        workflow[textEncoder] = {
            "inputs": {
                "llm_model": params.llm_model || "Kijai/llava-llama-3-8b-text-encoder-tokenizer",
                "clip_model": "disabled",
                "precision": "bf16",
                "apply_final_norm": false,
                "hidden_state_skip_layer": 2,
                "quantization": "disabled",
                "load_device": "offload_device"
            },
            "class_type": "DownloadAndLoadHyVideoTextEncoder"
        };
        
        const vaeLoader = nodeId++;
        workflow[vaeLoader] = {
            "inputs": {
                "model_name": params.vae_name || "hunyuanVideoSafetensors_comfyVAEBF16.safetensors",
                "precision": "bf16"
            },
            "class_type": "HyVideoVAELoader"
        };
        
        const imageBatches: number[] = [];
        
        // Generate all segments (for now, all as T2V with different prompts/seeds)
        for (let i = 0; i < totalSegments; i++) {
            const isFirstSegment = i === 0;
            const segmentPrompt = isFirstSegment 
                ? (params.extension_setup_prompt || params.prompt)
                : (params.extension_continuation_prompt || params.prompt);
            
            console.log(`[HunyuanExtended] Adding segment ${i + 1}/${totalSegments} (${isFirstSegment ? 'T2V' : 'continuation'})`);
            
            // Text encode
            const textEncode = nodeId++;
            workflow[textEncode] = {
                "inputs": {
                    "prompt": segmentPrompt,
                    "text_encoders": [textEncoder.toString(), 0]
                },
                "class_type": "HyVideoTextEncode"
            };
            
            // Sampler
            const sampler = nodeId++;
            workflow[sampler] = {
                "inputs": {
                    "model": [modelLoader.toString(), 0],
                    "hyvid_embeds": [textEncode.toString(), 0],
                    "width": params.width,
                    "height": params.height,
                    "num_frames": params.frames,
                    "steps": params.steps,
                    "embedded_guidance_scale": params.cfg_scale,
                    "flow_shift": 9.0,
                    "seed": (params.seed || Math.floor(Math.random() * 10000000000)) + i,
                    "force_offload": true,
                    "scheduler": "FlowMatchDiscreteScheduler",
                    "denoise_strength": 1.0
                },
                "class_type": "HyVideoSampler"
            };
            
            // Unload before VAE
            const unload = nodeId++;
            workflow[unload] = {
                "inputs": {
                    "latent": [sampler.toString(), 0]
                },
                "class_type": "UnloadModelsBeforeVAE"
            };
            
            // Decode
            const decode = nodeId++;
            workflow[decode] = {
                "inputs": {
                    "vae": [vaeLoader.toString(), 0],
                    "samples": [unload.toString(), 0],
                    "enable_vae_tiling": true,
                    "temporal_tiling_sample_size": vaeTiling.temporal_tiling_sample_size,
                    "spatial_tile_sample_min_size": vaeTiling.spatial_tile_sample_min_size,
                    "auto_tile_size": false,
                    "skip_latents": 0,
                    "balance_brightness": false
                },
                "class_type": "HyVideoDecode"
            };
            
            imageBatches.push(decode);
        }
        
        // Concatenate all image batches
        console.log(`[HunyuanExtended] Concatenating ${imageBatches.length} image batches`);
        let concatenatedImages = imageBatches[0];
        
        for (let i = 1; i < imageBatches.length; i++) {
            const concatNode = nodeId++;
            workflow[concatNode] = {
                "inputs": {
                    "image1": [concatenatedImages.toString(), 0],
                    "image2": [imageBatches[i].toString(), 0]
                },
                "class_type": "ImageBatch"
            };
            concatenatedImages = concatNode;
        }
        
        // Create video from concatenated images
        const createVideo = nodeId++;
        workflow[createVideo] = {
            "inputs": {
                "images": [concatenatedImages.toString(), 0],
                "fps": params.fps
            },
            "class_type": "CreateVideo"
        };
        
        // Save final video
        const saveVideo = nodeId++;
        workflow[saveVideo] = {
            "inputs": {
                "video": [createVideo.toString(), 0],
                "filename_prefix": "video/extended_hunyuan",
                "format": "auto",
                "codec": "auto"
            },
            "class_type": "SaveVideo"
        };
        
        console.log(`[HunyuanExtended] Workflow created with ${nodeId - 1} nodes`);
        console.log(`[HunyuanExtended] NOTE: All segments use T2V (true I2V requires separate model/workflow)`);
        
        return {
            prompt: workflow,
            client_id: this.clientId
        };
    }

    /**
     * Calculate adaptive VAE tiling for optimal speed vs quality
     */
    private getAdaptiveVAETiling(
        frames: number,
        width: number,
        height: number
    ): {
        spatial_tile_sample_min_size: number;
        temporal_tiling_sample_size: number;
    } {
        const pixelCount = width * height;
        
        let spatial_tile_sample_min_size: number;
        
        if (pixelCount > 1228800) {
            spatial_tile_sample_min_size = 256;
        } else if (pixelCount > 921600) {
            spatial_tile_sample_min_size = 320;
        } else if (pixelCount > 614400) {
            spatial_tile_sample_min_size = 384;
        } else {
            spatial_tile_sample_min_size = 512;
        }
        
        const temporal_tiling_sample_size = 64;
        
        return {
            spatial_tile_sample_min_size,
            temporal_tiling_sample_size
        };
    }

    /**
     * Create WAN extended workflow with concatenation
     */
    private createWANExtendedWorkflow(params: VideoGenerationRequest, extensionModel: string, totalSegments: number): ComfyUIWorkflow {
        console.log('[WANExtended] Creating single workflow for WAN extension');
        // TODO: Implement WAN-specific extended workflow
        // For now, use HunyuanVideo structure as template
        throw new Error('WAN extended workflow not yet implemented');
    }

    /**
     * Execute workflow and wait for completion
     */
    private async executeWorkflowAndWait(workflow: ComfyUIWorkflow, params: VideoGenerationRequest, onProgress?: (progress: GenerationProgress) => void): Promise<VideoGenerationResponse> {
        // Submit workflow
        const response = await axios.post(`${COMFYUI_API_URL}/prompt`, workflow);
        const promptId = response.data.prompt_id;
        
        console.log(`[ExecuteWorkflow] Prompt submitted: ${promptId}`);
        
        // Wait for completion with progress tracking
        return new Promise((resolve, reject) => {
            let intervalHandle: NodeJS.Timeout | null = null;
            let timeoutHandle: NodeJS.Timeout | null = null;
            
            const cleanup = () => {
                if (intervalHandle) clearInterval(intervalHandle);
                if (timeoutHandle) clearTimeout(timeoutHandle);
            };
            
            intervalHandle = setInterval(async () => {
                try {
                    const historyResponse = await axios.get(`${COMFYUI_API_URL}/history/${promptId}`);
                    const history = historyResponse.data[promptId];
                    
                    if (history) {
                        cleanup();
                        
                        if (history.status?.status_str === 'error') {
                            reject(new Error('Workflow execution failed'));
                            return;
                        }
                        
                        // Extract video URL from outputs
                        const outputs = history.outputs;
                        let videoUrl = '';
                        
                        for (const nodeId in outputs) {
                            const output = outputs[nodeId];
                            // Check both 'videos' and 'gifs' (VHS_VideoCombine outputs to 'gifs')
                            if (output.videos && output.videos.length > 0) {
                                videoUrl = `${COMFYUI_API_URL}/view?filename=${encodeURIComponent(output.videos[0].filename)}`;
                                break;
                            }
                            if (output.gifs && output.gifs.length > 0) {
                                videoUrl = `${COMFYUI_API_URL}/view?filename=${encodeURIComponent(output.gifs[0].filename)}`;
                                break;
                            }
                        }
                        
                        if (!videoUrl) {
                            console.error('[ExecuteWorkflow] No video output found in history:', JSON.stringify(outputs, null, 2));
                            reject(new Error('No video output found'));
                            return;
                        }
                        
                        resolve({
                            video_url: videoUrl,
                            thumbnail_url: '',
                            generation_time: 0,
                            metadata: {
                                prompt: params.prompt,
                                seed: params.seed || 0,
                                width: params.width,
                                height: params.height,
                                frames: params.frames * (1 + (params.extension_count || 0)),
                                fps: params.fps
                            }
                        });
                    }
                } catch (error) {
                    cleanup();
                    console.error('[ExecuteWorkflow] Error checking status:', error);
                    reject(error);
                }
            }, 1000); // Check every second
            
            // Timeout after 60 minutes (should rarely fire with natural termination)
            timeoutHandle = setTimeout(() => {
                cleanup();
                reject(new Error('Workflow execution timeout - exceeded 60 minutes'));
            }, 60 * 60 * 1000);
        });
    }

    /**
     * Generate video in sequential/parallel chunks
     */
    private async generateVideoSequential(
        params: VideoGenerationRequest, 
        onProgress?: (progress: GenerationProgress) => void
    ): Promise<VideoGenerationResponse> {
        console.log('[Sequential] ========================================');
        console.log('[Sequential] SEQUENTIAL/PARALLEL CHUNK GENERATION');
        console.log('[Sequential] ========================================');
        console.log(`[Sequential] 🔍 CRITICAL: Requested Resolution: ${params.width}x${params.height}`);
        console.log(`[Sequential] Received params:`, JSON.stringify({
            width: params.width,
            height: params.height,
            frames: params.frames,
            model: params.model,
            enable_sequential_processing: params.enable_sequential_processing,
            enable_parallel_chunks: params.enable_parallel_chunks,
            max_frames_per_chunk: params.max_frames_per_chunk
        }, null, 2));
        
        const safeChunkSize = params.max_frames_per_chunk || 120;  // Fixed 120 frames max per chunk
        console.log(`[Sequential] Safe chunk size: ${safeChunkSize} frames`);
        console.log(`[Sequential] Total frames: ${params.frames} frames`);
        console.log(`[Sequential] Estimated chunks: ${Math.ceil(params.frames / safeChunkSize)}`);
        
        const gpus = getDefaultGPUConfig();
        
        const config: SequentialProcessingConfig = {
            enabled: true,
            maxFramesPerChunk: 120,  // Fixed 120 frames max per chunk
            overlapFrames: 8,
            enableParallelGeneration: params.enable_parallel_chunks ?? true,
            availableGPUs: gpus
        };
        
        // Calculate chunks
        const chunks = SequentialProcessor.calculateChunks(params, config);
        console.log(`[Sequential] ⚠️ CALCULATED ${chunks.length} CHUNKS:`);
        chunks.forEach((chunk, i) => {
            console.log(`[Sequential]   Chunk ${i + 1}: frames ${chunk.startFrame}-${chunk.endFrame} (${chunk.endFrame - chunk.startFrame} frames)`);
        });
        
        if (chunks.length === 1) {
            console.log('[Sequential] ⚠️ WARNING: Only 1 chunk - sequential processing not needed!');
            console.log('[Sequential] Falling back to single generation...');
            return this.generateVideoSingle(params, onProgress);
        }
        
        // Assign to GPUs if parallel is enabled
        // NOTE: Parallel mode is DISABLED for T2V→I2V sequential strategy
        // because we need chunks to be generated in ORDER (each chunk needs the previous chunk's last frame)
        let assignedChunks = chunks;
        const useParallel = false; // Force sequential for T2V→I2V strategy
        
        if (useParallel && config.enableParallelGeneration && gpus.length > 1) {
            console.log('[Sequential] ============================================');
            console.log('[Sequential] USING PARALLEL PATH (Multiple GPUs)');
            console.log('[Sequential] ============================================');
            assignedChunks = SequentialProcessor.assignChunksToGPUs(chunks, gpus, params);
            const batches = SequentialProcessor.groupChunksIntoBatches(assignedChunks);
            
            // Generate batches in parallel by queuing all chunks simultaneously
            // ComfyUI's scheduler will handle GPU distribution
            const chunkVideos: VideoGenerationResponse[] = [];
            
            for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
                const batch = batches[batchIndex];
                console.log(`[Parallel] Processing Batch ${batchIndex + 1}/${batches.length} (${batch.length} chunks in parallel)`);
                console.log(`[Parallel] ComfyUI will distribute chunks across available GPUs automatically`);
                
                // Queue all chunks in this batch to ComfyUI simultaneously
                // ComfyUI's internal queue system will process them in parallel if GPUs are available
                const batchPromises = batch.map(async (chunk) => {
                    // 🎬 INTELLIGENT CHUNK GENERATION STRATEGY:
                    // - Chunk 0: Text-to-Video (T2V) generation from prompt
                    // - Chunk 1+: Image-to-Video (I2V) using last frame from previous chunk
                    // This approach:
                    //   ✅ Maintains better continuity (conditioned on actual previous frame)
                    //   ✅ Avoids cumulative VAE degradation (only encode/decode once per chunk)
                    //   ✅ More memory efficient (I2V uses less VRAM than T2V)
                    
                    let lastFrameImage: string | undefined;
                    
                    // For chunks after the first, extract last frame from previous chunk
                    if (chunk.chunkIndex > 0 && chunkVideos.length > 0) {
                        const previousChunk = chunkVideos[chunk.chunkIndex - 1];
                        if (previousChunk && previousChunk.video_url) {
                            console.log(`[Parallel] 🖼️  Chunk ${chunk.chunkIndex + 1}: Extracting last frame from chunk ${chunk.chunkIndex} for I2V conditioning`);
                            
                            // Extract last frame from previous chunk's video
                            lastFrameImage = await this.extractLastFrame(previousChunk.video_url);
                            
                            if (lastFrameImage) {
                                console.log(`[Parallel] ✅ Last frame extracted: ${lastFrameImage}`);
                                console.log(`[Parallel] 🎬 Using Image-to-Video (I2V) mode for chunk ${chunk.chunkIndex + 1}`);
                            } else {
                                console.log(`[Parallel] ⚠️  Failed to extract last frame, falling back to T2V for chunk ${chunk.chunkIndex + 1}`);
                            }
                        }
                    } else if (chunk.chunkIndex === 0) {
                        console.log(`[Parallel] 🎬 Chunk 1: Using Text-to-Video (T2V) mode (first chunk)`);
                    }
                    
                    const chunkRequest = SequentialProcessor.createChunkRequest(params, chunk, lastFrameImage);
                    
                    console.log(`[Parallel] Queuing Chunk ${chunk.chunkIndex + 1}/${chunks.length} (assigned to GPU ${chunk.assignedGPU}, ${chunk.estimatedVRAMUsage?.toFixed(1)} GB)`);
                    
                    // Progress callback for this chunk
                    const chunkProgress = onProgress ? (progress: GenerationProgress) => {
                        // Update with chunk context
                        const overallProgress = (batchIndex * batch.length + chunk.chunkIndex) / chunks.length;
                        const chunkProgress = (progress.current_step / progress.total_steps) / chunks.length;
                        onProgress({
                            ...progress,
                            status: 'processing',
                            current_step: Math.floor((overallProgress + chunkProgress) * 100),
                            total_steps: 100,
                            percentage: Math.floor((overallProgress + chunkProgress) * 100)
                        });
                    } : undefined;
                    
                    return this.generateVideoSingle(chunkRequest, chunkProgress);
                });
                
                // Wait for all chunks in batch to complete
                console.log(`[Parallel] Waiting for batch ${batchIndex + 1} to complete...`);
                const batchResults = await Promise.all(batchPromises);
                chunkVideos.push(...batchResults);
                
                console.log(`[Parallel] ✅ Batch ${batchIndex + 1}/${batches.length} completed`);
            }
            
            // Stitch chunks together
            console.log('[Parallel] ========================================');
            console.log('[Parallel] ALL CHUNKS GENERATED');
            console.log('[Parallel] ========================================');
            console.log(`[Parallel] Total chunks: ${chunkVideos.length}`);
            console.log(`[Parallel] Total batches: ${batches.length}`);
            console.log(`[Parallel] Expected speedup: ${(chunks.length / batches.length).toFixed(1)}x`);
            console.log('[Parallel] ========================================');
            
            // Convert to VideoChunk format for stitcher
            const videoChunks: VideoChunk[] = chunkVideos.map((video, index) => ({
                path: this.getVideoPathFromUrl(video.video_url),
                startFrame: assignedChunks[index].startFrame,
                endFrame: assignedChunks[index].endFrame,
                duration: assignedChunks[index].chunkDuration
            }));
            
            // Stitch configuration
            const stitchConfig: StitchConfig = {
                overlapFrames: config.overlapFrames,
                fps: params.fps,
                codec: 'h264',
                quality: 'high',
                deleteChunks: false  // Keep chunks for debugging
            };
            
            // Output path
            const outputDir = path.dirname(this.getVideoPathFromUrl(chunkVideos[0].video_url));
            const outputPath = path.join(outputDir, `stitched_${Date.now()}.mp4`);
            
            console.log('[Parallel] 🎬 STITCHING CHUNKS...');
            const stitchedPath = await videoStitcher.stitchChunks(
                videoChunks,
                stitchConfig,
                outputPath
            );
            
            // Return stitched video
            const stitchedUrl = this.getVideoUrlFromPath(stitchedPath);
            
            return {
                ...chunkVideos[0],
                video_url: stitchedUrl,
                metadata: {
                    ...chunkVideos[0].metadata,
                    prompt: params.prompt, // Original prompt (without chunk prefix)
                    frames: params.frames, // Full video frame count
                    image_count: chunks.length // Number of chunks stitched (reuse existing field)
                },
                // Store chunk URLs in a separate field for reference
                chunk_videos: chunkVideos.map(v => v.video_url)
            } as VideoGenerationResponse;
            
        } else {
            // Sequential (non-parallel) generation
            console.log('[Sequential] Parallel disabled - generating chunks sequentially');
            
            // 🧬 PURE LATENT MODE: Accumulate all latents, decode once at end (NO FFMPEG!)
            const usePureLatentMode = config.pureLatentMode ?? true;  // Default: true (no FFmpeg needed)
            const regroundingInterval = config.regroundingInterval ?? 4;  // Default: re-ground every 4 chunks
            
            if (usePureLatentMode) {
                logger.generation('[Sequential] 🧬 PURE LATENT MODE ENABLED (HYBRID APPROACH)');
                logger.log('[Sequential]   Strategy: Generate all chunks in latent space');
                logger.log('[Sequential]   Benefits: No FFmpeg, no quality loss, faster');
                logger.log('[Sequential]   Decode: Single VAE decode at the very end');
                logger.log('[Sequential]   🧪 Safeguards against drift:');
                logger.log(`[Sequential]      • Latent normalization (every chunk)`);
                logger.log(`[Sequential]      • Periodic re-grounding (every ${regroundingInterval} chunks)`);
                logger.log(`[Sequential]      • Deterministic seed progression (baseSeed + chunkIndex)`);
            }
            
            const chunkVideos: VideoGenerationResponse[] = [];
            let lastFrameImage: string | undefined;  // 🔧 FIX: Persist across loop iterations!
            
            for (let i = 0; i < chunks.length; i++) {
                const chunk = chunks[i];
                console.log(`\n[Sequential] ============================================`);
                console.log(`[Sequential] GENERATING CHUNK ${i + 1}/${chunks.length}`);
                console.log(`[Sequential] ============================================`);
                console.log(`[Sequential] Frames: ${chunk.startFrame}-${chunk.endFrame}`);
                console.log(`[Sequential] Total chunks so far: ${chunkVideos.length}`);
                
                let latentPath: string | undefined;
                // lastFrameImage is now declared outside the loop to persist between iterations
                
                console.log(`[Sequential] 🔍 LOOP START for chunk ${i + 1}: lastFrameImage="${lastFrameImage || 'UNDEFINED'}"`);
                
                // 🧪 PERIODIC RE-GROUNDING CHECK:
                // Every N chunks, force decode→encode to reset latent manifold
                // This prevents cumulative drift while keeping most transitions pure-latent
                const needsRegrounding = usePureLatentMode && 
                                        i > 0 && 
                                        i % regroundingInterval === 0;
                
                if (needsRegrounding) {
                    console.log(`[Sequential] ========================================`);
                    console.log(`[Sequential] 🧪 CHUNK ${i + 1}: RE-GROUNDING CYCLE`);
                    console.log(`[Sequential] ========================================`);
                    console.log(`[Sequential]   Reason: Periodic reset (every ${regroundingInterval} chunks)`);
                    console.log(`[Sequential]   Action: Decode previous latent → Extract frame → Re-encode`);
                    console.log(`[Sequential]   Benefit: Resets VAE manifold, prevents cumulative drift`);
                    console.log(`[Sequential] ========================================`);
                    
                    // For re-grounding chunks, we need to decode the previous chunk
                    // This requires the previous chunk to have been fully decoded
                    // We'll use frame extraction (like non-pure-latent mode)
                    if (chunkVideos.length > 0 && chunkVideos[i - 1].video_url) {
                        lastFrameImage = await this.extractLastFrame(chunkVideos[i - 1].video_url);
                        if (lastFrameImage) {
                            console.log(`[Sequential]   ✅ Re-grounding frame extracted: ${lastFrameImage}`);
                            console.log(`[Sequential]   🎬 Using I2V mode for manifold reset`);
                        }
                    }
                    // Clear latent path to force I2V mode
                    latentPath = undefined;
                }
                // 🖼️ FRAME EXTRACTION FOR I2V (Priority 2):
                // Extract frame from previous chunk ONLY if not already extracted
                else if (i > 0 && !lastFrameImage && chunkVideos.length > 0) {
                    const previousChunk = chunkVideos[i - 1];
                    if (previousChunk && previousChunk.video_url) {
                        console.log(`[Sequential] 🖼️ Chunk ${i + 1}: Fallback extraction - extracting last frame from chunk ${i}`);
                        
                        lastFrameImage = await this.extractLastFrame(previousChunk.video_url);
                        
                        if (lastFrameImage) {
                            console.log(`[Sequential] ✅ Last frame extracted: ${lastFrameImage}`);
                            console.log(`[Sequential] 🎬 Using Image-to-Video (I2V) mode for chunk ${i + 1}`);
                        } else {
                            console.log(`[Sequential] ⚠️ Failed to extract last frame, falling back to T2V for chunk ${i + 1}`);
                        }
                    }
                } else if (i > 0 && lastFrameImage) {
                    console.log(`[Sequential] ✅ Chunk ${i + 1}: Using previously extracted frame: ${lastFrameImage}`);
                } else if (i === 0) {
                    console.log(`[Sequential] 🎬 Chunk 1: Using Text-to-Video (T2V) mode (first chunk)`);
                }
                
                // Calculate previous chunk frames for VaceExt4fLatentPatcher
                const previousChunkFrames = i > 0 ? (chunks[i - 1].endFrame - chunks[i - 1].startFrame) : undefined;
                
                // Create chunk request with latent carryover if available
                const chunkRequest = SequentialProcessor.createChunkRequest(params, chunk, lastFrameImage, latentPath, previousChunkFrames);
                
                // � CRITICAL VERIFICATION: Log image_path status
                console.log(`\n[Sequential] ⚠️  CRITICAL I2V VERIFICATION:`);
                console.log(`[Sequential]    lastFrameImage input: "${lastFrameImage || 'UNDEFINED'}"`);
                console.log(`[Sequential]    chunkRequest.image_path: "${chunkRequest.image_path || 'UNDEFINED'}"`);
                console.log(`[Sequential]    Expected behavior: ${i === 0 ? 'T2V (no image)' : 'I2V (MUST have image)'}`);
                if (i > 0 && !chunkRequest.image_path) {
                    console.error(`[Sequential] ❌❌❌ CRITICAL ERROR: Chunk ${i + 1} has NO image_path!`);
                    console.error(`[Sequential] ❌ This will fallback to T2V instead of I2V!`);
                    console.error(`[Sequential] ❌ Frame extraction may have failed!`);
                }
                
                // �📊 DETAILED CHUNK LOGGING
                const chunkFrames = chunk.endFrame - chunk.startFrame;
                console.log(`\n[Sequential] ════════════════════════════════════════`);
                console.log(`[Sequential] 🎬 Chunk ${i + 1}/${chunks.length}`);
                console.log(`[Sequential]   Frames: ${chunk.startFrame}-${chunk.endFrame} (${chunkFrames} frames)`);
                console.log(`[Sequential]   Mode: ${i === 0 ? 'T2V (Text-to-Video)' : 'I2V (Image-to-Video)'}`);
                console.log(`[Sequential]   🖼️ I2V Frame: ${lastFrameImage || 'NONE (T2V mode)'}`);
                console.log(`[Sequential]   🎨 image_path in request: ${chunkRequest.image_path || 'NONE'}`);
                console.log(`[Sequential]   CFG: ${chunkRequest.cfg_scale.toFixed(2)} ${i > 0 && chunkRequest.cfg_scale !== params.cfg_scale ? '⬆️ (boosted for I2V)' : ''}`);
                console.log(`[Sequential]   Prompt: "${chunkRequest.prompt.substring(0, 100)}${chunkRequest.prompt.length > 100 ? '...' : ''}"`);
                console.log(`[Sequential]   Prompt words: ${chunkRequest.prompt.split(/\s+/).length}`);
                if (i > 0 && previousChunkFrames) {
                    const overlapFrames = Math.max(12, Math.min(24, Math.floor(previousChunkFrames * 0.33)));
                    console.log(`[Sequential]   Latent patch overlap: ${overlapFrames} frames (${(overlapFrames / previousChunkFrames * 100).toFixed(0)}% of previous ${previousChunkFrames})`);
                    if (lastFrameImage) {
                        console.log(`[Sequential]   I2V conditioning: ${lastFrameImage.substring(lastFrameImage.lastIndexOf('/') + 1)}`);
                    }
                }
                console.log(`[Sequential] ════════════════════════════════════════\n`);
                
                // 🎨 HYBRID LATENT + I2V MODE: Save latents for final concatenation + Decode for I2V frame extraction
                // Strategy:
                // - Chunk 1 (T2V): Decode for frame extraction + save latent
                // - Chunk 2+ (I2V): Use previous frame + latent patching, decode for next frame + save latent
                // - Final: Concatenate all latents → Single final decode of complete video
                if (usePureLatentMode) {
                    // Decode all chunks to extract frames for I2V conditioning
                    // Latents are still saved for final concatenation
                    chunkRequest.skip_vae_decode = false;
                } else {
                    // Legacy mode: Decode each chunk individually
                    chunkRequest.skip_vae_decode = false;
                }
                
                const chunkProgress = onProgress ? (progress: GenerationProgress) => {
                    onProgress({
                        ...progress,
                        status: `processing chunk ${i + 1}/${chunks.length}` as any,
                        current_step: i + (progress.current_step / progress.total_steps),
                        total_steps: chunks.length
                    });
                } : undefined;
                
                console.log(`[Sequential] 🚀 Starting generation for chunk ${i + 1}...`);
                
                try {
                    const result = await this.generateVideoSingle(chunkRequest, chunkProgress);
                    console.log(`[Sequential] ✅ Chunk ${i + 1} generation complete!`);
                    
                    if (result.video_url) {
                        console.log(`[Sequential]    Video URL: ${result.video_url}`);
                    }
                    
                    chunkVideos.push(result);
                    console.log(`[Sequential]    Total chunks completed: ${chunkVideos.length}/${chunks.length}`);
                    
                    // 🖼️ EXTRACT FRAME FOR NEXT CHUNK (I2V mode - always extract for smooth transitions)
                    // This extraction happens AFTER chunk completes, so the frame is ready for the NEXT iteration
                    if (i < chunks.length - 1 && result.video_url) {
                        const previousFrameImage = lastFrameImage;  // Save previous for comparison
                        logger.generation(`[Sequential] 🖼️ Extracting last frame from chunk ${i + 1} for next chunk I2V conditioning...`);
                        logger.log(`[Sequential]    📹 Source video: ${result.video_url}`);
                        logger.log(`[Sequential]    🔄 Previous frame: ${previousFrameImage || 'NONE (first chunk)'}`);
                        logger.log(`[Sequential]    🎯 Target resolution: ${params.width}x${params.height} (will scale if different)`);
                        
                        const extractedFrameFilename = await this.extractLastFrame(result.video_url, params.width, params.height);
                        
                        if (extractedFrameFilename) {
                            // ✅ extractLastFrame now saves directly to input/ and returns FILENAME ONLY
                            // No need to copy - file is already in the correct location
                            const inputDir = path.join(COMFYUI_BASE_DIR, 'input');
                            const inputFramePath = path.join(inputDir, extractedFrameFilename);
                            
                            logger.log(`[Sequential] 🔍 Frame extraction complete:`);
                            logger.log(`[Sequential]    Filename: ${extractedFrameFilename}`);
                            logger.log(`[Sequential]    Location: ${inputFramePath}`);
                            
                            // Verify file exists in input directory
                            if (!fsSync.existsSync(inputFramePath)) {
                                throw new Error(`Frame file not found in input directory: ${inputFramePath}`);
                            }
                            
                            const stats = fsSync.statSync(inputFramePath);
                            logger.log(`[Sequential]    ✅ Verified file exists in input dir`);
                            logger.log(`[Sequential]    � File size: ${stats.size} bytes`);
                            logger.log(`[Sequential]    �📸 LoadImage will use: "${extractedFrameFilename}"`);
                            
                            // ⚠️ ROBUSTNESS CHECK: Verify frame is DIFFERENT from previous
                            if (previousFrameImage && extractedFrameFilename === previousFrameImage) {
                                logger.error(`[Sequential] ⚠️⚠️⚠️ WARNING: Frame filename is IDENTICAL to previous!`);
                                logger.error(`[Sequential] ⚠️ This suggests frame extraction is not getting NEW frames!`);
                                logger.error(`[Sequential] ⚠️ Previous: ${previousFrameImage}`);
                                logger.error(`[Sequential] ⚠️ Current:  ${extractedFrameFilename}`);
                                logger.error(`[Sequential] ⚠️ Source video: ${result.video_url}`);
                            }
                            
                            // Store ONLY the filename for LoadImage (will be used in NEXT iteration)
                            const oldValue = lastFrameImage;
                            lastFrameImage = extractedFrameFilename;
                            logger.generation(`[Sequential] ✅ lastFrameImage UPDATED:`);
                            logger.log(`[Sequential]    📤 OLD: "${oldValue || 'NONE'}"`);
                            logger.log(`[Sequential]    📥 NEW: "${lastFrameImage}"`);
                            logger.log(`[Sequential]    🎯 Target: chunk ${i + 2} I2V conditioning`);
                        } else {
                            // Fail-fast: Frame extraction is REQUIRED for I2V MODE
                            const errorMsg = `[Sequential] ❌ CRITICAL: Frame extraction failed for chunk ${i + 1}!`;
                            logger.error(errorMsg);
                            logger.error(`[Sequential] ❌ Source video: ${result.video_url}`);
                            logger.error(`[Sequential] ❌ This will break I2V continuity!`);
                            throw new Error(`Frame extraction failed - I2V MODE cannot continue without frames`);
                        }
                    }
                    
                } catch (error) {
                    console.error(`[Sequential] ❌ Chunk ${i + 1} failed:`, error);
                    throw error;  // Re-throw to stop entire sequence (for now)
                }
            }
            
            console.log('\n[Sequential] ============================================');
            console.log(`[Sequential] ALL ${chunks.length} CHUNKS GENERATED SUCCESSFULLY!`);
            console.log('[Sequential] ========================================');
            
            // 🎬 TRADITIONAL MODE: Stitch multiple video files with FFmpeg
            console.log('[Sequential] 🎬 TRADITIONAL MODE: Stitching video chunks with FFmpeg');
            
            // Convert to VideoChunk format for stitcher
            const videoChunks: VideoChunk[] = chunkVideos.map((video, index) => ({
                path: this.getVideoPathFromUrl(video.video_url),
                startFrame: chunks[index].startFrame,
                endFrame: chunks[index].endFrame,
                duration: chunks[index].chunkDuration
            }));
            
            // Determine overlap: keyframe-aligned chunks have 0 overlap
            const actualOverlap = chunks[0]?.overlapFrames ?? config.overlapFrames;
            const isKeyframeAligned = actualOverlap === 0;
            
            console.log(`[Sequential] Stitching mode: ${isKeyframeAligned ? 'KEYFRAME-ALIGNED (adjacent chunks)' : 'TRADITIONAL (overlapping chunks)'}`);
            console.log(`[Sequential] Overlap frames: ${actualOverlap}`);
            
            // Stitch configuration
            const stitchConfig: StitchConfig = {
                overlapFrames: actualOverlap,  // 0 for keyframe-aligned, actual overlap for traditional
                fps: params.fps,
                codec: 'h264',
                quality: 'high',
                deleteChunks: false,
                // Use blending ONLY for overlapping chunks
                useBlending: !isKeyframeAligned,
                blendFrames: !isKeyframeAligned ? Math.max(4, Math.floor(actualOverlap / 3)) : undefined
            };
            
            // Output path
            const outputDir = path.dirname(this.getVideoPathFromUrl(chunkVideos[0].video_url));
            const outputPath = path.join(outputDir, `stitched_${Date.now()}.mp4`);
            
            console.log('[Sequential] 🎬 STITCHING CHUNKS...');
            const stitchedPath = await videoStitcher.stitchChunks(
                videoChunks,
                stitchConfig,
                outputPath
            );
            
            // Return stitched video
            const stitchedUrl = this.getVideoUrlFromPath(stitchedPath);
            
            return {
                ...chunkVideos[0],
                video_url: stitchedUrl,
                metadata: {
                    ...chunkVideos[0].metadata,
                    prompt: params.prompt,
                    frames: params.frames,
                    image_count: chunks.length
                },
                chunk_videos: chunkVideos.map(v => v.video_url)
            } as VideoGenerationResponse;
        }
    }

    /**
     * Convert video URL to filesystem path
     */
    private getVideoPathFromUrl(url: string): string {
        // URL format examples:
        //  - /api/view?filename=ComfyUI_00001_.mp4&subfolder=video&type=output
        //  - http://127.0.0.1:8188/view?filename=ComfyUI_00001_.mp4
        console.log(`[getVideoPathFromUrl] 🔍 INPUT URL: ${url}`);
        
        // Parse the query parameters safely with a base URL
        const urlObj = new URL(url, 'http://localhost');
        const filename = urlObj.searchParams.get('filename');
        const subfolder = urlObj.searchParams.get('subfolder') || '';

        console.log(`[getVideoPathFromUrl] 🔍 Parsed filename: ${filename}, subfolder: ${subfolder}`);

        if (!filename) {
            throw new Error(`Invalid video URL format: ${url}`);
        }

        // Build a list of candidate base output directories by walking up the parent tree.
        // This tolerates different launch contexts (root workspace, nested project, dist/compiled, etc.).
        const candidates: string[] = [];

        // Try a few parent-level resolutions (0..4 levels up) to find ComfyUI-master/output
        for (let up = 0; up <= 4; up++) {
            const ups: string[] = [];
            for (let i = 0; i < up; i++) ups.push('..');
            const base = path.resolve(process.cwd(), ...ups, 'ComfyUI-master', 'output');
            candidates.push(base);
        }

        // Also include resolutions based on current source location (helps when running from dist/compiled)
        candidates.push(path.resolve(__dirname, '..', '..', '..', 'ComfyUI-master', 'output'));
        candidates.push(path.resolve(__dirname, '..', '..', 'ComfyUI-master', 'output'));

        // Deduplicate candidates while preserving order
        const uniqCandidates = [...new Set(candidates)];

        const attempted: string[] = [];
        for (const base of uniqCandidates) {
            const candidate = subfolder && subfolder !== '' ? path.join(base, subfolder, filename) : path.join(base, filename);
            attempted.push(candidate);
            if (fsSync.existsSync(candidate)) {
                console.log(`[getVideoPathFromUrl] Resolved video path: ${candidate}`);
                return candidate;
            }
        }

        // If none exist yet, log attempted paths and return the most-likely primary candidate (first in list)
        const primaryBase = uniqCandidates.length > 0 ? uniqCandidates[0] : path.join(process.cwd(), '..', 'ComfyUI-master', 'output');
        const primary = subfolder && subfolder !== '' ? path.join(primaryBase, subfolder, filename) : path.join(primaryBase, filename);
        console.warn(`[getVideoPathFromUrl] Warning: video file not found at any expected location. Attempted:
  ${attempted.join('\n  ')}
  Returning primary candidate: ${primary}`);
        return primary;
    }
    
    /**
     * Convert filesystem path to video URL
     */
    private getVideoUrlFromPath(filePath: string): string {
        const filename = path.basename(filePath);
        const outputDir = path.basename(path.dirname(filePath));
        // Use configured COMFYUI_API_URL so URLs are consistent with the API endpoint
        const base = COMFYUI_API_URL.replace(/\/$/, '');
        if (outputDir && outputDir !== 'output') {
            return `${base}/view?filename=${encodeURIComponent(filename)}&subfolder=${encodeURIComponent(outputDir)}&type=output`;
        }
        return `${base}/view?filename=${encodeURIComponent(filename)}&type=output`;
    }
    
    /**
     * Extract latent representation from ComfyUI history for latent carryover
     * Avoids VAE encode/decode cycle for better quality and speed
     * 
     * @param promptId - ComfyUI prompt ID that generated the chunk
     * @returns Path to saved latent file, or undefined if not available
     */
    private async extractLatentFromHistory(promptId: string): Promise<string | undefined> {
        try {
            console.log(`[LatentCarryover] 🧬 Extracting latent from prompt ${promptId}`);
            
            // Check if history contains saved latent output
            const historyResponse = await axios.get(`${COMFYUI_API_URL}/history/${promptId}`);
            const history = historyResponse.data[promptId];
            
            if (!history || !history.outputs) {
                console.log(`[LatentCarryover] ❌ No history found for prompt ${promptId}`);
                return undefined;
            }
            
            // Look for SaveLatent node output (node 91 in our workflow)
            const saveLatentOutput = history.outputs["91"];
            
            if (!saveLatentOutput || !saveLatentOutput.latents || saveLatentOutput.latents.length === 0) {
                console.log(`[LatentCarryover] ⚠️  No latent output found - falling back to frame extraction`);
                return undefined;
            }
            
            const latentFile = saveLatentOutput.latents[0];

            // Construct a ComfyUI view URL and resolve it via getVideoPathFromUrl
            const fakeUrl = `/api/view?filename=${encodeURIComponent(latentFile.filename)}&subfolder=${encodeURIComponent(latentFile.subfolder || 'latents')}&type=output`;
            const latentPath = this.getVideoPathFromUrl(fakeUrl);

            if (fsSync.existsSync(latentPath)) {
                console.log(`[LatentCarryover] ✅ Latent file found: ${latentPath}`);
                return latentPath;
            } else {
                console.log(`[LatentCarryover] ❌ Latent file not found at resolved path: ${latentPath}`);
                return undefined;
            }
            
        } catch (error) {
            console.error('[LatentCarryover] ❌ Error extracting latent:', error);
            return undefined;
        }
    }

    /**
     * Extract the last frame from a video file
     * Used for I2V conditioning in sequential generation
     * FALLBACK: Only used if latent carryover is not available
     * 
     * @param videoUrl - URL of the video to extract from
     * @param targetWidth - Target width to scale the frame to (optional)
     * @param targetHeight - Target height to scale the frame to (optional)
     * @returns Path to the extracted frame image, or undefined on failure
     */
    private async extractLastFrame(videoUrl: string, targetWidth?: number, targetHeight?: number): Promise<string | undefined> {
        try {
            const videoPath = this.getVideoPathFromUrl(videoUrl);
            
            // Check if video exists
            if (!fsSync.existsSync(videoPath)) {
                console.log(`[ExtractFrame] ❌ Video not found (initial): ${videoPath}`);
                // Race condition: ComfyUI may report the file in the API before it's fully flushed to disk.
                // Retry briefly before giving up.
                const maxRetries = 12; // ~3 seconds total (12 * 250ms)
                let found = false;
                for (let attempt = 1; attempt <= maxRetries; attempt++) {
                    await new Promise(res => setTimeout(res, 250));
                    if (fsSync.existsSync(videoPath)) {
                        console.log(`[ExtractFrame] ✅ Video appeared on disk after ${attempt} attempts`);
                        found = true;
                        break;
                    }
                }

                if (!found) {
                    console.log(`[ExtractFrame] ❌ Video still not found after retries: ${videoPath}`);
                    return undefined;
                }
            }
            
            // Output path for extracted frame
            // ⚠️ CRITICAL: ComfyUI's LoadImage expects files in ComfyUI/input/ directory
            // Extract frame directly to input/ folder so LoadImage can find it
            // videoPath can be:
            //   C:\...\ComfyUI-master\output\video\file.mp4 (with video subdir)
            //   C:\...\ComfyUI-master\output\file.mp4 (without subdir)
            // Find ComfyUI root by looking for 'ComfyUI' folder in path
            const pathParts = videoPath.split(path.sep);
            const comfyUIIndex = pathParts.findIndex(p => p.toLowerCase().includes('comfyui'));
            
            if (comfyUIIndex === -1) {
                console.log(`[ExtractFrame] ❌ Could not find ComfyUI root in path: ${videoPath}`);
                return undefined;
            }
            
            const comfyUIRoot = pathParts.slice(0, comfyUIIndex + 1).join(path.sep);
            const inputDir = path.join(comfyUIRoot, 'input');
            
            // Ensure input directory exists
            if (!fsSync.existsSync(inputDir)) {
                console.log(`[ExtractFrame] 📁 Creating input directory: ${inputDir}`);
                fsSync.mkdirSync(inputDir, { recursive: true });
            }
            
            const timestamp = Date.now();
            const framePath = path.join(inputDir, `last_frame_${timestamp}.png`);
            
            console.log(`[ExtractFrame] 🎬 Extracting last frame from: ${videoPath}`);
            console.log(`[ExtractFrame] 📁 ComfyUI root: ${comfyUIRoot}`);
            console.log(`[ExtractFrame] 📁 Output: ${framePath}`);
            if (targetWidth && targetHeight) {
                console.log(`[ExtractFrame] 🎯 Target resolution: ${targetWidth}x${targetHeight} (will scale if different)`);
            }
            
            // Get total frame count to extract the exact last frame
            const probeCmd = `ffprobe -v error -select_streams v:0 -count_packets -show_entries stream=nb_read_packets -of csv=p=0 "${videoPath}"`;
            let totalFrames: number;
            try {
                const { stdout: frameCountStr } = await execAsync(probeCmd);
                totalFrames = parseInt(frameCountStr.trim());
                console.log(`[ExtractFrame] Video has ${totalFrames} frames (will extract frame ${totalFrames - 1})`);
            } catch (error: any) {
                console.error(`[ExtractFrame] ❌ Failed to get frame count:`, error.message);
                throw new Error(`Could not determine video frame count: ${error.message}`);
            }
            
            // FFmpeg command to extract the EXACT last frame (frame number = totalFrames - 1, 0-indexed)
            // CRITICAL: Use select filter with frame number to get the exact last frame
            // CRITICAL: -update 1 flag is required for single image output (not image sequence)
            // CRITICAL: Add scaling filter to match target resolution for I2V conditioning
            const scaleFilter = (targetWidth && targetHeight) 
                ? `scale=${targetWidth}:${targetHeight}:flags=lanczos,` 
                : '';
            const selectFilter = `select=eq(n\\,${totalFrames - 1})`;
            const filterComplex = `-vf "${scaleFilter}${selectFilter}"`;
            
            const command = [
                'ffmpeg',
                '-i', `"${videoPath}"`,      // Input video
                filterComplex,               // Select exact last frame + scale to target resolution
                '-frames:v', '1',            // Extract 1 frame
                '-update', '1',              // REQUIRED: Allow writing single image (not sequence)
                '-q:v', '2',                 // High quality
                '-y',                        // Overwrite
                `"${framePath}"`             // Output image
            ].join(' ');
            
            console.log(`[ExtractFrame] Command: ${command}`);
            
            // Execute FFmpeg
            try {
                const result = await execAsync(command);
                console.log(`[ExtractFrame] FFmpeg stdout: ${result.stdout || '(empty)'}`);
                if (result.stderr) {
                    console.log(`[ExtractFrame] FFmpeg stderr: ${result.stderr.substring(0, 500)}`);
                }
            } catch (execError: any) {
                console.error(`[ExtractFrame] ❌ FFmpeg execution error:`, execError.message);
                console.error(`[ExtractFrame] ❌ FFmpeg stderr:`, execError.stderr?.substring(0, 500));
                console.error(`[ExtractFrame] ❌ FFmpeg command was:`, command);
                throw new Error(`FFmpeg frame extraction failed: ${execError.message}`);
            }
            
            // Verify frame was extracted
            if (fsSync.existsSync(framePath)) {
                // ⚠️ CRITICAL: Return FILENAME ONLY for ComfyUI's LoadImage node
                const filename = path.basename(framePath);
                console.log(`[ExtractFrame] ✅ Frame extracted successfully`);
                console.log(`[ExtractFrame] 📝 Full path: ${framePath}`);
                console.log(`[ExtractFrame] 📝 File exists: ${fsSync.existsSync(framePath)}`);
                console.log(`[ExtractFrame] 📝 File size: ${fsSync.statSync(framePath).size} bytes`);
                console.log(`[ExtractFrame] 📝 Returning filename for LoadImage: "${filename}"`);
                console.log(`[ExtractFrame] 📝 ComfyUI will look for: ComfyUI/input/${filename}`);
                return filename;
            } else {
                const errorMsg = `Frame extraction failed - file not created at ${framePath}`;
                console.error(`[ExtractFrame] ❌ ${errorMsg}`);
                console.error(`[ExtractFrame] ❌ Expected path: ${framePath}`);
                console.error(`[ExtractFrame] ❌ Directory exists: ${fsSync.existsSync(path.dirname(framePath))}`);
                throw new Error(errorMsg);
            }
            
        } catch (error) {
            console.error('[ExtractFrame] ❌ Error extracting last frame:', error);
            return undefined;
        }
    }

    /**
     * Validate that required ComfyUI nodes are available before generating workflow
     */
    private async validateRequiredNodes(modelName: string): Promise<void> {
        try {
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            const availableNodes = Object.keys(response.data);
            
            const modelLower = modelName.toLowerCase();
            const missingNodes: string[] = [];
            
            // Check for HunyuanVideo nodes
            if (modelLower.includes('hunyuan')) {
                const requiredNodes = ['HyVideoModelLoader', 'DownloadAndLoadHyVideoTextEncoder', 'HyVideoVAELoader', 'HyVideoSampler', 'HyVideoDecode'];
                for (const node of requiredNodes) {
                    if (!availableNodes.includes(node)) {
                        missingNodes.push(node);
                    }
                }
                if (missingNodes.length > 0) {
                    throw new Error(`Missing HunyuanVideo nodes: ${missingNodes.join(', ')}\n📦 Install: https://github.com/kijai/ComfyUI-HunyuanVideoWrapper`);
                }
            }
            
            // Check for WAN nodes
            if (modelLower.includes('wan')) {
                const requiredNodes = ['UNETLoader', 'ModelSamplingSD3'];
                const optionalI2VNodes = ['VaceExt4fLatentPatcher', 'Wan22FirstLastFrameToVideoLatent'];
                
                // Check core WAN nodes
                for (const node of requiredNodes) {
                    if (!availableNodes.includes(node)) {
                        missingNodes.push(node);
                    }
                }
                
                // Check I2V nodes (required for sequential/hybrid mode)
                const missingI2VNodes: string[] = [];
                for (const node of optionalI2VNodes) {
                    if (!availableNodes.includes(node)) {
                        missingI2VNodes.push(node);
                    }
                }
                
                if (missingNodes.length > 0) {
                    throw new Error(`Missing critical WAN nodes: ${missingNodes.join(', ')}\n📦 Install: https://github.com/comfyanonymous/ComfyUI (core nodes)`);
                }
                
                if (missingI2VNodes.length > 0) {
                    console.error('[ValidateNodes] ========================================');
                    console.error('[ValidateNodes] ❌❌❌ I2V NOT WORKING - MISSING NODES ❌❌❌');
                    console.error('[ValidateNodes] ========================================');
                    console.error(`[ValidateNodes] Missing nodes: ${missingI2VNodes.join(', ')}`);
                    console.error('[ValidateNodes] ');
                    console.error('[ValidateNodes] 🔍 What this means:');
                    console.error('[ValidateNodes]    • Wan22FirstLastFrameToVideoLatent: Converts image → video latent (essential for I2V)');
                    console.error('[ValidateNodes]    • VaceExt4fLatentPatcher: Smooth chunk transitions');
                    console.error('[ValidateNodes] ');
                    console.error('[ValidateNodes] 📦 FIX: Install missing custom nodes in ComfyUI:');
                    console.error('[ValidateNodes]    1. Open ComfyUI Manager (http://127.0.0.1:8188)');
                    console.error('[ValidateNodes]    2. Search & Install: "ComfyUI--Wan22FirstLastFrameToVideoLatent"');
                    console.error('[ValidateNodes]    3. Search & Install: "ComfyUI-SocksLatentPatcher" (includes VaceExt4fLatentPatcher)');
                    console.error('[ValidateNodes]    4. Restart ComfyUI');
                    console.error('[ValidateNodes]    5. Restart this backend (npm start)');
                    console.error('[ValidateNodes] ');
                    console.error('[ValidateNodes] 📝 Both nodes are already in your custom_nodes folder!');
                    console.error('[ValidateNodes] 📝 If you still see this, ComfyUI may need a restart');
                    console.error('[ValidateNodes] ========================================');
                    
                    // DON'T throw - allow generation to proceed with T2V fallback
                    console.warn('[ValidateNodes] ⚠️ WARNING: Proceeding with T2V-only mode (no I2V)');
                    console.warn('[ValidateNodes] ⚠️ Chunk transitions may be less smooth');
                }
            }
            
            // Check for video helper nodes (required for all video models)
            if (!availableNodes.includes('VHS_VideoCombine')) {
                throw new Error(`Missing Video Helper nodes: VHS_VideoCombine\n📦 Install: https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite`);
            }
            
            console.log('[ValidateNodes] ✅ All required ComfyUI nodes are available');
        } catch (error: any) {
            if (error.message.includes('Missing')) {
                throw error; // Re-throw validation errors
            }
            // If API call fails, log warning but don't block (ComfyUI might be starting up)
            console.warn('[ValidateNodes] ⚠️ Could not validate nodes:', error.message);
        }
    }

    /**
     * Generate a single video (original implementation)
     */
    private async generateVideoSingle(params: VideoGenerationRequest, onProgress?: (progress: GenerationProgress) => void): Promise<VideoGenerationResponse> {
        try {
            console.log('[GenerateVideo] ========================================');
            console.log('[GenerateVideo] RECEIVED PARAMETERS:');
            console.log('[GenerateVideo] ========================================');
            console.log(`[GenerateVideo] Model: ${params.model}`);
            console.log(`[GenerateVideo] Resolution: ${params.width}x${params.height}`);
            console.log(`[GenerateVideo] Frames: ${params.frames}`);
            console.log(`[GenerateVideo] Steps: ${params.steps}`);
            console.log(`[GenerateVideo] CFG Scale: ${params.cfg_scale}`);
            console.log(`[GenerateVideo] Scheduler: ${params.scheduler}`);
            console.log(`[GenerateVideo] Sampler: ${params.sampler_name}`);
            console.log(`[GenerateVideo] VAE: ${params.vae_name || "auto"}`);
            console.log(`[GenerateVideo] Seed: ${params.seed || "random"}`);
            console.log(`[GenerateVideo] Prompt: "${params.prompt.substring(0, 50)}..."`);
            console.log(`[GenerateVideo] GPU Device: ${params.gpu_device || 1}`);
            console.log(`[GenerateVideo] 🎨 I2V Image Path: ${params.image_path || 'NONE'}`);
            console.log(`[GenerateVideo] 🧬 Latent Path: ${params.latent_path || 'NONE'}`);
            console.log(`[GenerateVideo] 🔍 Skip VAE Decode: ${params.skip_vae_decode || false}`);
            console.log('[GenerateVideo] ========================================');
            
            // ✅ FAST-FAIL: Validate required nodes are available BEFORE workflow creation
            await this.validateRequiredNodes(params.model);
            
            // ✅ CRITICAL: Ensure model cache is loaded before workflow creation
            if (!this.unetsCache || !this.checkpointsCache) {
                console.log('[GenerateVideo] Model cache not loaded, fetching from ComfyUI...');
                await this.getModels();
                console.log('[GenerateVideo] Cache loaded:', {
                    unets: this.unetsCache?.length || 0,
                    checkpoints: this.checkpointsCache?.length || 0
                });
            }
            // Ensure text encoders cache is loaded for encoder selection logic
            if (!this.textEncodersCache) {
                console.log('[GenerateVideo] Text encoders cache not loaded, fetching from ComfyUI...');
                await this.getTextEncoders().then((list) => {
                    this.textEncodersCache = list;
                }).catch((e) => {
                    console.warn('[GenerateVideo] Failed to fetch text encoders list:', e?.message || e);
                });
                const _encCount = Array.isArray(this.textEncodersCache) ? (this.textEncodersCache as string[]).length : 0;
                console.log('[GenerateVideo] Text encoders cached:', _encCount);
            }
            
            const workflow = this.createVideoWorkflow(params);
            
            // DEBUG: Log workflow structure for troubleshooting
            console.log('[GenerateVideo] ========================================');
            console.log('[GenerateVideo] GENERATED WORKFLOW:');
            console.log('[GenerateVideo] ========================================');
            console.log('[GenerateVideo] Workflow nodes:', Object.keys(workflow.prompt).join(', '));
            
            // Log key nodes (check for both old and new node IDs)
            if (workflow.prompt["12"]) {
                console.log('[GenerateVideo] Node 12 (UNETLoader):', JSON.stringify(workflow.prompt["12"], null, 2));
            }
            if (workflow.prompt["10"]) {
                console.log('[GenerateVideo] Node 10 (VAELoader):', JSON.stringify(workflow.prompt["10"], null, 2));
            }
            if (workflow.prompt["11"]) {
                console.log('[GenerateVideo] Node 11 (DualCLIPLoader):', JSON.stringify(workflow.prompt["11"], null, 2));
            }
            if (workflow.prompt["17"]) {
                console.log('[GenerateVideo] Node 17 (BasicScheduler):', JSON.stringify(workflow.prompt["17"], null, 2));
            }
            if (workflow.prompt["26"]) {
                console.log('[GenerateVideo] Node 26 (FluxGuidance):', JSON.stringify(workflow.prompt["26"], null, 2));
            }
            console.log('[GenerateVideo] ========================================');
            
            // Queue the prompt
            console.log('[GenerateVideo] Queueing prompt to ComfyUI...');
            const response = await axios.post(`${COMFYUI_API_URL}/prompt`, workflow);
            
            // ✅ FAST-FAIL: Check for immediate errors from ComfyUI (missing nodes, invalid parameters)
            if (response.data.error) {
                const error = response.data.error;
                console.error('[GenerateVideo] ❌ ComfyUI rejected workflow:', error);
                
                // Parse error message for common issues
                let errorMessage = 'ComfyUI workflow error';
                if (error.message) {
                    errorMessage = error.message;
                }
                
                // Check for missing custom nodes
                if (error.node_errors) {
                    const nodeErrors = Object.entries(error.node_errors);
                    if (nodeErrors.length > 0) {
                        const [nodeId, nodeError]: [string, any] = nodeErrors[0];
                        const className = workflow.prompt[nodeId]?.class_type || 'Unknown';
                        errorMessage = `Missing ComfyUI node: ${className} (node ${nodeId})\n`;
                        errorMessage += `Error: ${nodeError.class_type || nodeError.message || JSON.stringify(nodeError)}`;
                        
                        // Provide helpful installation instructions
                        if (className.includes('HyVideo') || className.includes('Hunyuan')) {
                            errorMessage += '\n\n📦 Install HunyuanVideo nodes: https://github.com/kijai/ComfyUI-HunyuanVideoWrapper';
                        } else if (className === 'WanImageToVideo' || className === 'VaceExt4fLatentPatcher') {
                            errorMessage += '\n\n❌ CRITICAL: I2V nodes missing! Sequential/hybrid workflow requires these nodes.';
                            errorMessage += '\n📦 Install ComfyUI_ExtraModels: https://github.com/city96/ComfyUI_ExtraModels';
                            errorMessage += '\n📝 After installation:';
                            errorMessage += '\n   1. Restart ComfyUI completely';
                            errorMessage += '\n   2. Restart this backend server';
                            errorMessage += '\n   3. Verify nodes appear in ComfyUI node menu';
                        } else if (className.includes('Wan')) {
                            errorMessage += '\n\n📦 Install WAN nodes: https://github.com/logtd/ComfyUI-GGUF & https://github.com/city96/ComfyUI-GGUF';
                        } else if (className.includes('VHS') || className.includes('Video')) {
                            errorMessage += '\n\n📦 Install Video Helpers: https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite';
                        }
                    }
                }
                
                throw new Error(errorMessage);
            }
            
            const promptId = response.data.prompt_id;
            console.log(`[GenerateVideo] ✅ Prompt queued with ID: ${promptId}`);

            if (onProgress) {
                console.log(`[GenerateVideo] Registering progress callback for prompt ${promptId}`);
                this.progressCallbacks.set(promptId, onProgress);
            } else {
                console.log('[GenerateVideo] WARNING: No progress callback provided!');
            }

            // ✅ OPTIMIZATION: Adaptive polling with exponential backoff
            return new Promise((resolve, reject) => {
                let pollInterval = 500;  // Start with 500ms
                let pollCount = 0;
                // No artificial timeout - rely on ComfyUI's natural termination signals:
                // - execution_success (via WebSocket)
                // - execution_error (via WebSocket)
                // - WebSocket disconnect (ComfyUI crash)
                // Safety net only: 24 hours (for truly stuck cases)
                const maxTimeSeconds = 24 * 60 * 60;  // 24 hours safety net
                const startTime = Date.now();
                let timeoutHandle: NodeJS.Timeout | null = null;
                let isCompleted = false;
                
                const checkStatus = async () => {
                    // Don't check status if already completed or timed out
                    if (isCompleted) return;
                    
                    pollCount++;
                    const elapsedSeconds = Math.floor((Date.now() - startTime) / 1000);
                    
                    // Log every 60 seconds to show we're still alive
                    if (pollCount % 120 === 0) {  // Every 60s (120 polls * 500ms)
                        const minutes = Math.floor(elapsedSeconds / 60);
                        console.log(`[GenerateVideo] Still generating... ${minutes} min ${elapsedSeconds % 60}s elapsed (poll #${pollCount})`);
                    }
                    
                    try {
                        const historyResponse = await axios.get(`${COMFYUI_API_URL}/history/${promptId}`);
                        const history = historyResponse.data[promptId];

                        if (history && history.status?.completed) {
                            isCompleted = true;
                            if (timeoutHandle) clearTimeout(timeoutHandle);
                            console.log(`[GenerateVideo] Generation completed after ${elapsedSeconds}s`);
                            this.progressCallbacks.delete(promptId);
                            
                            const outputs = history.outputs;
                            
                            // Try to get video output from different node IDs
                            // Node 80: WAN workflow video save node
                            // Node 8: AnimateDiff workflow
                            // Node 7: Simple batch workflow
                            let videoOutput = outputs["80"] || outputs["8"] || outputs["7"];
                            
                            // 🧬 Check for saved latent (Node 91: SaveLatent)
                            let latentOutput = outputs["91"];
                            let latentUrl: string | undefined;
                            
                            if (latentOutput && latentOutput.latents && latentOutput.latents.length > 0) {
                                const latent = latentOutput.latents[0];
                                latentUrl = `/api/view?filename=${latent.filename}&subfolder=${latent.subfolder || 'latents'}&type=${latent.type || 'output'}`;
                                console.log(`[GenerateVideo] 🧬 Latent saved: ${latentUrl}`);
                            }
                            
                            // Check for video in both 'images' and 'gifs' fields
                            // WAN uses 'images', AnimateDiff uses 'gifs'
                            let videoArray = videoOutput?.images || videoOutput?.gifs;
                            
                            if (videoArray && videoArray.length > 0) {
                                // Video was generated successfully
                                const video = videoArray[0];
                                resolve({
                                    video_url: `/api/view?filename=${video.filename}&subfolder=${video.subfolder || ''}&type=${video.type || 'output'}`,
                                    thumbnail_url: `/api/view?filename=${video.filename}&subfolder=${video.subfolder || ''}&type=${video.type || 'output'}`,
                                    latent_url: latentUrl,  // 🧬 Include latent URL for carryover
                                    generation_time: Date.now() - parseInt(promptId, 16),
                                    metadata: {
                                        prompt: params.prompt,
                                        seed: params.seed || 0,
                                        width: params.width,
                                        height: params.height,
                                        frames: params.frames,
                                        fps: params.fps
                                    }
                                });
                            }
                            // 🧬 PURE LATENT MODE: No video output (only latent saved)
                            else if (latentUrl && params.skip_vae_decode) {
                                console.log('[GenerateVideo] 🧬 Pure latent mode: Latent saved, no video output');
                                resolve({
                                    video_url: '',  // No video in pure latent mode
                                    thumbnail_url: '',
                                    latent_url: latentUrl,  // 🧬 Return latent URL for next chunk
                                    generation_time: Date.now() - parseInt(promptId, 16),
                                    metadata: {
                                        prompt: params.prompt,
                                        seed: params.seed || 0,
                                        width: params.width,
                                        height: params.height,
                                        frames: params.frames,
                                        fps: params.fps
                                    }
                                });
                            }
                            // Fallback: check for image output
                            else {
                                // Try node 7 first (AnimateDiff workflow VAEDecode)
                                let imageOutput = outputs["7"];
                                if (!imageOutput) {
                                    // Try node 6 (Simple batch workflow VAEDecode)
                                    imageOutput = outputs["6"];
                                }
                                
                                if (imageOutput && imageOutput.images && imageOutput.images.length > 0) {
                                    const images = imageOutput.images;
                                    const firstImage = images[0];
                                    resolve({
                                        video_url: `/api/view?filename=${firstImage.filename}&subfolder=${firstImage.subfolder || ''}&type=${firstImage.type || 'output'}`,
                                        thumbnail_url: `/api/view?filename=${firstImage.filename}&subfolder=${firstImage.subfolder || ''}&type=${firstImage.type || 'output'}`,
                                        generation_time: Date.now() - parseInt(promptId, 16),
                                        metadata: {
                                            prompt: params.prompt,
                                            seed: params.seed || 0,
                                            width: params.width,
                                            height: params.height,
                                            frames: params.frames,
                                            fps: params.fps,
                                            image_count: images.length
                                        }
                                    });
                                } else {
                                    reject(new Error('No video or image output found. Check ComfyUI console for errors.'));
                                }
                            }
                        } else if (history && history.status?.status_str === 'error') {
                            isCompleted = true;
                            if (timeoutHandle) clearTimeout(timeoutHandle);
                            this.progressCallbacks.delete(promptId);  // ✅ Cleanup on error
                            reject(new Error('Generation failed'));
                        } else {
                            // Still processing - safety net timeout (should never fire in normal operation)
                            if (elapsedSeconds >= maxTimeSeconds) {
                                isCompleted = true;
                                if (timeoutHandle) clearTimeout(timeoutHandle);
                                this.progressCallbacks.delete(promptId);  // ✅ Cleanup on timeout
                                console.log(`[GenerateVideo] ⚠️ SAFETY TIMEOUT after ${Math.floor(elapsedSeconds / 3600)} hours`);
                                console.log(`[GenerateVideo] This indicates ComfyUI may be stuck. Check ComfyUI console.`);
                                reject(new Error(`Safety timeout - generation exceeded ${Math.floor(maxTimeSeconds / 3600)} hours. ComfyUI may be stuck.`));
                                return;
                            }
                            
                            // ✅ Increase interval over time
                            if (pollCount > 10) pollInterval = 1000;   // After 5s: poll every 1s
                            if (pollCount > 30) pollInterval = 2000;   // After 35s: poll every 2s
                            if (pollCount > 60) pollInterval = 3000;   // After 95s: poll every 3s
                            
                            timeoutHandle = setTimeout(checkStatus, pollInterval);
                        }
                    } catch (error) {
                        isCompleted = true;
                        if (timeoutHandle) clearTimeout(timeoutHandle);
                        this.progressCallbacks.delete(promptId);  // ✅ Cleanup on exception
                        reject(error);
                    }
                };

                checkStatus();
            });
        } catch (error: any) {
            // ✅ Final safety net: ensure callback is removed on any error
            if (onProgress) {
                const promptIdMatch = error.message?.match(/prompt_id: (\S+)/);
                if (promptIdMatch) {
                    this.progressCallbacks.delete(promptIdMatch[1]);
                }
            }
            throw new Error(`Error generating video: ${error.message}`);
        }
    }

    // ✅ OPTIMIZATION: Cached models list with separate UNET/Checkpoint tracking
    private unetsCache: string[] | null = null;
    private checkpointsCache: string[] | null = null;
    // Cached text encoders list
    private textEncodersCache: string[] | null = null;

    // ✅ OPTIMIZATION: Cached models list (excludes I2V models for main dropdown)
    async getModels(): Promise<string[]> {
        try {
            // Check cache first
            if (this.modelsCache && 
                Date.now() - this.modelsCache.timestamp < this.CACHE_DURATION) {
                console.log('Returning cached models list (T2V only)');
                return this.modelsCache.data;
            }
            
            // Fetch fresh data
            console.log('Fetching fresh models list from ComfyUI');
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            
            // Get checkpoint models (models/checkpoints/)
            const checkpoints = response.data.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
            
            // Get UNET models (models/diffusion_models/) - used by official WAN
            const unets = response.data.UNETLoader?.input?.required?.unet_name?.[0] || [];
            
            // Cache separately for model type detection
            this.unetsCache = unets;
            this.checkpointsCache = checkpoints;
            
            // Combine both lists (UNET models first for priority)
            const allModels = [...unets, ...checkpoints];
            
            // ✅ FILTER OUT I2V MODELS from main model list
            // I2V models are only for video extension, not primary generation
            const t2vModels = allModels.filter(model => {
                const modelLower = model.toLowerCase();
                return !modelLower.includes('i2v') && 
                       !modelLower.includes('_i2v_');
            });
            
            console.log(`Found ${unets.length} UNET models and ${checkpoints.length} checkpoint models`);
            console.log(`Filtered to ${t2vModels.length} T2V models (excluded ${allModels.length - t2vModels.length} I2V models)`);
            
            // Update cache with T2V models only
            this.modelsCache = {
                data: t2vModels,
                timestamp: Date.now()
            };
            
            return t2vModels;
        } catch (error: any) {
            // Return stale cache on error if available
            if (this.modelsCache) {
                console.warn('Using cached models due to API error');
                return this.modelsCache.data;
            }
            throw new Error(`Error fetching models: ${error.message}`);
        }
    }

    /**
     * Get only Image2Video models (models with 'i2v' in their name)
     * Used for video extension feature
     */
    async getI2VModels(): Promise<string[]> {
        try {
            console.log('Fetching I2V models list from ComfyUI');
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            
            // Get checkpoint models
            const checkpoints = response.data.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
            
            // Get UNET models
            const unets = response.data.UNETLoader?.input?.required?.unet_name?.[0] || [];
            
            // Combine both lists
            const allModels = [...unets, ...checkpoints];
            
            // ✅ FILTER FOR I2V MODELS ONLY
            const i2vModels = allModels.filter(model => {
                const modelLower = model.toLowerCase();
                return modelLower.includes('i2v') || modelLower.includes('_i2v_');
            });
            
            console.log(`Found ${i2vModels.length} I2V models`);
            if (i2vModels.length > 0) {
                console.log('I2V models:', i2vModels.join(', '));
            }
            
            return i2vModels;
        } catch (error: any) {
            console.error('Error fetching I2V models:', error.message);
            return [];
        }
    }

    /**
     * Check if a model is a UNET model (in diffusion_models folder)
     * Returns true if model should use UNETLoader, false if it should use CheckpointLoaderSimple
     */
    private isUNETModel(modelName: string): boolean {
        // If we have cached UNET list, check if model is in it
        if (this.unetsCache) {
            return this.unetsCache.includes(modelName);
        }
        
        // Fallback: name-based detection for WAN/HunyuanVideo models
        const modelLower = modelName.toLowerCase();
        return modelLower.includes('hunyuan') ||
               modelLower.includes('wan2') ||
               modelLower.includes('wan_2') ||
               modelLower.includes('_t2v_') ||
               modelLower.includes('_i2v_');
    }

    // Method to manually invalidate cache (e.g., after model installation)
    invalidateModelsCache(): void {
        console.log('Models cache invalidated');
        this.modelsCache = null;
    }

    async getVAEModels(): Promise<string[]> {
        try {
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            const vaes = response.data.VAELoader?.input?.required?.vae_name?.[0] || [];
            
            console.log(`Found ${vaes.length} VAE models`);
            return vaes;
        } catch (error: any) {
            console.error('Error fetching VAE models:', error.message);
            // Return default VAEs if API fails (based on commonly installed VAEs)
            return [
                'wan_2.1_vae.safetensors',
                'wan16xVae_v10.safetensors',
                'hunyuanVideoSafetensors_comfyVAEFP8.safetensors'
            ];
        }
    }

    async getLLMModels(): Promise<string[]> {
        try {
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            // Check for Kijai's DownloadAndLoadHyVideoTextEncoder node
            const llms = response.data.DownloadAndLoadHyVideoTextEncoder?.input?.required?.llm_model?.[0] || [];
            
            console.log(`Found ${llms.length} LLM/Text Encoder models`);
            return llms;
        } catch (error: any) {
            console.error('Error fetching LLM models:', error.message);
            // Return default LLMs if API fails (based on Kijai wrapper defaults)
            return [
                'Kijai/llava-llama-3-8b-text-encoder-tokenizer',
                'huggingface/llava-llama-3-8b-text-encoder-tokenizer'
            ];
        }
    }

    async getLoRAModels(): Promise<string[]> {
        try {
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            // Get LoRA files from LoraLoaderModelOnly node
            const loras = response.data.LoraLoaderModelOnly?.input?.required?.lora_name?.[0] || [];
            
            console.log(`Found ${loras.length} LoRA models`);
            return loras;
        } catch (error: any) {
            console.error('Error fetching LoRA models:', error.message);
            // Return empty array if API fails
            return [];
        }
    }

    async getTextEncoders(): Promise<string[]> {
        try {
            if (this.textEncodersCache && (Date.now() - (this.modelsCache?.timestamp || 0) < this.CACHE_DURATION)) {
                return this.textEncodersCache;
            }
            const response = await axios.get(`${COMFYUI_API_URL}/object_info`);
            const encs = response.data.CLIPLoader?.input?.required?.clip_name?.[0] || [];
            // also include DualCLIPLoader filenames (they use same filename list)
            this.textEncodersCache = encs;
            return encs;
        } catch (error: any) {
            console.warn('Error fetching text encoders:', error.message);
            return ['clip_l.safetensors', 'umt5_xxl_fp8_e4m3fn_scaled.safetensors'];
        }
    }

    /**
     * Get optimal VAE for a model, ensuring it exists in ComfyUI
     * Returns first available VAE if optimal not found
     */
    getOptimalVAE(modelName: string): string {
        const modelLower = modelName.toLowerCase();
        
        // Define optimal VAE per model type (in priority order)
        let preferredVAEs: string[] = [];
        
        // HunyuanVideo models
        if (modelLower.includes('hunyuan') && modelLower.includes('video')) {
            // ✅ FIX: Match VAE precision with model precision
            if (modelLower.includes('fp8')) {
                preferredVAEs = [
                    'hunyuanVideoSafetensors_comfyVAEFP8.safetensors',  // ✅ FP8 quantized VAE for FP8 models
                    'hunyuan_video_vae.safetensors'  // Fallback to standard VAE
                ];
            } else {
                preferredVAEs = [
                    'hunyuan_video_vae.safetensors',  // ✅ 470MB official version for standard models
                    'hunyuanVideoSafetensors_comfyVAEFP8.safetensors',  // Fallback to FP8 VAE
                    'hunyuan_video_vae.pt'
                ];
            }
        }
        // WAN 2.2 models (catches wan2.2, wan22, wan_2.2)
        else if (modelLower.includes('wan2.2') || 
                 modelLower.includes('wan_2.2') ||
                 modelLower.includes('wan22') ||
                 (modelLower.includes('wan') && modelLower.includes('animate')) ||
                 (modelLower.includes('wan') && modelLower.includes('remix'))) {
            preferredVAEs = [
                'wan_2.1_vae.safetensors',     // ✅ Works with WAN 2.2, properly detected
                'wan2.2_vae.safetensors'       // If available (not currently installed)
                // NOTE: wan16xVae_v10.safetensors NOT USED - ComfyUI doesn't detect it properly
            ];
        }
        // WAN 2.1 models (specific detection for FusionX)
        // NOTE: Must NOT check 'wan21' because it matches 'wan22' - use exact patterns only
        else if (modelLower.includes('fusionx') || 
                 modelLower.includes('wan2.1') || 
                 modelLower.includes('wan_2.1')) {
            preferredVAEs = [
                'wan_2.1_vae.safetensors'
            ];
        }
        // Generic WAN models (fallback for any other WAN variant)
        else if (modelLower.includes('wan') && 
                 (modelLower.includes('_t2v_') || modelLower.includes('_i2v_'))) {
            preferredVAEs = [
                'wan_2.1_vae.safetensors'
            ];
        }
        // Default: return any available VAE
        else {
            preferredVAEs = [
                'wan_2.1_vae.safetensors',
                'wan16xVae_v10.safetensors',
                'hunyuanVideoSafetensors_comfyVAEFP8.safetensors'
            ];
        }
        
        // Return first preferred VAE (ComfyUI will validate if it exists)
        // If none exist, ComfyUI will show error which is correct behavior
        return preferredVAEs[0];
    }

    getRecommendedVAE(modelName: string): { vae: string, reason: string } {
        const modelLower = modelName.toLowerCase();
        
        // WAN 2.2 5B model needs wan2.2 VAE
        if (modelLower.includes('wan2.2') && modelLower.includes('5b')) {
            return {
                vae: 'wan2.2_vae.safetensors',
                reason: '🎬 WAN 2.2 5B model requires wan2.2 VAE for 3D video generation'
            };
        }
        
        // WAN 2.2 14B models use wan 2.1 VAE (video-specific)
        if (modelLower.includes('wan2.2') && modelLower.includes('14b')) {
            return {
                vae: 'wan_2.1_vae.safetensors',
                reason: '🎬 WAN 2.2 14B models require wan 2.1 VAE (properly detected by ComfyUI)'
            };
        }
        
        // HunyuanVideo (Official WAN) - Uses 3D Causal VAE (4x8x16 compression)
        // Research: https://huggingface.co/tencent/HunyuanVideo
        // 13B parameter model, largest open-source video generator
        // ✅ FIX: Match VAE precision with model precision
        if (modelLower.includes('hunyuan') && modelLower.includes('video')) {
            if (modelLower.includes('fp8')) {
                return {
                    vae: 'hunyuanVideoSafetensors_comfyVAEFP8.safetensors',
                    reason: '🎬 HunyuanVideo FP8 model uses FP8 quantized 3D Causal VAE'
                };
            } else {
                return {
                    vae: 'hunyuan_video_vae.safetensors',
                    reason: '🎬 HunyuanVideo uses 3D Causal VAE (470MB official version)'
                };
            }
        }
        
        // Legacy WAN 2.1 models use wan 2.1 VAE
        // NOTE: Must NOT check 'wan21' because it matches 'wan22' - use exact patterns only
        if (modelLower.includes('wan2.1') || modelLower.includes('wan_2.1') || modelLower.includes('hunyuan')) {
            return {
                vae: 'wan_2.1_vae.safetensors',
                reason: '🎬 WAN/Legacy Hunyuan models require video-specific VAE for temporal coherence'
            };
        }
        
        // CivitAI WAN22 models (likely based on 14B)
        if (modelLower.includes('wan22') || modelLower.includes('wan_')) {
            return {
                vae: 'wan_2.1_vae.safetensors',
                reason: '🎬 WAN community models typically use wan 2.1 VAE'
            };
        }
        
        // SD3 models (MMDiT architecture) - have optimized built-in VAE
        if (modelLower.includes('sd3') || modelLower.includes('sd_3')) {
            return {
                vae: 'checkpoint',
                reason: '📦 SD3 MMDiT models have optimized built-in VAE (recommended)'
            };
        }
        
        // SVD models might need specific VAE or built-in
        if (modelLower.includes('svd')) {
            return {
                vae: 'checkpoint',
                reason: '📦 Stable Video Diffusion models use built-in VAE'
            };
        }
        
        // SD 1.5 models - EMA VAE is ESSENTIAL (HuggingFace research confirms)
        // EMA VAE provides smooth gradients and prevents color issues
        if (modelLower.includes('v1-5') || modelLower.includes('v1_5') || 
            modelLower.includes('sd15') || modelLower.includes('sd-v1-5') ||
            modelLower.includes('sd_15') || modelLower.includes('1.5')) {
            return {
                vae: 'vae-ft-ema-560000-ema-pruned.safetensors',
                reason: '⭐ EMA VAE essential for SD 1.5 - smooth gradients, accurate colors (HF research)'
            };
        }
        
        // SDXL models - built-in VAE is optimized (can also use sdxl_vae.safetensors)
        if (modelLower.includes('xl') || modelLower.includes('sdxl') || 
            modelLower.includes('pony') || modelLower.includes('juggernaut')) {
            return {
                vae: 'sdxl_vae.safetensors',
                reason: '📦 SDXL VAE optimized for 1024x1024 - use built-in or separate sdxl_vae'
            };
        }
        
        // Default: EMA VAE for unknown models
        return {
            vae: 'vae-ft-ema-560000-ema-pruned.safetensors',
            reason: '⭐ EMA VAE is a safe default for most Stable Diffusion models'
        };
    }

    /**
     * Smart VAE selection - ONLY used when user selects "Auto-detect"
     * Priority: ALWAYS respect user choice > Only auto-detect if empty/unset
     */
    getSmartVAE(modelName: string, userVAE?: string): string {
        // ✅ CRITICAL: ALWAYS respect user's explicit choice
        // Only auto-detect if user selected "Auto-detect" (empty string) or didn't select anything
        if (userVAE && userVAE !== '') {
            console.log(`✅ Using user-selected VAE: ${userVAE}`);
            return userVAE;
        }
        
        // User chose "Auto-detect" - apply smart selection
        console.log(`🤖 Auto-detecting VAE for model: ${modelName}`);
        const modelLower = modelName.toLowerCase();
        
        // HunyuanVideo models - match VAE precision with model precision
        if (modelLower.includes('hunyuan') && modelLower.includes('video')) {
            // FP8 models need FP8 VAE, standard models need standard VAE
            if (modelLower.includes('fp8')) {
                console.log('🤖 Auto-selected HunyuanVideo FP8 VAE: hunyuanVideoSafetensors_comfyVAEFP8.safetensors');
                return 'hunyuanVideoSafetensors_comfyVAEFP8.safetensors';  // ✅ FP8 quantized VAE for FP8 models
            } else {
                console.log('🤖 Auto-selected HunyuanVideo VAE: hunyuan_video_vae.safetensors');
                return 'hunyuan_video_vae.safetensors';  // ✅ 470MB official version for standard models
            }
        }
        
        // WAN models - use WAN 2.1 VAE (16 channels, 8x compression - matches custom node)
        if (modelLower.includes('wan')) {
            console.log('🤖 Auto-selected WAN VAE: wan_2.1_vae.safetensors');
            return 'wan_2.1_vae.safetensors';  // ✅ 16 channels, 8x spatial compression
        }
        
        // Fallback to checkpoint VAE for other models
        console.log('🤖 Auto-selected: checkpoint built-in VAE');
        return 'checkpoint';
    }

    async getSchedulers(): Promise<string[]> {
        return ['normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'ddim_uniform'];
    }

    async getSamplers(): Promise<string[]> {
        // Return all available ComfyUI samplers
        // Deterministic samplers (best for WAN models): euler, dpm_2, dpm++_2m, heun, dpm++_2s
        // Stochastic samplers (for variation): euler_ancestral, dpm_2_ancestral, dpm++_sde
        return [
            'euler',              // ⭐ Recommended for WAN - deterministic, fast, clean
            'euler_ancestral',    // Stochastic - adds noise (good for SD 1.5, bad for WAN)
            'heun',              // Deterministic - higher quality, slower
            'dpm_2',             // Deterministic - good balance
            'dpm_2_ancestral',   // Stochastic - ancestral variant
            'lms',               // Linear multi-step
            'dpm_fast',          // Fast variant
            'dpm_adaptive',      // Adaptive step size
            'dpmpp_2s_ancestral', // DPM++ stochastic
            'dpmpp_sde',         // DPM++ stochastic differential equation
            'dpmpp_2m',          // DPM++ 2M - good for quality
            'dpmpp_2m_sde',      // DPM++ 2M with SDE
            'dpmpp_3m_sde',      // DPM++ 3M with SDE
            'ddim',              // DDIM - deterministic
            'uni_pc',            // UniPC - fast and efficient
            'uni_pc_bh2'         // UniPC variant
        ];
    }

    getRecommendedSampler(modelName: string): { sampler: string, reason: string } {
        const modelLower = modelName.toLowerCase();
        
        // HunyuanVideo (Official WAN): euler (Flow Matching optimized)
        // Research: HunyuanVideo uses Flow Matching scheduler (shift=7.0)
        // Flow Matching works best with euler sampler (deterministic)
        // Official inference uses 50 steps @ CFG 6.0
        if (modelLower.includes('hunyuan') && modelLower.includes('video')) {
            return {
                sampler: 'euler',
                reason: '⭐ HunyuanVideo Flow Matching optimized - use 50 steps, CFG 6.0, shift 7.0'
            };
        }
        
        // Legacy WAN models: euler_ancestral (user-confirmed best results)
        // Despite being stochastic, works better than deterministic samplers for video
        if (modelLower.includes('wan')) {
            return {
                sampler: 'euler_ancestral',
                reason: '⭐ Best for WAN video models - user-confirmed excellent quality'
            };
        }
        
        // SDXL models: euler or dpmpp_2m (HuggingFace research)
        // SDXL prefers deterministic samplers, lower CFG (5.0-8.0)
        if (modelLower.includes('xl') || modelLower.includes('sdxl') || modelLower.includes('pony')) {
            return {
                sampler: 'euler',
                reason: '⭐ Optimal for SDXL - fast, clean, deterministic (use CFG 5.0-8.0)'
            };
        }
        
        // SD3 models: euler or dpmpp_2m
        if (modelLower.includes('sd3') || modelLower.includes('sd_3')) {
            return {
                sampler: 'euler',
                reason: '⭐ Recommended for SD3 MMDiT architecture'
            };
        }
        
        // AnimateDiff: euler_ancestral with LINEAR beta schedule (critical!)
        if (modelLower.includes('animatediff') || modelLower.includes('animate')) {
            return {
                sampler: 'euler_ancestral',
                reason: '⭐ Best for AnimateDiff motion - MUST use linear beta schedule!'
            };
        }
        
        // SD 1.5 and general models: euler_ancestral (good variation)
        if (modelLower.includes('sd15') || modelLower.includes('v1-5') || modelLower.includes('v1_5') || modelLower.includes('1.5')) {
            return {
                sampler: 'euler_ancestral',
                reason: '⭐ Excellent for SD 1.5 - natural variation and good quality'
            };
        }
        
        // Default: euler_ancestral (safe choice for unknown models)
        return {
            sampler: 'euler_ancestral',
            reason: '⭐ Safe default - balanced quality with natural variation'
        };
    }

    async getOptimalBatchSize(width: number, height: number, frames: number): Promise<number> {
        // Calculate optimal batch size based on RTX 3090's 24GB VRAM
        const pixelCount = width * height;
        const baseMemoryPerFrame = pixelCount * 0.000001; // Rough estimation in GB
        const totalMemoryNeeded = baseMemoryPerFrame * frames;
        
        // Conservative estimate leaving 6GB for model and other operations
        const availableVRAM = 18; // 24GB - 6GB buffer
        const optimalBatch = Math.floor(availableVRAM / totalMemoryNeeded);
        
        // Clamp between 1 and 8 for practical reasons
        return Math.max(1, Math.min(8, optimalBatch));
    }

    async getEstimatedTime(params: VideoGenerationRequest): Promise<number> {
        return this.estimateGenerationTime(params);
    }

    async getGPUMemoryInfo(): Promise<{total: number, used: number, available: number}> {
        try {
            // This would require NVIDIA-ML or similar, for now return RTX 3090 specs
            return {
                total: 24576, // 24GB in MB
                used: 0, // Would need actual GPU query
                available: 24576
            };
        } catch (error: any) {
            return {
                total: 24576,
                used: 0,
                available: 24576
            };
        }
    }
}

export const comfyUIService = new ComfyUIService();
