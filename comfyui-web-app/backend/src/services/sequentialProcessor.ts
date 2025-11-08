/**
 * Sequential Video Processing Service
 * 
 * Enables unlimited video duration by generating in chunks and stitching them together.
 * Trades computation time for memory usage - each chunk stays within VRAM limits.
 * 
 * Strategy:
 * 1. Divide long video into overlapping chunks
 * 2. Generate each chunk separately (stays within memory limits)
 * 3. Stitch chunks with smooth transitions using overlapping frames
 * 4. Combine all chunks into final video
 */

import { VideoGenerationRequest } from '../../../shared/types/api';

export interface ChunkConfig {
    chunkIndex: number;
    totalChunks: number;
    startFrame: number;
    endFrame: number;
    overlapFrames: number;
    chunkDuration: number;
    assignedGPU?: number;           // GPU device ID assigned to this chunk
    parallelBatch?: number;         // Which parallel batch this chunk belongs to (0, 1, 2...)
    estimatedVRAMUsage?: number;    // Estimated VRAM in GB for this chunk
    keyframeIndex?: number;         // Index of the keyframe/scene this chunk belongs to (for prompt lookup)
}

export interface SequentialProcessingConfig {
    enabled: boolean;
    maxFramesPerChunk: number;  // Maximum frames per chunk (e.g., 120 = 7.5s @ 16fps)
    overlapFrames: number;       // Number of overlapping frames between chunks (e.g., 8 frames)
    enableParallelGeneration?: boolean;  // Generate multiple chunks simultaneously on different GPUs
    availableGPUs?: GPUConfig[];         // Available GPUs for parallel generation
    pureLatentMode?: boolean;    // 🚀 Generate all chunks in latent space, decode once at end (NO FFMPEG!)
    regroundingInterval?: number; // 🧪 Periodic re-grounding: decode→encode every N chunks (default: 4) to prevent drift
}

export interface GPUConfig {
    deviceId: number;      // CUDA device ID (0, 1, etc.)
    vramGB: number;        // Available VRAM in GB
    name: string;          // GPU name (e.g., "RTX 3090")
    isPrimary: boolean;    // Primary GPU for largest chunks
}

export class SequentialProcessor {
    
    /**
     * Determine if sequential processing is needed
     */
    static shouldUseSequentialProcessing(
        params: VideoGenerationRequest, 
        config: SequentialProcessingConfig
    ): boolean {
        if (!config.enabled) {
            return false;
        }
        
        // Use sequential processing if video exceeds safe frame count
        return params.frames > config.maxFramesPerChunk;
    }
    
