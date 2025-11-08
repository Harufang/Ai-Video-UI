import { Request, Response } from 'express';
import { comfyUIService } from '../services/comfyuiService';
import { VideoGenerationRequest, ApiResponse } from '../../../shared/types/api';
import { SequentialProcessor, getSafeChunkSize, getDefaultGPUConfig } from '../services/sequentialProcessor';
import multer from 'multer';
import path from 'path';
import { promises as fs } from 'fs';

// Configure multer for image uploads
const uploadDir = path.join(process.cwd(), 'uploads');

// Ensure upload directory exists
fs.mkdir(uploadDir, { recursive: true }).catch(console.error);

const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, 'i2v-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|webp|gif/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        
        if (extname && mimetype) {
            cb(null, true);
        } else {
            cb(new Error('Only image files are allowed'));
        }
    }
});

export const imageUpload = upload.single('image');

export class ComfyUIController {
    async generateVideo(req: Request, res: Response) {
        try {
            const params: VideoGenerationRequest = req.body;
            
            // Validate required parameters - allow Dynamic mode with prompt_schedule
            if (!params.prompt && !params.prompt_schedule) {
                return res.status(400).json({ 
                    success: false, 
                    error: 'Prompt or prompt_schedule is required' 
                });
            }

            // Calculate frames from duration if provided
            const fps = params.fps || 8;  // WAN default: 8fps for better quality
            let frames = params.frames || 81;  // Default fallback
            
            // If frontend sends duration in seconds, convert to frames
            if ((req.body as any).duration && typeof (req.body as any).duration === 'number') {
                const duration = (req.body as any).duration;
                frames = Math.round(duration * fps);
                console.log(`[Controller] Duration conversion: ${duration}s @ ${fps}fps = ${frames} frames`);
            }

            // Get optimal batch size
            const optimalBatch = await comfyUIService.getOptimalBatchSize(
                params.width || 832,
                params.height || 480,
                frames
            );

            const videoParams: VideoGenerationRequest = {
                prompt: params.prompt,
                negative_prompt: params.negative_prompt || '',  // Empty for WAN with LoRAs (better motion)
                width: params.width || 832,  // WAN optimal: 832x480 or 1280x720
                height: params.height || 480,
                frames: frames,  // Use calculated frames
                fps: fps,  // Use specified or default fps
                // Steps: WAN with LoRAs uses 4, without LoRAs uses 20-40
                steps: params.steps || 4,
                // CFG: WAN with LoRAs uses 1.0, without LoRAs uses 3.5-6.0
                cfg_scale: params.cfg_scale || 1.0,
                seed: params.seed || Math.floor(Math.random() * 1000000),
                model: params.model || 'v1-5-pruned-emaonly.ckpt',
                scheduler: params.scheduler || 'simple',  // ✅ CRITICAL FIX: Flow Matching models (HunyuanVideo/WAN) require 'simple'
                sampler_name: params.sampler_name || 'euler',  // ✅ Default to euler (universal)
                vae_name: params.vae_name,  // ✅ FIX: Pass user's VAE choice!
                upscale_factor: params.upscale_factor,  // ✅ FIX: Pass upscale settings
                upscale_method: params.upscale_method,  // ✅ FIX: Pass upscale method
                // GPU optimizations for RTX 3090
                batch_size: params.batch_size || optimalBatch,
                enable_memory_efficient_attention: params.enable_memory_efficient_attention ?? true,
                enable_xformers: params.enable_xformers ?? true,
                gpu_device: params.gpu_device || 1, // Use CUDA:1 (RTX 3090)
                precision: params.precision || 'fp16',
                use_torch_compile: params.use_torch_compile ?? false,
                // Sequential processing
                enable_sequential_processing: params.enable_sequential_processing,
                max_frames_per_chunk: params.max_frames_per_chunk,
                // ✅ Dynamic Narrative Mode: Prompt scheduling
                prompt_schedule: params.prompt_schedule,
                // WAN LoRA support
                wan_high_noise_loras: params.wan_high_noise_loras,
                wan_low_noise_loras: params.wan_low_noise_loras
            };

            // Check if sequential processing is needed
            const safeChunkSize = getSafeChunkSize(videoParams.width, videoParams.height, videoParams.model, videoParams.fps);
            const sequentialConfig = SequentialProcessor.getRecommendedConfig(videoParams.model, 24);
            
            console.log('[Controller] ========================================');
            console.log('[Controller] VIDEO GENERATION REQUEST');
            console.log('[Controller] ========================================');
            console.log(`[Controller] Model: ${videoParams.model}`);
            console.log(`[Controller] Resolution: ${videoParams.width}x${videoParams.height}`);
            console.log(`[Controller] Frames: ${videoParams.frames}`);
            console.log(`[Controller] Safe chunk size: ${safeChunkSize}`);
            console.log(`[Controller] Sequential enabled: ${videoParams.enable_sequential_processing}`);
            
            // Auto-enable sequential processing if frames exceed safe limit
            if (videoParams.frames > safeChunkSize && !videoParams.enable_sequential_processing) {
                console.log(`[Controller] ⚠️  AUTO-ENABLING SEQUENTIAL: ${videoParams.frames} frames > safe limit ${safeChunkSize}`);
                videoParams.enable_sequential_processing = true;
            } else if (videoParams.frames <= safeChunkSize) {
                console.log(`[Controller] ✅ Single chunk generation: ${videoParams.frames} frames <= safe limit ${safeChunkSize}`);
            }
            
            // Use custom chunk size if provided, otherwise use safe size
            if (videoParams.enable_sequential_processing && !videoParams.max_frames_per_chunk) {
                videoParams.max_frames_per_chunk = safeChunkSize;
            }

            // Setup parallel generation if enabled and multiple chunks needed
            if (videoParams.enable_sequential_processing) {
                const estimatedChunks = Math.ceil(videoParams.frames / safeChunkSize);
                
                // Auto-enable parallel processing if multiple chunks and user has multiple GPUs
                if (estimatedChunks > 1 && videoParams.enable_parallel_chunks !== false) {
                    console.log(`[Parallel] ${estimatedChunks} chunks detected - parallel generation recommended`);
                    videoParams.enable_parallel_chunks = true;
                    
                    // Calculate GPU assignment for chunks
                    const gpus = getDefaultGPUConfig();
                    const chunks = SequentialProcessor.calculateChunks(videoParams, {
                        enabled: true,
                        maxFramesPerChunk: safeChunkSize,
                        overlapFrames: 8,
                        enableParallelGeneration: true,
                        availableGPUs: gpus
                    });
                    
                    const assignedChunks = SequentialProcessor.assignChunksToGPUs(chunks, gpus, videoParams);
                    const timeEstimate = SequentialProcessor.estimateGenerationTime(videoParams, {
                        enabled: true,
                        maxFramesPerChunk: safeChunkSize,
                        overlapFrames: 8,
                        enableParallelGeneration: true,
                        availableGPUs: gpus
                    });
                    
                    console.log(`[Parallel] ${timeEstimate.message}`);
                    console.log(`[Parallel] Expected speedup: ${timeEstimate.speedup?.toFixed(1)}x faster than sequential`);
                }
            }

            // Standard workflow with optional prompt scheduling
            // Note: WAN uses narrative prompts, not AnimateDiff sliding windows
            console.log('[Controller] ⚡ CALLING comfyUIService.generateVideo WITH:');
            console.log(`[Controller]   frames: ${videoParams.frames}`);
            console.log(`[Controller]   enable_sequential_processing: ${videoParams.enable_sequential_processing}`);
            console.log(`[Controller]   enable_parallel_chunks: ${videoParams.enable_parallel_chunks}`);
            console.log(`[Controller]   max_frames_per_chunk: ${videoParams.max_frames_per_chunk}`);
            
            const result = await comfyUIService.generateVideo(videoParams);
            
            const response: ApiResponse<any> = {
                success: true,
                data: result
            };

            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<any> = {
                success: false,
                error: error.message || 'Failed to generate video'
            };
            res.status(500).json(response);
        }
    }

