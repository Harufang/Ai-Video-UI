import React, { useState, useEffect } from 'react';
import { VideoGenerationRequest } from '../types';
import { generateVideoWithProgress, getI2VModels, getSchedulers, uploadImage } from '../services/comfyuiApi';

interface Props {
    onVideoGenerated?: (videoUrl: string) => void;
}

const Image2VideoControls: React.FC<Props> = ({ onVideoGenerated }) => {
    const [duration, setDuration] = useState<number>(2);
    const [quality, setQuality] = useState<number>(3);
    
    const [parameters, setParameters] = useState<VideoGenerationRequest>({
        prompt: '',
        negative_prompt: 'blurry, low quality, distorted, deformed, disfigured, bad anatomy, wrong anatomy, extra limb, missing limb, floating limbs, watermark, text, signature, username, error, worst quality, low quality, jpeg artifacts, ugly, duplicate, morbid, mutilated',
        width: 512,
        height: 512,
        frames: 16,
        fps: 8,
        steps: 28,
        cfg_scale: 8.0,
        seed: Math.floor(Math.random() * 1000000),
        model: '',
        scheduler: 'karras',
        batch_size: 2,
        enable_memory_efficient_attention: true,
        enable_xformers: true,
        gpu_device: 1,
        precision: 'fp16',
        use_torch_compile: false,
        upscale_factor: 1,
        upscale_method: 'bicubic',
        upscale_model: 'hat',
        enable_upscale_refinement: false,
        upscale_refinement_denoise: 0.05,
        upscale_refinement_steps: 2,
        vae_name: '',
        image_path: '' // For I2V
    });

    const [models, setModels] = useState<string[]>([]);
    const [schedulers, setSchedulers] = useState<string[]>([]);
    const [isGenerating, setIsGenerating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [uploadedImage, setUploadedImage] = useState<string | null>(null);
    const [uploadedImagePath, setUploadedImagePath] = useState<string>('');

    // Load I2V models and schedulers
    useEffect(() => {
        getI2VModels()
            .then(modelList => {
                setModels(modelList);
                if (modelList.length > 0) {
                    setParameters(prev => ({ ...prev, model: modelList[0] }));
                }
            })
            .catch(err => {
                console.error('Failed to load I2V models:', err);
                setError('Failed to load I2V models. Make sure you have Image2Video models with "i2v" in their names.');
            });
        
        getSchedulers()
            .then(schedulerList => setSchedulers(schedulerList))
            .catch(err => console.error('Failed to load schedulers:', err));
    }, []);

    // Update frames when duration or fps changes
    useEffect(() => {
        const newFrames = Math.round(duration * parameters.fps);
        setParameters(prev => ({ ...prev, frames: newFrames }));
    }, [duration, parameters.fps]);

    // Map quality to steps
    const qualityToSteps = (qual: number): number => {
        const stepMap = { 1: 10, 2: 20, 3: 28, 4: 40, 5: 50 };
        return stepMap[qual as keyof typeof stepMap] || 28;
    };

    useEffect(() => {
        setParameters(prev => ({ ...prev, steps: qualityToSteps(quality) }));
    }, [quality]);

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // Show preview
        const reader = new FileReader();
        reader.onload = (event) => {
            setUploadedImage(event.target?.result as string);
        };
        reader.readAsDataURL(file);

        // Upload to server
        try {
            const formData = new FormData();
            formData.append('image', file);
            const response = await uploadImage(formData);
            setUploadedImagePath(response.image_path);
            setParameters(prev => ({ ...prev, image_path: response.image_path }));
            setError(null);
        } catch (err) {
            console.error('Image upload failed:', err);
            setError('Failed to upload image. Please try again.');
        }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setParameters(prev => ({
            ...prev,
            [name]: name === 'cfg_scale' || name === 'steps' ? parseFloat(value) : 
                    name === 'width' || name === 'height' || name === 'frames' || name === 'seed' || name === 'batch_size' || name === 'gpu_device' ? 
                    parseInt(value, 10) : value
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        
        if (!uploadedImagePath) {
            setError('Please upload an image first');
            return;
        }

        setIsGenerating(true);
        setError(null);

        try {
            const result = await generateVideoWithProgress(
                parameters,
                (progress) => {
                    console.log('Progress:', progress);
                }
            );
            
            if (onVideoGenerated) {
                onVideoGenerated(result.video_url);
            }
        } catch (err: any) {
            setError(err.message || 'Generation failed');
        } finally {
            setIsGenerating(false);
        }
    };

    const getQualityLabel = (qual: number): string => {
        const labels = ['', 'Draft', 'Low', 'Medium', 'High', 'Ultra'];
        return labels[qual] || 'Medium';
    };

    return (
        <div style={{ maxWidth: '800px', margin: '0 auto', padding: '20px' }}>
            <h2>🖼️ Image-to-Video Generation</h2>
            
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

            {models.length === 0 && (
                <div style={{ 
                    background: '#fff3cd', 
                    color: '#856404', 
                    padding: '12px', 
                    borderRadius: '4px', 
                    marginBottom: '20px' 
                }}>
                    ⚠️ No I2V models found. Please download Image2Video models with 'i2v' in their names.
                </div>
            )}

            <form onSubmit={handleSubmit} style={{ display: 'grid', gap: '15px' }}>
                {/* Image Upload Section */}
                <div style={{ 
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    padding: '20px',
                    borderRadius: '12px',
                    marginBottom: '20px',
                    border: '2px solid #667eea'
                }}>
                    <h3 style={{ margin: '0 0 15px 0', color: 'white' }}>📤 Input Image</h3>
                    
                    <div style={{ marginBottom: '15px' }}>
                        <input
                            type="file"
                            accept="image/*"
                            onChange={handleImageUpload}
                            style={{
                                width: '100%',
                                padding: '12px',
                                border: '2px dashed white',
                                borderRadius: '8px',
                                backgroundColor: 'rgba(255,255,255,0.1)',
                                color: 'white',
                                cursor: 'pointer'
                            }}
                        />
                    </div>

                    {uploadedImage && (
                        <div style={{
                            marginTop: '15px',
                            textAlign: 'center'
                        }}>
                            <img 
                                src={uploadedImage} 
                                alt="Uploaded preview" 
                                style={{
                                    maxWidth: '100%',
                                    maxHeight: '300px',
                                    borderRadius: '8px',
                                    boxShadow: '0 4px 8px rgba(0,0,0,0.2)'
                                }}
                            />
                            <div style={{ color: 'white', marginTop: '10px', fontSize: '14px' }}>
                                ✅ Image uploaded successfully
                            </div>
                        </div>
                    )}
                </div>

                {/* Prompt */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        Prompt (Motion Description) *
                    </label>
                    <textarea
                        name="prompt"
                        value={parameters.prompt}
                        onChange={handleChange}
                        placeholder="Describe how the image should move/animate..."
                        required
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

                {/* Negative Prompt */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        Negative Prompt
                    </label>
                    <textarea
                        name="negative_prompt"
                        value={parameters.negative_prompt}
                        onChange={handleChange}
                        placeholder="What to avoid..."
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

                {/* Model Selection */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        🎬 I2V Model ({models.length} available)
                    </label>
                    <select
                        name="model"
                        value={parameters.model}
                        onChange={handleChange}
                        style={{
                            width: '100%',
                            padding: '12px',
                            border: '2px solid #4CAF50',
                            borderRadius: '8px',
                            fontSize: '15px',
                            backgroundColor: 'white',
                            cursor: 'pointer'
                        }}
                        disabled={models.length === 0}
                    >
                        {models.length === 0 ? (
                            <option value="">No I2V models found</option>
                        ) : (
                            models.map(model => (
                                <option key={model} value={model}>
                                    {model}
                                </option>
                            ))
                        )}
                    </select>
                </div>

                {/* Duration Slider */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        ⏱️ Duration: {duration}s ({parameters.frames} frames)
                    </label>
                    <input
                        type="range"
                        min="1"
                        max="30"
                        step="1"
                        value={duration}
                        onChange={(e) => setDuration(parseInt(e.target.value, 10))}
                        style={{ width: '100%' }}
                    />
                </div>

                {/* Quality Slider */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        ✨ Quality: {getQualityLabel(quality)} ({parameters.steps} steps)
                    </label>
                    <input
                        type="range"
                        min="1"
                        max="5"
                        step="1"
                        value={quality}
                        onChange={(e) => setQuality(parseInt(e.target.value, 10))}
                        style={{ width: '100%' }}
                    />
                    <div style={{ fontSize: '12px', color: '#666', marginTop: '5px' }}>
                        Draft (10) | Low (20) | Medium (28) | High (40) | Ultra (50)
                    </div>
                </div>

                {/* Resolution */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                        <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                            Width
                        </label>
                        <input
                            type="number"
                            name="width"
                            value={parameters.width}
                            onChange={handleChange}
                            min="256"
                            max="2048"
                            step="8"
                            style={{ width: '100%', padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }}
                        />
                    </div>
                    <div>
                        <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                            Height
                        </label>
                        <input
                            type="number"
                            name="height"
                            value={parameters.height}
                            onChange={handleChange}
                            min="256"
                            max="2048"
                            step="8"
                            style={{ width: '100%', padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }}
                        />
                    </div>
                </div>

                {/* CFG Scale */}
                <div>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: 'bold' }}>
                        CFG Scale: {parameters.cfg_scale.toFixed(1)}
                    </label>
                    <input
                        type="range"
                        name="cfg_scale"
                        value={parameters.cfg_scale}
                        onChange={handleChange}
                        min="1"
                        max="20"
                        step="0.5"
                        style={{ width: '100%' }}
                    />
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
                            style={{ flex: 1, padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }}
                        />
                        <button
                            type="button"
                            onClick={() => setParameters(prev => ({ ...prev, seed: Math.floor(Math.random() * 1000000) }))}
                            style={{
                                padding: '8px 16px',
                                backgroundColor: '#6c757d',
                                color: 'white',
                                border: 'none',
                                borderRadius: '4px',
                                cursor: 'pointer'
                            }}
                        >
                            🎲 Random
                        </button>
                    </div>
                </div>

                {/* Submit Button */}
                <button
                    type="submit"
                    disabled={isGenerating || models.length === 0 || !uploadedImagePath}
                    style={{
                        padding: '15px',
                        backgroundColor: isGenerating || !uploadedImagePath ? '#ccc' : '#007bff',
                        color: 'white',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '18px',
                        fontWeight: 'bold',
                        cursor: isGenerating || !uploadedImagePath ? 'not-allowed' : 'pointer',
                        marginTop: '10px'
                    }}
                >
                    {isGenerating ? '🎬 Generating...' : 
                     !uploadedImagePath ? '📤 Upload Image First' : 
                     '🚀 Generate Video'}
                </button>
            </form>
        </div>
    );
};

export default Image2VideoControls;
