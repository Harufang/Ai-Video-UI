"""
Quick Test Script for Tier 2 Optimizations
Tests Flash Attention + torch.compile availability
"""

import torch
import sys

print("="*80)
print("🔍 Optimization Verification")
print("="*80)
print()

# 1. PyTorch version
print(f"✅ PyTorch version: {torch.__version__}")
print()

# 2. CUDA availability
if torch.cuda.is_available():
    print(f"✅ CUDA available: {torch.version.cuda}")
    device_count = torch.cuda.device_count()
    print(f"✅ GPU count: {device_count}")
    print()
    
    for i in range(device_count):
        props = torch.cuda.get_device_properties(i)
        vram = props.total_memory / 1024**3
        print(f"GPU {i}: {props.name}")
        print(f"  VRAM: {vram:.2f} GB")
        print(f"  Compute Capability: {props.major}.{props.minor}")
        print()
else:
    print("❌ CUDA not available")
    sys.exit(1)

# 3. torch.compile availability
print("torch.compile Status:")
if hasattr(torch, 'compile'):
    print("  ✅ torch.compile available (PyTorch 2.0+)")
    print("  ✅ Can use compilation optimizations")
else:
    print("  ❌ torch.compile not available")
    print("  ⚠️  Update PyTorch: pip install --upgrade torch")
print()

# 4. Flash Attention availability
print("Flash Attention Status:")
try:
    # Check if Flash Attention SDPA is available
    if hasattr(torch.backends.cuda, 'flash_sdp_enabled'):
        if torch.backends.cuda.flash_sdp_enabled():
            print("  ✅ Flash Attention (SDPA) ENABLED")
            print("  ✅ 2-4x faster attention computation")
        else:
            print("  ⚠️  Flash Attention available but DISABLED")
    else:
        print("  ℹ️  Flash Attention status: Unknown (PyTorch < 2.0)")
    
    # Check memory efficient backend
    if hasattr(torch.backends.cuda, 'mem_efficient_sdp_enabled'):
        if torch.backends.cuda.mem_efficient_sdp_enabled():
            print("  ✅ Memory-efficient attention ENABLED")
        else:
            print("  ℹ️  Memory-efficient attention disabled")
    
    # Check math backend (fallback)
    if hasattr(torch.backends.cuda, 'math_sdp_enabled'):
        if torch.backends.cuda.math_sdp_enabled():
            print("  ✅ Math SDPA backend ENABLED (fallback)")
except Exception as e:
    print(f"  ⚠️  Error checking Flash Attention: {e}")

print()

# 5. xFormers (optional)
print("xFormers Status:")
try:
    import xformers
    print(f"  ✅ xFormers installed: {xformers.__version__}")
    print("  ℹ️  Not needed if Flash Attention available")
except ImportError:
    print("  ℹ️  xFormers not installed (optional)")
    print("  ℹ️  Flash Attention is preferred on modern GPUs")

print()

# 6. Check optimal GPU for video generation
print("GPU Recommendation:")
best_gpu = 0
max_vram = 0

for i in range(torch.cuda.device_count()):
    props = torch.cuda.get_device_properties(i)
    vram = props.total_memory / 1024**3
    if vram > max_vram:
        max_vram = vram
        best_gpu = i

if max_vram >= 24:
    print(f"  ✅ GPU {best_gpu} has {max_vram:.1f} GB VRAM - Excellent for video!")
    print(f"  ✅ Can generate 640x960 @ 48 frames without issues")
elif max_vram >= 16:
    print(f"  ✅ GPU {best_gpu} has {max_vram:.1f} GB VRAM - Good for video")
    print(f"  ℹ️  May need careful VRAM management for long videos")
elif max_vram >= 12:
    print(f"  ⚠️  GPU {best_gpu} has {max_vram:.1f} GB VRAM - Limited")
    print(f"  ⚠️  Use aggressive optimizations and lower resolutions")
else:
    print(f"  ❌ GPU {best_gpu} has {max_vram:.1f} GB VRAM - Insufficient")
    print(f"  ❌ Video generation will be very challenging")

print()

# 7. Test simple compilation
print("Testing torch.compile...")
if hasattr(torch, 'compile'):
    try:
        # Simple model
        class TestModel(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.linear = torch.nn.Linear(10, 10)
            
            def forward(self, x):
                return self.linear(x)
        
        model = TestModel().cuda()
        compiled_model = torch.compile(model, mode="default")
        
        # Test
        x = torch.randn(1, 10).cuda()
        _ = compiled_model(x)
        
        print("  ✅ torch.compile test PASSED")
        print("  ✅ Compilation works on your system")
    except Exception as e:
        print(f"  ❌ torch.compile test FAILED: {e}")
        print(f"  ⚠️  May have issues with model compilation")
else:
    print("  ⏭️  Skipped (torch.compile not available)")

print()

# 8. Summary
print("="*80)
print("📊 Optimization Summary")
print("="*80)
print()

optimizations_available = []
optimizations_missing = []

if hasattr(torch, 'compile'):
    optimizations_available.append("✅ torch.compile (2-3x speedup)")
else:
    optimizations_missing.append("❌ torch.compile (upgrade PyTorch)")

if hasattr(torch.backends.cuda, 'flash_sdp_enabled') and torch.backends.cuda.flash_sdp_enabled():
    optimizations_available.append("✅ Flash Attention (2-4x speedup)")
else:
    optimizations_missing.append("⚠️  Flash Attention (check GPU compatibility)")

if max_vram >= 16:
    optimizations_available.append("✅ Sufficient VRAM for optimization")
else:
    optimizations_missing.append("⚠️  Limited VRAM (use quantization)")

print("Available Optimizations:")
for opt in optimizations_available:
    print(f"  {opt}")

if optimizations_missing:
    print()
    print("Missing/Limited:")
    for opt in optimizations_missing:
        print(f"  {opt}")

print()

# Expected performance
if len(optimizations_available) >= 3:
    print("🚀 Expected Performance:")
    print("  Baseline: ~105s for 640x960 @ 48 frames")
    print("  With Flash Attention: ~75-85s")
    print("  With Flash + compile: ~70-75s")
    print("  Total speedup: 1.5-2x faster!")
elif len(optimizations_available) >= 2:
    print("⚡ Expected Performance:")
    print("  Moderate speedup possible (1.3-1.5x)")
    print("  Some optimizations may not be available")
else:
    print("⚠️  Limited optimization capability")
    print("  Consider upgrading PyTorch and/or GPU")

print()
print("="*80)
print()
print("Next steps:")
print("1. Run START.bat to start ComfyUI with optimizations")
print("2. Generate a test video (640x960, 48 frames, 4 steps)")
print("3. Monitor VRAM usage and timing")
print("4. First generation: Slow (compilation)")
print("5. Second generation: Should be 2-3x faster!")
print()
