import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { VideoGenerationRequest, GenerationProgress } from '../types';
import { generateVideoWithProgress, getModels, getSchedulers, getSamplers, getVAEModels, getLLMModels, getLoRAModels, getI2VModels, getRecommendedVAE, getRecommendedSampler, getOptimalBatchSize, getGPUInfo, getEstimatedTime } from '../services/comfyuiApi';

// ✅ OPTIMIZATION: Custom debounce hook to reduce API calls
const useDebounce = <T,>(value: T, delay: number): T => {
    const [debouncedValue, setDebouncedValue] = useState<T>(value);
    
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);
        
        return () => clearTimeout(handler);
    }, [value, delay]);
    
    return debouncedValue;
};

interface Props {
    onVideoGenerated?: (videoUrl: string) => void;
    onProgress?: (progress: { current: number; total: number }) => void;
}

const ParameterControls: React.FC<Props> = ({ onVideoGenerated, onProgress }) => {
    // UI state - duration in seconds
    const [duration, setDuration] = useState<number>(2); // 2 seconds default
    
    // Quality slider state (1-5: Draft, Low, Medium, High, Ultra)
    // Maps to step counts for optimal time/quality balance
    const [quality, setQuality] = useState<number>(3); // 3 = Medium (default)
    
    const [parameters, setParameters] = useState<VideoGenerationRequest>({
        prompt: '',
        negative_prompt: 'blurry, low quality, distorted, deformed, disfigured, bad anatomy, wrong anatomy, extra limb, missing limb, floating limbs, watermark, text, signature, username, error, worst quality, low quality, jpeg artifacts, ugly, duplicate, morbid, mutilated',
        width: 512,
        height: 512,
        frames: 16, // Will be calculated from duration * fps
        fps: 8,
        steps: 28,
        cfg_scale: 8.0,
        seed: Math.floor(Math.random() * 1000000),
        model: '',
        scheduler: 'karras',
        // RTX 3090 optimizations
        batch_size: 2,
        enable_memory_efficient_attention: true,
        enable_xformers: true,
        gpu_device: 1,
        precision: 'fp16',
        use_torch_compile: false,
        // Upscaling
        upscale_factor: 1,
        upscale_method: 'bicubic', // Fixed: use valid method
        upscale_model: 'hat', // AI upscaling model: 'hat', 'realesrgan', 'swinir', 'dat', 'ultrasharp'
        // Upscale Detail Enhancement (EXPERIMENTAL - May reduce video quality)
        enable_upscale_refinement: false,     // Disabled by default (RECOMMENDED: keep disabled)
        upscale_refinement_denoise: 0.05,     // ULTRA-conservative to avoid blur (was 0.25)
        upscale_refinement_steps: 2,          // Minimal processing (was 4)
        vae_name: '', // ✅ FIX: Let backend auto-select appropriate VAE per model
        // Sequential processing (enabled by default for automatic chunking)
        enable_sequential_processing: true,   // ✅ Enable by default
        enable_parallel_chunks: true          // ✅ Enable parallel GPU processing by default
    });

    const [models, setModels] = useState<string[]>([]);
    const [i2vModels, setI2vModels] = useState<string[]>([]);
    const [schedulers, setSchedulers] = useState<string[]>([]);
    const [samplers, setSamplers] = useState<string[]>([]);
    const [vaeModels, setVaeModels] = useState<string[]>([]);
    const [llmModels, setLlmModels] = useState<string[]>([]);
    const [loraModels, setLoraModels] = useState<string[]>([]);
    const [selectedHighNoiseLoras, setSelectedHighNoiseLoras] = useState<Array<{name: string, strength: number}>>([]);
    const [selectedLowNoiseLoras, setSelectedLowNoiseLoras] = useState<Array<{name: string, strength: number}>>([]);
    const [recommendedVAE, setRecommendedVAE] = useState<{vae: string, reason: string} | null>(null);
    const [recommendedSampler, setRecommendedSampler] = useState<{sampler: string, reason: string} | null>(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [generatedVideo, setGeneratedVideo] = useState<string | null>(null);
    const [gpuInfo, setGpuInfo] = useState<any>(null);
    const [showAdvanced, setShowAdvanced] = useState(false);
    
    // Time estimation and preview
    const [estimatedTime, setEstimatedTime] = useState<number>(0);
    const [generationProgress, setGenerationProgress] = useState<GenerationProgress | null>(null);
    const [startTime, setStartTime] = useState<number>(0);
    
    // ========================================
    // Infinite Video Features State
    // ========================================
    // Generation Mode: 'simple' (single prompt) or 'dynamic' (narrative keyframes)
    const [generationMode, setGenerationMode] = useState<'simple' | 'dynamic'>('simple');
    
    const [promptKeyframes, setPromptKeyframes] = useState<Array<{time: number, prompt: string}>>([
        { time: 0, prompt: '' },
        { time: 5, prompt: '' }
    ]);
    const [pretextPrompt, setPretextPrompt] = useState('masterpiece, best quality, cinematic lighting');
    const [posttextPrompt, setPosttextPrompt] = useState('');
    
    const [enableInterpolation, setEnableInterpolation] = useState(false);
    const [interpolationMethod, setInterpolationMethod] = useState<'rife' | 'film' | 'gmfss_fortuna' | 'stmfnet'>('rife');
    const [interpolationMultiplier, setInterpolationMultiplier] = useState<2 | 4 | 8>(2);
    const [interpolationFastMode, setInterpolationFastMode] = useState(false);

    // Auto-calculate INITIAL duration from keyframes in Dynamic mode
    // Only runs when keyframes change, respects user-set final scene duration
    useEffect(() => {
        if (generationMode === 'dynamic' && promptKeyframes.length > 0) {
            // Calculate total duration INCLUDING the last scene
            const maxTime = Math.max(...promptKeyframes.map(kf => kf.time));
            
            // Only auto-set if current duration is less than last keyframe start
            // This preserves user-set final scene durations
            const currentDuration = parameters.frames / parameters.fps;
            
            if (currentDuration < maxTime || duration < maxTime) {
                // Add default 5s for final scene
                const calculatedDuration = maxTime + 5;
                setDuration(calculatedDuration);
                const calculatedFrames = Math.round(calculatedDuration * parameters.fps);
                console.log(`[Dynamic Mode] Auto-calculated total duration: ${calculatedDuration}s = ${calculatedFrames} frames @ ${parameters.fps}fps`);
                console.log(`[Dynamic Mode]   Last keyframe at ${maxTime}s, added 5s for final scene`);
                setParameters(prev => ({ 
                    ...prev, 
                    frames: calculatedFrames 
                }));
            }
        }
    }, [generationMode, promptKeyframes.length, parameters.fps]);

    // ✅ OPTIMIZATION: Progressive loading - don't block on single failure
    useEffect(() => {
        // Load models first (most important)
        getModels()
            .then(modelList => {
                setModels(modelList);
                if (modelList.length > 0) {
                    setParameters(prev => ({ ...prev, model: modelList[0] }));
                }
            })
            .catch(err => {
                console.error('Failed to load models:', err);
                setError('Failed to load models. Check ComfyUI connection.');
            });
        
        // Load schedulers independently
        getSchedulers()
            .then(schedulerList => setSchedulers(schedulerList))
            .catch(err => console.error('Failed to load schedulers:', err));
        
        // Load samplers independently
        getSamplers()
            .then(samplerList => setSamplers(samplerList))
            .catch(err => console.error('Failed to load samplers:', err));
        
        // Load VAE models independently
        getVAEModels()
            .then(vaeList => {
                setVaeModels(vaeList);
                console.log('Loaded VAE models:', vaeList);
                // ✅ FIX: DON'T auto-select first VAE - let backend smart-select per model
                // Keep vae_name as empty string so backend can apply getSmartVAE() logic
                // Users can manually select if they want to override backend's choice
            })
            .catch(err => console.error('Failed to load VAE models:', err));
        
        // Load LLM models independently
        getLLMModels()
            .then(llmList => {
                setLlmModels(llmList);
                console.log('Loaded LLM models:', llmList);
            })
            .catch(err => console.error('Failed to load LLM models:', err));
        
        // Load LoRA models independently
        getLoRAModels()
            .then(loraList => {
                setLoraModels(loraList);
                console.log('Loaded LoRA models:', loraList);
            })
            .catch(err => console.error('Failed to load LoRA models:', err));
        
        // Load I2V models independently
        getI2VModels()
            .then(i2vList => {
                setI2vModels(i2vList);
                console.log('Loaded I2V models:', i2vList);
                // Set first I2V model as default if available
                if (i2vList.length > 0) {
                    setParameters(prev => ({ ...prev, i2v_model: i2vList[0] }));
                }
            })
            .catch(err => console.error('Failed to load I2V models:', err));
        
        // Load GPU info independently
        getGPUInfo()
            .then(gpu => setGpuInfo(gpu))
            .catch(err => console.error('Failed to load GPU info:', err));
        
        // Load default batch size
        getOptimalBatchSize(512, 512, 16)
            .then(optimalBatch => {
                setParameters(prev => ({ ...prev, batch_size: optimalBatch }));
            })
            .catch(err => console.warn('Failed to load optimal batch size:', err));
    }, []);

    // ✅ REMOVED: Auto-capping duration based on model
    // Users can now set any duration - only frame count is enforced
    useEffect(() => {
        // No automatic duration capping!
        // Frame limits (300 for WAN, 3000 for others) are enforced through frame calculation
        // Users have full control over duration × FPS trade-off
    }, [parameters.model]);  // Only runs when model changes

    // Get VAE recommendation when model changes (but don't auto-apply)
    useEffect(() => {
        if (!parameters.model) return;
        
        getRecommendedVAE(parameters.model)
            .then(recommendation => {
                setRecommendedVAE(recommendation);
                // Only show recommendation, don't override user's choice
                console.log(`Recommended VAE for ${parameters.model}: ${recommendation.vae} (${recommendation.reason})`);
            })
            .catch(err => console.error('Failed to get VAE recommendation:', err));
    }, [parameters.model]);

    // Get sampler recommendation when model changes (auto-apply if not set)
    useEffect(() => {
        if (!parameters.model) return;
        
        getRecommendedSampler(parameters.model)
            .then(recommendation => {
                setRecommendedSampler(recommendation);
                console.log(`Recommended sampler for ${parameters.model}: ${recommendation.sampler} (${recommendation.reason})`);
                
                // Auto-apply if user hasn't selected a sampler yet
                if (!parameters.sampler_name) {
                    setParameters(prev => ({ ...prev, sampler_name: recommendation.sampler }));
                }
            })
            .catch(err => console.error('Failed to get sampler recommendation:', err));
    }, [parameters.model]);

    // ✅ FIX: Auto-adjust parameters based on model type
    useEffect(() => {
        if (!parameters.model) return;
        
        const modelLower = parameters.model.toLowerCase();
        
        // Detect WAN models (WAN 2.1, WAN 2.2, community variants)
        const isWAN = modelLower.includes('wan2') || 
                      modelLower.includes('wan_2') || 
                      modelLower.includes('_t2v_') || 
                      modelLower.includes('_i2v_') ||
                      modelLower.includes('fusionx') ||
                      modelLower.includes('wananimate') ||
                      modelLower.includes('wanremix');
        
        // Detect WAN 2.2 specific models
        const isWAN22 = isWAN && (modelLower.includes('wan2.2') || 
                                  modelLower.includes('wan22') ||
                                  modelLower.includes('animate') ||
                                  modelLower.includes('remix'));
        
        if (isWAN) {
            setParameters(prev => {
                // Only update if using default values (haven't been manually changed)
                const updates: Partial<VideoGenerationRequest> = {};
                
                // ✅ Optimal Steps: WAN 2.2 uses 30-40, WAN 2.1 uses 30
                if (prev.steps === 28 || prev.steps === 50) {  // Default or old default
                    updates.steps = 30;  // Optimal for all WAN models
                }
                
                // ✅ Optimal CFG: WAN 2.2 uses 5.0, WAN 2.1 uses 6.0
                if (prev.cfg_scale === 8.0 || prev.cfg_scale === 7.5) {  // Default SD1.5 values
                    updates.cfg_scale = isWAN22 ? 1.0 : 6.0;  // CFG=1.0 for WAN with LoRAs
                }
                
                // ✅ Optimal Scheduler: Flow Matching uses "simple"
                if (prev.scheduler === 'karras' || prev.scheduler === 'normal') {
                    updates.scheduler = 'simple';  // Flow Matching scheduler
                }
                
                // ✅ Optimal Resolution: WAN prefers 832x480 or 1280x720
                if (prev.width === 512 && prev.height === 512) {  // Default SD1.5 res
                    updates.width = 832;
                    updates.height = 480;
                }
                
                // ✅ Optimal FPS: WAN uses 16fps standard
                if (prev.fps === 8) {  // Default low FPS
                    updates.fps = 16;
                }
                
                if (Object.keys(updates).length > 0) {
                    console.log(`🔧 Auto-adjusting parameters for ${isWAN22 ? 'WAN 2.2' : 'WAN 2.1'} model:`, updates);
                    return { ...prev, ...updates };
                }
                
                return prev;
            });
        }
    }, [parameters.model]);

    // Calculate frames from duration and fps
    useEffect(() => {
        let calculatedFrames = Math.max(8, Math.round(duration * parameters.fps));
        const modelLower = parameters.model.toLowerCase();
        const isWANModel = modelLower.includes('wan21') || modelLower.includes('wan22') || modelLower.includes('wan_');
        const isHunyuanVideo = modelLower.includes('hunyuan') || modelLower.includes('hy_video');
        
        // ⚠️ HunyuanVideo FRAME CONSTRAINT: (frames - 1) must be divisible by 4
        // Valid frame counts: 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73, 77, 81, 85, etc.
        // Formula: frames = 4n + 1 where n >= 1
        if (isHunyuanVideo) {
            // Round to nearest valid frame count: frames = 4n + 1
            const n = Math.round((calculatedFrames - 1) / 4);
            calculatedFrames = Math.max(5, 4 * n + 1);  // Minimum 5 frames (n=1)
        }
        
        // ⚠️ TRANSFORMER MODEL LIMITATIONS: Context window constraints
        // WAN: ~161 frames per chunk (tested limit)
        // HunyuanVideo: ~129 frames official tested (5s @ 24fps), up to 161 frames possible
        // Backend sequential processing handles long videos by chunking automatically!
        // NO FRONTEND CAPPING - let backend decide if chunking is needed
        let maxFrames: number = 3000;  // No artificial limit, backend will chunk if needed
        
        // REMOVED: Frontend no longer caps frames for transformer models
        // The backend's sequential processor auto-enables for videos > safe chunk size
        // This allows users to request 20s, 30s, or longer videos
        
        let finalFrames = calculatedFrames;  // Use calculated frames directly, no capping!
        
        // Re-apply HunyuanVideo constraint after capping to maxFrames
        if (isHunyuanVideo && (finalFrames - 1) % 4 !== 0) {
            // Round down to nearest valid frame count
            const n = Math.floor((finalFrames - 1) / 4);
            finalFrames = 4 * n + 1;
        }
        
        setParameters(prev => ({ ...prev, frames: finalFrames }));
    }, [duration, parameters.fps, parameters.model]);

    // Map quality slider to step counts (1-5 scale)
    useEffect(() => {
        const qualityToSteps: Record<number, number> = {
            1: 4,   // Draft - Ultra fast with LoRAs (WAN 4-step mode)
            2: 10,  // Low - Fast preview
            3: 20,  // Medium - Balanced (recommended)
            4: 30,  // High - Better quality
            5: 40   // Ultra - Best quality, slow
        };
        
        const newSteps = qualityToSteps[quality] || 20;
        setParameters(prev => ({ ...prev, steps: newSteps }));
        
        console.log(`[Quality] Slider: ${quality} → Steps: ${newSteps}`);
    }, [quality]);

    // ✅ OPTIMIZATION: Debounce dimensions before calling API
    const debouncedDimensions = useDebounce(
        { 
            width: parameters.width, 
            height: parameters.height, 
            frames: parameters.frames 
        },
        500  // Wait 500ms after user stops changing values
    );

    // Automatically update batch size when debounced dimensions change
    useEffect(() => {
        const updateBatchSize = async () => {
            try {
                const optimalBatch = await getOptimalBatchSize(
                    debouncedDimensions.width,
                    debouncedDimensions.height,
                    debouncedDimensions.frames
                );
                setParameters(prev => ({ ...prev, batch_size: optimalBatch }));
            } catch (err) {
                console.warn('Failed to update batch size:', err);
            }
        };

        updateBatchSize();
    }, [debouncedDimensions]);  // ✅ Only updates after debounce

    // Update time estimation when parameters change
    useEffect(() => {
        const updateEstimation = async () => {
            try {
                const estimate = await getEstimatedTime(parameters);
                setEstimatedTime(estimate);
            } catch (err) {
                console.warn('Failed to get time estimation:', err);
            }
        };

        if (parameters.model && parameters.prompt) {
            updateEstimation();
        }
    }, [
        parameters.width,
        parameters.height,
        parameters.frames,
        parameters.steps,
        parameters.upscale_factor,
        parameters.upscale_method,
        parameters.model
    ]);

    // ✅ OPTIMIZATION: Memoize event handlers with useCallback
    const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const { name, value, type } = e.target;
        setParameters(prev => ({
            ...prev,
            [name]: type === 'number' ? parseFloat(value) : value
        }));
    }, []);  // No dependencies - uses functional state update

    const handleRandomSeed = useCallback(() => {
        setParameters(prev => ({
            ...prev,
            seed: Math.floor(Math.random() * 1000000)
        }));
    }, []);

    const handleSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsGenerating(true);
        setStartTime(Date.now());
        setGenerationProgress(null); // Reset progress

        try {
            // Validate based on mode
            if (generationMode === 'simple') {
                // Simple mode: require base prompt
                if (!parameters.prompt.trim()) {
                    setError('Please enter a prompt for your video');
                    setIsGenerating(false);
                    return;
                }
            } else {
                // Dynamic mode: require keyframes
                if (promptKeyframes.length < 2) {
                    setError('Dynamic Narrative mode requires at least 2 keyframes (start and end scenes)');
                    setIsGenerating(false);
                    return;
                }
                const hasContent = promptKeyframes.some(kf => kf.prompt.trim().length > 0);
                if (!hasContent) {
                    setError('Please add descriptions to at least one keyframe');
                    setIsGenerating(false);
                    return;
                }
            }

            // Include LoRAs and infinite video features in parameters
            const paramsWithLoras = {
                ...parameters,
                // In Dynamic mode, override the base prompt with a placeholder
                prompt: generationMode === 'dynamic' ? 'Dynamic narrative mode - see prompt_schedule' : parameters.prompt,
                wan_high_noise_loras: selectedHighNoiseLoras.length > 0 ? selectedHighNoiseLoras : undefined,
                wan_low_noise_loras: selectedLowNoiseLoras.length > 0 ? selectedLowNoiseLoras : undefined,
                // Prompt scheduling (convert time-based keyframes to frame-based)
                prompt_schedule: (() => {
                    const shouldUseSchedule = generationMode === 'dynamic' && promptKeyframes.length >= 2;
                    console.log('[UI] Should use prompt schedule?', shouldUseSchedule, '(mode:', generationMode, ', keyframes:', promptKeyframes.length, ')');
                    
                    if (!shouldUseSchedule) return undefined;
                    
                    return {
                        keyframes: promptKeyframes.map(kf => ({
                            frame: Math.round(kf.time * parameters.fps),
                            // Use pre-text as fallback if keyframe prompt is empty
                            prompt: kf.prompt.trim() || pretextPrompt || 'scene'
                        })),
                        pretext: pretextPrompt,
                        posttext: posttextPrompt
                    };
                })(),
                // Frame interpolation
                interpolation_config: enableInterpolation ? {
                    enabled: true,
                    method: interpolationMethod,
                    multiplier: interpolationMultiplier,
                    fast_mode: interpolationFastMode
                } : undefined
            };
            
            // Debug: Log what we're sending
            console.log('[UI] ========================================');
            console.log('[UI] 🎬 SENDING REQUEST TO BACKEND');
            console.log('[UI] ========================================');
            console.log('[UI] 📊 Video Parameters:');
            console.log(`[UI]   Duration (UI): ${duration}s`);
            console.log(`[UI]   FPS: ${paramsWithLoras.fps}`);
            console.log(`[UI]   Frames (calculated): ${paramsWithLoras.frames}`);
            console.log(`[UI]   Expected duration: ${(paramsWithLoras.frames / paramsWithLoras.fps).toFixed(1)}s`);
            console.log(`[UI]   Resolution: ${paramsWithLoras.width}x${paramsWithLoras.height}`);
            console.log(`[UI]   Model: ${paramsWithLoras.model}`);
            console.log('[UI] 📝 Generation Mode:', generationMode);
            console.log('[UI]   Base prompt:', paramsWithLoras.prompt);
            console.log('[UI]   Prompt schedule:', paramsWithLoras.prompt_schedule);
            if (generationMode === 'dynamic') {
                console.log('[UI]   Keyframe count:', promptKeyframes.length);
                console.log('[UI]   Keyframes:', paramsWithLoras.prompt_schedule?.keyframes);
                console.log('[UI]   Pre-text:', pretextPrompt);
                console.log('[UI]   Post-text:', posttextPrompt);
            }
            console.log('[UI] ========================================');
            
            // ✅ Use new streaming API with progress callback
            const result = await generateVideoWithProgress(paramsWithLoras, (progress) => {
                console.log('[UI] Progress update:', progress);
                setGenerationProgress({
                    current_step: progress.current,
                    total_steps: progress.total,
                    percentage: progress.percentage || ((progress.current / progress.total) * 100),
                    status: 'processing',
                    eta: 0,
                    elapsed_time: Math.floor((Date.now() - (startTime || Date.now())) / 1000)
                });
                
                // Also notify parent component if callback provided
                if (onProgress) {
                    onProgress({ current: progress.current, total: progress.total });
                }
            });
            
            setGeneratedVideo(result.video_url);
            if (onVideoGenerated) {
                onVideoGenerated(result.video_url);
            }
        } catch (error: any) {
            setError(error.message);
        } finally {
            setIsGenerating(false);
            setGenerationProgress(null); // Clear progress on completion
        }
    }, [parameters, selectedHighNoiseLoras, selectedLowNoiseLoras, onVideoGenerated, onProgress, startTime]);  // ✅ Includes all dependencies

    // ✅ OPTIMIZATION: Memoize expensive computations (info banner data)
    const infoBannerData = useMemo(() => {
        const modelLower = parameters.model.toLowerCase();
        const isWANModel = modelLower.includes('wan21') || 
                           modelLower.includes('wan22') || 
                           modelLower.includes('wan_');
        const isHunyuanVideo = modelLower.includes('hunyuan') || modelLower.includes('hy_video');
        const isTransformerModel = isWANModel || isHunyuanVideo;
        
        // No frame limits! Backend handles chunking automatically
        const maxFrames = 3000; // Soft UI limit for sanity
        const maxDuration = null; // No duration limit!
        const safeChunkSize = 160; // Backend safe chunk size for 640x960 @ 8fps
        const needsChunking = isTransformerModel && parameters.frames > safeChunkSize;
        const chunkCount = needsChunking ? Math.ceil(parameters.frames / safeChunkSize) : 1;
        
        return {
            isWANModel,
            isHunyuanVideo,
            isTransformerModel,
            maxFrames,
            maxDuration,
            needsChunking,
            chunkCount,
            nearLimit: false,  // No artificial limits
            atLimit: false,    // No artificial limits
            estimatedTimeMin: Math.round(parameters.frames * (isTransformerModel ? 0.4 : 0.2)),
            estimatedTimeMax: Math.round(parameters.frames * (isTransformerModel ? 0.6 : 0.3)),
            useBatchedVAE: parameters.frames > 32
        };
    }, [parameters.model, parameters.frames]);  // ✅ Only recalculates when these change

    // ✅ OPTIMIZATION: Memoize model icon detection
    const getModelIcon = useCallback((model: string): string => {
        if (model.includes('animatediff') || model.includes('animate')) return '🎬';
        if (model.includes('svd') || model.includes('video')) return '🎥';
        if (model.includes('realistic') || model.includes('vision')) return '📸';
        if (model.includes('dream') || model.includes('art')) return '🎨';
        return '📦';
    }, []);
    
    // Detect WAN version from model name
    const detectWANVersion = useCallback((modelName: string): { version: string; features: string[]; color: string } | null => {
        const modelLower = modelName.toLowerCase();
        
        // WAN 2.5 detection
        if (modelLower.includes('wan2.5') || modelLower.includes('wan25') || 
            modelLower.includes('wan_2.5') || modelLower.includes('v2.5')) {
            return {
                version: '2.5',
                features: ['200 frames', 'Enhanced LoRAs', 'Superior quality'],
                color: '#10b981'  // Green
            };
        }
        
        // WAN 2.2 detection
        if (modelLower.includes('wan2.2') || modelLower.includes('wan22') || 
            modelLower.includes('wan_2.2') || modelLower.includes('v2.2') ||
            modelLower.includes('animate') || modelLower.includes('remix')) {
            return {
                version: '2.2',
                features: ['161 frames', '4-step LoRAs', 'CFG 1.0 optimal'],
                color: '#3b82f6'  // Blue
            };
        }
        
        // WAN 2.1 detection
        if (modelLower.includes('wan2.1') || modelLower.includes('wan21') || 
            modelLower.includes('wan_2.1') || modelLower.includes('v2.1')) {
            return {
                version: '2.1',
                features: ['129 frames', 'Legacy', 'CFG 3.5 optimal'],
                color: '#6b7280'  // Gray
            };
        }
        
        return null;
    }, []);

    // Get WAN version info for current model
    const wanVersionInfo = useMemo(() => {
        if (!parameters.model) return null;
        return detectWANVersion(parameters.model);
    }, [parameters.model, detectWANVersion]);

    // Check if current model is WAN
    const isWAN = useMemo(() => {
        if (!parameters.model) return false;
        const modelLower = parameters.model.toLowerCase();
        return modelLower.includes('wan2') || modelLower.includes('wan_');
    }, [parameters.model]);

    // Format time in human-readable format
    const formatTime = useCallback((seconds: number): string => {
        if (seconds < 60) {
            return `${seconds}s`;
        }
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins}m ${secs}s`;
    }, []);

    return (
        <>
            <style>{`
                @keyframes progress-animation {
                    0% { background-position: 0% 0%; }
                    100% { background-position: 200% 0%; }
                }
            `}</style>
            <div style={{ maxWidth: '800px', margin: '0 auto', padding: '20px' }}>
                <h2>🎬 Text-to-Video Generation</h2>
            
            {/* Model Status Banner */}
            {models.length > 0 && parameters.model && (
                <div style={{
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    color: 'white',
                    padding: '12px 16px',
                    borderRadius: '8px',
                    marginBottom: '20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
                }}>
                    <div>
                        <div style={{ fontSize: '12px', opacity: 0.9, marginBottom: '4px' }}>
                            Currently Using:
                        </div>
                        <div style={{ fontSize: '16px', fontWeight: 'bold' }}>
                            {getModelIcon(parameters.model)} {parameters.model}
                        </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '11px', opacity: 0.8 }}>Available Models</div>
                        <div style={{ fontSize: '20px', fontWeight: 'bold' }}>{models.length}</div>
                    </div>
                </div>
            )}
            
            {error && (
                <div style={{ 
                    background: '#ffebee', 
                    color: '#c62828', 
                    padding: '10px', 
                    borderRadius: '4px', 
                    marginBottom: '20px' 
                }}>
                    {error}
                </div>
            )}

            <form onSubmit={handleSubmit} style={{ display: 'grid', gap: '15px' }}>
                {/* Generation Mode Selector */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #667eea',
                    color: 'white'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: 'white' }}>🎯 Generation Mode</h3>
                    <div style={{ display: 'flex', gap: '20px' }}>
                        <label style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            cursor: 'pointer',
                            padding: '12px 20px',
                            background: generationMode === 'simple' ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.1)',
                            borderRadius: '8px',
                            flex: 1,
                            border: generationMode === 'simple' ? '2px solid white' : '2px solid transparent'
                        }}>
                            <input
                                type="radio"
                                name="generationMode"
                                value="simple"
                                checked={generationMode === 'simple'}
                                onChange={(e) => setGenerationMode(e.target.value as 'simple' | 'dynamic')}
                                style={{ marginRight: '10px', width: '20px', height: '20px', cursor: 'pointer' }}
                            />
                            <div>
                                <div style={{ fontWeight: 'bold', fontSize: '16px' }}>Simple Mode</div>
                                <div style={{ fontSize: '12px', opacity: 0.9 }}>Single prompt, set duration manually</div>
                            </div>
                        </label>
                        <label style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            cursor: 'pointer',
                            padding: '12px 20px',
                            background: generationMode === 'dynamic' ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.1)',
                            borderRadius: '8px',
                            flex: 1,
                            border: generationMode === 'dynamic' ? '2px solid white' : '2px solid transparent'
                        }}>
                            <input
                                type="radio"
                                name="generationMode"
                                value="dynamic"
                                checked={generationMode === 'dynamic'}
                                onChange={(e) => setGenerationMode(e.target.value as 'simple' | 'dynamic')}
                                style={{ marginRight: '10px', width: '20px', height: '20px', cursor: 'pointer' }}
                            />
                            <div>
                                <div style={{ fontWeight: 'bold', fontSize: '16px' }}>Dynamic Narrative</div>
                                <div style={{ fontSize: '12px', opacity: 0.9 }}>Timeline-based scenes, duration auto-calculated</div>
                            </div>
                        </label>
                    </div>
                </div>

                {/* Dynamic Narrative Section (Timeline-Based) */}
                {generationMode === 'dynamic' && (
                    <div style={{ 
                        background: 'linear-gradient(135deg, #f3e5f5 0%, #e1bee7 100%)',
                        padding: '20px',
                        borderRadius: '12px',
                        marginBottom: '20px',
                        border: '2px solid #8e24aa'
                    }}>
                        <div style={{ marginBottom: '15px' }}>
                            <h3 style={{ margin: 0, color: '#333', marginBottom: '10px' }}>
                                🎬 Dynamic Narrative Timeline
                            </h3>
                            <div style={{ 
                                padding: '12px', 
                                background: '#f3e5f5', 
                                borderRadius: '6px', 
                                marginBottom: '15px',
                                fontSize: '13px',
                                color: '#6a1b9a'
                            }}>
                                <strong>📖 How it works:</strong> Each keyframe marks when a NEW scene <strong>begins</strong>. The model smoothly transitions between scenes.<br/>
                                <strong>Example:</strong> 0s: "sunrise over ocean" → 5s: "waves crashing" → 10s: "seagulls flying" = 10-second video with 3 scenes
                            </div>
                        </div>

                        {/* Global Style Prompts */}
                        <div style={{ marginBottom: '15px' }}>
                            <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                ✨ Pre-text (Global Style)
                            </label>
                            <input
                                type="text"
                                value={pretextPrompt}
                                onChange={(e) => setPretextPrompt(e.target.value)}
                                placeholder="e.g., masterpiece, best quality, cinematic lighting"
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    border: '1px solid #8e24aa',
                                    borderRadius: '4px'
                                }}
                            />
                            <div style={{ fontSize: '11px', color: '#555', marginTop: '4px' }}>
                                Applied to every scene for consistent quality
                            </div>
                        </div>

                        <div style={{ marginBottom: '15px' }}>
                            <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                🚫 Post-text (Global Negative)
                            </label>
                            <input
                                type="text"
                                value={posttextPrompt}
                                onChange={(e) => setPosttextPrompt(e.target.value)}
                                placeholder="e.g., blurry, low quality, artifacts"
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    border: '1px solid #8e24aa',
                                    borderRadius: '4px'
                                }}
                            />
                            <div style={{ fontSize: '11px', color: '#555', marginTop: '4px' }}>
                                What to avoid in all scenes
                            </div>
                        </div>

                        {/* Scene Keyframes */}
                        <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                <div>
                                    <label style={{ fontWeight: 'bold', display: 'block' }}>
                                        🎞️ Scene Keyframes ({promptKeyframes.length} scenes)
                                    </label>
                                    <div style={{ fontSize: '11px', color: '#6a1b9a', marginTop: '2px' }}>
                                        Each keyframe = when that scene <strong>starts</strong>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const lastTime = promptKeyframes.length > 0 
                                            ? Math.max(...promptKeyframes.map(kf => kf.time)) + 5 
                                            : 0;
                                        setPromptKeyframes([...promptKeyframes, { time: lastTime, prompt: '' }]);
                                    }}
                                    style={{
                                        padding: '6px 12px',
                                        background: '#8e24aa',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '4px',
                                        cursor: 'pointer',
                                        fontSize: '12px',
                                        fontWeight: 'bold'
                                    }}
                                >
                                    + Add Scene
                                </button>
                            </div>

                            {promptKeyframes.length < 2 && (
                                <div style={{
                                    padding: '10px',
                                    background: '#ffebee',
                                    borderRadius: '6px',
                                    marginBottom: '10px',
                                    fontSize: '12px',
                                    color: '#c62828'
                                }}>
                                    ⚠️ Need at least 2 keyframes (beginning + ending scene)
                                </div>
                            )}

                            {promptKeyframes.map((kf, index) => {
                                // Calculate scene duration from difference to next keyframe OR from remaining video time
                                const nextTime = index < promptKeyframes.length - 1 ? promptKeyframes[index + 1].time : null;
                                const totalVideoDuration = parameters.frames / parameters.fps;
                                const sceneDuration = nextTime ? nextTime - kf.time : totalVideoDuration - kf.time;
                                
                                return (
                                <div key={index} style={{ 
                                    display: 'grid', 
                                    gridTemplateColumns: '140px 1fr auto', 
                                    gap: '10px', 
                                    marginBottom: '10px',
                                    padding: '12px',
                                    background: 'white',
                                    borderRadius: '6px',
                                    border: '2px solid #ce93d8',
                                    position: 'relative'
                                }}>
                                    <div style={{
                                        position: 'absolute',
                                        top: '-10px',
                                        left: '12px',
                                        background: '#8e24aa',
                                        color: 'white',
                                        padding: '2px 8px',
                                        borderRadius: '10px',
                                        fontSize: '10px',
                                        fontWeight: 'bold'
                                    }}>
                                        Scene {index + 1}
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '11px', marginBottom: '4px', fontWeight: 'bold' }}>
                                            ⏱️ Duration (seconds)
                                        </label>
                                        <input
                                            type="number"
                                            value={Math.max(0.5, sceneDuration).toFixed(1)}
                                            onChange={(e) => {
                                                const newDuration = Math.max(0.5, Number(e.target.value));
                                                const newKeyframes = [...promptKeyframes];
                                                
                                                if (index < promptKeyframes.length - 1) {
                                                    // For non-final scenes: update next keyframe's start time
                                                    newKeyframes[index + 1].time = kf.time + newDuration;
                                                    
                                                    // Cascade: adjust all subsequent keyframes
                                                    for (let i = index + 2; i < newKeyframes.length; i++) {
                                                        const prevDuration = newKeyframes[i].time - newKeyframes[i - 1].time;
                                                        newKeyframes[i].time = newKeyframes[i - 1].time + prevDuration;
                                                    }
                                                    setPromptKeyframes(newKeyframes);
                                                } else {
                                                    // For final scene: adjust total video duration
                                                    const newTotalDuration = kf.time + newDuration;
                                                    const newTotalFrames = Math.round(newTotalDuration * parameters.fps);
                                                    setParameters({ ...parameters, frames: newTotalFrames });
                                                    // No need to update keyframes array for final scene duration
                                                }
                                            }}
                                            min={0.5}
                                            step={0.5}
                                            style={{
                                                width: '100%',
                                                padding: '8px',
                                                border: '2px solid #8e24aa',
                                                borderRadius: '4px',
                                                fontWeight: 'bold',
                                                fontSize: '16px',
                                                textAlign: 'center',
                                                background: 'white'
                                            }}
                                        />
                                        <div style={{ fontSize: '10px', color: '#666', marginTop: '4px', textAlign: 'center' }}>
                                            Starts: {kf.time.toFixed(1)}s<br/>
                                            Ends: {(kf.time + Math.max(0.5, sceneDuration)).toFixed(1)}s
                                            {index === promptKeyframes.length - 1 && (
                                                <span style={{ display: 'block', color: '#8e24aa', fontWeight: 'bold', marginTop: '2px' }}>
                                                    (Final scene)
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '11px', marginBottom: '4px', fontWeight: 'bold' }}>
                                            🎨 What happens in this scene
                                        </label>
                                        <input
                                            type="text"
                                            value={kf.prompt}
                                            onChange={(e) => {
                                                const newKeyframes = [...promptKeyframes];
                                                newKeyframes[index].prompt = e.target.value;
                                                setPromptKeyframes(newKeyframes);
                                            }}
                                            placeholder={`Scene ${index + 1} description...`}
                                            style={{
                                                width: '100%',
                                                padding: '8px',
                                                border: '1px solid #ce93d8',
                                                borderRadius: '4px'
                                            }}
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setPromptKeyframes(promptKeyframes.filter((_, i) => i !== index))}
                                        disabled={promptKeyframes.length <= 2}
                                        style={{
                                            alignSelf: 'center',
                                            padding: '6px 12px',
                                            background: promptKeyframes.length <= 2 ? '#ccc' : '#d32f2f',
                                            color: 'white',
                                            border: 'none',
                                            borderRadius: '4px',
                                            cursor: promptKeyframes.length <= 2 ? 'not-allowed' : 'pointer',
                                            fontSize: '12px'
                                        }}
                                        title={promptKeyframes.length <= 2 ? 'Minimum 2 scenes required' : 'Delete scene'}
                                    >
                                        🗑️
                                    </button>
                                </div>
                            )})}
                            
                            {/* Auto-calculated total duration display */}
                            {promptKeyframes.length >= 2 && (
                                <div style={{
                                    marginTop: '15px',
                                    padding: '12px',
                                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                                    borderRadius: '8px',
                                    color: 'white',
                                    fontWeight: 'bold',
                                    textAlign: 'center'
                                }}>
                                    📹 Total Video Duration: {(parameters.frames / parameters.fps).toFixed(1)} seconds ({parameters.frames} frames @ {parameters.fps} FPS)
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Prompt (Simple Mode) */}
                {generationMode === 'simple' && (
                    <div>
                        <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                            Prompt *
                        </label>
                        <textarea
                            name="prompt"
                            value={parameters.prompt}
                            onChange={handleChange}
                            placeholder="Describe the video you want to generate..."
                            style={{
                                width: '100%',
                                minHeight: '80px',
                                padding: '8px',
                                border: '1px solid #ccc',
                                borderRadius: '4px',
                                resize: 'vertical'
                            }}
                        />
                    </div>
                )}

                {/* Negative Prompt */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        Negative Prompt
                    </label>
                    <textarea
                        name="negative_prompt"
                        value={parameters.negative_prompt}
                        onChange={handleChange}
                        placeholder="What to avoid in the video..."
                        style={{
                            width: '100%',
                            minHeight: '60px',
                            padding: '8px',
                            border: '1px solid #ccc',
                            borderRadius: '4px',
                            resize: 'vertical'
                        }}
                    />
                </div>

                {/* Model Selection Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #667eea'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: '#333' }}>🎬 Model Configuration</h3>
                    
                    <div>
                        <label style={{ 
                            display: 'block', 
                            marginBottom: '8px', 
                            fontWeight: 'bold',
                            fontSize: '15px',
                            color: '#333'
                        }}>
                            📦 Video Generation Model {models.length > 0 && <span style={{ 
                                color: '#666', 
                                fontWeight: 'normal',
                                fontSize: '12px'
                            }}>({models.length} available)</span>}
                        </label>
                        <select
                            name="model"
                            value={parameters.model}
                            onChange={handleChange}
                            style={{
                                width: '100%',
                                padding: '12px',
                                border: '3px solid #4CAF50',
                                borderRadius: '8px',
                                fontSize: '15px',
                                backgroundColor: 'white',
                                cursor: 'pointer',
                                transition: 'all 0.2s',
                                fontWeight: 'bold'
                            }}
                            disabled={models.length === 0}
                        >
                            {models.length === 0 ? (
                                <option value="">Loading models...</option>
                            ) : (
                                <>
                                    {models.map(model => (
                                        <option key={model} value={model}>
                                            {getModelIcon(model)} {model}
                                        </option>
                                    ))}
                                </>
                            )}
                        </select>
                        {models.length === 0 && (
                            <div style={{ 
                                color: '#ff9800', 
                                fontSize: '12px', 
                                marginTop: '6px',
                                fontWeight: 'bold'
                            }}>
                                ⚠️ Make sure ComfyUI is running and models are installed
                            </div>
                        )}
                        <div style={{ 
                            marginTop: '8px',
                            padding: '10px',
                            backgroundColor: '#e8f5e9',
                            borderRadius: '6px',
                            fontSize: '12px',
                            color: '#2e7d32'
                        }}>
                            💡 <strong>Model Types:</strong> HunyuanVideo (13B), WAN 2.1/2.2 (14B), AnimateDiff, Stable Video Diffusion
                        </div>
                        
                        {/* WAN Version Detection Badge */}
                        {wanVersionInfo && (
                            <div style={{ 
                                marginTop: '12px',
                                padding: '12px',
                                backgroundColor: wanVersionInfo.color,
                                borderRadius: '8px',
                                border: '2px solid rgba(255,255,255,0.3)',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
                            }}>
                                <div style={{ 
                                    fontSize: '14px',
                                    fontWeight: 'bold',
                                    color: 'white',
                                    marginBottom: '6px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px'
                                }}>
                                    <span style={{ fontSize: '18px' }}>🎯</span>
                                    WAN {wanVersionInfo.version} Detected
                                </div>
                                <div style={{ 
                                    fontSize: '12px',
                                    color: 'rgba(255,255,255,0.95)',
                                    lineHeight: '1.5'
                                }}>
                                    {wanVersionInfo.features.map((feature, idx) => (
                                        <span key={idx}>
                                            {idx > 0 && ' • '}
                                            {feature}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
                        
                        {/* WAN Two-Stage: Low Noise Model Selection (only show if high noise model selected) */}
                        {parameters.model && parameters.model.toLowerCase().includes('high') && parameters.model.toLowerCase().includes('wan') && (
                            <div style={{ marginTop: '15px' }}>
                                <label style={{ 
                                    display: 'block', 
                                    marginBottom: '8px', 
                                    fontWeight: 'bold',
                                    fontSize: '14px',
                                    color: '#333'
                                }}>
                                    🔄 Low Noise Model (Stage 2) <span style={{ 
                                        color: '#666', 
                                        fontWeight: 'normal',
                                        fontSize: '12px'
                                    }}>(optional - auto-detected if not set)</span>
                                </label>
                                <select
                                    name="wan_low_noise_model"
                                    value={parameters.wan_low_noise_model || ''}
                                    onChange={handleChange}
                                    style={{
                                        width: '100%',
                                        padding: '10px',
                                        border: '2px solid #9333ea',
                                        borderRadius: '6px',
                                        fontSize: '14px',
                                        backgroundColor: 'white',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <option value="">Auto-detect (recommended)</option>
                                    {models.filter(m => m.toLowerCase().includes('low') && m.toLowerCase().includes('wan')).map(model => (
                                        <option key={model} value={model}>
                                            {model}
                                        </option>
                                    ))}
                                </select>
                                <div style={{ 
                                    marginTop: '6px',
                                    padding: '8px',
                                    backgroundColor: '#f3e8ff',
                                    borderRadius: '4px',
                                    fontSize: '11px',
                                    color: '#6b21a8'
                                }}>
                                    💡 When using a high noise model, you can manually select the corresponding low noise model for Stage 2, or leave it as auto-detect.
                                </div>
                            </div>
                        )}

                        {/* I2V Model Selection (for sequential processing continuation chunks) */}
                        <div style={{ marginTop: '15px' }}>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                🎬 I2V Model (Sequential Processing) <span style={{ 
                                    color: '#666', 
                                    fontWeight: 'normal',
                                    fontSize: '12px'
                                }}>(optional - uses main model if not set)</span>
                            </label>
                            <select
                                name="i2v_model"
                                value={parameters.i2v_model || ''}
                                onChange={handleChange}
                                style={{
                                    width: '100%',
                                    padding: '10px',
                                    border: '2px solid #6366f1',
                                    borderRadius: '6px',
                                    fontSize: '14px',
                                    backgroundColor: 'white',
                                    cursor: 'pointer'
                                }}
                            >
                                <option value="">Use main model (default)</option>
                                {i2vModels.length > 0 ? (
                                    i2vModels.map(model => (
                                        <option key={model} value={model}>
                                            {model}
                                        </option>
                                    ))
                                ) : (
                                    models.map(model => (
                                        <option key={model} value={model}>
                                            {model}
                                        </option>
                                    ))
                                )}
                            </select>
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#eff6ff',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#1e40af'
                            }}>
                                💡 <strong>T2V → I2V Strategy:</strong> For long videos, first chunk uses main model (T2V). Continuation chunks use this I2V model with last frame conditioning. This prevents VAE degradation.
                            </div>
                        </div>

                        {/* WAN LoRA Selection - Multiple LoRAs for High and Low Noise */}
                        {isWAN && (
                            <div style={{ gridColumn: '1 / -1', marginTop: '10px' }}>
                                <div style={{
                                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                                    padding: '15px',
                                    borderRadius: '8px',
                                    border: '2px solid #5a67d8'
                                }}>
                                    <h4 style={{ margin: '0 0 12px 0', color: 'white', fontSize: '14px' }}>
                                        ⚡ LoRA Selection (Optional Acceleration)
                                    </h4>

                                    {/* High Noise LoRAs */}
                                    <div style={{ marginBottom: '15px' }}>
                                        <label style={{ 
                                            display: 'block',
                                            marginBottom: '8px',
                                            fontWeight: 'bold',
                                            fontSize: '13px',
                                            color: 'white'
                                        }}>
                                            🎯 High Noise Stage LoRAs
                                        </label>
                                        {selectedHighNoiseLoras.map((lora, index) => (
                                            <div key={index} style={{ display: 'flex', gap: '10px', marginBottom: '8px', alignItems: 'center' }}>
                                                <select
                                                    value={lora.name}
                                                    onChange={(e) => {
                                                        const newLoras = [...selectedHighNoiseLoras];
                                                        newLoras[index].name = e.target.value;
                                                        setSelectedHighNoiseLoras(newLoras);
                                                    }}
                                                    style={{
                                                        flex: 1,
                                                        padding: '8px',
                                                        borderRadius: '6px',
                                                        border: '2px solid #a78bfa',
                                                        fontSize: '12px'
                                                    }}
                                                >
                                                    <option value="">Select LoRA...</option>
                                                    {loraModels.filter(l => l.toLowerCase().includes('high')).map(loraName => (
                                                        <option key={loraName} value={loraName}>{loraName}</option>
                                                    ))}
                                                </select>
                                                <input
                                                    type="number"
                                                    value={lora.strength}
                                                    onChange={(e) => {
                                                        const newLoras = [...selectedHighNoiseLoras];
                                                        newLoras[index].strength = parseFloat(e.target.value);
                                                        setSelectedHighNoiseLoras(newLoras);
                                                    }}
                                                    min="0"
                                                    max="2"
                                                    step="0.1"
                                                    style={{
                                                        width: '70px',
                                                        padding: '8px',
                                                        borderRadius: '6px',
                                                        border: '2px solid #a78bfa',
                                                        fontSize: '12px'
                                                    }}
                                                    placeholder="Strength"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const newLoras = selectedHighNoiseLoras.filter((_, i) => i !== index);
                                                        setSelectedHighNoiseLoras(newLoras);
                                                    }}
                                                    style={{
                                                        padding: '8px 12px',
                                                        background: '#ef4444',
                                                        color: 'white',
                                                        border: 'none',
                                                        borderRadius: '6px',
                                                        cursor: 'pointer',
                                                        fontSize: '12px'
                                                    }}
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedHighNoiseLoras([...selectedHighNoiseLoras, {name: '', strength: 1.0}])}
                                            style={{
                                                padding: '8px 16px',
                                                background: '#10b981',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                fontSize: '12px',
                                                fontWeight: 'bold'
                                            }}
                                        >
                                            + Add High Noise LoRA
                                        </button>
                                    </div>

                                    {/* Low Noise LoRAs */}
                                    <div>
                                        <label style={{ 
                                            display: 'block',
                                            marginBottom: '8px',
                                            fontWeight: 'bold',
                                            fontSize: '13px',
                                            color: 'white'
                                        }}>
                                            🎯 Low Noise Stage LoRAs
                                        </label>
                                        {selectedLowNoiseLoras.map((lora, index) => (
                                            <div key={index} style={{ display: 'flex', gap: '10px', marginBottom: '8px', alignItems: 'center' }}>
                                                <select
                                                    value={lora.name}
                                                    onChange={(e) => {
                                                        const newLoras = [...selectedLowNoiseLoras];
                                                        newLoras[index].name = e.target.value;
                                                        setSelectedLowNoiseLoras(newLoras);
                                                    }}
                                                    style={{
                                                        flex: 1,
                                                        padding: '8px',
                                                        borderRadius: '6px',
                                                        border: '2px solid #a78bfa',
                                                        fontSize: '12px'
                                                    }}
                                                >
                                                    <option value="">Select LoRA...</option>
                                                    {loraModels.filter(l => l.toLowerCase().includes('low')).map(loraName => (
                                                        <option key={loraName} value={loraName}>{loraName}</option>
                                                    ))}
                                                </select>
                                                <input
                                                    type="number"
                                                    value={lora.strength}
                                                    onChange={(e) => {
                                                        const newLoras = [...selectedLowNoiseLoras];
                                                        newLoras[index].strength = parseFloat(e.target.value);
                                                        setSelectedLowNoiseLoras(newLoras);
                                                    }}
                                                    min="0"
                                                    max="2"
                                                    step="0.1"
                                                    style={{
                                                        width: '70px',
                                                        padding: '8px',
                                                        borderRadius: '6px',
                                                        border: '2px solid #a78bfa',
                                                        fontSize: '12px'
                                                    }}
                                                    placeholder="Strength"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const newLoras = selectedLowNoiseLoras.filter((_, i) => i !== index);
                                                        setSelectedLowNoiseLoras(newLoras);
                                                    }}
                                                    style={{
                                                        padding: '8px 12px',
                                                        background: '#ef4444',
                                                        color: 'white',
                                                        border: 'none',
                                                        borderRadius: '6px',
                                                        cursor: 'pointer',
                                                        fontSize: '12px'
                                                    }}
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedLowNoiseLoras([...selectedLowNoiseLoras, {name: '', strength: 1.0}])}
                                            style={{
                                                padding: '8px 16px',
                                                background: '#10b981',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                fontSize: '12px',
                                                fontWeight: 'bold'
                                            }}
                                        >
                                            + Add Low Noise LoRA
                                        </button>
                                    </div>

                                    <div style={{ 
                                        marginTop: '10px',
                                        padding: '8px',
                                        backgroundColor: 'rgba(255,255,255,0.2)',
                                        borderRadius: '4px',
                                        fontSize: '11px',
                                        color: 'white'
                                    }}>
                                        💡 LoRAs can accelerate generation (4-step mode) or add custom styles. Default WAN LoRAs are automatically applied if none selected.
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* ========================================
                    INFINITE VIDEO FEATURES
                    ======================================== */}
                
                {/* Frame Interpolation Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #e0f2f1 0%, #b2dfdb 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #00897b'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '15px' }}>
                        <h3 style={{ margin: 0, color: '#333' }}>
                            🎬 Frame Interpolation (Smooth Motion)
                        </h3>
                        <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={enableInterpolation}
                                onChange={(e) => setEnableInterpolation(e.target.checked)}
                                style={{ marginRight: '8px', width: '20px', height: '20px', cursor: 'pointer' }}
                            />
                            <span style={{ fontWeight: 'bold' }}>Enable</span>
                        </label>
                    </div>
                    
                    {enableInterpolation && (
                        <div>
                            <div style={{ 
                                padding: '12px', 
                                background: '#e8f5e9', 
                                borderRadius: '6px', 
                                marginBottom: '15px',
                                fontSize: '13px',
                                color: '#2e7d32'
                            }}>
                                <strong>📈 Frame Rate Multiplier:</strong> {parameters.fps} FPS → {parameters.fps * interpolationMultiplier} FPS<br/>
                                <strong>📊 Frame Count:</strong> {parameters.frames} frames → {parameters.frames * interpolationMultiplier} frames<br/>
                                <strong>⏱️ Duration:</strong> Unchanged ({duration}s), but {interpolationMultiplier}x smoother!
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '15px' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                        Method
                                    </label>
                                    <select
                                        value={interpolationMethod}
                                        onChange={(e) => setInterpolationMethod(e.target.value as any)}
                                        style={{
                                            width: '100%',
                                            padding: '8px',
                                            border: '1px solid #00897b',
                                            borderRadius: '4px',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        <option value="rife">RIFE (Fast, General)</option>
                                        <option value="film">FILM (Large Motion)</option>
                                        <option value="gmfss_fortuna">GMFSS (Anime)</option>
                                        <option value="stmfnet">STMFNet (Highest Quality)</option>
                                    </select>
                                    <div style={{ fontSize: '11px', color: '#555', marginTop: '4px' }}>
                                        {interpolationMethod === 'rife' && '⚡ Fast & versatile'}
                                        {interpolationMethod === 'film' && '🎯 Best for fast motion'}
                                        {interpolationMethod === 'gmfss_fortuna' && '🎨 Optimized for anime'}
                                        {interpolationMethod === 'stmfnet' && '🌟 Highest quality (slower)'}
                                    </div>
                                </div>

                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                        Multiplier
                                    </label>
                                    <select
                                        value={interpolationMultiplier}
                                        onChange={(e) => setInterpolationMultiplier(Number(e.target.value) as any)}
                                        style={{
                                            width: '100%',
                                            padding: '8px',
                                            border: '1px solid #00897b',
                                            borderRadius: '4px',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        <option value={2}>2x (Double)</option>
                                        <option value={4}>4x (Quadruple)</option>
                                        <option value={8}>8x (8x Smoother)</option>
                                    </select>
                                </div>

                                {interpolationMethod === 'rife' && (
                                    <div>
                                        <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                            Fast Mode
                                        </label>
                                        <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer', padding: '8px' }}>
                                            <input
                                                type="checkbox"
                                                checked={interpolationFastMode}
                                                onChange={(e) => setInterpolationFastMode(e.target.checked)}
                                                style={{ marginRight: '8px', cursor: 'pointer' }}
                                            />
                                            <span>Trade quality for speed</span>
                                        </label>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* REMOVED: Duplicate Prompt Scheduling Section - Now in Dynamic Narrative Timeline above */}
                {false && isWAN && (
                    <div style={{ 
                        background: 'linear-gradient(135deg, #f3e5f5 0%, #e1bee7 100%)',
                        padding: '20px',
                        borderRadius: '12px',
                        marginBottom: '20px',
                        border: '2px solid #8e24aa'
                    }}>
                        <div style={{ marginBottom: '15px' }}>
                            <h3 style={{ margin: 0, color: '#333', marginBottom: '10px' }}>
                                📝 Dynamic Narrative (Timeline-Based)
                            </h3>
                        </div>
                        
                        {generationMode === 'dynamic' && (
                            <div>
                                <div style={{ 
                                    padding: '12px', 
                                    background: '#f3e5f5', 
                                    borderRadius: '6px', 
                                    marginBottom: '15px',
                                    fontSize: '13px',
                                    color: '#6a1b9a'
                                }}>
                                    <strong>🎭 Dynamic Narrative:</strong> Define different prompts at specific frames to create evolving scenes.<br/>
                                    <strong>Example:</strong> Frame 0: "sunny forest" → Frame 60: "dark city" = smooth transition!
                                </div>

                                {/* Global Style Prompts */}
                                <div style={{ marginBottom: '15px' }}>
                                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                        Pre-text (Global Style)
                                    </label>
                                    <input
                                        type="text"
                                        value={pretextPrompt}
                                        onChange={(e) => setPretextPrompt(e.target.value)}
                                        placeholder="e.g., masterpiece, best quality, cinematic lighting"
                                        style={{
                                            width: '100%',
                                            padding: '8px',
                                            border: '1px solid #8e24aa',
                                            borderRadius: '4px'
                                        }}
                                    />
                                    <div style={{ fontSize: '11px', color: '#555', marginTop: '4px' }}>
                                        Added to the beginning of every keyframe prompt
                                    </div>
                                </div>

                                <div style={{ marginBottom: '15px' }}>
                                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                        Post-text (Negative Elements)
                                    </label>
                                    <input
                                        type="text"
                                        value={posttextPrompt}
                                        onChange={(e) => setPosttextPrompt(e.target.value)}
                                        placeholder="e.g., blurry, low quality"
                                        style={{
                                            width: '100%',
                                            padding: '8px',
                                            border: '1px solid #8e24aa',
                                            borderRadius: '4px'
                                        }}
                                    />
                                    <div style={{ fontSize: '11px', color: '#555', marginTop: '4px' }}>
                                        Added to the end of every keyframe prompt
                                    </div>
                                </div>

                                {/* Keyframes List */}
                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                        <label style={{ fontWeight: 'bold' }}>
                                            Scene Keyframes ({promptKeyframes.length})
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const lastTime = promptKeyframes.length > 0 
                                                    ? Math.max(...promptKeyframes.map(kf => kf.time)) + 5 
                                                    : 0;
                                                setPromptKeyframes([...promptKeyframes, { time: lastTime, prompt: '' }]);
                                            }}
                                            style={{
                                                padding: '6px 12px',
                                                background: '#8e24aa',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '4px',
                                                cursor: 'pointer',
                                                fontSize: '12px'
                                            }}
                                        >
                                            + Add Scene
                                        </button>
                                    </div>

                                    {promptKeyframes.map((kf, index) => (
                                        <div key={index} style={{ 
                                            display: 'grid', 
                                            gridTemplateColumns: '120px 1fr auto', 
                                            gap: '10px', 
                                            marginBottom: '10px',
                                            padding: '10px',
                                            background: 'white',
                                            borderRadius: '6px',
                                            border: '1px solid #ce93d8'
                                        }}>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '11px', marginBottom: '4px' }}>
                                                    Time (seconds)
                                                </label>
                                                <input
                                                    type="number"
                                                    value={kf.time}
                                                    onChange={(e) => {
                                                        const newKeyframes = [...promptKeyframes];
                                                        newKeyframes[index].time = Number(e.target.value);
                                                        setPromptKeyframes(newKeyframes);
                                                    }}
                                                    min={0}
                                                    step={0.5}
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px',
                                                        border: '1px solid #ce93d8',
                                                        borderRadius: '4px'
                                                    }}
                                                />
                                                <div style={{ fontSize: '10px', color: '#666', marginTop: '2px' }}>
                                                    Frame: {Math.round(kf.time * parameters.fps)}
                                                </div>
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '11px', marginBottom: '4px' }}>Prompt</label>
                                                <input
                                                    type="text"
                                                    value={kf.prompt}
                                                    onChange={(e) => {
                                                        const newKeyframes = [...promptKeyframes];
                                                        newKeyframes[index].prompt = e.target.value;
                                                        setPromptKeyframes(newKeyframes);
                                                    }}
                                                    placeholder="Scene description at this frame..."
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px',
                                                        border: '1px solid #ce93d8',
                                                        borderRadius: '4px'
                                                    }}
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setPromptKeyframes(promptKeyframes.filter((_, i) => i !== index))}
                                                style={{
                                                    padding: '6px 12px',
                                                    background: '#e57373',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '4px',
                                                    cursor: 'pointer',
                                                    fontSize: '12px',
                                                    alignSelf: 'end'
                                                }}
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    ))}

                                    {promptKeyframes.length === 0 && (
                                        <div style={{ 
                                            padding: '20px', 
                                            textAlign: 'center', 
                                            color: '#999',
                                            background: '#fafafa',
                                            borderRadius: '6px',
                                            border: '2px dashed #ddd'
                                        }}>
                                            Click "+ Add Keyframe" to create your first keyframe
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Sampling Configuration Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #ffecd2 0%, #fcb69f 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #ff6b6b'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: '#333' }}>⚙️ Sampling Configuration</h3>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                📅 Scheduler (Noise Schedule)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    Controls how noise is removed step-by-step
                                </div>
                            </label>
                            <select
                                name="scheduler"
                                value={parameters.scheduler}
                                onChange={handleChange}
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #2196F3',
                                    borderRadius: '8px',
                                    fontSize: '14px',
                                    backgroundColor: 'white',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s',
                                    fontWeight: '600'
                                }}
                            >
                                {schedulers.map(scheduler => {
                                    const schedulerDescriptions: Record<string, string> = {
                                        'simple': 'Simple (Flow Matching - HunyuanVideo/WAN)',
                                        'normal': 'Normal (Traditional Diffusion)',
                                        'karras': 'Karras (SD1.5/SDXL - Enhanced)',
                                        'exponential': 'Exponential (Fast, experimental)',
                                        'sgm_uniform': 'SGM Uniform (Stability AI)',
                                        'ddim_uniform': 'DDIM Uniform (Classic)'
                                    };
                                    return (
                                        <option key={scheduler} value={scheduler}>
                                            {schedulerDescriptions[scheduler] || scheduler}
                                        </option>
                                    );
                                })}
                            </select>
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: parameters.scheduler === 'simple' ? '#e3f2fd' : '#fff3e0',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: parameters.scheduler === 'simple' ? '#1565c0' : '#e65100'
                            }}>
                                {parameters.scheduler === 'simple' ? (
                                    <>✅ <strong>Flow Matching:</strong> Required for HunyuanVideo and WAN models</>
                                ) : (
                                    <>⚠️ <strong>Diffusion:</strong> Use with AnimateDiff/SVD models</>
                                )}
                            </div>
                        </div>

                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                🎲 Sampler (Algorithm)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    Denoising algorithm for image generation
                                </div>
                                {recommendedSampler && (
                                    <span style={{ 
                                        fontSize: '11px', 
                                        color: '#FF9800', 
                                        marginLeft: '8px',
                                        fontWeight: 'bold'
                                    }} title={recommendedSampler.reason}>
                                        ⭐ Recommended: {recommendedSampler.sampler}
                                    </span>
                                )}
                            </label>
                            <select
                                name="sampler_name"
                                value={parameters.sampler_name || ''}
                                onChange={handleChange}
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: parameters.sampler_name === recommendedSampler?.sampler 
                                        ? '3px solid #FF9800' 
                                        : '3px solid #2196F3',
                                    borderRadius: '8px',
                                    fontSize: '14px',
                                    backgroundColor: parameters.sampler_name === recommendedSampler?.sampler 
                                        ? '#FFF8E1' 
                                        : 'white',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s',
                                    fontWeight: parameters.sampler_name === recommendedSampler?.sampler 
                                        ? 'bold' 
                                        : '600'
                                }}
                            >
                                {samplers.map(sampler => {
                                    const samplerDescriptions: Record<string, string> = {
                                        'euler': 'Euler (Simple, fast)',
                                        'euler_ancestral': 'Euler Ancestral (Stochastic)',
                                        'heun': 'Heun (2nd order, precise)',
                                        'dpm_2': 'DPM2 (Fast, quality)',
                                        'dpm_2_ancestral': 'DPM2 Ancestral (Varied)',
                                        'lms': 'LMS (Linear Multi-Step)',
                                        'dpm_fast': 'DPM Fast (Speed)',
                                        'dpm_adaptive': 'DPM Adaptive (Smart)',
                                        'dpmpp_2s_ancestral': 'DPM++ 2S A (High quality)',
                                        'dpmpp_sde': 'DPM++ SDE (Excellent)',
                                        'dpmpp_2m': 'DPM++ 2M (Fast & good)',
                                        'ddim': 'DDIM (Classic)',
                                        'uni_pc': 'UniPC (Fast convergence)'
                                    };
                                    const displayName = samplerDescriptions[sampler] || sampler;
                                    return (
                                        <option 
                                            key={sampler} 
                                            value={sampler}
                                            style={{
                                                fontWeight: sampler === recommendedSampler?.sampler ? 'bold' : 'normal',
                                                backgroundColor: sampler === recommendedSampler?.sampler ? '#FFF8E1' : 'white'
                                            }}
                                        >
                                            {sampler === recommendedSampler?.sampler ? `⭐ ${displayName}` : displayName}
                                        </option>
                                    );
                                })}
                            </select>
                            {recommendedSampler && (
                                <div style={{ 
                                    fontSize: '11px', 
                                    color: '#666', 
                                    marginTop: '6px',
                                    padding: '8px',
                                    backgroundColor: '#fff3e0',
                                    borderRadius: '4px',
                                    fontWeight: 'bold'
                                }}>
                                    💡 {recommendedSampler.reason}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Upscaling */}
                <div style={{ marginBottom: '15px' }}>
                    <label style={{ 
                        display: 'block', 
                        marginBottom: '5px', 
                        fontWeight: 'bold',
                        fontSize: '14px'
                    }}>
                        🔍 Upscaling Factor
                    </label>
                    <select
                        name="upscale_factor"
                        value={parameters.upscale_factor}
                        onChange={handleChange}
                        style={{
                            width: '100%',
                            padding: '10px',
                            border: '2px solid #9C27B0',
                            borderRadius: '6px',
                            fontSize: '14px',
                            backgroundColor: '#f8f9fa',
                            cursor: 'pointer',
                            transition: 'all 0.2s'
                        }}
                    >
                        <option value={1}>None (Original Resolution)</option>
                        <option value={2}>2x Upscale (HD Quality)</option>
                        <option value={4}>4x Upscale (Ultra HD)</option>
                    </select>
                </div>

                {/* AI Upscaling Model */}
                {parameters.upscale_factor && parameters.upscale_factor > 1 && (
                    <div style={{ marginBottom: '15px' }}>
                        <label style={{ 
                            display: 'block', 
                            marginBottom: '5px', 
                            fontWeight: 'bold',
                            fontSize: '14px'
                        }}>
                            🎨 AI Upscaling Model
                        </label>
                        <select
                            name="upscale_model"
                            value={parameters.upscale_model || 'hat'}
                            onChange={handleChange}
                            style={{
                                width: '100%',
                                padding: '10px',
                                border: '2px solid #9C27B0',
                                borderRadius: '6px',
                                fontSize: '14px',
                                backgroundColor: '#f8f9fa',
                                cursor: 'pointer',
                                transition: 'all 0.2s'
                            }}
                        >
                            <option value="hat">🏆 HAT - Best for Video (Recommended)</option>
                            <option value="realesrgan">✅ RealESRGAN - Balanced & Proven</option>
                            <option value="swinir">⚡ SwinIR-Light - 2-3x Faster</option>
                            <option value="dat">🎨 DAT - Best Quality (+15% detail)</option>
                            <option value="ultrasharp">✨ 4x-UltraSharp - Extra Sharp</option>
                        </select>
                        <div style={{ 
                            marginTop: '8px',
                            padding: '10px',
                            backgroundColor: '#f3e5f5',
                            borderRadius: '6px',
                            border: '1px solid #9C27B0'
                        }}>
                            <div style={{ 
                                color: '#9C27B0', 
                                fontSize: '12px', 
                                fontWeight: 'bold'
                            }}>
                                📐 Output Resolution: {parameters.width * (parameters.upscale_factor || 1)}x{parameters.height * (parameters.upscale_factor || 1)}
                            </div>
                            <div style={{ 
                                color: '#7B1FA2', 
                                fontSize: '11px', 
                                marginTop: '6px'
                            }}>
                                {(() => {
                                    const model = parameters.upscale_model || 'hat';
                                    const timeImpact: Record<string, string> = {
                                        'hat': '⏱️ Time: +48s (Best temporal coherence)',
                                        'realesrgan': '⏱️ Time: +42s (Proven baseline)',
                                        'swinir': '⏱️ Time: +18s (2-3x faster!)',
                                        'dat': '⏱️ Time: +55s (Best quality)',
                                        'ultrasharp': '⏱️ Time: +43s (Extra sharp edges)'
                                    };
                                    return timeImpact[model] || timeImpact.hat;
                                })()}
                            </div>
                            <div style={{ 
                                color: '#6A1B9A', 
                                fontSize: '11px', 
                                marginTop: '4px',
                                fontStyle: 'italic'
                            }}>
                                {(() => {
                                    const model = parameters.upscale_model || 'hat';
                                    const descriptions: Record<string, string> = {
                                        'hat': '🏆 Best for video! 15-20% better temporal coherence. Smoother motion, reduced flickering.',
                                        'realesrgan': '✅ Balanced quality/speed. Proven, reliable. Good general-purpose upscaler.',
                                        'swinir': '⚡ 2-3x faster with 95% quality. Perfect for quick iterations and batch processing.',
                                        'dat': '🎨 10-15% better detail recovery. Best absolute quality for final production renders.',
                                        'ultrasharp': '✨ Extra sharpness. Great for text, UI elements, architectural details.'
                                    };
                                    return descriptions[model] || descriptions.hat;
                                })()}
                            </div>
                        </div>
                    </div>
                )}

                {/* 🎨 Hybrid Detail Enhancement (Upscale Refinement) */}
                {parameters.upscale_factor && parameters.upscale_factor > 1 && (
                    <div style={{ 
                        marginBottom: '20px', 
                        padding: '15px', 
                        backgroundColor: '#e3f2fd', 
                        borderRadius: '8px', 
                        border: '2px solid #2196F3',
                        boxShadow: '0 2px 4px rgba(33, 150, 243, 0.1)'
                    }}>
                        <h3 style={{ 
                            margin: '0 0 12px 0', 
                            fontSize: '16px', 
                            fontWeight: 'bold', 
                            color: '#1976D2',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px'
                        }}>
                            🎨 Hybrid Detail Enhancement
                            <span style={{
                                fontSize: '10px',
                                fontWeight: 'normal',
                                backgroundColor: '#FFD700',
                                color: '#000',
                                padding: '2px 6px',
                                borderRadius: '4px'
                            }}>⭐⭐⭐⭐⭐ BEST QUALITY</span>
                        </h3>
                        
                        {/* Enable/Disable Checkbox */}
                        <div style={{ marginBottom: '12px' }}>
                            <label style={{ 
                                display: 'flex', 
                                alignItems: 'center', 
                                gap: '8px',
                                cursor: 'pointer',
                                fontSize: '14px'
                            }}>
                                <input
                                    type="checkbox"
                                    checked={parameters.enable_upscale_refinement || false}
                                    onChange={(e) => handleChange({
                                        target: {
                                            name: 'enable_upscale_refinement',
                                            value: e.target.checked,
                                            type: 'checkbox'
                                        }
                                    } as any)}
                                    style={{ 
                                        width: '18px', 
                                        height: '18px',
                                        cursor: 'pointer'
                                    }}
                                />
                                <span style={{ fontWeight: 'bold', color: '#1976D2' }}>
                                    Enable AI Detail Refinement (EXPERIMENTAL)
                                </span>
                            </label>
                            <div style={{ 
                                marginLeft: '26px', 
                                marginTop: '4px', 
                                fontSize: '12px', 
                                color: '#555',
                                fontStyle: 'italic'
                            }}>
                                Uses img2img refinement to add details (may reduce quality for video)
                            </div>
                            <div style={{ 
                                marginLeft: '26px', 
                                marginTop: '4px', 
                                fontSize: '11px', 
                                color: '#d32f2f',
                                fontWeight: 'bold',
                                padding: '6px 8px',
                                backgroundColor: '#ffebee',
                                borderRadius: '4px',
                                border: '1px solid #ef9a9a'
                            }}>
                                ⚠️ WARNING: May introduce blur via VAE encode/decode cycle<br/>
                                💡 RECOMMENDATION: Keep disabled for best video quality
                            </div>
                        </div>
                        
                        {/* Refinement Controls (shown when enabled) */}
                        {parameters.enable_upscale_refinement && (
                            <>
                                {/* Denoise Strength Slider */}
                                <div style={{ marginBottom: '15px' }}>
                                    <label style={{ 
                                        display: 'block', 
                                        marginBottom: '6px', 
                                        fontWeight: 'bold',
                                        fontSize: '13px',
                                        color: '#1976D2'
                                    }}>
                                        Refinement Strength: {(parameters.upscale_refinement_denoise || 0.05).toFixed(2)}
                                    </label>
                                    <input
                                        type="range"
                                        min="0.01"
                                        max="0.2"
                                        step="0.01"
                                        value={parameters.upscale_refinement_denoise || 0.05}
                                        onChange={(e) => handleChange({
                                            target: {
                                                name: 'upscale_refinement_denoise',
                                                value: parseFloat(e.target.value),
                                                type: 'range'
                                            }
                                        } as any)}
                                        style={{ 
                                            width: '100%',
                                            height: '6px',
                                            borderRadius: '3px',
                                            cursor: 'pointer'
                                        }}
                                    />
                                    <div style={{ 
                                        display: 'flex', 
                                        justifyContent: 'space-between', 
                                        marginTop: '4px',
                                        fontSize: '11px',
                                        color: '#666'
                                    }}>
                                        <span>0.01 (Minimal)</span>
                                        <span style={{ fontWeight: 'bold', color: '#2196F3' }}>0.05 (Recommended)</span>
                                        <span>0.20 (Maximum)</span>
                                    </div>
                                    <div style={{ 
                                        marginTop: '6px', 
                                        fontSize: '12px', 
                                        color: '#555',
                                        padding: '6px',
                                        backgroundColor: 'white',
                                        borderRadius: '4px'
                                    }}>
                                        💡 <strong>0.01-0.05:</strong> Minimal enhancement, preserves upscaling<br/>
                                        💡 <strong>0.05-0.10:</strong> Balanced (recommended range)<br/>
                                        💡 <strong>0.10-0.20:</strong> Stronger enhancement (risk of blur)
                                    </div>
                                </div>
                                
                                {/* Refinement Steps Slider */}
                                <div style={{ marginBottom: '15px' }}>
                                    <label style={{ 
                                        display: 'block', 
                                        marginBottom: '6px', 
                                        fontWeight: 'bold',
                                        fontSize: '13px',
                                        color: '#1976D2'
                                    }}>
                                        Refinement Steps: {parameters.upscale_refinement_steps || 2}
                                    </label>
                                    <input
                                        type="range"
                                        min="1"
                                        max="5"
                                        step="1"
                                        value={parameters.upscale_refinement_steps || 2}
                                        onChange={(e) => handleChange({
                                            target: {
                                                name: 'upscale_refinement_steps',
                                                value: parseInt(e.target.value),
                                                type: 'range'
                                            }
                                        } as any)}
                                        style={{ 
                                            width: '100%',
                                            height: '6px',
                                            borderRadius: '3px',
                                            cursor: 'pointer'
                                        }}
                                    />
                                    <div style={{ 
                                        display: 'flex', 
                                        justifyContent: 'space-between', 
                                        marginTop: '4px',
                                        fontSize: '11px',
                                        color: '#666'
                                    }}>
                                        <span>1 (Minimal)</span>
                                        <span style={{ fontWeight: 'bold', color: '#2196F3' }}>2 (Recommended)</span>
                                        <span>5 (Maximum)</span>
                                    </div>
                                    <div style={{ 
                                        marginTop: '6px', 
                                        fontSize: '12px', 
                                        color: '#555',
                                        padding: '6px',
                                        backgroundColor: 'white',
                                        borderRadius: '4px'
                                    }}>
                                        ⚡ More steps = better quality but slower<br/>
                                        ⏱️ Each step adds ~5 seconds
                                    </div>
                                </div>
                            </>
                        )}
                        
                        {/* Info Box */}
                        <div style={{ 
                            padding: '12px',
                            backgroundColor: 'white',
                            borderRadius: '6px',
                            border: '1px solid #90CAF9',
                            marginTop: '12px'
                        }}>
                            <p style={{ 
                                margin: '0 0 8px 0', 
                                fontSize: '13px', 
                                fontWeight: 'bold',
                                color: '#1976D2'
                            }}>
                                ℹ️ What is Hybrid Detail Enhancement?
                            </p>
                            <p style={{ 
                                margin: '0 0 6px 0', 
                                fontSize: '12px', 
                                color: '#333',
                                lineHeight: '1.5'
                            }}>
                                <strong>Phase 1 (Img2Img Refinement):</strong> After upscaling, encodes frames back to latent space, 
                                runs low-noise AI model pass to add fine details, then decodes.
                            </p>
                            <p style={{ 
                                margin: '0 0 8px 0', 
                                fontSize: '12px', 
                                color: '#333',
                                lineHeight: '1.5'
                            }}>
                                <strong>Phase 2 (Sharpening):</strong> Applies subtle sharpening filter for crisp final result.
                            </p>
                            <div style={{ 
                                padding: '8px',
                                backgroundColor: '#E8F5E9',
                                borderRadius: '4px',
                                marginTop: '8px'
                            }}>
                                <p style={{ 
                                    margin: '0 0 4px 0', 
                                    fontSize: '12px', 
                                    fontWeight: 'bold',
                                    color: '#2E7D32'
                                }}>
                                    ✅ Expected Results:
                                </p>
                                <ul style={{ 
                                    margin: '0', 
                                    paddingLeft: '20px', 
                                    fontSize: '11px', 
                                    color: '#333'
                                }}>
                                    <li>Sharper textures (fur, fabric, skin pores)</li>
                                    <li>Crisper edges and fine details</li>
                                    <li>More photorealistic appearance</li>
                                    <li>Enhanced depth and dimension</li>
                                </ul>
                            </div>
                            <div style={{ 
                                padding: '8px',
                                backgroundColor: '#FFF3E0',
                                borderRadius: '4px',
                                marginTop: '8px'
                            }}>
                                <p style={{ 
                                    margin: '0', 
                                    fontSize: '11px', 
                                    color: '#E65100'
                                }}>
                                    <strong>⏱️ Time cost:</strong> ~35-45 seconds (VAE encode + 4 steps refinement + VAE decode + sharpening)
                                </p>
                                <p style={{ 
                                    margin: '4px 0 0 0', 
                                    fontSize: '11px', 
                                    color: '#E65100'
                                }}>
                                    <strong>💾 VRAM:</strong> +3-4 GB during refinement (peak ~20-22 GB total, safe on 24GB)
                                </p>
                            </div>
                        </div>
                    </div>
                )}

                {/* VAE Selection */}
                <div style={{ marginBottom: '15px' }}>
                    <label style={{ 
                        display: 'block', 
                        marginBottom: '5px', 
                        fontWeight: 'bold',
                        fontSize: '14px'
                    }}>
                        🧬 VAE (Variational AutoEncoder)
                    </label>
                    <select
                        name="vae_name"
                        value={parameters.vae_name}
                        onChange={handleChange}
                        style={{
                            width: '100%',
                            padding: '10px',
                            border: '2px solid #4CAF50',
                            borderRadius: '6px',
                            fontSize: '14px',
                            backgroundColor: '#f8f9fa',
                            cursor: 'pointer',
                            transition: 'all 0.2s'
                        }}
                    >
                        {/* Show dynamically loaded VAE models - USER CAN SELECT OR AUTO-DETECT */}
                        {vaeModels.length > 0 ? (
                            <>
                                <option value="">🤖 Auto-detect (Recommended)</option>
                                {vaeModels.map(vae => (
                                    <option key={vae} value={vae}>
                                        {vae.replace('.safetensors', '').replace('vae-ft-', '').replace('_', ' ')}
                                        {vae === recommendedVAE?.vae ? ' ⭐' : ''}
                                    </option>
                                ))}
                                <option value="checkpoint">📦 Checkpoint Built-in VAE</option>
                            </>
                        ) : (
                            <>
                                <option value="">🤖 Auto-detect (Recommended)</option>
                                <option value="wan_2.1_vae.safetensors">WAN 2.1 VAE 🎬 Video</option>
                                <option value="hunyuanVideoSafetensors_comfyVAEFP8.safetensors">HunyuanVideo VAE 🎬</option>
                                <option value="checkpoint">📦 Checkpoint Built-in VAE</option>
                            </>
                        )}
                    </select>
                    <div style={{ 
                        marginTop: '8px',
                        padding: '8px',
                        backgroundColor: parameters.vae_name === '' ? '#fff3cd' : (recommendedVAE ? '#e3f2fd' : '#e8f5e9'),
                        borderRadius: '4px',
                        border: `1px solid ${parameters.vae_name === '' ? '#ffc107' : (recommendedVAE ? '#2196F3' : '#4CAF50')}`
                    }}>
                        <div style={{ 
                            color: parameters.vae_name === '' ? '#856404' : (recommendedVAE ? '#1565C0' : '#2E7D32'), 
                            fontSize: '11px',
                            fontWeight: parameters.vae_name === '' ? 'bold' : (recommendedVAE ? 'bold' : 'normal')
                        }}>
                            {parameters.vae_name === '' ? (
                                <>🤖 Auto-detect mode: Backend will choose the best VAE for your model</>
                            ) : recommendedVAE ? (
                                <>💡 Recommended: {recommendedVAE.vae === parameters.vae_name ? '✅ You are using the recommended VAE!' : `${recommendedVAE.vae} - ${recommendedVAE.reason}`}</>
                            ) : (
                                <>✨ VAE handles image encoding/decoding. Select "Auto-detect" for best results or choose manually.</>
                            )}
                        </div>
                    </div>
                </div>

                {/* LLM/Text Encoder Selection - Only for HunyuanVideo */}
                {(parameters.model.toLowerCase().includes('hunyuan') || parameters.model.toLowerCase().includes('hy_video')) && (
                    <div style={{ marginBottom: '15px' }}>
                        <label style={{ 
                            display: 'block', 
                            marginBottom: '5px', 
                            fontWeight: 'bold',
                            fontSize: '14px'
                        }}>
                            🧠 LLM/Text Encoder
                        </label>
                        <select
                            name="llm_model"
                            value={parameters.llm_model || ''}
                            onChange={handleChange}
                            style={{
                                width: '100%',
                                padding: '10px',
                                border: '2px solid #9C27B0',
                                borderRadius: '6px',
                                fontSize: '14px',
                                backgroundColor: '#f8f9fa',
                                cursor: 'pointer',
                                transition: 'all 0.2s'
                            }}
                        >
                            {/* Show dynamically loaded LLM models */}
                            {llmModels.length > 0 ? (
                                <>
                                    <option value="">🤖 Default (llava-llama-3-8b)</option>
                                    {llmModels.map(llm => (
                                        <option key={llm} value={llm}>
                                            {llm.replace('Kijai/', '').replace('huggingface/', '')}
                                        </option>
                                    ))}
                                </>
                            ) : (
                                <>
                                    <option value="">🤖 Default (llava-llama-3-8b)</option>
                                    <option value="Kijai/llava-llama-3-8b-text-encoder-tokenizer">llava-llama-3-8b (Default)</option>
                                </>
                            )}
                        </select>
                        <div style={{ 
                            marginTop: '8px',
                            padding: '8px',
                            backgroundColor: '#f3e5f5',
                            borderRadius: '4px',
                            border: '1px solid #9C27B0'
                        }}>
                            <div style={{ 
                                color: '#6A1B9A', 
                                fontSize: '11px'
                            }}>
                                💡 LLM converts your text prompt into embeddings for HunyuanVideo. Default works best for most cases.
                            </div>
                        </div>
                    </div>
                )}

                {/* Video Dimensions Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #00bcd4'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: '#333' }}>📐 Video Dimensions</h3>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                ↔️ Width (pixels)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    Must be divisible by 64
                                </div>
                            </label>
                            <input
                                type="number"
                                name="width"
                                value={parameters.width}
                                onChange={handleChange}
                                min="256"
                                max="1280"
                                step="64"
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #00bcd4',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold'
                                }}
                            />
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#e0f7fa',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#006064'
                            }}>
                                💡 Common: 512 (SD), 640 (WAN), 832 (WAN HD), 1024 (SDXL)
                            </div>
                        </div>

                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                ↕️ Height (pixels)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    Must be divisible by 64
                                </div>
                            </label>
                            <input
                                type="number"
                                name="height"
                                value={parameters.height}
                                onChange={handleChange}
                                min="256"
                                max="1280"
                                step="64"
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #00bcd4',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold'
                                }}
                            />
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#e0f7fa',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#006064'
                            }}>
                                💡 Common: 512 (SD), 480 (480p), 640 (WAN), 720 (720p)
                            </div>
                        </div>
                    </div>
                    
                    <div style={{ 
                        marginTop: '12px',
                        padding: '10px',
                        backgroundColor: '#b2ebf2',
                        borderRadius: '6px',
                        fontSize: '12px',
                        color: '#00695c',
                        fontWeight: 'bold'
                    }}>
                        📊 Resolution: {parameters.width}x{parameters.height} 
                        {(parameters.upscale_factor && parameters.upscale_factor > 1) && 
                            ` → ${parameters.width * parameters.upscale_factor}x${parameters.height * parameters.upscale_factor} (with ${parameters.upscale_factor}x upscale)`
                        }
                        <div style={{ fontSize: '10px', marginTop: '4px', fontWeight: 'normal' }}>
                            Aspect Ratio: {(parameters.width / parameters.height).toFixed(2)}:1 
                            {parameters.width === parameters.height ? ' (Square)' : 
                             parameters.width > parameters.height ? ' (Landscape)' : ' (Portrait)'}
                        </div>
                    </div>
                </div>

                {/* Video Timing Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #ff6b6b'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: '#333' }}>⏱️ Video Timing</h3>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                ⏰ Duration (seconds)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    {generationMode === 'dynamic' ? '⚡ Auto-calculated from keyframes' : 'Total video length'}
                                </div>
                            </label>
                            {generationMode === 'simple' ? (
                                <input
                                    type="number"
                                    value={duration}
                                    onChange={(e) => setDuration(Math.max(0.5, parseFloat(e.target.value) || 0.5))}
                                    min="0.5"
                                    step="0.5"
                                    style={{
                                        width: '100%',
                                        padding: '12px',
                                        border: '3px solid #ff6b6b',
                                        borderRadius: '8px',
                                        fontSize: '15px',
                                        fontWeight: 'bold'
                                    }}
                                />
                            ) : (
                                <div style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #8e24aa',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold',
                                    backgroundColor: '#f3e5f5',
                                    color: '#6a1b9a'
                                }}>
                                    {(parameters.frames / parameters.fps).toFixed(1)}s (from timeline)
                                </div>
                            )}
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: generationMode === 'dynamic' ? '#f3e5f5' : '#ffebee',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: generationMode === 'dynamic' ? '#6a1b9a' : '#c62828'
                            }}>
                                📊 Calculated frames: <strong>{parameters.frames}</strong> @ {parameters.fps} FPS
                            </div>
                        </div>

                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                🎞️ FPS (Frames Per Second)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    Higher = smoother motion
                                </div>
                            </label>
                            <input
                                type="number"
                                name="fps"
                                value={parameters.fps}
                                onChange={handleChange}
                                min="4"
                                max="60"
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #ff6b6b',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold'
                                }}
                            />
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#ffebee',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#c62828'
                            }}>
                                {parameters.fps <= 8 ? (
                                    <>⚡ <strong>Fast:</strong> Quick generation, choppy motion</>
                                ) : parameters.fps <= 16 ? (
                                    <>✅ <strong>Standard:</strong> Good balance (recommended)</>
                                ) : parameters.fps <= 24 ? (
                                    <>🎬 <strong>Cinematic:</strong> Smooth, film-like</>
                                ) : (
                                    <>🔥 <strong>High-Speed:</strong> Ultra-smooth (slow to generate)</>
                                )}
                                <div style={{ fontSize: '10px', marginTop: '4px' }}>
                                    8 FPS: Quick • 16 FPS: WAN standard • 24 FPS: Cinema • 30/60 FPS: Sports
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* WAN Context Window Warning - Critical for longer videos */}
                {infoBannerData.isWANModel && (infoBannerData.nearLimit || infoBannerData.atLimit) && (
                    <div style={{
                        padding: '12px',
                        backgroundColor: infoBannerData.atLimit ? '#ffebee' : '#fff3e0',
                        borderRadius: '4px',
                        border: infoBannerData.atLimit ? '2px solid #d32f2f' : '2px solid #ff9800',
                        marginTop: '10px'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '5px' }}>
                            <span style={{ fontSize: '1.5em' }}>⚠️</span>
                            <strong style={{ color: infoBannerData.atLimit ? '#d32f2f' : '#f57c00' }}>
                                {infoBannerData.atLimit ? '🔴 CRITICAL: Context Window Limit Reached!' : '⚠️ WARNING: Approaching Context Window Limit'}
                            </strong>
                        </div>
                        <div style={{ color: '#555', fontSize: '0.9em', lineHeight: '1.5' }}>
                            {infoBannerData.atLimit ? (
                                <>
                                    <div style={{ color: '#d32f2f', fontWeight: 'bold' }}>
                                        • You've reached 161 frames - WAN model's MAXIMUM context window!
                                    </div>
                                    <div>• Beyond this limit, the model will <strong>LOOP/REPEAT</strong> the same 5-10 seconds</div>
                                    <div>• Your {duration}s video at {parameters.fps} FPS would need {Math.round(duration * parameters.fps)} frames</div>
                                    <div style={{ marginTop: '5px', padding: '8px', backgroundColor: '#fff', borderRadius: '4px', border: '1px solid #ffb74d' }}>
                                        <strong>💡 SOLUTIONS:</strong><br/>
                                        • Reduce duration to {Math.floor(161 / parameters.fps)}s or less<br/>
                                        • Lower FPS to {Math.max(8, Math.floor(161 / duration))} or less<br/>
                                        • Accept that video will loop after {Math.floor(161 / parameters.fps)}s
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div>• Current: <strong>{parameters.frames} frames</strong> (approaching 161 frame context limit)</div>
                                    <div>• WAN models can only "see" ~161 frames at once due to context window limitations</div>
                                    <div>• Beyond 161 frames, content may start to <strong>repeat or loop</strong></div>
                                    <div style={{ marginTop: '5px', color: '#f57c00', fontWeight: 'bold' }}>
                                        💡 TIP: For longer videos, keep duration ≤ {Math.floor(161 / parameters.fps)}s at {parameters.fps} FPS
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {/* Duration Info Banner - Using memoized data */}
                <div style={{ 
                    padding: '12px', 
                    backgroundColor: infoBannerData.isWANModel ? '#fff3e0' : '#e3f2fd', 
                    borderRadius: '4px',
                    border: infoBannerData.isWANModel ? '1px solid #ffb74d' : '1px solid #90caf9',
                    marginTop: '10px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '5px' }}>
                        <span style={{ fontSize: '1.2em' }}>{infoBannerData.isWANModel ? '🚀' : '🎬'}</span>
                        <strong style={{ color: infoBannerData.isWANModel ? '#4caf50' : '#1976d2' }}>
                            {infoBannerData.isWANModel ? 'WAN Model - Advanced Offloading Enabled' : 'Video Configuration'}
                        </strong>
                    </div>
                    <div style={{ color: '#555', fontSize: '0.9em' }}>
                        <div>• Duration: <strong>{duration}s</strong> × FPS: <strong>{parameters.fps}</strong> = <strong>{parameters.frames} frames</strong></div>
                        <div>• Estimated time: <strong>{infoBannerData.estimatedTimeMin}-{infoBannerData.estimatedTimeMax} sec</strong> (slower with offloading)</div>
                        <div>• Frame limit: <strong>{infoBannerData.maxFrames} frames max</strong> {infoBannerData.isWANModel && '(WAN context window)'}</div>
                        {infoBannerData.isWANModel && (
                            <div style={{ color: '#2196f3', marginTop: '5px', fontWeight: 'bold' }}>
                                🚀 DUAL GPU ULTIMATE: RTX 3090 (24GB) + RTX 5080 (16GB) + 64GB RAM + SSD!
                            </div>
                        )}
                        {infoBannerData.useBatchedVAE && (
                            <div style={{ color: '#2196f3', marginTop: '3px', fontSize: '0.85em' }}>
                                ℹ️ Using batched VAE decode for {parameters.frames} frames
                            </div>
                        )}
                    </div>
                </div>

                {/* Generation Parameters Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #d4fc79 0%, #96e6a1 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #4caf50'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: '#333' }}>🎯 Generation Parameters</h3>
                    
                    {/* Quality Slider */}
                    <div style={{ marginBottom: '20px' }}>
                        <label style={{ 
                            display: 'block', 
                            marginBottom: '8px', 
                            fontWeight: 'bold',
                            fontSize: '15px',
                            color: '#333'
                        }}>
                            ⭐ Quality Level
                            <div style={{ 
                                fontSize: '11px', 
                                fontWeight: 'normal',
                                color: '#666',
                                marginTop: '2px'
                            }}>
                                Adjusts denoising steps - higher = better quality but slower
                            </div>
                        </label>
                        
                        <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                            <span style={{ fontSize: '12px', color: '#666', minWidth: '45px' }}>⚡ Fast</span>
                            <input
                                type="range"
                                min="1"
                                max="5"
                                step="1"
                                value={quality}
                                onChange={(e) => setQuality(parseInt(e.target.value))}
                                style={{
                                    flex: 1,
                                    height: '8px',
                                    borderRadius: '4px',
                                    outline: 'none',
                                    background: `linear-gradient(to right, 
                                        #ff9800 0%, 
                                        #ffc107 25%, 
                                        #4caf50 50%, 
                                        #2196f3 75%, 
                                        #9c27b0 100%)`,
                                    cursor: 'pointer'
                                }}
                            />
                            <span style={{ fontSize: '12px', color: '#666', minWidth: '45px', textAlign: 'right' }}>🎨 Ultra</span>
                        </div>
                        
                        <div style={{ 
                            marginTop: '10px',
                            padding: '12px',
                            backgroundColor: quality === 1 ? '#fff3e0' : 
                                           quality === 2 ? '#fff8e1' :
                                           quality === 3 ? '#e8f5e9' :
                                           quality === 4 ? '#e3f2fd' : '#f3e5f5',
                            borderRadius: '6px',
                            border: `2px solid ${quality === 1 ? '#ff9800' :
                                                  quality === 2 ? '#ffc107' :
                                                  quality === 3 ? '#4caf50' :
                                                  quality === 4 ? '#2196f3' : '#9c27b0'}`
                        }}>
                            <div style={{ 
                                fontSize: '14px', 
                                fontWeight: 'bold',
                                color: quality === 1 ? '#e65100' :
                                       quality === 2 ? '#f57c00' :
                                       quality === 3 ? '#2e7d32' :
                                       quality === 4 ? '#1565c0' : '#6a1b9a',
                                marginBottom: '6px'
                            }}>
                                {quality === 1 && '⚡ Draft (4 steps) - LoRA Speed Mode'}
                                {quality === 2 && '🔸 Low (10 steps)'}
                                {quality === 3 && '✅ Medium (20 steps) - Recommended'}
                                {quality === 4 && '💎 High (30 steps)'}
                                {quality === 5 && '🎨 Ultra (40 steps)'}
                            </div>
                            <div style={{ 
                                fontSize: '11px',
                                color: '#666'
                            }}>
                                {quality === 1 && '⏱️ Fastest generation • Best for quick tests and iteration'}
                                {quality === 2 && '⏱️ Fast generation • Good for previews and concept validation'}
                                {quality === 3 && '⏱️ Balanced • Excellent quality-to-speed ratio (best for most use cases)'}
                                {quality === 4 && '⏱️ Slower • Significantly better quality, worth the wait for final renders'}
                                {quality === 5 && '⏱️ Slowest • Maximum quality for professional work and final outputs'}
                            </div>
                            <div style={{ 
                                marginTop: '6px',
                                fontSize: '10px',
                                color: '#999',
                                fontStyle: 'italic'
                            }}>
                                💡 For WAN 2-stage workflow: Applies to both high-noise and low-noise stages
                            </div>
                        </div>
                    </div>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                🔢 Denoising Steps (Auto-set by Quality)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    More steps = better quality, slower generation
                                </div>
                            </label>
                            <input
                                type="number"
                                name="steps"
                                value={parameters.steps}
                                onChange={handleChange}
                                min="15"
                                max="50"
                                disabled
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #ccc',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold',
                                    backgroundColor: '#f5f5f5',
                                    color: '#666',
                                    cursor: 'not-allowed'
                                }}
                            />
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#e0e0e0',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#666'
                            }}>
                                ℹ️ <strong>Controlled by Quality slider above</strong> - Use Quality slider to adjust
                            </div>
                        </div>

                        <div>
                            <label style={{ 
                                display: 'block', 
                                marginBottom: '8px', 
                                fontWeight: 'bold',
                                fontSize: '14px',
                                color: '#333'
                            }}>
                                🎚️ CFG Scale (Classifier-Free Guidance)
                                <div style={{ 
                                    fontSize: '11px', 
                                    fontWeight: 'normal',
                                    color: '#666',
                                    marginTop: '2px'
                                }}>
                                    How strictly to follow the prompt
                                </div>
                            </label>
                            <input
                                type="number"
                                name="cfg_scale"
                                value={parameters.cfg_scale}
                                onChange={handleChange}
                                min="1"
                                max="20"
                                step="0.5"
                                style={{
                                    width: '100%',
                                    padding: '12px',
                                    border: '3px solid #4caf50',
                                    borderRadius: '8px',
                                    fontSize: '15px',
                                    fontWeight: 'bold'
                                }}
                            />
                            <div style={{ 
                                marginTop: '6px',
                                padding: '8px',
                                backgroundColor: '#e8f5e9',
                                borderRadius: '4px',
                                fontSize: '11px',
                                color: '#2e7d32'
                            }}>
                                {parameters.cfg_scale < 5 ? (
                                    <>🎨 <strong>Creative:</strong> More freedom, varied results</>
                                ) : parameters.cfg_scale <= 8 ? (
                                    <>✅ <strong>Balanced:</strong> Good prompt adherence</>
                                ) : (
                                    <>🎯 <strong>Strict:</strong> Very close to prompt</>
                                )}
                                <div style={{ marginTop: '4px', fontSize: '10px' }}>
                                    WAN: 3.5-6.0 • HunyuanVideo: 5.0-7.0 • SD1.5: 7.0-9.0
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Seed */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        Seed
                    </label>
                    <div style={{ display: 'flex', gap: '10px' }}>
                        <input
                            type="number"
                            name="seed"
                            value={parameters.seed}
                            onChange={handleChange}
                            style={{
                                flex: 1,
                                padding: '8px',
                                border: '1px solid #ccc',
                                borderRadius: '4px'
                            }}
                        />
                        <button
                            type="button"
                            onClick={handleRandomSeed}
                            style={{
                                padding: '8px 16px',
                                background: '#f5f5f5',
                                border: '1px solid #ccc',
                                borderRadius: '4px',
                                cursor: 'pointer'
                            }}
                        >
                            Random
                        </button>
                    </div>
                </div>

                {/* Time Estimation Display */}
                {estimatedTime > 0 && !isGenerating && (
                    <div style={{
                        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                        color: 'white',
                        padding: '16px 20px',
                        borderRadius: '8px',
                        marginTop: '15px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        boxShadow: '0 4px 12px rgba(102, 126, 234, 0.3)'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <span style={{ fontSize: '24px' }}>⏱️</span>
                            <div>
                                <div style={{ fontSize: '12px', opacity: 0.9 }}>Estimated Generation Time</div>
                                <div style={{ fontSize: '20px', fontWeight: 'bold' }}>{formatTime(estimatedTime)}</div>
                            </div>
                        </div>
                        <div style={{ textAlign: 'right', fontSize: '12px', opacity: 0.8 }}>
                            <div>{parameters.frames} frames @ {parameters.steps} steps</div>
                            <div>{parameters.width}x{parameters.height}{(parameters.upscale_factor && parameters.upscale_factor > 1) ? ` → ${parameters.width * parameters.upscale_factor}x${parameters.height * parameters.upscale_factor}` : ''}</div>
                        </div>
                    </div>
                )}

                {/* Generation Progress (during generation) */}
                {isGenerating && (
                    <div style={{
                        background: '#f8f9fa',
                        border: '2px solid #667eea',
                        borderRadius: '8px',
                        padding: '16px 20px',
                        marginTop: '15px'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <div style={{ fontWeight: 'bold', color: '#333' }}>Generating...</div>
                            <div style={{ color: '#667eea', fontWeight: 'bold' }}>
                                Elapsed: {formatTime(Math.floor((Date.now() - startTime) / 1000))} / {formatTime(estimatedTime)}
                            </div>
                        </div>
                        <div style={{
                            width: '100%',
                            height: '8px',
                            background: '#e0e0e0',
                            borderRadius: '4px',
                            overflow: 'hidden'
                        }}>
                            <div style={{
                                width: '100%',
                                height: '100%',
                                background: 'linear-gradient(90deg, #667eea 0%, #764ba2 50%, #667eea 100%)',
                                backgroundSize: '200% 100%',
                                animation: 'progress-animation 2s linear infinite'
                            }} />
                        </div>
                    </div>
                )}


                {/* Submit Button */}
                <button
                    type="submit"
                    disabled={
                        isGenerating || 
                        (generationMode === 'simple' && !parameters.prompt.trim()) ||
                        (generationMode === 'dynamic' && promptKeyframes.length < 2)
                    }
                    style={{
                        padding: '12px 24px',
                        backgroundColor: isGenerating ? '#ccc' : '#007bff',
                        color: 'white',
                        border: 'none',
                        borderRadius: '4px',
                        fontSize: '16px',
                        cursor: isGenerating ? 'not-allowed' : 'pointer',
                        marginTop: '10px'
                    }}
                >
                    {isGenerating ? 'Generating Video...' : 'Generate Video'}
                </button>

                {/* GPU Optimization Section */}
                <div style={{ marginTop: '20px', border: '1px solid #e0e0e0', borderRadius: '8px', padding: '15px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '15px' }}>
                        <h3 style={{ margin: 0, color: '#333' }}>🚀 RTX 3090 Optimization</h3>
                        <button
                            type="button"
                            onClick={() => setShowAdvanced(!showAdvanced)}
                            style={{
                                padding: '4px 8px',
                                background: '#f5f5f5',
                                border: '1px solid #ccc',
                                borderRadius: '4px',
                                cursor: 'pointer',
                                fontSize: '12px'
                            }}
                        >
                            {showAdvanced ? 'Hide Advanced' : 'Show Advanced'}
                        </button>
                    </div>

                    {gpuInfo && (
                        <div style={{ 
                            background: '#e8f4fd', 
                            padding: '10px', 
                            borderRadius: '4px', 
                            marginBottom: '15px',
                            fontSize: '14px'
                        }}>
                            <strong>GPU:</strong> CUDA:{gpuInfo.gpu_device} (RTX 3090) | 
                            <strong> VRAM:</strong> {(gpuInfo.memory.total / 1024).toFixed(1)}GB | 
                            <strong> Mode:</strong> High Performance
                        </div>
                    )}

                    {/* Basic GPU Settings */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '15px' }}>
                        <div>
                            <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                Batch Size (Auto-optimized)
                            </label>
                            <input
                                type="number"
                                name="batch_size"
                                value={parameters.batch_size || 1}
                                onChange={handleChange}
                                min="1"
                                max="8"
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    border: '1px solid #ccc',
                                    borderRadius: '4px'
                                }}
                            />
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                Precision
                            </label>
                            <select
                                name="precision"
                                value={parameters.precision || 'fp16'}
                                onChange={handleChange}
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    border: '1px solid #ccc',
                                    borderRadius: '4px'
                                }}
                            >
                                <option value="fp16">FP16 (Recommended)</option>
                                <option value="fp32">FP32 (Higher Quality)</option>
                                <option value="bf16">BF16 (Experimental)</option>
                            </select>
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                                GPU Device
                            </label>
                            <select
                                name="gpu_device"
                                value={parameters.gpu_device || 1}
                                onChange={handleChange}
                                style={{
                                    width: '100%',
                                    padding: '8px',
                                    border: '1px solid #ccc',
                                    borderRadius: '4px'
                                }}
                            >
                                <option value={0}>CUDA:0</option>
                                <option value={1}>CUDA:1 (RTX 3090)</option>
                            </select>
                        </div>
                    </div>

                    {/* Advanced GPU Settings */}
                    {showAdvanced && (
                        <div style={{ marginTop: '15px', padding: '15px', background: '#f8f9fa', borderRadius: '4px' }}>
                            <h4 style={{ margin: '0 0 10px 0', color: '#495057' }}>Advanced Settings</h4>
                            
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="checkbox"
                                        name="enable_xformers"
                                        checked={parameters.enable_xformers ?? true}
                                        onChange={(e) => setParameters(prev => ({ 
                                            ...prev, 
                                            enable_xformers: e.target.checked 
                                        }))}
                                    />
                                    <span>Enable xFormers (Memory Efficient)</span>
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="checkbox"
                                        name="enable_memory_efficient_attention"
                                        checked={parameters.enable_memory_efficient_attention ?? true}
                                        onChange={(e) => setParameters(prev => ({ 
                                            ...prev, 
                                            enable_memory_efficient_attention: e.target.checked 
                                        }))}
                                    />
                                    <span>Memory Efficient Attention</span>
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="checkbox"
                                        name="use_torch_compile"
                                        checked={parameters.use_torch_compile ?? false}
                                        onChange={(e) => setParameters(prev => ({ 
                                            ...prev, 
                                            use_torch_compile: e.target.checked 
                                        }))}
                                    />
                                    <span>Torch Compile (Experimental)</span>
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="checkbox"
                                        name="enable_sequential_processing"
                                        checked={parameters.enable_sequential_processing ?? true}
                                        onChange={(e) => setParameters(prev => ({ 
                                            ...prev, 
                                            enable_sequential_processing: e.target.checked 
                                        }))}
                                    />
                                    <span>🔄 Sequential Processing (Auto-enabled for long videos)</span>
                                </label>

                                {parameters.enable_sequential_processing && (
                                    <>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <input
                                                type="checkbox"
                                                name="enable_parallel_chunks"
                                                checked={parameters.enable_parallel_chunks ?? true}
                                                onChange={(e) => setParameters(prev => ({ 
                                                    ...prev, 
                                                    enable_parallel_chunks: e.target.checked 
                                                }))}
                                            />
                                            <span>⚡ Parallel Chunks (Dual GPU - 2x Faster!)</span>
                                        </label>
                                        
                                        {/* I2V Model Selection for Sequential Processing */}
                                        <div style={{ marginTop: '15px' }}>
                                            <label style={{ 
                                                display: 'block', 
                                                marginBottom: '8px', 
                                                fontWeight: 'bold',
                                                fontSize: '14px',
                                                color: '#333'
                                            }}>
                                                🎬 I2V Model (Continuation Chunks) <span style={{ 
                                                    color: '#666', 
                                                    fontWeight: 'normal',
                                                    fontSize: '12px'
                                                }}>(optional - uses main model if not set)</span>
                                            </label>
                                            <select
                                                name="i2v_model"
                                                value={parameters.i2v_model || ''}
                                                onChange={handleChange}
                                                style={{
                                                    width: '100%',
                                                    padding: '10px',
                                                    border: '2px solid #6366f1',
                                                    borderRadius: '6px',
                                                    fontSize: '14px',
                                                    backgroundColor: 'white',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <option value="">Use main model (default)</option>
                                                {i2vModels.length > 0 ? (
                                                    i2vModels.map(model => (
                                                        <option key={model} value={model}>
                                                            {model}
                                                        </option>
                                                    ))
                                                ) : (
                                                    models.map(model => (
                                                        <option key={model} value={model}>
                                                            {model}
                                                        </option>
                                                    ))
                                                )}
                                            </select>
                                            <div style={{ 
                                                marginTop: '6px',
                                                padding: '8px',
                                                backgroundColor: '#eff6ff',
                                                borderRadius: '4px',
                                                fontSize: '11px',
                                                color: '#1e40af'
                                            }}>
                                                💡 <strong>How it works:</strong> First chunk uses T2V (main model). Continuation chunks use I2V mode with this model (or main model if not set). This prevents VAE degradation.
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div style={{ 
                                marginTop: '10px', 
                                padding: '8px', 
                                background: '#fff3cd', 
                                borderRadius: '4px',
                                fontSize: '12px',
                                color: '#856404'
                            }}>
                                <strong>💡 Tips:</strong> FP16 + xFormers gives best speed/quality ratio on RTX 3090. 
                                Higher batch sizes use more VRAM but generate faster.
                            </div>

                            {parameters.enable_sequential_processing && (
                                <div style={{ 
                                    marginTop: '10px', 
                                    padding: '12px', 
                                    background: parameters.enable_parallel_chunks ? '#d4edda' : '#d1ecf1', 
                                    borderRadius: '4px',
                                    fontSize: '12px',
                                    color: parameters.enable_parallel_chunks ? '#155724' : '#0c5460',
                                    border: `1px solid ${parameters.enable_parallel_chunks ? '#c3e6cb' : '#bee5eb'}`
                                }}>
                                    <strong>
                                        {parameters.enable_parallel_chunks 
                                            ? '⚡ Parallel Sequential Processing Enabled' 
                                            : '🔄 Sequential Processing Enabled'}
                                    </strong>
                                    <p style={{ margin: '5px 0 0 0' }}>
                                        Long videos will be generated in chunks to prevent memory errors. 
                                        This allows <strong>unlimited duration</strong>.
                                        {parameters.enable_parallel_chunks && (
                                            <> <strong>Parallel mode uses both GPUs simultaneously for ~2x faster generation!</strong></>
                                        )}
                                    </p>
                                    <p style={{ margin: '5px 0 0 0', fontSize: '11px', opacity: 0.9 }}>
                                        • WAN 640x960: ~120 frames per chunk (~7.5s @ 16fps)<br/>
                                        • Higher resolutions use smaller chunks automatically<br/>
                                        • Chunks are stitched seamlessly with 8-frame overlap
                                        {parameters.enable_parallel_chunks && (
                                            <>
                                                <br/>• <strong>GPU 0 (RTX 5080 16GB)</strong> + <strong>GPU 1 (RTX 3090 24GB)</strong> working together
                                                <br/>• Expected speedup: 1.8-2x faster than single GPU
                                            </>
                                        )}
                                    </p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </form>

            {/* Generated Video Display */}
            {generatedVideo && (
                <div style={{ marginTop: '30px' }}>
                    <h3>Generated Video</h3>
                    <video
                        src={generatedVideo}
                        controls
                        autoPlay
                        loop
                        style={{
                            width: '100%',
                            maxWidth: '512px',
                            borderRadius: '8px',
                            boxShadow: '0 4px 8px rgba(0,0,0,0.1)'
                        }}
                    >
                        Your browser does not support the video tag.
                    </video>
                </div>
            )}
            </div>
        </>
    );
};

export default ParameterControls;