    /**
     * Calculate chunk configuration for a video
     */
    static calculateChunks(
        params: VideoGenerationRequest,
        config: SequentialProcessingConfig
    ): ChunkConfig[] {
        const totalFrames = params.frames;
        const maxFrames = config.maxFramesPerChunk;
        const overlap = config.overlapFrames;
        
        // 🎬 KEYFRAME-ALIGNED CHUNKING:
        // If prompt_schedule with keyframes exists, align chunks with keyframe boundaries
        if (params.prompt_schedule && params.prompt_schedule.keyframes.length >= 2) {
            const keyframes = [...params.prompt_schedule.keyframes].sort((a, b) => a.frame - b.frame);
            console.log(`[Sequential] 🎬 Using KEYFRAME-ALIGNED chunking`);
            console.log(`[Sequential] Keyframes at frames: ${keyframes.map(kf => kf.frame).join(', ')}`);
            
            const chunks: ChunkConfig[] = [];
            
            for (let i = 0; i < keyframes.length - 1; i++) {
                const keyframeStart = keyframes[i].frame;
                const keyframeEnd = keyframes[i + 1].frame;
                
                // Keyframe-aligned chunks: NO overlap extension
                // - Each chunk generates exactly its scene's frames
                // - I2V continuity comes from using previous chunk's last frame
                // - Stitcher concatenates without trimming (adjacent, not overlapping)
                const startFrame = keyframeStart;
                const endFrame = keyframeEnd;
                const segmentFrames = endFrame - startFrame;
                
                // 🎬 CRITICAL: Chunk between keyframe[i] and keyframe[i+1] represents scene i+1
                // - Chunk 0 (frames 0-120): Scene 1, uses keyframe[0] prompt (T2V)
                // - Chunk 1 (frames 120-240): Scene 2, uses keyframe[1] prompt (first I2V)
                // - Chunk 2 (frames 240-360): Scene 3, uses keyframe[2] prompt (second I2V)
                const sceneIndex = i;  // This chunk generates the scene starting at keyframe[i]
                
                // Check if this segment exceeds maxFramesPerChunk
                if (segmentFrames > maxFrames) {
                    console.log(`[Sequential] ⚠️  Keyframe segment ${keyframeStart}-${keyframeEnd} (extended to ${startFrame}-${endFrame}, ${segmentFrames} frames) exceeds maxFramesPerChunk (${maxFrames})`);
                    console.log(`[Sequential]    Splitting into sub-chunks...`);
                    
                    // Split large segments into multiple chunks
                    const framesPerChunk = maxFrames - overlap;
                    const subChunks = Math.ceil(segmentFrames / framesPerChunk);
                    
                    for (let j = 0; j < subChunks; j++) {
                        const subStart = startFrame + (j * framesPerChunk);
                        const subEnd = Math.min(subStart + maxFrames, endFrame);
                        const actualFrames = subEnd - subStart;
                        
                        chunks.push({
                            chunkIndex: chunks.length,
                            totalChunks: -1, // Will be set after all chunks calculated
                            startFrame: subStart,
                            endFrame: subEnd,
                            overlapFrames: 0, // NO overlap - I2V provides continuity
                            chunkDuration: actualFrames / params.fps,
                            keyframeIndex: sceneIndex  // Use current scene's prompt
                        });
                        
                        console.log(`[Sequential]    Sub-chunk ${chunks.length}: frames ${subStart}-${subEnd} (${actualFrames} frames) - Scene ${sceneIndex + 1}, NO overlap`);
                    }
                } else {
                    // Segment fits in one chunk
                    chunks.push({
                        chunkIndex: chunks.length,
                        totalChunks: -1, // Will be set after all chunks calculated
                        startFrame,
                        endFrame,
                        overlapFrames: 0, // NO overlap for keyframe-aligned chunks (I2V provides continuity)
                        chunkDuration: segmentFrames / params.fps,
                        keyframeIndex: sceneIndex  // Use current scene's prompt
                    });
                    
                    console.log(`[Sequential] Chunk ${chunks.length}: frames ${startFrame}-${endFrame} (${segmentFrames} frames) - Scene ${sceneIndex + 1} (keyframe ${sceneIndex}), NO overlap`);
                }
            }
            
            // Handle final segment (last keyframe to end)
            const lastKeyframe = keyframes[keyframes.length - 1];
            const lastKeyframeIndex = keyframes.length - 1;
            if (lastKeyframe.frame < totalFrames) {
                const keyframeStart = lastKeyframe.frame;
                const startFrame = keyframeStart; // NO overlap extension
                const endFrame = totalFrames;
                const segmentFrames = endFrame - startFrame;
                
                if (segmentFrames > maxFrames) {
                    const framesPerChunk = maxFrames - overlap;
                    const subChunks = Math.ceil(segmentFrames / framesPerChunk);
                    
                    for (let j = 0; j < subChunks; j++) {
                        const subStart = startFrame + (j * framesPerChunk);
                        const subEnd = Math.min(subStart + maxFrames, endFrame);
                        const actualFrames = subEnd - subStart;
                        
                        chunks.push({
                            chunkIndex: chunks.length,
                            totalChunks: -1,
                            startFrame: subStart,
                            endFrame: subEnd,
                            overlapFrames: 0, // NO overlap
                            chunkDuration: actualFrames / params.fps,
                            keyframeIndex: lastKeyframeIndex  // Use last keyframe's prompt
                        });
                    }
                } else {
                    chunks.push({
                        chunkIndex: chunks.length,
                        totalChunks: -1,
                        startFrame,
                        endFrame,
                        overlapFrames: 0, // NO overlap
                        chunkDuration: segmentFrames / params.fps,
                        keyframeIndex: lastKeyframeIndex  // Use last keyframe's prompt
                    });
                }
            }
            
            // Set totalChunks for all
            chunks.forEach(chunk => chunk.totalChunks = chunks.length);
            
            console.log(`[Sequential] ✅ Created ${chunks.length} keyframe-aligned chunks`);
            return chunks;
        }
        
        // 📏 STANDARD CHUNKING (no keyframes):
        // Calculate number of chunks needed
        // Formula: Each chunk covers (maxFrames - overlap) new frames
        const framesPerChunk = maxFrames - overlap;
        const numChunks = Math.ceil(totalFrames / framesPerChunk);
        
        console.log(`[Sequential] Processing ${totalFrames} frames in ${numChunks} chunks`);
        console.log(`[Sequential] Max frames per chunk: ${maxFrames}, overlap: ${overlap} frames`);
        
        const chunks: ChunkConfig[] = [];
        
        for (let i = 0; i < numChunks; i++) {
            const startFrame = i * framesPerChunk;
            const endFrame = Math.min(startFrame + maxFrames, totalFrames);
            const actualFrames = endFrame - startFrame;
            const chunkDuration = actualFrames / params.fps;
            
            chunks.push({
                chunkIndex: i,
                totalChunks: numChunks,
                startFrame,
                endFrame,
                overlapFrames: i > 0 ? overlap : 0, // First chunk has no overlap at start
                chunkDuration
            });
            
            console.log(`[Sequential] Chunk ${i + 1}/${numChunks}: frames ${startFrame}-${endFrame} (${actualFrames} frames, ${chunkDuration.toFixed(1)}s)`);
        }
        
        return chunks;
    }
    
