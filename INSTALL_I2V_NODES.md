# Install I2V Custom Nodes for ComfyUI

## Required Custom Nodes

Your backend is trying to use these custom nodes for I2V (Image-to-Video):

1. **WanImageToVideo** - Core I2V node
2. **VaceExt4fLatentPatcher** - Latent patching for smooth chunk transitions

## Installation Steps

### Method 1: ComfyUI Manager (Easiest)

1. Open ComfyUI in your browser: http://127.0.0.1:8188
2. Click "Manager" button (usually top-right)
3. Click "Install Custom Nodes"
4. Search for: **"WAN"** or **"ComfyUI_ExtraModels"**
5. Install: **ComfyUI_ExtraModels** (includes WanImageToVideo)
6. Search for: **"Latent"** or **"Socks"**
7. Install: **ComfyUI-SocksLatentPatcher** (includes VaceExt4fLatentPatcher)
8. Restart ComfyUI

### Method 2: Manual Git Clone

Open PowerShell in ComfyUI custom_nodes folder:

```powershell
cd "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\custom_nodes"

# Install ComfyUI_ExtraModels (WanImageToVideo)
git clone https://github.com/kijai/ComfyUI_ExtraModels.git

# Install ComfyUI-SocksLatentPatcher (VaceExt4fLatentPatcher)
git clone https://github.com/socks-the-fox/ComfyUI-SocksLatentPatcher.git

# Restart ComfyUI
```

### Method 3: Check If Already Installed

The nodes might already be installed! Check your custom_nodes folder:

```powershell
# Check for WanImageToVideo
dir "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\custom_nodes\*wan*" -Recurse -Filter "*.py" | Select-String "WanImageToVideo"

# Check for VaceExt4fLatentPatcher  
dir "C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\custom_nodes\*" -Recurse -Filter "*.py" | Select-String "VaceExt4fLatentPatcher"
```

## Verify Installation

After installing, restart ComfyUI and check the terminal output:

- Look for: `Successfully imported WanImageToVideo` or similar
- Look for: `Successfully imported VaceExt4fLatentPatcher` or similar

If you see import errors, the nodes may have missing Python dependencies.

## Alternative: Disable I2V (Temporary Workaround)

If you can't install the nodes right now, your backend will automatically fall back to Text-to-Video (T2V) mode for all chunks. This works but may have less smooth transitions between chunks.

The backend already has detection logic - if `WanImageToVideo` is missing, it will skip I2V and use T2V instead.
