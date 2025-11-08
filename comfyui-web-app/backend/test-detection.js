// Quick test to verify WAN model detection
const modelName = "wan2114BFusionx_fusionxText2video.safetensors";
const modelLower = modelName.toLowerCase();

console.log("Model:", modelName);
console.log("Model lower:", modelLower);

// Test detection
const isHunyuanVideo = modelLower.includes('hunyuan') || modelLower.includes('hunyuanvideo');
const isLegacyWAN = (modelLower.includes('wan2') ||
                    modelLower.includes('wan_2') ||
                    modelLower.includes('_t2v_') || 
                    modelLower.includes('_i2v_') ||
                    modelLower.includes('fusionx') ||
                    modelLower.includes('wananimate') ||
                    modelLower.includes('wanremix')) &&
                    !isHunyuanVideo;
const isOfficialWAN = isHunyuanVideo || isLegacyWAN;

console.log("\nDetection Results:");
console.log("isHunyuanVideo:", isHunyuanVideo);
console.log("isLegacyWAN:", isLegacyWAN);
console.log("isOfficialWAN:", isOfficialWAN);
console.log("\nShould use separate CLIP loader:", isOfficialWAN);