    /**
     * Create a modified request for a specific chunk
     * 
     * @param originalRequest - The original video generation request
     * @param chunk - Chunk configuration with frame range
     * @param conditioningImage - Optional: Image path to condition I2V generation (for chunks > 0)
     */
    /**
     * Enhance prompt for low CFG Flow Matching models
     * State-of-the-art best practice: Low CFG needs detailed prompts
     */
    private static enhancePromptForLowCFG(prompt: string, cfg: number): string {
        // Don't enhance if CFG is high or prompt is already detailed
        if (cfg > 1.5) return prompt;
        
        const wordCount = prompt.split(/\s+/).length;
        if (wordCount >= 30) return prompt;  // Already detailed
        
        // Add quality descriptors for better adherence at low CFG
        const enhancement = [
            "highly detailed",
            "professional quality",
            "smooth natural motion",
            "cinematic",
            "consistent style throughout",
            "stable and continuous",
            "proper lighting and composition"
        ].join(", ");
        
        return `${prompt}, ${enhancement}`;
    }

    /**
     * Get optimal CFG for chunk based on position and mode
     * Keep same CFG for both T2V and I2V modes
     */
    private static getOptimalCFGForChunk(
        baseCFG: number,
        chunkIndex: number,
        modelType: string = "wan"
    ): number {
        // Use same CFG for all chunks (no boost for I2V)
        return baseCFG;
    }

