/**
 * Test Backend I2V Flow
 * Generates a multi-chunk video through your backend API to verify image_path passing
 */

const http = require('http');

console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║     Backend I2V Test (160 frames = 2 chunks)          ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

console.log('📋 This test will:');
console.log('1. Call your backend API to generate 160 frames (2 chunks)');
console.log('2. Watch backend console for I2V verification logs');
console.log('3. Check if image_path is passed to chunk 2\n');

const requestData = JSON.stringify({
    prompt: "beautiful mountain landscape with flowing river, cinematic",
    negative_prompt: "blurry, low quality, distorted",
    width: 848,
    height: 480,
    frames: 160,  // 2 chunks (80 frames each)
    steps: 25,
    cfg_scale: 7.0,
    seed: -1,
    model_version: "2.2"
});

const options = {
    hostname: 'localhost',
    port: 5000,  // Your backend port
    path: '/api/generate-video',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Content-Length': requestData.length
    }
};

console.log('📤 Sending request to backend...\n');
console.log('Request:');
console.log(JSON.parse(requestData));
console.log('');

const req = http.request(options, (res) => {
    console.log(`✅ Response status: ${res.statusCode}\n`);
    
    let body = '';
    res.on('data', chunk => body += chunk);
    res.on('end', () => {
        try {
            const result = JSON.parse(body);
            console.log('✅ Generation started!');
            console.log('Task ID:', result.task_id || result.id);
            console.log('\n╔═══════════════════════════════════════════════════════╗');
            console.log('║  NOW CHECK YOUR BACKEND CONSOLE                       ║');
            console.log('╚═══════════════════════════════════════════════════════╝\n');
            console.log('Look for these critical log lines:\n');
            console.log('Chunk 1:');
            console.log('  [Sequential] ⚠️  CRITICAL I2V VERIFICATION:');
            console.log('  [Sequential]    chunkRequest.image_path: "UNDEFINED"');
            console.log('  [Sequential]    Expected behavior: T2V (no image) ✅\n');
            console.log('Chunk 2:');
            console.log('  [Sequential] 🖼️ Extracting last frame from chunk 1...');
            console.log('  [Sequential] ✅ lastFrameImage set to: "last_frame_..."');
            console.log('  [Sequential] ⚠️  CRITICAL I2V VERIFICATION:');
            console.log('  [Sequential]    chunkRequest.image_path: "last_frame_..." ✅');
            console.log('  [Sequential]    Expected behavior: I2V (MUST have image)\n');
            console.log('Then check ComfyUI workflow logs:');
            console.log('  [WAN] 🎨 I2V Image Path: last_frame_... ✅');
            console.log('  [WAN] ✅ Node 100 (LoadImage)');
            console.log('  [WAN] ✅ Node 106 (Wan22FirstLastFrameToVideoLatent)');
            console.log('  [WAN]    add_noise: disable ✅\n');
            console.log('If chunk 2 shows "UNDEFINED" or "NONE", I2V is broken!\n');
        } catch (e) {
            console.log('Response body:', body);
        }
    });
});

req.on('error', (error) => {
    console.error('❌ Request failed:', error.message);
    console.error('\nMake sure:');
    console.error('1. Backend is running (npm run dev in backend/)');
    console.error('2. Backend is on port 3001');
    console.error('3. ComfyUI is running\n');
});

req.write(requestData);
req.end();