    // ✅ NEW: Server-Sent Events (SSE) endpoint for real-time progress streaming
    async generateVideoStream(req: Request, res: Response) {
        try {
            const params: VideoGenerationRequest = req.body;
            
            // Validate required parameters - allow Dynamic mode with prompt_schedule
            if (!params.prompt && !params.prompt_schedule) {
                return res.status(400).json({ 
                    success: false, 
                    error: 'Prompt or prompt_schedule is required' 
                });
            }

            // Set up SSE headers
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering
            res.flushHeaders();

            console.log('[SSE] Client connected for video generation');

            // Helper to send SSE events
            const sendEvent = (event: string, data: any) => {
                res.write(`event: ${event}\n`);
                res.write(`data: ${JSON.stringify(data)}\n\n`);
            };

            // Send initial connection confirmation
            sendEvent('connected', { message: 'Connected to generation stream' });

            // Set default values with RTX 3090 optimizations
            const optimalBatch = await comfyUIService.getOptimalBatchSize(
                params.width || 512, 
                params.height || 512, 
                params.frames || 16
            );

            const videoParams: VideoGenerationRequest = {
                prompt: params.prompt,
                negative_prompt: params.negative_prompt || 'blurry, low quality, distorted, watermark, signature, text',
                width: params.width || 832,  // WAN optimal: 832x480 or 1280x720
                height: params.height || 480,
                frames: params.frames || 81,  // WAN optimal: 81 frames (5 seconds at 16fps)
                fps: params.fps || 16,  // WAN standard: 16fps
                steps: params.steps || 50,  // WAN official: 50 steps for Flow Matching
                cfg_scale: params.cfg_scale || 6.0,  // WAN official: 6.0 for 1.3B, 5.0 for 14B
                seed: params.seed || Math.floor(Math.random() * 1000000),
                model: params.model || 'v1-5-pruned-emaonly.ckpt',
                scheduler: params.scheduler || 'simple',  // "simple" for Flow Matching models
                sampler_name: params.sampler_name || 'euler',  // ✅ FIX: Default to euler (universal)
                vae_name: params.vae_name,  // ✅ FIX: Pass user's VAE choice!
                upscale_factor: params.upscale_factor,  // ✅ FIX: Pass upscale settings
                upscale_method: params.upscale_method,  // ✅ FIX: Pass upscale method
                batch_size: params.batch_size || optimalBatch,
                enable_memory_efficient_attention: params.enable_memory_efficient_attention ?? true,
                enable_xformers: params.enable_xformers ?? true,
                gpu_device: params.gpu_device || 1,
                precision: params.precision || 'fp16',
                use_torch_compile: params.use_torch_compile ?? false,
                // ✅ Dynamic Narrative Mode: Prompt scheduling
                prompt_schedule: params.prompt_schedule,
                // WAN LoRA support
                wan_high_noise_loras: params.wan_high_noise_loras,
                wan_low_noise_loras: params.wan_low_noise_loras,
                // ✅ Sequential processing parameters (CRITICAL FIX!)
                enable_sequential_processing: params.enable_sequential_processing,
                max_frames_per_chunk: params.max_frames_per_chunk,
                enable_parallel_chunks: params.enable_parallel_chunks,
                i2v_model: params.i2v_model,
                // Video extension parameters
                enable_video_extension: params.enable_video_extension,
                extension_setup_prompt: params.extension_setup_prompt,
                extension_continuation_prompt: params.extension_continuation_prompt,
                extension_count: params.extension_count,
                image_path: params.image_path
            };

            // Progress callback that sends SSE events
            const onProgress = (progress: any) => {
                console.log('[SSE] Sending progress:', progress);
                sendEvent('progress', progress);
            };

            // Standard workflow with optional prompt scheduling
            const result = await comfyUIService.generateVideo(videoParams, onProgress);
            
            // Send completion event
            sendEvent('complete', {
                success: true,
                data: result
            });

            console.log('[SSE] Generation complete, closing stream');
            res.end();

        } catch (error: any) {
            console.error('[SSE] Error during generation:', error);
            const errorData = {
                success: false,
                error: error.message || 'Failed to generate video'
            };
            res.write(`event: error\n`);
            res.write(`data: ${JSON.stringify(errorData)}\n\n`);
            res.end();
        }
    }

