/**
 * Test script to verify I2V frame extraction works
 * Run with: node test_i2v_extraction.js
 */

const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const path = require('path');

const execAsync = promisify(exec);

async function testFrameExtraction() {
    console.log('🧪 Testing I2V Frame Extraction Pipeline\n');
    
    // Find a test video
    const outputDir = 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master\\output';
    const videoDir = path.join(outputDir, 'video');
    
    if (!fs.existsSync(videoDir)) {
        console.error('❌ Video directory not found:', videoDir);
        return;
    }
    
    const videos = fs.readdirSync(videoDir).filter(f => f.endsWith('.mp4'));
    if (videos.length === 0) {
        console.error('❌ No test videos found in:', videoDir);
        return;
    }
    
    const testVideo = path.join(videoDir, videos[0]);
    console.log('📹 Test video:', testVideo);
    console.log('📏 File size:', fs.statSync(testVideo).size, 'bytes\n');
    
    // Test extraction
    const comfyUIRoot = 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master';
    const inputDir = path.join(comfyUIRoot, 'input');
    const framePath = path.join(inputDir, `test_frame_${Date.now()}.png`);
    
    console.log('📁 Input directory:', inputDir);
    console.log('📁 Directory exists:', fs.existsSync(inputDir));
    console.log('🎯 Target frame path:', framePath, '\n');
    
    const command = [
        'ffmpeg',
        '-sseof', '-1',
        '-i', `"${testVideo}"`,
        '-vframes', '1',
        '-q:v', '2',
        '-y',
        `"${framePath}"`
    ].join(' ');
    
    console.log('🔧 FFmpeg command:');
    console.log(command, '\n');
    
    try {
        console.log('⏳ Executing FFmpeg...\n');
        const { stdout, stderr } = await execAsync(command);
        
        if (stdout) console.log('📤 stdout:', stdout);
        if (stderr) console.log('📤 stderr:', stderr.substring(0, 500));
        
        console.log('\n✅ FFmpeg execution completed\n');
        
        // Verify
        if (fs.existsSync(framePath)) {
            const filename = path.basename(framePath);
            const fileSize = fs.statSync(framePath).size;
            
            console.log('✅✅✅ SUCCESS! ✅✅✅');
            console.log('📸 Frame extracted successfully');
            console.log('📝 Filename:', filename);
            console.log('📏 File size:', fileSize, 'bytes');
            console.log('📁 Full path:', framePath);
            console.log('\n🎯 For LoadImage node, use filename:', filename);
            
            // Cleanup
            console.log('\n🧹 Cleaning up test file...');
            fs.unlinkSync(framePath);
            console.log('✅ Test complete!');
        } else {
            console.error('❌❌❌ FAILURE! ❌❌❌');
            console.error('Frame file was NOT created at:', framePath);
            console.error('Check FFmpeg stderr above for errors');
        }
        
    } catch (error) {
        console.error('❌❌❌ FFmpeg ERROR! ❌❌❌');
        console.error('Message:', error.message);
        console.error('Stderr:', error.stderr?.substring(0, 1000));
        console.error('\nThis is the error that would prevent I2V from working!');
    }
}

testFrameExtraction().catch(console.error);
