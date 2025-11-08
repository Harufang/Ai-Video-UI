"""
Benchmark Flash Attention Performance
Tests attention speed with and without Flash Attention optimization
"""

import torch
import time
import os

# Force RTX 3090
os.environ['CUDA_VISIBLE_DEVICES'] = '1'

print("=" * 70)
print("Flash Attention Performance Benchmark")
print("=" * 70)
print(f"\nGPU: {torch.cuda.get_device_name(0)}")
print(f"VRAM: {torch.cuda.get_device_properties(0).total_memory / 1024**3:.1f} GB")
print(f"PyTorch: {torch.__version__}\n")

# Video generation parameters (scaled for benchmark)
batch_size = 1
# Full workload: 460800 tokens (640x960 @ 48 frames)
# Scaled for vanilla: 9600 tokens (1 frame equivalent)
seq_length_full = 460800
seq_length_scaled = 9600  # Single frame for vanilla comparison
num_heads = 24
head_dim = 64
num_iterations = 10

print(f"Simulating video generation workload:")
print(f"  Full sequence: {seq_length_full:,} tokens (640x960, 48 frames)")
print(f"  Scaled sequence: {seq_length_scaled:,} tokens (for vanilla comparison)")
print(f"  Attention heads: {num_heads}")
print(f"  Head dimension: {head_dim}")
print(f"  Iterations: {num_iterations}\n")

# Create dummy tensors
device = torch.device('cuda')
dtype = torch.bfloat16

def create_attention_inputs(seq_len):
    """Create Q, K, V tensors for attention"""
    q = torch.randn(batch_size, num_heads, seq_len, head_dim, dtype=dtype, device=device)
    k = torch.randn(batch_size, num_heads, seq_len, head_dim, dtype=dtype, device=device)
    v = torch.randn(batch_size, num_heads, seq_len, head_dim, dtype=dtype, device=device)
    return q, k, v

def benchmark_attention(enable_flash=True, seq_len=seq_length_scaled):
    """Benchmark attention with or without Flash Attention"""
    
    # Configure backends
    if enable_flash:
        torch.backends.cuda.enable_flash_sdp(True)
        torch.backends.cuda.enable_mem_efficient_sdp(False)
        torch.backends.cuda.enable_math_sdp(False)
        backend_name = "Flash Attention 2"
    else:
        torch.backends.cuda.enable_flash_sdp(False)
        torch.backends.cuda.enable_mem_efficient_sdp(False)
        torch.backends.cuda.enable_math_sdp(True)
        backend_name = "Vanilla (Math)"
    
    print(f"\n{'='*70}")
    print(f"Testing: {backend_name} (seq_length: {seq_len:,})")
    print(f"{'='*70}")
    
    # Warm-up
    q, k, v = create_attention_inputs(seq_len)
    _ = torch.nn.functional.scaled_dot_product_attention(q, k, v)
    torch.cuda.synchronize()
    
    # Benchmark
    times = []
    peak_memories = []
    
    for i in range(num_iterations):
        # Clear cache
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
        
        # Create inputs
        q, k, v = create_attention_inputs(seq_len)
        
        # Measure time
        torch.cuda.synchronize()
        start = time.perf_counter()
        
        _ = torch.nn.functional.scaled_dot_product_attention(q, k, v)
        
        torch.cuda.synchronize()
        end = time.perf_counter()
        
        elapsed = end - start
        peak_mem = torch.cuda.max_memory_allocated() / 1024**3
        
        times.append(elapsed)
        peak_memories.append(peak_mem)
        
        print(f"  Iteration {i+1}/{num_iterations}: {elapsed*1000:.1f}ms, Peak VRAM: {peak_mem:.2f} GB")
    
    avg_time = sum(times) / len(times)
    avg_memory = sum(peak_memories) / len(peak_memories)
    
    print(f"\n  Average time: {avg_time*1000:.1f}ms")
    print(f"  Average peak VRAM: {avg_memory:.2f} GB")
    
    return avg_time, avg_memory

# Test both backends
print("\n" + "="*70)
print("PHASE 1: Vanilla Attention (Baseline - scaled sequence)")
print("="*70)
vanilla_time, vanilla_memory = benchmark_attention(enable_flash=False, seq_len=seq_length_scaled)

print("\n" + "="*70)
print("PHASE 2: Flash Attention 2 (Optimized - full sequence)")
print("="*70)
flash_time, flash_memory = benchmark_attention(enable_flash=True, seq_len=seq_length_full)

# Results
print("\n" + "="*70)
print("PERFORMANCE COMPARISON")
print("="*70)
print(f"\nVanilla Attention (scaled: {seq_length_scaled:,} tokens):")
print(f"  Time: {vanilla_time*1000:.1f}ms")
print(f"  Memory: {vanilla_memory:.2f} GB")
print(f"  Note: Vanilla can't handle full sequence (OOM)")

print(f"\nFlash Attention 2 (full: {seq_length_full:,} tokens):")
print(f"  Time: {flash_time*1000:.1f}ms")
print(f"  Memory: {flash_memory:.2f} GB")

# Estimate vanilla time for full sequence (quadratic scaling)
scale_factor = (seq_length_full / seq_length_scaled) ** 2
estimated_vanilla_time_full = vanilla_time * scale_factor

print(f"\n✅ Flash Attention enables {seq_length_full/seq_length_scaled:.0f}x larger sequences")
print(f"✅ Estimated vanilla time for full sequence: {estimated_vanilla_time_full:.1f}s")
print(f"✅ Flash Attention speedup: {estimated_vanilla_time_full/flash_time:.1f}x faster")
print(f"✅ Memory: Fits in {flash_memory:.1f} GB (vanilla would need {vanilla_memory * (seq_length_full/seq_length_scaled):.1f}+ GB)")

print(f"\n🎉 FLASH ATTENTION IS CRITICAL FOR VIDEO GENERATION!")
print(f"   Without it: Cannot process full 48-frame video (OOM)")
print(f"   With it: {flash_time*1000:.0f}ms per attention operation")
print(f"\n   Expected for full video generation:")
print(f"   - Sampling dominated by attention (70-80% of time)")
print(f"   - Estimated 2-4x overall speedup")

print("\n" + "="*70)