    async getModels(req: Request, res: Response) {
        try {
            const models = await comfyUIService.getModels();
            const response: ApiResponse<string[]> = {
                success: true,
                data: models
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch models'
            };
            res.status(500).json(response);
        }
    }

    async getI2VModels(req: Request, res: Response) {
        try {
            const i2vModels = await comfyUIService.getI2VModels();
            const response: ApiResponse<string[]> = {
                success: true,
                data: i2vModels
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch I2V models'
            };
            res.status(500).json(response);
        }
    }

    async getSchedulers(req: Request, res: Response) {
        try {
            const schedulers = await comfyUIService.getSchedulers();
            const response: ApiResponse<string[]> = {
                success: true,
                data: schedulers
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch schedulers'
            };
            res.status(500).json(response);
        }
    }

    async getVAEModels(req: Request, res: Response) {
        try {
            const vaes = await comfyUIService.getVAEModels();
            const response: ApiResponse<string[]> = {
                success: true,
                data: vaes
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch VAE models'
            };
            res.status(500).json(response);
        }
    }

    async getLLMModels(req: Request, res: Response) {
        try {
            const llms = await comfyUIService.getLLMModels();
            const response: ApiResponse<string[]> = {
                success: true,
                data: llms
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch LLM models'
            };
            res.status(500).json(response);
        }
    }

    async getLoRAModels(req: Request, res: Response) {
        try {
            const loras = await comfyUIService.getLoRAModels();
            const response: ApiResponse<string[]> = {
                success: true,
                data: loras
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch LoRA models'
            };
            res.status(500).json(response);
        }
    }

