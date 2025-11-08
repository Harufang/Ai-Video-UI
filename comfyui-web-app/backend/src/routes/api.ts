import { Router, Application } from 'express';
import { ComfyUIController, imageUpload } from '../controllers/comfyuiController';

const router = Router();
const comfyuiController = new ComfyUIController();

export const setApiRoutes = (app: Application) => {
    app.use('/api', router);
    
    // Video generation routes
    router.post('/generate-video', comfyuiController.generateVideo);
    router.post('/generate-video-stream', comfyuiController.generateVideoStream.bind(comfyuiController)); // ✅ NEW: SSE streaming
    router.post('/estimate-time', comfyuiController.getEstimatedTime);
    router.get('/models', comfyuiController.getModels);
    router.get('/i2v-models', comfyuiController.getI2VModels); // ✅ NEW: Get Image2Video models
    router.get('/vae-models', comfyuiController.getVAEModels);
    router.get('/llm-models', comfyuiController.getLLMModels);
    router.get('/lora-models', comfyuiController.getLoRAModels); // ✅ NEW: Get LoRA models
    router.get('/recommended-vae', comfyuiController.getRecommendedVAE);
    router.get('/schedulers', comfyuiController.getSchedulers);
    router.get('/samplers', comfyuiController.getSamplers);
    router.get('/recommended-sampler', comfyuiController.getRecommendedSampler);
    
    // GPU optimization routes
    router.get('/optimal-batch-size', comfyuiController.getOptimalBatchSize);
    router.get('/gpu-info', comfyuiController.getGPUInfo);
    
    // Image upload for I2V (with multer middleware)
    router.post('/upload-image', imageUpload, comfyuiController.uploadImage.bind(comfyuiController));
    
    // Legacy routes for backwards compatibility
    router.post('/parameters', comfyuiController.postParameters);
    router.get('/image', comfyuiController.getImage);
};