    static createChunkRequest(
        originalRequest: VideoGenerationRequest,
        chunk: ChunkConfig,
        conditioningImage?: string,
        latentPath?: string,  // 🚀 Path to saved latent from previous chunk
        previousChunkFrames?: number  // 🎯 Frame count of previous chunk for VaceExt4fLatentPatcher
    ): VideoGenerationRequest {
        const chunkFrames = chunk.endFrame - chunk.startFrame;
        
        // 🎲 UNIQUE SEED PER CHUNK:
        // Add chunk index to base seed to ensure unique outputs
        // This prevents ComfyUI from caching the same video
        const baseSeed = originalRequest.seed || Math.floor(Math.random() * 1000000);
        const chunkSeed = baseSeed + chunk.chunkIndex;
        
        // 🎬 PROMPT SCHEDULING: Use the keyframe/scene index stored in chunk config
        let chunkPrompt = originalRequest.prompt;
        
        console.log(`[SequentialProcessor] 🔍 Chunk ${chunk.chunkIndex + 1} prompt resolution:`);
        console.log(`[SequentialProcessor]    Chunk frames: ${chunk.startFrame}-${chunk.endFrame}`);
        console.log(`[SequentialProcessor]    Keyframe index: ${chunk.keyframeIndex ?? 'none'}`);
        
        if (originalRequest.prompt_schedule && 
            originalRequest.prompt_schedule.keyframes.length >= 2 &&
            chunk.keyframeIndex !== undefined) {
            
            const sortedKeyframes = [...originalRequest.prompt_schedule.keyframes].sort((a, b) => a.frame - b.frame);
            const keyframe = sortedKeyframes[chunk.keyframeIndex];
            
            if (keyframe) {
                let activePrompt = keyframe.prompt;
                console.log(`[SequentialProcessor]    ✅ Using scene ${chunk.keyframeIndex + 1} prompt: "${activePrompt}"`);
                
                // Add pretext/posttext if provided
                if (originalRequest.prompt_schedule.pretext) {
                    activePrompt = originalRequest.prompt_schedule.pretext + ', ' + activePrompt;
                }
                if (originalRequest.prompt_schedule.posttext) {
                    activePrompt = activePrompt + ', ' + originalRequest.prompt_schedule.posttext;
                }
                
                chunkPrompt = activePrompt;
                console.log(`[SequentialProcessor] 🎬 FINAL Chunk ${chunk.chunkIndex + 1} prompt: "${activePrompt}"`);
            } else {
                console.log(`[SequentialProcessor]    ⚠️ Keyframe ${chunk.keyframeIndex} not found! Using default.`);
            }
        } else {
            console.log(`[SequentialProcessor]    Using original request prompt: "${originalRequest.prompt}"`);
        }

        // 💡 PROMPT ENHANCEMENT: Strengthen prompts for low CFG
        const originalPromptLength = chunkPrompt.split(/\s+/).length;
        chunkPrompt = this.enhancePromptForLowCFG(chunkPrompt, originalRequest.cfg_scale);
        if (chunkPrompt !== originalRequest.prompt && chunk.chunkIndex === 0) {
            console.log(`[SequentialProcessor] 💡 Prompt enhanced for low CFG (${originalRequest.cfg_scale}): ${originalPromptLength} → ${chunkPrompt.split(/\s+/).length} words`);
        }

        // 🎯 ADAPTIVE CFG: Boost CFG for I2V chunks
        const chunkCFG = this.getOptimalCFGForChunk(
            originalRequest.cfg_scale,
            chunk.chunkIndex,
            "wan"  // WAN is our Flow Matching model
        );
        if (chunkCFG !== originalRequest.cfg_scale && chunk.chunkIndex > 0) {
            console.log(`[SequentialProcessor] 🎯 CFG boosted for I2V: ${originalRequest.cfg_scale.toFixed(2)} → ${chunkCFG.toFixed(2)}`);
        }
        
        // 🎨 MODEL SELECTION: Use I2V model for chunks with conditioning image
        const chunkModel = conditioningImage && (originalRequest as any).i2v_model 
            ? (originalRequest as any).i2v_model 
            : originalRequest.model;
        
        if (conditioningImage && chunkModel !== originalRequest.model) {
            console.log(`[SequentialProcessor] 🎬 I2V frame conditioning`);
            console.log(`[SequentialProcessor]    Frame: ${conditioningImage}`);
            console.log(`[SequentialProcessor]    Model: ${chunkModel} (I2V)`);
        }
        
        const chunkRequest: VideoGenerationRequest = {
            ...originalRequest,
            model: chunkModel,  // Use I2V model for continuation chunks
            frames: chunkFrames,
            seed: chunkSeed,  // Unique seed for each chunk
            prompt: chunkPrompt,  // Scene-specific prompt for this chunk
            cfg_scale: chunkCFG,  // Adaptive CFG (boosted for I2V)
            chunk_index: chunk.chunkIndex,  // For predictable latent naming
            // 🎨 I2V: Pass conditioning image from previous chunk's last frame
            image_path: conditioningImage,
            // ✅ REMOVE prompt_schedule - each chunk uses its assigned chunkPrompt
            // This prevents workflow from using FizzNodes scheduling instead of chunk prompt
            prompt_schedule: undefined,
            // Pass previous chunk's frame count for VaceExt4fLatentPatcher
            previous_chunk_frames: previousChunkFrames
        } as any;
        
        console.log(`[SequentialProcessor] 🎲 Chunk ${chunk.chunkIndex + 1} seed: ${chunkSeed} (base: ${baseSeed} + offset: ${chunk.chunkIndex})`);
        console.log(`[SequentialProcessor] 📝 Chunk ${chunk.chunkIndex + 1} prompt: "${chunkPrompt}"`);
        console.log(`[SequentialProcessor] 🎬 Chunk ${chunk.chunkIndex + 1} frames: ${chunk.startFrame}-${chunk.endFrame} (${chunkFrames} total)`);
        
        // 🔍 DIAGNOSTIC: Confirm I2V image path is being set
        if (conditioningImage) {
            console.log(`[SequentialProcessor] 🎨 I2V conditioning image set: "${conditioningImage}"`);
        } else {
            console.log(`[SequentialProcessor] 📝 No conditioning image (T2V mode)`);
        }
        
        // 🧬 LATENT CARRYOVER & I2V CONDITIONING:
        // For chunks after the first, use saved latent from previous chunk
        // VaceExt4fLatentPatcher will handle the overlap blending for smooth transitions
        if (latentPath && chunk.chunkIndex > 0) {
            chunkRequest.latent_path = latentPath;
            console.log(`[SequentialProcessor] 🧬 Chunk ${chunk.chunkIndex + 1}: Using latent from previous chunk`);
            console.log(`[SequentialProcessor]    Latent: ${latentPath.substring(latentPath.lastIndexOf('/') + 1)}`);
            console.log(`[SequentialProcessor]    VaceExt4fLatentPatcher will blend overlap region (33%)`);
        }
        
        // I2V Frame conditioning: Use extracted frame for visual continuity
        if (conditioningImage && chunk.chunkIndex > 0) {
            chunkRequest.image_path = conditioningImage;
            console.log(`[SequentialProcessor] 🖼️  Chunk ${chunk.chunkIndex + 1}: I2V frame conditioning`);
            console.log(`[SequentialProcessor]    Frame: ${conditioningImage.substring(conditioningImage.lastIndexOf('\\') + 1)}`);
        }
        
        if (chunk.chunkIndex === 0) {
            console.log(`[SequentialProcessor] 📝 Chunk 1: T2V mode (empty latent)`);
        }
        
        return chunkRequest;
    }
    
