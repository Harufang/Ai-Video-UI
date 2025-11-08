import axios from 'axios';
import { VideoGenerationRequest, VideoGenerationResponse, ApiResponse } from '../../../shared/types/api';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

// ✅ NEW: Progress callback type
export type ProgressCallback = (progress: {
    current: number;
    total: number;
    percentage: number;
    message?: string;
}) => void;

// ✅ NEW: Server-Sent Events (SSE) streaming for real-time progress
export const generateVideoWithProgress = async (
    parameters: VideoGenerationRequest,
    onProgress?: ProgressCallback
): Promise<VideoGenerationResponse> => {
    return new Promise((resolve, reject) => {
        // Use fetch for SSE since axios doesn't support streaming well
        fetch(`${API_BASE_URL}/generate-video-stream`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(parameters),
        })
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            if (!response.body) {
                throw new Error('No response body');
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            const processStream = () => {
                reader.read().then(({ done, value }) => {
                    if (done) {
                        console.log('[SSE] Stream complete');
                        return;
                    }

                    // Decode the chunk and add to buffer
                    buffer += decoder.decode(value, { stream: true });

                    // Process complete SSE messages (separated by \n\n)
                    const messages = buffer.split('\n\n');
                    buffer = messages.pop() || ''; // Keep incomplete message in buffer

                    messages.forEach(message => {
                        if (!message.trim()) return;

                        // Parse SSE format: "event: eventName\ndata: jsonData"
                        const lines = message.split('\n');
                        let eventType = 'message';
                        let data = '';

                        lines.forEach(line => {
                            if (line.startsWith('event: ')) {
                                eventType = line.substring(7).trim();
                            } else if (line.startsWith('data: ')) {
                                data = line.substring(6).trim();
                            }
                        });

                        if (!data) return;

                        try {
                            const parsed = JSON.parse(data);

                            switch (eventType) {
                                case 'connected':
                                    console.log('[SSE] Connected:', parsed.message);
                                    break;

                                case 'progress':
                                    console.log('[SSE] Progress:', parsed);
                                    if (onProgress) {
                                        onProgress({
                                            current: parsed.current || 0,
                                            total: parsed.total || 100,
                                            percentage: parsed.percentage || 0,
                                            message: parsed.message
                                        });
                                    }
                                    break;

                                case 'complete':
                                    console.log('[SSE] Complete:', parsed);
                                    if (parsed.success && parsed.data) {
                                        resolve(parsed.data);
                                    } else {
                                        reject(new Error(parsed.error || 'Unknown error'));
                                    }
                                    break;

                                case 'error':
                                    console.error('[SSE] Error:', parsed);
                                    reject(new Error(parsed.error || 'Generation failed'));
                                    break;

                                default:
                                    console.log(`[SSE] Unknown event: ${eventType}`, parsed);
                            }
                        } catch (e) {
                            console.error('[SSE] Failed to parse message:', data, e);
                        }
                    });

                    // Continue reading
                    processStream();
                }).catch(error => {
                    console.error('[SSE] Stream error:', error);
                    reject(error);
                });
            };

            processStream();
        })
        .catch(error => {
            console.error('[SSE] Fetch error:', error);
            reject(error);
        });
    });
};

// ✅ Legacy function - keep for backwards compatibility but recommend new one
export const generateVideo = async (parameters: VideoGenerationRequest): Promise<VideoGenerationResponse> => {
    console.warn('generateVideo is deprecated, use generateVideoWithProgress for real-time updates');
    return generateVideoWithProgress(parameters);
};

export const getModels = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/models`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch models');
        }
    } catch (error: any) {
        console.error('Error fetching models:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch models');
    }
};

export const getI2VModels = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/i2v-models`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch I2V models');
        }
    } catch (error: any) {
        console.error('Error fetching I2V models:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch I2V models');
    }
};

export const getVAEModels = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/vae-models`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch VAE models');
        }
    } catch (error: any) {
        console.error('Error fetching VAE models:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch VAE models');
    }
};

export const getLLMModels = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/llm-models`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch LLM models');
        }
    } catch (error: any) {
        console.error('Error fetching LLM models:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch LLM models');
    }
};