    async getRecommendedVAE(req: Request, res: Response) {
        try {
            const { model } = req.query;
            if (!model) {
                const response: ApiResponse<{vae: string, reason: string}> = {
                    success: false,
                    error: 'Model name is required'
                };
                res.status(400).json(response);
                return;
            }
            
            const recommendation = comfyUIService.getRecommendedVAE(model as string);
            const response: ApiResponse<{vae: string, reason: string}> = {
                success: true,
                data: recommendation
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<{vae: string, reason: string}> = {
                success: false,
                error: error.message || 'Failed to get VAE recommendation'
            };
            res.status(500).json(response);
        }
    }

    async getSamplers(req: Request, res: Response) {
        try {
            const samplers = await comfyUIService.getSamplers();
            const response: ApiResponse<string[]> = {
                success: true,
                data: samplers
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<string[]> = {
                success: false,
                error: error.message || 'Failed to fetch samplers'
            };
            res.status(500).json(response);
        }
    }

    async getRecommendedSampler(req: Request, res: Response) {
        try {
            const { model } = req.query;
            if (!model) {
                const response: ApiResponse<{sampler: string, reason: string}> = {
                    success: false,
                    error: 'Model name is required'
                };
                res.status(400).json(response);
                return;
            }
            
            const recommendation = comfyUIService.getRecommendedSampler(model as string);
            const response: ApiResponse<{sampler: string, reason: string}> = {
                success: true,
                data: recommendation
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<{sampler: string, reason: string}> = {
                success: false,
                error: error.message || 'Failed to get sampler recommendation'
            };
            res.status(500).json(response);
        }
    }

    async getOptimalBatchSize(req: Request, res: Response) {
        try {
            const { width, height, frames } = req.query;
            const batchSize = await comfyUIService.getOptimalBatchSize(
                parseInt(width as string) || 512,
                parseInt(height as string) || 512,
                parseInt(frames as string) || 16
            );
            
            const response: ApiResponse<{batch_size: number}> = {
                success: true,
                data: { batch_size: batchSize }
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<{batch_size: number}> = {
                success: false,
                error: error.message || 'Failed to calculate optimal batch size'
            };
            res.status(500).json(response);
        }
    }

    async getGPUInfo(req: Request, res: Response) {
        try {
            const gpuInfo = await comfyUIService.getGPUMemoryInfo();
            const response: ApiResponse<any> = {
                success: true,
                data: {
                    gpu_device: 1, // RTX 3090
                    memory: gpuInfo,
                    recommended_settings: {
                        precision: 'fp16',
                        enable_xformers: true,
                        enable_memory_efficient_attention: true,
                        max_batch_size: 8
                    }
                }
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<any> = {
                success: false,
                error: error.message || 'Failed to fetch GPU info'
            };
            res.status(500).json(response);
        }
    }

    async getEstimatedTime(req: Request, res: Response) {
        try {
            const params: VideoGenerationRequest = req.body;
            
            // Validate required parameters
            if (!params.width || !params.height || !params.frames || !params.steps) {
                return res.status(400).json({ 
                    success: false, 
                    error: 'Width, height, frames, and steps are required' 
                });
            }

            const estimatedTime = await comfyUIService.getEstimatedTime(params);
            
            const response: ApiResponse<{ estimated_time: number }> = {
                success: true,
                data: { estimated_time: estimatedTime }
            };
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<any> = {
                success: false,
                error: error.message || 'Failed to estimate generation time'
            };
            res.status(500).json(response);
        }
    }

    // Legacy methods for backwards compatibility
    async getImage(req: Request, res: Response) {
        try {
            // Redirect to video generation for now
            await this.generateVideo(req, res);
        } catch (error: any) {
            res.status(500).json({ error: 'Failed to fetch image' });
        }
    }

    async postParameters(req: Request, res: Response) {
        try {
            // Redirect to video generation for now
            await this.generateVideo(req, res);
        } catch (error: any) {
            res.status(500).json({ error: 'Failed to process parameters' });
        }
    }

    async uploadImage(req: Request, res: Response) {
        try {
            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    error: 'No image file provided'
                });
            }

            // Return the path to the uploaded file
            const imagePath = req.file.filename; // Just the filename, ComfyUI will look in uploads dir
            
            const response: ApiResponse<{ image_path: string }> = {
                success: true,
                data: { image_path: imagePath }
            };
            
            console.log(`[Upload] Image uploaded: ${imagePath}`);
            res.status(200).json(response);
        } catch (error: any) {
            const response: ApiResponse<{ image_path: string }> = {
                success: false,
                error: error.message || 'Failed to upload image'
            };
            res.status(500).json(response);
        }
    }
}