    /**
     * Get recommended sequential processing config based on model and hardware
     */
    static getRecommendedConfig(model: string, hardwareVRAM: number = 24): SequentialProcessingConfig {
        const modelLower = model.toLowerCase();
        
        // WAN 2.2 memory profiles (based on testing)
        if (modelLower.includes('wan')) {
            if (hardwareVRAM >= 24) {
                // RTX 3090 24GB or better
                return {
                    enabled: true,
                    maxFramesPerChunk: 120,  // ~7.5s @ 16fps (safe for 640x960)
                    overlapFrames: 8         // 0.5s overlap for smooth transitions
                };
            } else if (hardwareVRAM >= 16) {
                // RTX 4060 Ti 16GB, RTX 5080 16GB
                return {
                    enabled: true,
                    maxFramesPerChunk: 80,   // ~5s @ 16fps
                    overlapFrames: 8
                };
            } else {
                // 12GB or less
                return {
                    enabled: true,
                    maxFramesPerChunk: 60,   // ~3.75s @ 16fps
                    overlapFrames: 8
                };
            }
        }
        
        // HunyuanVideo or other models
        return {
            enabled: true,
            maxFramesPerChunk: 200,  // More generous for other models
            overlapFrames: 10
        };
    }
    
    /**
     * Assign chunks to GPUs for parallel generation
     * Strategy: Distribute chunks across GPUs based on VRAM capacity
     */
    static assignChunksToGPUs(
        chunks: ChunkConfig[],
        gpus: GPUConfig[],
        params: VideoGenerationRequest
    ): ChunkConfig[] {
        if (!gpus || gpus.length === 0) {
            console.log('[Parallel] No GPUs specified, using sequential generation');
            return chunks;
        }

        // Sort GPUs by VRAM (largest first)
        const sortedGPUs = [...gpus].sort((a, b) => b.vramGB - a.vramGB);
        
        // Estimate VRAM usage per chunk
        const estimateChunkVRAM = (chunk: ChunkConfig): number => {
            const frameCount = chunk.endFrame - chunk.startFrame;
            const pixelCount = params.width * params.height * frameCount;
            // Rough estimate: 4 bytes per pixel × 2.5 multiplier for intermediate activations
            return (pixelCount * 4 * 2.5) / (1024 * 1024 * 1024);
        };

        // Assign chunks to GPUs in round-robin with VRAM awareness
        const assignedChunks = chunks.map((chunk, index) => {
            const vramNeeded = estimateChunkVRAM(chunk);
            
            // Find GPU with enough VRAM (prefer primary for large chunks)
            let assignedGPU = sortedGPUs[0]; // Default to largest GPU
            
            for (const gpu of sortedGPUs) {
                if (gpu.vramGB >= vramNeeded * 1.2) { // 20% safety margin
                    assignedGPU = gpu;
                    break;
                }
            }
            
            // Calculate parallel batch (which batch of parallel generations)
            const parallelBatch = Math.floor(index / gpus.length);
            
            return {
                ...chunk,
                assignedGPU: assignedGPU.deviceId,
                parallelBatch,
                estimatedVRAMUsage: vramNeeded
            };
        });

        // Log GPU assignment
        console.log('[Parallel] GPU Assignment:');
        const gpuCounts = new Map<number, number>();
        assignedChunks.forEach(chunk => {
            gpuCounts.set(chunk.assignedGPU!, (gpuCounts.get(chunk.assignedGPU!) || 0) + 1);
            console.log(`[Parallel]   Chunk ${chunk.chunkIndex + 1}: GPU ${chunk.assignedGPU} (${chunk.estimatedVRAMUsage?.toFixed(1)} GB), Batch ${chunk.parallelBatch}`);
        });
        
        gpuCounts.forEach((count, gpuId) => {
            const gpu = gpus.find(g => g.deviceId === gpuId);
            console.log(`[Parallel] GPU ${gpuId} (${gpu?.name}): ${count} chunks assigned`);
        });

        return assignedChunks;
    }

