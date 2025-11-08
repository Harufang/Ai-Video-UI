# 🎬 ComfyUI Video Studio# ComfyUI Video Studio



A modern web interface for AI video generation using ComfyUI. Create videos from text prompts with an easy-to-use interface, optimized for RTX 3090 GPU.A modern web-based interface for text-to-video generation using ComfyUI. This application provides a Stable Diffusion-like user experience for creating AI-generated videos locally.



![Version](https://img.shields.io/badge/version-1.0.0-blue)## Features

![License](https://img.shields.io/badge/license-MIT-green)

- 🎬 **Text-to-Video Generation**: Create videos from text prompts using ComfyUI

---- ⚙️ **Comprehensive Controls**: Adjust dimensions, frame count, FPS, steps, CFG scale, and more

- 🎨 **Model Management**: Select from available checkpoint models

## 🚀 Quick Start- 📱 **Modern UI**: Clean, responsive interface optimized for video generation

- 🔄 **Real-time Progress**: Monitor generation progress with WebSocket connections

### **ONE-CLICK START**- 💾 **Download & Share**: Download generated videos or copy URLs to clipboard

- 🚀 **RTX 3090 Optimization**: Maximized VRAM utilization and GPU efficiency

Simply double-click:- ⚡ **Intelligent Batch Processing**: Auto-calculated optimal batch sizes

- 🎯 **Precision Control**: FP16/FP32/BF16 precision options

```- 💡 **Memory Efficiency**: xFormers and memory-efficient attention

START.bat

```## Architecture



This will automatically:The application consists of three main components:

- ✅ Check all dependencies (Node.js, Python)

- ✅ Build the backend (if needed)```

- ✅ Start ComfyUI with RTX 3090 optimizationscomfyui-web-app/

- ✅ Start the Backend API (port 5000)├── frontend/           # React + TypeScript frontend

- ✅ Start the Frontend UI (port 3000)├── backend/            # Node.js + Express API server

- ✅ Open your browser to http://localhost:3000├── shared/             # Shared TypeScript types

└── README.md

---```



## 📋 Prerequisites### Frontend (React + Vite)

- Modern React 18 with TypeScript

You must have these installed:- Vite for fast development and building

- Responsive design with custom CSS

1. **Node.js** (v16 or higher)- WebSocket support for real-time updates

   - Download: https://nodejs.org/

### Backend (Node.js + Express)

2. **Python** (v3.10+)- RESTful API for video generation

   - Download: https://www.python.org/- WebSocket integration with ComfyUI

- TypeScript for type safety

3. **ComfyUI** installed with models- Environment-based configuration

   - Default location: `C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI`

   - Edit `START.bat` line 13 if your path is different### Shared Types

- Common TypeScript interfaces

---- API request/response types

- Video generation parameters

## 🛠️ First Time Setup

## Prerequisites

### 1. Install Dependencies

Before running this application, ensure you have:

```bash

# Install backend dependencies1. **Node.js** (version 14 or higher)

cd backend2. **ComfyUI** installed and running locally

npm install3. **AnimateDiff** or video generation models installed in ComfyUI



# Install frontend dependencies## Installation

cd ../frontend

npm install### 1. Clone and Setup

``````bash

cd comfyui-web-app

### 2. Install Models (Optional)```



Run the model installer to download required models (~20-25 GB):### 2. Install Backend Dependencies

```bash

```powershellcd backend

.\install_advanced_models_v2.ps1 -ComfyUIPath "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI" -SkipDownloads:$falsenpm install

``````



Required models:### 3. Install Frontend Dependencies

- ✅ Stable Diffusion 1.5 (4.27 GB)```bash

- ✅ Stable Video Diffusion XT (9.56 GB)cd ../frontend

- ✅ AnimateDiff Motion Module (1.82 GB)npm install

- ✅ ControlNet (Depth + OpenPose) (2.9 GB)```

- ✅ ESRGAN Upscaler (0.06 GB)

- ✅ VAE (0.32 GB)### 4. Configure Environment Variables



### 3. Install Custom Nodes**Backend (.env):**

```env

```bashPORT=5000

cd "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI\custom_nodes"COMFYUI_API_URL=http://127.0.0.1:8188

COMFYUI_WS_URL=ws://127.0.0.1:8188/ws

git clone https://github.com/Kosinkadink/ComfyUI-AnimateDiff-EvolvedALLOWED_ORIGINS=http://localhost:3000

git clone https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite```

git clone https://github.com/Fannovel16/comfyui_controlnet_aux

git clone https://github.com/ssitu/ComfyUI_UltimateSDUpscale**Frontend (.env):**

git clone https://github.com/ltdrdata/ComfyUI-Manager```env

```VITE_API_URL=http://localhost:5000/api

VITE_COMFYUI_URL=http://127.0.0.1:8188

---```



## 🎯 Features## ComfyUI Setup



### **Video Generation**### Required Models and Nodes

- 📝 Text-to-video from prompts

- 🎨 Multiple model support1. **Checkpoint Models**: Place your Stable Diffusion checkpoint files in ComfyUI's models directory

- ⚙️ Customizable parameters:2. **AnimateDiff**: Install AnimateDiff models for video generation

  - Width & Height3. **Video Combine Node**: Ensure you have video output nodes (VHS_VideoCombine or similar)

  - Frame count & FPS

  - CFG Scale & Steps### Recommended Models

  - Sampler & Scheduler- Stable Diffusion 1.5 or SDXL checkpoints

  - Seed control- AnimateDiff motion models

- ControlNet models (optional, for advanced control)

### **GPU Optimization**

- 🚀 RTX 3090 optimized (CUDA:1)## Running the Application

- 💾 95% VRAM utilization (22.8GB)

- ⚡ FP16 precision for speed### 1. Start ComfyUI with RTX 3090 Optimization

- 🔧 xFormers enabled

- 🎯 Auto batch-size calculationChoose one of these methods to start ComfyUI with RTX 3090 optimizations:



### **User Interface**#### Option A: Auto-Detection Script (Recommended)

- 🎨 Modern, clean design```powershell

- 📱 Responsive layout# PowerShell (Recommended)

- 🔄 Real-time progress.\start_comfyui_rtx3090.ps1

- 💾 Video preview & download

- 📋 Copy URL to clipboard# Or Batch File

.\comfyui_auto_start.bat

---```



## 📁 Project Structure#### Option B: Manual Setup

1. Open command prompt in your ComfyUI directory

```2. Run the environment setup:

comfyui-web-app/   ```cmd

├── START.bat                      # ⭐ One-click startup script   # Set environment variables

├── backend/                        # Node.js API server   set CUDA_VISIBLE_DEVICES=1

│   ├── src/   set PYTORCH_CUDA_MEMORY_FRACTION=0.95

│   │   ├── app.ts                 # Main server   

│   │   ├── controllers/           # API endpoints   # Start ComfyUI

│   │   ├── services/              # ComfyUI integration   python main.py --listen 127.0.0.1 --port 8188 --gpu-memory-fraction 0.95 --cuda-device 1 --fp16-vae

│   │   └── routes/                # API routes   ```

│   └── package.json

├── frontend/                       # React UI#### Option C: Environment Setup Only

│   ├── src/```cmd

│   │   ├── App.tsx                # Main app# Just set up environment variables

│   │   ├── components/            # UI components.\setup_rtx3090_env.bat

│   │   └── services/              # API client# Then manually navigate to ComfyUI and start it

│   └── package.json```

├── shared/                         # Shared TypeScript types

│   └── types/api.ts**Note**: The scripts will automatically search for ComfyUI in common locations:

├── install_advanced_models_v2.ps1 # Model installer- `C:\ComfyUI`

├── download_models.ps1            # Generated download script- `C:\Users\USERNAME\ComfyUI`  

└── README.md- `D:\ComfyUI`

```- `D:\AI\ComfyUI`



---If not found, you'll be prompted to enter the correct path.



## 🔧 Manual Start (if needed)### 2. Start the Backend Server

```bash

### Option 1: Development Modecd backend

npm run dev

```bash```

# Terminal 1 - Backend

cd backendThe backend will start on `http://localhost:5000`

npm run dev

### 3. Start the Frontend

# Terminal 2 - Frontend```bash

cd frontendcd frontend

npm run devnpm run dev

``````



### Option 2: Production ModeThe frontend will start on `http://localhost:3000`



```bash## RTX 3090 Optimization

# Build backend

cd backendThis application is specifically optimized for dual-GPU setups with RTX 3090:

npm run build

### Automatic Optimizations

# Start backend- **GPU Selection**: Automatically uses CUDA:1 (RTX 3090)

npm start- **VRAM Management**: Utilizes up to 95% of 24GB VRAM

- **Batch Size**: Auto-calculated based on video dimensions

# In another terminal, start frontend- **Precision**: FP16 for optimal speed/quality ratio

cd frontend

npm run dev### Manual Controls

```- Adjustable batch size (1-8)

- Precision selection (FP16/FP32/BF16)

---- Memory efficiency toggles

- xFormers optimization

## 🌐 Access Points

See [RTX3090_OPTIMIZATION.md](RTX3090_OPTIMIZATION.md) for detailed configuration.

Once started, you can access:

## Usage

- **Frontend UI**: http://localhost:3000

- **Backend API**: http://localhost:50001. **Open the Application**: Navigate to `http://localhost:3000`

- **ComfyUI**: http://localhost:81882. **Enter a Prompt**: Describe the video you want to generate

3. **Adjust Parameters**: 

---   - Set video dimensions (width/height)

   - Configure frame count and FPS

## ⚙️ Configuration   - Adjust generation steps and CFG scale

   - Select model and scheduler

### Backend Environment (.env)4. **Generate**: Click "Generate Video" and wait for completion

5. **View & Download**: Watch your generated video and download if desired

Located at `backend/.env`:

## API Endpoints

```env

# ComfyUI Connection### Video Generation

COMFYUI_HOST=localhost```http

COMFYUI_PORT=8188POST /api/generate-video

Content-Type: application/json

# GPU Settings

CUDA_DEVICE=1{

GPU_MEMORY_FRACTION=0.95  "prompt": "A cat walking in a garden",

ENABLE_XFORMERS=true  "negative_prompt": "blurry, low quality",

PRECISION=fp16  "width": 512,

```  "height": 512,

  "frames": 16,

### ComfyUI Path  "fps": 8,

  "steps": 20,

Edit `START.bat` line 13 to set your ComfyUI location:  "cfg_scale": 7.5,

  "seed": 123456,

```batch  "model": "model.ckpt",

set "COMFYUI_PATH=C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI"  "scheduler": "normal"

```}

```

---

### Get Available Models

## 🐛 Troubleshooting```http

GET /api/models

### ComfyUI Not Found```

- Edit `START.bat` and set correct `COMFYUI_PATH`

- Ensure the path contains a `models` folder### Get Available Schedulers

```http

### Port Already in UseGET /api/schedulers

- Close any existing ComfyUI/Node.js processes```

- Check ports 3000, 5000, 8188

## Development

### Python Not Found

- Install Python 3.10+### Project Structure

- Add Python to system PATH```

comfyui-web-app/

### Node.js Not Found├── frontend/

- Install Node.js v16+│   ├── src/

- Restart terminal after installation│   │   ├── components/      # React components

│   │   ├── services/        # API service functions

### Backend Build Fails│   │   ├── types/           # TypeScript types

- Delete `backend/node_modules` and `backend/dist`│   │   ├── App.tsx          # Main application component

- Run `npm install` in backend folder│   │   └── main.tsx         # Entry point

- Run `npm run build`│   ├── package.json

│   ├── tsconfig.json

### Models Missing│   └── vite.config.ts

- Run the model installer script├── backend/

- Or download models manually from Hugging Face│   ├── src/

│   │   ├── controllers/     # API request handlers

---│   │   ├── middleware/      # Express middleware

│   │   ├── routes/          # API routes

## 📦 Tech Stack│   │   ├── services/        # Business logic

│   │   ├── types/           # TypeScript types

- **Frontend**: React 18, TypeScript, Vite 4│   │   └── app.ts           # Entry point

- **Backend**: Node.js, Express, TypeScript│   ├── package.json

- **AI**: ComfyUI, PyTorch, CUDA│   └── tsconfig.json

- **GPU**: NVIDIA RTX 3090 (24GB VRAM)└── shared/

    └── types/               # Shared TypeScript types

---        └── api.ts

```

## 🎓 Usage Example

### Available Scripts

1. **Start the application** with `START.bat`

2. **Wait for all services** to launch (~10 seconds)**Backend:**

3. **Browser opens** automatically at http://localhost:3000- `npm start`: Run production server

4. **Enter a prompt**: "A cat walking on a beach at sunset"- `npm run dev`: Run development server with auto-reload

5. **Adjust settings** (optional): frames, dimensions, etc.- `npm run build`: Build TypeScript to JavaScript

6. **Click "Generate Video"**

7. **Watch progress** in real-time**Frontend:**

8. **Download** your video when complete!- `npm run dev`: Start development server

- `npm run build`: Build for production

---- `npm run serve`: Preview production build



## 📝 License## Troubleshooting



MIT License - feel free to use and modify!### Common Issues



---1. **ComfyUI Connection Failed**

   - Ensure ComfyUI is running on the correct port

## 🙏 Credits   - Check firewall settings

   - Verify environment variables

- [ComfyUI](https://github.com/comfyanonymous/ComfyUI) - Powerful SD backend

- [Stability AI](https://stability.ai/) - Stable Video Diffusion2. **Model Not Found**

- [AnimateDiff](https://github.com/guoyww/AnimateDiff) - Animation models   - Ensure models are properly installed in ComfyUI

   - Check model file names match exactly

---   - Refresh the models list



## 💬 Support3. **Video Generation Fails**

   - Check ComfyUI console for errors

For issues or questions:   - Ensure sufficient VRAM/RAM

1. Check the Troubleshooting section   - Try reducing video dimensions or frame count

2. Verify all prerequisites are installed

3. Ensure models are downloaded4. **CORS Issues**

   - Verify ALLOWED_ORIGINS in backend .env

---   - Check browser console for CORS errors



**Made with ❤️ for AI Video Generation**### Performance Tips


1. **Video Parameters**:
   - Start with smaller dimensions (512x512)
   - Use fewer frames (8-16) for testing
   - Lower steps (15-20) for faster generation

2. **Hardware**:
   - Use GPU acceleration in ComfyUI
   - Ensure sufficient VRAM (8GB+ recommended)
   - Close unnecessary applications

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- ComfyUI team for the excellent workflow interface
- AnimateDiff for video generation capabilities
- React and Vite teams for the frontend framework
- Express.js for the backend framework

## Support

For support, please open an issue on the GitHub repository or check the troubleshooting section above.

### Installation

1. Clone the repository:
   ```
   git clone <repository-url>
   cd comfyui-web-app
   ```

2. Install dependencies for the frontend:
   ```
   cd frontend
   npm install
   ```

3. Install dependencies for the backend:
   ```
   cd ../backend
   npm install
   ```

### Running the Application

1. Start the backend server:
   ```
   cd backend
   npm start
   ```

2. In a new terminal, start the frontend application:
   ```
   cd frontend
   npm run dev
   ```

3. Open your browser and navigate to `http://localhost:3000` to view the application.

## Usage

- Use the **Parameter Controls** component to adjust parameters for the ComfyUI API.
- The **Image Output** component displays the generated images based on the parameters set.
- The **Workflow Builder** component allows users to create and manage workflows for the ComfyUI API.

## Contributing

Contributions are welcome! Please open an issue or submit a pull request for any improvements or features.

## License

This project is licensed under the MIT License. See the LICENSE file for more details.