/**
 * Video Stitching Service
 * 
 * Concatenates multiple video chunks into a single continuous output.
 * Handles overlap frames and uses FFmpeg for efficient concatenation.
 * 
 * Critical for sequential video generation where long videos are split
 * into memory-safe chunks that need to be seamlessly combined.
 */

import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { exec } from 'child_process';

const execAsync = promisify(exec);
const writeFileAsync = promisify(fs.writeFile);
const unlinkAsync = promisify(fs.unlink);

export interface StitchConfig {
    overlapFrames: number;      // Number of overlapping frames between chunks
    fps: number;                 // Frame rate for output video
    codec?: 'h264' | 'h265' | 'vp9';  // Video codec
    quality?: 'low' | 'medium' | 'high' | 'lossless';  // Output quality
    deleteChunks?: boolean;      // Delete chunk files after stitching
    useBlending?: boolean;       // Enable frame blending at transitions (smoother but slower)
    blendFrames?: number;        // Number of frames to blend (default: half of overlapFrames)
}

export interface VideoChunk {
    path: string;                // Path to chunk video file
    startFrame: number;          // First frame number in this chunk
    endFrame: number;            // Last frame number in this chunk
    duration: number;            // Duration in seconds
}

export class VideoStitcher {
    
    /**
     * Stitch multiple video chunks into a single continuous video
     */
    async stitchChunks(
        chunks: VideoChunk[],
        config: StitchConfig,
        outputPath: string
    ): Promise<string> {
        console.log('[VideoStitcher] ========================================');
        console.log('[VideoStitcher] STITCHING VIDEO CHUNKS');
        console.log('[VideoStitcher] ========================================');
        console.log(`[VideoStitcher] Chunks to stitch: ${chunks.length}`);
        console.log(`[VideoStitcher] Overlap frames: ${config.overlapFrames}`);
        console.log(`[VideoStitcher] FPS: ${config.fps}`);
        console.log(`[VideoStitcher] Blending: ${config.useBlending ? 'ENABLED' : 'DISABLED (hard cut)'}`);
        if (config.useBlending) {
            const blendFrames = config.blendFrames || Math.floor(config.overlapFrames / 2);
            console.log(`[VideoStitcher] Blend frames: ${blendFrames} (${(blendFrames / config.fps).toFixed(2)}s)`);
        }
        console.log(`[VideoStitcher] Output: ${outputPath}`);
        
        // Validate chunks exist
        await this.validateChunks(chunks);
        
        // For single chunk, just copy the file
        if (chunks.length === 1) {
            console.log('[VideoStitcher] Single chunk, copying directly');
            await this.copyFile(chunks[0].path, outputPath);
            return outputPath;
        }
        
        // Create temporary directory for processing
        const tempDir = path.join(path.dirname(outputPath), 'temp_stitch');
        if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
        }
        
