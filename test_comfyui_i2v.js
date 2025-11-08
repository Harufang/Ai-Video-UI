/**
 * Direct ComfyUI I2V Test
 * Generates 2 chunks to test if I2V image_path is passed correctly
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const COMFYUI_HOST = 'localhost';
const COMFYUI_PORT = 8188;
const INPUT_DIR = 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master\\output\\input';
const OUTPUT_DIR = 'C:\\Users\\Benjamin THUBERT\\Videos\\SDWAN\\ComfyUI-master\\output';

console.log('╔═══════════════════════════════════════════════════════╗');
console.log('║     ComfyUI I2V Direct Test                           ║');
console.log('╚═══════════════════════════════════════════════════════╝\n');

// Find latest extracted frame
function getLatestFrame() {
    const files = fs.readdirSync(INPUT_DIR);
    const frameFiles = files.filter(f => f.startsWith('last_frame_') && f.endsWith('.png'));
    
    if (frameFiles.length === 0) return null;
    
    const latest = frameFiles
        .map(f => ({
            name: f,
            time: fs.statSync(path.join(INPUT_DIR, f)).mtime.getTime()
        }))
        .sort((a, b) => b.time - a.time)[0];
    
    return latest.name;
}

// Create workflow with I2V
function createI2VWorkflow(imagePath) {
    const workflow = {
        "75": {
            "inputs": {
                "unet_name": "Wan22_t2v_high_noise_14B_fp8_scaled.safetensors",
                "weight_dtype": "default"
            },
            "class_type": "UNETLoader",
            "_meta": { "title": "Load UNET" }
        },
        "71": {
            "inputs": {
                "clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
                "type": "wan",
                "device": "default"
            },
            "class_type": "CLIPLoader",
            "_meta": { "title": "Load CLIP" }
        },
        "73": {
            "inputs": {
                "vae_name": "wan_2.1_vae.safetensors"
            },
            "class_type": "VAELoader",
            "_meta": { "title": "Load VAE" }
        },
        "74": {
            "inputs": {
                "text": "beautiful landscape, flowing river, mountains",
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode",
            "_meta": { "title": "CLIP Text Encode (Positive)" }
        },
        "76": {
            "inputs": {
                "text": "blurry, low quality",
                "clip": ["71", 0]
            },
            "class_type": "CLIPTextEncode",
            "_meta": { "title": "CLIP Text Encode (Negative)" }
        }
    };

    let latentSourceNode = "72";
    
    // If we have an image, add I2V nodes
    if (imagePath) {
        console.log(`\n🖼️  I2V MODE: Using image "${imagePath}"\n`);
        
        workflow["100"] = {
            "inputs": {
                "image": imagePath
            },
            "class_type": "LoadImage",
            "_meta": { "title": "Load Image" }
        };
        
        workflow["106"] = {
            "inputs": {
                "vae": ["73", 0],
                "start_image": ["100", 0],
                "width": 848,
                "height": 480,
                "length": 40,
                "batch_size": 1
            },
            "class_type": "Wan22FirstLastFrameToVideoLatent",
            "_meta": { "title": "I2V Latent Encoder" }
        };
        
        latentSourceNode = "106";
    } else {
        console.log(`\n📹 T2V MODE: No image provided\n`);
        
        workflow["72"] = {
            "inputs": {
                "width": 848,
                "height": 480,
                "length": 40,
                "batch_size": 1
            },
            "class_type": "EmptyHunyuanLatentVideo",
            "_meta": { "title": "Empty Latent" }
        };
    }
    
    // KSampler
    workflow["81"] = {
        "inputs": {
            "add_noise": imagePath ? "disable" : "enable",
            "noise_seed": Math.floor(Math.random() * 1000000000),
            "steps": 25,
            "cfg": 7,
            "sampler_name": "dpmpp_2m",
            "scheduler": "sgm_uniform",
            "start_at_step": 0,
            "end_at_step": 10000,
            "return_with_leftover_noise": "disable",
            "model": ["75", 0],
            "positive": ["74", 0],
            "negative": ["76", 0],
            "latent_image": [latentSourceNode, 0]
        },
        "class_type": "KSamplerAdvanced",
        "_meta": { "title": "KSampler (Advanced)" }
    };
    
    // VAE Decode
    workflow["84"] = {
        "inputs": {
            "samples": ["81", 0],
            "vae": ["73", 0]
        },
        "class_type": "VAEDecode",
        "_meta": { "title": "VAE Decode" }
    };
    
    // Save Video
    workflow["89"] = {
        "inputs": {
            "filename_prefix": imagePath ? "I2V_test" : "T2V_test",
            "fps": 24,
            "loop_count": 0,
            "frame_rate": 24,
            "format": "video/h264-mp4",
            "save_output": true,
            "pingpong": false,
            "images": ["84", 0]
        },
        "class_type": "VHS_VideoCombine",
        "_meta": { "title": "Video Combine" }
    };
    
    return workflow;
}

// Queue prompt
function queuePrompt(workflow) {
    return new Promise((resolve, reject) => {
        const data = JSON.stringify({
            prompt: workflow,
            client_id: 'test_i2v_' + Date.now()
        });
        
        const options = {
            hostname: COMFYUI_HOST,
            port: COMFYUI_PORT,
            path: '/prompt',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': data.length
            }
        };
        
        const req = http.request(options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(body);
                    resolve(result);
                } catch (e) {
                    reject(e);
                }
            });
        });
        
        req.on('error', reject);
        req.write(data);
        req.end();
    });
}

// Main test
async function runTest() {
    try {
        console.log('Step 1: Generate T2V (first chunk)');
        console.log('─────────────────────────────────────────────────\n');
        
        const t2vWorkflow = createI2VWorkflow(null);
        console.log('📤 Sending T2V workflow to ComfyUI...');
        const t2vResult = await queuePrompt(t2vWorkflow);
        console.log('✅ T2V queued:', t2vResult.prompt_id);
        console.log('⏳ Waiting for T2V to complete...');
        console.log('   (This will take ~8-10 minutes)\n');
        
        // Wait for T2V to complete (8+ minutes based on last run)
        console.log('Waiting: 2 minutes...');
        await new Promise(resolve => setTimeout(resolve, 120000));
        console.log('Waiting: 4 minutes...');
        await new Promise(resolve => setTimeout(resolve, 120000));
        console.log('Waiting: 6 minutes...');
        await new Promise(resolve => setTimeout(resolve, 120000));
        console.log('Waiting: 8 minutes...');
        await new Promise(resolve => setTimeout(resolve, 120000));
        console.log('Waiting: 10 minutes (should be done)...');
        await new Promise(resolve => setTimeout(resolve, 120000));
        
        console.log('\nStep 2: Extract frame from T2V output');
        console.log('─────────────────────────────────────────────────\n');
        
        // Find the T2V output video
        const outputFiles = fs.readdirSync(OUTPUT_DIR);
        const t2vVideo = outputFiles
            .filter(f => f.startsWith('T2V_test') && f.endsWith('.mp4'))
            .map(f => ({
                name: f,
                time: fs.statSync(path.join(OUTPUT_DIR, f)).mtime.getTime()
            }))
            .sort((a, b) => b.time - a.time)[0];
        
        if (!t2vVideo) {
            console.log('❌ T2V video not found! Generation may have failed.');
            console.log('Check ComfyUI console for errors.\n');
            return;
        }
        
        console.log('✅ Found T2V video:', t2vVideo.name);
        console.log('📸 Extracting last frame...\n');
        
        // Extract last frame with FFmpeg
        const videoPath = path.join(OUTPUT_DIR, t2vVideo.name);
        const frameName = `last_frame_${Date.now()}.png`;
        const framePath = path.join(INPUT_DIR, frameName);
        
        const { execSync } = require('child_process');
        try {
            execSync(`ffmpeg -sseof -1 -i "${videoPath}" -vframes 1 -q:v 2 -y "${framePath}"`, {
                stdio: 'pipe'
            });
            console.log('✅ Frame extracted:', frameName);
        } catch (error) {
            console.log('❌ Frame extraction failed!');
            console.log(error.message);
            return;
        }
        
        const latestFrame = frameName;
        if (!latestFrame) {
            console.log('❌ No frame found! Frame extraction failed.');
            return;
        }
        
        console.log('\nStep 3: Generate I2V (second chunk)');
        console.log('─────────────────────────────────────────────────\n');
        
        const i2vWorkflow = createI2VWorkflow(latestFrame);
        console.log('📤 Sending I2V workflow to ComfyUI...');
        const i2vResult = await queuePrompt(i2vWorkflow);
        console.log('✅ I2V queued:', i2vResult.prompt_id);
        
        console.log('\n╔═══════════════════════════════════════════════════════╗');
        console.log('║  CHECK COMFYUI CONSOLE NOW                            ║');
        console.log('╚═══════════════════════════════════════════════════════╝\n');
        console.log('Look for these messages in ComfyUI terminal:\n');
        console.log('✅ If I2V works, you should see:');
        console.log('   - Loading node 100 (LoadImage)');
        console.log('   - Loading node 106 (Wan22FirstLastFrameToVideoLatent)');
        console.log(`   - [I2V Debug] ✅ Copied X temporal slices\n`);
        console.log('❌ If I2V broken, you will see:');
        console.log('   - Only nodes 71-89 loading');
        console.log('   - No mention of nodes 100 or 106');
        console.log('   - add_noise: enable (should be disable!)\n');
        
    } catch (error) {
        console.error('❌ Test failed:', error.message);
        console.error('\nMake sure:');
        console.error('1. ComfyUI is running on localhost:8188');
        console.error('2. WAN model is loaded in ComfyUI/models/checkpoints/');
        console.error('3. Custom node Wan22FirstLastFrameToVideoLatent is installed\n');
    }
}

console.log('This test will:');
console.log('1. Generate a T2V chunk (40 frames)');
console.log('2. Use its last frame for I2V chunk (40 frames)');
console.log('3. Show you what nodes are executed\n');
console.log('⚠️  Make sure ComfyUI is running!\n');

runTest();
