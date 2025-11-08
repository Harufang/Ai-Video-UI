import 'dotenv/config';
import express from 'express';
import cors from './middleware/cors';
import { setApiRoutes } from './routes/api';
import { logger } from './utils/logger';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors);
app.use(express.json());

setApiRoutes(app);

app.listen(PORT, () => {
    console.log('\n' + '='.repeat(80));
    console.log('🚀 ComfyUI Video Studio Backend Server');
    console.log('='.repeat(80));
    console.log(`✅ Server running: http://localhost:${PORT}`);
    console.log(`✅ ComfyUI API: ${process.env.COMFYUI_API_URL || 'http://127.0.0.1:8188'}`);
    console.log(`📝 Session logs: ${logger.getLogFilePath()}`);
    console.log('='.repeat(80) + '\n');
    console.log('💡 TIP: All generation logs are saved to the log file above.');
    console.log('💡      You can review them anytime, even after generation completes!\n');
});