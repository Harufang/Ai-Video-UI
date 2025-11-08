export interface ApiRequest {
    endpoint: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: Record<string, any>;
}

export interface ApiResponse<T> {
    success: boolean;
    data?: T;
    error?: string;
}

// ========================================
// Infinite Video Generation Types
// ========================================

/**
 * Prompt keyframe for dynamic narrative control
 * Frame number + prompt text for smooth transitions
 */
export interface PromptKeyframe {
    frame: number;        // Frame number when this prompt becomes active
    prompt: string;       // Prompt text for this keyframe
}

/**
 * Segment configuration for long-form video generation
 * Breaks video into manageable chunks to prevent RAM/VRAM overflow
 */
export interface SegmentConfig {
    segment_length: number;      // Frames per segment (default: 240 = 10 seconds at 24fps)
    overlap_frames: number;      // Frames to overlap between segments (default: 4)
    batch_size: number;          // Meta Batch Manager batch size for RAM management (default: 200)
    enable_latent_patching: boolean;  // Use SocksLatentPatcher (bypasses VAE, eliminates degradation)
}

/**
 * Frame interpolation configuration for smooth motion
 * Increases frame rate for fluid animations
 */
export interface InterpolationConfig {
    enabled: boolean;
    method: 'rife' | 'film' | 'gmfss_fortuna' | 'stmfnet';  // Interpolation algorithm
    multiplier: 2 | 4 | 8;       // Frame rate multiplier (2x, 4x, 8x)
    fast_mode?: boolean;         // RIFE fast mode (trade quality for speed)
}

/**
 * Loop creation configuration for seamless video loops
 * Uses WanFirstLastFrameToVideo to connect end → start
 */
export interface LoopConfig {
    enabled: boolean;
    transition_frames: number;   // Number of frames for loop transition (default: 120 = 5 sec at 24fps)
}

/**
 * Prompt scheduling configuration for dynamic narrative
 * Supports keyframed prompts with global style pre/post-text
 */
export interface PromptSchedule {
    keyframes: PromptKeyframe[];  // Array of prompt keyframes
    pretext: string;              // Global prompt prefix (style, quality tags)
    posttext: string;             // Global prompt suffix (negative prompt elements)
}

// Text-to-Video specific types
export interface VideoGenerationRequest {
    prompt: string;
    negative_prompt?: string;
    width: number;
    height: number;
    frames: number;
    fps: number;
    steps: number;
    cfg_scale: number;
    seed?: number;
    model: string;
    scheduler: string;
    sampler_name?: string; // KSampler: euler, euler_ancestral, dpm_2, etc.
    // GPU Optimization parameters
    batch_size?: number;
    enable_memory_efficient_attention?: boolean;
    enable_xformers?: boolean;
    gpu_device?: number;
    precision?: 'fp16' | 'fp32' | 'bf16';
    use_torch_compile?: boolean;
    // Attention backend preference. If set to 'sdpa' and the runtime Torch is too old,
    // ComfyUI may error. Use 'auto' or leave undefined to let the runtime decide.
    attention_mode?: 'sdpa' | 'auto' | string;
    // WAN version detection (auto-detected from model name, can be overridden)
    wan_version?: '2.1' | '2.2' | '2.5' | 'auto';
    // WAN Two-Stage: Separate low noise model selection
    wan_low_noise_model?: string;  // Optional low noise model for two-stage workflow (if different from main model)
    // WAN LoRA support: Multiple LoRAs for high and low noise stages
    wan_high_noise_loras?: Array<{name: string, strength: number}>;  // LoRAs for high noise stage
    wan_low_noise_loras?: Array<{name: string, strength: number}>;   // LoRAs for low noise stage
    // Upscaling parameters
    upscale_factor?: 1 | 2 | 4;
    upscale_method?: 'nearest-exact' | 'bilinear' | 'area' | 'bicubic' | 'bislerp'; // Valid LatentUpscale methods (deprecated)
    upscale_model?: 'hat' | 'realesrgan' | 'swinir' | 'dat' | 'ultrasharp'; // AI upscaling model selection
    // Upscale Detail Enhancement (Hybrid: Img2Img Refinement + Sharpening)
    enable_upscale_refinement?: boolean;      // Enable post-upscale detail enhancement
    upscale_refinement_denoise?: number;      // Denoise strength for refinement (0.1-0.5, default: 0.3)
    upscale_refinement_steps?: number;        // Steps for refinement pass (2-8, default: 4)
    // VAE selection - now supports any VAE file from ComfyUI
    vae_name?: string;
    // HunyuanVideo-specific: LLM/Text Encoder selection
    llm_model?: string;  // Text encoder model (llava-llama-3-8b, custom models, etc.)
    // Sequential processing for unlimited duration (memory optimization)
    enable_sequential_processing?: boolean;  // Enable chunked generation
    max_frames_per_chunk?: number;          // Override default chunk size
    enable_parallel_chunks?: boolean;        // Generate chunks in parallel on multiple GPUs (2x faster!)
    // Video Extension (Auto-chaining Text2Video → Image2Video)
    enable_video_extension?: boolean;        // Enable automatic video extension via i2v chaining
    extension_setup_prompt?: string;         // Initial prompt for text2video base generation
    extension_continuation_prompt?: string;  // Continuation prompt for image2video extensions
    extension_count?: number;                // Number of extension segments (1-10, default: 1)
    i2v_model?: string;                      // Image2Video model to use for extensions (auto-detected from models with 'i2v' in name)
    
    // Image2Video specific
    image_path?: string;                     // Path to input image for I2V generation
    
    // 🧬 Latent Carryover (Pure Latent Mode - NO FFMPEG!)
    latent_path?: string;                    // Path to saved latent tensor from previous chunk (bypasses VAE encode)
    skip_vae_decode?: boolean;               // Skip VAE decode for this chunk (accumulate latents only)
    
    // ========================================
    // Infinite Video Generation Parameters
    // ========================================
    
    // Prompt Scheduling (Dynamic narrative control)
    prompt_schedule?: PromptSchedule;        // Keyframed prompts for evolving scenes
    
    // Segment Management (Long-form video support)
    segment_config?: SegmentConfig;          // Configure segment length, overlap, and batching
    
    // Frame Interpolation (Smooth motion enhancement)
    interpolation_config?: InterpolationConfig;  // Post-processing frame interpolation
    
    // Loop Creation (Seamless video loops)
    loop_config?: LoopConfig;                // Generate transition from last → first frame
}

export interface VideoGenerationResponse {
    video_url: string;
    thumbnail_url: string;
    generation_time: number;
    latent_url?: string;  // 🧬 URL to saved latent file (for pure latent mode carryover)
    metadata: {
        prompt: string;
        seed: number;
        width: number;
        height: number;
        frames: number;
        fps: number;
        batch_size?: number;
        gpu_device?: number;
        precision?: string;
        image_count?: number; // Number of images generated (for non-video workflows)
    };
}

export interface GenerationProgress {
    current_step: number;
    total_steps: number;
    eta: number;
    status: 'queued' | 'processing' | 'completed' | 'failed';
    preview_image?: string; // Base64 encoded preview image
    estimated_time?: number; // Estimated total time in seconds
    elapsed_time?: number; // Time elapsed since start in seconds
    percentage?: number; // Progress percentage (0-100)
}

export interface ComfyUIWorkflow {
    prompt: Record<string, any>;
    client_id: string;
}