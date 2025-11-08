/**
 * Sequential Video Generation Service
 * 
 * Implements the segmented generation paradigm from "Generating Infinite Length Videos" report (Section 1.3)
 * Orchestrates multiple segment generations with frame chaining for long-form video synthesis.
 */

import path from 'path';
import fs from 'fs';
import { promises as fsPromises } from 'fs';
import { VideoGenerationRequest, VideoGenerationResponse } from '../../../shared/types/api';
import { ComfyUIService } from './comfyuiService';
import { extractLastFrame, concatenateVideos } from '../utils/videoUtils';

export interface SegmentInfo {
    segmentIndex: number;
    totalSegments: number;
    startFrame: number;
    endFrame: number;
    frameCount: number;
    startPrompt: string;
    endPrompt: string;
    inputImagePath?: string;
}

export interface SequentialGenerationProgress {
    currentSegment: number;
    totalSegments: number;
    status: 'generating' | 'extracting_frame' | 'completed' | 'error';
    message: string;
    segmentVideoPaths: string[];
}

export class SequentialGenerationService {
    private comfyService: ComfyUIService;
    private readonly MAX_FRAMES_PER_SEGMENT = 85; // OOM prevention (Report Section 1.2)
    private readonly TEMP_DIR = path.join(__dirname, '../../temp/sequential');

    constructor(comfyService: ComfyUIService) {
        this.comfyService = comfyService;
        this.ensureTempDirectory();
    }

    /**
     * Generate video with automatic sequential segment processing
     * Following Report Section 1.3: Segmented Generation Paradigm
     */
    async generateSequential(
        params: VideoGenerationRequest,
        progressCallback?: (progress: SequentialGenerationProgress) => void
    ): Promise<{ videoPath: string; segments: SegmentInfo[] }> {
        
        if (!params.prompt_schedule || params.prompt_schedule.keyframes.length < 2) {
            throw new Error('Sequential generation requires at least 2 keyframes');
        }

        console.log('[Sequential] 🎬 STARTING AUTOMATIC SEQUENTIAL GENERATION');
        console.log('[Sequential]   Method: Segmented Generation (Report Section 1.3)');
        console.log('[Sequential]   Chaining: WAN First-Last Frame to Video (Report Section 6.3)');
        
        // Calculate all segments from keyframes
        const segments = this.calculateSegments(params);
        console.log(`[Sequential] 📊 Calculated ${segments.length} segments from ${params.prompt_schedule.keyframes.length} keyframes`);
        
        const segmentVideoPaths: string[] = [];
        let lastFramePath: string | undefined = undefined;

        // Generate each segment sequentially
        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i];
            
            console.log(`\n[Sequential] 🎥 GENERATING SEGMENT ${segment.segmentIndex}/${segment.totalSegments}`);
            console.log(`[Sequential]   Frames: ${segment.startFrame} → ${segment.endFrame} (${segment.frameCount} frames)`);
            console.log(`[Sequential]   From: "${segment.startPrompt.substring(0, 50)}..."`);
            console.log(`[Sequential]   To: "${segment.endPrompt.substring(0, 50)}..."`);
            
            if (lastFramePath) {
                console.log(`[Sequential]   Input: Using last frame from previous segment`);
                segment.inputImagePath = lastFramePath;
            }

            // Progress update
            if (progressCallback) {
                progressCallback({
                    currentSegment: segment.segmentIndex,
                    totalSegments: segment.totalSegments,
                    status: 'generating',
                    message: `Generating segment ${segment.segmentIndex}/${segment.totalSegments}`,
                    segmentVideoPaths: [...segmentVideoPaths]
                });
            }