    /**
     * Group chunks into parallel batches
     * Each batch contains chunks that can be generated simultaneously
     */
    static groupChunksIntoBatches(chunks: ChunkConfig[]): ChunkConfig[][] {
        const batches: Map<number, ChunkConfig[]> = new Map();
        
        chunks.forEach(chunk => {
            const batchId = chunk.parallelBatch ?? 0;
            if (!batches.has(batchId)) {
                batches.set(batchId, []);
            }
            batches.get(batchId)!.push(chunk);
        });

        const batchArray = Array.from(batches.values());
        console.log(`[Parallel] Created ${batchArray.length} parallel batches`);
        batchArray.forEach((batch, index) => {
            console.log(`[Parallel]   Batch ${index}: ${batch.length} chunks (GPUs: ${batch.map(c => c.assignedGPU).join(', ')})`);
        });

        return batchArray;
    }

    /**
     * Estimate total generation time for sequential processing (with optional parallelism)
     */
    static estimateGenerationTime(
        params: VideoGenerationRequest,
        config: SequentialProcessingConfig,
        singleChunkTimeSeconds: number = 180  // Estimated time for one chunk
    ): { totalMinutes: number; chunks: number; message: string; speedup?: number } {
        const chunks = this.calculateChunks(params, config);
        
        // Calculate time with parallelism if enabled
        if (config.enableParallelGeneration && config.availableGPUs && config.availableGPUs.length > 1) {
            const numGPUs = config.availableGPUs.length;
            const numBatches = Math.ceil(chunks.length / numGPUs);
            const totalSeconds = numBatches * singleChunkTimeSeconds;
            const totalMinutes = Math.ceil(totalSeconds / 60);
            const speedup = chunks.length / numBatches;
            
            const message = `Parallel processing: ${chunks.length} chunks on ${numGPUs} GPUs in ${numBatches} batches, ` +
                          `estimated ${totalMinutes} minutes (${speedup.toFixed(1)}x speedup)`;
            
            return {
                totalMinutes,
                chunks: chunks.length,
                message,
                speedup
            };
        }
        
        // Sequential (single GPU) calculation
        const totalSeconds = chunks.length * singleChunkTimeSeconds;
        const totalMinutes = Math.ceil(totalSeconds / 60);
        
        const message = chunks.length > 1 
            ? `Sequential processing: ${chunks.length} chunks, estimated ${totalMinutes} minutes total`
            : `Single chunk processing: estimated ${Math.ceil(singleChunkTimeSeconds / 60)} minutes`;
        
        return {
            totalMinutes,
            chunks: chunks.length,
            message
        };
    }
    
