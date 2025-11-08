import torch

print("=" * 60)
print("GPU Detection and Flash Attention Support")
print("=" * 60)
print(f"\nPyTorch version: {torch.__version__}")
print(f"CUDA version: {torch.version.cuda}")

# Check all available GPUs
if torch.cuda.is_available():
    num_gpus = torch.cuda.device_count()
    print(f"\nAvailable GPUs: {num_gpus}")
    
    for i in range(num_gpus):
        print(f"\n--- GPU {i} ---")
        print(f"Name: {torch.cuda.get_device_name(i)}")
        capability = torch.cuda.get_device_capability(i)
        compute_capability = capability[0] * 10 + capability[1]
        print(f"Compute Capability: {capability[0]}.{capability[1]} (code: {compute_capability})")
        
        # Get memory info
        props = torch.cuda.get_device_properties(i)
        total_memory = props.total_memory / (1024**3)
        print(f"Total VRAM: {total_memory:.1f} GB")
        
        # Determine best backend
        if compute_capability >= 80:
            print("✅ Flash Attention 2 SUPPORTED (Ampere+ architecture)")
            print("   Expected: 2-4x faster attention, 50% less memory")
        elif compute_capability >= 60:
            print("✅ xFormers SUPPORTED (Pascal+ architecture)")
            print("   Expected: 1.5-2x faster attention, 30% less memory")
        else:
            print("⚠️  Limited optimization support")
    
    # Check Flash Attention availability
    print("\n" + "=" * 60)
    print("Flash Attention Status")
    print("=" * 60)
    
    if hasattr(torch.nn.functional, 'scaled_dot_product_attention'):
        print("✅ SDPA (Scaled Dot Product Attention) available")
        print("   PyTorch 2.0+ feature detected")
        
        # Check which backends are enabled
        if hasattr(torch.backends.cuda, 'flash_sdp_enabled'):
            print(f"\nEnabled backends:")
            print(f"  Flash Attention: {torch.backends.cuda.flash_sdp_enabled()}")
            print(f"  Memory Efficient: {torch.backends.cuda.mem_efficient_sdp_enabled()}")
            print(f"  Math (fallback): {torch.backends.cuda.math_sdp_enabled()}")
        else:
            print("  (Backend configuration not available)")
    else:
        print("❌ SDPA not available")
        print("   Please upgrade to PyTorch 2.0+")
    
    # Check xFormers
    print("\n" + "=" * 60)
    print("xFormers Status")
    print("=" * 60)
    try:
        import xformers
        import xformers.ops
        print(f"✅ xFormers installed: {xformers.__version__}")
    except ImportError:
        print("⚠️  xFormers not installed")
        print("   Install with: pip install xformers")
    
    # Recommendation
    print("\n" + "=" * 60)
    print("RECOMMENDATION")
    print("=" * 60)
    
    # Find RTX 3090
    rtx3090_idx = None
    for i in range(num_gpus):
        if "3090" in torch.cuda.get_device_name(i):
            rtx3090_idx = i
            break
    
    if rtx3090_idx is not None:
        print(f"\n✅ RTX 3090 found at GPU {rtx3090_idx}")
        print("   Recommendations:")
        print("   1. Set CUDA_VISIBLE_DEVICES=0 (RTX 3090 only)")
        print("   2. Enable Flash Attention with --use-flash-attention")
        print("   3. Use --highvram for maximum performance")
        print("\n   Expected performance:")
        print("   - 2-4x faster attention (primary bottleneck)")
        print("   - 50% less VRAM usage")
        print("   - Zero quality loss")
    else:
        print("\n⚠️  RTX 3090 not detected as GPU 0")
        print("   Consider reordering GPUs with CUDA_VISIBLE_DEVICES")

else:
    print("\n❌ CUDA not available")
    print("   Please check your CUDA installation")