            // Generate this segment
            try {
                const segmentVideo = await this.generateSegment(params, segment);
                segmentVideoPaths.push(segmentVideo);
                console.log(`[Sequential] ✅ Segment ${segment.segmentIndex} completed: ${segmentVideo}`);

                // Extract last frame for next segment (except for final segment)
                if (i < segments.length - 1) {
                    if (progressCallback) {
                        progressCallback({
                            currentSegment: segment.segmentIndex,
                            totalSegments: segment.totalSegments,
                            status: 'extracting_frame',
                            message: `Extracting transition frame from segment ${segment.segmentIndex}`,
                            segmentVideoPaths: [...segmentVideoPaths]
                        });
                    }

                    lastFramePath = await extractLastFrame(
                        segmentVideo,
                        path.join(this.TEMP_DIR, `segment_${segment.segmentIndex}_last_frame.png`)
                    );
                    console.log(`[Sequential] 🖼️  Extracted last frame: ${lastFramePath}`);
                }

            } catch (error) {
                console.error(`[Sequential] ❌ Error generating segment ${segment.segmentIndex}:`, error);
                if (progressCallback) {
                    progressCallback({
                        currentSegment: segment.segmentIndex,
                        totalSegments: segment.totalSegments,
                        status: 'error',
                        message: `Error in segment ${segment.segmentIndex}: ${error}`,
                        segmentVideoPaths: [...segmentVideoPaths]
                    });
                }
                throw error;
            }
        }

        console.log('\n[Sequential] 🔗 CONCATENATING ALL SEGMENTS');
        const finalVideoPath = await concatenateVideos(
            segmentVideoPaths,
            path.join(this.TEMP_DIR, `final_video_${Date.now()}.mp4`)
        );

        if (progressCallback) {
            progressCallback({
                currentSegment: segments.length,
                totalSegments: segments.length,
                status: 'completed',
                message: 'All segments generated and concatenated',
                segmentVideoPaths
            });
        }

        console.log('[Sequential] ✨ SEQUENTIAL GENERATION COMPLETE');
        console.log(`[Sequential]   Final video: ${finalVideoPath}`);
        console.log(`[Sequential]   Total segments: ${segments.length}`);
        console.log(`[Sequential]   Total frames: ${segments.reduce((sum, s) => sum + s.frameCount, 0)}`);

        return {
            videoPath: finalVideoPath,
            segments
        };
    }

    /**
     * Calculate segment breakdown from keyframes
     * Implements OOM prevention by capping segments at MAX_FRAMES_PER_SEGMENT
     */
    private calculateSegments(params: VideoGenerationRequest): SegmentInfo[] {
        const keyframes = [...params.prompt_schedule!.keyframes].sort((a, b) => a.frame - b.frame);
        const segments: SegmentInfo[] = [];

        for (let i = 0; i < keyframes.length - 1; i++) {
            const startKf = keyframes[i];
            const endKf = keyframes[i + 1];
            const totalFrames = endKf.frame - startKf.frame;

            // If segment exceeds safe limit, split it into sub-segments
            if (totalFrames > this.MAX_FRAMES_PER_SEGMENT) {
                const numSubSegments = Math.ceil(totalFrames / this.MAX_FRAMES_PER_SEGMENT);
                console.log(`[Sequential] ⚠️  Keyframe ${i}→${i+1} has ${totalFrames} frames, splitting into ${numSubSegments} sub-segments`);

                for (let j = 0; j < numSubSegments; j++) {
                    const subStartFrame = startKf.frame + (j * this.MAX_FRAMES_PER_SEGMENT);
                    const subEndFrame = Math.min(
                        startKf.frame + ((j + 1) * this.MAX_FRAMES_PER_SEGMENT),
                        endKf.frame
                    );
                    const subFrameCount = subEndFrame - subStartFrame;

                    // Interpolate prompt for sub-segment
                    const progress = j / numSubSegments;
                    const subStartPrompt = this.interpolatePrompt(startKf.prompt, endKf.prompt, progress);
                    const subEndPrompt = this.interpolatePrompt(startKf.prompt, endKf.prompt, (j + 1) / numSubSegments);

                    segments.push({
                        segmentIndex: segments.length + 1,
                        totalSegments: 0, // Will be set after all segments calculated
                        startFrame: subStartFrame,
                        endFrame: subEndFrame,
                        frameCount: subFrameCount,
                        startPrompt: subStartPrompt,
                        endPrompt: subEndPrompt
                    });
                }
            } else {
                segments.push({
                    segmentIndex: segments.length + 1,
                    totalSegments: 0,
                    startFrame: startKf.frame,
                    endFrame: endKf.frame,
                    frameCount: totalFrames,
                    startPrompt: startKf.prompt,
                    endPrompt: endKf.prompt
                });
            }
        }

        // Set total segment count
        segments.forEach(seg => seg.totalSegments = segments.length);

        return segments;
    }

    /**
     * Generate a single segment with proper prompt interpolation
     */
    private async generateSegment(
        baseParams: VideoGenerationRequest,
        segment: SegmentInfo
    ): Promise<string> {
        // Create segment-specific parameters
        const segmentParams: VideoGenerationRequest = {
            ...baseParams,
            frames: segment.frameCount,
            prompt: this.buildSegmentPrompt(baseParams, segment),
            image_path: segment.inputImagePath, // Use previous segment's last frame if available
        };

        // Remove prompt_schedule for individual segment generation
        delete segmentParams.prompt_schedule;

        console.log(`[Sequential]   Segment prompt: "${segmentParams.prompt.substring(0, 100)}..."`);
        console.log(`[Sequential]   Frame count: ${segmentParams.frames}`);
        console.log(`[Sequential]   Has input image: ${!!segmentParams.image_path}`);

        // Generate via ComfyUI service
        const result = await this.comfyService.generateVideo(segmentParams);
        
        // Convert video_url to actual file path
        // video_url format: /api/view?filename=XXX&subfolder=YYY&type=output
        const videoPath = await this.downloadVideo(result.video_url, segment.segmentIndex);
        
        return videoPath;
    }

    /**
     * Download video from ComfyUI API URL to local temp directory
     * Converts relative API URL to actual file path for FFmpeg operations
     */
    private async downloadVideo(videoUrl: string, segmentIndex: number): Promise<string> {
        const axios = (await import('axios')).default;
        const urlParts = new URL(videoUrl, 'http://localhost');
        const params = new URLSearchParams(urlParts.search);
        const filename = params.get('filename');
        const subfolder = params.get('subfolder') || '';
        const type = params.get('type') || 'output';

        if (!filename) {
            throw new Error(`Invalid video URL: ${videoUrl}`);
        }

        console.log(`[Sequential] Downloading segment ${segmentIndex}: ${filename}`);

        // Download video from ComfyUI
        const comfyUIHost = process.env.COMFYUI_HOST || 'http://localhost:8188';
        const downloadUrl = `${comfyUIHost}/view?filename=${filename}&subfolder=${subfolder}&type=${type}`;
        
        const response = await axios.get(downloadUrl, { responseType: 'arraybuffer' });
        
        // Save to temp directory
        const outputPath = path.join(this.TEMP_DIR, `segment_${segmentIndex}_${filename}`);
        await fs.promises.writeFile(outputPath, response.data);
        
        console.log(`[Sequential] ✅ Saved segment to: ${outputPath}`);
        return outputPath;
    }

    /**
     * Build interpolation prompt for segment
     * Includes pretext/posttext from original prompt_schedule
     */
    private buildSegmentPrompt(params: VideoGenerationRequest, segment: SegmentInfo): string {
        let prompt = '';

        // Add pretext if present
        if (params.prompt_schedule?.pretext) {
            prompt += params.prompt_schedule.pretext + ', ';
        }

        // Core interpolation instruction
        prompt += `smooth transition from ${segment.startPrompt} to ${segment.endPrompt}`;

        // Add posttext if present
        if (params.prompt_schedule?.posttext) {
            prompt += ', ' + params.prompt_schedule.posttext;
        }

        return prompt;
    }

    /**
     * Simple prompt interpolation for sub-segments
     */
    private interpolatePrompt(startPrompt: string, endPrompt: string, progress: number): string {
        if (progress <= 0) return startPrompt;
        if (progress >= 1) return endPrompt;
        
        // Simple weighted description (more sophisticated interpolation could be added)
        if (progress < 0.5) {
            return `${startPrompt}, beginning transition to ${endPrompt}`;
        } else {
            return `${endPrompt}, completing transition from ${startPrompt}`;
        }
    }

    /**
     * Ensure temporary directory exists
     */
    private ensureTempDirectory(): void {
        if (!fs.existsSync(this.TEMP_DIR)) {
            fs.mkdirSync(this.TEMP_DIR, { recursive: true });
            console.log(`[Sequential] Created temp directory: ${this.TEMP_DIR}`);
        }
    }

    /**
     * Clean up temporary files from sequential generation
     */
    async cleanup(): Promise<void> {
        try {
            if (fs.existsSync(this.TEMP_DIR)) {
                const files = fs.readdirSync(this.TEMP_DIR);
                for (const file of files) {
                    fs.unlinkSync(path.join(this.TEMP_DIR, file));
                }
                console.log(`[Sequential] Cleaned up ${files.length} temporary files`);
            }
        } catch (error) {
            console.error('[Sequential] Error during cleanup:', error);
        }
    }
}