        try {
            // Normalize chunk resolutions (upscale smaller chunks to match largest)
            const normalizedChunks = await this.normalizeChunkResolutions(chunks, tempDir);
            
            // Check if chunks have overlap (keyframe-aligned chunks have 0 overlap)
            const hasOverlap = config.overlapFrames > 0;
            
            // Use blending ONLY if enabled AND chunks have overlap
            if (config.useBlending && hasOverlap && normalizedChunks.length > 1) {
                console.log('[VideoStitcher] Chunks have overlap - using BLENDING mode');
                await this.stitchWithBlending(normalizedChunks, config, outputPath);
            } else if (hasOverlap) {
                console.log('[VideoStitcher] Chunks have overlap - trimming and concatenating');
                // Traditional concat (hard cuts)
                // Trim overlap frames from all chunks except the first
                const trimmedChunks = await this.trimOverlapFrames(normalizedChunks, config, tempDir);
                
                // Create FFmpeg concat file
                const concatFile = await this.createConcatFile(trimmedChunks, tempDir);
                
                // Perform concatenation
                await this.ffmpegConcat(concatFile, config, outputPath);
            } else {
                console.log('[VideoStitcher] Chunks are ADJACENT (no overlap) - simple concatenation');
                // Keyframe-aligned chunks: no overlap, just concatenate
                // Create FFmpeg concat file (no trimming needed)
                const concatFile = await this.createConcatFile(normalizedChunks.map(c => c.path), tempDir);
                
                // Perform concatenation
                await this.ffmpegConcat(concatFile, config, outputPath);
            }
            
            // Cleanup
            await this.cleanup(tempDir, config.deleteChunks ? chunks : []);
            
            console.log('[VideoStitcher] ========================================');
            console.log('[VideoStitcher] ✅ STITCHING COMPLETE');
            console.log(`[VideoStitcher] Output: ${outputPath}`);
            console.log('[VideoStitcher] ========================================');
            
            return outputPath;
            
        } catch (error) {
            console.error('[VideoStitcher] ❌ Stitching failed:', error);
            // Cleanup on error
            if (fs.existsSync(tempDir)) {
                fs.rmSync(tempDir, { recursive: true, force: true });
            }
            throw error;
        }
    }
    
    /**
     * Validate that all chunk files exist
     */
    private async validateChunks(chunks: VideoChunk[]): Promise<void> {
        for (const chunk of chunks) {
            if (!fs.existsSync(chunk.path)) {
                throw new Error(`Chunk file not found: ${chunk.path}`);
            }
        }
        console.log('[VideoStitcher] ✅ All chunk files validated');
    }

    /**
     * Get video resolution using FFprobe
     */
    private async getVideoResolution(videoPath: string): Promise<{ width: number; height: number }> {
        const command = `ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "${videoPath}"`;
        
        try {
            const { stdout } = await execAsync(command);
            const [width, height] = stdout.trim().split('x').map(Number);
            return { width, height };
        } catch (error: any) {
            console.error(`[VideoStitcher] Failed to get resolution for ${videoPath}:`, error.message);
            throw new Error(`Could not determine video resolution: ${error.message}`);
        }
    }

    /**
     * Normalize video chunks to the same resolution before stitching
     * Upscales smaller chunks to match the largest resolution
     */
    private async normalizeChunkResolutions(chunks: VideoChunk[], tempDir: string): Promise<VideoChunk[]> {
        console.log('[VideoStitcher] 🔍 Checking chunk resolutions...');
        
        // Get resolution for each chunk
        const resolutions = await Promise.all(
            chunks.map(chunk => this.getVideoResolution(chunk.path))
        );
        
        // Find the target resolution (largest resolution)
        const targetWidth = Math.max(...resolutions.map(r => r.width));
        const targetHeight = Math.max(...resolutions.map(r => r.height));
        
        console.log(`[VideoStitcher] Target resolution: ${targetWidth}x${targetHeight}`);
        
        // Check if normalization is needed
        const needsNormalization = resolutions.some(r => 
            r.width !== targetWidth || r.height !== targetHeight
        );
        
        if (!needsNormalization) {
            console.log('[VideoStitcher] ✅ All chunks have matching resolution');
            return chunks;
        }
        
        console.log('[VideoStitcher] ⚠️  Resolution mismatch detected - normalizing chunks...');
        
        // Upscale chunks that don't match target resolution
        const normalizedChunks: VideoChunk[] = [];
        
        for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            const resolution = resolutions[i];
            
            if (resolution.width === targetWidth && resolution.height === targetHeight) {
                console.log(`[VideoStitcher]   ✅ Chunk ${i + 1}: ${resolution.width}x${resolution.height} (no scaling needed)`);
                normalizedChunks.push(chunk);
            } else {
                console.log(`[VideoStitcher]   🔧 Chunk ${i + 1}: ${resolution.width}x${resolution.height} → ${targetWidth}x${targetHeight} (upscaling...)`);
                
                const outputPath = path.join(tempDir, `normalized_${i}_${path.basename(chunk.path)}`);
                
                // Upscale using FFmpeg with high-quality lanczos filter
                const command = [
                    'ffmpeg', '-y',
                    `-i "${chunk.path}"`,
                    `-vf "scale=${targetWidth}:${targetHeight}:flags=lanczos"`,
                    '-c:v libx264',
                    '-preset fast',
                    '-crf 18',  // High quality
                    `"${outputPath}"`
                ].join(' ');
                
                try {
                    await execAsync(command, { maxBuffer: 1024 * 1024 * 20 });
                    console.log(`[VideoStitcher]      ✅ Upscaled to ${outputPath}`);
                    
                    normalizedChunks.push({
                        ...chunk,
                        path: outputPath
                    });
                } catch (error: any) {
                    console.error(`[VideoStitcher]      ❌ Upscaling failed: ${error.message}`);
                    throw new Error(`Failed to normalize chunk ${i + 1}: ${error.message}`);
                }
            }
        }
        
        console.log('[VideoStitcher] ✅ All chunks normalized to same resolution');
        return normalizedChunks;
    }
    
    /**
     * Stitch videos with frame blending for smooth transitions
     * Uses FFmpeg xfade filter for crossfading between chunks
     */
    private async stitchWithBlending(
        chunks: VideoChunk[],
        config: StitchConfig,
        outputPath: string
    ): Promise<void> {
        console.log('[VideoStitcher] Using BLENDING mode for smooth transitions');
        
        const blendFrames = config.blendFrames || Math.floor(config.overlapFrames / 2);
        const blendDuration = blendFrames / config.fps;
        
        console.log(`[VideoStitcher] Blend duration: ${blendDuration.toFixed(3)}s (${blendFrames} frames)`);
        
        // Build complex FFmpeg filter for crossfading
        let filterComplex = '';
        
        // Calculate durations and offsets
        let cumulativeTime = 0;
        
        // Build xfade filter chain
        for (let i = 1; i < chunks.length; i++) {
            const prevDuration = chunks[i - 1].duration;
            const offset = i === 1 ? prevDuration - blendDuration : cumulativeTime - blendDuration;
            
            const inputPrev = i === 1 ? '[0:v]' : `[v${i-1}]`;
            const inputNext = `[${i}:v]`;
            const output = i === chunks.length - 1 ? '[outv]' : `[v${i}]`;
            
            filterComplex += `${inputPrev}${inputNext}xfade=transition=fade:duration=${blendDuration.toFixed(3)}:offset=${offset.toFixed(3)}${output};`;
            
            if (i === 1) {
                cumulativeTime = prevDuration + chunks[i].duration - blendDuration - (config.overlapFrames / config.fps);
            } else {
                cumulativeTime += chunks[i].duration - blendDuration - (config.overlapFrames / config.fps);
            }
        }
        
        // Remove trailing semicolon
        filterComplex = filterComplex.slice(0, -1);
        
        // Build FFmpeg command with all inputs
        const inputs = chunks.map(c => `-i "${c.path}"`).join(' ');
        const outputLabel = chunks.length > 1 ? '[outv]' : '[0:v]';
        
        const command = [
            'ffmpeg',
            '-y',
            inputs,
            '-filter_complex', `"${filterComplex}"`,
            '-map', `"${outputLabel}"`,
            '-c:v', this.getCodecName(config.codec || 'h264'),
            '-preset', this.getPreset(config.quality || 'high'),
            '-crf', this.getCRF(config.codec || 'h264', config.quality || 'high'),
            '-movflags', '+faststart',
            `"${outputPath}"`
        ].join(' ');
        
        console.log('[VideoStitcher] FFmpeg xfade command (truncated):', command.substring(0, 300) + '...');
        
        try {
            const { stdout, stderr } = await execAsync(command, {
                maxBuffer: 1024 * 1024 * 20  // 20MB buffer for complex filters
            });
            
            console.log('[VideoStitcher] ✅ Blending complete');
        } catch (error: any) {
            console.error('[VideoStitcher] ❌ Blending failed:', error.message);
            console.error('[VideoStitcher] FFmpeg stderr:', error.stderr?.substring(0, 1000));
            throw new Error(`Frame blending failed: ${error.message}`);
        }
    }
    
    /**
     * Trim overlap frames from chunks
     * First chunk is kept as-is, subsequent chunks have their start trimmed
     */
    private async trimOverlapFrames(
        chunks: VideoChunk[],
        config: StitchConfig,
        tempDir: string
    ): Promise<string[]> {
        console.log('[VideoStitcher] Trimming overlap frames...');
        
        const trimmedPaths: string[] = [];
        
        for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            
            if (i === 0) {
                // First chunk: keep as-is
                trimmedPaths.push(chunk.path);
                console.log(`[VideoStitcher]   Chunk ${i}: No trim (first chunk)`);
            } else {
                // Subsequent chunks: trim overlap frames from start
                const trimSeconds = config.overlapFrames / config.fps;
                const outputPath = path.join(tempDir, `trimmed_${i}.mp4`);
                
                await this.trimVideoStart(chunk.path, trimSeconds, outputPath);
                trimmedPaths.push(outputPath);
                
                console.log(`[VideoStitcher]   Chunk ${i}: Trimmed ${trimSeconds.toFixed(2)}s (${config.overlapFrames} frames)`);
            }
        }
        
        return trimmedPaths;
    }
    
    /**
     * Trim the start of a video using FFmpeg
     * CRITICAL: Use re-encoding for precise frame-level trimming
     */
    private async trimVideoStart(
        inputPath: string,
        trimSeconds: number,
        outputPath: string
    ): Promise<void> {
        const command = [
            'ffmpeg',
            '-y',  // Overwrite output
            '-ss', trimSeconds.toFixed(3),  // Start time - BEFORE -i for faster seeking
            '-i', `"${inputPath}"`,
            '-c:v', 'libx264',  // Re-encode for precise frame trimming (not copy!)
            '-preset', 'fast',  // Faster encoding
            '-crf', '18',  // High quality
            '-c:a', 'copy',  // Copy audio if present
            `"${outputPath}"`
        ].join(' ');
        
        console.log(`[VideoStitcher] Trimming ${trimSeconds.toFixed(3)}s from start (re-encoding for precision)`);
        
        try {
            await execAsync(command);
        } catch (error: any) {
            console.error('[VideoStitcher] FFmpeg trim error:', error.message);
            throw new Error(`Failed to trim video: ${error.message}`);
        }
    }
    
    /**
     * Create FFmpeg concat file listing all chunks
     */
    private async createConcatFile(
        chunkPaths: string[],
        tempDir: string
    ): Promise<string> {
        const concatFilePath = path.join(tempDir, 'concat_list.txt');
        
        // Format: file 'path/to/video.mp4'
        const lines = chunkPaths.map(p => `file '${p.replace(/\\/g, '/')}'`);
        const content = lines.join('\n');
        
        await writeFileAsync(concatFilePath, content, 'utf-8');
        
        console.log('[VideoStitcher] Created concat file:');
        console.log(content);
        
        return concatFilePath;
    }
    
    /**
     * Concatenate videos using FFmpeg
     */
    private async ffmpegConcat(
        concatFile: string,
        config: StitchConfig,
        outputPath: string
    ): Promise<void> {
        console.log('[VideoStitcher] Running FFmpeg concatenation...');
        
        const codec = config.codec || 'h264';
        const quality = config.quality || 'high';
        
        const command = [
            'ffmpeg',
            '-y',  // Overwrite output
            '-f', 'concat',
            '-safe', '0',
            '-i', `"${concatFile}"`,
            '-c:v', this.getCodecName(codec),
            '-preset', this.getPreset(quality),
            '-crf', this.getCRF(codec, quality),
            '-c:a', 'copy',  // Copy audio stream if present
            '-movflags', '+faststart',  // Enable streaming
            `"${outputPath}"`
        ].join(' ');
        
        console.log('[VideoStitcher] FFmpeg command:', command);
        
        try {
            const { stdout, stderr } = await execAsync(command, {
                maxBuffer: 1024 * 1024 * 10  // 10MB buffer
            });
            
            if (stderr) {
                console.log('[VideoStitcher] FFmpeg output:', stderr);
            }
            
            console.log('[VideoStitcher] ✅ Concatenation successful');
            
        } catch (error: any) {
            console.error('[VideoStitcher] ❌ FFmpeg concat error:', error.message);
            throw new Error(`FFmpeg concatenation failed: ${error.message}`);
        }
    }
    
    /**
     * Get FFmpeg codec name
     */
    private getCodecName(codec: string): string {
        const codecs: Record<string, string> = {
            'h264': 'libx264',
            'h265': 'libx265',
            'vp9': 'libvpx-vp9'
        };
        return codecs[codec] || 'libx264';
    }
    
    /**
     * Get FFmpeg preset for encoding speed/quality tradeoff
     */
    private getPreset(quality: string): string {
        const presets: Record<string, string> = {
            'low': 'veryfast',
            'medium': 'medium',
            'high': 'slow',
            'lossless': 'veryslow'
        };
        return presets[quality] || 'medium';
    }
    
    /**
     * Get CRF (Constant Rate Factor) for quality
     * Lower values = better quality, larger file size
     */
    private getCRF(codec: string, quality: string): string {
        if (quality === 'lossless') {
            return codec === 'h264' ? '0' : '0';
        }
        
        const crfMap: Record<string, Record<string, string>> = {
            'h264': {
                'low': '28',
                'medium': '23',
                'high': '18'
            },
            'h265': {
                'low': '32',
                'medium': '28',
                'high': '24'
            },
            'vp9': {
                'low': '35',
                'medium': '30',
                'high': '25'
            }
        };
        
        return crfMap[codec]?.[quality] || '23';
    }
    
    /**
     * Copy a file (fallback for single chunk)
     */
    private async copyFile(src: string, dest: string): Promise<void> {
        return new Promise((resolve, reject) => {
            const readStream = fs.createReadStream(src);
            const writeStream = fs.createWriteStream(dest);
            
            readStream.on('error', reject);
            writeStream.on('error', reject);
            writeStream.on('finish', resolve);
            
            readStream.pipe(writeStream);
        });
    }
    
    /**
     * Cleanup temporary files and optionally chunk files
     */
    private async cleanup(tempDir: string, chunksToDelete: VideoChunk[]): Promise<void> {
        console.log('[VideoStitcher] Cleaning up temporary files...');
        
        // Delete temp directory
        if (fs.existsSync(tempDir)) {
            fs.rmSync(tempDir, { recursive: true, force: true });
            console.log('[VideoStitcher]   ✅ Temp directory removed');
        }
        
        // Delete original chunk files if requested
        if (chunksToDelete.length > 0) {
            for (const chunk of chunksToDelete) {
                try {
                    if (fs.existsSync(chunk.path)) {
                        await unlinkAsync(chunk.path);
                        console.log(`[VideoStitcher]   ✅ Deleted chunk: ${path.basename(chunk.path)}`);
                    }
                } catch (error: any) {
                    console.warn(`[VideoStitcher]   ⚠️  Failed to delete chunk: ${error.message}`);
                }
            }
        }
    }
}

// Export singleton instance
export const videoStitcher = new VideoStitcher();