    /**
     * Generate instructions for stitching chunks together
     * (This would be implemented with ffmpeg or similar)
     */
    static generateStitchingInstructions(chunks: ChunkConfig[]): string {
        if (chunks.length === 1) {
            return 'No stitching needed - single chunk';
        }
        
        const instructions = chunks.map((chunk, index) => {
            if (index === 0) {
                return `Chunk 1: frames 0-${chunk.endFrame - chunk.overlapFrames} (full)`;
            } else if (index === chunks.length - 1) {
                return `Chunk ${index + 1}: frames ${chunk.overlapFrames}-${chunk.endFrame - chunk.startFrame} (skip first ${chunk.overlapFrames} overlap frames)`;
            } else {
                return `Chunk ${index + 1}: frames ${chunk.overlapFrames}-${chunk.endFrame - chunk.startFrame - chunk.overlapFrames} (skip overlap at both ends)`;
            }
        }).join('\n');
        
        return `Stitching ${chunks.length} chunks:\n${instructions}\n\nUse blending for smooth transitions at overlap regions.`;
    }
}

/**
 * Memory-safe frame limits based on testing
 */
export const MEMORY_SAFE_LIMITS = {
    // OPTIMIZED for RTX 3090 24GB with model unloading
    // Conservative limits to prevent OOM - chunking only for very long videos
    // These limits work well at 8fps (default for WAN)
    WAN_22: {
        '640x640': 200,     // ~25s @ 8fps (very safe on 24GB)
        '640x960': 160,     // ~20s @ 8fps (tested safe on 24GB)
        '960x960': 120,     // ~15s @ 8fps (safe)
        '1280x720': 96,     // ~12s @ 8fps (safe)
        '1280x1280': 64,    // ~8s @ 8fps (safe)
        '1920x1080': 48,    // ~6s @ 8fps (safe)
    },
    HUNYUAN_VIDEO: {
        '640x640': 300,
        '1280x720': 200,
        '1920x1080': 100,
    }
};

/**
 * Get default GPU configuration for dual-GPU setup
 * Customize this based on your hardware
 */
export function getDefaultGPUConfig(): GPUConfig[] {
    return [
        {
            deviceId: 1,        // CUDA:1 (RTX 3090 in your setup)
            vramGB: 24,
            name: 'RTX 3090',
            isPrimary: true     // Primary GPU for largest chunks
        },
        {
            deviceId: 0,        // CUDA:0 (RTX 5080 in your setup)
            vramGB: 16,
            name: 'RTX 5080',
            isPrimary: false    // Secondary GPU for smaller chunks
        }
    ];
}

/**
 * Helper to determine safe chunk size based on resolution and model
 */
export function getSafeChunkSize(
    width: number, 
    height: number, 
    model: string,
    fps: number = 16  // NEW: FPS parameter for time-based chunking
): number {
    // ⚡ FIXED CHUNK SIZE: 2 seconds per chunk
    // This ensures consistent performance and predictable memory usage
    const CHUNK_DURATION_SECONDS = 2;
    const fixedChunkSize = CHUNK_DURATION_SECONDS * fps;
    
    console.log(`[ChunkSize] Fixed 2-second chunks: ${fixedChunkSize} frames @ ${fps}fps`);
    return fixedChunkSize;
    
    /* OLD: Memory-based calculation (kept for reference)
    const modelLower = model.toLowerCase();
    const resolution = `${width}x${height}` as keyof typeof MEMORY_SAFE_LIMITS.WAN_22;
    
    if (modelLower.includes('wan')) {
        // Check exact resolution match
        if (resolution in MEMORY_SAFE_LIMITS.WAN_22) {
            return MEMORY_SAFE_LIMITS.WAN_22[resolution];
        }
        
        // Calculate based on pixel count
        const pixelCount = width * height;
        const basePixels = 640 * 640; // Reference: 640x640 = 200 frames
        const baseFrames = 200;
        
        // Memory scales roughly with pixel count
        // Use conservative estimate
        return Math.floor(baseFrames * (basePixels / pixelCount) * 0.8);
    }
    
    // HunyuanVideo or other models
    const pixelCount = width * height;
    const basePixels = 640 * 640;
    const baseFrames = 300;
    return Math.floor(baseFrames * (basePixels / pixelCount) * 0.8);
    */
}
