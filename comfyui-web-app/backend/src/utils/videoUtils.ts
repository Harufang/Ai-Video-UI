/**
 * Video Utilities
 * 
 * Frame extraction and video concatenation utilities for sequential generation
 * Supports Report Section 1.3 segmented generation workflow
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';

const execAsync = promisify(exec);

/**
 * Extract the last frame from a video file
 * Used for WAN First-Last Frame to Video chaining (Report Section 6.3)
 * 
 * @param videoPath Path to source video file
 * @param outputPath Path where extracted frame should be saved
 * @returns Path to extracted frame image
 */
export async function extractLastFrame(videoPath: string, outputPath: string): Promise<string> {
    console.log(`[VideoUtils] Extracting last frame from: ${videoPath}`);
    
    try {
        // Get video duration and frame count using ffprobe
        const probeCmd = `ffprobe -v error -select_streams v:0 -count_packets -show_entries stream=nb_read_packets -of csv=p=0 "${videoPath}"`;
        const { stdout: frameCountStr } = await execAsync(probeCmd);
        const totalFrames = parseInt(frameCountStr.trim());
        
        console.log(`[VideoUtils] Video has ${totalFrames} frames`);

        // Extract the last frame (frame number = totalFrames - 1, 0-indexed)
        const extractCmd = `ffmpeg -i "${videoPath}" -vf "select=eq(n\\,${totalFrames - 1})" -vframes 1 -y "${outputPath}"`;
        await execAsync(extractCmd);

        if (!fs.existsSync(outputPath)) {
            throw new Error(`Failed to extract frame to ${outputPath}`);
        }

        console.log(`[VideoUtils] ✅ Last frame extracted to: ${outputPath}`);
        return outputPath;

    } catch (error) {
        console.error('[VideoUtils] Error extracting last frame:', error);
        throw new Error(`Frame extraction failed: ${error}`);
    }
}

/**
 * Concatenate multiple video segments into a single video
 * Implements final assembly step from Report Section 1.3
 * 
 * @param videoPaths Array of video file paths in order
 * @param outputPath Path for concatenated output video
 * @returns Path to concatenated video
 */
export async function concatenateVideos(videoPaths: string[], outputPath: string): Promise<string> {
    console.log(`[VideoUtils] Concatenating ${videoPaths.length} video segments`);

    if (videoPaths.length === 0) {
        throw new Error('No video paths provided for concatenation');
    }

    if (videoPaths.length === 1) {
        // Only one segment, just copy it
        console.log('[VideoUtils] Only one segment, copying directly');
        fs.copyFileSync(videoPaths[0], outputPath);
        return outputPath;
    }

    try {
        // Create a temporary file list for ffmpeg concat demuxer
        const listFilePath = path.join(path.dirname(outputPath), `concat_list_${Date.now()}.txt`);
        const listContent = videoPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
        fs.writeFileSync(listFilePath, listContent, 'utf-8');

        console.log(`[VideoUtils] Created concat list: ${listFilePath}`);

        // Use ffmpeg concat demuxer for lossless concatenation
        const concatCmd = `ffmpeg -f concat -safe 0 -i "${listFilePath}" -c copy -y "${outputPath}"`;
        await execAsync(concatCmd);

        // Clean up list file
        fs.unlinkSync(listFilePath);

        if (!fs.existsSync(outputPath)) {
            throw new Error(`Failed to create concatenated video at ${outputPath}`);
        }

        console.log(`[VideoUtils] ✅ Videos concatenated to: ${outputPath}`);
        return outputPath;

    } catch (error) {
        console.error('[VideoUtils] Error concatenating videos:', error);
        throw new Error(`Video concatenation failed: ${error}`);
    }
}

/**
 * Get video metadata (frame count, duration, resolution)
 * Useful for validation and progress tracking
 */
export async function getVideoMetadata(videoPath: string): Promise<{
    frameCount: number;
    duration: number;
    width: number;
    height: number;
    fps: number;
}> {
    try {
        const cmd = `ffprobe -v error -select_streams v:0 -show_entries stream=nb_frames,duration,width,height,r_frame_rate -of json "${videoPath}"`;
        const { stdout } = await execAsync(cmd);
        const data = JSON.parse(stdout);
        const stream = data.streams[0];

        // Parse fps (format: "24/1")
        const [fpsNum, fpsDen] = stream.r_frame_rate.split('/').map(Number);
        const fps = fpsNum / fpsDen;

        return {
            frameCount: parseInt(stream.nb_frames) || 0,
            duration: parseFloat(stream.duration) || 0,
            width: stream.width,
            height: stream.height,
            fps
        };
    } catch (error) {
        console.error('[VideoUtils] Error getting video metadata:', error);
        throw error;
    }
}