export const getLoRAModels = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/lora-models`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch LoRA models');
        }
    } catch (error: any) {
        console.error('Error fetching LoRA models:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch LoRA models');
    }
};

export const getRecommendedVAE = async (modelName: string): Promise<{vae: string, reason: string}> => {
    try {
        const response = await axios.get<ApiResponse<{vae: string, reason: string}>>(`${API_BASE_URL}/recommended-vae`, {
            params: { model: modelName }
        });
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to get VAE recommendation');
        }
    } catch (error: any) {
        console.error('Error getting recommended VAE:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to get VAE recommendation');
    }
};

export const getSchedulers = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/schedulers`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch schedulers');
        }
    } catch (error: any) {
        console.error('Error fetching schedulers:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch schedulers');
    }
};

export const getSamplers = async (): Promise<string[]> => {
    try {
        const response = await axios.get<ApiResponse<string[]>>(`${API_BASE_URL}/samplers`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to fetch samplers');
        }
    } catch (error: any) {
        console.error('Error fetching samplers:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to fetch samplers');
    }
};

export const getRecommendedSampler = async (modelName: string): Promise<{sampler: string, reason: string}> => {
    try {
        const response = await axios.get<ApiResponse<{sampler: string, reason: string}>>(`${API_BASE_URL}/recommended-sampler`, {
            params: { model: modelName }
        });
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to get sampler recommendation');
        }
    } catch (error: any) {
        console.error('Error getting recommended sampler:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to get sampler recommendation');
    }
};

export const getOptimalBatchSize = async (width: number, height: number, frames: number): Promise<number> => {
    try {
        const response = await axios.get<ApiResponse<{batch_size: number}>>(
            `${API_BASE_URL}/optimal-batch-size?width=${width}&height=${height}&frames=${frames}`
        );
        
        if (response.data.success && response.data.data) {
            return response.data.data.batch_size;
        } else {
            throw new Error(response.data.error || 'Failed to get optimal batch size');
        }
    } catch (error: any) {
        console.error('Error getting optimal batch size:', error);
        return 1; // Fallback to batch size 1
    }
};

export const getGPUInfo = async (): Promise<any> => {
    try {
        const response = await axios.get<ApiResponse<any>>(`${API_BASE_URL}/gpu-info`);
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to get GPU info');
        }
    } catch (error: any) {
        console.error('Error getting GPU info:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to get GPU info');
    }
};

export const getEstimatedTime = async (parameters: VideoGenerationRequest): Promise<number> => {
    try {
        const response = await axios.post<ApiResponse<{estimated_time: number}>>(
            `${API_BASE_URL}/estimate-time`,
            parameters
        );
        
        if (response.data.success && response.data.data) {
            return response.data.data.estimated_time;
        } else {
            throw new Error(response.data.error || 'Failed to get estimated time');
        }
    } catch (error: any) {
        console.error('Error getting estimated time:', error);
        return 0; // Fallback
    }
};

// Upload image for I2V generation
export const uploadImage = async (formData: FormData): Promise<{ image_path: string }> => {
    try {
        const response = await axios.post<ApiResponse<{ image_path: string }>>(
            `${API_BASE_URL}/upload-image`,
            formData,
            {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            }
        );
        
        if (response.data.success && response.data.data) {
            return response.data.data;
        } else {
            throw new Error(response.data.error || 'Failed to upload image');
        }
    } catch (error: any) {
        console.error('Error uploading image:', error);
        throw new Error(error.response?.data?.error || error.message || 'Failed to upload image');
    }
};

// Legacy functions for backwards compatibility
export const fetchImage = async (parameters: any) => {
    console.warn('fetchImage is deprecated, use generateVideo instead');
    return generateVideo(parameters);
};

export const postParameters = async (params: any) => {
    console.warn('postParameters is deprecated, use generateVideo instead');
    return generateVideo(params);
};