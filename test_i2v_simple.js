/**
 * Simple I2V Test - Just checks if backend is passing image_path correctly
 * No dependencies needed - uses built-in Node.js modules only
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║         SIMPLE I2V TEST                               ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

console.log('📋 This test will:');
console.log('1. Find the most recent extracted frame in ComfyUI/input/');
console.log('2. Show you what image_path to use for I2V');
console.log('3. You manually test chunk generation with that image\n');

// Check for extracted frames
const inputDir = 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master\\input';

if (!fs.existsSync(inputDir)) {
    console.error('❌ Input directory not found:', inputDir);
    process.exit(1);
}

console.log('✅ Input directory found:', inputDir);

const files = fs.readdirSync(inputDir);
const frameFiles = files.filter(f => f.startsWith('last_frame_') && f.endsWith('.png'));

console.log(`\n📁 Found ${frameFiles.length} extracted frame(s):\n`);

if (frameFiles.length === 0) {
    console.log('❌ No frames found!');
    console.log('\nTo extract a test frame:');
    console.log('1. Generate ANY video first (single chunk is fine)');
    console.log('2. Backend will automatically extract the last frame');
    console.log('3. Run this test again\n');
    process.exit(0);
}

// List all frames with details
frameFiles.forEach((file, i) => {
    const fullPath = path.join(inputDir, file);
    const stats = fs.statSync(fullPath);
    console.log(`${i + 1}. ${file}`);
    console.log(`   Size: ${(stats.size / 1024).toFixed(1)} KB`);
    console.log(`   Created: ${stats.mtime.toLocaleString()}`);
    console.log('');
});

// Get the most recent
const latestFrame = frameFiles
    .map(f => ({
        name: f,
        time: fs.statSync(path.join(inputDir, f)).mtime.getTime()
    }))
    .sort((a, b) => b.time - a.time)[0];

console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║         RECOMMENDED I2V TEST                          ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

console.log('🎯 Use this image for I2V testing:');
console.log(`   image_path: "${latestFrame.name}"\n`);

console.log('📝 Manual Test Steps:\n');
console.log('1. Open your frontend UI');
console.log('2. Generate a video with these settings:');
console.log('   - Prompt: "continuation of previous scene"');
console.log('   - Frames: 40-80 (small for quick test)');
console.log('   - Add this to the request (in browser DevTools):');
console.log(`     image_path: "${latestFrame.name}"`);
console.log('');
console.log('3. Watch backend console for:');
console.log(`   [WAN]   🎨 I2V Image Path: ${latestFrame.name}`);
console.log('   [WAN] ✅ Node 100 (LoadImage): image="..."');
console.log('   [WAN] ✅ Node 106 (I2V): start_image=[100, 0]');
console.log('   [WAN]    add_noise: disable');
console.log('');
console.log('4. If you see "I2V Image Path: NONE", I2V is BROKEN\n');

console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║         OR: Use Sequential Generation                 ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

console.log('Generate a multi-chunk video (160+ frames) and watch:');
console.log('- Chunk 1: Should show "I2V Image Path: NONE"');
console.log('- Chunk 2+: Should show "I2V Image Path: last_frame_..."');
console.log('');
console.log('If ALL chunks show "NONE", the image_path is not being passed!\n');
